// Guía del jugador: qué falta para la próxima obra, metas y tabla de niveles.
import { store } from '../lib/store';
import type { GameState, Premio } from '../lib/api';
import {
  EDIFICIOS, EDIFICIO_INFO, buildCost, MAX_LEVEL, produccion, EXPEDICION, GENTE_EN_CASA, expedicionMin,
  MADERA_MONTE, truequeTasa, eraDe, coloniasMax, fogonParaColonias, PREMIOS,
  type Edificio, type Destino, type Trocable,
} from '@pleamar/shared/rules';
import { isLowTide, tideCalendar } from '@pleamar/shared/world';
import { duration, esc } from './dom';
import { ICON } from './icons';

type Res = ReturnType<typeof store.resources>;
type Costo = { piedra: number; sal: number; cobre: number; oro: number; madera?: number };
type Clave = 'piedra' | 'sal' | 'cobre' | 'madera' | 'oro';
const RES = ['piedra', 'sal', 'cobre', 'madera'] as const;

export interface Falta {
  items: { k: Clave; n: number }[];
  /** la obra pide más de lo que cabe en el almacén */
  noCabe: boolean;
  /** expedición sugerida para juntar lo que más demora */
  dest?: Destino;
  people?: number;
  /** cuánto falta, en palabras: «120 piedra y 5 oro» */
  lista: string;
  /** qué hacer, en una frase */
  consejo: string;
}

export function nombreEdificio(s: GameState, b: Edificio) {
  return b === 'explotacion'
    ? ({ piedra: 'la Cantera', sal: 'las Salinas', cobre: 'la Mina de cobre' } as const)[s.cove.recurso]
    : `${b === 'muralla' || b === 'fogon' ? 'la' : 'el'} ${EDIFICIO_INFO[b].nombre}`;
}

const y = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;

/** Lo que falta para pagar un costo, y cómo conseguirlo más rápido. Null si alcanza. */
export function falta(s: GameState, r: Res, c: Costo): Falta | null {
  const items: Falta['items'] = [];
  let peor: { k: (typeof RES)[number]; n: number; eta: number } | null = null;
  for (const k of RES) {
    const need = c[k] ?? 0;
    if (need <= r[k]) continue;
    const n = Math.ceil(need - r[k]);
    items.push({ k, n });
    const rate = (k === 'madera' ? MADERA_MONTE : produccion(s.cove.recurso, k, s.port.explotacion)) * (r.hambre ? 0.5 : 1);
    const eta = (n / rate) * 3600e3;
    if (!peor || eta > peor.eta) peor = { k, n, eta };
  }
  if (c.oro > r.oro) items.push({ k: 'oro', n: c.oro - r.oro });
  const noCabe = RES.some((k) => (c[k] ?? 0) > r.cap);
  if (!items.length && !noCabe) return null;

  const lista = y(items.map((i) => `${i.n} ${i.k}`));
  const libres = Math.max(0, r.gente - GENTE_EN_CASA);
  const low = isLowTide(store.serverNow());
  const f: Falta = { items, noCabe, lista, consejo: '' };
  const partes: string[] = [];
  if (noCabe) {
    partes.push(`No cabe en tu almacén (guarda ${r.cap} de cada cosa): sube el Almacén primero.`);
  } else if (peor) {
    const x = EXPEDICION[peor.k];
    const people = Math.min(libres, Math.ceil(peor.n / x.porPersona));
    if (people > 0) {
      f.dest = peor.k; f.people = people;
      partes.push(`Manda ${people} a ${x.verbo}: vuelven en ${expedicionMin(peor.k, low)} min con ${people * x.porPersona}.`);
    }
    partes.push(`Sola, tu caleta lo junta en ${duration(peor.eta)}.`);
    // si sobra el recurso de la caleta, la feria lo cambia
    const principal = s.cove.recurso;
    if (peor.k !== principal) {
      const dar = Math.ceil(peor.n / truequeTasa(principal as Trocable, peor.k, principal) / 10) * 10;
      const feria = s.feria ? s.feria.max - s.feria.usado : Infinity;
      if (r[principal] - dar >= (c[principal] ?? 0) && dar <= feria) partes.push(`O cambia ${dar} de ${principal} en la feria (Colonias).`);
    }
  }
  if (c.oro > r.oro) {
    if (!f.dest && low && libres > 0) {
      f.dest = 'oro'; f.people = Math.min(libres, c.oro - r.oro);
      partes.push('Hay bajamar: manda gente a lavar oro en las quebradas.');
    } else {
      const now = store.serverNow();
      const baja = low ? '' : ` La próxima bajamar llega en ${duration(tideCalendar(now, 1)[0].at - now)}.`;
      partes.push(`El oro se lava en las quebradas con bajamar, sale de los restos de barcos y de los escondites de las guaridas.${baja}`);
    }
  }
  f.consejo = partes.join(' ');
  return f;
}

/** Atributos para un botón que abre las expediciones con el destino ya elegido. */
export const irABuscar = (f: Falta) =>
  f.dest ? `data-open="expeditions" data-dest="${f.dest}" data-n="${f.people ?? 1}"` : f.noCabe ? 'data-open="building" data-b="almacen"' : 'data-open="lairs"';

/** La próxima obra que conviene: la más barata de las que quedan (la explotación pesa un poco menos). */
export function proximaObra(s: GameState, r: Res) {
  let best: { b: Edificio; level: number; c: ReturnType<typeof buildCost>; score: number } | null = null;
  for (const b of EDIFICIOS) {
    const level = s.port[b] + s.queue.filter((q) => q.building === b).length + 1;
    if (level > MAX_LEVEL) continue;
    if (b !== 'fogon' && level > s.port.fogon) continue; // tope del Fogón
    const c = buildCost(b, level);
    let score = c.piedra + c.sal + c.cobre + c.madera * 2 + c.oro * 30;
    if (b === 'explotacion') score *= 0.8;
    if (RES.some((k) => c[k] > r.cap)) score *= 3; // primero el almacén
    if (!best || score < best.score) best = { b, level, c, score };
  }
  if (!best) return null;
  return { ...best, falta: falta(s, r, best.c) };
}

// ---------- Metas ----------
// Cada meta tiene premio (lo da el servidor con claim_goal) y una frase de
// Nuna, la anciana del fogón, que acompaña los primeros pasos.
export interface Meta { key: string; text: string; how: string; done: boolean; dice: string; go: string }

const ir = (b: Edificio) => `data-open="building" data-b="${b}"`;

export function metas(s: GameState): Meta[] {
  const p = s.port;
  const all = (n: number) => EDIFICIOS.every((b) => p[b] >= n);
  const fuera = s.expeditions.some((e) => e.kind === 'recoleccion') || localStorage.getItem('thelive.exp') === '1';
  const veta = ({ piedra: 'la cantera', sal: 'las salinas', cobre: 'la mina' } as const)[s.cove.recurso];
  return [
    { key: 'fogon2', text: 'Sube la Casa del Fogón a nivel 2', how: 'Es el centro de la caleta: ningún edificio puede pasar su nivel, y con nivel 2 ya puedes fundar una colonia.', done: p.fogon >= 2,
      dice: 'Todo empieza junto al fuego. Agranda la Casa del Fogón: ningún techo de la caleta puede ser más alto que el suyo.', go: ir('fogon') },
    { key: 'expl2', text: 'Mejora tu explotación a nivel 2', how: 'Produce más de tu recurso principal y hace sitio para más gente.', done: p.explotacion >= 2,
      dice: `Nuestra gente vive de ${veta}. Trabájala mejor y dará más, día y noche.`, go: ir('explotacion') },
    { key: 'exp1', text: 'Manda tu primera expedición', how: 'En Expediciones: elige a cuántos mandas y a qué. Vuelven con la carga.', done: fuera,
      dice: 'Las cosas no llegan solas. Manda a algunos a buscar: el mar deja regalos en la orilla.', go: 'data-open="expeditions"' },
    { key: 'alm2', text: 'Almacén a nivel 2', how: 'Guarda más y protege una parte en la bodega, donde nadie la puede saquear.', done: p.almacen >= 2,
      dice: 'Lo que juntas, otro lo va a querer. Agranda el almacén y esconde una parte bajo tierra.', go: ir('almacen') },
    { key: 'camp2', text: 'Campamento a nivel 2 y 10 guerreros', how: 'Los guerreros defienden la caleta de piratas y vecinos, y atacan guaridas.', done: p.campamento >= 2 && p.guerreros >= 10,
      dice: 'Hay humo en el horizonte: no todos los clanes vienen en paz. Que haya por lo menos diez lanzas.', go: ir('campamento') },
    { key: 'mur2', text: 'Muralla a nivel 2', how: 'Cada nivel suma 15% a la defensa.', done: p.muralla >= 2,
      dice: 'Una buena empalizada deja dormir tranquilo. Levántala.', go: ir('muralla') },
    { key: 'colonia1', text: 'Funda tu primera colonia', how: 'En Colonias: elige un yacimiento con lo que a tu caleta le falta (madera, cobre, sal...) y manda colonos en una barca.', done: s.colonies.length > 0,
      dice: 'Nuestra veta no da todo lo que hace falta. Otras orillas sí: manda colonos en una balsa.', go: 'data-open="colonies"' },
    { key: 'carga1', text: 'Trae carga de una colonia', how: 'Las barcas van a la colonia y vuelven con lo que juntó.', done: localStorage.getItem('thelive.carga') === '1' || s.expeditions.some((e) => e.kind === 'transporte'),
      dice: 'Una colonia no sirve si su carga se queda allá. Manda barcas a traerla.', go: 'data-open="colonies"' },
    { key: 'oro15', text: 'Junta 15 de oro', how: 'Las obras de nivel 4 piden oro: lávalo en bajamar, busca restos de barcos o asalta una guarida.', done: Number(p.oro) >= 15 || EDIFICIOS.some((b) => p[b] >= 4),
      dice: 'Cuando el mar se retira, el oro brilla en las quebradas. Lo vas a necesitar para obras grandes.', go: 'data-open="expeditions" data-dest="oro" data-n="2"' },
    { key: 'nivel4', text: 'Primera obra de nivel 4', how: 'Desde aquí cada nivel pide oro (5 por nivel sobre el 3).', done: EDIFICIOS.some((b) => p[b] >= 4),
      dice: 'Ya no somos un campamento. Haz tu primera obra grande.', go: 'data-open="guide"' },
    { key: 'fogon4', text: 'Fogón a nivel 4: era de las chalupas', how: 'Las chalupas cargan 250 cada una (las balsas, 100).', done: p.fogon >= 4,
      dice: 'Con un fogón grande aprendemos a hacer chalupas: llevan más del doble que una balsa.', go: ir('fogon') },
    { key: 'expl5', text: 'Explotación a nivel 5', how: 'Tu caleta produce 100 por hora de su recurso.', done: p.explotacion >= 5,
      dice: 'Que la veta trabaje por nosotros.', go: ir('explotacion') },
    { key: 'colonia3', text: 'Tres colonias', how: 'Con el Fogón en nivel 8 puedes tener tres.', done: s.colonies.length >= 3,
      dice: 'Tres orillas con nuestro fuego. Así crece un pueblo.', go: 'data-open="colonies"' },
    { key: 'fogon7', text: 'Fogón a nivel 7: era de las lanchas a vela', how: 'Las lanchas cargan 500 cada una.', done: p.fogon >= 7,
      dice: 'Los jóvenes quieren atar telas a los palos para que el viento empuje. Déjalos.', go: ir('fogon') },
    { key: 'todo5', text: 'Todos los edificios a nivel 5', how: 'Una caleta firme: aguanta a los piratas y crece sola.', done: all(5),
      dice: 'Una caleta firme, de punta a punta.', go: 'data-open="port"' },
    { key: 'expl10', text: 'Explotación a nivel 10', how: 'El máximo: 200 por hora.', done: p.explotacion >= 10,
      dice: 'Nunca nadie sacó tanto de esta tierra.', go: ir('explotacion') },
    { key: 'todo10', text: 'Caleta completa: todo a nivel 10', how: 'La caleta más grande de la costa. Y a pelear el primer lugar de la temporada.', done: all(MAX_LEVEL),
      dice: 'Cuando yo era niña, aquí solo había rocas. Mira lo que hiciste.', go: 'data-open="port"' },
  ];
}

const PREMIO_NOMBRE: Record<string, string> = { piedra: 'piedra', sal: 'sal', cobre: 'cobre', madera: 'madera', viveres: 'víveres', oro: 'oro', guerreros: 'guerreros', barcas: 'barca' };
/** «100 piedra, 100 madera y 1 barca» */
export const premioTxt = (r: Premio | undefined) =>
  r ? y(Object.entries(r).filter(([, n]) => n).map(([k, n]) => `${n} ${n === 1 || k !== 'barcas' ? PREMIO_NOMBRE[k] : 'barcas'}`)) : '';
export const premioHtml = (r: Premio | undefined) =>
  r ? Object.entries(r).filter(([, n]) => n).map(([k, n]) => `<span class="pr">${ICON[k as keyof typeof ICON] ?? ''}${n}</span>`).join('') : '';

/** Metas cumplidas cuyo premio no se ha recibido. */
export const porCobrar = (s: GameState) => metas(s).filter((m) => m.done && !s.goals.claimed.includes(m.key) && s.goals.rewards[m.key]);

// ---------- La guía completa ----------
export function guideHtml(s: GameState, r: Res): string {
  const ms = metas(s);
  const hechas = ms.filter((m) => m.done).length;
  const actual = ms.findIndex((m) => !m.done);
  const metasHtml = ms.map((m, i) => {
    const premio = s.goals.rewards[m.key];
    const cobrar = m.done && premio && !s.goals.claimed.includes(m.key);
    return `<li class="${m.done ? 'done' : i === actual ? 'now' : ''}">
      <span class="check">${m.done ? '✓' : i === actual ? '›' : ''}</span>
      <div><b>${esc(m.text)}</b>${i === actual ? `<small>${esc(m.how)}</small>` : ''}
        ${premio && !(m.done && !cobrar) ? `<span class="premio">${premioHtml(premio)}</span>` : ''}</div>
      ${cobrar ? `<button class="claim" data-claim="${m.key}">Recibir</button>` : ''}</li>`;
  }).join('');

  const obra = proximaObra(s, r);
  let paso = '';
  if (obra) {
    const nombre = nombreEdificio(s, obra.b);
    paso = obra.falta
      ? `<p>Para subir <b>${nombre}</b> a nivel ${obra.level} te faltan <b>${obra.falta.lista}</b>. ${obra.falta.consejo}</p>
         <button class="primary-wide" ${irABuscar(obra.falta)}>${obra.falta.noCabe ? 'Ver el almacén' : obra.falta.dest ? 'Ir a buscarlo' : 'Ver guaridas'}</button>`
      : `<p>Ya puedes subir <b>${nombre}</b> a nivel ${obra.level}.</p>
         <button class="primary-wide" data-open="building" data-b="${obra.b}">Construir</button>`;
  }

  // tabla de niveles por edificio
  let quedan = 0;
  const tablas = EDIFICIOS.map((b) => {
    const lvl = s.port[b];
    const rows = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map((n) => {
      const c = buildCost(b, n);
      if (n > lvl) quedan += c.secs;
      return `<tr class="${n <= lvl ? 'past' : n === lvl + 1 ? 'next' : ''}"><td>${n}</td><td>${c.piedra}</td><td>${c.sal}</td><td>${c.cobre}</td>${b === 'fogon' ? `<td>${c.madera}</td>` : ''}<td class="gold">${c.oro || ''}</td><td>${duration(c.secs * 1000)}</td></tr>`;
    }).join('');
    return `<details><summary><b>${EDIFICIO_INFO[b].nombre}</b> · nivel ${lvl} de ${MAX_LEVEL}</summary>
      <p class="muted small">${esc(EDIFICIO_INFO[b].desc)}</p>
      <table class="levels"><thead><tr><th>Nv</th><th>${ICON.piedra}</th><th>${ICON.sal}</th><th>${ICON.cobre}</th>${b === 'fogon' ? `<th>${ICON.madera}</th>` : ''}<th>${ICON.oro}</th><th>Tiempo</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }).join('');

  const hacer: [string, string, string][] = [
    [ICON.gestion, 'Construir', 'Toca un edificio en tu puerto, o abre Gestión. Las obras van de a una (hasta 3 en cola) y siguen aunque cierres el juego.'],
    [ICON.expedicion, 'Expediciones', 'Manda gente a pescar, raspar sal, cortar piedra, buscar cobre o lavar oro. Vuelven con carga según cuántos fueron.'],
    [ICON.viveres, 'Abastecer', 'La gente y los guerreros comen. Sin víveres hay hambre y todo rinde a la mitad. Pesca o sala pescado.'],
    [ICON.fogon, 'Casa del Fogón', 'El centro de la caleta. Ningún edificio pasa su nivel; además marca tu era (balsas, chalupas, lanchas) y cuántas colonias puedes tener.'],
    [ICON.colonia, 'Colonias', 'Tu caleta tiene una sola veta. Funda colonias en islas y tierra adentro, cada una con la suya, y trae la carga en barcas.'],
    [ICON.madera, 'Madera y feria', 'La madera hace barcas y el Fogón: tálala, tráela de un bosque o cámbiala en la feria. La feria cobra comisión y tiene un tope diario: ir a buscar siempre rinde más, cambiar es para salir de un apuro.'],
    [ICON.trofeo, 'Temporadas', 'Cada 4 meses termina la temporada: las 3 mejores caletas ganan un título y oro, y la costa vuelve a empezar.'],
    [ICON.oro, 'Oro', 'Escaso y no se puede robar. Lo piden las obras de nivel 4 o más; también paga mercenarios y al mercader.'],
    [ICON.mundo, 'Mundo y mareas', 'Camina por la costa. Con bajamar aparecen vetas y restos de barcos para recoger, y se cruzan las quebradas.'],
    [ICON.guarida, 'Guaridas', 'Piratas y forajidos salen a asaltar (el vigía avisa 45 min antes). Atácalos en su guarida y llévate su escondite.'],
    [ICON.guerreros, 'Vecinos', 'Puedes asaltar otras caletas cercanas. En Gestión dejas órdenes para defenderte aunque no estés.'],
    [ICON.cronica, 'Crónica', 'Todo lo que pasó mientras no estabas, contado como historia.'],
  ];

  return `
    <h2>Guía</h2>
    <h3>Tu siguiente paso</h3>
    ${paso || '<p>Tu caleta está completa. ¡Bien hecho!</p>'}
    <h3>Metas <small class="muted">${hechas} de ${ms.length}</small></h3>
    <ol class="metas">${metasHtml}</ol>
    <h3>Qué puedes hacer</h3>
    <div class="howto">${hacer.map(([i, t, d]) => `<div>${i}<p><b>${t}</b><small>${d}</small></p></div>`).join('')}</div>
    <h3>Edificios y niveles</h3>
    <p class="muted">Hay 5 edificios y cada uno llega hasta el nivel ${MAX_LEVEL}, pero ninguno puede pasar a la Casa del Fogón. Cada nivel cuesta 1,7 veces más que el anterior. Los primeros son rápidos (el nivel 2 sale en minutos) y desde el 5 cada nivel tarda el doble; desde el nivel 4 piden oro.
      Tu Fogón está en nivel ${s.port.fogon}: ${eraDe(s.port.fogon).nombre.toLowerCase()}, ${coloniasMax(s.port.fogon)} colonia${coloniasMax(s.port.fogon) === 1 ? '' : 's'}${coloniasMax(s.port.fogon) < 3 ? ` (la siguiente con nivel ${fogonParaColonias(coloniasMax(s.port.fogon) + 1)})` : ''}.
      Te quedan <b>${duration(quedan * 1000)}</b> de obras para completar la caleta.</p>
    ${tablas}
    <h3>¿Hay un final?</h3>
    <p class="muted">Sí: cada temporada dura 4 meses (tres al año).${s.season ? ` La ${esc(s.season.name)} termina en <b>${duration(new Date(s.season.ends_at).getTime() - store.serverNow())}</b>.` : ''}
      Al cierre, las tres caletas con más puntaje ganan un título (${PREMIOS.join(', ')}) y oro para la siguiente, y la costa vuelve a empezar desde cero.
      La producción corre aunque no estés. Si pasas 14 días sin entrar tu caleta se duerme: nadie la puede asaltar, pero tampoco le llegan piratas.</p>
    <button class="secondary" data-open="season">${ICON.trofeo} Ver el ranking</button>`;
}
