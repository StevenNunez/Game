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

/** Costo y duración (segundos) de subir un edificio al nivel `level`. */
export function buildCost(b: Edificio, level: number) {
  const k = Math.pow(1.7, level - 1);
  const base = BASE[b];
  return {
    piedra: Math.round(base.piedra * k),
    sal: Math.round(base.sal * k),
    cobre: Math.round(base.cobre * k),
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
