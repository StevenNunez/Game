// Nuna, la anciana del fogón: acompaña los primeros pasos, entrega los premios
// de las metas y el regalo de cada día. Es una tarjeta chica que se puede achicar.
import type { GameState } from '../lib/api';
import { metas, porCobrar, premioHtml } from './guide';
import { ICON } from './icons';
import { esc } from './dom';

/** Retrato propio en SVG: pelo gris tomado, manto de piel, collar de conchas. */
export const NUNA = `<svg class="nuna-face" viewBox="0 0 64 64" aria-hidden="true">
  <circle cx="32" cy="32" r="31" fill="#3a2414"/>
  <path d="M10 62c2-14 10-20 22-20s20 6 22 20z" fill="#8a6a44"/>
  <path d="M14 60c3-9 9-13 18-13s15 4 18 13" fill="none" stroke="#c9a877" stroke-width="2" stroke-dasharray="2 3"/>
  <ellipse cx="32" cy="12" rx="8" ry="6" fill="#c8c2b6"/>
  <ellipse cx="32" cy="29" rx="13" ry="15" fill="#b07a52"/>
  <path d="M19 27c0-10 6-15 13-15s13 5 13 15c-3-5-7-7-13-7s-10 2-13 7z" fill="#d8d2c6"/>
  <path d="M24 30q3-2 5 0M35 30q3-2 5 0" stroke="#3a2414" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  <path d="M27 38q5 3 10 0" stroke="#5a3420" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  <path d="M22 34l3 1M42 34l-3 1" stroke="#8a5434" stroke-width="1"/>
  <circle cx="24" cy="47" r="2" fill="#f1e6c8"/><circle cx="32" cy="49" r="2" fill="#f1e6c8"/><circle cx="40" cy="47" r="2" fill="#f1e6c8"/>
</svg>`;

/** Cuántas metas acompaña Nuna antes de dejarte solo (las demás quedan en la Guía). */
const TUTORIAL = 9;

export interface NunaView { key: string; html: string; important: boolean }

export function nunaView(s: GameState): NunaView | null {
  // 1. el regalo del día
  if (s.daily?.ready) {
    const d = s.daily.day;
    const dots = Array.from({ length: 7 }, (_, i) => `<i class="${i < d ? 'on' : ''}${i === 6 ? ' big' : ''}"></i>`).join('');
    const txt = d === 1
      ? 'Volviste. Los pescadores dejaron esto para ti. Si vuelves mañana, habrá más.'
      : d === 7
        ? '¡Siete días seguidos! El clan entero te trajo algo, y hay oro.'
        : `${d} días seguidos. Así se hace un pueblo: volviendo cada día.`;
    return {
      key: `daily-${d}`, important: true,
      html: `<p>${txt}</p><div class="streak" title="Día ${d} de 7">${dots}</div>
        <div class="nuna-row"><span class="premio">${premioHtml(s.daily.reward)}</span>
        <button class="claim" data-daily="1">${ICON.regalo} Recibir</button></div>`,
    };
  }
  // 2. una meta cumplida con premio por recibir
  const cobrar = porCobrar(s)[0];
  if (cobrar) {
    return {
      key: `claim-${cobrar.key}`, important: true,
      html: `<p><b>¡Lo lograste!</b> ${esc(cobrar.text)}. Toma, te lo ganaste.</p>
        <div class="nuna-row"><span class="premio">${premioHtml(s.goals.rewards[cobrar.key])}</span>
        <button class="claim" data-claim="${cobrar.key}">Recibir</button></div>`,
    };
  }
  // 3. el siguiente paso, solo durante los primeros
  const ms = metas(s);
  const i = ms.findIndex((m) => !m.done);
  if (i < 0 || i >= TUTORIAL) return null;
  const m = ms[i];
  const premio = s.goals.rewards[m.key];
  return {
    key: `step-${m.key}`, important: false,
    html: `<p>${esc(m.dice)}</p>
      <div class="nuna-row"><small class="muted">${i + 1} de ${TUTORIAL} · premio</small><span class="premio">${premioHtml(premio)}</span>
      <button ${m.go}>Muéstrame</button></div>`,
  };
}
