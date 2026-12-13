import { Client, getStateCallbacks, type Room } from 'colyseus.js';
import { supabase } from './api';

// Presencia en tiempo real (otros jugadores caminando) vía Colyseus.
// Es opcional: si VITE_COLYSEUS_URL no está configurada, el juego sigue
// funcionando solo, porque el estado del mundo vive en Supabase.

export interface Peer { id: string; name: string; x: number; y: number }

export interface NetHandlers {
  onAdd(p: Peer): void;
  onChange(p: Peer): void;
  onRemove(id: string): void;
  onCorrect(x: number, y: number): void;
}

const URL = import.meta.env.VITE_COLYSEUS_URL as string | undefined;

export class Net {
  private room?: Room;
  private lastSent = 0;
  selfId = '';

  get enabled() { return Boolean(URL); }

  async connect(x: number, y: number, h: NetHandlers) {
    if (!URL) return;
    try {
      const { data } = await supabase.auth.getSession();
      const client = new Client(URL);
      this.room = await client.joinOrCreate('mundo', { token: data.session?.access_token, x, y });
      this.selfId = this.room.sessionId;
      const $ = getStateCallbacks(this.room);
      $(this.room.state).players.onAdd((p: any, id: string) => {
        if (id === this.selfId) return;
        h.onAdd({ id, name: p.name, x: p.x, y: p.y });
        $(p).onChange(() => h.onChange({ id, name: p.name, x: p.x, y: p.y }));
      });
      $(this.room.state).players.onRemove((_p: any, id: string) => h.onRemove(id));
      this.room.onMessage('correct', (m: { x: number; y: number }) => h.onCorrect(m.x, m.y));
    } catch (err) {
      console.warn('Sin conexión en tiempo real:', err);
    }
  }

  move(x: number, y: number) {
    if (!this.room) return;
    const t = performance.now();
    if (t - this.lastSent < 100) return;
    this.lastSent = t;
    this.room.send('move', { x: Math.round(x), y: Math.round(y) });
  }

  teleport(x: number, y: number) { this.room?.send('teleport', { x, y }); }
}

export const net = new Net();
