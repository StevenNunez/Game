-- Pleamar 0.1: esquema y reglas del mundo.
-- Todo cambio de estado pasa por funciones RPC (security definer) que validan
-- con auth.uid(); los clientes solo pueden leer lo suyo (RLS).

-- =====================================================================
-- Tablas
-- =====================================================================

create type public.recurso as enum ('piedra', 'sal', 'cobre');

create table public.coves (
  id int primary key,
  name text not null unique,
  x int not null,
  y int not null,
  zone smallint not null,
  recurso public.recurso not null
);

create table public.nodes (
  id int primary key,
  kind text not null check (kind in ('veta', 'restos')),
  recurso public.recurso,            -- null en restos: dan de todo un poco
  x int not null,
  y int not null,
  tidal boolean not null,            -- true: solo se alcanza en bajamar
  amount int not null
);

create table public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null unique check (char_length(name) between 2 and 20),
  cove_id int unique references public.coves (id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  chronicle_read_at timestamptz not null default now()
);

create table public.ports (
  cove_id int primary key references public.coves (id),
  owner_id uuid not null unique references public.players (id) on delete cascade,
  piedra numeric not null default 0,
  sal numeric not null default 0,
  cobre numeric not null default 0,
  synced_at timestamptz not null default now(),
  guerreros int not null default 0 check (guerreros >= 0),
  protected_until timestamptz,
  explotacion smallint not null default 1,
  almacen smallint not null default 1,
  muralla smallint not null default 0,
  campamento smallint not null default 1,
  muralla_danada boolean not null default false,
  -- órdenes permanentes
  orden_umbral int not null default 15 check (orden_umbral >= 0),  -- defender si atacan con <= umbral; si son más, esconder la carga
  orden_vender boolean not null default false,                     -- vender lo que pase del 80% del almacén
  orden_reconstruir boolean not null default true                  -- reparar la muralla dañada
);

create table public.queue (
  id bigserial primary key,
  cove_id int not null references public.ports (cove_id) on delete cascade,
  kind text not null check (kind in ('edificio', 'guerreros')),
  building text check (building in ('explotacion', 'almacen', 'muralla', 'campamento')),
  target_level smallint,
  amount int,
  starts_at timestamptz not null,
  finishes_at timestamptz not null
);
create index queue_cove_idx on public.queue (cove_id, finishes_at);

create table public.marches (
  id bigserial primary key,
  attacker_cove int not null references public.ports (cove_id) on delete cascade,
  target_cove int not null references public.coves (id),
  troops int not null check (troops > 0),
  survivors int,
  loot jsonb,
  departs_at timestamptz not null default now(),
  arrives_at timestamptz not null,
  returns_at timestamptz,
  state text not null default 'ida' check (state in ('ida', 'vuelta', 'fin'))
);
create index marches_ida_idx on public.marches (arrives_at) where state = 'ida';
create index marches_vuelta_idx on public.marches (returns_at) where state = 'vuelta';
create index marches_target_idx on public.marches (target_cove) where state = 'ida';

-- Hechos de cada puerto: con ellos se arma la crónica.
create table public.events (
  id bigserial primary key,
  cove_id int not null references public.ports (cove_id) on delete cascade,
  kind text not null,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index events_cove_idx on public.events (cove_id, at desc);

-- Lo que le pasa a todo el mundo (mareas, precios).
create table public.world_log (
  id bigserial primary key,
  kind text not null,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index world_log_at_idx on public.world_log (at desc);

-- Precio en sal de cada unidad de piedra o cobre en el mercader.
create table public.market (
  recurso public.recurso primary key check (recurso <> 'sal'),
  price numeric not null
);
insert into public.market values ('piedra', 1.0), ('cobre', 1.5);

create table public.node_harvests (
  player_id uuid not null references public.players (id) on delete cascade,
  node_id int not null references public.nodes (id),
  at timestamptz not null default now(),
  primary key (player_id, node_id)
);

-- =====================================================================
-- RLS: lectura de lo propio; nadie escribe directo.
-- =====================================================================

alter table public.coves enable row level security;
alter table public.nodes enable row level security;
alter table public.players enable row level security;
alter table public.ports enable row level security;
alter table public.queue enable row level security;
alter table public.marches enable row level security;
alter table public.events enable row level security;
alter table public.world_log enable row level security;
alter table public.market enable row level security;
alter table public.node_harvests enable row level security;

create policy "mundo visible" on public.coves for select to authenticated using (true);
create policy "nodos visibles" on public.nodes for select to authenticated using (true);
create policy "bitácora visible" on public.world_log for select to authenticated using (true);
create policy "precios visibles" on public.market for select to authenticated using (true);
create policy "mi jugador" on public.players for select to authenticated using (id = (select auth.uid()));
create policy "mi puerto" on public.ports for select to authenticated using (owner_id = (select auth.uid()));
create policy "mi cola" on public.queue for select to authenticated
  using (cove_id in (select cove_id from public.ports where owner_id = (select auth.uid())));
create policy "mis eventos" on public.events for select to authenticated
  using (cove_id in (select cove_id from public.ports where owner_id = (select auth.uid())));
create policy "mis marchas" on public.marches for select to authenticated
  using (attacker_cove in (select cove_id from public.ports where owner_id = (select auth.uid())));
create policy "mis hallazgos" on public.node_harvests for select to authenticated using (player_id = (select auth.uid()));

revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- =====================================================================
-- Reglas (deben coincidir con shared/src/rules.ts y shared/src/world.ts)
-- =====================================================================

create function public.tide_is_low(ts timestamptz default now())
returns boolean language sql stable set search_path = '' as $$
  select mod(extract(epoch from ts) - extract(epoch from timestamptz '2026-01-01 00:00:00+00'), 259200) < 129600;
$$;

create function public._cap(almacen int) returns numeric language sql immutable set search_path = '' as $$
  select 3360::numeric * almacen;
$$;

create function public._bodega(almacen int) returns numeric language sql immutable set search_path = '' as $$
  select 300::numeric * almacen;
$$;

create function public._rate(principal public.recurso, r public.recurso, explotacion int)
returns numeric language sql immutable set search_path = '' as $$
  select case when principal = r then 20::numeric * explotacion else 3::numeric end;
$$;

create function public._build_cost(b text, lvl int,
  out piedra numeric, out sal numeric, out cobre numeric, out secs int)
language plpgsql immutable set search_path = '' as $$
declare k numeric := power(1.7, lvl - 1);
begin
  case b
    when 'explotacion' then piedra := 60; sal := 40; cobre := 20; secs := 30;
    when 'almacen'     then piedra := 80; sal := 30; cobre := 10; secs := 40;
    when 'muralla'     then piedra := 120; sal := 20; cobre := 10; secs := 45;
    when 'campamento'  then piedra := 50; sal := 60; cobre := 40; secs := 30;
    else raise exception 'Edificio desconocido: %', b;
  end case;
  piedra := round(piedra * k); sal := round(sal * k); cobre := round(cobre * k);
  secs := secs * 60 * power(2, lvl - 1)::int;
end $$;

create function public._score(p public.ports) returns numeric language sql immutable set search_path = '' as $$
  select (p.explotacion + p.almacen + p.muralla + p.campamento)::numeric + p.guerreros / 10.0;
$$;

-- =====================================================================
-- Producción calculada al leer
-- =====================================================================

create function public._produce(p public.ports, p_until timestamptz)
returns public.ports language plpgsql stable set search_path = '' as $$
declare
  h numeric;
  principal public.recurso;
  cap numeric := public._cap(p.almacen);
begin
  if p_until <= p.synced_at then return p; end if;
  h := extract(epoch from (p_until - p.synced_at)) / 3600.0;
  select c.recurso into principal from public.coves c where c.id = p.cove_id;
  -- lo que ya está sobre la capacidad (botín) no se pierde, pero no crece
  p.piedra := least(p.piedra + h * public._rate(principal, 'piedra', p.explotacion), greatest(cap, p.piedra));
  p.sal    := least(p.sal    + h * public._rate(principal, 'sal',    p.explotacion), greatest(cap, p.sal));
  p.cobre  := least(p.cobre  + h * public._rate(principal, 'cobre',  p.explotacion), greatest(cap, p.cobre));
  p.synced_at := p_until;
  return p;
end $$;

create function public._save_port(p public.ports) returns void language sql set search_path = '' as $$
  update public.ports set
    piedra = p.piedra, sal = p.sal, cobre = p.cobre, synced_at = p.synced_at,
    guerreros = p.guerreros, protected_until = p.protected_until,
    explotacion = p.explotacion, almacen = p.almacen, muralla = p.muralla, campamento = p.campamento,
    muralla_danada = p.muralla_danada
  where cove_id = p.cove_id;
$$;

-- Bloquea el puerto, aplica construcciones terminadas y producción hasta ahora.
create function public._sync(p_cove int) returns public.ports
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
  perform public._save_port(p);
  return p;
end $$;

create function public._spend(inout p public.ports, c_piedra numeric, c_sal numeric, c_cobre numeric)
language plpgsql set search_path = '' as $$
begin
  if p.piedra < c_piedra or p.sal < c_sal or p.cobre < c_cobre then
    raise exception 'No alcanzan los recursos (faltan piedra %, sal %, cobre %)',
      greatest(0, ceil(c_piedra - p.piedra)), greatest(0, ceil(c_sal - p.sal)), greatest(0, ceil(c_cobre - p.cobre))
      using errcode = 'P0001';
  end if;
  p.piedra := p.piedra - c_piedra;
  p.sal := p.sal - c_sal;
  p.cobre := p.cobre - c_cobre;
end $$;

create function public._add_capped(stock numeric, amount numeric, cap numeric) returns numeric
language sql immutable set search_path = '' as $$
  select least(stock + amount, greatest(cap, stock));
$$;

create function public._is_dormant(p_owner uuid, at_ts timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select last_seen_at < at_ts - interval '14 days' from public.players where id = p_owner), true);
$$;

create function public._my_cove() returns int language plpgsql stable set search_path = '' as $$
declare c int;
begin
  select cove_id into c from public.players where id = auth.uid();
  if c is null then raise exception 'Todavía no tienes caleta' using errcode = 'P0001'; end if;
  return c;
end $$;

-- =====================================================================
-- Combate
-- =====================================================================

create function public._resolve_march(m public.marches) returns void
language plpgsql set search_path = '' as $$
declare
  a public.ports;
  t public.ports;
  attacker_name text;
  target_name text;
  travel interval := m.arrives_at - m.departs_at;
  hide boolean;
  win boolean;
  wall numeric;
  d numeric;
  att_losses int := 0;
  def_losses int := 0;
  v_survivors int;
  protect numeric;
  lp numeric := 0; ls numeric := 0; lc numeric := 0;
  total numeric;
  carry numeric;
  resultado text;
  v_loot jsonb;
begin
  a := public._sync(m.attacker_cove);
  t := public._sync(m.target_cove);
  select pl.name into attacker_name from public.players pl where pl.cove_id = m.attacker_cove;
  select c.name into target_name from public.coves c where c.id = m.target_cove;

  -- puerto protegido, dormido o abandonado: la partida vuelve sin pelear
  if t.cove_id is null or coalesce(t.protected_until > m.arrives_at, false) or public._is_dormant(t.owner_id, m.arrives_at) then
    update public.marches set state = 'vuelta', survivors = m.troops, loot = '{}'::jsonb,
      returns_at = m.arrives_at + travel where id = m.id;
    insert into public.events (cove_id, kind, data, at) values (m.attacker_cove, 'asalto_frustrado',
      jsonb_build_object('objetivo', target_name, 'troops', m.troops), m.arrives_at);
    return;
  end if;

  hide := m.troops > t.orden_umbral;
  if hide then
    -- la orden manda esconder la carga y evacuar: no hay pelea
    win := true;
  else
    wall := t.muralla * (case when t.muralla_danada then 0.5 else 1 end);
    d := (t.guerreros + 5) * (1 + 0.15 * wall);   -- 5 = la tribu también se defiende
    if m.troops > d then
      win := true;
      att_losses := ceil(m.troops * (d / m.troops) * 0.5);
      def_losses := ceil(t.guerreros * 0.7);
    else
      win := false;
      att_losses := ceil(m.troops * 0.8);
      def_losses := floor(t.guerreros * 0.5 * m.troops / d);
    end if;
  end if;
  v_survivors := greatest(0, m.troops - att_losses);
  t.guerreros := greatest(0, t.guerreros - def_losses);

  if win then
    protect := public._bodega(t.almacen) * (case when hide then 2 else 1 end);
    lp := floor(greatest(0, t.piedra - protect) * 0.25);
    ls := floor(greatest(0, t.sal - protect) * 0.25);
    lc := floor(greatest(0, t.cobre - protect) * 0.25);
    -- atacar a alguien mucho más chico casi no deja botín
    if a.cove_id is not null and public._score(t) < 0.5 * public._score(a) then
      lp := floor(lp * 0.2); ls := floor(ls * 0.2); lc := floor(lc * 0.2);
    end if;
    total := lp + ls + lc;
    carry := v_survivors * 15;
    if total > carry and total > 0 then
      lp := floor(lp * carry / total); ls := floor(ls * carry / total); lc := floor(lc * carry / total);
    end if;
    t.piedra := t.piedra - lp; t.sal := t.sal - ls; t.cobre := t.cobre - lc;
    t.protected_until := m.arrives_at + interval '24 hours';
    if t.muralla > 0 then t.muralla_danada := true; end if;
    resultado := case when hide then 'escondido' else 'saqueado' end;
  else
    resultado := 'defendido';
  end if;
  perform public._save_port(t);

  v_loot := jsonb_build_object('piedra', lp, 'sal', ls, 'cobre', lc);
  insert into public.events (cove_id, kind, data, at) values
    (m.target_cove, 'asalto_recibido', jsonb_build_object(
      'atacante', attacker_name, 'atacante_cove', m.attacker_cove, 'troops', m.troops,
      'resultado', resultado, 'loot', v_loot, 'perdidas', def_losses, 'perdidas_atacante', att_losses,
      'muralla_danada', t.muralla_danada and win), m.arrives_at),
    (m.attacker_cove, 'asalto', jsonb_build_object(
      'objetivo', target_name, 'objetivo_cove', m.target_cove, 'troops', m.troops,
      'resultado', resultado, 'loot', v_loot, 'perdidas', att_losses, 'perdidas_defensor', def_losses), m.arrives_at);

  update public.marches set
    state = case when v_survivors > 0 then 'vuelta' else 'fin' end,
    survivors = v_survivors, loot = v_loot, returns_at = m.arrives_at + travel
  where id = m.id;
end $$;

create function public._finish_return(m public.marches) returns void
language plpgsql set search_path = '' as $$
declare a public.ports; cap numeric;
begin
  a := public._sync(m.attacker_cove);
  if a.cove_id is not null then
    cap := public._cap(a.almacen);
    a.guerreros := a.guerreros + m.survivors;
    a.piedra := public._add_capped(a.piedra, coalesce((m.loot->>'piedra')::numeric, 0), cap);
    a.sal := public._add_capped(a.sal, coalesce((m.loot->>'sal')::numeric, 0), cap);
    a.cobre := public._add_capped(a.cobre, coalesce((m.loot->>'cobre')::numeric, 0), cap);
    perform public._save_port(a);
    insert into public.events (cove_id, kind, data, at) values (m.attacker_cove, 'regreso',
      jsonb_build_object('survivors', m.survivors, 'loot', m.loot), m.returns_at);
  end if;
  update public.marches set state = 'fin' where id = m.id;
end $$;

create function public._process_due_marches() returns int
language plpgsql set search_path = '' as $$
declare m public.marches; n int := 0;
begin
  for m in select * from public.marches where state = 'ida' and arrives_at <= now()
           order by arrives_at for update skip locked loop
    perform public._resolve_march(m); n := n + 1;
  end loop;
  for m in select * from public.marches where state = 'vuelta' and returns_at <= now()
           order by returns_at for update skip locked loop
    perform public._finish_return(m); n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
-- Tick del mundo (pg_cron cada 10 minutos): órdenes de los ausentes
-- =====================================================================

create function public.world_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  resolved int;
  r record;
  p public.ports;
  cap numeric;
  surplus numeric;
  got numeric;
  price_p numeric;
  price_c numeric;
  sold jsonb;
  ventas int := 0;
  reparaciones int := 0;
  last_low boolean;
  low boolean := public.tide_is_low(now());
begin
  resolved := public._process_due_marches();

  select price into price_p from public.market where recurso = 'piedra';
  select price into price_c from public.market where recurso = 'cobre';

  -- Orden: vender lo que sobra (sobre el 80% del almacén) al mercader
  for r in select cove_id from public.ports where orden_vender loop
    p := public._sync(r.cove_id);
    cap := public._cap(p.almacen);
    sold := '{}'::jsonb; got := 0;
    surplus := floor(p.piedra - 0.8 * cap);
    if surplus > 0 then
      p.piedra := p.piedra - surplus; got := got + floor(surplus * price_p * 0.9);
      sold := sold || jsonb_build_object('piedra', surplus);
    end if;
    surplus := floor(p.cobre - 0.8 * cap);
    if surplus > 0 then
      p.cobre := p.cobre - surplus; got := got + floor(surplus * price_c * 0.9);
      sold := sold || jsonb_build_object('cobre', surplus);
    end if;
    if got > 0 then p.sal := public._add_capped(p.sal, got, cap); end if;
    surplus := floor(p.sal - 0.8 * cap);
    if surplus > 0 then
      -- la sal que sobra se cambia por lo que más falta
      p.sal := p.sal - surplus;
      if p.piedra <= p.cobre then
        p.piedra := public._add_capped(p.piedra, floor(surplus / price_p * 0.9), cap);
        sold := sold || jsonb_build_object('sal', surplus, 'compra', 'piedra', 'compra_cant', floor(surplus / price_p * 0.9));
      else
        p.cobre := public._add_capped(p.cobre, floor(surplus / price_c * 0.9), cap);
        sold := sold || jsonb_build_object('sal', surplus, 'compra', 'cobre', 'compra_cant', floor(surplus / price_c * 0.9));
      end if;
    end if;
    if sold <> '{}'::jsonb then
      perform public._save_port(p);
      insert into public.events (cove_id, kind, data) values (p.cove_id, 'venta', sold || jsonb_build_object('sal_ganada', got));
      ventas := ventas + 1;
    end if;
  end loop;

  -- Orden: reconstruir la muralla dañada
  for r in select cove_id from public.ports where muralla_danada and orden_reconstruir loop
    p := public._sync(r.cove_id);
    if p.piedra >= 40 * p.muralla then
      p.piedra := p.piedra - 40 * p.muralla;
      p.muralla_danada := false;
      perform public._save_port(p);
      insert into public.events (cove_id, kind, data) values (p.cove_id, 'reparacion', jsonb_build_object('costo', 40 * p.muralla));
      reparaciones := reparaciones + 1;
    end if;
  end loop;

  -- El mercader mueve sus precios
  update public.market set price = round(least(3, greatest(0.4, price * (1 + (random()::numeric - 0.5) * 0.1))), 3);

  -- Cambio de marea
  select (data->>'low')::boolean into last_low from public.world_log where kind = 'marea' order by at desc limit 1;
  if last_low is null or last_low <> low then
    insert into public.world_log (kind, data) values ('marea', jsonb_build_object('low', low));
  end if;

  return jsonb_build_object('marchas', resolved, 'ventas', ventas, 'reparaciones', reparaciones);
end $$;

-- =====================================================================
-- RPC para jugadores
-- =====================================================================

create function public.join_world(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  free_cove int;
  clean text := btrim(p_name);
begin
  if uid is null then raise exception 'Necesitas iniciar sesión' using errcode = 'P0001'; end if;
  if exists (select 1 from public.players where id = uid) then
    return public.get_state();
  end if;
  if clean !~ '^[[:alnum:] áéíóúñÁÉÍÓÚÑ_-]{2,20}$' then
    raise exception 'El nombre debe tener de 2 a 20 letras o números' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.players where lower(name) = lower(clean)) then
    raise exception 'Ese nombre ya existe en este mundo' using errcode = 'P0001';
  end if;
  select c.id into free_cove from public.coves c
   where not exists (select 1 from public.ports p where p.cove_id = c.id)
   order by random() limit 1 for update skip locked;
  if free_cove is null then raise exception 'El mundo está lleno: no quedan caletas libres' using errcode = 'P0001'; end if;

  insert into public.players (id, name, cove_id, chronicle_read_at) values (uid, clean, free_cove, now() - interval '1 second');
  insert into public.ports (cove_id, owner_id, piedra, sal, cobre, guerreros, protected_until)
  values (free_cove, uid, 200, 200, 120, 10, now() + interval '72 hours');
  insert into public.events (cove_id, kind, data) values (free_cove, 'fundacion',
    jsonb_build_object('cove', (select name from public.coves where id = free_cove)));
  return public.get_state();
end $$;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  pl public.players;
  p public.ports;
begin
  select * into pl from public.players where id = uid;
  if not found then return jsonb_build_object('player', null); end if;
  perform public._process_due_marches();
  p := public._sync(pl.cove_id);
  update public.players set last_seen_at = now() where id = uid;
  return jsonb_build_object(
    'now', now(),
    'player', to_jsonb(pl),
    'port', to_jsonb(p),
    'cove', (select to_jsonb(c) from public.coves c where c.id = pl.cove_id),
    'queue', coalesce((select jsonb_agg(to_jsonb(q) order by q.finishes_at) from public.queue q where q.cove_id = pl.cove_id), '[]'),
    'marches', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'target_cove', m.target_cove, 'troops', m.troops,
        'survivors', m.survivors, 'state', m.state, 'arrives_at', m.arrives_at, 'returns_at', m.returns_at) order by m.departs_at)
      from public.marches m where m.attacker_cove = pl.cove_id and m.state <> 'fin'), '[]'),
    -- el vigía avisa de partidas que vienen, sin decir cuántos son
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('from_cove', m.attacker_cove, 'arrives_at', m.arrives_at) order by m.arrives_at)
      from public.marches m where m.target_cove = pl.cove_id and m.state = 'ida'), '[]'),
    'market', (select jsonb_object_agg(recurso, price) from public.market),
    'unread', (select count(*) from public.events e where e.cove_id = pl.cove_id and e.at > pl.chronicle_read_at and e.at <= now())
  );
end $$;

create function public.get_world() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'x', c.x, 'y', c.y, 'zone', c.zone, 'recurso', c.recurso,
    'owner', pl.name,
    'mine', pl.id = auth.uid(),
    'protected', coalesce(p.protected_until > now(), false),
    'dormant', pl.id is not null and pl.last_seen_at < now() - interval '14 days',
    'score', case when p.cove_id is null then null else round(public._score(p)) end
  ) order by c.id), '[]')
  from public.coves c
  left join public.ports p on p.cove_id = c.id
  left join public.players pl on pl.id = p.owner_id;
$$;

create function public.build(p_building text) returns jsonb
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
  p := public._spend(p, c.piedra, c.sal, c.cobre);
  perform public._save_port(p);
  select greatest(now(), coalesce(max(finishes_at), now())) into start_at
    from public.queue where cove_id = cove and kind = 'edificio';
  insert into public.queue (cove_id, kind, building, target_level, starts_at, finishes_at)
  values (cove, 'edificio', p_building, lvl, start_at, start_at + make_interval(secs => c.secs));
  return public.get_state();
end $$;

create function public.train(p_amount int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  start_at timestamptz;
begin
  if p_amount is null or p_amount < 1 or p_amount > 50 then
    raise exception 'Entrena entre 1 y 50 guerreros por tanda' using errcode = 'P0001';
  end if;
  if (select count(*) from public.queue where cove_id = cove and kind = 'guerreros') >= 3 then
    raise exception 'Ya hay 3 tandas en entrenamiento' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  p := public._spend(p, 0, 8 * p_amount, 2 * p_amount);
  perform public._save_port(p);
  select greatest(now(), coalesce(max(finishes_at), now())) into start_at
    from public.queue where cove_id = cove and kind = 'guerreros';
  insert into public.queue (cove_id, kind, amount, starts_at, finishes_at)
  values (cove, 'guerreros', p_amount, start_at, start_at + make_interval(secs => 360.0 * p_amount / p.campamento));
  return public.get_state();
end $$;

create function public.set_orders(p_umbral int, p_vender boolean, p_reconstruir boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove();
begin
  if p_umbral is null or p_umbral < 0 or p_umbral > 100000 then
    raise exception 'Umbral inválido' using errcode = 'P0001';
  end if;
  update public.ports set orden_umbral = p_umbral, orden_vender = coalesce(p_vender, false),
    orden_reconstruir = coalesce(p_reconstruir, false) where cove_id = cove;
  return public.get_state();
end $$;

create function public.repair_wall() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); p public.ports;
begin
  p := public._sync(cove);
  if not p.muralla_danada then raise exception 'La muralla está entera' using errcode = 'P0001'; end if;
  p := public._spend(p, 40 * p.muralla, 0, 0);
  p.muralla_danada := false;
  perform public._save_port(p);
  return public.get_state();
end $$;

create function public.attack(p_target int, p_troops int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  me public.coves;
  tc public.coves;
  p public.ports;
  tp public.ports;
  dist numeric;
  secs numeric;
begin
  if p_target = cove then raise exception 'No puedes asaltar tu propia caleta' using errcode = 'P0001'; end if;
  select * into me from public.coves where id = cove;
  select * into tc from public.coves where id = p_target;
  if not found then raise exception 'Esa caleta no existe' using errcode = 'P0001'; end if;
  select * into tp from public.ports where cove_id = p_target;
  if not found then raise exception 'Esa caleta está vacía' using errcode = 'P0001'; end if;
  if tp.protected_until > now() then raise exception 'Ese puerto está protegido' using errcode = 'P0001'; end if;
  if public._is_dormant(tp.owner_id, now()) then raise exception 'Ese puerto está dormido' using errcode = 'P0001'; end if;
  if me.zone <> tc.zone and not public.tide_is_low(now()) then
    raise exception 'Con pleamar las quebradas están cubiertas: solo puedes atacar en tu zona' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  if p_troops is null or p_troops < 1 or p_troops > p.guerreros then
    raise exception 'Tienes % guerreros disponibles', p.guerreros using errcode = 'P0001';
  end if;
  p.guerreros := p.guerreros - p_troops;
  p.protected_until := null;   -- quien ataca pierde su protección
  perform public._save_port(p);
  dist := sqrt(power(tc.x - me.x, 2) + power(tc.y - me.y, 2));
  secs := greatest(1200, dist / 1500 * 3600);
  insert into public.marches (attacker_cove, target_cove, troops, arrives_at)
  values (cove, p_target, p_troops, now() + make_interval(secs => secs));
  return public.get_state();
end $$;

create function public.collect_node(p_node int) returns jsonb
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
    gained := jsonb_build_object('piedra', each_amt, 'sal', each_amt, 'cobre', each_amt);
  end if;
  perform public._save_port(p);
  insert into public.node_harvests (player_id, node_id, at) values (uid, p_node, now())
    on conflict (player_id, node_id) do update set at = excluded.at;
  insert into public.events (cove_id, kind, data) values (cove, 'hallazgo',
    jsonb_build_object('kind', n.kind, 'node', n.id, 'gained', gained));
  return jsonb_build_object('gained', gained, 'state', public.get_state());
end $$;

create function public.get_chronicle() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pl public.players;
begin
  select * into pl from public.players where id = auth.uid();
  if not found then raise exception 'Todavía no tienes caleta' using errcode = 'P0001'; end if;
  perform public._process_due_marches();
  perform public._sync(pl.cove_id);
  return jsonb_build_object(
    'since', pl.chronicle_read_at,
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.at) from (
        select * from public.events where cove_id = pl.cove_id and at <= now()
        order by at desc limit 40) e), '[]'),
    'world', coalesce((select jsonb_agg(to_jsonb(w) order by w.at) from (
        select * from public.world_log where at > pl.chronicle_read_at order by at desc limit 10) w), '[]')
  );
end $$;

create function public.mark_chronicle_read() returns void
language sql security definer set search_path = '' as $$
  update public.players set chronicle_read_at = now() where id = auth.uid();
$$;

-- =====================================================================
-- Permisos de ejecución
-- =====================================================================

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.tide_is_low(timestamptz),
  public.join_world(text),
  public.get_state(),
  public.get_world(),
  public.build(text),
  public.train(int),
  public.set_orders(int, boolean, boolean),
  public.repair_wall(),
  public.attack(int, int),
  public.collect_node(int),
  public.get_chronicle(),
  public.mark_chronicle_read()
to authenticated;
