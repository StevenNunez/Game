import type Phaser from 'phaser';

// Piezas del mapa de exploración (vegetación, caletas, vetas, personajes),
// dibujadas por código con canvas 2D al doble de tamaño para verse nítidas.

// ---------- piezas pequeñas (dibujadas al doble de tamaño, se muestran a escala 0.5) ----------
type Draw = (c: CanvasRenderingContext2D) => void;
function piece(scene: Phaser.Scene, key: string, w: number, h: number, draw: Draw) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w * 2, h * 2)!;
  const c = tex.getContext();
  c.scale(2, 2);
  draw(c);
  tex.refresh();
}
const ell = (c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string) => {
  c.fillStyle = fill; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill();
};
const poly = (c: CanvasRenderingContext2D, pts: number[], fill: string) => {
  c.fillStyle = fill; c.beginPath(); c.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath(); c.fill();
};
function soft(scene: Phaser.Scene, key: string, w: number, h: number, inner: string, outer: string) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h)!;
  const c = tex.getContext();
  const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  c.save(); c.translate(w / 2, h / 2); c.scale(1, h / w); c.translate(-w / 2, -w / 2);
  c.fillStyle = g; c.fillRect(0, 0, w, w); c.restore();
  tex.refresh();
}

export function makePieces(scene: Phaser.Scene) {
  // vegetación y rocas
  piece(scene, 'd-bush', 20, 16, (c) => {
    ell(c, 11, 12, 9, 3.5, 'rgba(40,30,20,0.35)');
    ell(c, 7, 9, 5, 4.5, '#56613a'); ell(c, 13, 8, 6, 5, '#66713f'); ell(c, 10, 6, 5, 4, '#7d8a4c');
    ell(c, 9, 5, 2, 1.5, 'rgba(220,230,160,0.35)');
  });
  piece(scene, 'd-bush2', 14, 12, (c) => {
    ell(c, 8, 9, 6, 2.5, 'rgba(40,30,20,0.35)');
    ell(c, 6, 6, 4, 3.5, '#6e6a3a'); ell(c, 9, 5, 4, 3.5, '#878248'); ell(c, 7, 4, 1.6, 1.2, 'rgba(240,230,170,0.4)');
  });
  piece(scene, 'd-rock', 16, 12, (c) => {
    ell(c, 9, 9.5, 7, 2.5, 'rgba(30,22,16,0.4)');
    poly(c, [2, 9, 4, 3, 9, 1, 14, 4, 15, 9], '#7d7266'); poly(c, [4, 3, 9, 1, 11, 5, 5, 6], '#a49888'); poly(c, [11, 5, 14, 4, 15, 9, 10, 9], '#5d544b');
  });
  piece(scene, 'd-cactus', 12, 24, (c) => {
    ell(c, 6.5, 22, 5, 1.8, 'rgba(30,22,16,0.35)');
    c.fillStyle = '#5f7a45'; c.fillRect(4.5, 4, 3.5, 18); c.fillRect(1, 9, 2.5, 7); c.fillRect(9, 7, 2.5, 7);
    c.fillRect(1, 14, 5, 2.4); c.fillRect(7, 12, 4.5, 2.4);
    c.fillStyle = '#7d9a5b'; c.fillRect(5, 4, 1.4, 18); c.fillRect(1.3, 9, 1, 6); c.fillRect(9.3, 7, 1, 6);
  });
  piece(scene, 'd-kelp', 30, 18, (c) => {
    for (let k = 0; k < 7; k++) ell(c, 6 + k * 3 + (k % 2) * 2, 6 + (k % 3) * 3, 4, 2.4, 'rgba(70,64,30,0.55)');
  });
  piece(scene, 'd-stack', 34, 40, (c) => {
    ell(c, 17, 34, 16, 5, 'rgba(240,250,250,0.7)');
    poly(c, [5, 34, 8, 14, 14, 4, 22, 6, 28, 18, 30, 34], '#5f544b');
    poly(c, [8, 14, 14, 4, 18, 6, 15, 20, 9, 30], '#8a7d70');
    ell(c, 15, 7, 6, 2.5, '#efeadf'); // guano en la cima
  });
  piece(scene, 'd-guano', 22, 12, (c) => {
    ell(c, 11, 6, 10, 5, 'rgba(245,242,230,0.85)'); ell(c, 6, 5, 3, 2, '#ffffff'); ell(c, 15, 7, 4, 2, '#f3efe2');
  });
  piece(scene, 'd-ribs', 34, 20, (c) => {
    c.strokeStyle = '#ece4d2'; c.lineWidth = 2; c.lineCap = 'round';
    c.beginPath(); c.moveTo(2, 15); c.lineTo(32, 15); c.stroke();
    for (let k = 0; k < 6; k++) { c.beginPath(); c.moveTo(5 + k * 5, 15); c.quadraticCurveTo(2 + k * 5, 4, 8 + k * 5, 2 + (k % 2) * 2); c.stroke(); }
  });
  piece(scene, 'd-crest', 24, 6, (c) => {
    c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(1, 4.5); c.quadraticCurveTo(7, 0.5, 12, 3); c.quadraticCurveTo(17, 5.5, 23, 2); c.stroke();
  });
  piece(scene, 'd-sail', 26, 30, (c) => {
    ell(c, 13, 26, 12, 2.5, 'rgba(255,255,255,0.45)');
    poly(c, [2, 22, 24, 22, 20, 27, 6, 27], '#5a3e28');
    c.fillStyle = '#3b2a1c'; c.fillRect(12, 3, 1.6, 20);
    poly(c, [13.6, 4, 23, 19, 13.6, 19], '#efe4cc'); poly(c, [12, 6, 12, 19, 5, 19], '#d8cbb0');
  });
  piece(scene, 'd-bird', 10, 5, (c) => {
    c.strokeStyle = '#2b2b2b'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(0.5, 1); c.quadraticCurveTo(3, 4, 5, 2.4); c.quadraticCurveTo(7, 4, 9.5, 1); c.stroke();
  });

  // caletas
  piece(scene, 'c-clear', 120, 70, (c) => {
    const g = c.createRadialGradient(60, 35, 5, 60, 35, 60);
    g.addColorStop(0, 'rgba(226,206,160,0.95)'); g.addColorStop(0.7, 'rgba(214,190,140,0.75)'); g.addColorStop(1, 'rgba(214,190,140,0)');
    c.save(); c.translate(60, 35); c.scale(1, 0.58); c.fillStyle = g; c.translate(-60, -35); c.beginPath(); c.arc(60, 35, 60, 0, Math.PI * 2); c.fill(); c.restore();
  });
  piece(scene, 'c-hut', 26, 24, (c) => {
    ell(c, 14, 21.5, 12, 2.6, 'rgba(30,20,12,0.4)');
    c.fillStyle = '#c9a77a'; c.fillRect(3, 10, 20, 11); // adobe
    c.fillStyle = '#a9875c'; c.fillRect(3, 17, 20, 4);
    poly(c, [0, 11, 13, 2, 26, 11, 23, 13, 3, 13], '#8d6b3f'); // techo de totora
    poly(c, [0, 11, 13, 2, 13, 5, 3, 12], '#b08a54');
    c.strokeStyle = 'rgba(60,40,20,0.5)'; c.lineWidth = 0.6;
    for (let k = 0; k < 5; k++) { c.beginPath(); c.moveTo(4 + k * 4, 12.5); c.lineTo(9 + k * 2, 5); c.stroke(); }
    c.fillStyle = '#3a2716'; c.fillRect(10.5, 14, 5, 7);
  });
  piece(scene, 'c-house', 34, 30, (c) => {
    ell(c, 18, 27, 16, 3, 'rgba(30,20,12,0.4)');
    c.fillStyle = '#b5a48c'; c.fillRect(3, 12, 28, 15);
    c.fillStyle = 'rgba(90,80,66,0.5)';
    for (let r = 0; r < 4; r++) for (let k = 0; k < 6; k++) c.fillRect(3 + k * 5 + (r % 2) * 2.5, 12.5 + r * 3.7, 4.2, 0.6);
    poly(c, [0, 13, 17, 2, 34, 13], '#7a4a30'); poly(c, [0, 13, 17, 2, 17, 6, 4, 13], '#9b6040');
    c.fillStyle = '#2f2014'; c.fillRect(14.5, 18, 6, 9);
    c.fillStyle = '#e8b45c'; c.fillRect(6, 16, 4, 3.5); c.fillRect(24, 16, 4, 3.5);
  });
  piece(scene, 'c-tower', 18, 40, (c) => {
    ell(c, 10, 37.5, 8, 2, 'rgba(30,20,12,0.4)');
    c.strokeStyle = '#5a3f26'; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(4, 38); c.lineTo(7, 12); c.moveTo(15, 38); c.lineTo(12, 12); c.moveTo(5, 30); c.lineTo(14, 22); c.moveTo(14, 30); c.lineTo(5, 22); c.stroke();
    c.fillStyle = '#7a5634'; c.fillRect(3, 9, 13, 4);
    poly(c, [2, 9, 9.5, 1, 17, 9], '#9c7a4a');
  });
  piece(scene, 'c-boat', 30, 12, (c) => {
    ell(c, 15, 10, 14, 2, 'rgba(20,30,40,0.35)');
    poly(c, [1, 4, 29, 4, 25, 10, 5, 10], '#6b4a2e'); poly(c, [1, 4, 29, 4, 28, 6, 2, 6], '#8f6a44');
    c.fillStyle = '#c7b08a'; c.fillRect(9, 2, 1.4, 3); c.fillRect(20, 2, 1.4, 3);
  });
  piece(scene, 'c-fire', 14, 12, (c) => {
    ell(c, 7, 9, 6, 2.4, '#5d564e'); ell(c, 7, 8.6, 4, 1.6, '#2b211a');
    poly(c, [4, 8.5, 7, 1, 10, 8.5], '#f08a2c'); poly(c, [5.5, 8.5, 7, 4, 8.5, 8.5], '#ffd27a');
  });
  piece(scene, 'c-stake', 6, 14, (c) => {
    ell(c, 3.5, 12.5, 3, 1.2, 'rgba(30,20,12,0.4)');
    c.fillStyle = '#7a5a38'; c.fillRect(2, 2, 2.4, 11); c.fillStyle = '#e8e0cc'; c.fillRect(2, 3, 2.4, 2);
  });
  piece(scene, 'c-palisade', 14, 16, (c) => {
    for (let k = 0; k < 4; k++) { c.fillStyle = k % 2 ? '#6e5032' : '#7f5e3b'; c.fillRect(1 + k * 3.3, 3 + (k % 2), 3, 12); poly(c, [1 + k * 3.3, 3 + (k % 2), 2.5 + k * 3.3, 0.5 + (k % 2), 4 + k * 3.3, 3 + (k % 2)], '#9b7a52'); }
  });
  for (const [key, cloth] of [['c-flag-mine', '#e0662f'], ['c-flag', '#d8d0bc'], ['c-flag-dorm', '#8f8c84']] as const) {
    piece(scene, key, 18, 30, (c) => {
      ell(c, 3, 28.5, 3, 1.2, 'rgba(30,20,12,0.4)');
      c.fillStyle = '#4a3420'; c.fillRect(2, 2, 1.8, 27);
      poly(c, [3.8, 3, 17, 5.5, 13, 8.5, 17, 11.5, 3.8, 13], cloth);
      c.fillStyle = 'rgba(255,255,255,0.25)'; c.fillRect(3.8, 3, 13, 1.2);
    });
  }

  // vetas y restos
  for (const [key, glint] of [['n-cobre', '#e07b39'], ['n-piedra', '#d9d2c4']] as const) {
    piece(scene, key, 26, 20, (c) => {
      ell(c, 13, 16.5, 12, 3, 'rgba(30,22,16,0.45)');
      poly(c, [2, 16, 4, 7, 10, 2, 17, 3, 23, 8, 24, 16], '#5d5148');
      poly(c, [4, 7, 10, 2, 14, 5, 9, 11], '#7f7268'); poly(c, [17, 3, 23, 8, 24, 16, 18, 14], '#463d36');
      ell(c, 9, 9, 2.2, 1.6, glint); ell(c, 15, 11, 1.8, 1.3, glint); ell(c, 19, 7, 1.5, 1.1, glint); ell(c, 12, 14, 1.2, 0.9, glint);
    });
  }
  piece(scene, 'n-restos', 44, 26, (c) => {
    ell(c, 22, 21, 21, 4, 'rgba(30,22,16,0.4)');
    poly(c, [2, 15, 34, 9, 42, 13, 38, 21, 8, 22], '#4a3322');
    poly(c, [2, 15, 34, 9, 36, 12, 6, 18], '#6b4a30');
    c.strokeStyle = '#2e2016'; c.lineWidth = 1.4;
    for (let k = 0; k < 5; k++) { c.beginPath(); c.moveTo(10 + k * 6, 19 - k); c.lineTo(8 + k * 6, 10 - k); c.stroke(); }
    c.fillStyle = '#3b2a1c'; c.save(); c.translate(24, 11); c.rotate(-0.5); c.fillRect(-1, -12, 2.2, 12); c.restore();
    poly(c, [26, 2, 31, 6, 27, 9], '#cdbf9e');
  });
  piece(scene, 'n-spark', 8, 8, (c) => {
    poly(c, [4, 0, 5, 3, 8, 4, 5, 5, 4, 8, 3, 5, 0, 4, 3, 3], '#fff4c8');
  });

  // personajes: poncho naranja (tú) y azul (otros)
  for (const [key, poncho, stripe] of [['p-self', '#d9643a', '#ffd27a'], ['p-peer', '#3d8db3', '#d9eef5']] as const) {
    piece(scene, key, 24, 34, (c) => {
      c.fillStyle = '#3b2a1c'; c.fillRect(8, 24, 3, 8); c.fillRect(13, 24, 3, 8); // piernas
      poly(c, [3, 25, 12, 10, 21, 25], poncho); // poncho
      c.fillStyle = stripe; c.fillRect(6, 20, 12, 1.6);
      c.fillStyle = 'rgba(0,0,0,0.18)'; poly(c, [12, 10, 21, 25, 12, 25], c.fillStyle as string);
      ell(c, 12, 9, 4.2, 4.4, '#c99a72'); // cara
      ell(c, 12, 5.5, 9, 2.2, '#5a3f26'); // sombrero
      ell(c, 12, 3.8, 4.5, 3, '#6d4c2e');
    });
  }
  piece(scene, 'p-shadow', 20, 6, (c) => ell(c, 10, 3, 9, 2.6, 'rgba(0,0,0,0.35)'));
  piece(scene, 'p-ring', 24, 12, (c) => {
    c.strokeStyle = '#ffd27a'; c.lineWidth = 1.6; c.beginPath(); c.ellipse(12, 6, 10, 4.5, 0, 0, Math.PI * 2); c.stroke();
  });

  soft(scene, 'fx-puff', 32, 32, 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
  soft(scene, 'fx-glow', 128, 128, 'rgba(255,190,110,0.85)', 'rgba(255,140,60,0)');
  soft(scene, 'fx-fog', 512, 220, 'rgba(240,244,246,0.75)', 'rgba(240,244,246,0)');
}

/** Guaridas: bandera negra, carpas oscuras y bote pirata. */
export function makeLairPieces(scene: Phaser.Scene) {
  piece(scene, 'l-flag', 22, 36, (c) => {
    ell(c, 3, 34.5, 3, 1.2, 'rgba(20,14,8,0.45)');
    c.fillStyle = '#3a2a1c'; c.fillRect(2, 2, 2, 33);
    poly(c, [4, 3, 21, 4, 18, 9, 21, 14, 4, 15], '#18181c');
    c.fillStyle = '#c0392b'; c.fillRect(4, 8, 15, 2.2);
  });
  piece(scene, 'l-tent', 30, 22, (c) => {
    ell(c, 15, 20, 14, 2.6, 'rgba(20,14,8,0.45)');
    poly(c, [1, 20, 15, 2, 29, 20], '#4a3b30'); poly(c, [15, 2, 29, 20, 15, 20], '#3a2e25');
    poly(c, [12, 20, 15, 12, 18, 20], '#140e0a');
  });
  piece(scene, 'l-boat', 40, 22, (c) => {
    ell(c, 20, 19, 19, 3, 'rgba(20,30,40,0.35)');
    poly(c, [1, 13, 39, 13, 33, 20, 7, 20], '#2a1d14');
    c.fillStyle = '#3b2a1c'; c.fillRect(19, 0, 1.8, 14);
    poly(c, [21, 1, 33, 11, 21, 11], '#15161a'); c.fillStyle = '#c0392b'; c.fillRect(22, 6, 7, 1.4);
  });
}
