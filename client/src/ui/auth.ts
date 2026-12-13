import { api, supabase, type GameState } from '../lib/api';
import { el, esc, root } from './dom';

const GOOGLE_ICON = `<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

const AUTH_ERRORS: Record<string, string> = {
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'Email not confirmed': 'Todavía no confirmas tu correo. Revisa tu bandeja de entrada.',
  'User already registered': 'Ya existe una cuenta con ese correo. Entra con tu contraseña.',
  'Password should be at least 6 characters.': 'La contraseña debe tener al menos 6 caracteres.',
};
const authError = (m: string) => AUTH_ERRORS[m] ?? m;

/** Pantalla de ingreso: Google o correo y contraseña. Resuelve cuando hay sesión. */
export function loginScreen(): Promise<void> {
  return new Promise((resolve) => {
    let mode: 'login' | 'signup' = 'login';
    const box = el('div', 'screen login', `
      <div class="sea" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="card login-card">
        <div class="brand">
          <img src="/icon.svg" alt="" width="56" height="56">
          <h1>The Live</h1>
          <p class="tagline">Levanta un puerto en una costa que cambia con mareas gigantes.<br>El mundo sigue vivo mientras no estás.</p>
        </div>
        <button type="button" id="google" class="google">${GOOGLE_ICON}<span>Continuar con Google</span></button>
        <div class="divider"><span>o con tu correo</span></div>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" data-mode="login" class="active">Entrar</button>
          <button type="button" role="tab" data-mode="signup">Crear cuenta</button>
        </div>
        <form id="auth" novalidate>
          <label>Correo<input type="email" id="email" autocomplete="email" required></label>
          <label>Contraseña
            <span class="pass"><input type="password" id="pass" autocomplete="current-password" minlength="6" required>
            <button type="button" id="show" class="link" aria-label="Mostrar contraseña">Ver</button></span>
          </label>
          <button type="submit" id="submit" class="primary">Entrar</button>
          <button type="button" id="forgot" class="link small">¿Olvidaste tu contraseña?</button>
          <p id="msg" role="status"></p>
        </form>
      </div>`);
    root().append(box);
    const q = <T extends HTMLElement = HTMLInputElement>(id: string) => box.querySelector(id) as T;
    const msg = (t: string, kind: 'muted' | 'bad' | 'ok' = 'muted') => { const m = q('#msg'); m.textContent = t; m.className = kind; };
    const busy = (on: boolean) => box.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = on));

    box.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((t) => {
      t.onclick = () => {
        mode = t.dataset.mode as 'login' | 'signup';
        box.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('active', x === t));
        q<HTMLButtonElement>('#submit').textContent = mode === 'login' ? 'Entrar' : 'Crear cuenta';
        q('#pass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
        q('#forgot').classList.toggle('hidden', mode === 'signup');
        msg('');
      };
    });
    q<HTMLButtonElement>('#show').onclick = () => {
      const p = q('#pass');
      p.type = p.type === 'password' ? 'text' : 'password';
      q<HTMLButtonElement>('#show').textContent = p.type === 'password' ? 'Ver' : 'Ocultar';
    };

    q<HTMLButtonElement>('#google').onclick = async () => {
      busy(true);
      msg('Abriendo Google…');
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } });
      if (error) { busy(false); msg(error.message.includes('not enabled') ? 'El ingreso con Google todavía no está activado.' : authError(error.message), 'bad'); }
      // si no hay error, el navegador se va a Google y vuelve con la sesión
    };

    q<HTMLButtonElement>('#forgot').onclick = async () => {
      const email = q('#email').value.trim();
      if (!email) return msg('Escribe tu correo y vuelve a tocar «¿Olvidaste tu contraseña?».', 'bad');
      busy(true);
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
      busy(false);
      msg(error ? authError(error.message) : 'Te enviamos un correo con un enlace para entrar.', error ? 'bad' : 'ok');
    };

    q<HTMLFormElement>('#auth').onsubmit = async (e) => {
      e.preventDefault();
      const email = q('#email').value.trim();
      const password = q('#pass').value;
      if (!email.includes('@')) return msg('Escribe un correo válido.', 'bad');
      if (password.length < 6) return msg('La contraseña debe tener al menos 6 caracteres.', 'bad');
      busy(true);
      if (mode === 'login') {
        msg('Entrando…');
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        busy(false);
        if (error) return msg(authError(error.message), 'bad');
      } else {
        msg('Creando tu cuenta…');
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
        busy(false);
        if (error) return msg(authError(error.message), 'bad');
        if (!data.session) return msg('Listo. Te enviamos un correo para confirmar la cuenta; ábrelo y vuelve aquí.', 'ok');
      }
      box.remove();
      resolve();
    };
  });
}

const PROLOGO = [
  'Esa noche el mar se fue.',
  'No bajó como baja cada tarde: se retiró de golpe, rugiendo, y dejó al descubierto una costa que nadie había visto. Acantilados, caletas, bancos de arena. Y entre la arena, restos de barcos que nadie de este mundo construyó.',
  'Tu tribu bajó de los cerros con las manos y una piedra. Encontró una caleta vacía y encendió un fuego.',
  'Al amanecer el mar volvió. Desde entonces sube y baja en mareas gigantes, cada tres días, tapando y destapando caminos. Quien aprenda su calendario va a prosperar.',
];

/** Prólogo y elección de nombre para quien llega por primera vez. */
export function prologueScreen(): Promise<GameState> {
  return new Promise((resolve) => {
    let i = 0;
    const box = el('div', 'screen prologue');
    root().append(box);
    const step = () => {
      if (i < PROLOGO.length) {
        box.innerHTML = `<div class="card"><p class="story">${esc(PROLOGO[i])}</p><button id="next">${i === PROLOGO.length - 1 ? 'Bajar a la costa' : 'Seguir'}</button></div>`;
        (box.querySelector('#next') as HTMLButtonElement).onclick = () => { i++; step(); };
        return;
      }
      box.innerHTML = `<div class="card">
        <p class="story">¿Cómo se llama quien guía a tu tribu?</p>
        <form id="join"><input id="name" maxlength="20" minlength="2" placeholder="Tu nombre" required>
        <button type="submit">Fundar mi caleta</button><p id="msg"></p></form></div>`;
      (box.querySelector('#join') as HTMLFormElement).onsubmit = async (e) => {
        e.preventDefault();
        const m = box.querySelector('#msg')!;
        m.textContent = 'Buscando una caleta libre…';
        try {
          const s = await api.join((box.querySelector('#name') as HTMLInputElement).value);
          box.remove();
          resolve(s);
        } catch (err) {
          m.textContent = (err as Error).message;
          m.className = 'bad';
        }
      };
    };
    step();
  });
}
