-- =====================================================================
-- Correos automáticos de The Live (mismo esquema que CateringApp).
--
-- La base avisa a la Edge Function "notify" (supabase/functions/notify) cuando:
--   * se crea o confirma una cuenta              -> bienvenida
--   * sale una partida hacia la caleta de alguien -> "viene una partida" (para defenderse a tiempo)
--   * alguien recibe un asalto                    -> "te asaltaron: lee tu crónica"
-- La función relee los datos en la base y envía el correo por SMTP.
--
-- Ajustes en public.app_settings (no se ven desde el navegador):
--   notify_url     URL de la Edge Function (https://<proyecto>.supabase.co/functions/v1/notify)
--   notify_secret  clave compartida entre la base y la función (se genera sola)
--   site_url       URL pública del juego (para los enlaces de los correos)
--   smtp_host, smtp_port, smtp_user, mail_from_name   datos del servidor de correo
-- La contraseña SMTP NO va aquí: es el secreto SMTP_PASS de la Edge Function
-- o el secreto "smtp_pass" de Supabase Vault.
-- Idempotente: se puede ejecutar varias veces.
-- =====================================================================

do $$ begin
  if not exists (select from pg_namespace where nspname = 'net') then
    create extension pg_net;
  end if;
end $$;

create table if not exists public.app_settings (
  key text primary key,
  value text not null
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

insert into public.app_settings (key, value)
values ('notify_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

insert into public.app_settings (key, value) values
  ('mail_from_name', 'The Live'),
  ('smtp_host', 'smtp.zoho.com'),
  ('smtp_port', '465')
on conflict (key) do nothing;

-- Registro de correos enviados: evita duplicados y guarda errores.
create table if not exists public.notification_log (
  id bigserial primary key,
  kind text not null,
  ref text not null,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  unique (kind, ref)
);
alter table public.notification_log enable row level security;
revoke all on public.notification_log from anon, authenticated;

-- Cada jugador puede apagar los correos del juego.
alter table public.players add column if not exists notify_email boolean not null default true;

create or replace function public.set_notify_email(p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update public.players set notify_email = coalesce(p_on, true) where id = auth.uid();
  return public.get_state();
end $$;
revoke all on function public.set_notify_email(boolean) from public, anon;
grant execute on function public.set_notify_email(boolean) to authenticated;

-- Encola el aviso. Nunca hace fallar la operación que lo originó.
create or replace function public.notify_event(p_kind text, p_ref text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_url text := (select value from public.app_settings where key = 'notify_url');
  v_secret text := (select value from public.app_settings where key = 'notify_secret');
begin
  if v_url is null or v_url = '' then return; end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('kind', p_kind, 'ref', p_ref),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret)
  );
exception when others then
  raise warning 'notify_event(%, %) falló: %', p_kind, p_ref, sqlerrm;
end $$;
revoke all on function public.notify_event(text, text) from public, anon, authenticated;

-- Asalto recibido -> correo al defensor
create or replace function public.on_event_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'asalto_recibido' then
    perform public.notify_event('asalto', new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists events_notify on public.events;
create trigger events_notify after insert on public.events
  for each row execute function public.on_event_notify();

-- Partida en camino -> aviso al objetivo
create or replace function public.on_march_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify_event('partida', new.id::text);
  return new;
end $$;
drop trigger if exists marches_notify on public.marches;
create trigger marches_notify after insert on public.marches
  for each row execute function public.on_march_notify();

-- Bienvenida (correo confirmado, o cuenta de Google que ya llega confirmada)
create or replace function public.on_user_welcome()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null
     and (tg_op = 'INSERT' or old.email_confirmed_at is null) then
    perform public.notify_event('welcome', new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_welcome on auth.users;
create trigger on_auth_user_welcome
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.on_user_welcome();

-- La Edge Function lee y registra con la clave de servicio (nunca desde el navegador).
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select on public.app_settings, public.players, public.ports, public.coves,
      public.events, public.marches to service_role;
    grant select, insert, update on public.notification_log to service_role;
    grant usage on sequence public.notification_log_id_seq to service_role;
  end if;
end $$;

-- Contraseña SMTP guardada cifrada en Supabase Vault (alternativa al secreto
-- SMTP_PASS de la función). Se carga una vez en el SQL Editor, nunca en el repo:
--   select vault.create_secret('<contraseña>', 'smtp_pass');
do $$ begin
  if exists (select from pg_namespace where nspname = 'vault') then
    execute $f$
      create or replace function public.get_smtp_pass()
      returns text language sql stable security definer set search_path = '' as $b$
        select decrypted_secret from vault.decrypted_secrets where name = 'smtp_pass' limit 1;
      $b$;
      revoke all on function public.get_smtp_pass() from public, anon, authenticated;
      grant execute on function public.get_smtp_pass() to service_role;
    $f$;
  end if;
end $$;
