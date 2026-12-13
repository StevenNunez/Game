-- =====================================================================
-- The Live 0.4: el oro.
--
-- Escaso: se consigue lavándolo en las quebradas (expedición, solo en
-- bajamar, 1 por persona), en los restos de barcos de las islas (3) y en
-- el escondite de las guaridas de piratas y forajidos.
-- Sirve para:
--   * subir edificios desde el nivel 4 (5 de oro por nivel sobre el 3),
--   * contratar mercenarios al instante (1 de oro = 2 guerreros),
--   * comprarle al mercader lo que falta (1 de oro = 40 víveres o 30 de piedra, sal o cobre).
-- Nadie puede robar el oro: se guarda enterrado.
-- Debe coincidir con shared/src/rules.ts.
-- =====================================================================

alter table public.ports add column oro numeric not null default 5 check (oro >= 0);

alter table public.expeditions drop constraint expeditions_destino_check;
alter table public.expeditions add constraint expeditions_destino_check
  check (destino in ('viveres', 'piedra', 'sal', 'cobre', 'oro'));

create function public._oro_nivel(lvl int) returns numeric
language sql immutable set search_path = '' as $$ select greatest(0, lvl - 3) * 5::numeric; $$;

create or replace function public._save_port(p public.ports) returns void language sql set search_path = '' as $$
  update public.ports set
    piedra = p.piedra, sal = p.sal, cobre = p.cobre, synced_at = p.synced_at,
    guerreros = p.guerreros, protected_until = p.protected_until,
    explotacion = p.explotacion, almacen = p.almacen, muralla = p.muralla, campamento = p.campamento,
    muralla_danada = p.muralla_danada, viveres = p.viveres, gente = p.gente, hambre = p.hambre, oro = p.oro
  where cove_id = p.cove_id;
$$;

create or replace function public.build(p_building text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  cur int;
  queued int;
  lvl int;
  c record;
  start_at timestamptz;
begin
  p := public._sync(cove);
  cur := case p_building when 'explotacion' then p.explotacion when 'almacen' then p.almacen
                         when 'muralla' then p.muralla when 'campamento' then p.campamento end;
  if cur is null then raise exception 'Edificio desconocido' using errcode = 'P0001'; end if;
  if (select count(*) from public.queue where cove_id = cove and kind = 'edificio') >= 3 then
    raise exception 'La cola de construcción está llena (máximo 3)' using errcode = 'P0001';
  end if;
  select count(*) into queued from public.queue where cove_id = cove and building = p_building;
  lvl := cur + queued + 1;
  if lvl > 10 then raise exception 'Nivel máximo alcanzado' using errcode = 'P0001'; end if;
  select * into c from public._build_cost(p_building, lvl);
  -- desde el nivel 4 las obras piden oro
  if p.oro < public._oro_nivel(lvl) then
    raise exception 'Para el nivel % hace falta % de oro (tienes %)', lvl, public._oro_nivel(lvl), floor(p.oro) using errcode = 'P0001';
  end if;
  p := public._spend(p, c.piedra, c.sal, c.cobre);
  p.oro := p.oro - public._oro_nivel(lvl);
  perform public._save_port(p);
  select greatest(now(), coalesce(max(finishes_at), now())) into start_at
    from public.queue where cove_id = cove and kind = 'edificio';
  insert into public.queue (cove_id, kind, building, target_level, starts_at, finishes_at)
  values (cove, 'edificio', p_building, lvl, start_at, start_at + make_interval(secs => c.secs));
  return public.get_state();
end $$;

create or replace function public._finish_expedition(e public.expeditions) returns void
language plpgsql set search_path = '' as $$
declare p public.ports; cap numeric; amt numeric; robado boolean := false;
begin
  p := public._sync(e.cove_id);
  if p.cove_id is null then
    update public.expeditions set state = 'fin' where id = e.id;
    return;
  end if;
  cap := public._cap(p.almacen);
  if e.kind = 'recoleccion' then
    amt := coalesce((e.loot->>e.destino)::numeric, 0);
    -- forajidos rondando en la zona: a veces les quitan parte de la carga
    if exists (select 1 from public.lairs l join public.coves c on c.id = e.cove_id
               where l.zone = c.zone and public._lair_strength(l, e.returns_at) >= 20)
       and random() < 0.12 then
      amt := floor(amt * 0.6);
      robado := true;
    end if;
    case e.destino
      when 'viveres' then p.viveres := public._add_capped(p.viveres, amt, cap);
      when 'piedra' then p.piedra := public._add_capped(p.piedra, amt, cap);
      when 'sal' then p.sal := public._add_capped(p.sal, amt, cap);
      when 'cobre' then p.cobre := public._add_capped(p.cobre, amt, cap);
      when 'oro' then p.oro := p.oro + amt;
    end case;
    p.gente := p.gente + e.people;
    if p.viveres > 0 then p.hambre := false; end if;
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'expedicion', jsonb_build_object(
      'destino', e.destino, 'people', e.people, 'amount', amt, 'robado', robado), e.returns_at);
  else
    p.guerreros := p.guerreros + coalesce(e.survivors, 0);
    p.piedra := public._add_capped(p.piedra, coalesce((e.loot->>'piedra')::numeric, 0), cap);
    p.sal := public._add_capped(p.sal, coalesce((e.loot->>'sal')::numeric, 0), cap);
    p.cobre := public._add_capped(p.cobre, coalesce((e.loot->>'cobre')::numeric, 0), cap);
    p.viveres := public._add_capped(p.viveres, coalesce((e.loot->>'viveres')::numeric, 0), cap);
    p.oro := p.oro + coalesce((e.loot->>'oro')::numeric, 0);
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'regreso_guarida',
      jsonb_build_object('survivors', e.survivors, 'loot', e.loot), e.returns_at);
  end if;
  perform public._save_port(p);
  update public.expeditions set state = 'fin' where id = e.id;
end $$;

create or replace function public._resolve_lair_attack(e public.expeditions) returns void
language plpgsql set search_path = '' as $$
declare
  l public.lairs;
  s numeric;
  d numeric;
  win boolean;
  losses int;
  v_survivors int;
  v_loot jsonb := '{}'::jsonb;
  lp numeric; ls numeric; lc numeric; lv numeric; total numeric; carry numeric;
begin
  select * into l from public.lairs where id = e.lair_id for update;
  s := public._lair_strength(l, e.arrives_at);
  d := s * 1.2 + 2;   -- en su terreno se defienden mejor
  win := e.troops > d;
  if win then
    losses := ceil(e.troops * (d / e.troops) * 0.5);
    v_survivors := greatest(0, e.troops - losses);
    -- el escondite: proporcional al tamaño de la guarida
    lp := l.max_strength * 3; ls := l.max_strength * 5; lc := l.max_strength * 3; lv := l.max_strength * 4;
    total := lp + ls + lc + lv;
    carry := v_survivors * 15;
    if total > carry then
      lp := floor(lp * carry / total); ls := floor(ls * carry / total); lc := floor(lc * carry / total); lv := floor(lv * carry / total);
    end if;
    -- el oro del escondite no pesa: se lo traen entero
    v_loot := jsonb_build_object('piedra', lp, 'sal', ls, 'cobre', lc, 'viveres', lv, 'oro', floor(l.max_strength / 3.0));
    update public.lairs set strength = 0, updated_at = e.arrives_at where id = l.id;
  else
    losses := ceil(e.troops * 0.8);
    v_survivors := greatest(0, e.troops - losses);
    update public.lairs set strength = greatest(0, s - e.troops * 0.5), updated_at = e.arrives_at where id = l.id;
  end if;
  insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'guarida', jsonb_build_object(
    'guarida', l.name, 'tipo', l.kind, 'troops', e.troops, 'resultado', case when win then 'ganada' else 'rechazado' end,
    'perdidas', losses, 'loot', v_loot), e.arrives_at);
  update public.expeditions set state = case when v_survivors > 0 then 'vuelta' else 'fin' end,
    survivors = v_survivors, loot = v_loot where id = e.id;
end $$;

create or replace function public.send_expedition(p_destino text, p_people int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  mins numeric;
  per numeric;
begin
  if p_destino not in ('viveres', 'piedra', 'sal', 'cobre', 'oro') then
    raise exception 'Destino desconocido' using errcode = 'P0001';
  end if;
  if (select count(*) from public.expeditions where cove_id = cove and kind = 'recoleccion' and state <> 'fin') >= 3 then
    raise exception 'Ya hay 3 expediciones afuera: espera que vuelva alguna' using errcode = 'P0001';
  end if;
  if p_destino = 'oro' and not public.tide_is_low(now()) then
    raise exception 'El oro se lava en las quebradas y con pleamar están inundadas: espera la bajamar' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  if p_people is null or p_people < 1 or p_people > floor(p.gente) - 2 then
    raise exception 'Puedes mandar hasta % personas (2 se quedan cuidando el fuego)', greatest(0, floor(p.gente) - 2)
      using errcode = 'P0001';
  end if;
  case p_destino
    when 'viveres' then mins := 40; per := 20;
    when 'sal' then mins := 60; per := 15;
    when 'piedra' then mins := 60; per := 15;
    when 'cobre' then mins := case when public.tide_is_low(now()) then 90 else 180 end; per := 10;
    when 'oro' then mins := 150; per := 1;
  end case;
  p.gente := p.gente - p_people;
  perform public._save_port(p);
  insert into public.expeditions (cove_id, kind, destino, people, loot, arrives_at, returns_at, state)
  values (cove, 'recoleccion', p_destino, p_people, jsonb_build_object(p_destino, p_people * per),
          now() + make_interval(secs => mins * 30), now() + make_interval(secs => mins * 60), 'vuelta');
  return public.get_state();
end $$;

create or replace function public.collect_node(p_node int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  cove int := public._my_cove();
  n public.nodes;
  p public.ports;
  cap numeric;
  last_at timestamptz;
  gained jsonb;
  each_amt numeric;
begin
  select * into n from public.nodes where id = p_node;
  if not found then raise exception 'Ese lugar no existe' using errcode = 'P0001'; end if;
  if n.tidal and not public.tide_is_low(now()) then
    raise exception 'La marea cubre ese lugar' using errcode = 'P0001';
  end if;
  select at into last_at from public.node_harvests where player_id = uid and node_id = p_node;
  if last_at > now() - interval '8 hours' then
    raise exception 'Ya sacaste de aquí; vuelve en % h', ceil(extract(epoch from (last_at + interval '8 hours' - now())) / 3600)
      using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  cap := public._cap(p.almacen);
  if n.kind = 'veta' then
    case n.recurso
      when 'piedra' then p.piedra := public._add_capped(p.piedra, n.amount, cap);
      when 'sal' then p.sal := public._add_capped(p.sal, n.amount, cap);
      when 'cobre' then p.cobre := public._add_capped(p.cobre, n.amount, cap);
    end case;
    gained := jsonb_build_object(n.recurso::text, n.amount);
  else
    each_amt := floor(n.amount / 3);
    p.piedra := public._add_capped(p.piedra, each_amt, cap);
    p.sal := public._add_capped(p.sal, each_amt, cap);
    p.cobre := public._add_capped(p.cobre, each_amt, cap);
    -- en los restos siempre aparece algo de oro
    p.oro := p.oro + 3;
    gained := jsonb_build_object('piedra', each_amt, 'sal', each_amt, 'cobre', each_amt, 'oro', 3);
  end if;
  perform public._save_port(p);
  insert into public.node_harvests (player_id, node_id, at) values (uid, p_node, now())
    on conflict (player_id, node_id) do update set at = excluded.at;
  insert into public.events (cove_id, kind, data) values (cove, 'hallazgo',
    jsonb_build_object('kind', n.kind, 'node', n.id, 'gained', gained));
  return jsonb_build_object('gained', gained, 'state', public.get_state());
end $$;

create function public.hire_mercenaries(p_oro int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); p public.ports;
begin
  if p_oro is null or p_oro < 1 or p_oro > 1000 then raise exception 'Cantidad inválida' using errcode = 'P0001'; end if;
  p := public._sync(cove);
  if p.oro < p_oro then raise exception 'Tienes % de oro', floor(p.oro) using errcode = 'P0001'; end if;
  p.oro := p.oro - p_oro;
  p.guerreros := p.guerreros + 2 * p_oro;
  perform public._save_port(p);
  insert into public.events (cove_id, kind, data) values (cove, 'mercenarios', jsonb_build_object('oro', p_oro, 'guerreros', 2 * p_oro));
  return public.get_state();
end $$;

create function public.trade_gold(p_oro int, p_recurso text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); p public.ports; cap numeric;
begin
  if p_oro is null or p_oro < 1 or p_oro > 1000 then raise exception 'Cantidad inválida' using errcode = 'P0001'; end if;
  if p_recurso not in ('viveres', 'piedra', 'sal', 'cobre') then raise exception 'El mercader no tiene eso' using errcode = 'P0001'; end if;
  p := public._sync(cove);
  if p.oro < p_oro then raise exception 'Tienes % de oro', floor(p.oro) using errcode = 'P0001'; end if;
  cap := public._cap(p.almacen);
  p.oro := p.oro - p_oro;
  case p_recurso
    when 'viveres' then p.viveres := public._add_capped(p.viveres, 40 * p_oro, cap); p.hambre := false;
    when 'piedra' then p.piedra := public._add_capped(p.piedra, 30 * p_oro, cap);
    when 'sal' then p.sal := public._add_capped(p.sal, 30 * p_oro, cap);
    when 'cobre' then p.cobre := public._add_capped(p.cobre, 30 * p_oro, cap);
  end case;
  perform public._save_port(p);
  return public.get_state();
end $$;

revoke execute on function public._oro_nivel(int) from public, anon, authenticated;
revoke execute on function public.hire_mercenaries(int), public.trade_gold(int, text) from public, anon;
grant execute on function public.hire_mercenaries(int), public.trade_gold(int, text) to authenticated;
