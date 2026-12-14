// Reglas del prototipo. La fuente de verdad es la base de datos
// (supabase/migrations); estas copias sirven para mostrar costos y tiempos
// en el cliente. Si cambias una, cambia la otra.
import type { Recurso } from './world';

export type Edificio = 'fogon' | 'explotacion' | 'almacen' | 'muralla' | 'campamento';
export const EDIFICIOS: Edificio[] = ['fogon', 'explotacion', 'almacen', 'muralla', 'campamento'];
export const MAX_LEVEL = 10;

export const EDIFICIO_INFO: Record<Edificio, { nombre: string; desc: string }> = {
  fogon: { nombre: 'Casa del Fogón', desc: 'El centro de la caleta. Ningún edificio puede pasar su nivel. Marca la era de tus barcas y cuántas colonias puedes tener.' },
  explotacion: { nombre: 'Explotación', desc: 'Cantera, salinas o mina según tu caleta. Produce tu recurso principal.' },
  almacen: { nombre: 'Almacén', desc: 'Guarda unos 7 días de producción. Su bodega protegida no se puede saquear.' },
  muralla: { nombre: 'Muralla', desc: 'Cada nivel suma 15% a la defensa. Un asalto exitoso la daña.' },
  campamento: { nombre: 'Campamento', desc: 'Entrena guerreros más rápido.' },
};

const BASE: Record<Edificio, { piedra: number; sal: number; cobre: number; min: number }> = {
  fogon: { piedra: 100, sal: 60, cobre: 40, min: 50 },
  explotacion: { piedra: 60, sal: 40, cobre: 20, min: 30 },
  almacen: { piedra: 80, sal: 30, cobre: 10, min: 40 },
  muralla: { piedra: 120, sal: 20, cobre: 10, min: 45 },
  campamento: { piedra: 50, sal: 60, cobre: 40, min: 30 },
};

/** Oro que pide una obra: desde el nivel 4, 5 por cada nivel sobre el 3. */
export const oroNivel = (level: number) => Math.max(0, level - 3) * 5;

/** Los primeros niveles son rápidos: nivel 2 en minutos, nivel 3 en un rato, nivel 4 en horas. */
function obraSegs(min: number, level: number) {
  if (level <= 2) return min * 4;
  if (level === 3) return min * 20;
  if (level === 4) return min * 60 * 4;
  return min * 60 * Math.pow(2, level - 1);
}

/** Costo y duración (segundos) de subir un edificio al nivel `level`. */
export function buildCost(b: Edificio, level: number) {
  const k = Math.pow(1.7, level - 1);
  const base = BASE[b];
  return {
    piedra: Math.round(base.piedra * k),
    sal: Math.round(base.sal * k),
    cobre: Math.round(base.cobre * k),
    oro: oroNivel(level),
    madera: b === 'fogon' ? Math.round(50 * k) : 0,
    secs: obraSegs(base.min, level),
  };
}

export const GUERRERO_COSTO = { piedra: 0, sal: 8, cobre: 2 };
export const GUERRERO_SEGS = 360; // dividido por el nivel del campamento

export const PROD_PRINCIPAL = 20; // por hora y nivel de explotación
export const PROD_SECUNDARIA = 3; // recolección de los otros recursos, por hora
export const capacidad = (almacen: number) => 3360 * almacen;
export const bodega = (almacen: number) => 300 * almacen;

export function produccion(principal: Recurso, r: Recurso, explotacion: number) {
  return r === principal ? PROD_PRINCIPAL * explotacion : PROD_SECUNDARIA;
}

export const NOMBRE_RECURSO: Record<Recurso, string> = { piedra: 'Piedra', sal: 'Sal', cobre: 'Cobre' };

// ---------- Víveres y gente ----------
// La gente y los guerreros comen víveres (pescado, mariscos, charqui). Si se
// acaban, hay hambre: todo produce a la mitad y no llega gente nueva.
export const VIVERES_ORILLA = 6;        // pesca de orilla por hora, sin hacer nada
export const COME_GENTE = 0.4;          // víveres por persona y hora
export const COME_GUERRERO = 0.6;       // víveres por guerrero y hora
export const CRECE_GENTE = 1;           // personas nuevas por hora si hay comida
export const gentemax = (explotacion: number) => 8 + 4 * explotacion;
export const SALAR = 3;                 // 1 sal conserva 3 de víveres (pescado salado)

export const viveresNeto = (gente: number, guerreros: number) =>
  VIVERES_ORILLA - COME_GENTE * gente - COME_GUERRERO * guerreros;

// ---------- Expediciones de recolección ----------
export type Destino = 'viveres' | 'piedra' | 'sal' | 'cobre' | 'oro' | 'madera';
export const EXPEDICION: Record<Destino, { nombre: string; verbo: string; lugar: string; min: number; porPersona: number }> = {
  viveres: { nombre: 'Pesca y marisqueo', verbo: 'pescar y mariscar', lugar: 'los roqueríos', min: 40, porPersona: 20 },
  sal: { nombre: 'Salinas', verbo: 'raspar sal', lugar: 'las pozas de sal', min: 60, porPersona: 15 },
  piedra: { nombre: 'Cantera del cerro', verbo: 'cortar piedra', lugar: 'los cerros', min: 60, porPersona: 15 },
  madera: { nombre: 'Talar en el monte', verbo: 'talar', lugar: 'el monte', min: 60, porPersona: 12 },
  cobre: { nombre: 'Vetas de cobre', verbo: 'buscar cobre', lugar: 'las quebradas', min: 90, porPersona: 10 },
  oro: { nombre: 'Lavar oro', verbo: 'lavar oro', lugar: 'el fondo de las quebradas', min: 150, porPersona: 1 },
};
export const DESTINOS: Destino[] = ['viveres', 'madera', 'sal', 'piedra', 'cobre', 'oro'];

// ---------- Oro ----------
// Escaso y nadie lo puede robar. Sirve para obras de nivel 4 o más,
// mercenarios y el mercader.
export const MERCENARIOS_POR_ORO = 2;
// 1 oro son ~2,5 horas de una persona lavando: el mercader da menos de lo que esa persona juntaría yendo a buscarlo.
export const MERCADER_ORO: Record<'viveres' | 'piedra' | 'sal' | 'cobre', number> = { viveres: 40, piedra: 25, sal: 25, cobre: 15 };
export const ORO_RESTOS = 3;
/** Minutos de ida y vuelta. Con pleamar las quebradas se inundan y el cobre tarda el doble. */
export const expedicionMin = (d: Destino, low: boolean) => EXPEDICION[d].min * (d === 'cobre' && !low ? 2 : 1);
export const EXPEDICIONES_MAX = 3;
export const GENTE_EN_CASA = 2;         // siempre se quedan al menos 2 cuidando el fuego
export const CARGA_GUERRERO = 15;

/**
 * Simula el puerto `h` horas hacia adelante, igual que public._produce.
 */
export function avanzar(p: {
  piedra: number; sal: number; cobre: number; viveres: number; gente: number; guerreros: number;
  explotacion: number; almacen: number; madera?: number;
}, principal: Recurso, h: number) {
  const cap = capacidad(p.almacen);
  const net = viveresNeto(p.gente, p.guerreros);
  const hok = net >= 0 ? h : p.viveres <= 0 ? 0 : Math.min(h, p.viveres / -net);
  const heff = hok + 0.5 * (h - hok);
  const r = (k: Recurso, v: number) => Math.min(v + heff * produccion(principal, k, p.explotacion), Math.max(cap, v));
  return {
    piedra: r('piedra', p.piedra), sal: r('sal', p.sal), cobre: r('cobre', p.cobre),
    madera: Math.min((p.madera ?? 0) + heff * MADERA_MONTE, Math.max(cap, p.madera ?? 0)),
    viveres: Math.max(0, Math.min(p.viveres + net * h, Math.max(cap, p.viveres))),
    gente: p.gente < gentemax(p.explotacion) ? Math.min(gentemax(p.explotacion), p.gente + CRECE_GENTE * hok) : p.gente,
    cap, net, hambre: hok < h || p.viveres <= 0,
  };
}

// ---------- Madera, barcas y eras ----------
// La madera sirve para el Fogón, las barcas y las colonias.
export const MADERA_MONTE = 5;          // madera por hora que sale sola del monte
export interface Era { n: number; nombre: string; barca: string; barcas: string; carga: number; costo: { madera: number; cobre: number; sal: number } }
export const ERAS: Era[] = [
  { n: 1, nombre: 'Era de las balsas', barca: 'balsa', barcas: 'balsas', carga: 100, costo: { madera: 40, cobre: 0, sal: 0 } },
  { n: 2, nombre: 'Era de las chalupas', barca: 'chalupa', barcas: 'chalupas', carga: 250, costo: { madera: 80, cobre: 20, sal: 0 } },
  { n: 3, nombre: 'Era de las lanchas a vela', barca: 'lancha', barcas: 'lanchas', carga: 500, costo: { madera: 150, cobre: 40, sal: 20 } },
];
export const eraDe = (fogon: number) => ERAS[fogon >= 7 ? 2 : fogon >= 4 ? 1 : 0];
export const barcasMax = (fogon: number) => 2 + 2 * fogon;
export const coloniasMax = (fogon: number) => Math.floor((fogon + 1) / 3);
/** Nivel de Fogón que hace falta para tener `n` colonias. */
export const fogonParaColonias = (n: number) => 3 * n - 1;

// ---------- Colonias ----------
export type RecursoColonia = 'piedra' | 'sal' | 'cobre' | 'madera' | 'oro';
export const COLONIA_COSTO = { madera: 100, piedra: 60, sal: 40, viveres: 50, colonos: 5, barcas: 1 };
export const COLONIA_MAX = 5;
export const coloniaRate = (r: RecursoColonia, lvl: number) => (r === 'oro' ? 0.4 : r === 'madera' ? 20 : 15) * lvl;
export const coloniaCap = (r: RecursoColonia, lvl: number) => (r === 'oro' ? 25 : 500) * lvl;
/** Costo de subir una colonia al nivel `lvl`. */
export function coloniaMejora(lvl: number) {
  const k = Math.pow(1.8, lvl - 2);
  return { madera: Math.round(80 * k), piedra: Math.round(60 * k), cobre: Math.round(30 * k), oro: Math.max(0, lvl - 3) * 5 };
}

// ---------- Trueque ----------
export type Trocable = 'piedra' | 'sal' | 'cobre' | 'madera' | 'viveres';
export const TROCABLES: Trocable[] = ['piedra', 'sal', 'cobre', 'madera', 'viveres'];
/** Lo que se puede dar en la feria: los víveres no (se comen, no se cambian). */
export const TROCABLES_DAR: Trocable[] = ['piedra', 'sal', 'cobre', 'madera'];
/** Valor de cada recurso según lo que cuesta juntarlo. El cobre es lo más difícil. */
export const VALOR: Record<Trocable, number> = { piedra: 1, sal: 1, madera: 1.25, cobre: 2, viveres: 0.5 };
/** Cuánto recibes por cada 1 que das: según el valor de cada cosa, con 20% de comisión
 *  si das lo que produce tu caleta y 50% si das otra cosa. Nunca conviene más que ir a buscarlo. */
export const truequeTasa = (dar: Trocable, recibir: Trocable, principal: Recurso) =>
  (VALOR[dar] / VALOR[recibir]) * (dar === principal ? 0.8 : 0.5);
/** Lo que la feria acepta por día, según el Fogón. */
export const feriaMax = (fogon: number) => 300 * Math.max(1, fogon);
/** Lo que una caleta puede recibir de su cofradía por día, según su Fogón. */
export const envioMax = (fogon: number) => 200 * Math.max(1, fogon);

// ---------- Temporadas ----------
export const PREMIOS = ['Señor de la Pleamar', 'Capitán de la Costa', 'Vigía de Honor'];
export const PREMIO_ORO = [30, 20, 10];
