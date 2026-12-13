import http from 'node:http';
import { Server, Room, type Client } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Schema, MapSchema, defineTypes } from '@colyseus/schema';
import { createClient } from '@supabase/supabase-js';
import { COVES, isWalkable, isLowTide } from '@pleamar/shared/world';

// Presencia en tiempo real: quién está caminando por el mundo y dónde.
// El estado del juego (recursos, asaltos, crónica) vive en Supabase; este
// servidor solo reparte posiciones y valida que nadie se teletransporte.

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const DEV = !SUPABASE_URL || !SUPABASE_KEY;
if (DEV && process.env.NODE_ENV === 'production') {
  throw new Error('Faltan SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY');
}

const SPEED = 220; // px/s, igual que el cliente

class Player extends Schema {
  declare name: string;
  declare x: number;
  declare y: number;
}
defineTypes(Player, { name: 'string', x: 'number', y: 'number' });

class WorldState extends Schema {
  declare players: MapSchema<Player>;
  constructor() { super(); this.players = new MapSchema<Player>(); }
}
defineTypes(WorldState, { players: { map: Player } });

interface Auth { name: string; home: { x: number; y: number } }

class MundoRoom extends Room<WorldState> {
  maxClients = 100;
  private lastMove = new Map<string, number>();

  async onAuth(_client: Client, options: { token?: string; name?: string }): Promise<Auth> {
    if (DEV) {
      const c = COVES[Math.floor(Math.random() * COVES.length)];
      return { name: String(options.name ?? 'Visitante').slice(0, 20), home: { x: c.x, y: c.y + 40 } };
    }
    if (!options.token) throw new Error('Falta la sesión');
    const sb = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
      global: { headers: { Authorization: `Bearer ${options.token}` } },
      auth: { persistSession: false },
    });
    const { data: user, error } = await sb.auth.getUser(options.token);
    if (error || !user.user) throw new Error('Sesión inválida');
    const { data: player } = await sb.from('players').select('name, cove_id').eq('id', user.user.id).single();
    if (!player) throw new Error('Todavía no tienes caleta');
    const c = COVES.find((v) => v.id === player.cove_id)!;
    return { name: player.name, home: { x: c.x, y: c.y + 40 } };
  }

  onCreate() {
    this.setState(new WorldState());
    this.onMessage('move', (client, m: { x: number; y: number }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || !Number.isFinite(m?.x) || !Number.isFinite(m?.y)) return;
      const now = Date.now();
      const dt = (now - (this.lastMove.get(client.sessionId) ?? now - 1000)) / 1000;
      this.lastMove.set(client.sessionId, now);
      const maxStep = SPEED * Math.min(dt, 1) * 1.6 + 24;
      const ok = Math.hypot(m.x - p.x, m.y - p.y) <= maxStep && isWalkable(m.x, m.y, isLowTide());
      if (ok) { p.x = m.x; p.y = m.y; }
      else client.send('correct', { x: p.x, y: p.y });
    });
    // volver a casa (rescate por la marea o desde el panel)
    this.onMessage('teleport', (client) => {
      const p = this.state.players.get(client.sessionId);
      const auth = client.auth as Auth;
      if (p) { p.x = auth.home.x; p.y = auth.home.y; }
    });
  }

  onJoin(client: Client, _options: unknown, auth: Auth) {
    const p = new Player();
    p.name = auth.name; p.x = auth.home.x; p.y = auth.home.y;
    this.state.players.set(client.sessionId, p);
  }

  onLeave(client: Client) {
    this.state.players.delete(client.sessionId);
    this.lastMove.delete(client.sessionId);
  }
}

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); res.end('ok'); }
});
const gameServer = new Server({ transport: new WebSocketTransport({ server: httpServer }) });
gameServer.define('mundo', MundoRoom);
const port = Number(process.env.PORT ?? 2567);
gameServer.listen(port).then(() => console.log(`Pleamar Colyseus escuchando en :${port}${DEV ? ' (modo desarrollo, sin Supabase)' : ''}`));
