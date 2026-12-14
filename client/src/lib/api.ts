import { createClient, type Session } from '@supabase/supabase-js';
import type { Recurso } from '@pleamar/shared/world';
import type { Edificio, Destino } from '@pleamar/shared/rules';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

export const configured = Boolean(url && key);
export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing');

export interface Port {
  cove_id: number;
  piedra: number; sal: number; cobre: number;
  synced_at: string;
  guerreros: number;
  protected_until: string | null;
  explotacion: number; almacen: number; muralla: number; campamento: number;
  muralla_danada: boolean;
  orden_umbral: number; orden_vender: boolean; orden_reconstruir: boolean;
  viveres: number; gente: number; hambre: boolean; oro: number;
  madera: number; fogon: number; barcas: number;
}
export interface Expedition {
  id: number; kind: 'recoleccion' | 'guarida' | 'colonia' | 'transporte'; destino: Destino | null; lair_id: number | null;
  site_id?: number | null; boats?: number;
  people: number; troops: number; survivors: number | null; state: 'ida' | 'vuelta' | 'fin';
  loot: Record<string, number> | null; departs_at: string; arrives_at: string; returns_at: string;
}
export interface PirateRaid { lair_id: number; name: string; tipo: 'piratas' | 'forajidos'; approx: number; arrives_at: string; departs_at: string }
export interface LairInfo {
  id: number; name: string; kind: 'piratas' | 'forajidos'; x: number; y: number; zone: number; tidal: boolean;
  max: number; strength: number;
}
export interface Colony { id: number; site_id: number; level: number; stock: number; rate: number; cap: number; founded_at: string }
export interface SiteInfo {
  id: number; name: string; x: number; y: number; zone: number; island: boolean;
  recurso: 'piedra' | 'sal' | 'cobre' | 'madera' | 'oro'; slots: number; colonos: string[]; sail_secs: number;
}
export interface Fleet { out: number; max: number; carga: number; era: number; colonias_max: number }
export interface Season { id: number; name: string; ends_at: string; starts_at?: string }
export interface Ranking {
  season: Season;
  top: { place: number; name: string; cove: string; score: number; me: boolean }[];
  winners: { season: string; place: number; name: string; cove: string; score: number; prize: string }[];
}
export interface QueueItem {
  id: number; kind: 'edificio' | 'guerreros'; building: Edificio | null;
  target_level: number | null; amount: number | null; starts_at: string; finishes_at: string;
}
export interface March {
  id: number; target_cove: number; troops: number; survivors: number | null;
  state: 'ida' | 'vuelta'; arrives_at: string; returns_at: string | null;
}
export interface CoveInfo {
  id: number; name: string; x: number; y: number; zone: number; recurso: Recurso;
  owner: string | null; mine: boolean | null; protected: boolean; dormant: boolean; score: number | null;
  tag?: string | null; ally?: boolean;
}
export interface GuildMember { cove_id: number; name: string; cove: string; role: 'jefe' | 'miembro'; score: number; me: boolean; away: boolean }
export interface Guild { id: number; name: string; tag: string; motto: string; role: 'jefe' | 'miembro'; unread: number; members: GuildMember[];
  envios?: Record<string, { restante: number; abre: string }> }
export interface GuildInfo { id: number; name: string; tag: string; motto: string; members: number; score: number; names: string[] }
export interface GuildMsg { id: number; cove_id: number | null; name: string; body: string; at: string; mine: boolean }
export interface GameState {
  now: string;
  player: { id: string; name: string; cove_id: number; chronicle_read_at: string; created_at: string; notify_email?: boolean } | null;
  port: Port;
  cove: { id: number; name: string; x: number; y: number; zone: number; recurso: Recurso };
  queue: QueueItem[];
  marches: March[];
  incoming: { from_cove: number; arrives_at: string }[];
  market: Record<'piedra' | 'cobre', number>;
  unread: number;
  expeditions: Expedition[];
  pirates: PirateRaid[];
  lairs: LairInfo[];
  colonies: Colony[];
  sites: SiteInfo[];
  fleet: Fleet;
  season: Season | null;
  goals: { claimed: string[]; rewards: Record<string, Premio> };
  daily: { ready: boolean; day: number; reward: Premio } | null;
  guild: Guild | null;
  feria?: { max: number; usado: number };
}
export type Premio = Partial<Record<'piedra' | 'sal' | 'cobre' | 'madera' | 'viveres' | 'oro' | 'guerreros' | 'barcas', number>>;
export interface GameEvent { id: number; kind: string; data: any; at: string }
export interface Chronicle { since: string; events: GameEvent[]; world: GameEvent[] }

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const api = {
  state: () => rpc<GameState>('get_state'),
  world: () => rpc<CoveInfo[]>('get_world'),
  join: (name: string) => rpc<GameState>('join_world', { p_name: name }),
  build: (b: Edificio) => rpc<GameState>('build', { p_building: b }),
  train: (n: number) => rpc<GameState>('train', { p_amount: n }),
  setOrders: (umbral: number, vender: boolean, reconstruir: boolean) =>
    rpc<GameState>('set_orders', { p_umbral: umbral, p_vender: vender, p_reconstruir: reconstruir }),
  repairWall: () => rpc<GameState>('repair_wall'),
  attack: (target: number, troops: number) => rpc<GameState>('attack', { p_target: target, p_troops: troops }),
  collect: (node: number) => rpc<{ gained: Record<string, number>; state: GameState }>('collect_node', { p_node: node }),
  chronicle: () => rpc<Chronicle>('get_chronicle'),
  markRead: () => rpc<void>('mark_chronicle_read'),
  sendExpedition: (destino: Destino, people: number) => rpc<GameState>('send_expedition', { p_destino: destino, p_people: people }),
  attackLair: (lair: number, troops: number) => rpc<GameState>('attack_lair', { p_lair: lair, p_troops: troops }),
  hireMercenaries: (oro: number) => rpc<GameState>('hire_mercenaries', { p_oro: oro }),
  tradeGold: (oro: number, recurso: string) => rpc<GameState>('trade_gold', { p_oro: oro, p_recurso: recurso }),
  saltFish: (sal: number) => rpc<GameState>('salt_fish', { p_sal: sal }),
  foundColony: (site: number) => rpc<GameState>('found_colony', { p_site: site }),
  upgradeColony: (id: number) => rpc<GameState>('upgrade_colony', { p_colony: id }),
  shipCargo: (id: number, boats: number) => rpc<GameState>('ship_cargo', { p_colony: id, p_boats: boats }),
  buildBoats: (n: number) => rpc<GameState>('build_boats', { p_n: n }),
  barter: (dar: string, cantidad: number, recibir: string) => rpc<GameState>('barter', { p_dar: dar, p_cantidad: cantidad, p_recibir: recibir }),
  ranking: () => rpc<Ranking>('get_ranking'),
  claimGoal: (goal: string) => rpc<{ reward: Premio; state: GameState }>('claim_goal', { p_goal: goal }),
  claimDaily: () => rpc<{ reward: Premio; day: number; state: GameState }>('claim_daily'),
  guilds: () => rpc<GuildInfo[]>('list_guilds'),
  createGuild: (name: string, tag: string) => rpc<GameState>('create_guild', { p_name: name, p_tag: tag }),
  joinGuild: (id: number) => rpc<GameState>('join_guild', { p_guild: id }),
  leaveGuild: () => rpc<GameState>('leave_guild'),
  kickMember: (cove: number) => rpc<GameState>('kick_member', { p_cove: cove }),
  setMotto: (motto: string) => rpc<GameState>('set_guild_motto', { p_motto: motto }),
  guildSay: (body: string) => rpc<GuildMsg[]>('guild_say', { p_body: body }),
  guildChat: (after: number) => rpc<GuildMsg[]>('guild_chat', { p_after: after }),
  guildSend: (to: number, recurso: string, cantidad: number) => rpc<GameState>('guild_send', { p_to: to, p_recurso: recurso, p_cantidad: cantidad }),
  setNotifyEmail: (on: boolean) => rpc<GameState>('set_notify_email', { p_on: on }),
};

export async function currentSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}
