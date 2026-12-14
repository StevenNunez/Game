// Sonido sin archivos: todo se sintetiza con WebAudio (no pesa nada en la descarga).
// Ambiente: olas (ruido filtrado que respira) y el crujido del fogón.
// Efectos: toque, obra, nivel nuevo, premio, recoger, error.

const KEY = 'thelive.sonido';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let ambient: GainNode | null = null;
let crackle = 0;
let on = localStorage.getItem(KEY) !== 'off';
let near = 1; // 1 en el puerto, 0.5 en el mapa (el fuego se oye menos)

function noiseBuffer(c: AudioContext, secs: number) {
  const b = c.createBuffer(1, c.sampleRate * secs, c.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { // ruido café: grave, como el mar
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  return b;
}

function start() {
  if (ctx) return;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = on ? 0.8 : 0;
  master.connect(ctx.destination);

  // olas: ruido café por un filtro que abre y cierra cada ~9 s
  ambient = ctx.createGain();
  ambient.gain.value = 0.22;
  ambient.connect(master);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, 6);
  src.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 0.4;
  const swell = ctx.createGain();
  swell.gain.value = 0.6;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.11;
  const lfoAmt = ctx.createGain();
  lfoAmt.gain.value = 0.45;
  lfo.connect(lfoAmt).connect(swell.gain);
  const lfoF = ctx.createGain();
  lfoF.gain.value = 300;
  lfo.connect(lfoF).connect(lp.frequency);
  src.connect(lp).connect(swell).connect(ambient);
  src.start(); lfo.start();

  // el fogón: chasquidos sueltos
  crackle = window.setInterval(() => {
    if (!ctx || !on || document.hidden) return;
    if (Math.random() < 0.55) pop(0.03 * near * Math.random() + 0.01);
  }, 260);
}

function pop(vol: number) {
  const c = ctx!;
  const s = c.createBufferSource();
  const b = c.createBuffer(1, c.sampleRate * 0.03, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 4);
  s.buffer = b;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 1500 + Math.random() * 2500;
  const g = c.createGain();
  g.gain.value = vol;
  s.connect(hp).connect(g).connect(master!);
  s.start();
}

/** Una nota con envolvente corta. */
function tone(freq: number, at: number, dur: number, vol = 0.2, type: OscillatorType = 'triangle', slide = 0) {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master!);
  o.start(at); o.stop(at + dur + 0.05);
}

// escala pentatónica: suena «antigua» y nunca desafina
const PENTA = [262, 294, 330, 392, 440, 523, 587, 659, 784, 880];

export type Sfx = 'tap' | 'obra' | 'nivel' | 'premio' | 'recoger' | 'error' | 'zarpar';

export function play(kind: Sfx) {
  if (!on || !ctx) return;
  if (ctx.state === 'suspended') ctx.resume();
  const t = ctx.currentTime + 0.01;
  switch (kind) {
    case 'tap': tone(880, t, 0.05, 0.05, 'sine'); break;
    case 'obra': // golpes de mazo sobre madera
      tone(140, t, 0.16, 0.35, 'sine', 0.6); pop(0.12);
      tone(150, t + 0.18, 0.16, 0.3, 'sine', 0.6); setTimeout(() => pop(0.1), 180);
      break;
    case 'zarpar': tone(220, t, 0.5, 0.12, 'sine', 1.5); tone(330, t + 0.12, 0.5, 0.08, 'sine', 1.5); break;
    case 'recoger': tone(1046, t, 0.12, 0.12, 'sine'); tone(1318, t + 0.07, 0.18, 0.1, 'sine'); break;
    case 'error': tone(180, t, 0.18, 0.15, 'square', 0.8); break;
    case 'premio':
      [0, 2, 4, 5, 7].forEach((n, i) => tone(PENTA[n], t + i * 0.08, 0.35, 0.16));
      tone(PENTA[9], t + 0.42, 0.7, 0.12, 'sine');
      break;
    case 'nivel': // un tambor y una flauta que sube
      tone(90, t, 0.35, 0.5, 'sine', 0.5);
      tone(90, t + 0.22, 0.35, 0.4, 'sine', 0.5);
      [3, 4, 5, 7, 9].forEach((n, i) => tone(PENTA[n], t + 0.3 + i * 0.11, 0.45, 0.14, 'triangle'));
      tone(PENTA[9] * 2, t + 0.9, 0.9, 0.06, 'sine');
      break;
  }
}

export const sonidoActivo = () => on;

export function setSonido(v: boolean) {
  on = v;
  localStorage.setItem(KEY, v ? 'on' : 'off');
  if (!ctx && v) start();
  if (master && ctx) master.gain.setTargetAtTime(v ? 0.8 : 0, ctx.currentTime, 0.1);
}

/** En el mapa el ambiente baja: se oye más el mar que el fuego. */
export function setCerca(port: boolean) {
  near = port ? 1 : 0.4;
  if (ambient && ctx) ambient.gain.setTargetAtTime(port ? 0.22 : 0.3, ctx.currentTime, 0.5);
}

// El navegador solo deja sonar después de un toque.
export function initSfx() {
  const go = () => {
    if (on) start();
    window.removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
  };
  window.addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
  // un toque suave en cada botón
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button')) play('tap');
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else if (on) ctx.resume();
  });
  void crackle;
}
