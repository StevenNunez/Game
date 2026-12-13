import { api, type CoveInfo, type GameState } from './api';
import { capacidad, produccion } from '@pleamar/shared/rules';
import type { Recurso } from '@pleamar/shared/world';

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

  /** Recursos actuales calculados como lo hace el servidor: producción × tiempo. */
  resources(): Record<Recurso, number> & { cap: number } {
    const s = this.state!;
    const p = s.port;
    const h = Math.max(0, (this.serverNow() - new Date(p.synced_at).getTime()) / 3_600_000);
    const cap = capacidad(p.almacen);
    const calc = (r: Recurso) => {
      const stock = Number(p[r]);
      return Math.floor(Math.min(stock + h * produccion(s.cove.recurso, r, p.explotacion), Math.max(cap, stock)));
    };
    return { piedra: calc('piedra'), sal: calc('sal'), cobre: calc('cobre'), cap };
  }

  cove(id: number) { return this.world.find((c) => c.id === id); }
}

export const store = new Store();
