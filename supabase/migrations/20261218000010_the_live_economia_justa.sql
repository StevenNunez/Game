-- The Live · 0010: economía justa.
-- Que comerciar nunca convenga más que ir a buscar la materia prima.
--  1. Salar pescado y vender los víveres en la feria creaba sal de la nada
--     (1 sal → 3 víveres → 1,5 sal). Los víveres ya no se pueden dar en la feria.
--  2. La feria pagaba igual por todo, y el cobre (lo más difícil de juntar) salía
--     tan barato como la piedra. Ahora cada recurso vale según lo que cuesta juntarlo.
--  3. La feria acepta un máximo por día (según el Fogón): cambiar es una ayuda, no un oficio.
--  4. El mercader de oro daba más cobre que ir a buscarlo. Precios nuevos.
--  5. En la venta automática el cobre podía quedar más barato que la piedra. Precios con tope.
--  6. Envíos de cofradía: solo entre cofrades con 24 h en la cofradía, y cada caleta
--     recibe como máximo 200 por nivel de Fogón al día (para que nadie viva de
--     cuentas que le manden todo).

-- Valor de cada recurso, según lo que cuesta juntarlo (una persona en una hora junta
-- ~15 de piedra o sal, 12 de madera, 7 de cobre, 30 de víveres).
create function public._valor(r text) returns numeric
language sql immutable set search_path = '' as $$
  select case r when 'piedra' then 1 when 'sal' then 1 when 'madera' then 1.25 when 'cobre' then 2 when 'viveres' then 0.5 end::numeric;
$$;

-- Lo que la feria acepta por día: 300 por nivel de Fogón.
create function public._feria_max(fogon int) returns int
language sql immutable set search_path = '' as $$ select 300 * greatest(fogon, 1) $$;

-- Lo que una caleta puede recibir de su cofradía por día: 200 por nivel de Fogón.
create function public._envio_max(fogon int) returns int
language sql immutable set search_path = '' as $$ select 200 * greatest(fogon, 1) $$;

alter table public.ports
  add column feria_on date, add column feria_dado int not null default 0,
  add column envio_on date, add column envio_recibido int not null default 0;

create function public._feria_usado(p public.ports) returns int
language sql stable set search_path = '' as $$
  select case when p.feria_on = public._today() then p.feria_dado else 0 end;
$$;
create function public._envio_usado(p public.ports) returns int
language sql stable set search_path = '' as $$
  select case when p.envio_on = public._today() then p.envio_recibido else 0 end;
$$;

-- ---------- Feria ----------
create or replace function public.barter(p_dar text, p_cantidad int, p_recibir text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  p public.ports;
  principal text;
  tengo numeric;
  recibe numeric;
  cap numeric;
  usado int;
begin
  if p_dar not in ('piedra', 'sal', 'cobre', 'madera') then
    raise exception 'La feria no compra eso (los víveres se comen, no se cambian)' using errcode = 'P0001';
  end if;
  if p_recibir not in ('piedra', 'sal', 'cobre', 'madera', 'viveres') or p_dar = p_recibir then
    raise exception 'Ese trueque no se puede' using errcode = 'P0001';
  end if;
  if p_cantidad is null or p_cantidad < 10 or p_cantidad > 10000 then
    raise exception 'Se cambia de a 10 o más' using errcode = 'P0001';
  end if;
  p := public._sync(cove);
  usado := public._feria_usado(p);
  if usado + p_cantidad > public._feria_max(p.fogon) then
    raise exception 'Hoy la feria solo te acepta % más (el máximo crece con el Fogón)',
      greatest(0, public._feria_max(p.fogon) - usado) using errcode = 'P0001';
  end if;
  select c.recurso::text into principal from public.coves c where c.id = cove;
  tengo := case p_dar when 'piedra' then p.piedra when 'sal' then p.sal when 'cobre' then p.cobre else p.madera end;
  if tengo < p_cantidad then raise exception 'Tienes % de %', floor(tengo), p_dar using errcode = 'P0001'; end if;
  recibe := floor(p_cantidad * public._valor(p_dar) / public._valor(p_recibir) * case when p_dar = principal then 0.8 else 0.5 end);
  if recibe < 1 then raise exception 'Es muy poco para cambiar' using errcode = 'P0001'; end if;
  cap := public._cap(p.almacen);
  case p_dar
    when 'piedra' then p.piedra := p.piedra - p_cantidad;
    when 'sal' then p.sal := p.sal - p_cantidad;
    when 'cobre' then p.cobre := p.cobre - p_cantidad;
    else p.madera := p.madera - p_cantidad;
  end case;
  case p_recibir
    when 'piedra' then p.piedra := public._add_capped(p.piedra, recibe, cap);
    when 'sal' then p.sal := public._add_capped(p.sal, recibe, cap);
    when 'cobre' then p.cobre := public._add_capped(p.cobre, recibe, cap);
    when 'madera' then p.madera := public._add_capped(p.madera, recibe, cap);
    else p.viveres := public._add_capped(p.viveres, recibe, cap); p.hambre := false;
  end case;
  perform public._save_port(p);
  update public.ports set feria_on = public._today(), feria_dado = usado + p_cantidad where cove_id = cove;
  return public.get_state();
end $$;

-- ---------- Mercader de oro ----------
-- 1 oro sale de ~2,5 horas de una persona lavando en bajamar. Por eso da menos
-- cobre del que esa persona juntaría yendo a buscarlo.
create or replace function public.trade_gold(p_oro int, p_recurso text) returns jsonb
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
    when 'piedra' then p.piedra := public._add_capped(p.piedra, 25 * p_oro, cap);
    when 'sal' then p.sal := public._add_capped(p.sal, 25 * p_oro, cap);
    when 'cobre' then p.cobre := public._add_capped(p.cobre, 15 * p_oro, cap);
  end case;
  perform public._save_port(p);
  return public.get_state();
end $$;

-- ---------- Venta automática: el cobre nunca más barato que la piedra ----------
update public.market set price = least(1.4, greatest(0.7, price)) where recurso = 'piedra';
update public.market set price = least(3.0, greatest(1.6, price)) where recurso = 'cobre';

create or replace function public.world_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; ex int; rd int; sp int; ts int;
begin
  ts := public._close_season();
  ex := public._process_due_expeditions();
  rd := public._process_due_raids();
  base := public._world_tick_base();
  -- los precios se mueven, pero dentro de un rango que respeta lo escaso del cobre
  update public.market set price = least(1.4, greatest(0.7, price)) where recurso = 'piedra';
  update public.market set price = least(3.0, greatest(1.6, price)) where recurso = 'cobre';
  sp := public._spawn_raids();
  return base || jsonb_build_object('expediciones', ex, 'piratas_resueltos', rd, 'piratas_salieron', sp, 'temporada_cerrada', ts);
end $$;

-- ---------- Envíos de cofradía con límites ----------
create or replace function public.guild_send(p_to int, p_recurso text, p_cantidad int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cove int := public._my_cove();
  g int := public._guild_of(cove);
  p public.ports;
  tp public.ports;
  tengo numeric;
  llega numeric;
  cap numeric;
  quien text;
  usado int;
begin
  if g is null or p_to = cove or public._guild_of(p_to) is distinct from g then
    raise exception 'Solo puedes enviar a otra caleta de tu cofradía' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.guild_members where cove_id in (cove, p_to) and joined_at > now() - interval '24 hours') then
    raise exception 'Los envíos se abren cuando ambos llevan 24 horas en la cofradía' using errcode = 'P0001';
  end if;
  if p_recurso not in ('piedra', 'sal', 'cobre', 'madera', 'viveres') then raise exception 'Eso no se puede enviar' using errcode = 'P0001'; end if;
  if p_cantidad is null or p_cantidad < 10 or p_cantidad > 1000 then
    raise exception 'Se envía de 10 a 1000 por vez' using errcode = 'P0001';
  end if;
  -- se bloquean en orden de caleta para no trabarse con un envío cruzado
  if cove < p_to then p := public._sync(cove); tp := public._sync(p_to);
  else tp := public._sync(p_to); p := public._sync(cove); end if;
  usado := public._envio_usado(tp);
  select pl.name into quien from public.players pl where pl.id = tp.owner_id;
  if usado + p_cantidad > public._envio_max(tp.fogon) then
    raise exception 'Hoy % solo puede recibir % más de su cofradía (crece con su Fogón)',
      quien, greatest(0, public._envio_max(tp.fogon) - usado) using errcode = 'P0001';
  end if;
  tengo := case p_recurso when 'piedra' then p.piedra when 'sal' then p.sal when 'cobre' then p.cobre
                          when 'madera' then p.madera else p.viveres end;
  if tengo < p_cantidad then raise exception 'Tienes % de %', floor(tengo), p_recurso using errcode = 'P0001'; end if;
  cap := public._cap(tp.almacen);
  llega := least(p_cantidad, greatest(0, cap - case p_recurso when 'piedra' then tp.piedra when 'sal' then tp.sal
    when 'cobre' then tp.cobre when 'madera' then tp.madera else tp.viveres end));
  llega := floor(llega);
  if llega < 1 then raise exception 'Su almacén está lleno de %', p_recurso using errcode = 'P0001'; end if;
  -- solo sale lo que cabe allá
  case p_recurso
    when 'piedra' then p.piedra := p.piedra - llega; tp.piedra := tp.piedra + llega;
    when 'sal' then p.sal := p.sal - llega; tp.sal := tp.sal + llega;
    when 'cobre' then p.cobre := p.cobre - llega; tp.cobre := tp.cobre + llega;
    when 'madera' then p.madera := p.madera - llega; tp.madera := tp.madera + llega;
    else p.viveres := p.viveres - llega; tp.viveres := tp.viveres + llega; tp.hambre := false;
  end case;
  perform public._save_port(p);
  perform public._save_port(tp);
  update public.ports set envio_on = public._today(), envio_recibido = usado + llega where cove_id = p_to;
  insert into public.events (cove_id, kind, data) values (p_to, 'envio',
    jsonb_build_object('de', public._my_name(), 'recurso', p_recurso, 'cantidad', llega));
  perform public._guild_note(g, format('%s envió %s de %s a %s.', public._my_name(), llega, p_recurso, quien));
  return public.get_state();
end $$;

-- ---------- get_state: cuánto queda hoy en la feria y en los envíos ----------
alter function public.get_state() rename to _state_v5;
revoke execute on function public._state_v5() from public, anon, authenticated;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; c int; p public.ports;
begin
  base := public._state_v5();
  if base->'player' is null or base->'player' = 'null'::jsonb then return base; end if;
  c := (base->'player'->>'cove_id')::int;
  select * into p from public.ports where cove_id = c;
  base := base || jsonb_build_object('feria', jsonb_build_object('max', public._feria_max(p.fogon), 'usado', public._feria_usado(p)));
  if base->'guild' is not null and base->'guild' <> 'null'::jsonb then
    base := jsonb_set(base, '{guild,envios}', coalesce((select jsonb_object_agg(m.cove_id::text, jsonb_build_object(
        'restante', greatest(0, public._envio_max(tp.fogon) - public._envio_usado(tp)),
        'abre', m.joined_at + interval '24 hours'))
      from public.guild_members m join public.ports tp on tp.cove_id = m.cove_id
      where m.guild_id = (base->'guild'->>'id')::int), '{}'));
  end if;
  return base;
end $$;

revoke execute on function
  public._valor(text), public._feria_max(int), public._envio_max(int),
  public._feria_usado(public.ports), public._envio_usado(public.ports)
from public, anon, authenticated;
revoke execute on function public.get_state(), public.barter(text, int, text), public.trade_gold(int, text),
  public.guild_send(int, text, int), public.world_tick() from public, anon;
revoke execute on function public.world_tick() from authenticated;
grant execute on function public.get_state(), public.barter(text, int, text), public.trade_gold(int, text),
  public.guild_send(int, text, int) to authenticated;
