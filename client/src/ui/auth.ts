import { api, supabase, type GameState } from '../lib/api';
import { el, esc, root } from './dom';

/** Formulario de ingreso con correo y contraseña. Resuelve cuando hay sesión. */
export function loginScreen(): Promise<void> {
  return new Promise((resolve) => {
    const box = el('div', 'screen', `
      <div class="card">
        <h1>Pleamar</h1>
        <p class="muted">Un puerto en una costa que cambia con mareas gigantes. El mundo sigue vivo mientras no estás.</p>
        <form id="auth">
          <input type="email" id="email" placeholder="Correo" autocomplete="email" required>
          <input type="password" id="pass" placeholder="Contraseña (mínimo 6)" autocomplete="current-password" minlength="6" required>
          <div class="row-buttons">
            <button type="submit" id="login">Entrar</button>
            <button type="button" id="signup" class="secondary">Crear cuenta</button>
          </div>
          <p id="msg" class="muted"></p>
        </form>
      </div>`);
    root().append(box);
    const q = (id: string) => box.querySelector(id) as HTMLInputElement;
    const msg = (t: string, bad = false) => { const m = q('#msg'); m.textContent = t; m.className = bad ? 'bad' : 'muted'; };

    (box.querySelector('#auth') as HTMLFormElement).onsubmit = async (e) => {
      e.preventDefault();
      msg('Entrando…');
      const { error } = await supabase.auth.signInWithPassword({ email: q('#email').value, password: q('#pass').value });
      if (error) return msg(error.message === 'Invalid login credentials' ? 'Correo o contraseña incorrectos.' : error.message, true);
      box.remove();
      resolve();
    };
    (box.querySelector('#signup') as HTMLButtonElement).onclick = async () => {
      const form = box.querySelector('#auth') as HTMLFormElement;
      if (!form.reportValidity()) return;
      msg('Creando cuenta…');
      const { data, error } = await supabase.auth.signUp({
        email: q('#email').value, password: q('#pass').value,
        options: { emailRedirectTo: location.origin },
      });
      if (error) return msg(error.message, true);
      if (!data.session) return msg('Te enviamos un correo para confirmar la cuenta. Ábrelo y vuelve a entrar.');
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
