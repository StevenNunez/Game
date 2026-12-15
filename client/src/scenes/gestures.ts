import Phaser from 'phaser';

// Gestos de cámara para el puerto y el mapa: pellizcar para acercar o alejar,
// arrastrar con un dedo (o el mouse) para recorrer, y la rueda del mouse.

export interface GestureOpts {
  minZoom: () => number;
  maxZoom: () => number;
  /** se llama después de mover o hacer zoom, para mantener la cámara dentro del mapa */
  clamp: () => void;
  /** el jugador empezó a arrastrar (en el mapa: la cámara deja de seguir al personaje) */
  onPanStart?: () => void;
  onZoom?: () => void;
}

export interface Gestures {
  /** acercar (f > 1) o alejar (f < 1) desde el centro de la pantalla */
  zoomBy(f: number): void;
  /** true si el último toque fue un arrastre o un pellizco (no un toque para elegir algo) */
  wasGesture(): boolean;
}

export function attachGestures(scene: Phaser.Scene, o: GestureOpts): Gestures {
  const input = scene.input;
  input.addPointer(1); // dos dedos
  const cam = scene.cameras.main;
  const canvas = scene.game.canvas;
  let pinch: { d: number; z: number } | null = null;
  let last: { x: number; y: number } | null = null;
  let panning = false;
  let gestureAt = 0;

  const down = () => [input.pointer1, input.pointer2].filter((p) => p && p.isDown);

  const zoomAt = (z: number, sx: number, sy: number) => {
    const nz = Phaser.Math.Clamp(z, o.minZoom(), o.maxZoom());
    if (Math.abs(nz - cam.zoom) < 1e-4) return;
    const before = cam.getWorldPoint(sx, sy);
    cam.setZoom(nz);
    cam.preRender(); // recalcula la vista con el zoom nuevo
    const after = cam.getWorldPoint(sx, sy);
    cam.scrollX += before.x - after.x;
    cam.scrollY += before.y - after.y;
    o.clamp();
    o.onZoom?.();
  };

  input.on('pointerdown', (p: Phaser.Input.Pointer) => {
    if (p.downElement !== canvas) return;
    const ps = down();
    if (ps.length >= 2) {
      pinch = { d: Phaser.Math.Distance.Between(ps[0].x, ps[0].y, ps[1].x, ps[1].y) || 1, z: cam.zoom };
      gestureAt = Date.now();
    } else {
      last = { x: p.x, y: p.y };
      panning = false;
    }
  });

  input.on('pointermove', (p: Phaser.Input.Pointer) => {
    const ps = down();
    if (ps.length >= 2 && pinch) {
      const d = Phaser.Math.Distance.Between(ps[0].x, ps[0].y, ps[1].x, ps[1].y);
      zoomAt(pinch.z * (d / pinch.d), (ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2);
      gestureAt = Date.now();
      return;
    }
    if (!p.isDown || !last || pinch) return;
    if (!panning) {
      if (Math.hypot(p.x - p.downX, p.y - p.downY) < 10 * (canvas.width / window.innerWidth || 1)) return;
      panning = true;
      o.onPanStart?.();
    }
    cam.scrollX -= (p.x - last.x) / cam.zoom;
    cam.scrollY -= (p.y - last.y) / cam.zoom;
    last = { x: p.x, y: p.y };
    gestureAt = Date.now();
    o.clamp();
  });

  input.on('pointerup', () => {
    const ps = down();
    if (ps.length === 0) { pinch = null; last = null; panning = false; }
    else if (ps.length === 1) { pinch = null; last = { x: ps[0].x, y: ps[0].y }; }
  });

  input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
    zoomAt(cam.zoom * (dy > 0 ? 0.9 : 1.1), p.x, p.y);
  });

  return {
    zoomBy: (f) => zoomAt(cam.zoom * f, scene.scale.width / 2, scene.scale.height / 2),
    wasGesture: () => panning || pinch !== null || Date.now() - gestureAt < 250,
  };
}
