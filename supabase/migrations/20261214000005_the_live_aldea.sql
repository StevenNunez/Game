-- =====================================================================
-- The Live 0.3: abastecer la aldea, expediciones y piratas.
--
--  * Víveres y gente: la gente y los guerreros comen. Si los víveres se
--    acaban hay hambre: todo produce a la mitad y no llega gente nueva.
--    Se consiguen pescando (expedición) o salando pescado con sal.
--  * Expediciones: mandar gente a pescar, raspar sal, cortar piedra o
--    buscar cobre. Vuelven con carga según cuántos fueron.
--  * Piratas y forajidos: viven en guaridas. De vez en cuando salen a
--    asaltar caletas (con aviso del vigía). Se puede ir a atacarlos.
--
-- Las reglas deben coincidir con shared/src/rules.ts y shared/src/world.ts.
-- =====================================================================

-- ---------- Columnas nuevas del puerto ----------
alter table public.ports
  add column viveres numeric not null default 200,
  add column gente numeric not null default 12,
  add column hambre boolean not null default false;

-- ---------- Guaridas ----------
create table public.lairs (
  id int primary key,
  name text not null,
  kind text not null check (kind in ('piratas', 'forajidos')),
  x int not null,
  y int not null,
  zone smallint not null,
  tidal boolean not null,          -- en una isla: solo se llega a pie en bajamar
  max_strength int not null,
  strength numeric not null,       -- fuerza al momento de updated_at; se recupera 2.5 por hora
  updated_at timestamptz not null default now()
);
insert into public.lairs (id, name, kind, x, y, zone, tidal, max_strength, strength) values
  (1, 'Guarida del Mascarón', 'piratas', 610, 1505, 0, true, 45, 45),
  (2, 'Cueva de los Contrabandistas', 'forajidos', 1460, 373, 1, false, 30, 30),
  (3, 'Refugio del Cerro Quemado', 'forajidos', 2200, 280, 1, false, 40, 40),
  (4, 'Fondeadero Negro', 'piratas', 3330, 1475, 2, true, 60, 60);

-- ---------- Expediciones (recolección o ataque a una guarida) ----------
create table public.expeditions (
  id bigserial primary key,
  cove_id int not null references public.ports (cove_id) on delete cascade,
  kind text not null check (kind in ('recoleccion', 'guarida')),
  destino text check (destino in ('viveres', 'piedra', 'sal', 'cobre')),
  lair_id int references public.lairs (id),
  people int not null default 0 check (people >= 0),
  troops int not null default 0 check (troops >= 0),
  survivors int,
  loot jsonb,
  departs_at timestamptz not null default now(),
  arrives_at timestamptz not null,
  returns_at timestamptz not null,
  state text not null default 'ida' check (state in ('ida', 'vuelta', 'fin'))
);
create index expeditions_cove_idx on public.expeditions (cove_id) where state <> 'fin';
create index expeditions_due_idx on public.expeditions (arrives_at) where state <> 'fin';

-- ---------- Partidas de piratas hacia una caleta ----------
create table public.pirate_raids (
  id bigserial primary key,
  lair_id int not null references public.lairs (id),
  target_cove int not null references public.ports (cove_id) on delete cascade,
  strength int not null check (strength > 0),
  departs_at timestamptz not null default now(),
  arrives_at timestamptz not null,
  done boolean not null default false
);
create index pirate_raids_due_idx on public.pirate_raids (arrives_at) where not done;
create unique index pirate_raids_one_active on public.pirate_raids (target_cove) where not done;

alter table public.lairs enable row level security;
alter table public.expeditions enable row level security;
alter table public.pirate_raids enable row level security;
create policy "guaridas visibles" on public.lairs for select to authenticated using (true);
create policy "mis expediciones" on public.expeditions for select to authenticated
  using (cove_id in (select cove_id from public.ports where owner_id = (select auth.uid())));
create policy "piratas hacia mí" on public.pirate_raids for select to authenticated
  using (target_cove in (select cove_id from public.ports where owner_id = (select auth.uid())));
revoke insert, update, delete, truncate on public.lairs, public.expeditions, public.pirate_raids from anon, authenticated;

-- =====================================================================
-- Reglas
-- =====================================================================

create function public._gente_max(explotacion int) returns numeric
language sql immutable set search_path = '' as $$ select 8 + 4 * explotacion::numeric; $$;

create function public._viveres_net(gente numeric, guerreros int) returns numeric
language sql immutable set search_path = '' as $$ select 6 - 0.4 * gente - 0.6 * guerreros; $$;

create function public._lair_strength(l public.lairs, at_ts timestamptz default now()) returns numeric
language sql stable set search_path = '' as $$
  select least(l.max_strength::numeric, l.strength + 2.5 * greatest(0, extract(epoch from (at_ts - l.updated_at)) / 3600.0));
$$;

-- Producción con víveres: mientras hay comida todo rinde completo; con hambre, a la mitad.
create or replace function public._produce(p public.ports, p_until timestamptz)
returns public.ports language plpgsql stable set search_path = '' as $$
declare
  h numeric; hok numeric; heff numeric; net numeric;
  principal public.recurso;
  cap numeric := public._cap(p.almacen);
  gmax numeric := public._gente_max(p.explotacion);
begin
  if p_until <= p.synced_at then return p; end if;
  h := extract(epoch from (p_until - p.synced_at)) / 3600.0;
  select c.recurso into principal from public.coves c where c.id = p.cove_id;
  net := public._viveres_net(p.gente, p.guerreros);
  if net >= 0 then hok := h;
  elsif p.viveres <= 0 then hok := 0;
  else hok := least(h, p.viveres / (-net));
  end if;
  heff := hok + 0.5 * (h - hok);
  -- lo que ya está sobre la capacidad (botín) no se pierde, pero no crece
  p.piedra := least(p.piedra + heff * public._rate(principal, 'piedra', p.explotacion), greatest(cap, p.piedra));
  p.sal    := least(p.sal    + heff * public._rate(principal, 'sal',    p.explotacion), greatest(cap, p.sal));
  p.cobre  := least(p.cobre  + heff * public._rate(principal, 'cobre',  p.explotacion), greatest(cap, p.cobre));
  p.viveres := greatest(0, least(p.viveres + net * h, greatest(cap, p.viveres)));
  if p.gente < gmax then p.gente := least(gmax, p.gente + hok); end if;
  p.synced_at := p_until;
  return p;
end $$;

create or replace function public._save_port(p public.ports) returns void language sql set search_path = '' as $$
  update public.ports set
    piedra = p.piedra, sal = p.sal, cobre = p.cobre, synced_at = p.synced_at,
    guerreros = p.guerreros, protected_until = p.protected_until,
    explotacion = p.explotacion, almacen = p.almacen, muralla = p.muralla, campamento = p.campamento,
    muralla_danada = p.muralla_danada, viveres = p.viveres, gente = p.gente, hambre = p.hambre
  where cove_id = p.cove_id;
$$;

-- Igual que antes, más el aviso de hambre en la crónica.
create or replace function public._sync(p_cove int) returns public.ports
language plpgsql set search_path = '' as $$
declare
  p public.ports;
  q public.queue;
begin
  select * into p from public.ports where cove_id = p_cove for update;
  if not found then return null; end if;
  for q in select * from public.queue where cove_id = p_cove and finishes_at <= now() order by finishes_at, id loop
    p := public._produce(p, q.finishes_at);
    if q.kind = 'edificio' then
      case q.building
        when 'explotacion' then p.explotacion := q.target_level;
        when 'almacen' then p.almacen := q.target_level;
        when 'muralla' then p.muralla := q.target_level; p.muralla_danada := false;
        when 'campamento' then p.campamento := q.target_level;
      end case;
      insert into public.events (cove_id, kind, data, at)
      values (p_cove, 'construccion', jsonb_build_object('building', q.building, 'level', q.target_level), q.finishes_at);
    else
      p.guerreros := p.guerreros + q.amount;
      insert into public.events (cove_id, kind, data, at)
      values (p_cove, 'guerreros', jsonb_build_object('amount', q.amount), q.finishes_at);
    end if;
    delete from public.queue where id = q.id;
  end loop;
  p := public._produce(p, now());
  if p.viveres <= 0 and not p.hambre then
    p.hambre := true;
    insert into public.events (cove_id, kind, data) values (p_cove, 'hambre', '{}'::jsonb);
  elsif p.viveres > 0 and p.hambre then
    p.hambre := false;
  end if;
  perform public._save_port(p);
  return p;
end $$;

-- =====================================================================
-- Expediciones
-- =====================================================================

create function public._resolve_lair_attack(e public.expeditions) returns void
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
    v_loot := jsonb_build_object('piedra', lp, 'sal', ls, 'cobre', lc, 'viveres', lv);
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

create function public._finish_expedition(e public.expeditions) returns void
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
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'regreso_guarida',
      jsonb_build_object('survivors', e.survivors, 'loot', e.loot), e.returns_at);
  end if;
  perform public._save_port(p);
  update public.expeditions set state = 'fin' where id = e.id;
end $$;

create function public._process_due_expeditions() returns int
language plpgsql set search_path = '' as $$
declare e public.expeditions; n int := 0;
begin
  for e in select * from public.expeditions where state = 'ida' and arrives_at <= now()
           order by arrives_at for update skip locked loop
    perform public._resolve_lair_attack(e); n := n + 1;
  end loop;
  for e in select * from public.expeditions where state = 'vuelta' and returns_at <= now()
           order by returns_at for update skip locked loop
    perform public._finish_expedition(e); n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
-- Piratas que salen a asaltar
-- =====================================================================

create function public._resolve_raid(r public.pirate_raids) returns void
language plpgsql set search_path = '' as $$
declare
  t public.ports;
  l public.lairs;
  hide boolean;
  win boolean;
  d numeric;
  def_losses int := 0;
  protect numeric;
  lp numeric := 0; ls numeric := 0; lc numeric := 0; lv numeric := 0;
  bounty numeric := 0;
  resultado text;
begin
  t := public._sync(r.target_cove);
  select * into l from public.lairs where id = r.lair_id for update;
  update public.pirate_raids set done = true where id = r.id;
  if t.cove_id is null then return; end if;
  hide := r.strength > t.orden_umbral;
  if hide then
    win := true;
  else
    d := (t.guerreros + 5) * (1 + 0.15 * t.muralla * (case when t.muralla_danada then 0.5 else 1 end));
    win := r.strength > d;
    if win then def_losses := ceil(t.guerreros * 0.5);
    else def_losses := floor(t.guerreros * 0.3 * r.strength / d);
    end if;
  end if;
  t.guerreros := greatest(0, t.guerreros - def_losses);
  if win then
    protect := public._bodega(t.almacen) * (case when hide then 2 else 1 end);
    lp := floor(greatest(0, t.piedra - protect) * 0.2);
    ls := floor(greatest(0, t.sal - protect) * 0.2);
    lc := floor(greatest(0, t.cobre - protect) * 0.2);
    lv := floor(greatest(0, t.viveres - protect) * 0.3);
    t.piedra := t.piedra - lp; t.sal := t.sal - ls; t.cobre := t.cobre - lc; t.viveres := t.viveres - lv;
    if t.muralla > 0 and not hide then t.muralla_danada := true; end if;
    -- vuelven a la guarida con su gente
    update public.lairs set strength = least(max_strength, public._lair_strength(l, r.arrives_at) + r.strength),
      updated_at = r.arrives_at where id = l.id;
    resultado := case when hide then 'escondido' else 'saqueado' end;
  else
    -- rechazados: dejan lo que traían y la guarida queda más débil
    bounty := r.strength * 3;
    t.cobre := public._add_capped(t.cobre, bounty, public._cap(t.almacen));
    update public.lairs set strength = public._lair_strength(l, r.arrives_at) + floor(r.strength * 0.3),
      updated_at = r.arrives_at where id = l.id;
    resultado := 'defendido';
  end if;
  perform public._save_port(t);
  insert into public.events (cove_id, kind, data, at) values (r.target_cove, 'piratas', jsonb_build_object(
    'guarida', l.name, 'tipo', l.kind, 'lair', l.id, 'strength', r.strength, 'resultado', resultado,
    'perdidas', def_losses, 'botin', bounty,
    'loot', jsonb_build_object('piedra', lp, 'sal', ls, 'cobre', lc, 'viveres', lv),
    'muralla_danada', t.muralla_danada and win and not hide), r.arrives_at);
end $$;

create function public._process_due_raids() returns int
language plpgsql set search_path = '' as $$
declare r public.pirate_raids; n int := 0;
begin
  for r in select * from public.pirate_raids where not done and arrives_at <= now()
           order by arrives_at for update skip locked loop
    perform public._resolve_raid(r); n := n + 1;
  end loop;
  return n;
end $$;

-- Cada tick (10 min) cada puerto activo tiene ~1 en 80 de que salga una partida
-- hacia él (unas dos al día en todo el mundo con pocos jugadores). Los puertos
-- protegidos o dormidos no reciben piratas.
create function public._spawn_raids(p_chance numeric default 1.0 / 80) returns int
language plpgsql set search_path = '' as $$
declare r record; l public.lairs; s numeric; str int; n int := 0;
begin
  for r in
    select p.cove_id, c.zone, c.x, c.y, public._score(p) as score
      from public.ports p join public.coves c on c.id = p.cove_id
     where coalesce(p.protected_until, now()) <= now()
       and not public._is_dormant(p.owner_id, now())
       and not exists (select 1 from public.pirate_raids x where x.target_cove = p.cove_id and not x.done)
  loop
    continue when random() >= p_chance;
    -- la guarida más cercana que tenga gente
    select * into l from public.lairs g
      where public._lair_strength(g) >= 10
      order by (g.zone <> r.zone), sqrt(power(g.x - r.x, 2) + power(g.y - r.y, 2)) limit 1;
    continue when not found;
    s := public._lair_strength(l);
    str := greatest(3, least(floor(s * 0.6), 4 + floor(r.score * 2)))::int;
    update public.lairs set strength = s - str, updated_at = now() where id = l.id;
    insert into public.pirate_raids (lair_id, target_cove, strength, arrives_at)
    values (l.id, r.cove_id, str, now() + interval '45 minutes');
    n := n + 1;
  end loop;
  return n;
end $$;

-- world_tick: lo de antes, más piratas y expediciones.
alter function public.world_tick() rename to _world_tick_base;
revoke execute on function public._world_tick_base() from public, anon, authenticated;

create function public.world_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; ex int; rd int; sp int;
begin
  ex := public._process_due_expeditions();
  rd := public._process_due_raids();
  base := public._world_tick_base();
  sp := public._spawn_raids();
  return base || jsonb_build_object('expediciones', ex, 'piratas_resueltos', rd, 'piratas_salieron', sp);
end $$;

-- =====================================================================
-- RPC nuevas
-- =====================================================================

create function public.send_expedition(p_destino text, p_people int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  mins numeric;
  per numeric;
begin
  if p_destino not in ('viveres', 'piedra', 'sal', 'cobre') then
    raise exception 'Destino desconocido' using errcode = 'P0001';
  end if;
  if (select count(*) from public.expeditions where cove_id = cove and kind = 'recoleccion' and state <> 'fin') >= 3 then
    raise exception 'Ya hay 3 expediciones afuera: espera que vuelva alguna' using errcode = 'P0001';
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
  end case;
  p.gente := p.gente - p_people;
  perform public._save_port(p);
  insert into public.expeditions (cove_id, kind, destino, people, loot, arrives_at, returns_at, state)
  values (cove, 'recoleccion', p_destino, p_people, jsonb_build_object(p_destino, p_people * per),
          now() + make_interval(secs => mins * 30), now() + make_interval(secs => mins * 60), 'vuelta');
  return public.get_state();
end $$;

create function public.attack_lair(p_lair int, p_troops int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  me public.coves;
  l public.lairs;
  p public.ports;
  secs numeric;
begin
  select * into l from public.lairs where id = p_lair;
  if not found then raise exception 'Esa guarida no existe' using errcode = 'P0001'; end if;
  select * into me from public.coves where id = cove;
  if l.tidal and not public.tide_is_low(now()) then
    raise exception 'La guarida está en una isla: con pleamar no se llega a pie. Espera la bajamar.' using errcode = 'P0001';
  end if;
  if l.zone <> me.zone and not public.tide_is_low(now()) then
    raise exception 'Con pleamar las quebradas están cubiertas: espera la bajamar para cruzar' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.expeditions where cove_id = cove and kind = 'guarida' and lair_id = p_lair and state = 'ida') then
    raise exception 'Ya hay una partida tuya en camino a esa guarida' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  if p_troops is null or p_troops < 1 or p_troops > p.guerreros then
    raise exception 'Tienes % guerreros disponibles', p.guerreros using errcode = 'P0001';
  end if;
  p.guerreros := p.guerreros - p_troops;
  perform public._save_port(p);
  secs := greatest(900, sqrt(power(l.x - me.x, 2) + power(l.y - me.y, 2)) / 1500 * 3600);
  insert into public.expeditions (cove_id, kind, lair_id, troops, arrives_at, returns_at, state)
  values (cove, 'guarida', p_lair, p_troops, now() + make_interval(secs => secs), now() + make_interval(secs => secs * 2), 'ida');
  return public.get_state();
end $$;

-- Salar pescado: 1 de sal conserva 3 de víveres.
create function public.salt_fish(p_sal int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); p public.ports;
begin
  if p_sal is null or p_sal < 1 or p_sal > 100000 then
    raise exception 'Cantidad inválida' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  p := public._spend(p, 0, p_sal, 0);
  p.viveres := public._add_capped(p.viveres, p_sal * 3, public._cap(p.almacen));
  if p.viveres > 0 then p.hambre := false; end if;
  perform public._save_port(p);
  return public.get_state();
end $$;

-- get_state: lo de antes, más expediciones, piratas en camino y guaridas.
alter function public.get_state() rename to _state_base;
revoke execute on function public._state_base() from public, anon, authenticated;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; c int;
begin
  perform public._process_due_expeditions();
  perform public._process_due_raids();
  base := public._state_base();
  if base->'player' is null or base->'player' = 'null'::jsonb then return base; end if;
  c := (base->'player'->>'cove_id')::int;
  return base || jsonb_build_object(
    'expeditions', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'destino', e.destino,
        'lair_id', e.lair_id, 'people', e.people, 'troops', e.troops, 'survivors', e.survivors, 'state', e.state,
        'loot', case when e.kind = 'guarida' then e.loot else null end,
        'departs_at', e.departs_at, 'arrives_at', e.arrives_at, 'returns_at', e.returns_at) order by e.returns_at)
      from public.expeditions e where e.cove_id = c and e.state <> 'fin'), '[]'),
    -- el vigía ve venir a los piratas y calcula más o menos cuántos son
    'pirates', coalesce((select jsonb_agg(jsonb_build_object('lair_id', r.lair_id, 'name', l.name, 'tipo', l.kind,
        'approx', greatest(1, round(r.strength / 5.0) * 5), 'departs_at', r.departs_at, 'arrives_at', r.arrives_at) order by r.arrives_at)
      from public.pirate_raids r join public.lairs l on l.id = r.lair_id where r.target_cove = c and not r.done), '[]'),
    'lairs', (select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'kind', l.kind, 'x', l.x, 'y', l.y,
        'zone', l.zone, 'tidal', l.tidal, 'max', l.max_strength, 'strength', floor(public._lair_strength(l))) order by l.id)
      from public.lairs l)
  );
end $$;

revoke execute on function
  public._gente_max(int), public._viveres_net(numeric, int), public._lair_strength(public.lairs, timestamptz),
  public._resolve_lair_attack(public.expeditions), public._finish_expedition(public.expeditions),
  public._process_due_expeditions(), public._resolve_raid(public.pirate_raids), public._process_due_raids(),
  public._spawn_raids(numeric), public.world_tick()
from public, anon, authenticated;
revoke execute on function
  public.get_state(), public.send_expedition(text, int), public.attack_lair(int, int), public.salt_fish(int)
from public, anon;
grant execute on function
  public.get_state(), public.send_expedition(text, int), public.attack_lair(int, int), public.salt_fish(int)
to authenticated;
