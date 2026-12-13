import { api, type GameState } from '../lib/api';
import { store } from '../lib/store';
import { narrate, lootText, type Decision } from '../lib/chronicle';
import {
  EDIFICIOS, EDIFICIO_INFO, buildCost, bodega, MAX_LEVEL, GUERRERO_COSTO, GUERRERO_SEGS,
  NOMBRE_RECURSO, produccion, capacidad, type Edificio,
} from '@pleamar/shared/rules';
import { isLowTide, tideCalendar, RECURSOS, type ResourceNode } from '@pleamar/shared/world';
import { el, esc, root, duration, dateTime } from './dom';
import { nav } from '../lib/nav';

type PanelKind = 'port' | 'cove' | 'chronicle' | 'tide' | 'building' | 'world' | 'home' | null;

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
  private nearNode: ResourceNode | null = null;
  private busy = false;

  mount() {
    const r = root();
    r.innerHTML = '';
    this.hud = el('div', 'hud');
    this.panel = el('div', 'panel hidden');
    this.toastBox = el('div', 'toasts');
    this.collectBtn = el('button', 'collect hidden', 'Recoger (E)');
    this.collectBtn.onclick = () => this.onCollect();
    r.append(this.hud, this.panel, this.toastBox, this.collectBtn);

    this.hud.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-open]') as HTMLElement | null;
      if (!a) return;
      const k = a.dataset.open as PanelKind;
      if (k === 'world') { this.close(); nav.showWorld(); return; }
      if (k === 'home') { this.close(); nav.showPort(); return; }
      if (k === this.open) this.close();
      else if (k === 'port') this.openPort();
      else if (k === 'chronicle') this.openChronicle();
      else if (k === 'tide') this.openTide();
    });

    store.on(() => {
      this.renderHud();
      // no borrar lo que el jugador está escribiendo
      const a = document.activeElement;
      if (a && a.tagName === 'INPUT' && this.panel.contains(a)) return;
      if (this.open === 'port') this.renderPort();
      if (this.open === 'cove') this.renderCove();
      if (this.open === 'building') this.renderBuilding();
    });
    nav.on(() => { this.renderHud(); if (nav.view === 'port') this.setNearNode(null); });
    setInterval(() => { this.renderHud(); this.tickCountdowns(); }, 1000);
    this.renderHud();
  }

  // ---------- HUD ----------
  private renderHud() {
    const s = store.state;
    if (!s) return;
    const r = store.resources();
    const low = isLowTide(store.serverNow());
    const next = tideCalendar(store.serverNow(), 1)[0];
    const res = RECURSOS.map((k) => {
      const rate = produccion(s.cove.recurso, k, s.port.explotacion);
      return `<span class="res res-${k}" title="${NOMBRE_RECURSO[k]}: +${rate}/h">${NOMBRE_RECURSO[k]} <b>${r[k]}</b></span>`;
    }).join('');
    const alert = s.incoming.length ? `<span class="alert" data-open="port">⚠ Partida enemiga en camino</span>` : '';
    this.hud.innerHTML = `
      <div class="hud-left">
        <span class="cove-name">${esc(s.cove.name)}</span>
        ${res}
        <span class="res" title="Capacidad del almacén">/ ${r.cap}</span>
        <span class="res">Guerreros <b>${s.port.guerreros}</b></span>
        ${alert}
      </div>
      <div class="hud-right">
        <button data-open="tide" class="tide ${low ? 'low' : 'high'}">${low ? 'Bajamar' : 'Pleamar'} · cambia en ${duration(next.at - store.serverNow())}</button>
        <button data-open="chronicle">Crónica${s.unread ? ` <i>${s.unread}</i>` : ''}</button>
        ${nav.view === 'port' ? '<button data-open="world">Ver el mundo</button>' : '<button data-open="home">Mi puerto</button>'}
        <button data-open="port">Gestión</button>
      </div>`;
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
    this.panel.querySelectorAll<HTMLElement>('[data-until]').forEach((e) => {
      e.textContent = duration(Number(e.dataset.until) - store.serverNow());
    });
  }

  private show(kind: PanelKind, html: string) {
    this.open = kind;
    this.panel.innerHTML = `<button class="close" aria-label="Cerrar">×</button>${html}`;
    this.panel.classList.remove('hidden');
    (this.panel.querySelector('.close') as HTMLElement).onclick = () => this.close();
    this.tickCountdowns();
  }

  close() {
    this.open = null;
    this.panel.classList.add('hidden');
  }

  toast(msg: string, kind: 'info' | 'error' = 'info') {
    const t = el('div', `toast ${kind}`, esc(msg));
    this.toastBox.append(t);
    setTimeout(() => t.remove(), 5000);
  }

  private async act(fn: () => Promise<GameState | void>, ok?: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      const s = await fn();
      if (s) store.set(s);
      if (ok) this.toast(ok);
      store.refreshWorld();
    } catch (e) {
      this.toast((e as Error).message, 'error');
    } finally {
      this.busy = false;
    }
  }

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
      const can = r.piedra >= c.piedra && r.sal >= c.sal && r.cobre >= c.cobre;
      return `<div class="row">
        <div><b>${name}</b> nivel ${lvl}${b === 'muralla' && p.muralla_danada ? ' <em class="bad">dañada</em>' : ''}
          <small>${info.desc}</small>
          <small class="cost">Nivel ${next}: ${c.piedra} piedra · ${c.sal} sal · ${c.cobre} cobre · ${duration(c.secs * 1000)}</small></div>
        <button data-build="${b}" ${can ? '' : 'disabled'}>Construir</button>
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
      b.onclick = () => this.act(() => api.build(b.dataset.build as Edificio), 'Construcción en marcha.');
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
      const cost = (['piedra', 'sal', 'cobre'] as const).filter((k) => c[k] > 0)
        .map((k) => `<span class="${r[k] >= c[k] ? '' : 'bad'}">${c[k]} ${k}</span>`).join(' · ');
      const can = r.piedra >= c.piedra && r.sal >= c.sal && r.cobre >= c.cobre && !queueFull;
      build = `
        <h3>${lvl + mine.length === 0 ? 'Construir' : `Mejorar a nivel ${next}`}</h3>
        <p>${this.effect(kind, next)}</p>
        <p class="cost-line">Costo: ${cost}<br><span class="muted">Tiempo: ${duration(c.secs * 1000)}${mine.length ? ' (después de lo que ya está en cola)' : ''}</span></p>
        <button id="b-build" class="primary-wide" ${can ? '' : 'disabled'}>${lvl + mine.length === 0 ? 'Construir' : 'Mejorar'}</button>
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
        <button id="b-train" ${maxTrain ? '' : 'disabled'}>Entrenar</button></div>`;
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
    if (b) b.onclick = () => this.act(() => api.build(kind), 'Los obreros empezaron a trabajar.');
    const t = this.panel.querySelector('#b-train') as HTMLButtonElement | null;
    if (t) t.onclick = () => {
      const n = Number((this.panel.querySelector('#b-train-n') as HTMLInputElement).value);
      this.act(() => api.train(n), `Entrenando ${n} guerreros.`);
    };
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
      <p>${c.owner ? `Puerto de <b>${esc(c.owner)}</b> · poder ${c.score}` : 'Sin dueño'}<br>
      <span class="muted">Produce ${NOMBRE_RECURSO[c.recurso].toLowerCase()} · ${sameZone ? 'en tu zona' : 'en otra zona'}</span></p>
      ${attack}`);
    const btn = this.panel.querySelector('#atk') as HTMLButtonElement | null;
    if (btn) btn.onclick = () => {
      const n = Number((this.panel.querySelector('#atk-n') as HTMLInputElement).value);
      this.act(() => api.attack(c.id, n), `Tu partida salió hacia ${c.name}.`).then(() => this.openPort());
    };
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
      this.toast(`Conseguiste ${lootText(r.gained)}.`);
    } catch (e) {
      this.toast((e as Error).message, 'error');
    } finally {
      this.busy = false;
    }
  }
}

export const ui = new UI();
