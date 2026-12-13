import Phaser from 'phaser';
import {
  COLS, ROWS, TILE, WORLD_W, WORLD_H, NODES, ISLANDS,
  terrainAt, isWalkable, isLowTide, type ResourceNode,
} from '@pleamar/shared/world';
import { store } from '../lib/store';
import { net, type Peer } from '../lib/net';
import { ui } from '../ui/panels';
import { nav } from '../lib/nav';

const SPEED = 220; // px/s, igual que el límite del servidor Colyseus
const NEAR = 48;   // distancia para recoger en una veta

// Índices del tileset generado
const T = { LAND: 0, LAND2: 1, HILL: 2, CLIFF: 3, SEA: 4, SEA2: 5, SHALLOW: 6, SAND: 7, SAND2: 8 };

export class WorldScene extends Phaser.Scene {
  private player!: Phaser.GameObjects.Container;
  private body!: Phaser.GameObjects.Image;
  private sandLayer!: Phaser.Tilemaps.TilemapLayer;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private target: Phaser.Math.Vector2 | null = null;
  private low = isLowTide();
  private nodeSprites = new Map<number, Phaser.GameObjects.Container>();
  private coveLayer!: Phaser.GameObjects.Container;
  private peers = new Map<string, { c: Phaser.GameObjects.Container; tx: number; ty: number }>();
  private nearNode: ResourceNode | null = null;
  private clickedObject = false;
  private walkPhase = 0;

  constructor() { super('world'); }

  create() {
    this.makeTextures();
    this.buildTerrain();

    this.coveLayer = this.add.container(0, 0).setDepth(5);
    this.drawCoves();
    this.drawNodes();

    const home = store.state!.cove;
    this.player = this.makeCharacter(home.x, home.y + 40, store.state!.player!.name, 0xd9643a, true);
    this.player.setDepth(20);
    this.body = this.player.getAt(0) as Phaser.GameObjects.Image;

    const cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.startFollow(this.player, true, 0.12, 0.12);
    cam.setZoom(nav.dpr * (this.scale.width / nav.dpr < 700 ? 0.8 : 1));
    cam.setBackgroundColor('#123448');

    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,E') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on('keydown-E', () => this.tryCollect());

    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.clickedObject) { this.clickedObject = false; return; }
      if (p.upElement !== this.game.canvas || p.downElement !== this.game.canvas) return;
      if (p.getDistance() > 10) return;
      this.target = new Phaser.Math.Vector2(p.worldX, p.worldY);
    });

    this.applyTide(true);
    this.time.addEvent({ delay: 5000, loop: true, callback: () => this.applyTide(false) });
    store.on(() => this.drawCoves());

    net.connect(this.player.x, this.player.y, {
      onAdd: (p) => this.addPeer(p),
      onChange: (p) => { const e = this.peers.get(p.id); if (e) { e.tx = p.x; e.ty = p.y; } },
      onRemove: (id) => { this.peers.get(id)?.c.destroy(); this.peers.delete(id); },
      onCorrect: (x, y) => { this.player.setPosition(x, y); this.target = null; },
    });

    ui.onCollect = () => this.tryCollect();
    ui.onGoHome = () => this.goHome();
  }

  // ---------- Texturas generadas (sin assets externos) ----------
  private makeTextures() {
    if (this.textures.exists('tiles')) return;
    const colors = ['#6f6a4e', '#726d50', '#65604a', '#8a7b5d', '#1d4f6b', '#1b4a65', '#3d7ea6', '#d8c38f', '#cfb983'];
    const tex = this.textures.createCanvas('tiles', TILE * colors.length, TILE)!;
    const ctx = tex.getContext();
    const rnd = new Phaser.Math.RandomDataGenerator(['pleamar']);
    colors.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(i * TILE, 0, TILE, TILE);
      for (let k = 0; k < 14; k++) {
        ctx.fillStyle = rnd.pick(['rgba(255,255,255,0.06)', 'rgba(0,0,0,0.08)']);
        const s = rnd.between(2, 5);
        ctx.fillRect(i * TILE + rnd.between(0, TILE - s), rnd.between(0, TILE - s), s, s);
      }
    });
    tex.refresh();

    const g = this.add.graphics();
    // personaje: cuerpo + cabeza (se tiñe por jugador)
    g.fillStyle(0xffffff); g.fillRoundedRect(4, 12, 16, 16, 5); g.fillCircle(12, 8, 7);
    g.fillStyle(0x000000, 0.25); g.fillEllipse(12, 30, 18, 5);
    g.generateTexture('hero', 24, 32); g.clear();
    // choza
    g.fillStyle(0x4a3828); g.fillRect(2, 12, 24, 14);
    g.fillStyle(0x9c7a4a); g.fillTriangle(0, 14, 14, 0, 28, 14);
    g.fillStyle(0x1e140c); g.fillRect(11, 18, 6, 8);
    g.generateTexture('hut', 28, 26); g.clear();
    // veta
    g.fillStyle(0x5d5148); g.fillCircle(10, 12, 9); g.fillStyle(0xc87533); g.fillCircle(7, 10, 3); g.fillCircle(13, 14, 2);
    g.generateTexture('veta', 20, 22); g.clear();
    // restos de barco
    g.fillStyle(0x3b2a1c); g.fillTriangle(0, 10, 30, 6, 26, 18); g.fillStyle(0x6b5135); g.fillRect(12, 0, 3, 12);
    g.generateTexture('restos', 30, 20); g.clear();
    g.destroy();
  }

  private buildTerrain() {
    const base: number[][] = [];
    const sand: number[][] = [];
    const hash = (c: number, r: number) => ((c * 73856093) ^ (r * 19349663)) >>> 0;
    for (let r = 0; r < ROWS; r++) {
      const rowB: number[] = [];
      const rowS: number[] = [];
      for (let c = 0; c < COLS; c++) {
        const x = c * TILE + TILE / 2;
        const y = r * TILE + TILE / 2;
        const t = terrainAt(x, y);
        const v = hash(c, r) % 3 === 0;
        if (t === 'land') {
          const edge = terrainAt(x, y + TILE) !== 'land' || terrainAt(x + TILE, y) !== 'land' || terrainAt(x - TILE, y) !== 'land';
          rowB.push(edge ? T.CLIFF : y < 420 ? T.HILL : v ? T.LAND2 : T.LAND);
          rowS.push(-1);
        } else if (t === 'tidal') {
          rowB.push(T.SHALLOW);
          rowS.push(v ? T.SAND2 : T.SAND);
        } else {
          rowB.push(v ? T.SEA2 : T.SEA);
          rowS.push(-1);
        }
      }
      base.push(rowB);
      sand.push(rowS);
    }
    const mapB = this.make.tilemap({ data: base, tileWidth: TILE, tileHeight: TILE });
    mapB.createLayer(0, mapB.addTilesetImage('tiles')!, 0, 0)!.setDepth(0);
    const mapS = this.make.tilemap({ data: sand, tileWidth: TILE, tileHeight: TILE });
    this.sandLayer = mapS.createLayer(0, mapS.addTilesetImage('tiles')!, 0, 0)!.setDepth(1);

    for (const isl of ISLANDS) {
      this.add.text(isl.x, isl.y - isl.r - 18, isl.name, labelStyle('#d8e6ee', 13)).setOrigin(0.5).setDepth(4).setAlpha(0.8);
    }
  }

  // ---------- Caletas ----------
  private drawCoves() {
    if (!this.coveLayer) return;
    this.coveLayer.removeAll(true);
    for (const c of store.world) {
      const g = this.add.container(c.x, c.y);
      const huts = c.owner ? 3 : 1;
      for (let i = 0; i < huts; i++) g.add(this.add.image((i - (huts - 1) / 2) * 26, i % 2 ? -8 : 0, 'hut').setAlpha(c.owner ? 1 : 0.5));
      if (c.owner) g.add(this.add.circle(0, 18, 4, 0xffb347).setAlpha(0.9));
      const color = c.mine ? '#ffd27a' : c.owner ? '#f1e6c8' : '#9fb3bf';
      const sub = c.owner ? `${c.owner}${c.protected ? ' · protegido' : ''}${c.dormant ? ' · dormido' : ''}` : 'libre';
      g.add(this.add.text(0, -32, c.name, labelStyle(color, 14)).setOrigin(0.5));
      g.add(this.add.text(0, -16, sub, labelStyle('#c9d6de', 11)).setOrigin(0.5));
      const hit = this.add.zone(0, 0, 110, 80).setInteractive({ useHandCursor: true });
      hit.on('pointerdown', (ptr: Phaser.Input.Pointer) => {
        if (ptr.downElement !== this.game.canvas) return; // clic sobre la interfaz HTML
        this.clickedObject = true;
        ui.openCove(c.id);
      });
      g.add(hit);
      this.coveLayer.add(g);
    }
  }

  private drawNodes() {
    for (const n of NODES) {
      const c = this.add.container(n.x, n.y).setDepth(3);
      c.add(this.add.image(0, 0, n.kind === 'veta' ? 'veta' : 'restos'));
      this.nodeSprites.set(n.id, c);
    }
  }

  // ---------- Marea ----------
  private applyTide(first: boolean) {
    const low = isLowTide(store.serverNow());
    if (!first && low === this.low) return;
    this.low = low;
    this.sandLayer.setVisible(low);
    for (const n of NODES) this.nodeSprites.get(n.id)!.setVisible(!n.tidal || low);
    if (!first) {
      ui.toast(low ? 'Bajamar: el mar se retiró y destapó los bancos de arena.' : 'Pleamar: el mar vuelve a cubrir la arena.');
      store.emit();
    }
    if (!low && !isWalkable(this.player.x, this.player.y, false)) {
      ui.toast('La marea te alcanzó. Tu gente te rescató y te llevó de vuelta a la caleta.');
      this.goHome();
    }
  }

  private goHome() {
    const home = store.state!.cove;
    this.player.setPosition(home.x, home.y + 40);
    this.target = null;
    net.teleport(home.x, home.y + 40);
  }

  // ---------- Recolección ----------
  private tryCollect() {
    if (this.nearNode) ui.collect(this.nearNode);
  }

  // ---------- Otros jugadores ----------
  private addPeer(p: Peer) {
    const c = this.makeCharacter(p.x, p.y, p.name, 0x5aa9c9, false).setDepth(15);
    this.peers.set(p.id, { c, tx: p.x, ty: p.y });
  }

  private makeCharacter(x: number, y: number, name: string, tint: number, self: boolean) {
    const c = this.add.container(x, y);
    c.add(this.add.image(0, -10, 'hero').setTint(tint));
    c.add(this.add.text(0, -40, name, labelStyle(self ? '#ffd27a' : '#e8f1f5', 12)).setOrigin(0.5));
    return c;
  }

  update(_t: number, dtMs: number) {
    const dt = Math.min(dtMs, 50) / 1000;
    const k = this.keys;
    let vx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    let vy = (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0);
    if (vx || vy) this.target = null;
    else if (this.target) {
      const dx = this.target.x - this.player.x;
      const dy = this.target.y - this.player.y;
      if (Math.hypot(dx, dy) < 6) this.target = null;
      else { vx = dx; vy = dy; }
    }
    const len = Math.hypot(vx, vy);
    if (len > 0) {
      const step = SPEED * dt;
      const nx = this.player.x + (vx / len) * step;
      const ny = this.player.y + (vy / len) * step;
      let moved = false;
      if (isWalkable(nx, this.player.y, this.low)) { this.player.x = nx; moved = true; }
      if (isWalkable(this.player.x, ny, this.low)) { this.player.y = ny; moved = true; }
      if (!moved) this.target = null;
      this.walkPhase += dt * 14;
      this.body.y = -10 - Math.abs(Math.sin(this.walkPhase)) * 3;
      if (vx) this.body.setFlipX(vx < 0);
      net.move(this.player.x, this.player.y);
    } else {
      this.body.y = -10;
    }

    for (const e of this.peers.values()) {
      e.c.x += (e.tx - e.c.x) * Math.min(1, dt * 10);
      e.c.y += (e.ty - e.c.y) * Math.min(1, dt * 10);
    }

    // ¿hay una veta o restos cerca?
    let near: ResourceNode | null = null;
    for (const n of NODES) {
      if (n.tidal && !this.low) continue;
      if (Math.hypot(n.x - this.player.x, n.y - this.player.y) < NEAR) { near = n; break; }
    }
    if (near !== this.nearNode) { this.nearNode = near; ui.setNearNode(near); }
  }
}

function labelStyle(color: string, size: number): Phaser.Types.GameObjects.Text.TextStyle {
  return { fontFamily: 'Georgia, serif', fontSize: `${size}px`, color, stroke: '#0b141a', strokeThickness: 3 };
}
