-- =====================================================================
-- The Live 0.5: Fogón, madera y barcas, colonias, trueque y temporadas.
--
--  * Casa del Fogón: el centro de la caleta. Ningún otro edificio puede
--    pasar su nivel. Marca la era (balsas, chalupas, lanchas a vela) y
--    cuántas colonias se pueden tener (1 con Fogón 2, 2 con 5, 3 con 8).
--  * Madera: para el Fogón, las barcas y las colonias. Un poco sale sola
--    del monte (5/h); el resto se tala, se trae de una colonia o se cambia.
--  * Colonias: yacimientos en islas y tierra adentro, cada uno con su veta.
--    Varios jugadores comparten un mismo yacimiento (cupos). La colonia
--    junta su recurso sola y las barcas traen la carga a la caleta.
--  * Trueque: cambiar lo que sobra por lo que falta. El recurso de tu
--    caleta se cambia mejor (8 por cada 10) que los demás (5 por 10).
--  * Temporadas de 4 meses (3 al año): ranking, premio a los 3 primeros
--    (título y oro para la siguiente) y el mundo vuelve a empezar.
-- Debe coincidir con shared/src/rules.ts y shared/src/world.ts.
-- =====================================================================

-- ---------- Columnas nuevas ----------
alter table public.ports
  add column madera numeric not null default 150 check (madera >= 0),
  add column fogon smallint not null default 1,
  add column barcas int not null default 1 check (barcas >= 0);
-- a los que ya juegan, el Fogón les queda a la altura de su mejor edificio
update public.ports set fogon = greatest(1, explotacion, almacen, muralla, campamento);

alter table public.queue drop constraint queue_building_check;
alter table public.queue add constraint queue_building_check
  check (building in ('explotacion', 'almacen', 'muralla', 'campamento', 'fogon'));

-- ---------- Yacimientos y colonias ----------
create table public.colony_sites (
  id int primary key,
  name text not null,
  x int not null,
  y int not null,
  zone smallint not null,
  island boolean not null,
  recurso text not null check (recurso in ('piedra', 'sal', 'cobre', 'madera', 'oro')),
  slots int not null
);
insert into public.colony_sites (id, name, x, y, zone, island, recurso, slots) values
  (1, 'Monte de los Coigües', 700, 430, 0, false, 'madera', 4),
  (2, 'Bosque del Mascarón', 590, 1615, 0, true, 'madera', 3),
  (3, 'Quebrada del Cobre Viejo', 1800, 420, 1, false, 'cobre', 4),
  (4, 'Cantera de los Huesos', 1930, 1700, 1, true, 'piedra', 4),
  (5, 'Bosque de los Huesos', 2060, 1590, 1, true, 'madera', 4),
  (6, 'Alerzal del Norte', 2480, 400, 1, false, 'madera', 4),
  (7, 'Lavadero del Diablo', 3010, 380, 2, false, 'oro', 2),
  (8, 'Guaneras', 3290, 1600, 2, true, 'sal', 4),
  (9, 'Salar Alto', 3620, 430, 2, false, 'sal', 4);

create table public.colonies (
  id bigserial primary key,
  site_id int not null references public.colony_sites (id),
  cove_id int not null references public.ports (cove_id) on delete cascade,
  level smallint not null default 1,
  stock numeric not null default 0,
  synced_at timestamptz not null default now(),
  founded_at timestamptz not null default now(),
  unique (site_id, cove_id)
);

alter table public.expeditions
  add column boats int not null default 0 check (boats >= 0),
  add column site_id int references public.colony_sites (id),
  add column colony_id bigint references public.colonies (id) on delete set null;
alter table public.expeditions drop constraint expeditions_kind_check;
alter table public.expeditions add constraint expeditions_kind_check
  check (kind in ('recoleccion', 'guarida', 'colonia', 'transporte'));
alter table public.expeditions drop constraint expeditions_destino_check;
alter table public.expeditions add constraint expeditions_destino_check
  check (destino in ('viveres', 'piedra', 'sal', 'cobre', 'oro', 'madera'));

-- ---------- Temporadas ----------
create table public.seasons (
  id int primary key,
  name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  closed_at timestamptz
);
-- la primera dura hasta el 1 de mayo; después, cada 4 meses (mayo, septiembre, enero)
insert into public.seasons (id, name, starts_at, ends_at)
values (1, 'Temporada 1', now(), timestamp '2027-05-01 00:00' at time zone 'America/Santiago');

create table public.season_results (
  season_id int not null references public.seasons (id),
  place int not null,
  player_id uuid references public.players (id) on delete set null,
  player_name text not null,
  cove_name text not null,
  score numeric not null,
  prize text not null,
  primary key (season_id, place)
);

alter table public.colony_sites enable row level security;
alter table public.colonies enable row level security;
alter table public.seasons enable row level security;
alter table public.season_results enable row level security;
create policy "yacimientos visibles" on public.colony_sites for select to authenticated using (true);
create policy "mis colonias" on public.colonies for select to authenticated
  using (cove_id in (select cove_id from public.ports where owner_id = (select auth.uid())));
create policy "temporadas visibles" on public.seasons for select to authenticated using (true);
create policy "ganadores visibles" on public.season_results for select to authenticated using (true);
revoke insert, update, delete, truncate on public.colony_sites, public.colonies, public.seasons, public.season_results
  from anon, authenticated;

-- =====================================================================
-- Reglas
-- =====================================================================

create function public._era(fogon int) returns int
language sql immutable set search_path = '' as $$ select case when fogon >= 7 then 3 when fogon >= 4 then 2 else 1 end; $$;

create function public._colonias_max(fogon int) returns int
language sql immutable set search_path = '' as $$ select ((fogon + 1) / 3)::int; $$;

create function public._barca_carga(fogon int) returns int
language sql immutable set search_path = '' as $$ select (array[100, 250, 500])[public._era(fogon)]; $$;

create function public._barcas_max(fogon int) returns int
language sql immutable set search_path = '' as $$ select 2 + 2 * fogon; $$;

create function public._boats_out(p_cove int) returns int
language sql stable set search_path = '' as $$
  select coalesce(sum(boats), 0)::int from public.expeditions where cove_id = p_cove and state <> 'fin';
$$;

create function public._colony_rate(recurso text, lvl int) returns numeric
language sql immutable set search_path = '' as $$
  select case recurso when 'oro' then 0.4 when 'madera' then 20 else 15 end * lvl;
$$;

create function public._colony_cap(recurso text, lvl int) returns numeric
language sql immutable set search_path = '' as $$
  select case recurso when 'oro' then 25 else 500 end * lvl::numeric;
$$;

-- Stock de la colonia hasta `at_ts` (no guarda).
create function public._colony_stock(c public.colonies, at_ts timestamptz default now()) returns numeric
language sql stable set search_path = '' as $$
  select greatest(c.stock, least(public._colony_cap(s.recurso, c.level),
    c.stock + public._colony_rate(s.recurso, c.level) * greatest(0, extract(epoch from (at_ts - c.synced_at)) / 3600.0)))
  from public.colony_sites s where s.id = c.site_id;
$$;

-- Viaje en barca: 1200 unidades de mapa por hora, mínimo 15 minutos.
create function public._sail_secs(p_cove int, p_site int) returns numeric
language sql stable set search_path = '' as $$
  select greatest(900, sqrt(power(s.x - c.x, 2) + power(s.y - c.y, 2)) / 1200 * 3600)
  from public.coves c, public.colony_sites s where c.id = p_cove and s.id = p_site;
$$;

create or replace function public._build_cost(b text, lvl int,
  out piedra numeric, out sal numeric, out cobre numeric, out secs int)
language plpgsql immutable set search_path = '' as $$
declare k numeric := power(1.7, lvl - 1);
begin
  case b
    when 'explotacion' then piedra := 60; sal := 40; cobre := 20; secs := 30;
    when 'almacen'     then piedra := 80; sal := 30; cobre := 10; secs := 40;
    when 'muralla'     then piedra := 120; sal := 20; cobre := 10; secs := 45;
    when 'campamento'  then piedra := 50; sal := 60; cobre := 40; secs := 30;
    when 'fogon'       then piedra := 100; sal := 60; cobre := 40; secs := 50;
    else raise exception 'Edificio desconocido: %', b;
  end case;
  piedra := round(piedra * k); sal := round(sal * k); cobre := round(cobre * k);
  secs := secs * 60 * power(2, lvl - 1)::int;
end $$;

create function public._madera_obra(b text, lvl int) returns numeric
language sql immutable set search_path = '' as $$
  select case when b = 'fogon' then round(50 * power(1.7, lvl - 1)) else 0 end;
$$;

-- Puntaje de la temporada: edificios, Fogón, guerreros y colonias.
create function public._rank_score(p public.ports) returns numeric
language sql stable set search_path = '' as $$
  select public._score(p) + p.fogon
    + coalesce((select sum(level) * 2 from public.colonies c where c.cove_id = p.cove_id), 0);
$$;

-- Producción: igual que antes, más la madera del monte.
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
  p.piedra := least(p.piedra + heff * public._rate(principal, 'piedra', p.explotacion), greatest(cap, p.piedra));
  p.sal    := least(p.sal    + heff * public._rate(principal, 'sal',    p.explotacion), greatest(cap, p.sal));
  p.cobre  := least(p.cobre  + heff * public._rate(principal, 'cobre',  p.explotacion), greatest(cap, p.cobre));
  p.madera := least(p.madera + heff * 5, greatest(cap, p.madera));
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
    muralla_danada = p.muralla_danada, viveres = p.viveres, gente = p.gente, hambre = p.hambre, oro = p.oro,
    madera = p.madera, fogon = p.fogon, barcas = p.barcas
  where cove_id = p.cove_id;
$$;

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
        when 'fogon' then p.fogon := q.target_level;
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

create or replace function public.build(p_building text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  cur int;
  queued int;
  lvl int;
  c record;
  mad numeric;
  start_at timestamptz;
begin
  p := public._sync(cove);
  cur := case p_building when 'explotacion' then p.explotacion when 'almacen' then p.almacen
                         when 'muralla' then p.muralla when 'campamento' then p.campamento when 'fogon' then p.fogon end;
  if cur is null then raise exception 'Edificio desconocido' using errcode = 'P0001'; end if;
  if (select count(*) from public.queue where cove_id = cove and kind = 'edificio') >= 3 then
    raise exception 'La cola de construcción está llena (máximo 3)' using errcode = 'P0001';
  end if;
  select count(*) into queued from public.queue where cove_id = cove and building = p_building;
  lvl := cur + queued + 1;
  if lvl > 10 then raise exception 'Nivel máximo alcanzado' using errcode = 'P0001'; end if;
  -- ningún edificio pasa al Fogón
  if p_building <> 'fogon' and lvl > p.fogon then
    raise exception 'Primero sube el Fogón: ningún edificio puede pasar su nivel (el Fogón está en %)', p.fogon using errcode = 'P0001';
  end if;
  select * into c from public._build_cost(p_building, lvl);
  if p.oro < public._oro_nivel(lvl) then
    raise exception 'Para el nivel % hace falta % de oro (tienes %)', lvl, public._oro_nivel(lvl), floor(p.oro) using errcode = 'P0001';
  end if;
  mad := public._madera_obra(p_building, lvl);
  if p.madera < mad then
    raise exception 'Hace falta % de madera (tienes %)', mad, floor(p.madera) using errcode = 'P0001';
  end if;
  p := public._spend(p, c.piedra, c.sal, c.cobre);
  p.oro := p.oro - public._oro_nivel(lvl);
  p.madera := p.madera - mad;
  perform public._save_port(p);
  select greatest(now(), coalesce(max(finishes_at), now())) into start_at
    from public.queue where cove_id = cove and kind = 'edificio';
  insert into public.queue (cove_id, kind, building, target_level, starts_at, finishes_at)
  values (cove, 'edificio', p_building, lvl, start_at, start_at + make_interval(secs => c.secs));
  return public.get_state();
end $$;

-- =====================================================================
-- Expediciones: madera, colonias y transporte
-- =====================================================================

create or replace function public.send_expedition(p_destino text, p_people int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  mins numeric;
  per numeric;
begin
  if p_destino not in ('viveres', 'piedra', 'sal', 'cobre', 'oro', 'madera') then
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
    when 'madera' then mins := 60; per := 12;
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

-- Llegan los colonos: si hay sitio se instalan; si no, vuelven.
create function public._resolve_colony(e public.expeditions) returns void
language plpgsql set search_path = '' as $$
declare s public.colony_sites; used int;
begin
  select * into s from public.colony_sites where id = e.site_id for update;
  select count(*) into used from public.colonies where site_id = s.id;
  if used >= s.slots or exists (select 1 from public.colonies where site_id = s.id and cove_id = e.cove_id) then
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'colonia',
      jsonb_build_object('sitio', s.name, 'recurso', s.recurso, 'resultado', 'lleno'), e.arrives_at);
    update public.expeditions set state = 'vuelta', loot = jsonb_build_object('fallo', true) where id = e.id;
    return;
  end if;
  insert into public.colonies (site_id, cove_id, synced_at, founded_at) values (s.id, e.cove_id, e.arrives_at, e.arrives_at);
  insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'colonia',
    jsonb_build_object('sitio', s.name, 'recurso', s.recurso, 'resultado', 'fundada', 'isla', s.island), e.arrives_at);
  -- los colonos se quedan; la barca vuelve vacía
  update public.expeditions set state = 'vuelta', loot = '{}'::jsonb where id = e.id;
end $$;

create or replace function public._finish_expedition(e public.expeditions) returns void
language plpgsql set search_path = '' as $$
declare p public.ports; cap numeric; amt numeric; robado boolean := false; k text; v numeric;
begin
  p := public._sync(e.cove_id);
  if p.cove_id is null then
    update public.expeditions set state = 'fin' where id = e.id;
    return;
  end if;
  cap := public._cap(p.almacen);
  if e.kind = 'recoleccion' then
    amt := coalesce((e.loot->>e.destino)::numeric, 0);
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
      when 'madera' then p.madera := public._add_capped(p.madera, amt, cap);
      when 'oro' then p.oro := p.oro + amt;
    end case;
    p.gente := p.gente + e.people;
    if p.viveres > 0 then p.hambre := false; end if;
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'expedicion', jsonb_build_object(
      'destino', e.destino, 'people', e.people, 'amount', amt, 'robado', robado), e.returns_at);
  elsif e.kind = 'guarida' then
    p.guerreros := p.guerreros + coalesce(e.survivors, 0);
    p.piedra := public._add_capped(p.piedra, coalesce((e.loot->>'piedra')::numeric, 0), cap);
    p.sal := public._add_capped(p.sal, coalesce((e.loot->>'sal')::numeric, 0), cap);
    p.cobre := public._add_capped(p.cobre, coalesce((e.loot->>'cobre')::numeric, 0), cap);
    p.viveres := public._add_capped(p.viveres, coalesce((e.loot->>'viveres')::numeric, 0), cap);
    p.oro := p.oro + coalesce((e.loot->>'oro')::numeric, 0);
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'regreso_guarida',
      jsonb_build_object('survivors', e.survivors, 'loot', e.loot), e.returns_at);
  elsif e.kind = 'colonia' then
    -- si no hubo sitio, los colonos vuelven a casa
    if coalesce((e.loot->>'fallo')::boolean, false) then p.gente := p.gente + e.people; end if;
  elsif e.kind = 'transporte' then
    for k, v in select key, value::numeric from jsonb_each_text(coalesce(e.loot, '{}'::jsonb)) loop
      case k
        when 'piedra' then p.piedra := public._add_capped(p.piedra, v, cap);
        when 'sal' then p.sal := public._add_capped(p.sal, v, cap);
        when 'cobre' then p.cobre := public._add_capped(p.cobre, v, cap);
        when 'madera' then p.madera := public._add_capped(p.madera, v, cap);
        when 'oro' then p.oro := p.oro + v;
        else null;
      end case;
    end loop;
    insert into public.events (cove_id, kind, data, at) values (e.cove_id, 'carga', jsonb_build_object(
      'sitio', (select name from public.colony_sites where id = e.site_id), 'boats', e.boats, 'loot', e.loot), e.returns_at);
  end if;
  perform public._save_port(p);
  update public.expeditions set state = 'fin' where id = e.id;
end $$;

create or replace function public._process_due_expeditions() returns int
language plpgsql set search_path = '' as $$
declare e public.expeditions; n int := 0;
begin
  for e in select * from public.expeditions where state = 'ida' and arrives_at <= now()
           order by arrives_at for update skip locked loop
    if e.kind = 'colonia' then perform public._resolve_colony(e);
    else perform public._resolve_lair_attack(e);
    end if;
    n := n + 1;
  end loop;
  for e in select * from public.expeditions where state = 'vuelta' and returns_at <= now()
           order by returns_at for update skip locked loop
    perform public._finish_expedition(e); n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
-- RPC nuevas: colonias, barcas y trueque
-- =====================================================================

create function public.found_colony(p_site int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  s public.colony_sites;
  mine int;
  used int;
  secs numeric;
begin
  select * into s from public.colony_sites where id = p_site;
  if not found then raise exception 'Ese lugar no existe' using errcode = 'P0001'; end if;
  p := public._sync(cove);
  select count(*) into mine from (
    select 1 from public.colonies where cove_id = cove
    union all select 1 from public.expeditions where cove_id = cove and kind = 'colonia' and state = 'ida') x;
  if mine >= public._colonias_max(p.fogon) then
    raise exception 'Con el Fogón en nivel % puedes tener % colonia(s). Súbelo para fundar más (1 con nivel 2, 2 con 5, 3 con 8).',
      p.fogon, public._colonias_max(p.fogon) using errcode = 'P0001';
  end if;
  if exists (select 1 from public.colonies where cove_id = cove and site_id = p_site)
     or exists (select 1 from public.expeditions where cove_id = cove and site_id = p_site and kind = 'colonia' and state = 'ida') then
    raise exception 'Ya tienes gente en ese lugar' using errcode = 'P0001';
  end if;
  select count(*) into used from public.colonies where site_id = p_site;
  if used >= s.slots then raise exception 'Ese lugar ya no tiene sitio: está ocupado por otras caletas' using errcode = 'P0001'; end if;
  if p.barcas - public._boats_out(cove) < 1 then
    raise exception 'Necesitas una barca libre para llevar a los colonos' using errcode = 'P0001';
  end if;
  if floor(p.gente) - 2 < 5 then
    raise exception 'Hacen falta 5 colonos y que 2 se queden en la caleta' using errcode = 'P0001';
  end if;
  if p.madera < 100 then raise exception 'Hace falta 100 de madera para levantar la colonia (tienes %)', floor(p.madera) using errcode = 'P0001'; end if;
  if p.viveres < 50 then raise exception 'Los colonos necesitan 50 víveres para el viaje' using errcode = 'P0001'; end if;
  p := public._spend(p, 60, 40, 0);
  p.madera := p.madera - 100;
  p.viveres := p.viveres - 50;
  p.gente := p.gente - 5;
  perform public._save_port(p);
  secs := public._sail_secs(cove, p_site);
  insert into public.expeditions (cove_id, kind, site_id, people, boats, arrives_at, returns_at, state)
  values (cove, 'colonia', p_site, 5, 1, now() + make_interval(secs => secs), now() + make_interval(secs => secs * 2), 'ida');
  return public.get_state();
end $$;

create function public.upgrade_colony(p_colony bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  c public.colonies;
  p public.ports;
  lvl int;
  k numeric;
  oro numeric;
begin
  select * into c from public.colonies where id = p_colony and cove_id = cove for update;
  if not found then raise exception 'Esa colonia no es tuya' using errcode = 'P0001'; end if;
  lvl := c.level + 1;
  if lvl > 5 then raise exception 'La colonia ya está en su nivel máximo (5)' using errcode = 'P0001'; end if;
  p := public._sync(cove);
  k := power(1.8, lvl - 2);
  oro := greatest(0, lvl - 3) * 5;
  if p.madera < round(80 * k) then raise exception 'Hace falta % de madera', round(80 * k) using errcode = 'P0001'; end if;
  if p.oro < oro then raise exception 'Hace falta % de oro', oro using errcode = 'P0001'; end if;
  p := public._spend(p, round(60 * k), 0, round(30 * k));
  p.madera := p.madera - round(80 * k);
  p.oro := p.oro - oro;
  perform public._save_port(p);
  update public.colonies set stock = public._colony_stock(c), synced_at = now(), level = lvl where id = c.id;
  return public.get_state();
end $$;

create function public.ship_cargo(p_colony bigint, p_boats int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  c public.colonies;
  s public.colony_sites;
  p public.ports;
  stock numeric;
  carga int;
  take numeric;
  boats int;
  secs numeric;
begin
  select * into c from public.colonies where id = p_colony and cove_id = cove for update;
  if not found then raise exception 'Esa colonia no es tuya' using errcode = 'P0001'; end if;
  select * into s from public.colony_sites where id = c.site_id;
  p := public._sync(cove);
  if p_boats is null or p_boats < 1 or p_boats > p.barcas - public._boats_out(cove) then
    raise exception 'Tienes % barca(s) libre(s)', greatest(0, p.barcas - public._boats_out(cove)) using errcode = 'P0001';
  end if;
  stock := floor(public._colony_stock(c));
  if stock < 1 then raise exception 'La colonia todavía no junta carga' using errcode = 'P0001'; end if;
  carga := public._barca_carga(p.fogon);
  boats := least(p_boats, ceil(stock / carga)::int);
  take := least(stock, boats * carga);
  update public.colonies set stock = public._colony_stock(c) - take, synced_at = now() where id = c.id;
  secs := public._sail_secs(cove, s.id);
  insert into public.expeditions (cove_id, kind, site_id, colony_id, boats, loot, arrives_at, returns_at, state)
  values (cove, 'transporte', s.id, c.id, boats, jsonb_build_object(s.recurso, take),
          now() + make_interval(secs => secs), now() + make_interval(secs => secs * 2), 'vuelta');
  return public.get_state();
end $$;

create function public.build_boats(p_n int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  era int;
  mad numeric; cob numeric; sal numeric;
begin
  if p_n is null or p_n < 1 or p_n > 20 then raise exception 'Cantidad inválida' using errcode = 'P0001'; end if;
  p := public._sync(cove);
  if p.barcas + p_n > public._barcas_max(p.fogon) then
    raise exception 'Con el Fogón en nivel % caben % barcas en la caleta', p.fogon, public._barcas_max(p.fogon) using errcode = 'P0001';
  end if;
  era := public._era(p.fogon);
  mad := (array[40, 80, 150])[era] * p_n;
  cob := (array[0, 20, 40])[era] * p_n;
  sal := (array[0, 0, 20])[era] * p_n;
  if p.madera < mad then raise exception 'Hace falta % de madera (tienes %)', mad, floor(p.madera) using errcode = 'P0001'; end if;
  p := public._spend(p, 0, sal, cob);
  p.madera := p.madera - mad;
  p.barcas := p.barcas + p_n;
  perform public._save_port(p);
  return public.get_state();
end $$;

-- Trueque en la feria: 10 del recurso de tu caleta dan 8; 10 de otro, 5.
create function public.barter(p_dar text, p_cantidad int, p_recibir text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  principal text;
  tengo numeric;
  recibe numeric;
  cap numeric;
begin
  if p_dar not in ('piedra', 'sal', 'cobre', 'madera', 'viveres') or p_recibir not in ('piedra', 'sal', 'cobre', 'madera', 'viveres')
     or p_dar = p_recibir then
    raise exception 'Ese trueque no se puede' using errcode = 'P0001';
  end if;
  if p_cantidad is null or p_cantidad < 10 or p_cantidad > 10000 then
    raise exception 'Se cambia de a 10 o más' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  select c.recurso::text into principal from public.coves c where c.id = cove;
  tengo := case p_dar when 'piedra' then p.piedra when 'sal' then p.sal when 'cobre' then p.cobre
                      when 'madera' then p.madera else p.viveres end;
  if tengo < p_cantidad then raise exception 'Tienes % de %', floor(tengo), p_dar using errcode = 'P0001'; end if;
  recibe := floor(p_cantidad * case when p_dar = principal then 0.8 else 0.5 end);
  cap := public._cap(p.almacen);
  case p_dar
    when 'piedra' then p.piedra := p.piedra - p_cantidad;
    when 'sal' then p.sal := p.sal - p_cantidad;
    when 'cobre' then p.cobre := p.cobre - p_cantidad;
    when 'madera' then p.madera := p.madera - p_cantidad;
    else p.viveres := p.viveres - p_cantidad;
  end case;
  case p_recibir
    when 'piedra' then p.piedra := public._add_capped(p.piedra, recibe, cap);
    when 'sal' then p.sal := public._add_capped(p.sal, recibe, cap);
    when 'cobre' then p.cobre := public._add_capped(p.cobre, recibe, cap);
    when 'madera' then p.madera := public._add_capped(p.madera, recibe, cap);
    else p.viveres := public._add_capped(p.viveres, recibe, cap); p.hambre := false;
  end case;
  perform public._save_port(p);
  return public.get_state();
end $$;

-- =====================================================================
-- Temporadas
-- =====================================================================

-- Cierra la temporada vencida: premia a los 3 primeros y reinicia el mundo.
create function public._close_season() returns int
language plpgsql set search_path = '' as $$
declare
  s public.seasons;
  r record;
  premios text[] := array['Señor de la Pleamar', 'Capitán de la Costa', 'Vigía de Honor'];
  bonus int[] := array[30, 20, 10];
  winners jsonb := '[]'::jsonb;
begin
  select * into s from public.seasons where closed_at is null order by id limit 1 for update;
  if not found or s.ends_at > now() then return 0; end if;

  for r in
    select row_number() over (order by public._rank_score(p) desc, p.cove_id) as place,
           pl.id as player_id, pl.name, c.name as cove_name, public._rank_score(p) as score
      from public.ports p join public.players pl on pl.id = p.owner_id join public.coves c on c.id = p.cove_id
     order by place limit 3
  loop
    insert into public.season_results (season_id, place, player_id, player_name, cove_name, score, prize)
    values (s.id, r.place, r.player_id, r.name, r.cove_name, r.score, premios[r.place]);
    winners := winners || jsonb_build_object('place', r.place, 'name', r.name, 'cove', r.cove_name, 'prize', premios[r.place]);
  end loop;

  -- la crónica de cada uno cuenta cómo terminó
  insert into public.events (cove_id, kind, data)
  select p.cove_id, 'temporada', jsonb_build_object('season', s.name, 'winners', winners,
    'place', (select place from public.season_results sr where sr.season_id = s.id and sr.player_id = p.owner_id))
  from public.ports p;

  -- el mundo vuelve a empezar
  delete from public.expeditions;
  delete from public.colonies;
  delete from public.queue;
  delete from public.marches;
  delete from public.pirate_raids;
  delete from public.node_harvests;
  update public.lairs set strength = max_strength, updated_at = now();
  update public.ports p set
    piedra = 200, sal = 200, cobre = 120, madera = 150, viveres = 200, gente = 12, hambre = false,
    guerreros = 10, explotacion = 1, almacen = 1, muralla = 0, campamento = 1, fogon = 1, barcas = 1,
    muralla_danada = false, protected_until = now() + interval '72 hours', synced_at = now(),
    oro = 5 + coalesce((select bonus[sr.place] from public.season_results sr where sr.season_id = s.id and sr.player_id = p.owner_id), 0);

  update public.seasons set closed_at = now() where id = s.id;
  insert into public.seasons (id, name, starts_at, ends_at)
  values (s.id + 1, 'Temporada ' || (s.id + 1), s.ends_at, s.ends_at + interval '4 months');
  insert into public.world_log (kind, data) values ('temporada', jsonb_build_object('season', s.name, 'winners', winners));
  return 1;
end $$;

create or replace function public.world_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; ex int; rd int; sp int; ts int;
begin
  ts := public._close_season();
  ex := public._process_due_expeditions();
  rd := public._process_due_raids();
  base := public._world_tick_base();
  sp := public._spawn_raids();
  return base || jsonb_build_object('expediciones', ex, 'piratas_resueltos', rd, 'piratas_salieron', sp, 'temporada_cerrada', ts);
end $$;

create function public.get_ranking() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); s public.seasons;
begin
  select * into s from public.seasons where closed_at is null order by id limit 1;
  return jsonb_build_object(
    'season', jsonb_build_object('id', s.id, 'name', s.name, 'starts_at', s.starts_at, 'ends_at', s.ends_at),
    'top', coalesce((select jsonb_agg(x order by x.place) from (
        select row_number() over (order by public._rank_score(p) desc, p.cove_id) as place,
               pl.name, c.name as cove, round(public._rank_score(p), 1) as score, pl.id = uid as me
          from public.ports p join public.players pl on pl.id = p.owner_id join public.coves c on c.id = p.cove_id) x
        where x.place <= 20 or x.me), '[]'),
    'winners', coalesce((select jsonb_agg(jsonb_build_object('season', se.name, 'place', r.place, 'name', r.player_name,
        'cove', r.cove_name, 'score', r.score, 'prize', r.prize) order by r.season_id desc, r.place)
      from public.season_results r join public.seasons se on se.id = r.season_id), '[]')
  );
end $$;

-- get_state: lo de antes, más colonias, yacimientos y temporada.
alter function public.get_state() rename to _state_v2;
revoke execute on function public._state_v2() from public, anon, authenticated;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; c int; f int;
begin
  base := public._state_v2();
  if base->'player' is null or base->'player' = 'null'::jsonb then return base; end if;
  c := (base->'player'->>'cove_id')::int;
  f := (base->'port'->>'fogon')::int;
  return base || jsonb_build_object(
    -- las expediciones, ahora con barcas, yacimiento y carga
    'expeditions', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'destino', e.destino,
        'lair_id', e.lair_id, 'site_id', e.site_id, 'people', e.people, 'troops', e.troops, 'boats', e.boats,
        'survivors', e.survivors, 'state', e.state,
        'loot', case when e.kind in ('guarida', 'transporte') then e.loot else null end,
        'departs_at', e.departs_at, 'arrives_at', e.arrives_at, 'returns_at', e.returns_at) order by e.returns_at)
      from public.expeditions e where e.cove_id = c and e.state <> 'fin'), '[]'),
    'colonies', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'site_id', k.site_id, 'level', k.level,
        'stock', floor(public._colony_stock(k)), 'rate', public._colony_rate(s.recurso, k.level),
        'cap', public._colony_cap(s.recurso, k.level), 'founded_at', k.founded_at) order by k.founded_at)
      from public.colonies k join public.colony_sites s on s.id = k.site_id where k.cove_id = c), '[]'),
    'sites', (select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'x', s.x, 'y', s.y, 'zone', s.zone,
        'island', s.island, 'recurso', s.recurso, 'slots', s.slots,
        'colonos', coalesce((select jsonb_agg(pl.name order by k.founded_at) from public.colonies k
            join public.ports p on p.cove_id = k.cove_id join public.players pl on pl.id = p.owner_id where k.site_id = s.id), '[]'),
        'sail_secs', round(public._sail_secs(c, s.id))) order by s.id)
      from public.colony_sites s),
    'fleet', jsonb_build_object('out', public._boats_out(c), 'max', public._barcas_max(f), 'carga', public._barca_carga(f),
        'era', public._era(f), 'colonias_max', public._colonias_max(f)),
    'season', (select jsonb_build_object('id', s.id, 'name', s.name, 'ends_at', s.ends_at)
      from public.seasons s where s.closed_at is null order by s.id limit 1)
  );
end $$;

revoke execute on function
  public._era(int), public._colonias_max(int), public._barca_carga(int), public._barcas_max(int), public._boats_out(int),
  public._colony_rate(text, int), public._colony_cap(text, int), public._colony_stock(public.colonies, timestamptz),
  public._sail_secs(int, int), public._madera_obra(text, int), public._rank_score(public.ports),
  public._resolve_colony(public.expeditions), public._close_season(), public.world_tick()
from public, anon, authenticated;
revoke execute on function
  public.get_state(), public.found_colony(int), public.upgrade_colony(bigint), public.ship_cargo(bigint, int),
  public.build_boats(int), public.barter(text, int, text), public.get_ranking()
from public, anon;
grant execute on function
  public.get_state(), public.found_colony(int), public.upgrade_colony(bigint), public.ship_cargo(bigint, int),
  public.build_boats(int), public.barter(text, int, text), public.get_ranking()
to authenticated;
