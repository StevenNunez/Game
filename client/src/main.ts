import Phaser from 'phaser';
import './style.css';
import { api, configured, currentSession, supabase } from './lib/api';
import { store } from './lib/store';
import { loginScreen, prologueScreen } from './ui/auth';
import { ui } from './ui/panels';
import { esc, root } from './ui/dom';
import { WorldScene } from './scenes/WorldScene';
import { PortScene } from './scenes/PortScene';
import { startTerrain } from './scenes/terrainJob';
import { nav } from './lib/nav';
import { initSfx } from './lib/sfx';

async function start() {
  if (!configured) {
    root().innerHTML = `<div class="screen"><div class="card"><h1>The Live</h1>
      <p>Falta configurar Supabase: define <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>
      (en Vercel: Settings → Environment Variables; en local: <code>client/.env.local</code>).</p></div></div>`;
    return;
  }

  if (!(await currentSession())) await loginScreen();

  let state = await api.state();
  const firstTime = !state.player;
  if (firstTime) state = await prologueScreen();
  store.set(state);
  await store.refreshWorld();

  ui.mount();
  initSfx();
  // Dibujar a la resolución real de la pantalla (nítido en celulares)
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  nav.dpr = dpr;
  startTerrain(); // el mapa del mundo se dibuja en segundo plano mientras se juega en el puerto
  nav.game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#123448',
    scale: { mode: Phaser.Scale.NONE, width: window.innerWidth * dpr, height: window.innerHeight * dpr, zoom: 1 / dpr },
    scene: [PortScene, WorldScene], // se empieza en el puerto
  });
  window.addEventListener('resize', () => {
    nav.game!.scale.resize(window.innerWidth * dpr, window.innerHeight * dpr);
    nav.game!.scale.setZoom(1 / dpr);
  });

  // Al volver, lo primero es leer la crónica.
  if (firstTime || store.state!.unread > 0) ui.openChronicle();

  // Mantener el estado al día sin recargar.
  setInterval(() => store.refresh().catch(() => {}), 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') store.refresh().then(() => {
      if (store.state!.unread > 0) ui.openChronicle();
    }).catch(() => {});
  });

  supabase.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') location.reload(); });
}

start().catch((e) => {
  console.error(e);
  root().innerHTML = `<div class="screen"><div class="card"><h1>The Live</h1><p class="bad">No se pudo cargar el mundo: ${esc(e?.message ?? e)}</p>
    <button onclick="location.reload()">Reintentar</button></div></div>`;
});
