import { api, type GameState } from '../lib/api';
import { store } from '../lib/store';
import { narrate, lootText, type Decision } from '../lib/chronicle';
import {
  EDIFICIOS, EDIFICIO_INFO, buildCost, bodega, MAX_LEVEL, GUERRERO_COSTO, GUERRERO_SEGS,
  NOMBRE_RECURSO, produccion, capacidad, type Edificio,
  EXPEDICION, DESTINOS, expedicionMin, EXPEDICIONES_MAX, GENTE_EN_CASA, CARGA_GUERRERO, SALAR,
  COME_GENTE, COME_GUERRERO, VIVERES_ORILLA, MERCADER_ORO, MERCENARIOS_POR_ORO, type Destino,
  eraDe, coloniasMax, barcasMax, fogonParaColonias, COLONIA_COSTO, COLONIA_MAX, coloniaMejora, coloniaRate,
  TROCABLES, TROCABLES_DAR, truequeTasa, feriaMax, PREMIOS, PREMIO_ORO, MADERA_MONTE, type Trocable,
} from '@pleamar/shared/rules';
import { isLowTide, tideCalendar, RECURSOS, type ResourceNode } from '@pleamar/shared/world';
import { ICON } from './icons';
import { el, esc, root, duration, dateTime } from './dom';
import { nav } from '../lib/nav';
import { falta, irABuscar, proximaObra, nombreEdificio, guideHtml, premioTxt } from './guide';
import { nunaView, NUNA } from './nuna';
import { sinCofradiaHtml, cofradiaHtml, chatHtml } from './guild';
import { play, setSonido, sonidoActivo, setCerca, type Sfx } from '../lib/sfx';
import type { Premio, GuildInfo, GuildMsg } from '../lib/api';

type PanelKind = 'port' | 'cove' | 'chronicle' | 'tide' | 'building' | 'world' | 'home' | 'expeditions' | 'lairs' | 'lair' | 'guide' | 'colonies' | 'season' | 'guild' | null;

const coloniaRateTxt = (r: Parameters<typeof coloniaRate>[0], lvl: number) => coloniaRate(r, lvl);

class UI {
  onCollect: () => void = () => {};
  onGoHome: () => void = () => {};
  private hud!: HTMLElement;
  private panel!: HTMLElement;
  private toastBox!: HTMLElement;
  private collectBtn!: HTMLButtonElement;
  private open: PanelKind = null;
  private openCoveId = 0;
  private openKind: Edificio = 'almacen';
  private openLairId = 0;
  private expCount: Partial<Record<Destino, number>> = {};
  private expFocus: Destino | null = null;
  private guideShown = false;
  private nav!: HTMLElement;
  private alerts!: HTMLElement;
  private lastHud = '';
  private nearNode: ResourceNode | null = null;
  private busy = false;
  private nunaBox!: HTMLElement;
  private camBox!: HTMLElement;
  private lastNuna = '';
  private nunaKey = '';
  private prevRes: Record<string, number> | null = null;

  mount() {
    const r = root();
    r.innerHTML = '';
    this.hud = el('div', 'hud');
    this.nav = el('nav', 'nav');
    this.alerts = el('div', 'alerts');
    this.panel = el('div', 'panel hidden');
    this.toastBox = el('div', 'toasts');
    this.collectBtn = el('button', 'collect hidden', 'Recoger (E)');
    this.collectBtn.onclick = () => this.onCollect();
    this.nunaBox = el('div', 'nuna hidden');
    // acercar, alejar y centrar la cámara (además de pellizcar y arrastrar)
    this.camBox = el('div', 'cam-ctl', `<button data-zoom="in" aria-label="Acercar" title="Acercar">+</button>
      <button data-zoom="out" aria-label="Alejar" title="Alejar">−</button>
      <button data-zoom="center" aria-label="Centrar" title="Centrar">${ICON.centrar}</button>`);
    this.camBox.addEventListener('click', (e) => {
      const z = ((e.target as HTMLElement).closest('[data-zoom]') as HTMLElement | null)?.dataset.zoom;
      if (z === 'in') nav.zoom(1.25);
      else if (z === 'out') nav.zoom(0.8);
      else if (z === 'center') nav.center();
    });
    r.append(this.hud, this.alerts, this.nunaBox, this.camBox, this.nav, this.panel, this.toastBox, this.collectBtn);

    const onOpen = (e: Event) => {
      const a = (e.target as HTMLElement).closest('[data-open]') as HTMLElement | null;
      if (!a) return;
      const k = a.dataset.open as PanelKind;
      if (k === 'world') { this.close(); nav.showWorld(); return; }
      if (k === 'home') { this.close(); nav.showPort(); return; }
      if (k === 'expeditions' && a.dataset.dest) {
        // viene de «ir a buscar»: dejar elegido el destino y la gente
        const d = a.dataset.dest as Destino;
        this.expFocus = d;
        this.expCount[d] = Number(a.dataset.n) || 1;
        this.openExpeditions();
        this.panel.querySelector('.exp-card.focus')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (k === 'building' && a.dataset.b) { this.openBuilding(a.dataset.b as Edificio); return; }
      if (k === this.open) this.close();
      else if (k === 'port') this.openPort();
      else if (k === 'guide') this.openGuide();
      else if (k === 'colonies') this.openColonies();
      else if (k === 'season') this.openSeason();
      else if (k === 'guild') this.openGuild();
      else if (k === 'chronicle') this.openChronicle();
      else if (k === 'tide') this.openTide();
      else if (k === 'expeditions') this.openExpeditions();
      else if (k === 'lairs') this.openLairs();
      else if (k === 'lair') this.openLair(Number(a.dataset.lair));
    };
    this.hud.addEventListener('click', onOpen);
    this.nav.addEventListener('click', onOpen);
    this.alerts.addEventListener('click', onOpen);
    this.panel.addEventListener('click', onOpen);
    this.nunaBox.addEventListener('click', onOpen);
    // premios: de las metas (en la Guía o con Nuna) y el regalo del día
    const onClaim = (e: Event) => {
      const t = e.target as HTMLElement;
      const c = t.closest('[data-claim]') as HTMLElement | null;
      if (c) { e.stopPropagation(); this.claim(c, () => api.claimGoal(c.dataset.claim!)); return; }
      const d = t.closest('[data-daily]') as HTMLElement | null;
      if (d) { e.stopPropagation(); this.claim(d, () => api.claimDaily()); return; }
      if (t.closest('[data-nuna-min]')) { localStorage.setItem('thelive.nuna', 'min'); this.renderNuna(true); return; }
      if (t.closest('.nuna.min')) { localStorage.removeItem('thelive.nuna'); this.renderNuna(true); return; }
      if (t.closest('[data-sound]')) { setSonido(!sonidoActivo()); this.lastHud = ''; this.renderHud(); if (sonidoActivo()) play('tap'); }
    };
    this.nunaBox.addEventListener('click', onClaim, true);
    this.panel.addEventListener('click', onClaim, true);
    this.hud.addEventListener('click', onClaim, true);

    store.on(() => {
      this.renderHud();
      // no borrar lo que el jugador está escribiendo
      const a = document.activeElement;
      if (a && a.tagName === 'INPUT' && this.panel.contains(a)) return;
      if (this.open === 'port') this.renderPort();
      if (this.open === 'cove') this.renderCove();
      if (this.open === 'building') this.renderBuilding();
      if (this.open === 'expeditions') this.renderExpeditions();
      if (this.open === 'lairs') this.renderLairs();
      if (this.open === 'lair') this.renderLair();
      if (this.open === 'guide') this.renderGuide();
      if (this.open === 'colonies') this.renderColonies();
      if (this.open === 'guild') this.renderGuild();
    });
    nav.on(() => { this.renderHud(); setCerca(nav.view === 'port'); if (nav.view === 'port') this.setNearNode(null); });
    setInterval(() => { this.renderHud(); this.tickCountdowns(); this.checkDue(); }, 1000);
    this.renderHud();
  }

  // ---------- HUD ----------
  private renderHud() {
    const s = store.state;
    if (!s) return;
    if (!this.guideShown && s.port) {
      this.guideShown = true;
      // ya no se abre la guía entera: Nuna lleva los primeros pasos
      localStorage.setItem('thelive.guia', '1');
    }
    const r = store.resources();
    const now = store.serverNow();
    const low = isLowTide(now);
    const next = tideCalendar(now, 1)[0];
    const chip = (k: string, icon: string, val: string, title: string, cls = '', rk = '') =>
      `<span class="chip ${cls}" title="${esc(title)}" data-open="${k}"${rk ? ` data-r="${rk}"` : ''}>${icon}<b>${val}</b></span>`;
    const res = RECURSOS.map((k) => {
      const rate = produccion(s.cove.recurso, k, s.port.explotacion) * (r.hambre ? 0.5 : 1);
      return chip('port', ICON[k], String(r[k]), `${NOMBRE_RECURSO[k]}: +${rate}/h · máximo ${r.cap}`, r[k] >= r.cap ? 'full' : '', k);
    }).join('');
    const vivCls = r.hambre ? 'bad pulse' : r.horas < 8 ? 'warn' : '';
    const vivTitle = r.hambre ? 'Sin víveres: hay hambre' : r.net >= 0 ? `Víveres: sobran ${r.net.toFixed(1)}/h` : `Víveres: alcanzan para ${duration(r.horas * 3600e3)}`;
    const away = s.expeditions.filter((e) => e.kind === 'recoleccion').reduce((a, e) => a + e.people, 0);
    const html = `
      <div class="hud-row">
        <span class="cove-name">${esc(s.cove.name)}</span>
        <div class="chips">
          ${res}
          ${chip('colonies', ICON.madera, String(r.madera), `Madera: +${MADERA_MONTE}/h del monte. Para el Fogón, las barcas y las colonias.`, r.madera >= r.cap ? 'full' : '', 'madera')}
          ${chip('expeditions', ICON.viveres, String(r.viveres), vivTitle, vivCls, 'viveres')}
          ${chip('expeditions', ICON.gente, `${r.gente}${away ? `<small>+${away}</small>` : ''}`, `Gente en la caleta: ${r.gente} de ${r.gmax}${away ? ` · ${away} afuera` : ''}`)}
          ${chip('port', ICON.guerreros, String(s.port.guerreros), 'Guerreros', '', 'guerreros')}
          ${chip('expeditions', ICON.oro, String(r.oro), 'Oro: escaso. Sirve para obras de nivel 4 o más, mercenarios y el mercader.', 'gold', 'oro')}
          ${chip('colonies', ICON.barca, `${r.barcasLibres}<small>/${s.port.barcas ?? 0}</small>`, `${eraDe(s.port.fogon ?? 1).nombre}: ${r.barcasLibres} barcas en la caleta de ${s.port.barcas ?? 0}`)}
          ${s.season ? chip('season', ICON.trofeo, `${Math.max(0, Math.ceil((new Date(s.season.ends_at).getTime() - now) / 86400e3))}d`, `${s.season.name}: termina en ${duration(new Date(s.season.ends_at).getTime() - now)}`) : ''}
        </div>
        <button data-sound="1" class="sound" title="${sonidoActivo() ? 'Silenciar' : 'Activar el sonido'}">${sonidoActivo() ? ICON.sonido : ICON.mudo}</button>
        <button data-open="tide" class="tide ${low ? 'low' : 'high'}" title="Calendario de mareas">${low ? 'Bajamar' : 'Pleamar'}<small> · ${duration(next.at - now)}</small></button>
      </div>`;
    if (html !== this.lastHud) { this.hud.innerHTML = html; this.lastHud = html; }
    this.floatDeltas({ piedra: r.piedra, sal: r.sal, cobre: r.cobre, madera: r.madera, viveres: r.viveres, oro: r.oro, guerreros: s.port.guerreros });
    this.renderNuna();
    // los avisos van justo debajo de la barra, que puede ocupar una o dos líneas
    const abajo = window.matchMedia('(max-width: 700px), (max-height: 520px)').matches; // en el teléfono van abajo
    const top = abajo ? '' : `${Math.round(this.hud.querySelector('.hud-row')?.getBoundingClientRect().bottom ?? 44) + 8}px`;
    if (this.alerts.style.top !== top) this.alerts.style.top = top;

    // avisos y el consejo del momento
    const items: string[] = [];
    for (const pr of s.pirates) {
      items.push(`<button class="alert-item" data-open="lairs">⚠ ${pr.tipo === 'piratas' ? 'Piratas' : 'Forajidos'} de ${esc(pr.name)} vienen hacia tu caleta (unos ${pr.approx}) · llegan en ${duration(new Date(pr.arrives_at).getTime() - now)}</button>`);
    }
    if (s.incoming.length) items.push(`<button class="alert-item" data-open="port">⚠ Una partida enemiga viene hacia tu caleta</button>`);
    const tip = this.tip(r);
    if (tip && !items.length) items.push(`<button class="tip" ${tip.attrs ?? `data-open="${tip.open}"`}>${tip.text} <span>${tip.cta} ›</span></button>`);
    const alerts = items.join('');
    if (this.alerts.innerHTML !== alerts) this.alerts.innerHTML = alerts;

    const navHtml = `
      ${nav.view === 'port' ? `<button data-open="world" title="Mundo">${ICON.mundo}<span>Mundo</span></button>` : `<button data-open="home" title="Mi puerto">${ICON.puerto}<span>Mi puerto</span></button>`}
      <button data-open="expeditions" class="${this.open === 'expeditions' ? 'on' : ''}" title="Expediciones">${ICON.expedicion}<span>Expediciones</span>${(() => { const n = s.expeditions.filter((e) => e.kind === 'recoleccion' || e.kind === 'guarida').length; return n ? `<i>${n}</i>` : ''; })()}</button>
      <button data-open="colonies" class="${this.open === 'colonies' ? 'on' : ''}" title="Colonias">${ICON.colonia}<span>Colonias</span>${(() => { const n = s.expeditions.filter((e) => e.kind === 'colonia' || e.kind === 'transporte').length; return n ? `<i>${n}</i>` : ''; })()}</button>
      <button data-open="guild" class="${this.open === 'guild' ? 'on' : ''}" title="Cofradía">${ICON.cofradia}<span>Cofradía</span>${s.guild?.unread ? `<i>${s.guild.unread}</i>` : ''}</button>
      <button data-open="lairs" class="${this.open === 'lairs' || this.open === 'lair' ? 'on' : ''}" title="Guaridas">${ICON.guarida}<span>Guaridas</span>${s.pirates.length ? '<i class="red">!</i>' : ''}</button>
      <button data-open="chronicle" class="${this.open === 'chronicle' ? 'on' : ''}" title="Crónica">${ICON.cronica}<span>Crónica</span>${s.unread ? `<i>${s.unread}</i>` : ''}</button>
      <button data-open="port" class="${this.open === 'port' ? 'on' : ''}" title="Gestión">${ICON.gestion}<span>Gestión</span></button>
      <button data-open="guide" class="${this.open === 'guide' ? 'on' : ''}" title="Guía">${ICON.guia}<span>Guía</span></button>`;
    if (this.nav.innerHTML !== navHtml) this.nav.innerHTML = navHtml;
  }

  /** Números que saltan sobre la barra cuando algo sube o baja de golpe. */
  private floatDeltas(now: Record<string, number>) {
    const prev = this.prevRes;
    this.prevRes = now;
    if (!prev) return;
    for (const k of Object.keys(now)) {
      const d = now[k] - prev[k];
      if (Math.abs(d) < 3) continue; // la producción normal sube de a poco
      const c = this.hud.querySelector(`[data-r="${k}"]`);
      if (!c) continue;
      const b = c.getBoundingClientRect();
      const f = el('div', `floater ${d > 0 ? 'up' : 'down'}`, `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d))}`);
      f.style.left = `${b.left + b.width / 2}px`;
      f.style.top = `${b.bottom}px`;
      root().append(f);
      setTimeout(() => f.remove(), 1600);
    }
  }

  // ---------- Nuna: primeros pasos, premios y regalo del día ----------
  private renderNuna(force = false) {
    const s = store.state;
    if (!s?.port) return;
    const v = nunaView(s);
    // en el teléfono, con un panel abierto no hay espacio
    const tapado = !!this.open && window.matchMedia('(max-width: 1100px)').matches;
    if (!v || tapado) {
      if (!this.nunaBox.classList.contains('hidden')) this.nunaBox.classList.add('hidden');
      this.lastNuna = '';
      return;
    }
    // si hay algo nuevo que recibir, Nuna se abre sola
    if (v.important && v.key !== this.nunaKey) localStorage.removeItem('thelive.nuna');
    this.nunaKey = v.key;
    const min = localStorage.getItem('thelive.nuna') === 'min';
    const html = min
      ? `${NUNA}${v.important ? '<i class="dot">!</i>' : ''}`
      : `${NUNA}<div class="nuna-body"><b class="nuna-name">Nuna, la anciana del fogón</b>${v.html}</div>
         <button class="nuna-x" data-nuna-min="1" aria-label="Achicar">–</button>`;
    if (!force && html === this.lastNuna) return;
    this.lastNuna = html;
    this.nunaBox.className = `nuna${min ? ' min' : ''}${v.important ? ' important' : ''}`;
    this.nunaBox.innerHTML = html;
  }

  private async claim(btn: HTMLElement, fn: () => Promise<{ reward: Premio; state: GameState; day?: number }>) {
    if (this.busy) return;
    this.busy = true;
    (btn as HTMLButtonElement).disabled = true;
    const at = btn.getBoundingClientRect(); // antes de que se redibuje
    try {
      const r = await fn();
      store.set(r.state);
      play('premio');
      this.burst(at);
      this.toast(`Recibiste ${premioTxt(r.reward)}.`);
    } catch (e) {
      play('error');
      this.toast((e as Error).message, 'error');
      (btn as HTMLButtonElement).disabled = false;
    } finally {
      this.busy = false;
    }
  }

  /** Chispas doradas que salen de un botón. */
  private burst(b: DOMRect) {
    for (let i = 0; i < 18; i++) {
      const p = el('i', 'spark');
      const a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 70;
      p.style.left = `${b.left + b.width / 2}px`;
      p.style.top = `${b.top + b.height / 2}px`;
      p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
      p.style.setProperty('--dy', `${Math.sin(a) * d - 30}px`);
      root().append(p);
      setTimeout(() => p.remove(), 900);
    }
  }

  private lastDue = 0;
  /** Si volvió una expedición o llegaron piratas, pedir el estado nuevo. */
  private checkDue() {
    const s = store.state;
    if (!s) return;
    const now = store.serverNow();
    const due = s.expeditions.some((e) => new Date(e.state === 'ida' ? e.arrives_at : e.returns_at).getTime() <= now)
      || s.pirates.some((p) => new Date(p.arrives_at).getTime() <= now);
    if (due && now - this.lastDue > 8000) {
      this.lastDue = now;
      store.refresh().catch(() => {});
    }
  }

  /** Qué conviene hacer ahora: una sola sugerencia, la más urgente. */
  private tip(r: ReturnType<typeof store.resources>): { text: string; cta: string; open: string; attrs?: string } | null {
    const s = store.state!;
    const outs = s.expeditions.filter((e) => e.kind === 'recoleccion').length;
    const free = r.gente - GENTE_EN_CASA;
    if (r.hambre) return { text: 'Se acabaron los víveres: todo rinde a la mitad.', cta: 'Abastecer', open: 'expeditions' };
    if (r.horas < 8) return { text: `Los víveres alcanzan para ${duration(r.horas * 3600e3)}.`, cta: 'Mandar a pescar', open: 'expeditions' };
    // durante los primeros pasos manda Nuna: no dar dos consejos distintos
    const guiando = nunaView(s) && localStorage.getItem('thelive.nuna') !== 'min';
    if (!guiando && !s.queue.some((q) => q.kind === 'edificio')) {
      // los obreros están libres: decir qué obra sigue y qué falta para pagarla
      const o = proximaObra(s, r);
      if (o && !o.falta) return { text: `Los obreros están libres: ya puedes subir ${nombreEdificio(s, o.b)} a nivel ${o.level}.`, cta: 'Construir', open: 'building', attrs: `data-open="building" data-b="${o.b}"` };
      if (o?.falta) {
        const go = o.falta.dest && outs < EXPEDICIONES_MAX;
        return {
          text: `Para subir ${nombreEdificio(s, o.b)} a nivel ${o.level} te faltan ${o.falta.lista}.`,
          cta: o.falta.noCabe ? 'Subir el almacén' : go ? 'Ir a buscar' : 'Ver la guía', open: 'guide',
          attrs: o.falta.noCabe || go ? irABuscar(o.falta) : 'data-open="guide"',
        };
      }
    }
    if (free >= 3 && outs < EXPEDICIONES_MAX) return { text: `${free} personas sin tarea en la caleta.`, cta: 'Mandar de expedición', open: 'expeditions' };
    return null;
  }

  private tickCountdowns() {
    if (this.open === 'building') {
      const now = store.serverNow();
      const items = store.state?.queue.filter((q) => q.building === this.openKind) ?? [];
      this.panel.querySelectorAll<HTMLElement>('.works .bar i').forEach((bar, i) => {
        const q = items.filter((x) => new Date(x.starts_at).getTime() <= now)[i];
        if (!q) return;
        const st = new Date(q.starts_at).getTime(), fi = new Date(q.finishes_at).getTime();
        bar.style.width = `${Math.max(0, Math.min(100, ((now - st) / (fi - st)) * 100)).toFixed(1)}%`;
      });
    }
    const now = store.serverNow();
    this.panel.querySelectorAll<HTMLElement>('.bar i[data-from]').forEach((b) => {
      const st = Number(b.dataset.from), fi = Number(b.dataset.to);
      b.style.width = `${Math.max(0, Math.min(100, ((now - st) / (fi - st)) * 100)).toFixed(1)}%`;
    });
    this.panel.querySelectorAll<HTMLElement>('[data-until]').forEach((e) => {
      e.textContent = duration(Number(e.dataset.until) - store.serverNow());
    });
  }

  private show(kind: PanelKind, html: string) {
    this.open = kind;
    this.panel.innerHTML = `<button class="close" aria-label="Cerrar">×</button>${html}`;
    this.panel.classList.remove('hidden');
    this.alerts.classList.add('under');
    this.camBox.classList.add('under');
    (this.panel.querySelector('.close') as HTMLElement).onclick = () => this.close();
    this.tickCountdowns();
    this.renderHud();
  }

  close() {
    this.open = null;
    this.expFocus = null;
    this.panel.classList.add('hidden');
    this.alerts.classList.remove('under');
    this.camBox.classList.remove('under');
    this.renderHud();
  }

  toast(msg: string, kind: 'info' | 'error' = 'info') {
    const t = el('div', `toast ${kind}`, esc(msg));
    this.toastBox.append(t);
    setTimeout(() => t.remove(), 5000);
  }

  private async act(fn: () => Promise<GameState | void>, ok?: string, sfx?: Sfx) {
    if (this.busy) return;
    this.busy = true;
    try {
      const s = await fn();
      if (s) store.set(s);
      if (ok) this.toast(ok);
      if (sfx) play(sfx);
      store.refreshWorld();
    } catch (e) {
      play('error');
      this.toast((e as Error).message, 'error');
    } finally {
      this.busy = false;
    }
  }

  // ---------- Cofradía ----------
  private guildList: GuildInfo[] | null = null;
  private chat: GuildMsg[] = [];
  private chatFor = 0;
  private chatPoll = 0;
  private sendTo: number | null = null;
  private sendRes = 'piedra';
  private sendN = 100;

  openGuild() {
    this.open = 'guild';
    this.guildList = null;
    this.renderGuild();
    this.loadGuild();
    clearInterval(this.chatPoll);
    // mientras el panel esté abierto, el chat se actualiza solo
    this.chatPoll = window.setInterval(() => {
      if (this.open !== 'guild') { clearInterval(this.chatPoll); return; }
      if (store.state?.guild && !document.hidden) this.pullChat().catch(() => {});
    }, 6000);
  }

  private async loadGuild() {
    const s = store.state!;
    try {
      if (s.guild) {
        if (this.chatFor !== s.guild.id) { this.chat = []; this.chatFor = s.guild.id; }
        await this.pullChat(true);
      } else {
        this.guildList = await api.guilds();
        if (this.open === 'guild') this.renderGuild();
      }
    } catch (e) { this.toast((e as Error).message, 'error'); }
  }

  private pulling = false;
  private async pullChat(force = false) {
    if (this.pulling) return;
    this.pulling = true;
    const last = this.chat.length ? this.chat[this.chat.length - 1].id : 0;
    const nuevos = await api.guildChat(last).finally(() => { this.pulling = false; });
    if (!nuevos.length) return;
    if (last && nuevos.some((m) => !m.mine)) play('tap');
    this.chat = [...this.chat, ...nuevos].slice(-80);
    this.paintChat(force);
    // ya se leyó: que se apague la burbuja de la barra
    if (store.state?.guild?.unread) store.refresh().catch(() => {});
  }

  private paintChat(force = false) {
    const box = this.panel.querySelector<HTMLElement>('#chat');
    if (!box) return;
    const abajo = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = chatHtml(this.chat);
    if (force || abajo || !box.dataset.ready) { box.scrollTop = box.scrollHeight; box.dataset.ready = '1'; }
  }

  private renderGuild() {
    const s = store.state!;
    if (!s.guild) {
      this.show('guild', sinCofradiaHtml(this.guildList));
      this.panel.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) => {
        b.onclick = () => this.act(() => api.joinGuild(Number(b.dataset.join)), 'Te uniste a la cofradía.', 'premio').then(() => this.openGuild());
      });
      const c = this.panel.querySelector('#g-create') as HTMLButtonElement | null;
      if (c) c.onclick = () => {
        const name = (this.panel.querySelector('#g-name') as HTMLInputElement).value;
        const tag = (this.panel.querySelector('#g-tag') as HTMLInputElement).value;
        this.act(() => api.createGuild(name, tag), 'Fundaste la cofradía.', 'premio').then(() => { if (store.state?.guild) this.openGuild(); });
      };
      return;
    }
    if (this.chatFor !== s.guild.id) { this.chat = []; this.chatFor = s.guild.id; this.pullChat().catch(() => {}); }
    this.show('guild', cofradiaHtml(s, this.chat, this.sendTo, this.sendRes, this.sendN));
    this.paintChat();
    const say = this.panel.querySelector('#say') as HTMLInputElement;
    const decir = async () => {
      const body = say.value.trim();
      if (!body) return;
      say.value = '';
      try {
        this.chat = await api.guildSay(body);
        this.paintChat();
        const box = this.panel.querySelector('#chat'); if (box) box.scrollTop = box.scrollHeight;
      } catch (e) { say.value = body; this.toast((e as Error).message, 'error'); }
    };
    (this.panel.querySelector('#say-go') as HTMLButtonElement).onclick = decir;
    say.onkeydown = (e) => { if (e.key === 'Enter') decir(); };
    this.panel.querySelectorAll<HTMLButtonElement>('[data-send-to]').forEach((b) => {
      b.onclick = () => { const to = Number(b.dataset.sendTo); this.sendTo = this.sendTo === to ? null : to; this.renderGuild(); };
    });
    const go = this.panel.querySelector('#snd-go') as HTMLButtonElement | null;
    if (go && this.sendTo) go.onclick = () => {
      this.sendRes = (this.panel.querySelector('#snd-r') as HTMLSelectElement).value;
      this.sendN = Number((this.panel.querySelector('#snd-n') as HTMLInputElement).value);
      const to = this.sendTo!;
      this.act(() => api.guildSend(to, this.sendRes, this.sendN), 'La balsa salió con tu envío.', 'zarpar').then(() => this.pullChat(true));
    };
    this.panel.querySelectorAll<HTMLButtonElement>('[data-kick]').forEach((b) => {
      b.onclick = () => { if (confirm(`¿Expulsar a ${b.dataset.name} de la cofradía?`)) this.act(() => api.kickMember(Number(b.dataset.kick))).then(() => this.pullChat(true)); };
    });
    const motto = this.panel.querySelector('#motto-go') as HTMLButtonElement | null;
    if (motto) motto.onclick = () => this.act(() => api.setMotto((this.panel.querySelector('#motto') as HTMLInputElement).value), 'Lema guardado.');
    (this.panel.querySelector('#g-leave') as HTMLButtonElement).onclick = () => {
      if (confirm('¿Dejar la cofradía?')) this.act(() => api.leaveGuild(), 'Dejaste la cofradía.').then(() => { this.chat = []; this.chatFor = 0; this.openGuild(); });
    };
  }

  // ---------- Colonias, barcas y feria ----------
  private boatsN = 1;
  private trade: { dar: Trocable | null; n: number; recibir: Trocable } = { dar: null, n: 50, recibir: 'madera' };

  openColonies() { this.open = 'colonies'; this.renderColonies(); }

  private renderColonies() {
    const s = store.state!;
    const p = s.port;
    const r = store.resources();
    const era = eraDe(p.fogon);
    const libres = r.barcasLibres;
    const carga = era.carga;
    const maxCol = coloniasMax(p.fogon);
    const usadas = s.colonies.length + s.expeditions.filter((e) => e.kind === 'colonia' && e.state === 'ida').length;
    const now = store.serverNow();
    const fetched = new Date(s.now).getTime();
    const nombre = (k: string) => (k === 'viveres' ? 'víveres' : k);

    // flota
    const caben = barcasMax(p.fogon) - p.barcas;
    const n = Math.max(1, Math.min(this.boatsN, Math.max(1, caben)));
    this.boatsN = n;
    const bc = { madera: era.costo.madera * n, cobre: era.costo.cobre * n, sal: era.costo.sal * n };
    const canBoat = caben >= 1 && r.madera >= bc.madera && r.cobre >= bc.cobre && r.sal >= bc.sal;
    const bcTxt = [`${bc.madera} madera`, bc.cobre ? `${bc.cobre} cobre` : '', bc.sal ? `${bc.sal} sal` : ''].filter(Boolean).join(' · ');

    // mis colonias
    const mine = s.colonies.map((c) => {
      const site = s.sites.find((x) => x.id === c.site_id)!;
      const stock = Math.floor(Math.max(c.stock, Math.min(c.cap, c.stock + c.rate * (now - fetched) / 3600e3)));
      const boats = Math.min(libres, Math.max(1, Math.ceil(stock / carga)));
      const trae = Math.min(stock, boats * carga);
      const next = c.level + 1;
      const m = next <= COLONIA_MAX ? coloniaMejora(next) : null;
      const canUp = !!m && r.madera >= m.madera && r.piedra >= m.piedra && r.cobre >= m.cobre && r.oro >= m.oro;
      return `<div class="exp-card">
        <div class="exp-head">${ICON[site.recurso]}<div><b>${esc(site.name)}</b><small>Nivel ${c.level} · ${site.island ? 'isla' : 'tierra adentro'} · +${c.rate} ${nombre(site.recurso)}/h · ${duration(site.sail_secs * 1000)} de viaje</small></div></div>
        <div class="bar"><i style="width:${Math.min(100, (stock / c.cap) * 100).toFixed(1)}%"></i></div>
        <small class="muted">${stock} de ${c.cap} listos para traer</small>
        <div class="exp-actions">
          <button class="send" data-ship="${c.id}" data-boats="${boats}" ${stock >= 1 && libres ? '' : 'disabled'}>${libres ? `Traer ${trae} con ${boats} ${boats === 1 ? era.barca : era.barcas}` : 'No hay barcas en la caleta'}</button>
        </div>
        ${m ? `<div class="row"><small>Nivel ${next}: ${m.madera} madera · ${m.piedra} piedra · ${m.cobre} cobre${m.oro ? ` · ${m.oro} oro` : ''} → +${coloniaRateTxt(site.recurso, next)}/h</small>
          <button class="ghost" data-upcol="${c.id}" ${canUp ? '' : 'disabled'}>Mejorar</button></div>` : '<small class="muted">Nivel máximo.</small>'}
      </div>`;
    }).join('');

    // viajes en curso
    const viajes = s.expeditions.filter((e) => e.kind === 'colonia' || e.kind === 'transporte').map((e) => {
      const site = s.sites.find((x) => x.id === e.site_id);
      const lugar = esc(site?.name ?? 'el yacimiento');
      if (e.kind === 'colonia' && e.state === 'ida') return `<li>${e.people} colonos navegan a ${lugar} · llegan en <span data-until="${new Date(e.arrives_at).getTime()}"></span>${this.progress(e.departs_at, e.arrives_at)}</li>`;
      if (e.kind === 'colonia') return `<li>La ${era.barca} vuelve de ${lugar} · en <span data-until="${new Date(e.returns_at).getTime()}"></span>${this.progress(e.arrives_at, e.returns_at)}</li>`;
      return `<li>${e.boats === 1 ? `Una ${era.barca} trae` : `${e.boats} ${era.barcas} traen`} ${lootText(e.loot) || 'carga'} de ${lugar} · llegan en <span data-until="${new Date(e.returns_at).getTime()}"></span>${this.progress(e.departs_at, e.returns_at)}</li>`;
    }).join('');

    // yacimientos
    const k = COLONIA_COSTO;
    const faltaFundar = [
      r.madera < k.madera ? `${k.madera - r.madera} madera` : '', r.piedra < k.piedra ? `${k.piedra - r.piedra} piedra` : '',
      r.sal < k.sal ? `${k.sal - r.sal} sal` : '', r.viveres < k.viveres ? `${k.viveres - r.viveres} víveres` : '',
      r.gente - GENTE_EN_CASA < k.colonos ? `${k.colonos - (r.gente - GENTE_EN_CASA)} personas` : '', libres < 1 ? 'una barca libre' : '',
    ].filter(Boolean);
    const sites = s.sites.map((site) => {
      const yo = s.colonies.some((c) => c.site_id === site.id) || s.expeditions.some((e) => e.kind === 'colonia' && e.state === 'ida' && e.site_id === site.id);
      const lleno = site.colonos.length >= site.slots;
      const btn = yo ? '<small class="gold">Tu colonia</small>'
        : lleno ? '<small class="muted">Sin sitio</small>'
        : usadas >= maxCol ? `<button class="ghost" data-open="building" data-b="fogon">Fogón ${fogonParaColonias(usadas + 1)}</button>`
        : `<button data-found="${site.id}" ${faltaFundar.length ? 'disabled' : ''}>Fundar</button>`;
      return `<div class="row site-row"><div><b>${ICON[site.recurso]} ${esc(site.name)}</b>
        <small>${nombre(site.recurso)} · ${site.island ? 'isla' : 'tierra adentro'} · ${duration(site.sail_secs * 1000)} de viaje · ${site.colonos.length}/${site.slots} caletas${site.colonos.length ? `: ${site.colonos.map(esc).join(', ')}` : ''}</small></div>${btn}</div>`;
    }).join('');

    // feria
    const principal = s.cove.recurso;
    const dar = this.trade.dar && TROCABLES_DAR.includes(this.trade.dar) ? this.trade.dar : principal;
    const recibir = this.trade.recibir === dar ? (dar === 'madera' ? 'piedra' : 'madera') : this.trade.recibir;
    const tasa = truequeTasa(dar, recibir, principal);
    const opts = (sel: Trocable, list: Trocable[]) => list.map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${nombre(t)} (${r[t]})</option>`).join('');
    const feria = s.feria ?? { max: feriaMax(p.fogon), usado: 0 };
    const feriaQueda = Math.max(0, feria.max - feria.usado);

    this.show('colonies', `
      <h2>Colonias y barcas</h2>
      <p class="muted">Tu caleta tiene su veta, pero no tiene de todo. Funda colonias en otros lugares, cada uno con la suya, y trae la carga en barcas.</p>
      <div class="stats">
        <span>${ICON.barca}<b>${libres}</b> ${era.barcas} en la caleta <small>de ${p.barcas} · caben ${barcasMax(p.fogon)} · cada una carga ${carga}</small></span>
        <span>${ICON.colonia}<b>${s.colonies.length}</b> colonia${s.colonies.length === 1 ? '' : 's'} <small>de ${maxCol} que permite el Fogón ${p.fogon}</small></span>
      </div>
      <p class="banner">${ICON.fogon} <b>${era.nombre}</b>. ${maxCol === 0 ? `Con el Fogón en nivel ${fogonParaColonias(1)} podrás fundar tu primera colonia.` : usadas >= maxCol && maxCol < 3 ? `Para otra colonia sube el Fogón a nivel ${fogonParaColonias(maxCol + 1)}.` : ''}</p>
      ${mine ? `<h3>Tus colonias</h3><div class="exp-grid">${mine}</div>` : ''}
      ${viajes ? `<h3>En el mar</h3><ul class="works">${viajes}</ul>` : ''}
      <h3>Hacer ${era.barcas}</h3>
      <div class="row"><div><small>Cada ${era.barca} cuesta ${[`${era.costo.madera} madera`, era.costo.cobre ? `${era.costo.cobre} cobre` : '', era.costo.sal ? `${era.costo.sal} sal` : ''].filter(Boolean).join(', ')}. Sirve para fundar colonias y traer su carga.</small></div>
        <span><span class="stepper"><button data-bstep="-1" ${n <= 1 ? 'disabled' : ''}>−</button><output>${n}</output><button data-bstep="1" ${n >= caben ? 'disabled' : ''}>+</button></span>
        <button id="boats" ${canBoat ? '' : 'disabled'}>${caben < 1 ? 'No caben más' : `Hacer (${bcTxt})`}</button></span></div>
      <h3>Yacimientos</h3>
      <p class="muted small">Fundar cuesta ${k.madera} madera, ${k.piedra} piedra, ${k.sal} sal, ${k.viveres} víveres y ${k.colonos} colonos, que viajan en una barca (la barca vuelve).
        ${faltaFundar.length && usadas < maxCol ? `<br><span class="need">Te falta: ${faltaFundar.join(', ')}.</span>` : ''}</p>
      ${sites}
      <h3>Feria: trueque</h3>
      <p class="muted">Para salir de un apuro: cambia lo que te sobra por lo que te falta. Cada cosa vale según lo que cuesta juntarla
        (el cobre vale el doble que la piedra o la sal, la madera un cuarto más) y los mercaderes se quedan con una comisión:
        20% si das ${principal}, lo que produce tu caleta, y 50% si das otra cosa. Los víveres se compran, pero no se venden.
        <b>Ir a buscar siempre rinde más que cambiar.</b></p>
      <p class="small">Hoy la feria te acepta <b>${feriaQueda}</b> más, de ${feria.max} al día (crece con el Fogón).</p>
      <div class="barter">
        <label>Doy <input type="number" id="t-n" min="10" step="10" value="${this.trade.n}"></label>
        <select id="t-dar">${opts(dar, TROCABLES_DAR)}</select>
        <label>por</label>
        <select id="t-rec">${opts(recibir, TROCABLES)}</select>
        <output id="t-out">→ recibes ${Math.floor(this.trade.n * tasa)}</output>
        <button id="t-go" ${feriaQueda < 10 ? 'disabled' : ''}>Cambiar</button>
      </div>`);

    this.panel.querySelectorAll<HTMLButtonElement>('[data-ship]').forEach((b) => {
      b.onclick = () => {
        localStorage.setItem('thelive.carga', '1');
        this.act(() => api.shipCargo(Number(b.dataset.ship), Number(b.dataset.boats)), 'Las barcas zarparon a buscar la carga.', 'zarpar');
      };
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-upcol]').forEach((b) => {
      b.onclick = () => this.act(() => api.upgradeColony(Number(b.dataset.upcol)), 'La colonia creció.');
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-found]').forEach((b) => {
      b.onclick = () => this.act(() => api.foundColony(Number(b.dataset.found)), 'Los colonos zarparon.', 'zarpar');
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-bstep]').forEach((b) => {
      b.onclick = () => { this.boatsN += Number(b.dataset.bstep); this.renderColonies(); };
    });
    (this.panel.querySelector('#boats') as HTMLButtonElement).onclick = () =>
      this.act(() => api.buildBoats(this.boatsN), `Los carpinteros terminaron ${this.boatsN === 1 ? `una ${era.barca}` : `${this.boatsN} ${era.barcas}`}.`);
    const q = <T extends HTMLElement>(id: string) => this.panel.querySelector(id) as T;
    const upd = () => {
      this.trade.n = Math.max(10, Math.floor(Number(q<HTMLInputElement>('#t-n').value) / 10) * 10 || 10);
      this.trade.dar = q<HTMLSelectElement>('#t-dar').value as Trocable;
      this.trade.recibir = q<HTMLSelectElement>('#t-rec').value as Trocable;
      q<HTMLOutputElement>('#t-out').textContent = this.trade.dar === this.trade.recibir ? 'elige otra cosa'
        : `→ recibes ${Math.floor(this.trade.n * truequeTasa(this.trade.dar, this.trade.recibir, principal))}`;
    };
    q<HTMLInputElement>('#t-n').oninput = upd;
    q<HTMLSelectElement>('#t-dar').onchange = upd;
    q<HTMLSelectElement>('#t-rec').onchange = upd;
    q<HTMLButtonElement>('#t-go').onclick = () => {
      upd();
      const t = this.trade;
      const recibe = Math.floor(t.n * truequeTasa(t.dar!, t.recibir, principal));
      this.act(() => api.barter(t.dar!, t.n, t.recibir), `Cambiaste ${t.n} de ${nombre(t.dar!)} por ${recibe} de ${nombre(t.recibir)}.`);
    };
  }

  // ---------- Temporada ----------
  async openSeason() {
    this.show('season', `<h2>${ICON.trofeo} Temporada</h2><p class="muted">Cargando el ranking…</p>`);
    try {
      const k = await api.ranking();
      if (this.open !== 'season') return;
      const ends = new Date(k.season.ends_at).getTime();
      const rows = k.top.map((x) => `<tr class="${x.me ? 'me' : ''}"><td>${x.place}°</td><td><b>${esc(x.name)}</b><small>${esc(x.cove)}</small></td><td>${x.score}</td></tr>`).join('');
      const winners = k.winners.length
        ? `<ul>${k.winners.map((w) => `<li><b>${esc(w.season)}</b> · ${w.place}° ${esc(w.name)} de ${esc(w.cove)} — <span class="gold">${esc(w.prize)}</span></li>`).join('')}</ul>`
        : '<p class="muted">Todavía no termina ninguna temporada: los primeros campeones serán de esta.</p>';
      this.show('season', `
        <h2>${ICON.trofeo} ${esc(k.season.name)}</h2>
        <p>Termina el <b>${new Date(ends).toLocaleString('es', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b> · quedan <b><span data-until="${ends}"></span></b>.</p>
        <p class="muted">Cada temporada dura 4 meses: hay tres al año. Al terminar, las tres caletas con más puntaje se llevan un título y oro para empezar la siguiente, y la costa vuelve a empezar desde cero.</p>
        <div class="podium">${PREMIOS.map((pr, i) => `<div><b>${i + 1}°</b><span>${pr}</span><small>+${PREMIO_ORO[i]} oro en la próxima</small></div>`).join('')}</div>
        <h3>Ranking</h3>
        <table class="ranking"><thead><tr><th>#</th><th>Caleta</th><th>Puntaje</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="muted small">El puntaje suma los niveles de tus edificios y del Fogón, 2 por cada nivel de tus colonias y 1 por cada 10 guerreros.</p>
        <h3>Campeones</h3>${winners}`);
    } catch (e) {
      this.show('season', `<h2>Temporada</h2><p class="bad">${esc((e as Error).message)}</p>`);
    }
  }

  // ---------- Guía ----------
  openGuide() { this.open = 'guide'; this.renderGuide(); }
  private renderGuide() { this.show('guide', guideHtml(store.state!, store.resources())); }

  // ---------- Mi puerto ----------
  openPort() { this.open = 'port'; this.renderPort(); }

  private renderPort() {
    const s = store.state!;
    const p = s.port;
    const r = store.resources();
    const now = store.serverNow();
    const protectedMs = p.protected_until ? new Date(p.protected_until).getTime() - now : 0;

    const buildings = EDIFICIOS.map((b) => {
      const lvl = p[b];
      const queued = s.queue.filter((q) => q.building === b).length;
      const next = lvl + queued + 1;
      const info = EDIFICIO_INFO[b];
      const name = b === 'explotacion' ? `${info.nombre} (${s.cove.recurso})` : info.nombre;
      if (next > MAX_LEVEL) return `<div class="row"><div><b>${name}</b> nivel ${lvl}<small>${info.desc}</small></div><span>máximo</span></div>`;
      const c = buildCost(b, next);
      const tope = b !== 'fogon' && next > p.fogon;
      const can = !tope && r.piedra >= c.piedra && r.sal >= c.sal && r.cobre >= c.cobre && r.oro >= c.oro && r.madera >= c.madera;
      const f = can || tope ? null : falta(s, r, c);
      return `<div class="row">
        <div><b>${name}</b> nivel ${lvl}${b === 'muralla' && p.muralla_danada ? ' <em class="bad">dañada</em>' : ''}
          <small>${info.desc}</small>
          <small class="cost">Nivel ${next}: ${c.piedra} piedra · ${c.sal} sal · ${c.cobre} cobre${c.madera ? ` · ${c.madera} madera` : ''}${c.oro ? ` · <span class="${r.oro >= c.oro ? 'gold' : 'bad'}">${c.oro} oro</span>` : ''} · ${duration(c.secs * 1000)}</small>
          ${tope ? `<small class="need">Primero sube el Fogón a nivel ${next}</small>` : f ? `<small class="need">Faltan ${f.lista}${f.noCabe ? ' · no cabe en el almacén' : ''}</small>` : ''}</div>
        ${can ? `<button data-build="${b}">Construir</button>` : tope ? `<button class="ghost" data-open="building" data-b="fogon">Fogón</button>` : f ? `<button class="ghost" ${irABuscar(f)}>${f.noCabe ? 'Almacén' : 'Ir a buscar'}</button>` : `<button disabled>Construir</button>`}
      </div>`;
    }).join('');

    const queue = s.queue.length
      ? s.queue.map((q) => `<li>${q.kind === 'edificio' ? `${EDIFICIO_INFO[q.building as Edificio].nombre} → nivel ${q.target_level}` : `${q.amount} guerreros`}
          · <span data-until="${new Date(q.finishes_at).getTime()}"></span></li>`).join('')
      : '<li class="muted">Nada en construcción.</li>';

    const marches = s.marches.map((m) => {
      const name = store.cove(m.target_cove)?.name ?? 'caleta';
      return m.state === 'ida'
        ? `<li>${m.troops} guerreros hacia ${esc(name)} · llegan en <span data-until="${new Date(m.arrives_at).getTime()}"></span></li>`
        : `<li>${m.survivors} guerreros vuelven de ${esc(name)} · en <span data-until="${new Date(m.returns_at!).getTime()}"></span></li>`;
    }).join('');
    const incoming = s.incoming.map((m) => `<li class="bad">El vigía ve una partida de ${esc(store.cove(m.from_cove)?.owner ?? '¿?')}: llega en <span data-until="${new Date(m.arrives_at).getTime()}"></span></li>`).join('');

    const maxTrain = Math.max(0, Math.min(50, Math.floor(r.sal / GUERRERO_COSTO.sal), Math.floor(r.cobre / GUERRERO_COSTO.cobre)));

    this.show('port', `
      <h2>Gestión de ${esc(s.cove.name)}</h2>
      <p class="muted">Bodega protegida: ${bodega(p.almacen)} de cada recurso.
        ${protectedMs > 0 ? `Puerto protegido por <span data-until="${new Date(p.protected_until!).getTime()}"></span>.` : ''}</p>
      ${incoming || marches ? `<h3>Partidas</h3><ul>${incoming}${marches}</ul>` : ''}
      <h3>Edificios</h3>${buildings}
      <h3>En construcción</h3><ul>${queue}</ul>
      <h3>Guerreros: ${p.guerreros}</h3>
      <div class="row"><div><small>Cada guerrero cuesta ${GUERRERO_COSTO.sal} sal y ${GUERRERO_COSTO.cobre} cobre, y tarda ${Math.round(GUERRERO_SEGS / p.campamento / 60)} min en entrenar.</small></div>
        <span><input type="number" id="train-n" min="1" max="50" value="${Math.max(1, Math.min(10, maxTrain))}"> <button id="train" ${maxTrain ? '' : 'disabled'}>Entrenar</button></span></div>
      <h3>Órdenes permanentes</h3>
      <p class="muted">Se cumplen aunque no estés conectado.</p>
      <form id="orders" class="orders">
        <label>Si atacan con <input type="number" id="o-umbral" min="0" value="${p.orden_umbral}"> guerreros o menos, defiendan; si son más, escondan la carga en la bodega y evacuen.</label>
        <label><input type="checkbox" id="o-vender" ${p.orden_vender ? 'checked' : ''}> Vender lo que pase del 80% del almacén al mercader (piedra ${s.market.piedra} · cobre ${s.market.cobre} sal por unidad).</label>
        <label><input type="checkbox" id="o-reconstruir" ${p.orden_reconstruir ? 'checked' : ''}> Reconstruir la muralla si la dañan.</label>
        <button type="submit">Guardar órdenes</button>
      </form>
      ${p.muralla_danada ? `<button id="repair">Reparar la muralla ahora (${40 * p.muralla} piedra)</button>` : ''}
      <h3>Avisos por correo</h3>
      <label class="orders"><span><input type="checkbox" id="notify" ${s.player?.notify_email !== false ? 'checked' : ''}>
        Avísame si viene una partida hacia mi caleta o si me asaltan.</span></label>
      <p><button id="home" class="link">Volver caminando a la caleta</button></p>
    `);

    this.panel.querySelectorAll<HTMLButtonElement>('[data-build]').forEach((b) => {
      b.onclick = () => this.act(() => api.build(b.dataset.build as Edificio), 'Construcción en marcha.', 'obra');
    });
    (this.panel.querySelector('#train') as HTMLButtonElement).onclick = () => {
      const n = Number((this.panel.querySelector('#train-n') as HTMLInputElement).value);
      this.act(() => api.train(n), `Entrenando ${n} guerreros.`);
    };
    (this.panel.querySelector('#orders') as HTMLFormElement).onsubmit = (e) => {
      e.preventDefault();
      const q = (id: string) => this.panel.querySelector(id) as HTMLInputElement;
      this.act(() => api.setOrders(Number(q('#o-umbral').value), q('#o-vender').checked, q('#o-reconstruir').checked), 'Órdenes guardadas.');
      (document.activeElement as HTMLElement)?.blur();
    };
    const repair = this.panel.querySelector('#repair') as HTMLButtonElement | null;
    if (repair) repair.onclick = () => this.act(() => api.repairWall(), 'Muralla reparada.');
    const notify = this.panel.querySelector('#notify') as HTMLInputElement;
    notify.onchange = () => this.act(() => api.setNotifyEmail(notify.checked), notify.checked ? 'Avisos encendidos.' : 'Avisos apagados.');
    (this.panel.querySelector('#home') as HTMLButtonElement).onclick = () => { this.onGoHome(); this.close(); };
  }

  // ---------- Un edificio (desde la vista del puerto) ----------
  openBuilding(kind: Edificio) { this.openKind = kind; this.open = 'building'; this.renderBuilding(); }

  private effect(kind: Edificio, lvl: number): string {
    const s = store.state!;
    if (lvl <= 0) return 'Sin construir';
    switch (kind) {
      case 'explotacion': return `Produce ${produccion(s.cove.recurso, s.cove.recurso, lvl)} de ${s.cove.recurso} por hora`;
      case 'almacen': return `Guarda ${capacidad(lvl)} de cada recurso; ${bodega(lvl)} a salvo en la bodega`;
      case 'muralla': return `+${15 * lvl}% de defensa`;
      case 'fogon': return `${eraDe(lvl).nombre} · hasta ${coloniasMax(lvl)} colonia${coloniasMax(lvl) === 1 ? '' : 's'} · ${barcasMax(lvl)} barcas · los edificios llegan al nivel ${lvl}`;
      case 'campamento': return `Un guerrero se entrena en ${Math.round(GUERRERO_SEGS / lvl / 60 * 10) / 10} min`;
    }
  }

  private renderBuilding() {
    const s = store.state!;
    const p = s.port;
    const kind = this.openKind;
    const info = EDIFICIO_INFO[kind];
    const lvl = p[kind];
    const r = store.resources();
    const now = store.serverNow();
    const mine = s.queue.filter((q) => q.building === kind);
    const next = lvl + mine.length + 1;
    const title = kind === 'explotacion'
      ? ({ piedra: 'Cantera', sal: 'Salinas', cobre: 'Mina de cobre' } as const)[s.cove.recurso]
      : info.nombre;
    const progress = mine.map((q) => {
      const st = new Date(q.starts_at).getTime(), fi = new Date(q.finishes_at).getTime();
      const pct = Math.max(0, Math.min(100, ((now - st) / (fi - st)) * 100));
      return st > now
        ? `<li>Nivel ${q.target_level}: en cola, empieza en <span data-until="${st}"></span></li>`
        : `<li>Construyendo el nivel ${q.target_level} · termina en <span data-until="${fi}"></span>
            <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div></li>`;
    }).join('');
    const queueFull = s.queue.filter((q) => q.kind === 'edificio').length >= 3;
    let build = '<p class="muted">Nivel máximo alcanzado.</p>';
    if (next <= MAX_LEVEL) {
      const c = buildCost(kind, next);
      const cost = (['piedra', 'sal', 'cobre', 'madera', 'oro'] as const).filter((k) => c[k] > 0)
        .map((k) => `<span class="${r[k] >= c[k] ? (k === 'oro' ? 'gold' : '') : 'bad'}">${c[k]} ${k}</span>`).join(' · ');
      const tope = kind !== 'fogon' && next > p.fogon;
      const can = !tope && r.piedra >= c.piedra && r.sal >= c.sal && r.cobre >= c.cobre && r.oro >= c.oro && r.madera >= c.madera && !queueFull;
      const f = tope ? null : falta(s, r, c);
      build = `
        <h3>${lvl + mine.length === 0 ? 'Construir' : `Mejorar a nivel ${next}`}</h3>
        <p>${this.effect(kind, next)}</p>
        <p class="cost-line">Costo: ${cost}<br><span class="muted">Tiempo: ${duration(c.secs * 1000)}${mine.length ? ' (después de lo que ya está en cola)' : ''}</span></p>
        ${tope ? `<div class="need-box"><p>Ningún edificio puede pasar al Fogón, que está en nivel ${p.fogon}. Súbelo primero.</p>
          <button class="primary-wide" data-open="building" data-b="fogon">Ir a la Casa del Fogón</button></div>` : ''}
        ${tope ? '' : f ? `<div class="need-box"><p>Te faltan <b>${f.lista}</b>. ${f.consejo}</p>
          <button class="primary-wide" ${irABuscar(f)}>${f.noCabe ? 'Ver el almacén' : f.dest ? 'Ir a buscarlo' : 'Ver guaridas'}</button></div>`
        : `<button id="b-build" class="primary-wide" ${can ? '' : 'disabled'}>${lvl + mine.length === 0 ? 'Construir' : 'Mejorar'}</button>`}
        ${queueFull ? '<p class="muted">La cola de obras está llena (3 como máximo).</p>' : ''}`;
    }
    let extra = '';
    if (kind === 'campamento') {
      const maxTrain = Math.max(0, Math.min(50, Math.floor(r.sal / GUERRERO_COSTO.sal), Math.floor(r.cobre / GUERRERO_COSTO.cobre)));
      const training = s.queue.filter((q) => q.kind === 'guerreros').map((q) =>
        `<li>${q.amount} guerreros · listos en <span data-until="${new Date(q.finishes_at).getTime()}"></span></li>`).join('');
      extra = `<h3>Guerreros: ${p.guerreros}</h3>${training ? `<ul>${training}</ul>` : ''}
        <p class="muted">Cada uno cuesta ${GUERRERO_COSTO.sal} sal y ${GUERRERO_COSTO.cobre} cobre.</p>
        <div class="row"><span><input type="number" id="b-train-n" min="1" max="50" value="${Math.max(1, Math.min(10, maxTrain))}"> guerreros</span>
        <button id="b-train" ${maxTrain ? '' : 'disabled'}>Entrenar</button></div>
        ${this.mercHtml()}`;
    }
    if (kind === 'fogon') {
      const era = eraDe(lvl);
      extra = `<h3>Lo que da el Fogón</h3>
        <ul>
          <li><b>${era.nombre}</b>: cada ${era.barca} carga ${era.carga}. ${lvl < 7 ? `Con el Fogón en ${lvl < 4 ? 4 : 7} llega la ${eraDe(lvl < 4 ? 4 : 7).nombre.toLowerCase()} (${eraDe(lvl < 4 ? 4 : 7).carga} por barca).` : 'Es la última era.'}</li>
          <li>Colonias: <b>${coloniasMax(lvl)}</b>${coloniasMax(lvl) < 3 ? ` · la siguiente con el Fogón en ${fogonParaColonias(coloniasMax(lvl) + 1)}` : ''}.</li>
          <li>Barcas: caben <b>${barcasMax(lvl)}</b> en la caleta.</li>
          <li>Los demás edificios llegan hasta el nivel <b>${lvl}</b>.</li>
        </ul>
        <button class="secondary" data-open="colonies">Ver colonias, barcas y feria</button>`;
    }
    if (kind === 'muralla' && p.muralla_danada) {
      extra = `<p class="bad">La muralla está dañada: defiende la mitad.</p><button id="b-repair">Reparar ahora (${40 * p.muralla} piedra)</button>`;
    }
    this.show('building', `
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(info.desc)}</p>
      <p><b>Nivel ${lvl}</b> · ${this.effect(kind, lvl)}</p>
      ${progress ? `<h3>Obras</h3><ul class="works">${progress}</ul>` : ''}
      ${build}
      ${extra}`);
    const b = this.panel.querySelector('#b-build') as HTMLButtonElement | null;
    if (b) b.onclick = () => this.act(() => api.build(kind), 'Los obreros empezaron a trabajar.', 'obra');
    const t = this.panel.querySelector('#b-train') as HTMLButtonElement | null;
    if (t) t.onclick = () => {
      const n = Number((this.panel.querySelector('#b-train-n') as HTMLInputElement).value);
      this.act(() => api.train(n), `Entrenando ${n} guerreros.`);
    };
    this.bindGold();
    const rp = this.panel.querySelector('#b-repair') as HTMLButtonElement | null;
    if (rp) rp.onclick = () => this.act(() => api.repairWall(), 'Muralla reparada.');
  }

  // ---------- Otra caleta ----------
  openCove(id: number) {
    if (id === store.state?.cove.id) { this.close(); nav.showPort(); return; }
    this.openCoveId = id;
    this.open = 'cove';
    this.renderCove();
  }

  private renderCove() {
    const c = store.cove(this.openCoveId);
    const s = store.state!;
    if (!c) return;
    const me = s.cove;
    const sameZone = c.zone === me.zone;
    const low = isLowTide(store.serverNow());
    const dist = Math.hypot(c.x - me.x, c.y - me.y);
    const travelMs = Math.max(1200, (dist / 1500) * 3600) * 1000;
    let attack = '';
    if (!c.owner) attack = '<p class="muted">Caleta libre: la ocupará el próximo jugador que llegue al mundo.</p>';
    else if (c.ally) attack = `<p class="muted">Es de tu cofradía: entre cofrades no se asalta.</p><button class="secondary" data-open="guild">${ICON.cofradia} Enviarle recursos</button>`;
    else if (c.protected) attack = '<p class="muted">Está protegida: no se puede asaltar por ahora.</p>';
    else if (c.dormant) attack = '<p class="muted">Está dormida: su dueño no entra hace más de 14 días.</p>';
    else if (!sameZone && !low) attack = '<p class="muted">Está al otro lado de una quebrada. Con pleamar no se puede cruzar: espera la bajamar.</p>';
    else attack = `
      <h3>Asaltar</h3>
      <p class="muted">La partida tarda ${duration(travelMs)} en llegar y lo mismo en volver. Cada guerrero carga 15 de botín.
        Atacar te quita tu propia protección.</p>
      <div class="row"><span><input type="number" id="atk-n" min="1" max="${s.port.guerreros}" value="${s.port.guerreros}"> de ${s.port.guerreros} guerreros</span>
      <button id="atk" ${s.port.guerreros ? '' : 'disabled'}>Enviar partida</button></div>`;

    this.show('cove', `
      <h2>${esc(c.name)}</h2>
      <p>${c.owner ? `Puerto de <b>${esc(c.owner)}</b>${c.tag ? ` <span class="tag">${esc(c.tag)}</span>` : ''} · poder ${c.score}` : 'Sin dueño'}<br>
      <span class="muted">Produce ${NOMBRE_RECURSO[c.recurso].toLowerCase()} · ${sameZone ? 'en tu zona' : 'en otra zona'}</span></p>
      ${attack}`);
    const btn = this.panel.querySelector('#atk') as HTMLButtonElement | null;
    if (btn) btn.onclick = () => {
      const n = Number((this.panel.querySelector('#atk-n') as HTMLInputElement).value);
      this.act(() => api.attack(c.id, n), `Tu partida salió hacia ${c.name}.`).then(() => this.openPort());
    };
  }

  // ---------- Expediciones y abastecimiento ----------
  openExpeditions() { this.open = 'expeditions'; this.renderExpeditions(); }

  private progress(fromIso: string, toIso: string) {
    const st = new Date(fromIso).getTime(), fi = new Date(toIso).getTime();
    const pct = Math.max(0, Math.min(100, ((store.serverNow() - st) / (fi - st)) * 100));
    return `<div class="bar"><i data-from="${st}" data-to="${fi}" style="width:${pct.toFixed(1)}%"></i></div>`;
  }

  private outList(only?: 'guarida') {
    const s = store.state!;
    return s.expeditions.filter((e) => (only ? e.kind === only : e.kind === 'recoleccion' || e.kind === 'guarida')).map((e) => {
      if (e.kind === 'recoleccion') {
        const x = EXPEDICION[e.destino!];
        return `<li><b>${e.people}</b> fueron a ${x.verbo} · vuelven en <span data-until="${new Date(e.returns_at).getTime()}"></span>
          ${this.progress(e.departs_at, e.returns_at)}</li>`;
      }
      const l = s.lairs.find((q) => q.id === e.lair_id);
      return e.state === 'ida'
        ? `<li><b>${e.troops}</b> guerreros van a ${esc(l?.name ?? 'la guarida')} · llegan en <span data-until="${new Date(e.arrives_at).getTime()}"></span>
            ${this.progress(e.departs_at, e.arrives_at)}</li>`
        : `<li><b>${e.survivors}</b> guerreros vuelven de ${esc(l?.name ?? 'la guarida')} · en <span data-until="${new Date(e.returns_at).getTime()}"></span>
            ${this.progress(e.arrives_at, e.returns_at)}</li>`;
    }).join('');
  }

  private renderExpeditions() {
    const s = store.state!;
    const r = store.resources();
    const low = isLowTide(store.serverNow());
    const outs = s.expeditions.filter((e) => e.kind === 'recoleccion').length;
    const avail = Math.max(0, r.gente - GENTE_EN_CASA);
    const full = outs >= EXPEDICIONES_MAX;
    const eats = (COME_GENTE * r.gente + COME_GUERRERO * s.port.guerreros);
    const estado = r.hambre
      ? '<p class="banner bad">Hay hambre: todo produce a la mitad y no llega gente nueva. Manda a pescar o sala pescado.</p>'
      : r.net >= 0 ? `<p class="banner ok">Sobran víveres: +${r.net.toFixed(1)} por hora.</p>`
        : `<p class="banner ${r.horas < 8 ? 'warn' : ''}">Los víveres alcanzan para <b>${duration(r.horas * 3600e3)}</b>.</p>`;

    const cards = DESTINOS.map((d) => {
      const x = EXPEDICION[d];
      const n = Math.max(avail ? 1 : 0, Math.min(avail, this.expCount[d] ?? Math.min(4, avail)));
      this.expCount[d] = n;
      const mins = expedicionMin(d, low);
      const nombre = d === 'viveres' ? 'víveres' : d;
      return `<div class="exp-card${this.expFocus === d ? ' focus' : ''}">
        <div class="exp-head">${ICON[d]}<div><b>${x.nombre}</b><small>${mins} min ida y vuelta · ${d === 'oro' ? 'con suerte 1 de oro por persona · solo en bajamar' : `${x.porPersona} de ${nombre} por persona`}${d === 'cobre' && !low ? ' · con pleamar tarda el doble' : ''}</small></div></div>
        <div class="exp-actions">
          <div class="stepper"><button data-step="${d}" data-d="-1" ${n <= 1 ? 'disabled' : ''} aria-label="Menos">−</button><output>${n}</output><button data-step="${d}" data-d="1" ${n >= avail ? 'disabled' : ''} aria-label="Más">+</button></div>
          <button class="send" data-send="${d}" ${!n || full || (d === 'oro' && !low) ? 'disabled' : ''}>${d === 'oro' && !low ? 'Solo en bajamar' : `Enviar → ${n * x.porPersona} ${nombre}`}</button>
        </div>
      </div>`;
    }).join('');
    const maxSal = Math.min(r.sal, Math.ceil(Math.max(0, r.cap - r.viveres) / SALAR));
    const out = this.outList();

    this.show('expeditions', `
      <h2>Expediciones</h2>
      <p class="muted">Tu gente sale a buscar lo que la caleta necesita y vuelve con la carga. Más gente, más carga.</p>
      <div class="stats">
        <span>${ICON.gente}<b>${r.gente}</b> en la caleta <small>de ${r.gmax}</small></span>
        <span>${ICON.viveres}<b>${r.viveres}</b> víveres <small>comen ${eats.toFixed(1)}/h · pesca de orilla +${VIVERES_ORILLA}/h</small></span>
      </div>
      ${estado}
      ${out ? `<h3>Afuera</h3><ul class="works">${out}</ul>` : ''}
      <h3>Mandar gente ${avail ? `<small class="muted">(puedes mandar ${avail}; ${GENTE_EN_CASA} cuidan el fuego)</small>` : ''}</h3>
      ${full ? `<p class="muted">Ya hay ${EXPEDICIONES_MAX} expediciones afuera: espera que vuelva alguna.</p>` : ''}
      ${!avail ? '<p class="muted">No queda gente libre. Llega gente nueva cada hora mientras haya víveres (más con una explotación más grande).</p>' : ''}
      <div class="exp-grid">${cards}</div>
      <h3>Abastecer: salar pescado</h3>
      <p class="muted">La sal conserva el pescado: cada 1 de sal da ${SALAR} de víveres.</p>
      <div class="row"><span><input type="number" id="salt-n" min="1" max="${maxSal}" value="${Math.min(maxSal, 30)}"> de sal</span>
        <button id="salt" ${maxSal >= 1 ? '' : 'disabled'}>Salar</button></div>
      <h3>${ICON.oro} Oro: ${r.oro}</h3>
      <p class="muted">Escaso y nadie lo puede robar. Sirve para obras de nivel 4 o más, para contratar mercenarios y para comprarle al mercader.</p>
      <div class="gold-trade">${(['viveres', 'piedra', 'sal', 'cobre'] as const).map((k) =>
        `<button data-trade="${k}" ${r.oro >= 1 ? '' : 'disabled'}>1 oro → ${MERCADER_ORO[k]} ${k === 'viveres' ? 'víveres' : k}</button>`).join('')}</div>
      ${this.mercHtml()}
      <p class="muted small">Si los víveres se acaban hay hambre. Los forajidos a veces asaltan a las expediciones: desbaratar sus guaridas lo evita.</p>`);

    this.panel.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
      b.onclick = () => {
        const d = b.dataset.step as Destino;
        this.expCount[d] = (this.expCount[d] ?? 1) + Number(b.dataset.d);
        this.renderExpeditions();
      };
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-send]').forEach((b) => {
      b.onclick = () => {
        const d = b.dataset.send as Destino;
        const n = this.expCount[d] ?? 1;
        this.expFocus = null;
        localStorage.setItem('thelive.exp', '1');
        this.act(() => api.sendExpedition(d, n), `${n} de los tuyos salieron a ${EXPEDICION[d].verbo}.`, 'zarpar');
      };
    });
    this.bindGold();
    (this.panel.querySelector('#salt') as HTMLButtonElement).onclick = () => {
      const n = Number((this.panel.querySelector('#salt-n') as HTMLInputElement).value);
      this.act(() => api.saltFish(n), `Salaron pescado: +${n * SALAR} víveres.`);
    };
  }

  private mercHtml() {
    const r = store.resources();
    return `<div class="row"><div><b>Mercenarios</b><small>Llegan al instante: 1 de oro = ${MERCENARIOS_POR_ORO} guerreros. Útil si vienen piratas.</small></div>
      <span><input type="number" class="merc-n" min="1" max="${Math.max(1, r.oro)}" value="${Math.max(1, Math.min(r.oro, 5))}"> oro
      <button class="merc" ${r.oro >= 1 ? '' : 'disabled'}>Contratar</button></span></div>`;
  }

  private bindGold() {
    this.panel.querySelectorAll<HTMLButtonElement>('[data-trade]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.trade as keyof typeof MERCADER_ORO;
        this.act(() => api.tradeGold(1, k), `El mercader te dio ${MERCADER_ORO[k]} de ${k === 'viveres' ? 'víveres' : k}.`);
      };
    });
    const m = this.panel.querySelector('.merc') as HTMLButtonElement | null;
    if (m) m.onclick = () => {
      const n = Number((this.panel.querySelector('.merc-n') as HTMLInputElement).value);
      this.act(() => api.hireMercenaries(n), `${n * MERCENARIOS_POR_ORO} mercenarios se sumaron a tus guerreros.`);
    };
  }

  // ---------- Guaridas de piratas y forajidos ----------
  openLairs() { this.open = 'lairs'; this.renderLairs(); }
  openLair(id: number) { this.openLairId = id; this.open = 'lair'; this.renderLair(); }

  private lairNote(l: GameState['lairs'][number]) {
    const s = store.state!;
    const low = isLowTide(store.serverNow());
    if (l.tidal && !low) return 'Está en una isla: con pleamar no se llega. Espera la bajamar.';
    if (l.zone !== s.cove.zone && !low) return 'Está al otro lado de una quebrada: espera la bajamar.';
    return '';
  }

  private renderLairs() {
    const s = store.state!;
    const incoming = s.pirates.map((pr) => {
      const d = (s.port.guerreros + 5) * (1 + 0.15 * s.port.muralla * (s.port.muralla_danada ? 0.5 : 1));
      const hide = pr.approx > s.port.orden_umbral;
      return `<div class="banner bad">
        <b>${pr.tipo === 'piratas' ? 'Piratas' : 'Forajidos'} de ${esc(pr.name)}</b>: unos ${pr.approx}. Llegan en <span data-until="${new Date(pr.arrives_at).getTime()}"></span>.<br>
        <small>${hide ? `Tus órdenes dicen esconder la carga si vienen más de ${s.port.orden_umbral}: no se pelea, pero se llevan parte de lo que no cabe en la bodega.`
          : `Tu defensa ronda ${Math.round(d)}. ${d > pr.approx ? 'Debería alcanzar.' : 'No alcanza: entrena guerreros o mejora la muralla.'}`}</small>
      </div>`;
    }).join('');
    const rows = s.lairs.map((l) => {
      const pct = Math.round((l.strength / l.max) * 100);
      const note = this.lairNote(l);
      return `<button class="lair-row" data-open="lair" data-lair="${l.id}">
        ${ICON.guarida}
        <span><b>${esc(l.name)}</b><small>${l.kind === 'piratas' ? 'Piratas' : 'Forajidos'} · fuerza ~${l.strength}${l.strength < 10 ? ' · desbaratados' : ''}${note ? ` · ${l.tidal ? 'isla' : 'otra zona'}` : ''}</small>
          <span class="bar small"><i style="width:${pct}%"></i></span></span>
        <span class="go">›</span>
      </button>`;
    }).join('');
    const out = s.expeditions.filter((e) => e.kind === 'guarida');
    this.show('lairs', `
      <h2>Guaridas</h2>
      ${incoming}
      <p class="muted">Piratas y forajidos viven en guaridas por la costa y las islas. De vez en cuando salen a asaltar caletas: el vigía avisa unos 45 minutos antes.
        Si los atacas en su guarida te quedas con su escondite y por un tiempo no molestan.</p>
      <div class="lairs">${rows}</div>
      ${out.length ? `<h3>Tus partidas</h3><ul class="works">${this.outList('guarida')}</ul>` : ''}
      <p class="muted small">Se recuperan con el tiempo (unos 2 o 3 por hora).</p>`);
  }

  private renderLair() {
    const s = store.state!;
    const l = s.lairs.find((x) => x.id === this.openLairId);
    if (!l) return;
    const me = s.cove;
    const dist = Math.hypot(l.x - me.x, l.y - me.y);
    const travelMs = Math.max(900, (dist / 1500) * 3600) * 1000;
    const need = Math.ceil(l.strength * 1.2 + 2) + 1;
    const note = this.lairNote(l);
    const busy = s.expeditions.some((e) => e.kind === 'guarida' && e.lair_id === l.id && e.state === 'ida');
    const g = s.port.guerreros;
    const loot = { piedra: l.max * 3, sal: l.max * 5, cobre: l.max * 3, viveres: l.max * 4, oro: Math.floor(l.max / 3) };
    this.show('lair', `
      <h2>${esc(l.name)}</h2>
      <p>${l.kind === 'piratas' ? 'Piratas con botes en la isla.' : 'Forajidos escondidos en los cerros.'} Fuerza aproximada: <b>${l.strength}</b> de ${l.max}.</p>
      <div class="bar"><i style="width:${Math.round((l.strength / l.max) * 100)}%"></i></div>
      <p class="muted">En su guarida se defienden mejor: para ganar necesitas unos <b>${need}</b> guerreros. Si ganas traen su escondite
        <b class="gold">${loot.oro} de oro</b> y hasta ${loot.sal} de sal, ${loot.cobre} de cobre, ${loot.piedra} de piedra y ${loot.viveres} de víveres (cada guerrero carga ${CARGA_GUERRERO}; el oro va completo).</p>
      <p class="muted">Viaje: ${duration(travelMs)} de ida y lo mismo de vuelta.</p>
      ${note ? `<p class="banner warn">${note}</p>` : busy ? '<p class="banner">Ya tienes una partida en camino.</p>' : `
      <div class="row"><span><input type="number" id="lair-n" min="1" max="${g}" value="${Math.min(g, Math.max(need, 1))}"> de ${g} guerreros</span>
        <button id="lair-go" ${g ? '' : 'disabled'}>Atacar</button></div>
      ${g < need ? `<p class="bad small">Con ${g} guerreros probablemente pierdas. Entrena más en el campamento.</p>` : ''}`}
      <p><button class="link" id="back">‹ Todas las guaridas</button></p>`);
    const go = this.panel.querySelector('#lair-go') as HTMLButtonElement | null;
    if (go) go.onclick = () => {
      const n = Number((this.panel.querySelector('#lair-n') as HTMLInputElement).value);
      this.act(() => api.attackLair(l.id, n), `${n} guerreros salieron hacia ${l.name}.`);
    };
    (this.panel.querySelector('#back') as HTMLButtonElement).onclick = () => this.openLairs();
  }

  // ---------- Crónica ----------
  async openChronicle() {
    this.show('chronicle', '<h2>Crónica</h2><p class="muted">Leyendo…</p>');
    try {
      const ch = await api.chronicle();
      const since = new Date(ch.since).getTime();
      const all = [...ch.events, ...ch.world.map((w) => ({ ...w, data: w.data, kind: w.kind }))]
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
      const fresh = all.filter((e) => new Date(e.at).getTime() > since);
      const old = ch.events.filter((e) => new Date(e.at).getTime() <= since).slice(-6);
      const decisions: Decision[] = [];
      for (const e of fresh) {
        const n = narrate(e);
        if (n.decisions && decisions.length === 0) decisions.push(...n.decisions);
      }
      const para = (e: (typeof all)[number], cls = '') => `<p class="${cls}">${esc(narrate(e).text)}</p>`;
      this.show('chronicle', `
        <h2>Crónica de ${esc(store.state!.cove.name)}</h2>
        ${fresh.length ? fresh.map((e) => para(e)).join('') : '<p class="muted">Nada nuevo desde tu última visita. El mar sigue su calendario.</p>'}
        ${decisions.length ? `<div class="decisions">${decisions.slice(0, 3).map((d, i) => `<button data-dec="${i}">${esc(d.label)}</button>`).join('')}</div>` : ''}
        ${old.length ? `<h3>Antes</h3>${old.map((e) => para(e, 'muted')).join('')}` : ''}
        <button id="read">Entendido</button>`);
      this.panel.querySelectorAll<HTMLButtonElement>('[data-dec]').forEach((b) => {
        b.onclick = () => {
          const d = decisions[Number(b.dataset.dec)];
          this.markRead();
          if (d.action === 'vengarse' && d.cove) this.openCove(d.cove);
          else if (d.action === 'expediciones') this.openExpeditions();
          else if (d.action === 'guaridas') this.openLairs();
          else if (d.action === 'colonias') this.openColonies();
          else if (d.action === 'temporada') this.openSeason();
          else if (d.action === 'cofradia') this.openGuild();
          else if (d.action === 'puerto') { this.close(); nav.showPort(); }
          else this.openPort();
        };
      });
      (this.panel.querySelector('#read') as HTMLButtonElement).onclick = () => { this.markRead(); this.close(); };
    } catch (e) {
      this.show('chronicle', `<h2>Crónica</h2><p class="bad">${esc((e as Error).message)}</p>`);
    }
  }

  private markRead() {
    api.markRead().then(() => { if (store.state) { store.state.unread = 0; store.emit(); } });
  }

  // ---------- Mareas ----------
  openTide() {
    const now = store.serverNow();
    const low = isLowTide(now);
    const cal = tideCalendar(now, 6);
    this.show('tide', `
      <h2>Calendario de mareas</h2>
      <p>Ahora: <b>${low ? 'bajamar' : 'pleamar'}</b>. ${low
        ? 'Los bancos de arena y las dos quebradas están al descubierto: puedes caminar a las islas, sacar de las vetas y asaltar otras zonas.'
        : 'El mar cubre la arena y las quebradas: solo puedes asaltar caletas de tu propia zona.'}</p>
      <ul>${cal.map((c) => `<li>${c.low ? 'Bajamar' : 'Pleamar'} desde el ${dateTime(c.at)}</li>`).join('')}</ul>
      <p class="muted">Cada ciclo dura 3 días: 36 horas de bajamar y 36 de pleamar. Elige cuándo volver.</p>`);
  }

  // ---------- Vetas y restos ----------
  setNearNode(n: ResourceNode | null) {
    this.nearNode = n;
    this.collectBtn.classList.toggle('hidden', !n);
    if (n) this.collectBtn.textContent = n.kind === 'veta' ? `Picar la veta de ${n.recurso} (E)` : 'Revisar los restos (E)';
  }

  async collect(n: ResourceNode) {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await api.collect(n.id);
      store.set(r.state);
      play('recoger');
      this.toast(`Conseguiste ${lootText(r.gained)}.`);
    } catch (e) {
      play('error');
      this.toast((e as Error).message, 'error');
    } finally {
      this.busy = false;
    }
  }
}

export const ui = new UI();
