-- The Live · 0008: primeros pasos.
-- Obras rápidas al comienzo (nivel 2 en minutos), premios por cumplir metas
-- y un regalo por volver cada día.

-- ---------- Obras rápidas al comienzo ----------
-- Nivel 2: base × 4 s (la explotación, 2 min). Nivel 3: base × 20 s (10 min).
-- Nivel 4: base × 4 min (2 h). Desde el 5, como antes: base × 2^(n-1) min.
create or replace function public._build_cost(b text, lvl int,
  out piedra numeric, out sal numeric, out cobre numeric, out secs int)
language plpgsql immutable set search_path = '' as $$
declare k numeric := power(1.7, lvl - 1); m int;
begin
  case b
    when 'explotacion' then piedra := 60; sal := 40; cobre := 20; m := 30;
    when 'almacen'     then piedra := 80; sal := 30; cobre := 10; m := 40;
    when 'muralla'     then piedra := 120; sal := 20; cobre := 10; m := 45;
    when 'campamento'  then piedra := 50; sal := 60; cobre := 40; m := 30;
    when 'fogon'       then piedra := 100; sal := 60; cobre := 40; m := 50;
    else raise exception 'Edificio desconocido: %', b;
  end case;
  piedra := round(piedra * k); sal := round(sal * k); cobre := round(cobre * k);
  secs := case when lvl <= 2 then m * 4
               when lvl = 3 then m * 20
               when lvl = 4 then m * 60 * 4
               else m * 60 * power(2, lvl - 1)::int end;
end $$;

-- ---------- Metas con premio ----------
create table public.goal_claims (
  cove_id int not null references public.ports (cove_id) on delete cascade,
  season_id int not null,
  goal text not null,
  claimed_at timestamptz not null default now(),
  primary key (cove_id, season_id, goal)
);
alter table public.goal_claims enable row level security;
revoke all on public.goal_claims from anon, authenticated;

-- Las metas, en el mismo orden que la guía del cliente, con su premio.
create function public._goals() returns table (goal text, ord int, reward jsonb)
language sql immutable set search_path = '' as $$
  values
    ('fogon2',    1, '{"piedra":100,"madera":100}'::jsonb),
    ('expl2',     2, '{"piedra":120,"sal":80}'),
    ('exp1',      3, '{"viveres":120}'),
    ('alm2',      4, '{"sal":150,"cobre":80}'),
    ('camp2',     5, '{"guerreros":5}'),
    ('mur2',      6, '{"piedra":200}'),
    ('colonia1',  7, '{"madera":200,"barcas":1}'),
    ('carga1',    8, '{"cobre":200}'),
    ('oro15',     9, '{"oro":5}'),
    ('nivel4',   10, '{"piedra":300,"sal":300,"cobre":150}'),
    ('fogon4',   11, '{"oro":10}'),
    ('expl5',    12, '{"madera":400}'),
    ('colonia3', 13, '{"oro":15}'),
    ('fogon7',   14, '{"oro":20}'),
    ('todo5',    15, '{"oro":20}'),
    ('expl10',   16, '{"oro":25}'),
    ('todo10',   17, '{"oro":50}')
$$;

create function public._goal_done(p public.ports, p_goal text, p_since timestamptz) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  minimo int := least(p.fogon, p.explotacion, p.almacen, p.muralla, p.campamento);
  maximo int := greatest(p.fogon, p.explotacion, p.almacen, p.muralla, p.campamento);
  ncol int := (select count(*) from public.colonies c where c.cove_id = p.cove_id);
begin
  return case p_goal
    when 'fogon2' then p.fogon >= 2
    when 'expl2' then p.explotacion >= 2
    when 'exp1' then exists (select 1 from public.expeditions e where e.cove_id = p.cove_id and e.kind = 'recoleccion')
                  or exists (select 1 from public.events v where v.cove_id = p.cove_id and v.kind = 'expedicion' and v.at >= p_since)
    when 'alm2' then p.almacen >= 2
    when 'camp2' then p.campamento >= 2 and p.guerreros >= 10
    when 'mur2' then p.muralla >= 2
    when 'colonia1' then ncol >= 1
    when 'carga1' then exists (select 1 from public.events v where v.cove_id = p.cove_id and v.kind = 'carga' and v.at >= p_since)
    when 'oro15' then p.oro >= 15 or maximo >= 4
    when 'nivel4' then maximo >= 4
    when 'fogon4' then p.fogon >= 4
    when 'expl5' then p.explotacion >= 5
    when 'colonia3' then ncol >= 3
    when 'fogon7' then p.fogon >= 7
    when 'todo5' then minimo >= 5
    when 'expl10' then p.explotacion >= 10
    when 'todo10' then minimo >= 10
    else false
  end;
end $$;

-- Suma un premio al puerto (lo que no cabe en el almacén se pierde, como siempre).
create function public._give(p public.ports, r jsonb) returns public.ports
language plpgsql stable set search_path = '' as $$
declare cap numeric := public._cap(p.almacen);
begin
  p.piedra := public._add_capped(p.piedra, coalesce((r->>'piedra')::numeric, 0), cap);
  p.sal := public._add_capped(p.sal, coalesce((r->>'sal')::numeric, 0), cap);
  p.cobre := public._add_capped(p.cobre, coalesce((r->>'cobre')::numeric, 0), cap);
  p.madera := public._add_capped(p.madera, coalesce((r->>'madera')::numeric, 0), cap);
  p.viveres := public._add_capped(p.viveres, coalesce((r->>'viveres')::numeric, 0), cap);
  if (r->>'viveres') is not null then p.hambre := false; end if;
  p.oro := p.oro + coalesce((r->>'oro')::numeric, 0);
  p.guerreros := p.guerreros + coalesce((r->>'guerreros')::int, 0);
  p.barcas := least(p.barcas + coalesce((r->>'barcas')::int, 0), public._barcas_max(p.fogon));
  return p;
end $$;

create function public._season_now() returns public.seasons
language sql stable set search_path = '' as $$
  select * from public.seasons where closed_at is null order by id limit 1;
$$;

create function public.claim_goal(p_goal text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  s public.seasons := public._season_now();
  p public.ports;
  r jsonb;
begin
  select g.reward into r from public._goals() g where g.goal = p_goal;
  if r is null then raise exception 'Esa meta no existe' using errcode = 'P0001'; end if;
  if exists (select 1 from public.goal_claims c where c.cove_id = cove and c.season_id = s.id and c.goal = p_goal) then
    raise exception 'Ya recibiste ese premio' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  if not public._goal_done(p, p_goal, s.starts_at) then
    raise exception 'Todavía no cumples esa meta' using errcode = 'P0001';
  end if;
  p := public._give(p, r);
  perform public._save_port(p);
  insert into public.goal_claims (cove_id, season_id, goal) values (cove, s.id, p_goal);
  return jsonb_build_object('reward', r, 'state', public.get_state());
end $$;

-- ---------- Regalo diario ----------
-- Volver cada día suma racha (hasta 7). Si te saltas un día, vuelve a 1.
alter table public.ports add column daily_on date, add column daily_streak int not null default 0;

create function public._today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Santiago')::date;
$$;

create function public._daily_reward(p_day int, p_recurso text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(p_recurso, 40 * p_day, 'viveres', 30 * p_day, 'madera', 20 * p_day)
    || case when p_day >= 7 then '{"oro":3}'::jsonb when p_day >= 4 then '{"oro":1}'::jsonb else '{}'::jsonb end;
$$;

create function public.claim_daily() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  dia int;
  r jsonb;
  principal text;
begin
  p := public._sync(cove);
  if p.daily_on = public._today() then raise exception 'Ya recibiste el regalo de hoy' using errcode = 'P0001'; end if;
  dia := case when p.daily_on = public._today() - 1 then p.daily_streak % 7 + 1 else 1 end;
  select c.recurso::text into principal from public.coves c where c.id = cove;
  r := public._daily_reward(dia, principal);
  p := public._give(p, r);
  perform public._save_port(p);
  update public.ports set daily_on = public._today(), daily_streak = dia where cove_id = cove;
  return jsonb_build_object('reward', r, 'day', dia, 'state', public.get_state());
end $$;

-- ---------- get_state: más metas reclamadas y el regalo del día ----------
alter function public.get_state() rename to _state_v3;
revoke execute on function public._state_v3() from public, anon, authenticated;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; c int; p public.ports; s public.seasons := public._season_now(); dia int; principal text;
begin
  base := public._state_v3();
  if base->'player' is null or base->'player' = 'null'::jsonb then return base; end if;
  c := (base->'player'->>'cove_id')::int;
  select * into p from public.ports where cove_id = c;
  select k.recurso::text into principal from public.coves k where k.id = c;
  dia := case when p.daily_on = public._today() then p.daily_streak
              when p.daily_on = public._today() - 1 then p.daily_streak % 7 + 1 else 1 end;
  return base || jsonb_build_object(
    'goals', jsonb_build_object(
      'claimed', coalesce((select jsonb_agg(g.goal) from public.goal_claims g where g.cove_id = c and g.season_id = s.id), '[]'),
      'rewards', (select jsonb_object_agg(g.goal, g.reward) from public._goals() g)),
    'daily', jsonb_build_object('ready', p.daily_on is distinct from public._today(), 'day', dia,
      'reward', public._daily_reward(dia, principal))
  );
end $$;

revoke execute on function
  public._goals(), public._goal_done(public.ports, text, timestamptz), public._give(public.ports, jsonb),
  public._season_now(), public._today(), public._daily_reward(int, text)
from public, anon, authenticated;
revoke execute on function public.get_state(), public.claim_goal(text), public.claim_daily() from public, anon;
grant execute on function public.get_state(), public.claim_goal(text), public.claim_daily() to authenticated;
