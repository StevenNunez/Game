import Phaser from 'phaser';
import { attachGestures, type Gestures } from './gestures';
import { nav } from '../lib/nav';
import { isLowTide } from '@pleamar/shared/world';
import { EDIFICIO_INFO, eraDe, type Edificio } from '@pleamar/shared/rules';
import { store } from '../lib/store';
import { play } from '../lib/sfx';
import { ui } from '../ui/panels';
import type { QueueItem } from '../lib/api';

// Vista del puerto: un acantilado en terrazas sobre el mar, con un solar para
// cada edificio. Todo el arte se dibuja con código (sin imágenes externas) y
// cambia con el nivel de cada edificio, la marea y la hora del día.

const W = 1600;
const H = 900;
const TIDE_LOW = 800;
const TIDE_HIGH = 706;

const C = {
  wood: 0x6b4a2f, woodDark: 0x4a3020, woodLight: 0x8a6440,
  thatch: 0xc9a35a, thatchDark: 0x9c7c3c,
  stone: 0x9a958a, stoneDark: 0x6f6b62, stoneLight: 0xbdb8ac,
  rock: 0x5d5446, rockDark: 0x463f35, rockLight: 0x75695a,
  earth: 0x7d8a56, earthDark: 0x5f6b40,
  sand: 0xdcc796, sandDark: 0xc4ad7a,
  cloth: 0xe2d3ad, clothDark: 0xb8a77f, banner: 0xb5442c,
  copper: 0xc8743a, salt: 0xf4f1e8, sea: 0x2f6f95, seaDark: 0x1d4f6b,
};

interface Plot { kind: Edificio; x: number; y: number; w: number; h: number }

export class PortScene extends Phaser.Scene {
  private sky!: Phaser.GameObjects.Graphics;
  private sea!: Phaser.GameObjects.Graphics;
  private builds!: Phaser.GameObjects.Container;
  private labels!: Phaser.GameObjects.Container;
  private fx!: Phaser.GameObjects.Graphics;
  private night!: Phaser.GameObjects.Rectangle;
  private glow!: Phaser.GameObjects.Graphics;
  private hover!: Phaser.GameObjects.Graphics;
  private tideY = isLowTide() ? TIDE_LOW : TIDE_HIGH;
  private plots: Plot[] = [];
  private bars: { plot: Plot; item: QueueItem; fill: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text; w: number }[] = [];
  private fires: { x: number; y: number; s: number }[] = [];
  private celebrated = new Set<number>();
  private dirty = true;
  private gestures!: Gestures;
  private fitZoom = 1;
  private zoomMin = 1;
  private fitCenter = { x: 800, y: 450 };
  private refreshing = false;
  private timers: Phaser.Time.TimerEvent[] = [];
  private labelScale = 1;

  constructor() { super('port'); }

  create() {
    this.makeTextures();
    this.sky = this.add.graphics().setDepth(0);
    this.drawSky();
    this.drawClouds();
    this.drawLand();
    this.sea = this.add.graphics().setDepth(4);
    this.drawSea(this.tideY);
    this.builds = this.add.container(0, 0).setDepth(10);
    this.labels = this.add.container(0, 0).setDepth(44); // sobre la sombra de la noche
    this.fx = this.add.graphics().setDepth(30);
    this.night = this.add.rectangle(-1200, -200, W + 2400, H + 400, 0x0a1530, 0).setOrigin(0).setDepth(40);
    this.glow = this.add.graphics().setDepth(41).setBlendMode(Phaser.BlendModes.ADD);
    this.hover = this.add.graphics().setDepth(42);

    this.fitCamera();
    this.scale.on('resize', () => this.fitCamera());

    // pellizcar para acercar o alejar, arrastrar para recorrer el puerto
    this.gestures = attachGestures(this, {
      minZoom: () => this.zoomMin,
      maxZoom: () => this.fitZoom * 2.6,
      clamp: () => this.clampCamera(),
    });
    nav.camera.port = { zoom: (f) => this.gestures.zoomBy(f), center: () => this.fitCamera() };

    store.on(() => { this.dirty = true; });
    this.time.addEvent({ delay: 1000, loop: true, callback: () => this.everySecond() });
    this.everySecond();
    this.events.on('wake', () => { this.dirty = true; this.fitCamera(); });
  }

  // ---------- Cámara ----------
  private fitCamera() {
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    // dejar espacio para la barra superior y la de navegación (HTML, en píxeles de CSS)
    const k = width / window.innerWidth;
    const hud = ((document.querySelector('.hud-row') as HTMLElement | null)?.getBoundingClientRect().bottom ?? 0) * k;
    const navR = (document.querySelector('.nav') as HTMLElement | null)?.getBoundingClientRect();
    const bottom = navR && navR.top > window.innerHeight / 2 ? (window.innerHeight - navR.top) * k : 0;
    const right = navR && navR.height > window.innerHeight * 0.8 ? navR.width * k : 0;
    const usable = height - hud - bottom;
    let zoom = usable / (H - 60);
    // en un teléfono vertical se ve una parte y se arrastra para mirar el resto; en tablet cabe entero
    const phone = width < height && window.innerWidth < 700;
    if (phone) {
      if ((width - right) / zoom < 640) zoom = Math.min(zoom * 1.6, (width - right) / 640);
    } else {
      zoom = Math.min(zoom, (width - right) / (W - 100));
    }
    cam.setZoom(zoom);
    this.fitZoom = zoom;
    // se puede alejar hasta ver el puerto entero, aunque sea en un teléfono vertical
    this.zoomMin = Math.min(zoom, (width - right) / (W - 100), usable / (H - 60));
    this.fitCenter = { x: W / 2 + right / 2 / zoom, y: H / 2 + 30 - (hud - bottom) / 2 / zoom };
    cam.centerOn(this.fitCenter.x, this.fitCenter.y);
    // en pantallas chicas los letreros se agrandan para poder leerlos
    const cssZoom = zoom / (width / window.innerWidth);
    const ls = Phaser.Math.Clamp(0.85 / cssZoom, 1, 2.2);
    if (Math.abs(ls - this.labelScale) > 0.01) { this.labelScale = ls; this.dirty = true; }
    this.clampCamera();
  }

  /** Un toque de verdad (no un arrastre ni un pellizco). */
  private isTap(ptr: Phaser.Input.Pointer) {
    return ptr.upElement === this.game.canvas && ptr.getDistance() <= 10 * nav.dpr && !this.gestures.wasGesture();
  }

  private clampCamera() {
    const cam = this.cameras.main;
    const half = this.scale.width / cam.zoom / 2;
    const min = Math.min(800, 80 + half), max = Math.max(800, 1520 - half);
    // (en Phaser el zoom es alrededor del centro: el centro visible es scroll + tamaño/2)
    cam.centerOnX(Phaser.Math.Clamp(cam.scrollX + this.scale.width / 2, min, max));
    // en vertical: se puede mirar de la cima del cerro hasta el agua
    const halfH = this.scale.height / cam.zoom / 2;
    const fy = this.fitCenter.y;
    const minY = Math.min(fy, halfH - 120), maxY = Math.max(fy, H + 60 - halfH);
    cam.centerOnY(Phaser.Math.Clamp(cam.scrollY + this.scale.height / 2, minY, maxY));
  }

  // ---------- Texturas ----------
  private makeTextures() {
    if (this.textures.exists('villager')) return;
    const g = this.add.graphics();
    g.fillStyle(0xffffff); g.fillRoundedRect(3, 8, 10, 12, 3); g.fillCircle(8, 5, 4.5);
    g.fillStyle(0x000000, 0.25); g.fillEllipse(8, 22, 12, 3);
    g.generateTexture('villager', 16, 24); g.clear();
    g.fillStyle(0x8a6440); g.fillRect(0, 2, 14, 3); g.fillStyle(0x9a958a); g.fillRect(10, 0, 5, 7);
    g.generateTexture('hammer', 16, 8);
    g.destroy();
  }

  // ---------- Fondo ----------
  private hour() {
    const forced = new URLSearchParams(location.search).get('hora'); // ?hora=12 para revisar de día
    if (forced !== null && !Number.isNaN(Number(forced))) return Number(forced);
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  private drawSky() {
    const h = this.hour();
    let top = 0x7fb6d6, bottom = 0xd8ecf3;
    if (h < 5 || h >= 21) { top = 0x0b1626; bottom = 0x233a5a; }
    else if (h < 7.5) { top = 0x5b7fa3; bottom = 0xf0b27a; }
    else if (h >= 18.5) { top = 0x3d4f78; bottom = 0xe9875a; }
    this.sky.clear();
    this.sky.fillGradientStyle(top, top, bottom, bottom, 1);
    this.sky.fillRect(-1200, -300, W + 2400, 820);
    // mar abierto hacia el horizonte (a la derecha del acantilado)
    this.sky.fillGradientStyle(0x3f85ad, 0x3f85ad, C.seaDark, C.seaDark, 1);
    this.sky.fillRect(-1200, 430, W + 2400, 320);
    // cerros del interior
    this.sky.fillStyle(0x4b5a5e, 0.55);
    this.sky.fillPoints(pts([-1200, 330, -600, 200, -200, 240, 200, 150, 560, 230, 900, 170, 1300, 250, 1700, 190, 2800, 260, 2800, 520, -1200, 520]), true);
    this.sky.fillStyle(0x3b4848, 0.7);
    this.sky.fillPoints(pts([-1200, 360, -500, 280, 100, 300, 500, 250, 950, 300, 1400, 280, 2800, 330, 2800, 520, -1200, 520]), true);
    // sol o luna
    const night = h < 5 || h >= 21;
    this.sky.fillStyle(night ? 0xf1e6c8 : 0xfff3c4, night ? 0.9 : 0.8);
    this.sky.fillCircle(1180, night ? 110 : 90, night ? 22 : 34);
  }

  private drawClouds() {
    for (let i = 0; i < 6; i++) {
      const c = this.add.container(Phaser.Math.Between(-900, W + 600), Phaser.Math.Between(40, 220)).setDepth(1);
      const g = this.add.graphics();
      g.fillStyle(0xffffff, 0.55);
      for (let k = 0; k < 4; k++) g.fillEllipse(k * 34, Phaser.Math.Between(-8, 8), 70, 30);
      c.add(g);
      this.tweens.add({ targets: c, x: c.x + 600, duration: Phaser.Math.Between(90_000, 160_000), yoyo: true, repeat: -1 });
    }
  }

  private drawLand() {
    const g = this.add.graphics().setDepth(2);
    // Terraza alta (A), media (B) y del frente (C): cara de roca y cubierta de tierra
    const terrace = (x0: number, x1: number, top: number, bottom: number, face: number) => {
      g.fillStyle(face); g.fillRect(x0, top, x1 - x0, bottom - top);
      g.fillStyle(C.rockDark, 0.5);
      for (let x = x0 + 14; x < x1; x += 37) g.fillRect(x, top + 16, 3, bottom - top - 20);
      g.fillStyle(C.earth); g.fillRect(x0, top - 10, x1 - x0, 14);
      g.fillStyle(C.earthDark); g.fillRect(x0, top + 2, x1 - x0, 4);
    };
    terrace(-1200, 860, 330, 720, C.rockDark);
    terrace(-1200, 1120, 470, 720, C.rock);
    g.fillStyle(C.rockLight);
    g.fillPoints(pts([160, 600, 1260, 600, 1320, 700, 120, 700]), true);
    g.fillStyle(C.rock, 0.6);
    for (let x = 200; x < 1260; x += 41) g.fillRect(x, 616, 3, 70);
    g.fillStyle(C.earth); g.fillRect(160, 590, 1100, 14);
    g.fillStyle(C.earthDark); g.fillRect(160, 602, 1100, 4);
    // escalera tallada que une las terrazas
    g.fillStyle(C.stoneDark);
    for (let i = 0; i < 6; i++) g.fillRect(1120 + i * 8, 472 + i * 21, 26, 6);
    for (let i = 0; i < 5; i++) g.fillRect(870 + i * 8, 334 + i * 27, 26, 6);
    // playa
    g.fillStyle(C.sand);
    g.fillPoints(pts([-1200, 700, 1320, 700, 1700, 740, 2800, 760, 2800, 900, -1200, 900]), true);
    g.fillStyle(C.sandDark);
    for (let i = 0; i < 40; i++) g.fillEllipse(Phaser.Math.Between(-800, 2600), Phaser.Math.Between(730, 880), Phaser.Math.Between(10, 40), 5);
    // rocas y pozas que solo se ven en bajamar
    g.fillStyle(C.rockDark);
    [[1450, 805], [1520, 790], [1700, 830], [260, 840], [900, 820]].forEach(([x, y]) => g.fillEllipse(x, y, 60, 26));
    g.fillStyle(C.seaDark, 0.6);
    [[1100, 840], [1600, 860], [500, 860]].forEach(([x, y]) => g.fillEllipse(x, y, 90, 18));
  }

  private drawSea(y: number) {
    const g = this.sea;
    g.clear();
    g.fillGradientStyle(C.sea, C.sea, C.seaDark, C.seaDark, 0.95);
    g.fillRect(-1200, y, W + 2400, H + 300 - y);
    g.fillStyle(0xffffff, 0.55);
    for (let x = -1200; x < W + 1200; x += 46) g.fillEllipse(x + ((y / 3) % 46), y + 2, 30, 4);
    g.fillStyle(0xffffff, 0.12);
    for (let i = 0; i < 30; i++) g.fillRect(-1000 + i * 130, y + 40 + (i % 4) * 30, 50, 2);
  }

  // ---------- Solares ----------
  private computePlots(): Plot[] {
    const r = store.state!.cove.recurso;
    const exp: Plot = r === 'piedra' ? { kind: 'explotacion', x: 650, y: 330, w: 260, h: 160 }
      : r === 'sal' ? { kind: 'explotacion', x: 430, y: 712, w: 460, h: 80 }
      : { kind: 'explotacion', x: 1010, y: 470, w: 200, h: 140 };
    return [
      { kind: 'fogon', x: 715, y: 470, w: 130, h: 130 },
      { kind: 'campamento', x: 290, y: 330, w: 280, h: 130 },
      { kind: 'almacen', x: 560, y: 470, w: 240, h: 180 },
      { kind: 'muralla', x: 735, y: 600, w: 860, h: 76 },
      exp,
    ];
  }

  private redraw() {
    const s = store.state!;
    const p = s.port;
    this.builds.each((o: Phaser.GameObjects.GameObject) => this.tweens.killTweensOf(o));
    this.builds.removeAll(true);
    this.labels.removeAll(true);
    this.timers.forEach((t) => t.remove());
    this.timers = [];
    this.bars = [];
    this.fires = [];
    this.plots = this.computePlots();
    const now = store.serverNow();
    const res = store.resources();
    const total = p.explotacion + p.almacen + p.muralla + p.campamento + (p.fogon ?? 1);

    const deco = this.add.graphics();
    this.builds.add(deco);
    // chozas: más casas a medida que crece el puerto
    const hutSpots = [[200, 470], [310, 470], [890, 470], [100, 470], [960, 470], [30, 470]].filter(([hx]) => !(s.cove.recurso === 'cobre' && hx > 900));
    hutSpots.slice(0, Math.min(hutSpots.length, 2 + Math.floor(total / 2))).forEach(([x, y], i) => drawHut(deco, x, y, 0.8 + (i % 3) * 0.1));
    // fogón central
    this.fires.push({ x: 715, y: 468, s: 1.2 });
    stoneRing(deco, 715, 470, 1.2);
    // vigía al final de la terraza del frente
    drawLookout(deco, 1230, 600);
    // barcas en la orilla (las que están en casa), flotan con la marea
    const boats = this.add.graphics();
    const era = eraDe(p.fogon ?? 1).n;
    const enCasa = Math.max(0, Math.min(4, (p.barcas ?? 2) - (s.fleet?.out ?? 0)));
    for (let i = 0; i < enCasa; i++) drawRaft(boats, 1330 + i * 115, 0, era);
    boats.y = this.tideY - 8;
    this.tweens.add({ targets: boats, y: boats.y + 4, duration: 1800, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    this.builds.add(boats);
    this.drawHarbor(res);

    for (const plot of this.plots) {
      const g = this.add.graphics();
      this.builds.add(g);
      const lvl = p[plot.kind];
      const items = s.queue.filter((q) => q.building === plot.kind || (plot.kind === 'campamento' && q.kind === 'guerreros'));
      const building = items.find((q) => q.kind === 'edificio' && new Date(q.starts_at).getTime() <= now && new Date(q.finishes_at).getTime() > now);
      const training = plot.kind === 'campamento' ? items.find((q) => q.kind === 'guerreros' && new Date(q.starts_at).getTime() <= now && new Date(q.finishes_at).getTime() > now) : undefined;

      switch (plot.kind) {
        case 'almacen': drawAlmacen(g, plot, lvl, res, s.port.almacen); break;
        case 'campamento': this.fires.push({ x: plot.x, y: plot.y - 2, s: 1 }); drawCampamento(g, plot, lvl, p.guerreros); break;
        case 'muralla': drawMuralla(g, plot, lvl, p.muralla_danada); break;
        case 'explotacion': drawExplotacion(g, plot, lvl, s.cove.recurso); break;
        case 'fogon': drawFogon(g, plot, lvl); break;
      }

      if (building) {
        drawScaffold(g, plot);
        this.addWorkers(plot);
      }
      const active = building ?? training;
      if (active) this.addBar(plot, active);
      else if (items.length) this.addSign(plot, `${items.length} en cola`);

      // letrero con nombre y nivel
      const nombre = plot.kind === 'explotacion'
        ? ({ piedra: 'Cantera', sal: 'Salinas', cobre: 'Mina de cobre' } as const)[s.cove.recurso]
        : EDIFICIO_INFO[plot.kind].nombre;
      const label = `${nombre}${lvl ? ` · ${lvl}` : ''}`;
      const name = this.add.text(plot.x, plot.y - plot.h - 14 - (active ? 44 * this.labelScale : 0), label, {
        fontFamily: 'Georgia, serif', fontSize: '17px', color: lvl ? '#f6ecd0' : '#ffd27a',
        stroke: '#1a120a', strokeThickness: 4,
      }).setOrigin(0.5);
      this.labels.add(name);
      if (!lvl && !building) {
        const sign = this.add.text(plot.x, plot.y - plot.h / 2, 'Solar libre · tocar para construir', {
          fontFamily: 'Georgia, serif', fontSize: '14px', color: '#1a120a', backgroundColor: '#e8d7a8', padding: { x: 8, y: 4 },
        }).setOrigin(0.5);
        this.labels.add(sign);
      }

      const zone = this.add.zone(plot.x, plot.y - plot.h / 2, plot.w, plot.h).setInteractive({ useHandCursor: true });
      zone.on('pointerover', () => {
        this.hover.clear();
        this.hover.lineStyle(3, 0xffd27a, 0.9);
        this.hover.strokeRoundedRect(plot.x - plot.w / 2, plot.y - plot.h, plot.w, plot.h + 8, 10);
      });
      zone.on('pointerout', () => this.hover.clear());
      zone.on('pointerup', (ptr: Phaser.Input.Pointer) => {
        if (!this.isTap(ptr)) return;
        ui.openBuilding(plot.kind);
      });
      this.builds.add(zone);
    }

    this.addVillagers(Math.min(10, 3 + Math.floor(p.guerreros / 6)));
    if (this.labelScale !== 1) {
      this.labels.each((o: Phaser.GameObjects.GameObject) => {
        if (o instanceof Phaser.GameObjects.Text) o.setScale(this.labelScale);
      });
    }
  }

  // ---------- Muelle (expediciones), despensa (víveres) y piratas ----------
  private pirateShip: Phaser.GameObjects.Graphics | null = null;

  private drawHarbor(res: ReturnType<typeof store.resources>) {
    const s = store.state!;
    const ls = this.labelScale;
    const label = (x: number, y: number, title: string, sub: string, color = '#f6ecd0') => {
      this.labels.add(this.add.text(x, y, title, {
        fontFamily: 'Georgia, serif', fontSize: '17px', color, stroke: '#1a120a', strokeThickness: 4,
      }).setOrigin(0.5));
      this.labels.add(this.add.text(x, y + 18 * ls, sub, {
        fontFamily: 'Georgia, serif', fontSize: '13px', color: '#e8dcc0', stroke: '#1a120a', strokeThickness: 3,
      }).setOrigin(0.5));
    };
    const clickable = (x: number, y: number, w: number, h: number, fn: () => void) => {
      const z = this.add.zone(x, y, w, h).setInteractive({ useHandCursor: true });
      z.on('pointerover', () => { this.hover.clear(); this.hover.lineStyle(3, 0xffd27a, 0.9); this.hover.strokeRoundedRect(x - w / 2, y - h / 2, w, h, 10); });
      z.on('pointerout', () => this.hover.clear());
      z.on('pointerup', (ptr: Phaser.Input.Pointer) => { if (this.isTap(ptr)) fn(); });
      this.builds.add(z);
    };

    // muelle: las expediciones salen de aquí
    const outs = s.expeditions.filter((e) => e.kind === 'recoleccion');
    const people = outs.reduce((a, e) => a + e.people, 0);
    label(1400, this.tideY - 92, 'Muelle', outs.length ? `${people} afuera · ${outs.length} expedición${outs.length > 1 ? 'es' : ''}` : 'tocar para mandar gente');
    clickable(1400, this.tideY - 30, 300, 110, () => ui.openExpeditions());

    // despensa: pescado secándose; se vacía cuando faltan víveres
    const g = this.add.graphics();
    this.builds.add(g);
    const x = 228, y = 600;
    g.fillStyle(0x5a3f26); g.fillRect(x - 34, y - 46, 4, 46); g.fillRect(x + 30, y - 46, 4, 46); g.fillRect(x - 36, y - 48, 72, 4);
    const fish = Phaser.Math.Clamp(Math.ceil(res.viveres / 40), 0, 8);
    for (let i = 0; i < fish; i++) {
      const fx = x - 28 + i * 8;
      g.fillStyle(0x9fb9c4); g.fillEllipse(fx, y - 34, 6, 16);
      g.fillStyle(0x6f8a96); g.fillTriangle(fx - 3, y - 25, fx + 3, y - 25, fx, y - 21);
    }
    g.fillStyle(0x8f6a44); g.fillRoundedRect(x - 40, y - 12, 22, 12, 3); g.fillRoundedRect(x + 18, y - 12, 22, 12, 3);
    if (res.viveres > 80) { g.fillStyle(0xb9d2da); g.fillEllipse(x - 29, y - 13, 16, 5); g.fillEllipse(x + 29, y - 13, 16, 5); }
    label(x, y - 84, 'Despensa', res.hambre ? '¡sin víveres!' : `${res.viveres} víveres`, res.hambre ? '#ff8a7a' : '#f6ecd0');
    clickable(x, y - 30, 110, 80, () => ui.openExpeditions());

    // piratas en camino: un bote de vela negra se acerca por el mar
    this.pirateShip?.destroy();
    this.pirateShip = null;
    if (s.pirates.length) {
      const sh = this.add.graphics().setDepth(5);
      sh.fillStyle(0x2a1d14); sh.fillPoints(pts([-46, 0, 46, 0, 36, 16, -36, 16]), true);
      sh.fillStyle(0x3b2a1c); sh.fillRect(-2, -62, 4, 62);
      sh.fillStyle(0x15161a); sh.fillTriangle(2, -60, 40, -12, 2, -12); sh.fillTriangle(-2, -54, -34, -12, -2, -12);
      sh.fillStyle(0xc0392b); sh.fillRect(4, -40, 26, 4);
      this.pirateShip = sh;
      this.placePirates();
      this.tweens.add({ targets: sh, angle: 3, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    }
  }

  private placePirates() {
    const pr = store.state?.pirates[0];
    if (!this.pirateShip || !pr) return;
    const st = new Date(pr.departs_at).getTime(), fi = new Date(pr.arrives_at).getTime();
    const k = Phaser.Math.Clamp((store.serverNow() - st) / Math.max(1, fi - st), 0, 1);
    this.pirateShip.setPosition(1800 - k * 480, this.tideY + 26);
  }

  private addBar(plot: Plot, item: QueueItem) {
    const w = 170;
    const y = plot.y - plot.h - 14;
    const bg = this.add.rectangle(plot.x, y, w + 4, 14 * this.labelScale, 0x1a120a, 0.85).setStrokeStyle(1, 0xffd27a, 0.6);
    const fill = this.add.rectangle(plot.x - w / 2, y, 0, 10 * this.labelScale, 0xffb347).setOrigin(0, 0.5);
    const text = this.add.text(plot.x, y - 18 * this.labelScale, '', {
      fontFamily: 'Georgia, serif', fontSize: '14px', color: '#ffe6b0', stroke: '#1a120a', strokeThickness: 3,
    }).setOrigin(0.5);
    this.labels.add([bg, fill, text]);
    this.bars.push({ plot, item, fill, text, w });
    this.updateBars();
  }

  private addSign(plot: Plot, msg: string) {
    this.labels.add(this.add.text(plot.x + plot.w / 2 - 10, plot.y - plot.h, msg, {
      fontFamily: 'Georgia, serif', fontSize: '12px', color: '#1a120a', backgroundColor: '#e8d7a8', padding: { x: 5, y: 2 },
    }).setOrigin(1, 0));
  }

  private updateBars() {
    const now = store.serverNow();
    for (const b of this.bars) {
      const s = new Date(b.item.starts_at).getTime();
      const f = new Date(b.item.finishes_at).getTime();
      const k = Phaser.Math.Clamp((now - s) / Math.max(1, f - s), 0, 1);
      b.fill.width = b.w * k;
      const left = durationShort(f - now);
      b.text.setText(b.item.kind === 'guerreros'
        ? `Entrenando ${b.item.amount} guerreros · ${left}`
        : `Construyendo nivel ${b.item.target_level} · ${left}`);
    }
  }

  private addWorkers(plot: Plot) {
    for (let i = 0; i < 2; i++) {
      const x = plot.x + (i ? 1 : -1) * plot.w * 0.28;
      const v = this.add.image(x, plot.y - 10, 'villager').setTint(i ? 0xb5683c : 0x7a5a3a).setOrigin(0.5, 1).setScale(1.3);
      const hm = this.add.image(x + (i ? -8 : 8), plot.y - 22, 'hammer').setOrigin(0.1, 0.5).setFlipX(!!i);
      this.builds.add([v, hm]);
      this.tweens.add({ targets: hm, angle: i ? 50 : -50, duration: 260, yoyo: true, repeat: -1, delay: i * 130 });
      this.tweens.add({ targets: v, y: v.y - 3, duration: 260, yoyo: true, repeat: -1, delay: i * 130 });
    }
    // polvo de obra
    this.timers.push(this.time.addEvent({
      delay: 700, loop: true, callback: () => {
        const d = this.add.circle(plot.x + Phaser.Math.Between(-plot.w / 3, plot.w / 3), plot.y - 8, Phaser.Math.Between(3, 6), 0xd8c9a8, 0.7).setDepth(31);
        this.tweens.add({ targets: d, y: d.y - 30, alpha: 0, scale: 2, duration: 1200, onComplete: () => d.destroy() });
      },
    }));
  }

  private addVillagers(n: number) {
    const paths = [[120, 520, 470], [180, 1040, 600], [60, 820, 330]] as const;
    for (let i = 0; i < n; i++) {
      const [x0, x1, y] = paths[i % paths.length];
      const v = this.add.image(Phaser.Math.Between(x0, x1), y - 2, 'villager')
        .setOrigin(0.5, 1).setScale(1.3).setTint(Phaser.Utils.Array.GetRandom([0xd9643a, 0x8a6440, 0x5aa9c9, 0xc9a35a, 0x9b6fb0]));
      this.builds.add(v);
      const walk = () => {
        if (!v.active) return;
        const to = Phaser.Math.Between(x0, x1);
        v.setFlipX(to < v.x);
        this.tweens.add({
          targets: v, x: to, duration: Math.abs(to - v.x) * 28 + 400, ease: 'Linear',
          onComplete: () => { if (v.active) this.timers.push(this.time.delayedCall(Phaser.Math.Between(800, 4000), walk)); },
        });
      };
      walk();
    }
  }

  // ---------- Bucle ----------
  private everySecond() {
    if (!store.state) return;
    // marea: el agua sube o baja despacio
    const target = isLowTide(store.serverNow()) ? TIDE_LOW : TIDE_HIGH;
    if (target !== this.tideY) {
      this.tweens.addCounter({ from: this.tideY, to: target, duration: 4000, onUpdate: (t) => this.drawSea(t.getValue() ?? target) });
      this.tideY = target;
    }
    this.placePirates();
    // hora del día
    const h = this.hour();
    const dark = h < 5 || h >= 21 ? 0.42 : h < 6.5 || h >= 19.5 ? 0.2 : 0;
    this.night.setFillStyle(0x0a1530, dark);
    if (Math.floor(h * 4) !== Math.floor((h - 1 / 3600) * 4)) this.drawSky();

    // ¿terminó algo? pedir el estado nuevo y celebrar
    const now = store.serverNow();
    for (const q of store.state.queue) {
      if (new Date(q.finishes_at).getTime() <= now && !this.celebrated.has(q.id)) {
        this.celebrated.add(q.id);
        const plot = this.plots.find((p) => p.kind === (q.building ?? 'campamento'));
        if (plot) this.celebrate(plot, q.kind === 'edificio' ? q.target_level ?? 0 : 0);
        play(q.kind === 'edificio' ? 'nivel' : 'recoger');
        ui.toast(q.kind === 'edificio'
          ? `¡${EDIFICIO_INFO[q.building as Edificio].nombre} nivel ${q.target_level} terminado!`
          : `${q.amount} guerreros terminaron su entrenamiento.`);
        if (!this.refreshing) {
          this.refreshing = true;
          this.time.delayedCall(800, () => store.refresh().finally(() => { this.refreshing = false; }));
        }
      }
    }
    this.updateBars();
  }

  private celebrate(plot: Plot, lvl = 0) {
    const cy = plot.y - plot.h / 2;
    if (lvl) {
      // un anillo de luz, el cartel «¡Nivel N!» y un saltito de la cámara
      const ring = this.add.circle(plot.x, cy, 10, 0xffd27a, 0).setStrokeStyle(4, 0xffd27a, 0.9).setDepth(43);
      this.tweens.add({ targets: ring, scale: Math.max(plot.w, plot.h) / 12, alpha: 0, duration: 900, ease: 'Cubic.out', onComplete: () => ring.destroy() });
      const t = this.add.text(plot.x, cy, `¡Nivel ${lvl}!`, {
        fontFamily: 'Georgia, serif', fontSize: `${Math.round(26 * this.labelScale)}px`, color: '#ffd27a', stroke: '#2a1a0a', strokeThickness: 5 * this.labelScale,
      }).setOrigin(0.5).setDepth(44).setScale(0.3);
      this.tweens.add({ targets: t, scale: 1, duration: 420, ease: 'Back.out' });
      this.tweens.add({ targets: t, y: cy - 70 * this.labelScale, alpha: 0, delay: 1300, duration: 900, ease: 'Cubic.in', onComplete: () => t.destroy() });
      this.cameras.main.shake(180, 0.003);
    }
    for (let i = 0; i < (lvl ? 40 : 24); i++) {
      const c = this.add.circle(plot.x, plot.y - plot.h / 2, 4, Phaser.Utils.Array.GetRandom([0xffd27a, 0xffffff, 0xd9643a]), 1).setDepth(43);
      const a = Math.random() * Math.PI * 2;
      const d = Phaser.Math.Between(60, 140);
      this.tweens.add({ targets: c, x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d - 30, alpha: 0, duration: 1100, ease: 'Cubic.out', onComplete: () => c.destroy() });
    }
  }

  update(t: number) {
    if (this.dirty && store.state) { this.dirty = false; this.redraw(); }
    // fuego
    this.fx.clear();
    this.glow.clear();
    for (const f of this.fires) {
      for (let i = 0; i < 4; i++) {
        const fl = 10 + Math.sin(t / 90 + i * 1.7) * 4 + Math.random() * 3;
        this.fx.fillStyle(i % 2 ? 0xffb347 : 0xe8552a, 0.9);
        this.fx.fillTriangle(f.x - 6 * f.s + i * 3 * f.s, f.y - 2, f.x - 2 * f.s + i * 3 * f.s, f.y - fl * f.s, f.x + 2 * f.s + i * 3 * f.s, f.y - 2);
      }
      const a = this.night.fillAlpha * 0.35 + 0.03;
      const r = (26 + Math.sin(t / 120) * 2) * f.s;
      for (let k = 4; k >= 1; k--) {
        this.glow.fillStyle(0xff8a2c, a / k);
        this.glow.fillCircle(f.x, f.y - 8, r * k * 0.6);
      }
    }
  }
}

// =====================================================================
// Dibujo de edificios (cada nivel suma detalles)
// =====================================================================

function pts(a: number[]) {
  const out: Phaser.Math.Vector2[] = [];
  for (let i = 0; i < a.length; i += 2) out.push(new Phaser.Math.Vector2(a[i], a[i + 1]));
  return out;
}

function durationShort(ms: number) {
  if (ms <= 0) return 'listo';
  const s = Math.ceil(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${s % 60} s`;
  return `${s} s`;
}

function drawHut(g: Phaser.GameObjects.Graphics, x: number, y: number, s = 1) {
  g.fillStyle(0x000000, 0.2); g.fillEllipse(x, y, 70 * s, 10 * s);
  g.fillStyle(C.wood); g.fillRect(x - 26 * s, y - 30 * s, 52 * s, 30 * s);
  g.fillStyle(C.woodDark); for (let i = -20; i <= 20; i += 10) g.fillRect(x + i * s, y - 30 * s, 2 * s, 30 * s);
  g.fillStyle(C.thatch); g.fillTriangle(x - 36 * s, y - 26 * s, x, y - 58 * s, x + 36 * s, y - 26 * s);
  g.fillStyle(C.thatchDark); g.fillTriangle(x - 36 * s, y - 26 * s, x - 10 * s, y - 50 * s, x - 22 * s, y - 26 * s);
  g.fillStyle(0x1e140c); g.fillRect(x - 7 * s, y - 18 * s, 14 * s, 18 * s);
}

function stoneRing(g: Phaser.GameObjects.Graphics, x: number, y: number, s = 1) {
  g.fillStyle(C.stoneDark);
  for (let i = 0; i < 7; i++) g.fillEllipse(x - 15 * s + i * 5 * s, y, 7 * s, 5 * s);
  g.fillStyle(0x2a1a10); g.fillEllipse(x, y - 1, 20 * s, 4 * s);
}

function drawLookout(g: Phaser.GameObjects.Graphics, x: number, y: number) {
  g.fillStyle(C.woodDark);
  g.fillRect(x - 16, y - 110, 4, 110); g.fillRect(x + 12, y - 110, 4, 110);
  for (let k = 0; k < 4; k++) g.fillRect(x - 16, y - 20 - k * 26, 32, 3);
  g.fillStyle(C.wood); g.fillRect(x - 22, y - 118, 44, 10);
  g.fillStyle(C.thatch); g.fillTriangle(x - 26, y - 118, x, y - 146, x + 26, y - 118);
}

function drawRaft(g: Phaser.GameObjects.Graphics, x: number, y: number, era = 1) {
  if (era >= 2) {
    // chalupa o lancha: casco curvo y vela más grande
    const L = era === 3 ? 46 : 38;
    g.fillStyle(C.woodDark); g.fillTriangle(x - L, y - 10, x + L, y - 10, x + L - 10, y + 4); g.fillTriangle(x - L, y - 10, x - L + 12, y + 4, x + L - 10, y + 4);
    g.fillStyle(C.wood); g.fillRect(x - L + 4, y - 12, 2 * L - 8, 4);
    g.fillStyle(C.woodDark); g.fillRect(x - 2, y - (era === 3 ? 78 : 58), 3, era === 3 ? 66 : 46);
    g.fillStyle(C.cloth); g.fillTriangle(x + 1, y - (era === 3 ? 76 : 56), x + 1, y - 16, x + (era === 3 ? 38 : 28), y - 18);
    if (era === 3) g.fillTriangle(x - 1, y - 70, x - 1, y - 20, x - 26, y - 22);
    return;
  }
  g.fillStyle(C.woodDark); g.fillRoundedRect(x - 34, y - 6, 68, 10, 4);
  g.fillStyle(C.wood); for (let i = -30; i < 30; i += 10) g.fillRect(x + i, y - 8, 8, 9);
  g.fillStyle(C.woodDark); g.fillRect(x - 2, y - 46, 3, 40);
  g.fillStyle(C.cloth); g.fillTriangle(x + 1, y - 44, x + 1, y - 14, x + 24, y - 16);
}

function pile(g: Phaser.GameObjects.Graphics, x: number, y: number, k: number, color: number, dark: number) {
  if (k <= 0.02) return;
  const w = 16 + 26 * k, h = 6 + 22 * k;
  g.fillStyle(dark); g.fillEllipse(x, y - 1, w + 4, 6);
  g.fillStyle(color); g.fillTriangle(x - w / 2, y, x, y - h, x + w / 2, y);
  g.fillStyle(0xffffff, 0.25); g.fillTriangle(x - w / 6, y - h * 0.6, x, y - h, x + w / 8, y - h * 0.5);
}

function drawAlmacen(g: Phaser.GameObjects.Graphics, p: Plot, lvl: number, res: { piedra: number; sal: number; cobre: number; cap: number }, almacen: number) {
  const { x, y } = p;
  g.fillStyle(0x000000, 0.22); g.fillEllipse(x, y, 210, 14);
  // bodega protegida: cueva tallada en la roca, al lado
  g.fillStyle(0x1b130c); g.fillRect(x + 78, y - 46, 40, 46); g.fillCircle(x + 98, y - 46, 20);
  g.fillStyle(C.woodDark); g.fillRect(x + 82, y - 34, 32, 34);
  g.fillStyle(C.wood); for (let i = 0; i < 4; i++) g.fillRect(x + 84 + i * 8, y - 32, 6, 32);
  g.fillStyle(C.stone); g.fillRect(x + 93, y - 18, 10, 4);
  const w = 120 + Math.min(lvl, 6) * 6;
  const bodyH = 56 + Math.min(lvl, 5) * 4;
  // planta baja: madera, o piedra desde el nivel 3
  g.fillStyle(lvl >= 3 ? C.stone : C.wood); g.fillRect(x - w / 2, y - bodyH, w, bodyH);
  g.fillStyle(lvl >= 3 ? C.stoneDark : C.woodDark);
  if (lvl >= 3) { for (let r = 0; r < bodyH; r += 12) for (let c = (r / 12) % 2 ? 0 : 12; c < w; c += 24) g.fillRect(x - w / 2 + c, y - bodyH + r, 2, 12); for (let r = 12; r < bodyH; r += 12) g.fillRect(x - w / 2, y - bodyH + r, w, 2); }
  else for (let i = -w / 2 + 8; i < w / 2; i += 12) g.fillRect(x + i, y - bodyH, 2, bodyH);
  g.fillStyle(0x1e140c); g.fillRect(x - 16, y - 34, 32, 34);
  g.fillStyle(C.woodLight); g.fillRect(x - 16, y - 34, 32, 3);
  let top = y - bodyH;
  // segundo piso desde el nivel 5
  if (lvl >= 5) {
    const w2 = w - 30;
    g.fillStyle(C.wood); g.fillRect(x - w2 / 2, top - 36, w2, 36);
    g.fillStyle(C.woodDark); for (let i = -w2 / 2 + 6; i < w2 / 2; i += 12) g.fillRect(x + i, top - 36, 2, 36);
    g.fillStyle(0x2a1a10); g.fillRect(x - 30, top - 26, 14, 12); g.fillRect(x + 16, top - 26, 14, 12);
    top -= 36;
  }
  // techo de paja
  g.fillStyle(C.thatch); g.fillTriangle(x - w / 2 - 16, top + 4, x, top - 46, x + w / 2 + 16, top + 4);
  g.fillStyle(C.thatchDark); g.fillTriangle(x - w / 2 - 16, top + 4, x - 20, top - 30, x - w / 4, top + 4);
  // torre con bandera desde el nivel 8
  if (lvl >= 8) {
    g.fillStyle(C.stoneLight); g.fillRect(x - w / 2 - 34, y - bodyH - 70, 30, bodyH + 70);
    g.fillStyle(C.stoneDark); g.fillRect(x - w / 2 - 38, y - bodyH - 78, 38, 10);
    g.fillStyle(C.woodDark); g.fillRect(x - w / 2 - 20, y - bodyH - 118, 3, 40);
    g.fillStyle(C.banner); g.fillTriangle(x - w / 2 - 17, y - bodyH - 116, x - w / 2 + 12, y - bodyH - 106, x - w / 2 - 17, y - bodyH - 96);
  }
  // montones de recursos: crecen con lo que hay guardado
  const cap = Math.max(1, res.cap);
  pile(g, x - 92, y, Math.min(1, res.piedra / cap * 2), C.stone, C.stoneDark);
  pile(g, x - 62, y + 6, Math.min(1, res.sal / cap * 2), C.salt, 0xcfc8b8);
  pile(g, x + 64, y + 8, Math.min(1, res.cobre / cap * 2), C.copper, 0x8a4f26);
  void almacen;
}

function drawTent(g: Phaser.GameObjects.Graphics, x: number, y: number, s = 1) {
  g.fillStyle(0x000000, 0.2); g.fillEllipse(x, y, 52 * s, 8 * s);
  g.fillStyle(C.cloth); g.fillTriangle(x - 24 * s, y, x, y - 40 * s, x + 24 * s, y);
  g.fillStyle(C.clothDark); g.fillTriangle(x, y, x, y - 40 * s, x + 24 * s, y);
  g.fillStyle(0x2a1a10); g.fillTriangle(x - 6 * s, y, x, y - 18 * s, x + 6 * s, y);
  g.fillStyle(C.woodDark); g.fillRect(x - 1, y - 46 * s, 2, 8 * s);
}

function drawCampamento(g: Phaser.GameObjects.Graphics, p: Plot, lvl: number, guerreros: number) {
  const { x, y } = p;
  stoneRing(g, x, y + 2, 1);
  const spots = [[-80, 0], [80, 0], [-120, -6], [120, -6], [-40, -14]];
  for (let i = 0; i < Math.min(5, 1 + lvl); i++) drawTent(g, x + spots[i][0], y + spots[i][1], 0.9 + (i % 2) * 0.15);
  if (lvl >= 2) { // estandarte de la tribu
    g.fillStyle(C.woodDark); g.fillRect(x + 30, y - 80, 3, 80);
    g.fillStyle(C.banner); g.fillRect(x + 33, y - 78, 26, 18);
    g.fillStyle(0xffd27a); g.fillCircle(x + 46, y - 69, 4);
  }
  for (let i = 0; i < Math.max(0, Math.min(3, lvl - 2)); i++) { // muñecos de práctica
    const dx = x - 30 - i * 28;
    g.fillStyle(C.woodDark); g.fillRect(dx, y - 34, 3, 34); g.fillRect(dx - 10, y - 26, 23, 3);
    g.fillStyle(C.thatch); g.fillCircle(dx + 1, y - 38, 6);
  }
  if (lvl >= 6) { // empalizada
    g.fillStyle(C.wood);
    for (let i = -140; i <= 140; i += 9) g.fillTriangle(x + i - 4, y + 4, x + i, y - 18, x + i + 4, y + 4);
  }
  // lanzas apoyadas: una por cada 5 guerreros
  g.fillStyle(C.woodLight);
  for (let i = 0; i < Math.min(12, Math.ceil(guerreros / 5)); i++) {
    g.fillRect(x + 60 + i * 5, y - 44, 2, 44);
    g.fillStyle(C.stoneLight); g.fillTriangle(x + 59 + i * 5, y - 44, x + 61 + i * 5, y - 52, x + 63 + i * 5, y - 44); g.fillStyle(C.woodLight);
  }
}

function drawMuralla(g: Phaser.GameObjects.Graphics, p: Plot, lvl: number, damaged: boolean) {
  const x0 = p.x - p.w / 2 + 20, x1 = p.x + p.w / 2 - 20, y = p.y;
  if (lvl === 0) { // estacas que marcan el trazado
    g.lineStyle(2, C.clothDark, 0.8); g.lineBetween(x0, y - 14, x1, y - 14);
    g.fillStyle(C.woodDark);
    for (let x = x0; x <= x1; x += 70) g.fillRect(x - 2, y - 22, 4, 22);
    return;
  }
  const h = 16 + lvl * 6;
  const gaps = damaged ? [x0 + (x1 - x0) * 0.3, x0 + (x1 - x0) * 0.7] : [];
  const gate = p.x;
  for (let x = x0; x < x1; x += 20) {
    const broken = gaps.some((gx) => Math.abs(x - gx) < 40);
    const isGate = Math.abs(x + 10 - gate) < 26;
    const hh = broken ? h * 0.35 : h;
    g.fillStyle((x / 20) % 2 ? C.stone : C.stoneLight); g.fillRect(x, y - hh, 20, hh);
    g.fillStyle(C.stoneDark); for (let r = 10; r < hh; r += 10) g.fillRect(x, y - r, 20, 2); g.fillRect(x, y - hh, 2, hh);
    if (lvl >= 3 && !broken && (x / 20) % 2 === 0) { g.fillStyle(C.stoneLight); g.fillRect(x + 2, y - hh - 8, 14, 8); }
    if (isGate) { g.fillStyle(0x1e140c); g.fillRect(x, y - Math.min(hh, 34), 20, Math.min(hh, 34)); }
  }
  if (damaged) { // escombros
    g.fillStyle(C.stoneDark);
    for (const gx of gaps) for (let i = 0; i < 6; i++) g.fillEllipse(gx - 30 + i * 12, y + 2, 12, 7);
  }
  if (lvl >= 5) { // torres
    for (const tx of [x0, p.x - 140, p.x + 140, x1 - 30]) {
      g.fillStyle(C.stoneLight); g.fillRect(tx, y - h - 30, 30, h + 30);
      g.fillStyle(C.stoneDark); for (let r = 10; r < h + 30; r += 10) g.fillRect(tx, y - r, 30, 2);
      g.fillStyle(C.stone); for (let i = 0; i < 3; i++) g.fillRect(tx + i * 11, y - h - 38, 8, 8);
      g.fillStyle(0x1e140c); g.fillRect(tx + 12, y - h - 18, 6, 10);
    }
  }
}

function drawExplotacion(g: Phaser.GameObjects.Graphics, p: Plot, lvl: number, recurso: string) {
  const { x, y } = p;
  if (recurso === 'piedra') { // cantera tallada en el acantilado
    g.fillStyle(C.rockLight); g.fillPoints(pts([x - 100, y - 4, x - 70, y - 110, x + 50, y - 118, x + 110, y - 4]), true);
    g.fillStyle(C.stoneLight, 0.6); g.fillPoints(pts([x - 60, y - 4, x - 40, y - 90, x + 30, y - 96, x + 70, y - 4]), true);
    g.fillStyle(C.stone);
    for (let r = 0; r < 4; r++) g.fillRect(x - 60 + r * 8, y - 92 + r * 22, 110 - r * 6, 3);
    const n = Math.min(15, 3 + lvl * 2);
    let k = 0;
    for (let row = 0; k < n; row++) for (let c = 0; c < 5 - row && k < n; c++, k++) {
      g.fillStyle(k % 2 ? C.stone : C.stoneLight); g.fillRect(x + 2 + c * 22 + row * 11, y - 14 - row * 14, 20, 13);
      g.fillStyle(C.stoneDark); g.fillRect(x + 2 + c * 22 + row * 11, y - 2 - row * 14, 20, 1);
    }
    if (lvl >= 3) { // grúa de madera
      g.fillStyle(C.woodDark); g.fillRect(x - 40, y - 120, 5, 120); g.fillRect(x - 40, y - 120, 60, 4);
      g.lineStyle(1, 0x2a1a10); g.lineBetween(x + 14, y - 116, x + 14, y - 60);
      g.fillStyle(C.stone); g.fillRect(x + 6, y - 60, 18, 14);
    }
  } else if (recurso === 'sal') { // salinas en la orilla
    const n = Math.min(8, 2 + lvl);
    const pw = (p.w - 40) / 4;
    g.fillStyle(C.sandDark); g.fillRect(x - p.w / 2 + 10, y - 50, p.w - 20, 52);
    for (let i = 0; i < n; i++) {
      const cx = x - p.w / 2 + 20 + (i % 4) * pw, cy = y - 46 + Math.floor(i / 4) * 24;
      g.fillStyle(0xe9e4d6); g.fillRect(cx, cy, pw - 8, 20);
      g.fillStyle(0x8cc0d6, 0.85); g.fillRect(cx + 3, cy + 3, pw - 14, 14);
      g.fillStyle(0xffffff, 0.6); g.fillRect(cx + 6, cy + 6, (pw - 20) * 0.4, 3);
    }
    for (let i = 0; i < Math.min(6, lvl); i++) pile(g, x + p.w / 2 - 30 - i * 26, y - 54, 0.6, C.salt, 0xcfc8b8);
  } else { // mina de cobre en la roca
    g.fillStyle(C.rockDark); g.fillPoints(pts([x - 90, y, x - 70, y - 130, x + 80, y - 135, x + 100, y]), true);
    const mouth = (mx: number) => {
      g.fillStyle(0x120c08); g.fillRect(mx - 22, y - 60, 44, 60); g.fillCircle(mx, y - 60, 22);
      g.fillStyle(C.woodDark); g.fillRect(mx - 26, y - 64, 6, 64); g.fillRect(mx + 20, y - 64, 6, 64); g.fillRect(mx - 28, y - 70, 56, 7);
    };
    mouth(x - 20);
    if (lvl >= 4) mouth(x + 50);
    // vías y carro
    const len = 40 + lvl * 14;
    g.fillStyle(C.woodDark); for (let i = 0; i < len; i += 10) g.fillRect(x - 40 + i, y - 3, 4, 5);
    g.fillStyle(C.stoneDark); g.fillRect(x - 44, y - 5, len + 10, 2);
    g.fillStyle(C.wood); g.fillRect(x - 20 + len * 0.5, y - 24, 34, 18);
    g.fillStyle(C.copper); g.fillTriangle(x - 18 + len * 0.5, y - 24, x - 3 + len * 0.5, y - 36, x + 12 + len * 0.5, y - 24);
    g.fillStyle(0x222222); g.fillCircle(x - 12 + len * 0.5, y - 5, 4); g.fillCircle(x + 6 + len * 0.5, y - 5, 4);
    pile(g, x + 80, y, Math.min(1, 0.3 + lvl * 0.08), C.copper, 0x8a4f26);
    g.fillStyle(0xffc65a); g.fillCircle(x - 20, y - 88, 4); // farol
  }
}

function drawScaffold(g: Phaser.GameObjects.Graphics, p: Plot) {
  const x0 = p.x - p.w * 0.38, x1 = p.x + p.w * 0.38, top = p.y - p.h * 0.85;
  g.lineStyle(3, 0x8a6440, 0.95);
  for (let x = x0; x <= x1 + 1; x += (x1 - x0) / 4) g.lineBetween(x, p.y, x, top);
  for (let y = p.y - 24; y > top; y -= 30) g.lineBetween(x0 - 6, y, x1 + 6, y);
  g.lineStyle(2, 0x6b4a2f, 0.8);
  for (let x = x0; x < x1 - 1; x += (x1 - x0) / 4) g.lineBetween(x, p.y - 24, x + (x1 - x0) / 4, top + 10);
  g.fillStyle(C.cloth, 0.35); g.fillRect(x0, top, x1 - x0, p.y - top);
}

/** Casa del Fogón: una ramada sobre el fuego que crece con el nivel. */
function drawFogon(g: Phaser.GameObjects.Graphics, p: Plot, lvl: number) {
  const { x, y } = p;
  const w = 74 + lvl * 4, h = 58 + lvl * 2, peak = 34 + lvl * 2;
  g.fillStyle(0x000000, 0.2); g.fillEllipse(x, y + 2, w + 30, 12);
  // postes
  g.fillStyle(C.woodDark);
  const posts = lvl >= 4 ? [-w / 2, -w / 6, w / 6, w / 2] : [-w / 2, w / 2];
  posts.forEach((dx) => g.fillRect(x + dx - 3, y - h, 6, h));
  // techo de paja, más alto y con cumbrera tallada en las eras siguientes
  g.fillStyle(C.thatch); g.fillTriangle(x - w / 2 - 16, y - h, x + w / 2 + 16, y - h, x, y - h - peak);
  g.fillStyle(0x000000, 0.18); g.fillTriangle(x, y - h - peak, x + w / 2 + 16, y - h, x + 6, y - h);
  g.fillStyle(C.wood); g.fillRect(x - w / 2 - 16, y - h - 3, w + 32, 5);
  if (lvl >= 4) {
    // tallas en las puntas
    g.fillStyle(0xd9643a); g.fillTriangle(x - 5, y - h - peak, x + 5, y - h - peak, x, y - h - peak - 14);
  }
  if (lvl >= 7) {
    // tótems a los lados
    for (const dx of [-w / 2 - 26, w / 2 + 26]) {
      g.fillStyle(C.woodDark); g.fillRect(x + dx - 5, y - 70, 10, 70);
      g.fillStyle(0xd9643a); g.fillRect(x + dx - 6, y - 64, 12, 6);
      g.fillStyle(0xf2c94c); g.fillRect(x + dx - 6, y - 44, 12, 5);
    }
  }
}
