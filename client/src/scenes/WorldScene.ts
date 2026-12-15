import Phaser from 'phaser';
import { attachGestures, type Gestures } from './gestures';
import {
  WORLD_W, WORLD_H, NODES, ISLANDS, INLETS, LAIRS, SITES,
  coastY, terrainAt, isWalkable, isLowTide, type ResourceNode,
} from '@pleamar/shared/world';
import type { CoveInfo } from '../lib/api';
import { store } from '../lib/store';
import { net, type Peer } from '../lib/net';
import { ui } from '../ui/panels';
import { nav } from '../lib/nav';
import { makePieces, makeLairPieces } from './worldArt';
import { R, vnoise } from './terrainGen';
import { terrainTextures } from './terrainJob';

// Mapa de exploración: la costa con sus caletas, los bancos que destapa la
// bajamar y las islas. Cada caleta crece a la vista según su puerto.

const SPEED = 220; // px/s, igual que el límite del servidor Colyseus
const NEAR = 48;   // distancia para recoger en una veta

// Capas (profundidad)
const D = { TERRAIN: 0, LOW: 1, DECOR: 2, CRESTS: 3, NODES: 4, COVES: 5, SMOKE: 7, PEERS: 15, PLAYER: 20, BIRDS: 25, FOG: 30, NIGHT: 40, GLOW: 41, LABELS: 50 };

interface Crest { img: Phaser.GameObjects.Image; phase: number; x: number; low: boolean }

export class WorldScene extends Phaser.Scene {
  private player!: Phaser.GameObjects.Container;
  private body!: Phaser.GameObjects.Image;
  private lowLayer!: Phaser.GameObjects.Image;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private target: Phaser.Math.Vector2 | null = null;
  private gestures!: Gestures;
  private following = true;
  private targetRing!: Phaser.GameObjects.Image;
  private low = isLowTide();
  private nodeSprites = new Map<number, Phaser.GameObjects.Container>();
  private coveLayer!: Phaser.GameObjects.Container;
  private labelLayer!: Phaser.GameObjects.Container;
  private coveExtras: Phaser.GameObjects.GameObject[] = [];
  private glows: { img: Phaser.GameObjects.Image; phase: number }[] = [];
  private coveSig = '';
  private peers = new Map<string, { c: Phaser.GameObjects.Container; tx: number; ty: number }>();
  private nearNode: ResourceNode | null = null;
  private clickedObject = false;
  private walkPhase = 0;
  private crests: Crest[] = [];
  private fogs: Phaser.GameObjects.Image[] = [];
  private birds: { img: Phaser.GameObjects.Image; cx: number; cy: number; r: number; speed: number; phase: number }[] = [];
  private night!: Phaser.GameObjects.Rectangle;
  private darkness = 0;
  private baseZoom = 1;

  constructor() { super('world'); }

  create() {
    makePieces(this);
    makeLairPieces(this);
    this.lowLayer = this.add.image(0, 0, '__WHITE').setVisible(false);
    void terrainTextures(this).then(() => {
      if (!this.sys.isActive() && !this.sys.isSleeping()) return;
      this.add.image(0, 0, 'wl-base').setOrigin(0).setScale(R).setDepth(D.TERRAIN);
      const a = this.lowLayer.alpha;
      this.lowLayer.destroy();
      this.lowLayer = this.add.image(0, 0, 'wl-low').setOrigin(0).setScale(R).setDepth(D.LOW).setAlpha(a);
    });
    this.coveLayer = this.add.container(0, 0).setDepth(D.COVES);
    this.labelLayer = this.add.container(0, 0).setDepth(D.LABELS);

    this.scatterDecor();
    this.makeSea();
    this.makeIslands();
    this.drawCoves();
    this.drawNodes();
    this.drawLairs();
    this.drawSites();
    this.makeSky();

    const home = store.state!.cove;
    this.player = this.makeCharacter(home.x, home.y + 40, store.state!.player!.name, true);
    this.player.setDepth(D.PLAYER);
    this.body = this.player.getAt(1) as Phaser.GameObjects.Image;
    this.targetRing = this.add.image(0, 0, 'p-ring').setScale(0.5).setDepth(D.NODES).setVisible(false);

    const cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.startFollow(this.player, true, 0.12, 0.12);
    cam.setBackgroundColor('#10324f');
    this.fitZoom();
    this.scale.on('resize', () => this.fitZoom());

    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,E') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on('keydown-E', () => this.tryCollect());

    // pellizcar, arrastrar y rueda: recorrer el mapa sin mover al personaje
    this.gestures = attachGestures(this, {
      minZoom: () => this.baseZoom * 0.35,
      maxZoom: () => this.baseZoom * 2,
      clamp: () => {},
      onPanStart: () => { cam.stopFollow(); this.following = false; },
      onZoom: () => this.scaleLabels(),
    });
    nav.camera.world = {
      zoom: (f) => this.gestures.zoomBy(f),
      center: () => { cam.setZoom(this.baseZoom); cam.centerOn(this.player.x, this.player.y); cam.startFollow(this.player, true, 0.12, 0.12); this.following = true; this.scaleLabels(); },
    };

    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.clickedObject) { this.clickedObject = false; return; }
      if (p.upElement !== this.game.canvas || p.downElement !== this.game.canvas) return;
      if (p.getDistance() > 10 * nav.dpr || this.gestures.wasGesture()) return;
      // tocar para caminar: la cámara vuelve a seguir al personaje
      if (!this.following) { cam.startFollow(this.player, true, 0.12, 0.12); this.following = true; }
      this.target = new Phaser.Math.Vector2(p.worldX, p.worldY);
      this.targetRing.setPosition(p.worldX, p.worldY).setVisible(true).setAlpha(1).setScale(0.5);
      this.tweens.add({ targets: this.targetRing, scale: 0.8, alpha: 0.4, duration: 500, ease: 'Sine.out' });
    });

    this.applyTide(true);
    this.time.addEvent({ delay: 5000, loop: true, callback: () => this.applyTide(false) });
    this.time.addEvent({ delay: 30000, loop: true, callback: () => this.applyHour() });
    store.on(() => { this.drawCoves(); this.updateLairs(); this.updateSites(); });

    net.connect(this.player.x, this.player.y, {
      onAdd: (p) => this.addPeer(p),
      onChange: (p) => { const e = this.peers.get(p.id); if (e) { e.tx = p.x; e.ty = p.y; } },
      onRemove: (id) => { this.peers.get(id)?.c.destroy(); this.peers.delete(id); },
      onCorrect: (x, y) => { this.player.setPosition(x, y); this.target = null; },
    });

    ui.onCollect = () => this.tryCollect();
    ui.onGoHome = () => this.goHome();
  }

  /** Un toque de verdad sobre el mapa (no un arrastre, un pellizco ni un clic en la interfaz). */
  private isTap(ptr: Phaser.Input.Pointer) {
    return ptr.downElement === this.game.canvas && ptr.upElement === this.game.canvas
      && ptr.getDistance() <= 10 * nav.dpr && !this.gestures.wasGesture();
  }

  private fitZoom() {
    const cssW = this.scale.width / nav.dpr;
    this.baseZoom = nav.dpr * (cssW < 700 ? 0.8 : 1);
    this.cameras.main.setZoom(this.baseZoom);
    this.scaleLabels();
  }

  /** Al alejar la cámara los carteles conservan un tamaño legible. */
  private scaleLabels() {
    const k = Math.max(1, Math.pow(this.baseZoom / this.cameras.main.zoom, 0.75));
    for (const o of this.labelLayer.list) (o as Phaser.GameObjects.Container).setScale(k);
  }

  // ---------- Decoración fija ----------
  private scatterDecor() {
    const rnd = new Phaser.Math.RandomDataGenerator(['the-live-mapa']);
    const nearCove = (x: number, y: number) => store.world.some((c) => Math.abs(c.x - x) < 75 && Math.abs(c.y - y) < 60);
    const place = (key: string, x: number, y: number, s = 1) => this.add.image(x, y, key).setOrigin(0.5, 0.85).setScale(0.5 * s).setDepth(D.DECOR + y / 10000);
    const onPath = (x: number, y: number) => Math.abs(y - (coastY(x) - 70)) < 16;

    // matorrales, rocas y cactus en tierra firme
    for (let k = 0; k < 1400; k++) {
      const x = rnd.between(10, WORLD_W - 10);
      const y = rnd.between(10, WORLD_H - 10);
      if (terrainAt(x, y) !== 'land' || terrainAt(x, y + 30) !== 'land') continue;
      if (nearCove(x, y) || onPath(x, y)) continue;
      const island = ISLANDS.some((i) => Math.hypot(x - i.x, y - i.y) < i.r + 5);
      const patch = vnoise(x / 70 + 50, y / 70);
      const r = rnd.frac();
      if (island) { if (r < 0.35) place(r < 0.15 ? 'd-rock' : 'd-bush2', x, y, rnd.realInRange(0.8, 1.1)); continue; }
      const up = coastY(x) - y;
      if (patch > 0.55 && r < 0.75) place(r < 0.4 ? 'd-bush' : 'd-bush2', x, y, rnd.realInRange(0.8, 1.25));
      else if (r < 0.12) place('d-rock', x, y, rnd.realInRange(0.7, 1.4));
      else if (r < 0.2 && up > 300) place('d-cactus', x, y, rnd.realInRange(0.8, 1.2));
      else if (r < 0.26) place('d-bush2', x, y, rnd.realInRange(0.7, 1));
    }
    // bosques de algas y roqueríos en el mar
    for (let k = 0; k < 220; k++) {
      const x = rnd.between(30, WORLD_W - 30);
      const y = rnd.between(900, WORLD_H - 20);
      if (terrainAt(x, y) !== 'sea') continue;
      if (y - coastY(x) - 260 < 200 && rnd.frac() < 0.5) this.add.image(x, y, 'd-kelp').setScale(0.5 * rnd.realInRange(0.8, 1.4)).setDepth(D.DECOR).setAlpha(0.8);
    }
    const stacks = [[260, 1330], [1110, 1390], [1560, 1470], [2450, 1390], [2900, 1450], [3720, 1360], [860, 1830], [2300, 1950], [3020, 1800], [3800, 1700]];
    for (const [x, y] of stacks) if (terrainAt(x, y) === 'sea') this.add.image(x, y, 'd-stack').setOrigin(0.5, 0.85).setScale(0.5 * rnd.realInRange(0.8, 1.2)).setDepth(D.DECOR + 0.5);
  }

  // ---------- Mar vivo: crestas y velas a lo lejos ----------
  private makeSea() {
    const rnd = new Phaser.Math.RandomDataGenerator(['olas']);
    for (let k = 0; k < 260; k++) {
      const x = rnd.between(20, WORLD_W - 20);
      const y = rnd.between(850, WORLD_H - 10);
      const t = terrainAt(x, y);
      if (t === 'land') continue;
      const img = this.add.image(x, y, 'd-crest').setScale(0.5 * rnd.realInRange(0.7, 1.3)).setDepth(D.CRESTS).setAlpha(0);
      // sobre los bancos solo hay olas cuando están cubiertos (pleamar)
      this.crests.push({ img, phase: rnd.frac() * Math.PI * 2, x, low: t === 'sea' });
    }
    const sails: [number, number, number][] = [[400, 2150, 1], [2100, 2280, -1], [3500, 2050, 1]];
    for (const [x, y, dir] of sails) {
      const s = this.add.image(x, y, 'd-sail').setScale(0.5).setDepth(D.CRESTS + 0.5).setFlipX(dir < 0);
      this.tweens.add({ targets: s, x: x + dir * 500, duration: 90000, yoyo: true, repeat: -1, ease: 'Sine.inOut', onYoyo: () => s.toggleFlipX(), onRepeat: () => s.toggleFlipX() });
      this.tweens.add({ targets: s, y: y + 3, angle: 2, duration: 1800, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    }
  }

  // ---------- Islas con identidad ----------
  private makeIslands() {
    const rnd = new Phaser.Math.RandomDataGenerator(['islas']);
    for (const isl of ISLANDS) {
      if (isl.name.includes('Guanera')) {
        for (let k = 0; k < 16; k++) {
          const a = rnd.frac() * Math.PI * 2, d = rnd.frac() * isl.r * 0.8;
          this.add.image(isl.x + Math.cos(a) * d, isl.y + Math.sin(a) * d * 0.8, 'd-guano').setScale(0.5 * rnd.realInRange(0.7, 1.4)).setDepth(D.DECOR);
        }
        for (let k = 0; k < 9; k++) {
          this.birds.push({
            img: this.add.image(isl.x, isl.y, 'd-bird').setScale(0.5).setDepth(D.BIRDS),
            cx: isl.x + rnd.between(-30, 30), cy: isl.y - 40 + rnd.between(-20, 20), r: rnd.between(40, 110),
            speed: rnd.realInRange(0.25, 0.5) * (k % 2 ? 1 : -1), phase: rnd.frac() * 6.3,
          });
        }
      } else if (isl.name.includes('Huesos')) {
        for (const [dx, dy, s] of [[-60, -40, 1.2], [50, -60, 0.9], [-20, 60, 1], [70, 20, 0.8]]) {
          this.add.image(isl.x + dx, isl.y + dy, 'd-ribs').setScale(0.5 * s).setDepth(D.DECOR).setAngle(dx / 4);
        }
      } else {
        for (let k = 0; k < 6; k++) this.add.image(isl.x + rnd.between(-80, 80), isl.y + rnd.between(-60, 60), 'd-rock').setScale(0.5 * rnd.realInRange(0.9, 1.5)).setDepth(D.DECOR);
      }
      const lair = LAIRS.find((l) => Math.hypot(l.x - isl.x, l.y - isl.y) < isl.r);
      this.plate(isl.x, isl.y - isl.r - (lair ? 52 : 24), isl.name, lair ? 'isla tomada por piratas' : 'isla abandonada', '#d8e6ee', true);
    }
    for (const ix of INLETS) this.plate(ix, coastY(ix) - 330, 'Quebrada', 'se cruza en bajamar', '#d8e6ee', true);
  }

  // ---------- Cielo: niebla y noche ----------
  private makeSky() {
    const rnd = new Phaser.Math.RandomDataGenerator(['niebla']);
    for (let k = 0; k < 9; k++) {
      this.fogs.push(this.add.image(rnd.between(0, WORLD_W), rnd.between(500, 1500), 'fx-fog').setScale(rnd.realInRange(1.2, 2.2)).setDepth(D.FOG).setAlpha(0.18));
    }
    this.night = this.add.rectangle(0, 0, WORLD_W, WORLD_H, 0x0a1530, 0).setOrigin(0).setDepth(D.NIGHT);
    this.applyHour();
  }

  private hour() {
    const forced = new URLSearchParams(location.search).get('hora'); // ?hora=22 para revisar de noche
    if (forced !== null && !Number.isNaN(Number(forced))) return Number(forced);
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  private applyHour() {
    const h = this.hour();
    const night = h < 5 || h >= 21;
    const dusk = !night && (h < 7 || h >= 19);
    this.darkness = night ? 0.5 : dusk ? 0.22 : 0;
    this.night.setFillStyle(dusk ? 0x4a2c40 : 0x0a1530, this.darkness);
    const morning = h >= 5 && h < 11; // la camanchaca de la mañana
    for (const f of this.fogs) f.setAlpha(morning ? 0.32 : night ? 0.12 : 0.16);
  }

  // ---------- Caletas ----------
  private drawCoves() {
    if (!this.coveLayer) return;
    const sig = JSON.stringify(store.world.map((c) => [c.id, c.owner, c.mine, c.protected, c.dormant, c.score, c.tag, c.ally]));
    if (sig === this.coveSig) return;
    this.coveSig = sig;
    this.coveLayer.removeAll(true);
    for (const o of this.coveExtras) o.destroy();
    this.coveExtras = [];
    this.glows = [];
    for (const o of [...this.labelLayer.list]) if (o.getData('cove')) o.destroy();
    for (const c of store.world) this.drawCove(c);
    this.scaleLabels();
  }

  private drawCove(c: CoveInfo) {
    const g = this.add.container(c.x, c.y);
    const img = (key: string, x: number, y: number, s = 1) => {
      const i = this.add.image(x, y, key).setOrigin(0.5, 0.9).setScale(0.5 * s);
      if (c.dormant) i.setTint(0x9d9a92);
      g.add(i);
      return i;
    };
    g.add(this.add.image(0, 4, 'c-clear').setScale(0.5).setAlpha(c.owner ? 1 : 0.55));

    if (!c.owner) {
      for (const [x, y] of [[-34, -10], [34, -10], [-34, 18], [34, 18]]) img('c-stake', x, y);
      img('c-flag', 0, 6, 0.8).setAlpha(0.8);
    } else {
      const tier = Phaser.Math.Clamp(1 + Math.floor((c.score ?? 0) / 5), 1, 5);
      if (c.mine) {
        const ring = this.add.ellipse(0, 6, 128, 64).setStrokeStyle(2, 0xffd27a, 0.9);
        g.addAt(ring, 1);
        this.tweens.add({ targets: ring, alpha: 0.35, duration: 1200, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
      }
      if (tier >= 4) for (let k = -3; k <= 3; k++) img('c-palisade', k * 13, -24 + Math.abs(k) * 3);
      const spots: [string, number, number][] = [['c-hut', -24, -4], ['c-hut', 20, -8]];
      if (tier >= 2) spots.push(['c-house', -2, -16]);
      if (tier >= 3) spots.push(['c-tower', 44, 4], ['c-hut', -44, 10]);
      if (tier >= 5) spots.push(['c-house', 28, 16], ['c-hut', -16, 20]);
      spots.sort((a, b) => a[2] - b[2]);
      for (const [k, x, y] of spots) img(k, x, y);
      img('c-fire', 2, 12);
      img(c.mine ? 'c-flag-mine' : c.dormant ? 'c-flag-dorm' : 'c-flag', -48, -10);
      // botes en la orilla: más puerto, más botes
      const shore = coastY(c.x) - c.y + 14;
      for (let k = 0; k < Math.min(3, tier); k++) img('c-boat', -26 + k * 30, shore + (k % 2) * 8);

      if (!c.dormant) {
        const smoke = this.add.particles(c.x + 2, c.y + 4, 'fx-puff', {
          speedY: { min: -26, max: -14 }, speedX: { min: -3, max: 8 },
          scale: { start: 0.18, end: 0.75 }, alpha: { start: 0.4, end: 0 },
          lifespan: 3200, frequency: 420, tint: 0xd9d3c8,
        }).setDepth(D.SMOKE);
        this.coveExtras.push(smoke);
        const glow = this.add.image(c.x + 2, c.y + 6, 'fx-glow').setDepth(D.GLOW).setBlendMode(Phaser.BlendModes.ADD).setScale(0.9).setAlpha(0);
        this.coveExtras.push(glow);
        this.glows.push({ img: glow, phase: Math.random() * 6 });
      }
      if (c.protected) {
        const dome = this.add.ellipse(c.x, c.y + 4, 150, 92, 0x8fd3ff, 0.08).setStrokeStyle(1.5, 0xbfe7ff, 0.7).setDepth(D.COVES + 0.5);
        this.tweens.add({ targets: dome, alpha: 0.5, duration: 1600, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
        this.coveExtras.push(dome);
      }
    }

    const hit = this.add.zone(0, 0, 130, 100).setInteractive({ useHandCursor: true });
    hit.on('pointerup', (ptr: Phaser.Input.Pointer) => {
      if (!this.isTap(ptr)) return; // clic sobre la interfaz HTML, o fue un arrastre
      this.clickedObject = true;
      ui.openCove(c.id);
    });
    g.add(hit);
    this.coveLayer.add(g);

    const sub = c.mine ? 'tu caleta · entrar'
      : c.owner ? `${c.tag ? `[${c.tag}] ` : ''}${c.owner}${c.ally ? ' · cofrade' : ''}${c.protected ? ' · protegida' : ''}${c.dormant ? ' · dormida' : ''}` : 'libre';
    const color = c.mine ? '#ffd27a' : c.ally ? '#9be08a' : c.owner ? '#f4ead2' : '#b9c9d2';
    const tall = c.owner && (c.score ?? 0) >= 5; // con casa o torre el cartel va más arriba
    this.plate(c.x, c.y - (tall ? 62 : 48), c.name, sub, color, false, !!c.mine).setData('cove', true);
  }

  /** Cartel con nombre y subtítulo sobre una placa oscura. */
  private plate(x: number, y: number, name: string, sub: string, color: string, italic: boolean, gold = false) {
    const box = this.add.container(x, y);
    const t1 = this.add.text(0, -7, name, { fontFamily: 'Georgia, serif', fontSize: '14px', fontStyle: italic ? 'italic' : 'bold', color }).setOrigin(0.5).setResolution(2);
    const t2 = this.add.text(0, 9, sub, { fontFamily: 'Georgia, serif', fontSize: '10.5px', color: '#c3d1d9' }).setOrigin(0.5).setResolution(2);
    const w = Math.max(t1.width, t2.width) + 18;
    const bg = this.add.graphics();
    bg.fillStyle(0x0b141a, italic ? 0.4 : 0.62); bg.fillRoundedRect(-w / 2, -17, w, 34, 8);
    if (gold) { bg.lineStyle(1.5, 0xffd27a, 0.9); bg.strokeRoundedRect(-w / 2, -17, w, 34, 8); }
    if (!italic) { bg.fillStyle(0x0b141a, 0.62); bg.fillTriangle(-5, 17, 5, 17, 0, 23); }
    box.add([bg, t1, t2]);
    this.labelLayer.add(box);
    return box;
  }

  // ---------- Guaridas y piratas en camino ----------
  private lairLabels = new Map<number, Phaser.GameObjects.Container>();
  private siteLabels = new Map<number, Phaser.GameObjects.Container>();
  private siteHuts = new Map<number, Phaser.GameObjects.Container>();

  // ---------- Yacimientos para colonias ----------
  private drawSites() {
    for (const site of SITES) {
      const c = this.add.container(site.x, site.y).setDepth(D.NODES);
      const img = (k: string, x: number, y: number, sc = 1) => c.add(this.add.image(x, y, k).setOrigin(0.5, 0.9).setScale(0.5 * sc));
      switch (site.recurso) {
        case 'madera': [[-30, -6], [0, -14], [28, -4], [-12, 10], [16, 12]].forEach(([x, y], i) => img(i % 2 ? 'd-bush2' : 'd-bush', x, y, 1.6)); break;
        case 'piedra': img('n-piedra', -16, 0, 1.3); img('n-piedra', 18, 6, 1); break;
        case 'cobre': img('n-cobre', -14, 0, 1.3); img('n-cobre', 16, 8, 1); break;
        case 'sal': img('d-guano', -16, 0, 1.4); img('d-guano', 16, 6, 1.1); break;
        case 'oro': img('n-cobre', 0, 4, 1.2); break;
      }
      if (site.recurso === 'oro') {
        this.add.particles(site.x, site.y - 6, 'n-spark', {
          speed: { min: 4, max: 14 }, scale: { start: 0.5, end: 0 }, lifespan: 1400, frequency: 380, tint: 0xf2c94c,
        }).setDepth(D.NODES + 1);
      }
      const hit = this.add.zone(0, 0, 110, 80).setInteractive({ useHandCursor: true });
      hit.on('pointerup', (ptr: Phaser.Input.Pointer) => {
        if (!this.isTap(ptr)) return;
        this.clickedObject = true;
        ui.openColonies();
      });
      c.add(hit);
    }
    this.updateSites();
  }

  private updateSites() {
    const s = store.state;
    if (!s || !this.labelLayer) return;
    const nombre = (r: string) => ({ madera: 'bosque', piedra: 'cantera', cobre: 'veta de cobre', sal: 'salar', oro: 'lavadero de oro' } as Record<string, string>)[r];
    for (const site of SITES) {
      const info = s.sites?.find((x) => x.id === site.id);
      const mia = s.colonies?.some((c) => c.site_id === site.id);
      const n = info?.colonos.length ?? 0;
      const sub = `${nombre(site.recurso)} · ${mia ? 'tu colonia' : `${n}/${site.slots} caletas`}`;
      this.siteLabels.get(site.id)?.destroy();
      this.siteLabels.set(site.id, this.plate(site.x, site.y - 50, site.name, sub, mia ? '#ffd27a' : '#cfe8c4', false, !!mia));
      // una ruca por colono, y bandera si una es tuya
      this.siteHuts.get(site.id)?.destroy();
      const huts = this.add.container(site.x, site.y).setDepth(D.NODES + 1);
      for (let i = 0; i < n; i++) huts.add(this.add.image(-36 + i * 24, 26, 'c-hut').setOrigin(0.5, 0.9).setScale(0.4));
      if (mia) huts.add(this.add.image(40, 20, 'c-flag-mine').setOrigin(0.5, 0.9).setScale(0.5));
      this.siteHuts.set(site.id, huts);
    }
    this.scaleLabels();
  }
  private raidShips: Phaser.GameObjects.Image[] = [];

  private drawLairs() {
    for (const l of LAIRS) {
      const c = this.add.container(l.x, l.y).setDepth(D.COVES);
      const img = (k: string, x: number, y: number, s = 1) => c.add(this.add.image(x, y, k).setOrigin(0.5, 0.9).setScale(0.5 * s));
      if (l.kind === 'piratas') {
        img('l-tent', -18, -4); img('l-flag', 14, -6); img('l-boat', 4, 26); img('c-fire', -2, 8);
      } else {
        img('l-tent', -20, -8); img('l-tent', 14, -12, 0.9); img('c-palisade', -26, 14); img('c-palisade', 22, 14); img('l-flag', 2, -16); img('c-fire', 0, 8);
      }
      const hit = this.add.zone(0, 0, 100, 80).setInteractive({ useHandCursor: true });
      hit.on('pointerup', (ptr: Phaser.Input.Pointer) => {
        if (!this.isTap(ptr)) return;
        this.clickedObject = true;
        ui.openLair(l.id);
      });
      c.add(hit);
      const smoke = this.add.particles(l.x, l.y + 4, 'fx-puff', {
        speedY: { min: -24, max: -12 }, speedX: { min: -3, max: 6 }, scale: { start: 0.2, end: 0.8 },
        alpha: { start: 0.45, end: 0 }, lifespan: 3000, frequency: 500, tint: 0x6b6258,
      }).setDepth(D.SMOKE);
      void smoke;
    }
    this.updateLairs();
  }

  private updateLairs() {
    const s = store.state;
    if (!s || !this.labelLayer) return;
    for (const l of LAIRS) {
      const info = s.lairs?.find((x) => x.id === l.id);
      const sub = info ? (info.strength < 10 ? 'desbaratada · se recupera' : `${l.kind} · fuerza ~${info.strength}`) : l.kind;
      this.lairLabels.get(l.id)?.destroy();
      this.lairLabels.set(l.id, this.plate(l.x, l.y - 48, l.name, sub, '#ff9d8a', false));
    }
    this.scaleLabels();
    // botes piratas hacia tu caleta
    for (const sh of this.raidShips) sh.destroy();
    this.raidShips = (s.pirates ?? []).map(() => this.add.image(0, 0, 'l-boat').setScale(0.7).setDepth(D.CRESTS + 1));
  }

  private placeRaids() {
    const s = store.state;
    if (!s?.pirates) return;
    const now = store.serverNow();
    s.pirates.forEach((pr, i) => {
      const l = LAIRS.find((x) => x.id === pr.lair_id);
      const sh = this.raidShips[i];
      if (!l || !sh) return;
      const st = new Date(pr.departs_at).getTime(), fi = new Date(pr.arrives_at).getTime();
      const k = Phaser.Math.Clamp((now - st) / Math.max(1, fi - st), 0, 1);
      const tx = s.cove.x, ty = coastY(s.cove.x) + 30;
      // por el mar: primero bajan de la guarida a la costa y luego van a la caleta
      const sx = l.x, sy = Math.max(l.y + 40, coastY(l.x) + 40);
      sh.setPosition(sx + (tx - sx) * k, sy + (ty - sy) * k + Math.sin(k * Math.PI) * 120).setFlipX(tx < sx);
    });
  }

  private drawNodes() {
    for (const n of NODES) {
      const c = this.add.container(n.x, n.y).setDepth(D.NODES);
      const key = n.kind === 'restos' ? 'n-restos' : n.recurso === 'cobre' ? 'n-cobre' : 'n-piedra';
      c.add(this.add.image(0, 0, key).setOrigin(0.5, 0.8).setScale(0.5));
      const sp = this.add.image(Phaser.Math.Between(-6, 6), -8, 'n-spark').setScale(0.5).setAlpha(0);
      c.add(sp);
      this.tweens.add({ targets: sp, alpha: 1, scale: 0.9, angle: 45, duration: 450, yoyo: true, repeat: -1, repeatDelay: Phaser.Math.Between(1800, 4200), delay: Phaser.Math.Between(0, 3000) });
      this.nodeSprites.set(n.id, c);
    }
  }

  // ---------- Marea ----------
  private applyTide(first: boolean) {
    const low = isLowTide(store.serverNow());
    if (!first && low === this.low) return;
    this.low = low;
    if (first) {
      this.lowLayer.setAlpha(low ? 1 : 0);
      for (const n of NODES) if (n.tidal) this.nodeSprites.get(n.id)!.setAlpha(low ? 1 : 0);
    } else {
      this.tweens.add({ targets: this.lowLayer, alpha: low ? 1 : 0, duration: 3500, ease: 'Sine.inOut' });
      const tidal = NODES.filter((n) => n.tidal).map((n) => this.nodeSprites.get(n.id)!);
      this.tweens.add({ targets: tidal, alpha: low ? 1 : 0, duration: 3500 });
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
    this.targetRing.setVisible(false);
    net.teleport(home.x, home.y + 40);
  }

  // ---------- Recolección ----------
  private tryCollect() {
    if (this.nearNode) ui.collect(this.nearNode);
  }

  // ---------- Otros jugadores ----------
  private addPeer(p: Peer) {
    const c = this.makeCharacter(p.x, p.y, p.name, false).setDepth(D.PEERS);
    this.peers.set(p.id, { c, tx: p.x, ty: p.y });
  }

  private makeCharacter(x: number, y: number, name: string, self: boolean) {
    const c = this.add.container(x, y);
    c.add(this.add.image(0, 0, 'p-shadow').setScale(0.5));
    c.add(this.add.image(0, 0, self ? 'p-self' : 'p-peer').setOrigin(0.5, 0.95).setScale(0.5 * 1.15));
    c.add(this.add.text(0, -46, name, {
      fontFamily: 'Georgia, serif', fontSize: '12px', fontStyle: 'bold', color: self ? '#ffd27a' : '#e8f1f5',
      stroke: '#0b141a', strokeThickness: 3,
    }).setOrigin(0.5).setResolution(2));
    return c;
  }

  update(time: number, dtMs: number) {
    const dt = Math.min(dtMs, 50) / 1000;
    const k = this.keys;
    let vx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    let vy = (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0);
    if (vx || vy) {
      this.target = null; this.targetRing.setVisible(false);
      // con el teclado la cámara vuelve a seguir al personaje
      if (!this.following) { this.cameras.main.startFollow(this.player, true, 0.12, 0.12); this.following = true; }
    }
    else if (this.target) {
      const dx = this.target.x - this.player.x;
      const dy = this.target.y - this.player.y;
      if (Math.hypot(dx, dy) < 6) { this.target = null; this.targetRing.setVisible(false); }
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
      if (!moved) { this.target = null; this.targetRing.setVisible(false); }
      this.walkPhase += dt * 14;
      this.body.y = -Math.abs(Math.sin(this.walkPhase)) * 3;
      this.body.angle = Math.sin(this.walkPhase) * 4;
      if (vx) this.body.setFlipX(vx < 0);
      net.move(this.player.x, this.player.y);
    } else {
      this.body.y = 0;
      this.body.angle = 0;
    }

    for (const e of this.peers.values()) {
      e.c.x += (e.tx - e.c.x) * Math.min(1, dt * 10);
      e.c.y += (e.ty - e.c.y) * Math.min(1, dt * 10);
    }

    // olas que aparecen y se desvanecen; sobre los bancos solo en pleamar
    const s = time / 1000;
    for (const c of this.crests) {
      const on = this.low ? c.low : true;
      c.img.alpha = on ? Math.max(0, Math.sin(s * 0.9 + c.phase)) * 0.55 : 0;
      c.img.x = c.x + Math.sin(s * 0.4 + c.phase) * 6;
    }
    for (const f of this.fogs) {
      f.x += dt * 9;
      if (f.x > WORLD_W + 500) f.x = -500;
    }
    for (const b of this.birds) {
      const a = s * b.speed + b.phase;
      b.img.setPosition(b.cx + Math.cos(a) * b.r, b.cy + Math.sin(a) * b.r * 0.45);
      b.img.scaleY = 0.5 * (0.6 + 0.4 * Math.abs(Math.sin(s * 6 + b.phase)));
    }
    for (const g of this.glows) {
      g.img.alpha = this.darkness * 1.6 * (0.85 + 0.15 * Math.sin(s * 9 + g.phase) * Math.sin(s * 5.3 + g.phase));
    }

    this.placeRaids();

    // ¿hay una veta o restos cerca?
    let near: ResourceNode | null = null;
    for (const n of NODES) {
      if (n.tidal && !this.low) continue;
      if (Math.hypot(n.x - this.player.x, n.y - this.player.y) < NEAR) { near = n; break; }
    }
    if (near !== this.nearNode) { this.nearNode = near; ui.setNearNode(near); }
  }
}
