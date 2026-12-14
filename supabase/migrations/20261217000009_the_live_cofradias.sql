-- The Live · 0009: cofradías.
-- Alianzas de hasta 8 caletas con chat propio, envío de recursos entre
-- miembros y sin ataques entre ellos. Duran entre temporadas.

create table public.guilds (
  id serial primary key,
  name text not null,
  tag text not null,
  motto text not null default '',
  created_at timestamptz not null default now()
);
create unique index guilds_name_idx on public.guilds (lower(name));
create unique index guilds_tag_idx on public.guilds (tag);

create table public.guild_members (
  cove_id int primary key references public.ports (cove_id) on delete cascade,
  guild_id int not null references public.guilds (id) on delete cascade,
  role text not null default 'miembro' check (role in ('jefe', 'miembro')),
  joined_at timestamptz not null default now(),
  read_at timestamptz not null default now()
);
create index guild_members_guild_idx on public.guild_members (guild_id);

create table public.guild_messages (
  id bigserial primary key,
  guild_id int not null references public.guilds (id) on delete cascade,
  cove_id int,            -- null: aviso de la cofradía (alguien entró, envió algo...)
  name text not null default '',
  body text not null,
  at timestamptz not null default now()
);
create index guild_messages_idx on public.guild_messages (guild_id, id desc);

alter table public.guilds enable row level security;
alter table public.guild_members enable row level security;
alter table public.guild_messages enable row level security;
revoke all on public.guilds, public.guild_members, public.guild_messages from anon, authenticated;

create function public._guild_of(p_cove int) returns int
language sql stable set search_path = '' as $$
  select guild_id from public.guild_members where cove_id = p_cove;
$$;

create function public._my_name() returns text
language sql stable set search_path = '' as $$
  select name from public.players where id = auth.uid();
$$;

-- Aviso en el chat de la cofradía. Quien lo provoca ya lo vio: no le cuenta como no leído.
create function public._guild_note(p_guild int, p_body text) returns void
language sql set search_path = '' as $$
  insert into public.guild_messages (guild_id, cove_id, body) values (p_guild, null, p_body);
  update public.guild_members set read_at = now()
  where cove_id = (select cove_id from public.players where id = auth.uid());
$$;

-- ---------- Crear, entrar, salir ----------
create function public.create_guild(p_name text, p_tag text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); g int; n text := btrim(p_name); t text := upper(btrim(p_tag));
begin
  if public._guild_of(cove) is not null then raise exception 'Ya estás en una cofradía' using errcode = 'P0001'; end if;
  if n is null or length(n) < 3 or length(n) > 24 then raise exception 'El nombre va de 3 a 24 letras' using errcode = 'P0001'; end if;
  if t !~ '^[A-Z0-9]{2,4}$' then raise exception 'La marca va de 2 a 4 letras o números' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guilds where lower(name) = lower(n)) then raise exception 'Ya hay una cofradía con ese nombre' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guilds where tag = t) then raise exception 'Esa marca ya la usa otra cofradía' using errcode = 'P0001'; end if;
  insert into public.guilds (name, tag) values (n, t) returning id into g;
  insert into public.guild_members (cove_id, guild_id, role) values (cove, g, 'jefe');
  perform public._guild_note(g, public._my_name() || ' fundó la cofradía.');
  return public.get_state();
end $$;

create function public.join_guild(p_guild int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove();
begin
  if public._guild_of(cove) is not null then raise exception 'Ya estás en una cofradía' using errcode = 'P0001'; end if;
  perform 1 from public.guilds where id = p_guild for update;
  if not found then raise exception 'Esa cofradía no existe' using errcode = 'P0001'; end if;
  if (select count(*) from public.guild_members where guild_id = p_guild) >= 8 then
    raise exception 'Esa cofradía está llena (8 caletas)' using errcode = 'P0001';
  end if;
  insert into public.guild_members (cove_id, guild_id) values (cove, p_guild);
  perform public._guild_note(p_guild, public._my_name() || ' se unió a la cofradía.');
  return public.get_state();
end $$;

-- Sale alguien: si era el jefe, manda el más antiguo; si no queda nadie, la cofradía se disuelve.
create function public._guild_remove(p_cove int, p_note text) returns void
language plpgsql set search_path = '' as $$
declare g int := public._guild_of(p_cove); was text;
begin
  if g is null then return; end if;
  delete from public.guild_members where cove_id = p_cove returning role into was;
  if not exists (select 1 from public.guild_members where guild_id = g) then
    delete from public.guilds where id = g;
    return;
  end if;
  perform public._guild_note(g, p_note);
  if was = 'jefe' then
    update public.guild_members set role = 'jefe'
    where cove_id = (select cove_id from public.guild_members where guild_id = g order by joined_at, cove_id limit 1);
  end if;
end $$;

create function public.leave_guild() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove();
begin
  if public._guild_of(cove) is null then raise exception 'No estás en una cofradía' using errcode = 'P0001'; end if;
  perform public._guild_remove(cove, public._my_name() || ' dejó la cofradía.');
  return public.get_state();
end $$;

create function public.kick_member(p_cove int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); g int := public._guild_of(cove); quien text;
begin
  if g is null or (select role from public.guild_members where cove_id = cove) <> 'jefe' then
    raise exception 'Solo el jefe de la cofradía puede hacer eso' using errcode = 'P0001';
  end if;
  if p_cove = cove or public._guild_of(p_cove) is distinct from g then
    raise exception 'Esa caleta no es de tu cofradía' using errcode = 'P0001';
  end if;
  select pl.name into quien from public.ports p join public.players pl on pl.id = p.owner_id where p.cove_id = p_cove;
  perform public._guild_remove(p_cove, quien || ' fue expulsado de la cofradía.');
  return public.get_state();
end $$;

create function public.set_guild_motto(p_motto text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); g int := public._guild_of(cove);
begin
  if g is null or (select role from public.guild_members where cove_id = cove) <> 'jefe' then
    raise exception 'Solo el jefe de la cofradía puede hacer eso' using errcode = 'P0001';
  end if;
  update public.guilds set motto = left(btrim(coalesce(p_motto, '')), 120) where id = g;
  return public.get_state();
end $$;

-- ---------- Chat ----------
create function public.guild_say(p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); g int := public._guild_of(cove); b text := btrim(p_body);
begin
  if g is null then raise exception 'No estás en una cofradía' using errcode = 'P0001'; end if;
  if b is null or b = '' then raise exception 'Escribe algo' using errcode = 'P0001'; end if;
  if length(b) > 280 then raise exception 'Máximo 280 letras' using errcode = 'P0001'; end if;
  if exists (select 1 from public.guild_messages where guild_id = g and cove_id = cove and at > now() - interval '2 seconds') then
    raise exception 'Más despacio' using errcode = 'P0001';
  end if;
  insert into public.guild_messages (guild_id, cove_id, name, body) values (g, cove, public._my_name(), b);
  return public.guild_chat(0);
end $$;

-- Los últimos 60 mensajes (o los nuevos desde p_after). Marca el chat como leído.
create function public.guild_chat(p_after bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cove int := public._my_cove(); g int := public._guild_of(cove);
begin
  if g is null then return '[]'::jsonb; end if;
  update public.guild_members set read_at = now() where cove_id = cove;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'cove_id', m.cove_id, 'name', m.name, 'body', m.body,
      'at', m.at, 'mine', m.cove_id = cove) order by m.id)
    from (select * from public.guild_messages where guild_id = g and id > coalesce(p_after, 0) order by id desc limit 60) m), '[]');
end $$;

-- ---------- Enviar recursos a un miembro ----------
create function public.guild_send(p_to int, p_recurso text, p_cantidad int) returns jsonb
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
begin
  if g is null or p_to = cove or public._guild_of(p_to) is distinct from g then
    raise exception 'Solo puedes enviar a otra caleta de tu cofradía' using errcode = 'P0001';
  end if;
  if p_recurso not in ('piedra', 'sal', 'cobre', 'madera', 'viveres') then raise exception 'Eso no se puede enviar' using errcode = 'P0001'; end if;
  if p_cantidad is null or p_cantidad < 10 or p_cantidad > 1000 then
    raise exception 'Se envía de 10 a 1000 por vez' using errcode = 'P0001';
  end if;
  -- se bloquean en orden de caleta para no trabarse con un envío cruzado
  if cove < p_to then p := public._sync(cove); tp := public._sync(p_to);
  else tp := public._sync(p_to); p := public._sync(cove); end if;
  tengo := case p_recurso when 'piedra' then p.piedra when 'sal' then p.sal when 'cobre' then p.cobre
                          when 'madera' then p.madera else p.viveres end;
  if tengo < p_cantidad then raise exception 'Tienes % de %', floor(tengo), p_recurso using errcode = 'P0001'; end if;
  cap := public._cap(tp.almacen);
  case p_recurso
    when 'piedra' then p.piedra := p.piedra - p_cantidad; llega := least(p_cantidad, greatest(0, cap - tp.piedra)); tp.piedra := tp.piedra + llega;
    when 'sal' then p.sal := p.sal - p_cantidad; llega := least(p_cantidad, greatest(0, cap - tp.sal)); tp.sal := tp.sal + llega;
    when 'cobre' then p.cobre := p.cobre - p_cantidad; llega := least(p_cantidad, greatest(0, cap - tp.cobre)); tp.cobre := tp.cobre + llega;
    when 'madera' then p.madera := p.madera - p_cantidad; llega := least(p_cantidad, greatest(0, cap - tp.madera)); tp.madera := tp.madera + llega;
    else p.viveres := p.viveres - p_cantidad; llega := least(p_cantidad, greatest(0, cap - tp.viveres)); tp.viveres := tp.viveres + llega; tp.hambre := false;
  end case;
  if llega < 1 then raise exception 'Su almacén está lleno de %', p_recurso using errcode = 'P0001'; end if;
  -- solo sale lo que cabe allá
  case p_recurso
    when 'piedra' then p.piedra := p.piedra + (p_cantidad - llega);
    when 'sal' then p.sal := p.sal + (p_cantidad - llega);
    when 'cobre' then p.cobre := p.cobre + (p_cantidad - llega);
    when 'madera' then p.madera := p.madera + (p_cantidad - llega);
    else p.viveres := p.viveres + (p_cantidad - llega);
  end case;
  perform public._save_port(p);
  perform public._save_port(tp);
  select pl.name into quien from public.players pl where pl.id = tp.owner_id;
  insert into public.events (cove_id, kind, data) values (p_to, 'envio',
    jsonb_build_object('de', public._my_name(), 'recurso', p_recurso, 'cantidad', floor(llega)));
  perform public._guild_note(g, format('%s envió %s de %s a %s.', public._my_name(), floor(llega), p_recurso, quien));
  return public.get_state();
end $$;

-- ---------- Lista de cofradías ----------
create function public.list_guilds() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'score' desc), '[]') from (
    select jsonb_build_object('id', g.id, 'name', g.name, 'tag', g.tag, 'motto', g.motto,
      'members', count(m.cove_id),
      'score', coalesce(round(sum(public._rank_score(p))), 0),
      'names', coalesce(jsonb_agg(pl.name order by m.joined_at) filter (where pl.name is not null), '[]')) as x
    from public.guilds g
    left join public.guild_members m on m.guild_id = g.id
    left join public.ports p on p.cove_id = m.cove_id
    left join public.players pl on pl.id = p.owner_id
    group by g.id
  ) t;
$$;

-- ---------- Entre cofrades no se asalta ----------
alter function public.attack(int, int) rename to _attack_base;
revoke execute on function public._attack_base(int, int) from public, anon, authenticated;

create function public.attack(p_target int, p_troops int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g int := public._guild_of(public._my_cove());
begin
  if g is not null and public._guild_of(p_target) = g then
    raise exception 'Es de tu cofradía: entre cofrades no se asalta' using errcode = 'P0001';
  end if;
  return public._attack_base(p_target, p_troops);
end $$;

-- ---------- El mapa muestra la marca de cada cofradía ----------
create or replace function public.get_world() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'x', c.x, 'y', c.y, 'zone', c.zone, 'recurso', c.recurso,
    'owner', pl.name,
    'mine', pl.id = auth.uid(),
    'protected', coalesce(p.protected_until > now(), false),
    'dormant', pl.id is not null and pl.last_seen_at < now() - interval '14 days',
    'score', case when p.cove_id is null then null else round(public._score(p)) end,
    'tag', g.tag,
    'ally', m.guild_id is not null and m.guild_id = (select gm.guild_id from public.guild_members gm
      join public.ports pp on pp.cove_id = gm.cove_id where pp.owner_id = auth.uid())
  ) order by c.id), '[]')
  from public.coves c
  left join public.ports p on p.cove_id = c.id
  left join public.players pl on pl.id = p.owner_id
  left join public.guild_members m on m.cove_id = c.id
  left join public.guilds g on g.id = m.guild_id;
$$;

-- ---------- get_state: más la cofradía ----------
alter function public.get_state() rename to _state_v4;
revoke execute on function public._state_v4() from public, anon, authenticated;

create function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare base jsonb; c int; g public.guilds; me public.guild_members;
begin
  base := public._state_v4();
  if base->'player' is null or base->'player' = 'null'::jsonb then return base; end if;
  c := (base->'player'->>'cove_id')::int;
  select * into me from public.guild_members where cove_id = c;
  if not found then return base || jsonb_build_object('guild', null); end if;
  select * into g from public.guilds where id = me.guild_id;
  return base || jsonb_build_object('guild', jsonb_build_object(
    'id', g.id, 'name', g.name, 'tag', g.tag, 'motto', g.motto, 'role', me.role,
    'unread', (select count(*) from public.guild_messages x where x.guild_id = g.id and x.at > me.read_at
                 and x.cove_id is distinct from c),
    'members', (select jsonb_agg(jsonb_build_object('cove_id', m.cove_id, 'name', pl.name, 'cove', k.name,
        'role', m.role, 'score', round(public._rank_score(p)), 'me', m.cove_id = c,
        'away', pl.last_seen_at < now() - interval '3 days') order by m.role = 'jefe' desc, m.joined_at)
      from public.guild_members m join public.ports p on p.cove_id = m.cove_id
      join public.players pl on pl.id = p.owner_id join public.coves k on k.id = m.cove_id
      where m.guild_id = g.id)
  ));
end $$;

revoke execute on function
  public._guild_of(int), public._my_name(), public._guild_note(int, text), public._guild_remove(int, text)
from public, anon, authenticated;
revoke execute on function
  public.get_state(), public.get_world(), public.attack(int, int), public.create_guild(text, text), public.join_guild(int),
  public.leave_guild(), public.kick_member(int), public.set_guild_motto(text), public.guild_say(text),
  public.guild_chat(bigint), public.guild_send(int, text, int), public.list_guilds()
from public, anon;
grant execute on function
  public.get_state(), public.get_world(), public.attack(int, int), public.create_guild(text, text), public.join_guild(int),
  public.leave_guild(), public.kick_member(int), public.set_guild_motto(text), public.guild_say(text),
  public.guild_chat(bigint), public.guild_send(int, text, int), public.list_guilds()
to authenticated;
