import { api, type CoveInfo, type GameState } from './api';
import { avanzar, viveresNeto, gentemax } from '@pleamar/shared/rules';

type Listener = () => void;

/** Estado del juego compartido entre la escena de Phaser y la interfaz. */
class Store {
  state: GameState | null = null;
  world: CoveInfo[] = [];
  private listeners = new Set<Listener>();
  private clockSkew = 0; // servidor - cliente, en ms

  on(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((fn) => fn()); }

  set(state: GameState) {
    // por si la base todavía no tiene la migración 0005 (víveres, expediciones, guaridas)
    state.expeditions ??= [];
    state.pirates ??= [];
    state.lairs ??= [];
    if (state.port && state.port.viveres == null) Object.assign(state.port, { viveres: 200, gente: 12, hambre: false });
    if (state.port && state.port.oro == null) state.port.oro = 0;
    // por si falta la migración 0007 (fogón, colonias, temporadas)
    if (state.port && state.port.fogon == null) Object.assign(state.port, { fogon: 10, madera: 0, barcas: 0 });
    state.colonies ??= [];
    state.sites ??= [];
    state.fleet ??= { out: 0, max: 0, carga: 0, era: 1, colonias_max: 0 };
    state.season ??= null;
    // por si falta la migración 0008 (premios y regalo diario)
    state.goals ??= { claimed: [], rewards: {} };
    state.daily ??= null;
    state.guild ??= null; // migración 0009
    this.state = state;
    if (state.now) this.clockSkew = new Date(state.now).getTime() - Date.now();
    this.emit();
  }

  serverNow() { return Date.now() + this.clockSkew; }

  async refresh() {
    const [s, w] = await Promise.all([api.state(), api.world()]);
    this.world = w;
    this.set(s);
  }

  async refreshWorld() { this.world = await api.world(); this.emit(); }

  /** Recursos actuales calculados como lo hace el servidor (ver avanzar en shared/rules). */
  resources() {
    const s = this.state!;
    const p = s.port;
    const h = Math.max(0, (this.serverNow() - new Date(p.synced_at).getTime()) / 3_600_000);
    const n = (v: unknown) => Number(v);
    const r = avanzar({
      piedra: n(p.piedra), sal: n(p.sal), cobre: n(p.cobre), viveres: n(p.viveres), gente: n(p.gente),
      guerreros: p.guerreros, explotacion: p.explotacion, almacen: p.almacen, madera: n(p.madera ?? 0),
    }, s.cove.recurso, h);
    const net = viveresNeto(r.gente, p.guerreros);
    return {
      piedra: Math.floor(r.piedra), sal: Math.floor(r.sal), cobre: Math.floor(r.cobre),
      oro: Math.floor(Number(p.oro ?? 0)),
      madera: Math.floor(r.madera),
      barcasLibres: Math.max(0, (p.barcas ?? 0) - (s.fleet?.out ?? 0)),
      viveres: Math.floor(r.viveres), gente: Math.floor(r.gente), gmax: gentemax(p.explotacion),
      cap: r.cap, net, hambre: r.viveres <= 0,
      /** horas hasta quedarse sin víveres (Infinity si sobran) */
      horas: net >= 0 ? Infinity : r.viveres / -net,
    };
  }

  cove(id: number) { return this.world.find((c) => c.id === id); }
}

export const store = new Store();
