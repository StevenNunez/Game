// Cofradías: HTML del panel (lista para unirse, o la cofradía propia con su chat).
import type { GameState, GuildInfo, GuildMsg } from '../lib/api';
import { ICON } from './icons';
import { esc } from './dom';

export const COFRADIA_MAX = 8;
export const ENVIABLES = ['piedra', 'sal', 'cobre', 'madera', 'viveres'] as const;
const nombre = (r: string) => (r === 'viveres' ? 'víveres' : r);

const hora = (iso: string) => {
  const d = new Date(iso);
  const hoy = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('es', hoy ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export function chatHtml(msgs: GuildMsg[]) {
  if (!msgs.length) return '<p class="muted small">Todavía nadie ha hablado junto al fuego.</p>';
  return msgs.map((m) => m.cove_id == null
    ? `<div class="msg note">${esc(m.body)}</div>`
    : `<div class="msg ${m.mine ? 'mine' : ''}"><b>${esc(m.name)}</b><span>${esc(m.body)}</span><small>${hora(m.at)}</small></div>`).join('');
}

/** Sin cofradía: qué son, las que hay y el formulario para fundar una. */
export function sinCofradiaHtml(list: GuildInfo[] | null) {
  const cards = list === null
    ? '<p class="muted">Buscando cofradías…</p>'
    : list.length
      ? list.map((g) => `<div class="guild-card">
          <div><b>${esc(g.name)}</b> <span class="tag">${esc(g.tag)}</span>
            ${g.motto ? `<p class="muted small">«${esc(g.motto)}»</p>` : ''}
            <small class="muted">${g.members} de ${COFRADIA_MAX} caletas · puntaje ${g.score} · ${esc(g.names.join(', '))}</small></div>
          <button data-join="${g.id}" ${g.members >= COFRADIA_MAX ? 'disabled' : ''}>${g.members >= COFRADIA_MAX ? 'Llena' : 'Unirse'}</button>
        </div>`).join('')
      : '<p class="muted">Todavía no hay ninguna. Funda la primera.</p>';
  return `
    <h2>${ICON.cofradia} Cofradías</h2>
    <p>Una cofradía junta hasta ${COFRADIA_MAX} caletas que se cuidan entre sí:</p>
    <ul class="small">
      <li>Tienen su propio fogón para hablar (chat).</li>
      <li>Se envían piedra, sal, cobre, madera y víveres.</li>
      <li>Entre cofrades no se pueden asaltar.</li>
      <li>Su marca aparece en el mapa, y la cofradía sigue de una temporada a otra.</li>
    </ul>
    <h3>Unirse a una</h3>
    ${cards}
    <h3>Fundar una</h3>
    <div class="guild-new">
      <label>Nombre<input id="g-name" maxlength="24" placeholder="Los del Fuego"></label>
      <label>Marca<input id="g-tag" maxlength="4" placeholder="FUE"></label>
      <button id="g-create">Fundar</button>
    </div>
    <p class="muted small">La marca son 2 a 4 letras o números, y se ve junto a tu caleta en el mapa.</p>`;
}

/** La cofradía propia: chat, cofrades y envíos. */
export function cofradiaHtml(s: GameState, msgs: GuildMsg[], sendTo: number | null, sendRes: string, sendN: number) {
  const g = s.guild!;
  const jefe = g.role === 'jefe';
  const members = g.members.map((m) => `
    <div class="member ${m.me ? 'me' : ''}">
      <div><b>${esc(m.name)}</b>${m.role === 'jefe' ? ' <span class="tag">jefe</span>' : ''}${m.away ? ' <small class="muted">· ausente</small>' : ''}
        <small class="muted">${esc(m.cove)} · puntaje ${m.score}</small></div>
      ${m.me ? '' : `<div class="member-actions">
        <button class="secondary" data-send-to="${m.cove_id}">${sendTo === m.cove_id ? 'Cerrar' : 'Enviar'}</button>
        ${jefe ? `<button class="link" data-kick="${m.cove_id}" data-name="${esc(m.name)}">Expulsar</button>` : ''}</div>`}
    </div>
    ${sendTo === m.cove_id ? `<div class="send-row">
      <select id="snd-r">${ENVIABLES.map((r) => `<option value="${r}" ${r === sendRes ? 'selected' : ''}>${nombre(r)}</option>`).join('')}</select>
      <input type="number" id="snd-n" min="10" max="1000" step="10" value="${sendN}">
      <button id="snd-go">Enviar a ${esc(m.name)}</button>
      <small class="muted">Llega al instante. Lo que no quepa en su almacén se queda en el tuyo.</small></div>` : ''}`).join('');
  return `
    <h2>${ICON.cofradia} ${esc(g.name)} <span class="tag">${esc(g.tag)}</span></h2>
    ${g.motto ? `<p class="motto">«${esc(g.motto)}»</p>` : ''}
    <h3>El fogón de la cofradía</h3>
    <div class="chat" id="chat">${chatHtml(msgs)}</div>
    <div class="say"><input id="say" maxlength="280" placeholder="Escribe a tus cofrades…" autocomplete="off"><button id="say-go">Decir</button></div>
    <h3>Cofrades <small class="muted">${g.members.length} de ${COFRADIA_MAX}</small></h3>
    ${members}
    <p class="muted small">Entre cofrades no se asalta. Ayúdense con recursos cuando a alguien le falte algo para una obra o después de un asalto.</p>
    ${jefe ? `<h3>Lema</h3><div class="say"><input id="motto" maxlength="120" value="${esc(g.motto)}" placeholder="Una frase para la cofradía"><button class="secondary" id="motto-go">Guardar</button></div>` : ''}
    <p><button class="link" id="g-leave">Dejar la cofradía</button></p>`;
}
