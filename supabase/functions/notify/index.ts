// Edge Function "notify": envía los correos automáticos de The Live.
// Mismo diseño que la de CateringApp.
//
// La llama la base de datos (supabase/migrations/..._the_live_notifications.sql)
// con { kind, ref } y la cabecera x-notify-secret. La función NO confía en el
// contenido del aviso: vuelve a leer la partida, el asalto o el usuario en la
// base y registra cada envío en notification_log para no repetir correos.
//
// Contraseña SMTP: secreto SMTP_PASS de la función o, si no existe, el secreto
// "smtp_pass" de Supabase Vault (lo lee get_smtp_pass(), solo para service_role).
// El resto de los datos (servidor, usuario, remitente, URL del juego) está en app_settings.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

type Settings = Record<string, string>;
type Mail = { to: string; subject: string; title: string; body: string; cta?: { label: string; href: string } };

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function inTime(iso: string) {
  const min = Math.max(1, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  if (min < 60) return `${min} minutos`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} horas`;
}

function lootText(loot: Record<string, number> | null | undefined) {
  const parts = ['piedra', 'sal', 'cobre'].filter((r) => Number(loot?.[r]) > 0).map((r) => `${Math.floor(Number(loot![r]))} de ${r}`);
  return parts.length ? parts.join(', ') : '';
}

function layout(m: Mail, brand: string) {
  const cta = m.cta
    ? `<p style="margin:28px 0 8px"><a href="${esc(m.cta.href)}" style="background:#d9643a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">${esc(m.cta.label)}</a></p>`
    : '';
  return `<!doctype html><html lang="es"><body style="margin:0;background:#0e1b24;font-family:Georgia,'Times New Roman',serif;color:#2d2a26">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#f7f1e3;border-radius:12px;overflow:hidden">
<tr><td style="background:#123448;color:#ffd27a;padding:18px 28px;font-size:22px;font-weight:700;letter-spacing:.05em">${esc(brand)}</td></tr>
<tr><td style="padding:28px">
<h1 style="font-size:22px;margin:0 0 16px">${esc(m.title)}</h1>
${m.body}${cta}
</td></tr>
<tr><td style="padding:16px 28px;background:#efe6d2;color:#7a7268;font-size:12px;font-family:Arial,sans-serif">Recibes este correo porque juegas ${esc(brand)}. Puedes apagar los avisos en el juego, en «Mi puerto».</td></tr>
</table></td></tr></table></body></html>`;
}

/** Dueño de una caleta, con su correo, si tiene los avisos encendidos. */
async function ownerOf(coveId: number) {
  const { data: port } = await db.from('ports').select('owner_id').eq('cove_id', coveId).maybeSingle();
  if (!port) return null;
  const { data: player } = await db.from('players').select('id, name, notify_email').eq('id', port.owner_id).maybeSingle();
  if (!player || !player.notify_email) return null;
  const { data } = await db.auth.admin.getUserById(player.id);
  if (!data.user?.email) return null;
  return { name: player.name as string, email: data.user.email };
}

async function buildMails(kind: string, ref: string, s: Settings): Promise<Mail[]> {
  const site = (s.site_url || '').replace(/\/$/, '');
  const brand = s.mail_from_name || 'The Live';
  const open = site ? { label: 'Entrar al juego', href: site } : undefined;

  if (kind === 'test') {
    const to = (s.test_email || s.smtp_user || '').trim();
    if (!to) return [];
    return [{ to, subject: `Prueba de correo de ${brand}`, title: 'Los correos funcionan',
      body: '<p style="line-height:1.6">Si ves esto, el juego ya puede avisar a los jugadores.</p>', cta: open }];
  }

  if (kind === 'welcome') {
    const { data, error } = await db.auth.admin.getUserById(ref);
    if (error || !data.user?.email) throw new Error('usuario no encontrado');
    return [{
      to: data.user.email,
      subject: `Bienvenido/a a ${brand}`,
      title: 'El mar se retiró. La costa te espera.',
      body: `<p style="line-height:1.6">Tu cuenta quedó lista. Al entrar, tu tribu bajará de los cerros a una caleta vacía y levantará su primer puerto.</p>
<p style="line-height:1.6">El mundo sigue vivo mientras no estás: deja órdenes, y cuando vuelvas te esperará la crónica de lo que pasó.</p>`,
      cta: open,
    }];
  }

  if (kind === 'partida') {
    const { data: m } = await db.from('marches').select('*').eq('id', Number(ref)).maybeSingle();
    if (!m || m.state !== 'ida' || new Date(m.arrives_at).getTime() < Date.now()) return [];
    const target = await ownerOf(m.target_cove);
    if (!target) return [];
    const { data: from } = await db.from('players').select('name').eq('cove_id', m.attacker_cove).maybeSingle();
    const { data: cove } = await db.from('coves').select('name').eq('id', m.target_cove).maybeSingle();
    return [{
      to: target.email,
      subject: `Una partida viene hacia ${cove?.name ?? 'tu caleta'}`,
      title: 'El vigía dio la alarma',
      body: `<p style="line-height:1.6">${esc(target.name)}: una partida de <strong>${esc(from?.name ?? 'otro puerto')}</strong> viene hacia ${esc(cove?.name ?? 'tu caleta')}. Llega en unos <strong>${inTime(m.arrives_at)}</strong>.</p>
<p style="line-height:1.6">El vigía no alcanza a contar cuántos son. Si no entras, tu puerto seguirá tus órdenes permanentes.</p>`,
      cta: site ? { label: 'Preparar la defensa', href: site } : undefined,
    }];
  }

  if (kind === 'asalto') {
    const { data: e } = await db.from('events').select('*').eq('id', Number(ref)).maybeSingle();
    if (!e) throw new Error('evento no encontrado');
    const target = await ownerOf(e.cove_id);
    if (!target) return [];
    const d = e.data ?? {};
    const loot = lootText(d.loot);
    const resumen = d.resultado === 'defendido'
      ? `Los tuyos rechazaron a ${esc(d.atacante)}: cayeron ${esc(d.perdidas_atacante)} de ellos y ${esc(d.perdidas)} de los nuestros.`
      : d.resultado === 'escondido'
        ? `Según tus órdenes, escondimos la carga y evacuamos. ${loot ? `Se llevaron ${esc(loot)}.` : 'Se fueron con las manos vacías.'}`
        : `La defensa no bastó. ${loot ? `Se llevaron ${esc(loot)}.` : ''}`;
    return [{
      to: target.email,
      subject: d.resultado === 'defendido' ? `Rechazaste un asalto de ${d.atacante}` : `${d.atacante} asaltó tu caleta`,
      title: 'Tu crónica tiene decisiones pendientes',
      body: `<p style="line-height:1.6">${esc(target.name)}: ${esc(d.atacante)} bajó con ${esc(d.troops)} guerreros sobre tu caleta. ${resumen}</p>
<p style="line-height:1.6">¿Vengarse, reforzar el puerto o cambiar las órdenes? Tu crónica te espera.</p>`,
      cta: site ? { label: 'Leer la crónica', href: site } : undefined,
    }];
  }

  throw new Error(`tipo desconocido: ${kind}`);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const { data: rows } = await db.from('app_settings').select('key, value');
  const s: Settings = Object.fromEntries((rows || []).map((r: any) => [r.key, r.value]));
  if (!s.notify_secret || req.headers.get('x-notify-secret') !== s.notify_secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { kind, ref } = await req.json().catch(() => ({}));
  if (typeof kind !== 'string' || typeof ref !== 'string') return new Response('Bad request', { status: 400 });

  // Un solo envío por (kind, ref): si ya está registrado, no se repite.
  const { data: log } = await db.from('notification_log')
    .upsert({ kind, ref }, { onConflict: 'kind,ref', ignoreDuplicates: true })
    .select('id').maybeSingle();
  if (!log) return Response.json({ skipped: 'ya enviado' });

  try {
    const mails = await buildMails(kind, ref, s);
    if (mails.length === 0) {
      await db.from('notification_log').update({ sent_at: new Date().toISOString(), error: 'sin destinatario' }).eq('id', log.id);
      return Response.json({ sent: 0 });
    }
    let pass = Deno.env.get('SMTP_PASS');
    if (!pass) pass = (await db.rpc('get_smtp_pass')).data ?? undefined;
    if (!pass) throw new Error('falta la contraseña SMTP (secreto SMTP_PASS o smtp_pass en Vault)');
    if (!s.smtp_user) throw new Error('falta smtp_user en app_settings');
    const port = Number(s.smtp_port || 465);
    const transport = nodemailer.createTransport({
      host: s.smtp_host || 'smtp.zoho.com',
      port,
      secure: port === 465,
      auth: { user: s.smtp_user, pass },
    });
    const brand = s.mail_from_name || 'The Live';
    for (const m of mails) {
      await transport.sendMail({ from: `"${brand}" <${s.smtp_user}>`, to: m.to, subject: m.subject, html: layout(m, brand) });
    }
    await db.from('notification_log').update({ sent_at: new Date().toISOString(), error: null }).eq('id', log.id);
    return Response.json({ sent: mails.length });
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 500);
    await db.from('notification_log').update({ error: msg }).eq('id', log.id);
    console.error(`notify ${kind} ${ref}: ${msg}`);
    return Response.json({ error: msg }, { status: 500 });
  }
});
