import Phaser from 'phaser';
import { audioContext, bus, hz, isMuted, midi } from './Music';

/**
 * Efeitos sonoros do jogo, sintetizados em código (no mesmo estilo "videogame antigo" das músicas).
 * Uso: `sfx(cena, 'pulo')`. Respeitam o volume geral e o som desligado (tecla N).
 * Para criar um efeito novo, junte peças em RECIPES: `tone` (uma nota que pode deslizar), `noise` (chiado filtrado)
 * e `notes` (uma sequência de notas).
 */

type Wave = OscillatorType;

interface Tone {
  t: 'tone';
  wave: Wave;
  f0: number;
  f1: number;
  dur: number;
  vol: number;
  delay: number;
  attack: number;
}
interface Noise {
  t: 'noise';
  filter: BiquadFilterType;
  f0: number;
  f1: number;
  dur: number;
  vol: number;
  delay: number;
  q: number;
}
type Part = Tone | Noise;

const tone = (wave: Wave, f0: number, f1: number, dur: number, vol: number, delay = 0, attack = 0.004): Tone => ({ t: 'tone', wave, f0, f1, dur, vol, delay, attack });
const noise = (filter: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, delay = 0, q = 1): Noise => ({ t: 'noise', filter, f0, f1, dur, vol, delay, q });
/** sequência de notas ('C5', 'E5'...) com `step` segundos entre elas */
const notes = (wave: Wave, names: string[], step: number, dur: number, vol: number, delay = 0): Tone[] =>
  names.map((n, i) => tone(wave, hz(midi(n)), hz(midi(n)), dur, vol, delay + i * step));
/** sininho: nota com um harmônico agudo */
const bell = (name: string, dur: number, vol: number, delay = 0): Tone[] => [
  tone('sine', hz(midi(name)), hz(midi(name)), dur, vol, delay),
  tone('sine', hz(midi(name)) * 4, hz(midi(name)) * 4, dur * 0.5, vol * 0.25, delay),
];

/** O catálogo de efeitos. */
const RECIPES = {
  // ---- combate
  shoot: [tone('square', 950, 480, 0.07, 0.035)],
  hit: [noise('bandpass', 2600, 1400, 0.05, 0.14), tone('square', 320, 170, 0.06, 0.06)],
  defeat: [tone('square', 640, 110, 0.2, 0.06), noise('lowpass', 3200, 300, 0.22, 0.14, 0.02)],
  hurt: [tone('sawtooth', 280, 90, 0.24, 0.12), noise('bandpass', 1300, 400, 0.16, 0.2)],
  ko: [tone('triangle', 520, 60, 0.75, 0.16), tone('square', 260, 30, 0.75, 0.04)],
  punch: [noise('lowpass', 1800, 300, 0.07, 0.2), tone('sine', 180, 70, 0.08, 0.14)],
  block: [tone('square', 1400, 1200, 0.05, 0.05), tone('square', 2100, 1800, 0.05, 0.03, 0.03)],
  bow: [tone('triangle', 330, 170, 0.16, 0.12), noise('highpass', 3000, 1500, 0.08, 0.06)],
  thud: [tone('sine', 120, 45, 0.18, 0.25), noise('lowpass', 900, 150, 0.15, 0.15)],
  // ---- chefões
  warning: [0, 1, 2, 3, 4, 5].map((i) => tone('square', i % 2 ? 660 : 880, i % 2 ? 660 : 880, 0.11, 0.07, i * 0.13)),
  boss_hit: [tone('sine', 150, 55, 0.12, 0.22), noise('bandpass', 2000, 700, 0.08, 0.12)],
  boss_defeat: [
    noise('lowpass', 2400, 90, 1.4, 0.32),
    tone('sine', 140, 30, 1.1, 0.25),
    noise('lowpass', 1600, 200, 0.4, 0.2, 0.35),
    noise('lowpass', 1600, 200, 0.4, 0.18, 0.7),
  ],
  // ---- itens
  heart: [...notes('triangle', ['E6', 'A6'], 0.07, 0.12, 0.13)],
  gem: [...notes('square', ['B5', 'E6'], 0.06, 0.1, 0.05)],
  revive: [...notes('triangle', ['C5', 'E5', 'G5', 'C6', 'E6'], 0.05, 0.14, 0.12)],
  powerup: [...notes('square', ['G5', 'C6', 'E6', 'G6'], 0.045, 0.1, 0.045)],
  checkpoint: [...bell('E6', 0.5, 0.12), ...bell('B6', 0.6, 0.11, 0.1)],
  // ---- movimento
  jump: [tone('square', 260, 560, 0.1, 0.03)],
  bounce: [tone('sine', 170, 760, 0.2, 0.15), tone('sine', 760, 520, 0.1, 0.06, 0.2)],
  crumble: [noise('lowpass', 1100, 180, 0.28, 0.13), tone('square', 95, 60, 0.12, 0.05)],
  splash: [noise('bandpass', 1800, 350, 0.35, 0.16, 0, 0.8), tone('sine', 400, 120, 0.12, 0.05)],
  // ---- menus
  menu_move: [tone('square', 1250, 1250, 0.03, 0.035)],
  menu_ok: [...notes('square', ['C6', 'G6'], 0.06, 0.08, 0.05)],
  menu_back: [...notes('square', ['G5', 'C5'], 0.06, 0.08, 0.045)],
  ready: [...notes('triangle', ['E5', 'A5'], 0.07, 0.12, 0.12)],
  pause: [...notes('square', ['E6', 'B5'], 0.07, 0.08, 0.04)],
  beep: [tone('square', 880, 880, 0.09, 0.05)],
  go: [tone('square', 1760, 1760, 0.22, 0.05)],
  // ---- vitória / derrota (vinhetas)
  victory: [
    ...notes('square', ['C5', 'E5', 'G5'], 0.11, 0.1, 0.05),
    tone('square', hz(midi('C6')), hz(midi('C6')), 0.55, 0.05, 0.33),
    ...notes('triangle', ['C4', 'G4', 'C5'], 0.11, 0.3, 0.12),
    ...bell('E7', 0.6, 0.05, 0.33),
  ],
  gameover: [...notes('square', ['G4', 'Eb4', 'C4'], 0.22, 0.2, 0.05), tone('triangle', hz(midi('G3')), hz(midi('C3')), 0.9, 0.14, 0.66)],
  // ---- fases
  dupla: [...notes('square', ['E6', 'A6', 'C#7'], 0.06, 0.2, 0.06)],
  serve: [...bell('C7', 0.7, 0.12), ...bell('E7', 0.7, 0.08, 0.08)],
  fail: [tone('sawtooth', 120, 100, 0.32, 0.07), tone('sawtooth', 126, 104, 0.32, 0.05)],
  chop: [noise('bandpass', 3200, 2500, 0.035, 0.16, 0, 3)],
  fire: [noise('bandpass', 700, 1600, 0.3, 0.22), tone('triangle', 200, 400, 0.2, 0.06)],
  beacon: [...bell('G5', 0.9, 0.1), ...bell('D6', 0.9, 0.08, 0.06), ...bell('G6', 1.0, 0.07, 0.12)],
  thunder: [noise('lowpass', 500, 60, 1.3, 0.35), tone('sine', 70, 35, 0.8, 0.18)],
  ice_build: [...bell('B6', 0.25, 0.07), ...bell('E7', 0.25, 0.05, 0.03), noise('highpass', 7000, 5000, 0.06, 0.04)],
  ice_melt: [noise('highpass', 5000, 1800, 0.25, 0.035)],
  freeze: [tone('sine', 500, 2400, 0.35, 0.09), ...bell('B6', 0.5, 0.06, 0.25), ...bell('F#7', 0.5, 0.05, 0.32)],
  chime: [...bell('E7', 0.3, 0.08)],
  shatter: [noise('highpass', 8000, 2500, 0.7, 0.22), ...['C7', 'G6', 'E7', 'B6', 'D7'].flatMap((n, i) => bell(n, 0.4, 0.05, 0.04 + i * 0.06))],
  // ---- ataque especial
  special_ready: [...notes('square', ['C6', 'E6', 'G6', 'C7'], 0.05, 0.16, 0.05), ...bell('C7', 0.5, 0.08, 0.2)],
  special: [tone('sawtooth', 220, 880, 0.25, 0.14), noise('bandpass', 600, 3000, 0.3, 0.12), ...bell('G6', 0.5, 0.1, 0.1)],
  // ---- história
  text: [tone('square', 1320, 1320, 0.022, 0.014)],
  knock: [tone('sine', 190, 110, 0.07, 0.3), noise('lowpass', 900, 300, 0.05, 0.2), tone('sine', 190, 110, 0.07, 0.3, 0.2), noise('lowpass', 900, 300, 0.05, 0.2, 0.2)],
  door: [tone('triangle', 300, 520, 0.35, 0.03), tone('triangle', 330, 560, 0.3, 0.02, 0.08)],
  magic: [...notes('triangle', ['C6', 'E6', 'G6', 'C7', 'E7'], 0.06, 0.4, 0.06), ...bell('G7', 0.8, 0.04, 0.3)],
  wind: [noise('bandpass', 300, 1400, 1.6, 0.16, 0, 2), noise('bandpass', 900, 400, 1.2, 0.1, 0.5, 3)],
  page: [noise('highpass', 4000, 2500, 0.08, 0.06)],
  pop: [tone('sine', 400, 1100, 0.1, 0.12), ...bell('C7', 0.3, 0.05, 0.05)],
  thaw: [...notes('triangle', ['C5', 'E5', 'G5', 'C6', 'E6', 'G6'], 0.12, 1.4, 0.07), ...bell('C7', 1.5, 0.05, 0.7)],
  // ---- fase bônus: a voz dos bichinhos (botão FALAR)
  // Bob, o porquinho-da-índia: "cuim cuim cuim" (três assobios agudos que sobem)
  wheek: [0, 0.14, 0.28].flatMap((d, i) => [
    tone('sine', 950 + i * 60, 2500 + i * 120, 0.11, 0.1, d, 0.012),
    tone('triangle', 1900 + i * 120, 5000 + i * 240, 0.09, 0.025, d, 0.012),
  ]),
  // Piter, o poodle: "au au" (dois latidos curtos e agudinhos)
  bark: [0, 0.2].flatMap((d) => [
    tone('sawtooth', 620, 300, 0.1, 0.09, d, 0.006),
    tone('square', 480, 230, 0.09, 0.04, d, 0.006),
    noise('bandpass', 1500, 700, 0.08, 0.12, d, 1.5),
  ]),
} satisfies Record<string, Part[]>;

export type SfxName = keyof typeof RECIPES;

/** Intervalo mínimo entre dois iguais (evita "metralhadora" quando muita coisa acontece junto). */
const MIN_GAP: Partial<Record<SfxName, number>> = { shoot: 0.06, hit: 0.04, chop: 0.12, ice_melt: 0.15, text: 0.03, page: 0.05, menu_move: 0.03, boss_hit: 0.08, gem: 0.03 };
const last = new Map<string, number>();
const noiseBuf = new WeakMap<BaseAudioContext, AudioBuffer>();
/** volume dos efeitos em relação à música */
const SFX_VOLUME = 2.2;

function noiseBuffer(ctx: BaseAudioContext) {
  let b = noiseBuf.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseBuf.set(ctx, b);
  }
  return b;
}

/** Agenda as peças de um efeito no instante `start` (segundos do contexto de áudio). */
function schedule(ctx: BaseAudioContext, out: AudioNode, name: SfxName, start: number, volume: number, pitch = 1) {
  for (const p of RECIPES[name] as Part[]) {
    const t = start + p.delay;
    const g = ctx.createGain();
    g.connect(out);
    const peak = p.vol * volume * SFX_VOLUME;
    if (p.t === 'tone') {
      const o = ctx.createOscillator();
      o.type = p.wave;
      o.frequency.setValueAtTime(p.f0 * pitch, t);
      if (p.f1 !== p.f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, p.f1 * pitch), t + p.dur);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + p.attack);
      g.gain.exponentialRampToValueAtTime(0.0005, t + p.dur);
      o.connect(g);
      o.start(t);
      o.stop(t + p.dur + 0.05);
    } else {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      const f = ctx.createBiquadFilter();
      f.type = p.filter;
      f.Q.value = p.q;
      f.frequency.setValueAtTime(p.f0 * pitch, t);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, p.f1 * pitch), t + p.dur);
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + p.dur);
      src.connect(f).connect(g);
      src.start(t);
      src.stop(t + p.dur + 0.05);
    }
  }
}

/** Duração aproximada de um efeito (segundos). */
const length = (name: SfxName) => Math.max(...(RECIPES[name] as Part[]).map((p) => p.delay + p.dur));

/** Efeitos que mudam um pouco de tom (±7%) e de volume a cada vez que tocam. */
const VARY = new Set<string>(['shoot', 'hit', 'defeat', 'hurt', 'punch', 'block', 'bow', 'thud', 'boss_hit', 'jump', 'bounce', 'crumble', 'splash', 'pop', 'chop', 'shatter', 'knock', 'ice_build', 'ice_melt', 'fire', 'serve', 'fail', 'wheek', 'bark']);
const VARY_AMOUNT = 0.07;

/** Toca um efeito sonoro. */
export function sfx(scene: Phaser.Scene, name: SfxName, volume = 1) {
  const ctx = audioContext(scene);
  if (!ctx || ctx.state !== 'running' || isMuted()) return;
  const now = ctx.currentTime;
  const gap = MIN_GAP[name] ?? 0.02;
  if (now - (last.get(name) ?? -9) < gap) return;
  last.set(name, now);
  // os sons "de ação" variam um pouquinho de tom a cada vez (não soam repetidos); os musicais ficam afinados
  const pitch = VARY.has(name) ? 1 + (Math.random() * 2 - 1) * VARY_AMOUNT : 1;
  schedule(ctx, bus(ctx, 'sfx'), name, now + 0.005, volume * (VARY.has(name) ? 0.92 + Math.random() * 0.16 : 1), pitch);
}

/** Gera um áudio com vários efeitos em sequência (para ouvir fora do jogo). */
export async function renderSfx(names: SfxName[], pause = 0.45, sampleRate = 44100): Promise<AudioBuffer> {
  const total = names.reduce((s, n) => s + length(n) + pause, 0.3);
  const ctx = new OfflineAudioContext(1, Math.ceil(sampleRate * total), sampleRate);
  let t = 0.2;
  for (const n of names) {
    schedule(ctx, ctx.destination, n, t, 1);
    t += length(n) + pause;
  }
  return ctx.startRendering();
}

/** Para listar/ouvir todos (ex.: numa tela de teste). */
export const SFX_NAMES = Object.keys(RECIPES) as SfxName[];
