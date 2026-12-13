// Reglas del prototipo. La fuente de verdad es la base de datos
// (supabase/migrations); estas copias sirven para mostrar costos y tiempos
// en el cliente. Si cambias una, cambia la otra.
import type { Recurso } from './world';

export type Edificio = 'explotacion' | 'almacen' | 'muralla' | 'campamento';
export const EDIFICIOS: Edificio[] = ['explotacion', 'almacen', 'muralla', 'campamento'];
export const MAX_LEVEL = 10;

export const EDIFICIO_INFO: Record<Edificio, { nombre: string; desc: string }> = {
  explotacion: { nombre: 'Explotación', desc: 'Cantera, salinas o mina según tu caleta. Produce tu recurso principal.' },
  almacen: { nombre: 'Almacén', desc: 'Guarda unos 7 días de producción. Su bodega protegida no se puede saquear.' },
  muralla: { nombre: 'Muralla', desc: 'Cada nivel suma 15% a la defensa. Un asalto exitoso la daña.' },
  campamento: { nombre: 'Campamento', desc: 'Entrena guerreros más rápido.' },
};

const BASE: Record<Edificio, { piedra: number; sal: number; cobre: number; min: number }> = {
  explotacion: { piedra: 60, sal: 40, cobre: 20, min: 30 },
  almacen: { piedra: 80, sal: 30, cobre: 10, min: 40 },
  muralla: { piedra: 120, sal: 20, cobre: 10, min: 45 },
  campamento: { piedra: 50, sal: 60, cobre: 40, min: 30 },
};

/** Oro que pide una obra: desde el nivel 4, 5 por cada nivel sobre el 3. */
export const oroNivel = (level: number) => Math.max(0, level - 3) * 5;

/** Costo y duración (segundos) de subir un edificio al nivel `level`. */
export function buildCost(b: Edificio, level: number) {
  const k = Math.pow(1.7, level - 1);
  const base = BASE[b];
  return {
    piedra: Math.round(base.piedra * k),
    sal: Math.round(base.sal * k),
    cobre: Math.round(base.cobre * k),
    oro: oroNivel(level),
    secs: base.min * 60 * Math.pow(2, level - 1),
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
export type Destino = 'viveres' | 'piedra' | 'sal' | 'cobre' | 'oro';
export const EXPEDICION: Record<Destino, { nombre: string; verbo: string; lugar: string; min: number; porPersona: number }> = {
  viveres: { nombre: 'Pesca y marisqueo', verbo: 'pescar y mariscar', lugar: 'los roqueríos', min: 40, porPersona: 20 },
  sal: { nombre: 'Salinas', verbo: 'raspar sal', lugar: 'las pozas de sal', min: 60, porPersona: 15 },
  piedra: { nombre: 'Cantera del cerro', verbo: 'cortar piedra', lugar: 'los cerros', min: 60, porPersona: 15 },
  cobre: { nombre: 'Vetas de cobre', verbo: 'buscar cobre', lugar: 'las quebradas', min: 90, porPersona: 10 },
  oro: { nombre: 'Lavar oro', verbo: 'lavar oro', lugar: 'el fondo de las quebradas', min: 150, porPersona: 1 },
};
export const DESTINOS: Destino[] = ['viveres', 'sal', 'piedra', 'cobre', 'oro'];

// ---------- Oro ----------
// Escaso y nadie lo puede robar. Sirve para obras de nivel 4 o más,
// mercenarios y el mercader.
export const MERCENARIOS_POR_ORO = 2;
export const MERCADER_ORO: Record<'viveres' | 'piedra' | 'sal' | 'cobre', number> = { viveres: 40, piedra: 30, sal: 30, cobre: 30 };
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
  explotacion: number; almacen: number;
}, principal: Recurso, h: number) {
  const cap = capacidad(p.almacen);
  const net = viveresNeto(p.gente, p.guerreros);
  const hok = net >= 0 ? h : p.viveres <= 0 ? 0 : Math.min(h, p.viveres / -net);
  const heff = hok + 0.5 * (h - hok);
  const r = (k: Recurso, v: number) => Math.min(v + heff * produccion(principal, k, p.explotacion), Math.max(cap, v));
  return {
    piedra: r('piedra', p.piedra), sal: r('sal', p.sal), cobre: r('cobre', p.cobre),
    viveres: Math.max(0, Math.min(p.viveres + net * h, Math.max(cap, p.viveres))),
    gente: p.gente < gentemax(p.explotacion) ? Math.min(gentemax(p.explotacion), p.gente + CRECE_GENTE * hok) : p.gente,
    cap, net, hambre: hok < h || p.viveres <= 0,
  };
}
