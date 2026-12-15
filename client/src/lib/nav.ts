import type Phaser from 'phaser';

// Cambia entre la vista del puerto (construir) y la del mundo (caminar).
type View = 'port' | 'world';

class Nav {
  game: Phaser.Game | null = null;
  view: View = 'port';
  dpr = 1;
  private listeners = new Set<() => void>();
  /** cada escena registra cómo acercar/alejar y centrar su cámara (para los botones +, − y centrar) */
  camera: Partial<Record<View, { zoom: (f: number) => void; center: () => void }>> = {};

  zoom(f: number) { this.camera[this.view]?.zoom(f); }
  center() { this.camera[this.view]?.center(); }

  on(fn: () => void) { this.listeners.add(fn); }

  showPort() {
    if (!this.game || this.view === 'port') return;
    this.view = 'port';
    this.game.scene.sleep('world');
    if (this.game.scene.isSleeping('port')) this.game.scene.wake('port');
    else this.game.scene.run('port');
    this.listeners.forEach((f) => f());
  }

  showWorld() {
    if (!this.game || this.view === 'world') return;
    this.view = 'world';
    this.game.scene.sleep('port');
    if (this.game.scene.isSleeping('world')) this.game.scene.wake('world');
    else this.game.scene.run('world');
    this.listeners.forEach((f) => f());
  }
}

export const nav = new Nav();
