import { computeTerrain, TEX_W, TEX_H } from './terrainGen';
import type Phaser from 'phaser';

type Pixels = { base: Uint8ClampedArray; low: Uint8ClampedArray };
let job: Promise<Pixels> | null = null;

/** Empieza a calcular el terreno en segundo plano (se llama al iniciar sesión). */
export function startTerrain(): Promise<Pixels> {
  if (job) return job;
  job = new Promise<Pixels>((resolve) => {
    try {
      const w = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<Pixels>) => { resolve(e.data); w.terminate(); };
      w.onerror = () => { w.terminate(); resolve(computeTerrain()); };
    } catch {
      resolve(computeTerrain()); // navegador sin Workers de módulo
    }
  });
  return job;
}

/** Crea las texturas 'wl-base' y 'wl-low' cuando el terreno esté listo. */
export async function terrainTextures(scene: Phaser.Scene) {
  if (scene.textures.exists('wl-base')) return;
  const { base, low } = await startTerrain();
  if (scene.textures.exists('wl-base')) return;
  for (const [key, px] of [['wl-base', base], ['wl-low', low]] as const) {
    const tex = scene.textures.createCanvas(key, TEX_W, TEX_H)!;
    const img = new ImageData(px as Uint8ClampedArray<ArrayBuffer>, TEX_W, TEX_H);
    tex.getContext().putImageData(img, 0, 0);
    tex.refresh();
  }
}
