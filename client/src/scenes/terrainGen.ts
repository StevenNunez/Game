import {
  WORLD_W, WORLD_H, ISLANDS, FLAT_DEPTH, coastY, terrainAt,
} from '@pleamar/shared/world';

// Terreno del mapa de exploración, calculado por código (sin imágenes externas).
// El terreno se pinta píxel a píxel a media resolución con relieve, acantilados,
// sendero costero, mar con profundidad y espuma. La bajamar es una capa aparte
// (bancos de arena, pozas, algas) que aparece y desaparece con la marea.

export const R = 2; // px de mundo por texel
const TW = WORLD_W / R;
const TH = WORLD_H / R;
const LAND = 0, TIDAL = 1, SEA = 2;

// ---------- ruido determinista ----------
function hash2(x: number, y: number) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number) {
  return vnoise(x, y) * 0.55 + vnoise(x * 2.03 + 17, y * 2.03) * 0.3 + vnoise(x * 4.1, y * 4.1 + 9) * 0.15;
}

type RGB = [number, number, number];
const hex = (h: number): RGB => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => { v = clamp01(v); return v * v * (3 - 2 * v); };

const C = {
  low: hex(0xc9ab79), mid: hex(0xa88b5f), high: hex(0x7d6646), peak: hex(0x6a5a48),
  scrub: hex(0x7c8150), scrubDark: hex(0x5f6a3e),
  rock: hex(0x7b6a5b), rockDark: hex(0x4b3f36), rim: hex(0xd8c49a),
  path: hex(0xdcc69a),
  shoal: hex(0x77c6b6), shallow: hex(0x3a9ab0), sea: hex(0x2a84a0), deep: hex(0x10324f),
  foam: hex(0xf4fbfb),
  sandDry: hex(0xe2cc98), sandWet: hex(0xb79f71), pool: hex(0x7cbcbc),
};

function islandAt(x: number, y: number, extra = 0) {
  for (const isl of ISLANDS) {
    const d = Math.sqrt((x - isl.x) ** 2 + (y - isl.y) ** 2);
    if (d <= isl.r + extra) return { isl, d };
  }
  return null;
}

export const TEX_W = TW, TEX_H = TH;

/** Calcula los píxeles de la capa base (pleamar) y de la capa de bajamar. Sin DOM: corre en un Worker. */
export function computeTerrain(): { base: Uint8ClampedArray; low: Uint8ClampedArray } {
  const type = new Uint8Array(TW * TH);
  const hgt = new Float32Array(TW * TH);
  const n1 = new Float32Array(TW * TH);

  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      const k = j * TW + i;
      const wx = i * R + 1, wy = j * R + 1;
      const t = terrainAt(wx, wy);
      type[k] = t === 'land' ? LAND : t === 'tidal' ? TIDAL : SEA;
      const n = fbm(wx / 190, wy / 190);
      n1[k] = n;
      if (t === 'land') {
        const on = islandAt(wx, wy);
        if (on) hgt[k] = 0.18 + (1 - on.d / on.isl.r) * 0.55 + (n - 0.5) * 0.4;
        else {
          const d = coastY(wx) - wy;
          hgt[k] = 0.1 + Math.pow(Math.min(1, d / 720), 0.8) * 0.9 + (n - 0.5) * 0.55;
        }
      }
    }
  }
  const T = (i: number, j: number) => (i < 0 || j < 0 || i >= TW || j >= TH ? SEA : type[j * TW + i]);
  const H = (i: number, j: number) => hgt[Math.max(0, Math.min(TH - 1, j)) * TW + Math.max(0, Math.min(TW - 1, i))];

  /** distancia (en texels, hasta max) al texel más cercano que cumple la condición, en 8 direcciones */
  const distTo = (i: number, j: number, max: number, want: (t: number) => boolean) => {
    for (let s = 1; s <= max; s++) {
      if (want(T(i + s, j)) || want(T(i - s, j)) || want(T(i, j + s)) || want(T(i, j - s))) return s;
      const q = Math.round(s * 0.7);
      if (want(T(i + q, j + q)) || want(T(i - q, j - q)) || want(T(i + q, j - q)) || want(T(i - q, j + q))) return s;
    }
    return max + 1;
  };

  const B = new Uint8ClampedArray(TW * TH * 4);
  const L = new Uint8ClampedArray(TW * TH * 4);

  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      const k = j * TW + i;
      const o = k * 4;
      const wx = i * R + 1, wy = j * R + 1;
      const t = type[k];
      const n = n1[k];
      const fine = vnoise(wx / 9, wy / 9);
      let col: RGB;

      if (t === LAND) {
        const h = hgt[k];
        col = h < 0.45 ? mix(C.low, C.mid, smooth(h / 0.45)) : h < 0.85 ? mix(C.mid, C.high, smooth((h - 0.45) / 0.4)) : mix(C.high, C.peak, smooth((h - 0.85) / 0.3));
        // matorral costero en manchas
        const scrub = vnoise(wx / 70 + 50, wy / 70);
        if (scrub > 0.58) col = mix(col, scrub > 0.76 ? C.scrubDark : C.scrub, Math.min(0.5, (scrub - 0.58) * 2.2));
        // relieve con luz desde arriba a la izquierda
        const sh = 1 + (H(i - 3, j - 3) - H(i + 3, j + 3)) * 7;
        let b = Math.max(0.72, Math.min(1.25, sh)) * (0.94 + fine * 0.12);
        // acantilado: cara que mira al mar (hacia abajo en pantalla)
        // distancia continua al borde (costa principal o isla) para un acantilado suave
        let down = 0;
        const onI = islandAt(wx, wy);
        // en las islas el acantilado mira al sur (hacia la cámara); al norte solo un borde
        const width = onI ? 2 + 11 * clamp01(((wy - onI.isl.y) / Math.max(1, onI.d) + 0.2) / 1.2) : 13;
        const edge = onI ? (onI.isl.r - onI.d) / R * (13 / width) : (coastY(wx) - wy) / R;
        if (edge < 13) down = Math.max(0.5, edge);
        else for (let s = 1; s <= 13; s++) if (T(i, j + s) !== LAND) { down = s; break; }
        const side = distTo(i, j, 3, (q) => q !== LAND);
        if (down) {
          const f = 1 - down / 14;
          const strata = 0.84 + 0.16 * Math.sin(down * 1.7 + n * 10 + fine * 1.5); // vetas paralelas a la costa
          col = mix(col, mix(C.rock, C.rockDark, f * 0.8), Math.min(1, f * 1.6));
          b *= strata;
          if (down >= 11) { col = mix(col, C.rim, 0.3 * (1 - (down - 11) / 2)); b = Math.max(b, 1.04); }
        } else if (side <= 3) {
          col = mix(col, C.rockDark, 0.35 * (1 - side / 4));
        }
        // sendero que une las caletas
        if (!islandAt(wx, wy)) {
          const py = coastY(wx) - 70 + (vnoise(wx / 60, 3.3) - 0.5) * 18;
          const dy = Math.abs(wy - py);
          if (dy < 4.5 && !down) { col = mix(col, C.path, 0.75); b = 0.98 + fine * 0.06; }
          else if (dy < 6.5 && !down) b *= 0.9;
        }
        col = [col[0] * b, col[1] * b, col[2] * b];
        B[o] = col[0]; B[o + 1] = col[1]; B[o + 2] = col[2]; B[o + 3] = 255;
        continue;
      }

      // ---------- agua (pleamar) ----------
      const on = islandAt(wx, wy, 400);
      const cy = coastY(wx);
      let shoalK = 0;
      if (t === TIDAL) {
        if (wy < cy) shoalK = 0.25; // quebrada
        else if (on && on.d < on.isl.r + 240) shoalK = clamp01((on.d - on.isl.r) / 230);
        else if (wy < cy + FLAT_DEPTH + 4) shoalK = clamp01((wy - cy) / FLAT_DEPTH);
        else shoalK = 0.7; // banco hacia las islas
        col = mix(C.shoal, C.shallow, shoalK * 0.9);
        col = mix(col, C.sandDry, Math.max(0, (fbm(wx / 90 + 3, wy / 90) - 0.45) * 0.4));
      } else {
        let depth = wy - cy - FLAT_DEPTH;
        for (const isl of ISLANDS) {
          depth = Math.min(depth, Math.sqrt((wx - isl.x) ** 2 + (wy - isl.y) ** 2) - isl.r - 230);
          if (Math.abs(wx - isl.x) < 70 && wy < isl.y) depth = Math.min(depth, Math.abs(Math.abs(wx - isl.x) - 70));
        }
        col = mix(C.sea, C.deep, smooth(Math.pow(clamp01(depth / 700), 0.75)));
      }
      const b = 0.975 + fine * 0.05 + (n - 0.5) * 0.08;
      const fl = distTo(i, j, 5, (q) => q === LAND);
      if (fl <= 5) {
        const f = fl <= 2 ? 0.75 : 0.75 * (1 - (fl - 2) / 4);
        col = mix(col, C.foam, f * (0.7 + fine * 0.4));
      }
      col = [col[0] * b, col[1] * b, col[2] * b];
      B[o] = col[0]; B[o + 1] = col[1]; B[o + 2] = col[2]; B[o + 3] = 255;

      // ---------- capa de bajamar ----------
      if (t === TIDAL) {
        const ds = distTo(i, j, 8, (q) => q === SEA);
        let sc = mix(C.sandDry, C.sandWet, wy < cy ? 0.55 : clamp01(shoalK * 0.8 + (ds <= 8 ? (1 - ds / 9) * 0.5 : 0)));
        let sb = 0.95 + 0.05 * Math.sin(wy * 0.42 + wx * 0.06 + n * 13) + fine * 0.06;
        const pool = vnoise(wx / 55 + 7, wy / 55);
        if (pool > 0.8 && ds > 3) { sc = mix(sc, C.pool, Math.min(0.9, (pool - 0.8) * 10)); sb = 1.02; }
        L[o] = sc[0] * sb; L[o + 1] = sc[1] * sb; L[o + 2] = sc[2] * sb; L[o + 3] = 255;
      } else if (t === SEA) {
        const dt = distTo(i, j, 5, (q) => q !== SEA);
        if (dt <= 5) {
          const f = dt <= 2 ? 0.8 : 0.8 * (1 - (dt - 2) / 4);
          L[o] = C.foam[0]; L[o + 1] = C.foam[1]; L[o + 2] = C.foam[2]; L[o + 3] = 255 * f * (0.7 + fine * 0.4);
        }
      }
    }
  }
  antialias(type, B, L);
  return { base: B, low: L };
}

/**
 * Suaviza los bordes tierra/agua (capa base) y arena/no arena (capa de bajamar):
 * en cada texel de borde se mide qué fracción cae de cada lado (4×4 muestras)
 * y se mezcla con el color vecino del otro lado.
 */
function antialias(type: Uint8Array, B: Uint8ClampedArray, L: Uint8ClampedArray) {
  const B0 = new Uint8ClampedArray(B), L0 = new Uint8ClampedArray(L);
  const offs = [-0.375, -0.125, 0.125, 0.375].map((o) => o * R);
  const at = (i: number, j: number) => type[Math.max(0, Math.min(TH - 1, j)) * TW + Math.max(0, Math.min(TW - 1, i))];
  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      const k = j * TW + i, t = type[k];
      const n4 = [at(i + 1, j), at(i - 1, j), at(i, j + 1), at(i, j - 1)];
      const landEdge = n4.some((q) => (q === LAND) !== (t === LAND));
      const tidalEdge = n4.some((q) => (q === TIDAL) !== (t === TIDAL));
      if (!landEdge && !tidalEdge) continue;
      const cx = i * R + 1, cy = j * R + 1;
      let nLand = 0, nTidal = 0;
      for (const ox of offs) for (const oy of offs) {
        const q = terrainAt(cx + ox, cy + oy);
        if (q === 'land') nLand++; else if (q === 'tidal') nTidal++;
      }
      // promedio de los vecinos 3×3 que cumplen una condición
      const avg = (src: Uint8ClampedArray, want: (q: number) => boolean) => {
        let r = 0, g = 0, b = 0, a = 0, c = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= TW || jj >= TH || !want(type[jj * TW + ii])) continue;
          const o = (jj * TW + ii) * 4;
          r += src[o]; g += src[o + 1]; b += src[o + 2]; a += src[o + 3]; c++;
        }
        return c ? [r / c, g / c, b / c, a / c] : null;
      };
      const o = k * 4;
      if (landEdge) {
        const cov = nLand / 16;
        const own = [B0[o], B0[o + 1], B0[o + 2]];
        const other = avg(B0, (q) => (q === LAND) !== (t === LAND));
        if (other) {
          const land = t === LAND ? own : other, water = t === LAND ? other : own;
          for (let c = 0; c < 3; c++) B[o + c] = water[c] + (land[c] - water[c]) * cov;
        }
      }
      if (tidalEdge) {
        const cov = nTidal / 16;
        const own = [L0[o], L0[o + 1], L0[o + 2], L0[o + 3]];
        const other = avg(L0, (q) => (q === TIDAL) !== (t === TIDAL));
        if (other) {
          const sand = t === TIDAL ? own : other, rest = t === TIDAL ? other : own;
          const a = cov * sand[3] + (1 - cov) * rest[3];
          if (a > 0) for (let c = 0; c < 3; c++) L[o + c] = (sand[c] * cov * sand[3] + rest[c] * (1 - cov) * rest[3]) / a;
          L[o + 3] = a;
        }
      }
    }
  }
}
