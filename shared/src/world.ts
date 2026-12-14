// Mundo de Pleamar 0.1: marea, terreno, caletas y lugares para recolectar.
// Este módulo lo usan el cliente (Phaser), el servidor (Colyseus) y el script
// que genera la semilla SQL. Si cambias algo aquí que también vive en la base de
// datos (marea, caletas, nodos, costos), vuelve a correr `npm run gen:seed`.

export type Recurso = 'piedra' | 'sal' | 'cobre';
export const RECURSOS: Recurso[] = ['piedra', 'sal', 'cobre'];

// ---------- Marea ----------
// Ciclo de 3 días: 36 h de bajamar y 36 h de pleamar. Debe coincidir con
// public.tide_is_low() en supabase/migrations.
export const TIDE_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
export const TIDE_PERIOD_MS = 72 * 3600 * 1000;

export function tidePhase(t: number = Date.now()): number {
  const p = (t - TIDE_EPOCH_MS) % TIDE_PERIOD_MS;
  return (p + TIDE_PERIOD_MS) % TIDE_PERIOD_MS;
}

export function isLowTide(t: number = Date.now()): boolean {
  return tidePhase(t) < TIDE_PERIOD_MS / 2;
}

/** Próximos cambios de marea a partir de t. */
export function tideCalendar(t: number = Date.now(), count = 4): { at: number; low: boolean }[] {
  const half = TIDE_PERIOD_MS / 2;
  const phase = tidePhase(t);
  let next = t - (phase % half) + half;
  const out: { at: number; low: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ at: next, low: isLowTide(next + 1) });
    next += half;
  }
  return out;
}

// ---------- Terreno ----------
export const TILE = 32;
export const WORLD_W = 4000;
export const WORLD_H = 2400;
export const COLS = Math.ceil(WORLD_W / TILE);
export const ROWS = Math.ceil(WORLD_H / TILE);

/** Línea de costa: arriba de ella hay tierra (acantilados y cerros). */
export function coastY(x: number): number {
  return 900 + 110 * Math.sin(x / 300) + 55 * Math.sin(x / 97 + 1);
}

/** Bancos de arena que la bajamar destapa frente a la costa. */
export const FLAT_DEPTH = 260;

/** Quebradas que separan las tres zonas: se cruzan a pie solo en bajamar. */
export const INLETS = [1330, 2670];
export const INLET_HALF_W = 56;

export function zoneOf(x: number): number {
  return x < INLETS[0] ? 0 : x < INLETS[1] ? 1 : 2;
}

export interface Island { x: number; y: number; r: number; name: string }
export const ISLANDS: Island[] = [
  { x: 620, y: 1560, r: 120, name: 'Isla del Mascarón' },
  { x: 1980, y: 1640, r: 150, name: 'Isla de los Huesos' },
  { x: 3330, y: 1540, r: 110, name: 'Isla Guanera' },
];
const ISLAND_SHOAL = 230; // banco de arena alrededor de cada isla

export type Terrain = 'land' | 'tidal' | 'sea';

export function terrainAt(x: number, y: number): Terrain {
  for (const isl of ISLANDS) {
    const d = Math.hypot(x - isl.x, y - isl.y);
    if (d <= isl.r) return 'land';
    if (d <= isl.r + ISLAND_SHOAL) return 'tidal';
  }
  const c = coastY(x);
  if (y < c) {
    for (const ix of INLETS) if (Math.abs(x - ix) < INLET_HALF_W) return 'tidal';
    return 'land';
  }
  if (y < c + FLAT_DEPTH) return 'tidal';
  // franja de arena que une la costa con cada isla en bajamar
  for (const isl of ISLANDS) {
    if (Math.abs(x - isl.x) < 70 && y < isl.y) return 'tidal';
  }
  return 'sea';
}

export function isWalkable(x: number, y: number, lowTide: boolean): boolean {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return false;
  const t = terrainAt(x, y);
  return t === 'land' || (t === 'tidal' && lowTide);
}

// ---------- Caletas ----------
const COVE_NAMES = [
  'Caleta Niebla', 'Punta Guano', 'Bahía Ceniza', 'Caleta Lobos', 'Roca Partida',
  'Caleta Brava', 'Punta Sal', 'Ensenada Quieta', 'Caleta Cobriza', 'Morro Alto',
  'Caleta Huesos', 'Punta Faro', 'Bahía Espuma', 'Caleta Gris', 'Piedra Blanca',
  'Caleta Honda', 'Punta Viento', 'Caleta Seca', 'Bahía Raíz', 'Caleta Fría',
  'Punta Arena', 'Caleta Vieja', 'Morro Negro', 'Caleta Norte',
];

export interface Cove { id: number; name: string; x: number; y: number; zone: number; recurso: Recurso }

export const COVES: Cove[] = (() => {
  const out: Cove[] = [];
  const n = COVE_NAMES.length;
  const margin = 110;
  const step = (WORLD_W - 2 * margin) / (n - 1);
  for (let i = 0; i < n; i++) {
    let x = Math.round(margin + i * step);
    for (const ix of INLETS) {
      if (Math.abs(x - ix) < INLET_HALF_W + 60) x = x < ix ? ix - INLET_HALF_W - 60 : ix + INLET_HALF_W + 60;
    }
    const y = Math.round(coastY(x) - 70);
    out.push({ id: i + 1, name: COVE_NAMES[i], x, y, zone: zoneOf(x), recurso: RECURSOS[i % 3] });
  }
  return out;
})();

// ---------- Vetas y restos ----------
export interface ResourceNode {
  id: number; kind: 'veta' | 'restos'; recurso: Recurso | null;
  x: number; y: number; tidal: boolean; amount: number;
}

export const NODES: ResourceNode[] = (() => {
  const out: ResourceNode[] = [];
  let id = 1;
  // vetas en los bancos de arena: solo se alcanzan en bajamar
  for (let i = 0; i < 18; i++) {
    const x = 160 + i * 215 + (i % 2) * 40;
    if (INLETS.some((ix) => Math.abs(x - ix) < INLET_HALF_W + 30)) continue;
    const y = Math.round(coastY(x) + 90 + (i % 3) * 50);
    const recurso = i % 2 === 0 ? 'cobre' : 'piedra';
    out.push({ id: id++, kind: 'veta', recurso, x, y, tidal: true, amount: 60 });
  }
  // restos de barcos en las islas abandonadas
  for (const isl of ISLANDS) {
    out.push({ id: id++, kind: 'restos', recurso: null, x: isl.x - 40, y: isl.y - 20, tidal: false, amount: 120 });
    out.push({ id: id++, kind: 'restos', recurso: null, x: isl.x + 45, y: isl.y + 30, tidal: false, amount: 120 });
  }
  // vetas de cobre en las quebradas
  for (const ix of INLETS) {
    out.push({ id: id++, kind: 'veta', recurso: 'cobre', x: ix, y: Math.round(coastY(ix) - 260), tidal: true, amount: 80 });
  }
  return out;
})();

// ---------- Guaridas de piratas y forajidos ----------
// Deben coincidir con la tabla public.lairs (migración 0005).
export interface Lair {
  id: number; name: string; kind: 'piratas' | 'forajidos';
  x: number; y: number; zone: number; tidal: boolean; // tidal: en una isla, solo se llega en bajamar
  max: number; // fuerza máxima (se recupera con el tiempo)
}
export const LAIRS: Lair[] = [
  { id: 1, name: 'Guarida del Mascarón', kind: 'piratas', x: 610, y: 1505, zone: zoneOf(610), tidal: true, max: 45 },
  { id: 2, name: 'Cueva de los Contrabandistas', kind: 'forajidos', x: 1460, y: Math.round(coastY(1460) - 400), zone: zoneOf(1460), tidal: false, max: 30 },
  { id: 3, name: 'Refugio del Cerro Quemado', kind: 'forajidos', x: 2200, y: 280, zone: zoneOf(2200), tidal: false, max: 40 },
  { id: 4, name: 'Fondeadero Negro', kind: 'piratas', x: 3330, y: 1475, zone: zoneOf(3330), tidal: true, max: 60 },
];

// ---------- Yacimientos para colonias ----------
// Deben coincidir con la tabla public.colony_sites (migración 0007).
export interface Site { id: number; name: string; x: number; y: number; zone: number; island: boolean; recurso: 'piedra' | 'sal' | 'cobre' | 'madera' | 'oro'; slots: number }
export const SITES: Site[] = [
  { id: 1, name: 'Monte de los Coigües', x: 700, y: 430, zone: 0, island: false, recurso: 'madera', slots: 4 },
  { id: 2, name: 'Bosque del Mascarón', x: 590, y: 1615, zone: 0, island: true, recurso: 'madera', slots: 3 },
  { id: 3, name: 'Quebrada del Cobre Viejo', x: 1800, y: 420, zone: 1, island: false, recurso: 'cobre', slots: 4 },
  { id: 4, name: 'Cantera de los Huesos', x: 1930, y: 1700, zone: 1, island: true, recurso: 'piedra', slots: 4 },
  { id: 5, name: 'Bosque de los Huesos', x: 2060, y: 1590, zone: 1, island: true, recurso: 'madera', slots: 4 },
  { id: 6, name: 'Alerzal del Norte', x: 2480, y: 400, zone: 1, island: false, recurso: 'madera', slots: 4 },
  { id: 7, name: 'Lavadero del Diablo', x: 3010, y: 380, zone: 2, island: false, recurso: 'oro', slots: 2 },
  { id: 8, name: 'Guaneras', x: 3290, y: 1600, zone: 2, island: true, recurso: 'sal', slots: 4 },
  { id: 9, name: 'Salar Alto', x: 3620, y: 430, zone: 2, island: false, recurso: 'sal', slots: 4 },
];
