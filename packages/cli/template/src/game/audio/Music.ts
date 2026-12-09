import Phaser from 'phaser';
import { storageKey } from '../save';

/**
 * Motor de música do jogo: sintetizador "chiptune" feito com Web Audio (sem arquivos de áudio).
 *
 * Uma música é escrita como texto (acordes + melodia por compasso, ver `SongDef`) e o acompanhamento
 * (baixo, acordes, bateria) é gerado a partir do estilo. O relógio da música vem do próprio áudio
 * (`AudioContext.currentTime`), então dá para sincronizar o jogo com ela (fase de ritmo).
 *
 * Som ligado/desligado fica salvo no navegador (`setMuted`).
 */

// ------------------------------------------------------------------ notas

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'C#5' / 'Bb4' → número MIDI (C4 = 60). */
export function midi(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`nota inválida: ${name}`);
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

export const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

// ------------------------------------------------------------------ músicas

export type Style = 'waltz' | 'polka' | 'dance' | 'boss' | 'ballad' | 'desert' | 'calypso' | 'musette' | 'march'
  | 'folk' | 'gallop' | 'island' | 'wind' | 'gamelan' | 'celtic' | 'swing' | 'martial' | 'winter';
export type Lead = 'flute' | 'square' | 'pulse' | 'steel' | 'accordion' | 'whistle' | 'pluck' | 'pipes' | 'clarinet' | 'erhu' | 'celesta';

export interface SectionDef {
  /** um acorde por compasso, separados por espaço ('|' é ignorado): 'F Dm Bb C' (m = menor, dim = diminuto) */
  chords: string;
  /** notas da melodia, compassos separados por '|': 'A4:1 C5:1 F5:1 | A5:2 G5:1' — 'r:1' = pausa (duração em tempos) */
  melody: string;
}

export interface SongDef {
  id: string;
  title: string;
  bpm: number;
  /** tempos por compasso (3 = valsa) */
  beats: number;
  style: Style;
  lead: Lead;
  /** compassos só de acompanhamento antes da melodia (a contagem "3, 2, 1") */
  intro: number;
  sections: Record<string, SectionDef>;
  /** ordem das seções */
  form: string[];
  /** repete a forma para sempre (depois da introdução) */
  loop?: boolean;
  /** volume desta música (1 = normal), para todas soarem parecidas */
  volume?: number;
  /** balanço de jazz: as colcheias do contratempo atrasam (tocam em 2/3 do tempo) */
  swing?: boolean;
}

export interface MelodyNote {
  /** tempo (em tempos, contando a introdução) em que a nota começa */
  beat: number;
  dur: number;
  midi: number;
  /** compasso (contando a introdução) */
  bar: number;
  /** índice da seção em `form` */
  part: number;
}

interface Chord {
  root: number;
  tones: number[];
}

export interface ParsedSong {
  def: SongDef;
  beatSec: number;
  /** melodia de UMA passada pela forma */
  melody: MelodyNote[];
  /** acorde de cada compasso de uma passada (introdução incluída) */
  chords: Chord[];
  introBeats: number;
  /** duração (em tempos) da forma, sem a introdução */
  bodyBeats: number;
  totalBeats: number;
}

function parseChord(s: string): Chord {
  // C, Cm, Cdim, C7 (com sétima), Cm7, Cmaj7
  const m = /^([A-G][#b]?)(maj7|m7|7|m|dim)?$/.exec(s);
  if (!m) throw new Error(`acorde inválido: ${s}`);
  const root = midi(`${m[1]}3`);
  const q = m[2] ?? '';
  const third = q === 'm' || q === 'm7' || q === 'dim' ? 3 : 4;
  const fifth = q === 'dim' ? 6 : 7;
  const tones = [root, root + third, root + fifth];
  if (q === '7' || q === 'm7') tones.push(root + 10);
  if (q === 'maj7') tones.push(root + 11);
  return { root, tones };
}

export function parseSong(def: SongDef): ParsedSong {
  const melody: MelodyNote[] = [];
  const chords: Chord[] = [];
  const introBeats = def.intro * def.beats;
  let bar = 0;
  const first = parseChord(def.sections[def.form[0]].chords.split(/[\s|]+/).filter(Boolean)[0]);
  for (let i = 0; i < def.intro; i++) chords[bar++] = first;
  def.form.forEach((name, part) => {
    const sec = def.sections[name];
    const cs = sec.chords.split(/[\s|]+/).filter(Boolean).map(parseChord);
    const bars = sec.melody.split('|').map((b) => b.trim());
    if (import.meta.env.DEV && cs.length !== bars.length) console.warn(`[música] ${def.id}/${name}: ${cs.length} acordes x ${bars.length} compassos`);
    bars.forEach((b, i) => {
      let t = 0;
      for (const tok of b.split(/\s+/).filter(Boolean)) {
        const [n, d] = tok.split(':');
        const dur = Number(d);
        if (n !== 'r') melody.push({ beat: bar * def.beats + t, dur, midi: midi(n), bar, part });
        t += dur;
      }
      if (import.meta.env.DEV && Math.abs(t - def.beats) > 1e-6) console.warn(`[música] ${def.id}/${name} compasso ${i + 1}: ${t} tempos`);
      chords[bar++] = cs[i] ?? cs[cs.length - 1];
    });
  });
  const totalBeats = bar * def.beats;
  return { def, beatSec: 60 / def.bpm, melody, chords, introBeats, bodyBeats: totalBeats - introBeats, totalBeats };
}

// ------------------------------------------------------------------ eventos (o que tocar)

type Kind = 'lead' | 'bass' | 'chord' | 'arp' | 'pad' | 'kick' | 'snare' | 'hat' | 'tom' | 'gong';
interface Ev {
  beat: number;
  dur: number;
  kind: Kind;
  midi?: number;
  vel: number;
}

/** Acompanhamento de um compasso, conforme o estilo. */
function accompaniment(style: Style, beats: number, b0: number, c: Chord): Ev[] {
  const ev: Ev[] = [];
  const add = (beat: number, dur: number, kind: Kind, m?: number, vel = 1) => ev.push({ beat: b0 + beat, dur, kind, midi: m, vel });
  const up = (m: number) => m + 12;
  switch (style) {
    case 'waltz':
      add(0, 1, 'bass', c.root - 12);
      for (const t of [1, 2]) for (const m of c.tones) add(t, 0.45, 'chord', up(m), 0.8);
      add(0, 0.2, 'hat', undefined, 0.35);
      break;
    case 'polka':
      add(0, 1, 'bass', c.root - 12);
      add(2, 1, 'bass', c.root - 12 + 7);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.4, 'chord', up(m), 0.9);
      add(0, 0.2, 'kick');
      add(2, 0.2, 'kick');
      add(1, 0.2, 'snare', undefined, 0.7);
      add(3, 0.2, 'snare', undefined, 0.7);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, 0.5);
      break;
    case 'dance':
      for (let t = 0; t < beats; t += 0.5) add(t, 0.45, 'bass', c.root - 12 + ((t * 2) % 2 ? 12 : 0), 0.9);
      for (let t = 0; t < beats; t++) add(t, 0.2, 'kick');
      add(1, 0.2, 'snare');
      add(3, 0.2, 'snare');
      for (let t = 0.5; t < beats; t += 1) add(t, 0.1, 'hat', undefined, 0.7);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.4, 'arp', up(c.tones[i % 3]) + (i % 6 >= 3 ? 12 : 0), 0.6);
      break;
    case 'ballad':
      // baixo em mínimas, arpejo suave em colcheias e uma "cama" de fundo
      add(0, 1.9, 'bass', c.root - 12, 0.9);
      add(2, 1.9, 'bass', c.root - 12 + 7, 0.75);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.45, 'arp', up(c.tones[[0, 1, 2, 1][i % 4]]) + (i % 8 >= 4 ? 12 : 0), 0.45);
      add(0, beats, 'pad', c.tones[1] + 12, 0.5);
      add(0, 0.2, 'kick', undefined, 0.45);
      for (let t = 0.5; t < beats; t += 1) add(t, 0.1, 'hat', undefined, 0.25);
      break;
    case 'desert':
      // ritmo de darbuka (maqsum): DUM tek . tek DUM . tek . — e um bordão grave contínuo na tônica
      add(0, 0.2, 'kick', undefined, 0.8);
      add(2, 0.2, 'kick', undefined, 0.7);
      for (const t of [0.5, 1.5, 3]) add(t, 0.15, 'snare', undefined, 0.45);
      for (const t of [1, 2.5, 3.5]) add(t, 0.1, 'hat', undefined, 0.35);
      add(0, 1.5, 'bass', c.root - 12, 0.9);
      add(2, 0.5, 'bass', c.root - 12, 0.8);
      add(3, 1, 'bass', c.root - 12 + 7, 0.7);
      // "cordas dedilhadas" curtinhas nos teks
      for (const t of [0.5, 1.5, 3]) for (const m of c.tones) add(t, 0.3, 'chord', up(m), 0.9);
      add(0, beats, 'pad', c.root + 12, 0.45);
      break;
    case 'calypso':
      // baixo sincopado (o "balanço" do Caribe), acordes curtinhos nos contratempos, chocalho e bongôs
      add(0, 1.4, 'bass', c.root - 12, 1);
      add(1.5, 0.45, 'bass', c.root - 12, 0.8);
      add(2, 0.9, 'bass', c.root - 12 + 7, 0.9);
      add(3, 0.9, 'bass', c.tones[1] - 12, 0.85);
      for (let t = 0.5; t < beats; t += 1) for (const m of c.tones) add(t, 0.22, 'chord', up(m), 1);
      add(0, 0.2, 'kick', undefined, 0.6);
      add(2, 0.2, 'kick', undefined, 0.5);
      for (const t of [1.5, 3]) add(t, 0.12, 'snare', undefined, 0.35);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.08, 'hat', undefined, t % 1 ? 0.45 : 0.25);
      break;
    case 'musette': {
      // valsa francesa de acordeão: "um-pá-pá", com o baixo alternando tônica e quinta a cada compasso
      const alt = Math.round(b0 / beats) % 2 ? 7 - 12 : 0;
      add(0, 0.9, 'bass', c.root - 12 + alt, 1.1);
      for (const t of [1, 2]) for (const m of c.tones) add(t, 0.35, 'chord', up(m), 1.3);
      add(0, 0.15, 'kick', undefined, 0.35);
      for (const t of [1, 2]) add(t, 0.06, 'hat', undefined, 0.3);
      break;
    }
    case 'march':
      // marchinha de trabalho: baixo "pum-pum" (tônica e quinta), acordes curtos nos contratempos,
      // bloquinho de madeira marcando o passo e um sininho de glockenspiel no começo do compasso
      add(0, 0.5, 'bass', c.root - 12, 1);
      add(2, 0.5, 'bass', c.root - 12 + 7, 0.9);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.25, 'chord', up(m), 1.1);
      add(0, 0.15, 'kick', undefined, 0.5);
      add(2, 0.15, 'kick', undefined, 0.4);
      for (const t of [1, 3]) add(t, 0.1, 'snare', undefined, 0.25);
      for (let t = 0; t < beats; t += 1) add(t, 0.05, 'hat', undefined, 0.5);
      add(0, 0.5, 'arp', c.tones[2] + 24, 0.5);
      break;
    case 'folk':
      // 6/8 (cada "tempo" é uma colcheia): violão batido (cordas levemente defasadas), baixo em tônica e quinta, pandeirola
      add(0, 1.5, 'bass', c.root - 12, 1);
      add(3, 1.5, 'bass', c.root - 12 + 7, 0.9);
      for (const t of [0, 2, 3, 5]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.04, 0.8, 'chord', up(m), t % 3 ? 0.75 : 1));
      add(0, 0.15, 'kick', undefined, 0.4);
      for (const t of [2, 5]) add(t, 0.08, 'hat', undefined, 0.45);
      for (const t of [1, 4]) add(t, 0.06, 'hat', undefined, 0.2);
      break;
    case 'gallop':
      // galope apressado: "pum-pá" no baixo, acordes nos contratempos, e o tique-taque do relógio a cada tempo
      for (let t = 0; t < beats; t++) add(t, 0.45, 'bass', c.root - 12 + (t % 2 ? 7 : 0), 1);
      for (let t = 0.5; t < beats; t += 1) for (const m of c.tones.slice(0, 3)) add(t, 0.22, 'chord', up(m), 0.9);
      add(0, 0.15, 'kick', undefined, 0.6);
      add(2, 0.15, 'kick', undefined, 0.5);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.4);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.06, 'hat', undefined, 0.25);
      for (let t = 0; t < beats; t++) add(t, 0.1, 'arp', c.root + (t % 2 ? 31 : 36), 0.3);
      break;
    case 'island':
      // tambores de tora (agudo/grave), ukulele batido, baixo e um tambor grande nos tempos fortes
      add(0, 1, 'bass', c.root - 12, 1);
      add(2, 1, 'bass', c.root - 12, 0.9);
      add(3, 1, 'bass', c.root - 12 + 7, 0.85);
      for (const t of [0, 1, 1.5, 2.5, 3]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.03, 0.3, 'chord', up(m) + 12, t % 1 ? 0.6 : 0.85));
      for (const [t, hi] of [
        [0, 1],
        [0.5, 0],
        [1, 1],
        [1.75, 1],
        [2, 0],
        [2.5, 1],
        [3, 1],
        [3.5, 0],
      ] as const)
        add(t, 0.2, 'tom', hi ? 64 : 57, hi ? 0.7 : 0.8);
      add(0, 0.2, 'kick', undefined, 0.7);
      add(2, 0.2, 'kick', undefined, 0.6);
      break;
    case 'wind':
      // cordas suaves de fundo, harpa subindo em arpejo, baixo longo e um tambor de moldura batendo como coração
      add(0, beats, 'pad', c.tones[1] + 12, 0.9);
      add(0, beats - 0.1, 'bass', c.root - 12, 0.7);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.45, 'arp', up(c.tones[i % 3]) + (i >= beats ? 12 : 0), 0.5);
      add(0, 0.2, 'kick', undefined, 0.55);
      add(0.5, 0.2, 'kick', undefined, 0.3);
      add(2, 0.2, 'kick', undefined, 0.45);
      add(2.5, 0.2, 'kick', undefined, 0.25);
      break;
    case 'gamelan':
      // gongo grande no começo do compasso, sininhos de metal entrelaçados, tambores (kendang)
      add(0, beats, 'gong', c.root - 12, Math.round(b0 / beats) % 2 ? 0.45 : 0.75);
      add(2, 2, 'gong', c.root + 7 - 12, 0.3);
      add(0, 1, 'bass', c.root - 12, 0.9);
      add(2, 1, 'bass', c.root - 12, 0.8);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.3, 'arp', up(c.tones[[0, 2, 1, 2][i % 4]]) + 12, i % 2 ? 0.35 : 0.5);
      for (const t of [0, 1.75, 2.5]) add(t, 0.15, 'kick', undefined, 0.6);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.45);
      add(3.5, 0.2, 'tom', 62, 0.6);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.05, 'hat', undefined, 0.22);
      break;
    case 'celtic':
      // jiga 6/8: bordão de gaita (tônica + quinta), bodhrán, violão "picado" e baixo
      add(0, beats, 'pad', c.root + 12, 0.8);
      add(0, 2.5, 'bass', c.root - 12, 0.9);
      add(3, 2.5, 'bass', c.root - 12 + 7, 0.8);
      for (const t of [0, 3]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.03, 0.4, 'chord', up(m), 0.9));
      add(0, 0.15, 'kick', undefined, 0.7);
      add(3, 0.15, 'kick', undefined, 0.5);
      for (const t of [2, 5]) add(t, 0.1, 'snare', undefined, 0.3);
      for (const t of [1, 4]) add(t, 0.06, 'hat', undefined, 0.25);
      break;
    case 'swing': {
      // jazz de Nova Orleans: baixo andando (uma nota por tempo), piano nos tempos 2 e 4, prato de condução
      const walk = [c.tones[0], c.tones[1], c.tones[2], c.tones[3] ?? c.tones[2] + 2];
      for (let t = 0; t < beats; t++) add(t, 0.9, 'bass', walk[t % 4] - 12, t % 2 ? 0.85 : 1);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.4, 'chord', up(m), 0.85);
      for (const t of [0, 1, 1.5, 2, 3, 3.5]) add(t, 0.1, 'hat', undefined, t % 1 ? 0.3 : 0.45);
      add(0, 0.15, 'kick', undefined, 0.3);
      for (const t of [1, 3]) add(t, 0.1, 'snare', undefined, 0.2);
      break;
    }
    case 'martial':
      // tambores de guerra (taikô), gongo, alaúde (pipa) dedilhado e baixo
      add(0, beats, 'gong', c.root - 12, 0.4);
      add(0, 1.5, 'bass', c.root - 12, 1);
      add(2, 1, 'bass', c.root - 12, 0.85);
      for (const [t, v] of [
        [0, 1],
        [0.75, 0.55],
        [2, 0.9],
      ] as const)
        add(t, 0.2, 'kick', undefined, v);
      for (const [t, m] of [
        [2.5, 52],
        [3, 55],
        [3.25, 55],
        [3.5, 59],
      ] as const)
        add(t, 0.2, 'tom', m, 0.7);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.45);
      for (const t of [0.5, 1.5, 2.5]) for (const m of c.tones.slice(0, 3)) add(t, 0.25, 'chord', up(m), 0.75);
      break;
    case 'winter':
      // inverno nórdico: "coro" suave ao fundo, caixinha de música em arpejo, tímpano e um brilho de sininho
      add(0, beats, 'pad', c.tones[1] + 12, 0.9);
      add(0, beats, 'pad', c.root + 12, 0.6);
      add(0, beats - 0.2, 'bass', c.root - 12, 0.75);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.4, 'arp', up(c.tones[[0, 2, 1, 2][i % 4]]) + 12, i % 2 ? 0.3 : 0.45);
      add(0, 0.3, 'tom', c.root + 12 - 24, 0.6);
      add(2, 0.3, 'tom', c.root + 12 - 24, 0.4);
      for (let t = 0.5; t < beats; t += 1) add(t, 0.05, 'hat', undefined, 0.15);
      break;
    case 'boss':
      for (let t = 0; t < beats; t += 0.5) add(t, 0.4, 'bass', c.root - 12, t % 1 ? 0.7 : 1);
      add(0, 0.2, 'kick');
      add(1.5, 0.2, 'kick');
      add(2, 0.2, 'kick');
      add(1, 0.2, 'snare');
      add(3, 0.2, 'snare');
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, 0.5);
      add(0, beats, 'pad', c.tones[1] + 12, 0.8);
      break;
  }
  return ev;
}

function buildEvents(song: ParsedSong, fromBar: number, toBar: number): Ev[] {
  const { def } = song;
  const ev: Ev[] = [];
  for (let bar = fromBar; bar < toBar; bar++) ev.push(...accompaniment(def.style, def.beats, bar * def.beats, song.chords[bar]));
  for (const n of song.melody) if (n.bar >= fromBar && n.bar < toBar) ev.push({ beat: n.beat, dur: n.dur, kind: 'lead', midi: n.midi, vel: 1 });
  if (def.swing) {
    // colcheias "balançadas": o que cai na metade do tempo passa para 2/3 do tempo
    const sw = (x: number) => {
      const f = x - Math.floor(x);
      return Math.abs(f - 0.5) < 1e-6 ? Math.floor(x) + 2 / 3 : x;
    };
    for (const e of ev) {
      const start = sw(e.beat);
      e.dur = Math.max(0.05, sw(e.beat + e.dur) - start);
      e.beat = start;
    }
  }
  return ev.sort((a, b) => a.beat - b.beat);
}

// ------------------------------------------------------------------ áudio

const MUTE_KEY = storageKey('sound');
let muted = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) === 'off';
  } catch {
    return false;
  }
})();
const masters = new WeakMap<AudioContext, GainNode>();
const noises = new WeakMap<AudioContext, AudioBuffer>();
const pulses = new WeakMap<AudioContext, Record<string, PeriodicWave>>();
const MASTER_VOLUME = 0.55;

export function audioContext(scene: Phaser.Scene): AudioContext | undefined {
  const s = scene.sound as Phaser.Sound.WebAudioSoundManager;
  return s && 'context' in s ? s.context : undefined;
}

/** Saída principal (volume geral + som ligado/desligado). */
export function master(ctx: AudioContext) {
  let g = masters.get(ctx);
  if (!g) {
    g = ctx.createGain();
    g.gain.value = muted ? 0 : MASTER_VOLUME;
    g.connect(ctx.destination);
    masters.set(ctx, g);
  }
  return g;
}

export const isMuted = () => muted;

// ------------------------------------------------------------------ volumes (tela de OPÇÕES)

/** Volume da música e dos efeitos, de 0 a 1 (fica salvo no navegador). */
export type VolumeKind = 'music' | 'sfx';
const VOLUME_KEY = storageKey('volume');
const volumes: Record<VolumeKind, number> = (() => {
  const v = { music: 0.6, sfx: 1 }; // padrão (até a pessoa mudar nas OPÇÕES)
  try {
    const raw = JSON.parse(localStorage.getItem(VOLUME_KEY) ?? '{}') as Partial<Record<VolumeKind, number>>;
    for (const k of ['music', 'sfx'] as VolumeKind[]) if (typeof raw[k] === 'number') v[k] = Math.min(1, Math.max(0, raw[k]!));
  } catch {
    /* sem localStorage */
  }
  return v;
})();
const buses: Record<VolumeKind, WeakMap<AudioContext, GainNode>> = { music: new WeakMap(), sfx: new WeakMap() };

/** Canal da música ou dos efeitos (passa pelo volume geral). */
export function bus(ctx: AudioContext, kind: VolumeKind) {
  let g = buses[kind].get(ctx);
  if (!g) {
    g = ctx.createGain();
    g.gain.value = volumes[kind];
    g.connect(master(ctx));
    buses[kind].set(ctx, g);
  }
  return g;
}

export const getVolume = (kind: VolumeKind) => volumes[kind];

/** Muda o volume (0 a 1) e salva. */
export function setVolume(scene: Phaser.Scene, kind: VolumeKind, value: number) {
  volumes[kind] = Math.round(Math.min(1, Math.max(0, value)) * 10) / 10;
  try {
    localStorage.setItem(VOLUME_KEY, JSON.stringify(volumes));
  } catch {
    /* sem localStorage */
  }
  const ctx = audioContext(scene);
  if (ctx) bus(ctx, kind).gain.setTargetAtTime(volumes[kind], ctx.currentTime, 0.02);
}

/** Liga/desliga todo o som (fica salvo). */
export function setMuted(scene: Phaser.Scene, value: boolean) {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? 'off' : 'on');
  } catch {
    /* sem localStorage */
  }
  const ctx = audioContext(scene);
  if (ctx) master(ctx).gain.setTargetAtTime(value ? 0 : MASTER_VOLUME, ctx.currentTime, 0.02);
}

function noise(ctx: AudioContext) {
  let b = noises.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noises.set(ctx, b);
  }
  return b;
}

/** Onda quadrada "fina" (pulso de 25% / 12,5%), o som clássico de videogame antigo. */
function pulse(ctx: AudioContext, duty: number) {
  let p = pulses.get(ctx);
  if (!p) pulses.set(ctx, (p = {}));
  const k = String(duty);
  if (!p[k]) {
    const n = 32;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let i = 1; i < n; i++) im[i] = (2 / (i * Math.PI)) * Math.sin(i * Math.PI * duty);
    p[k] = ctx.createPeriodicWave(re, im);
  }
  return p[k];
}

/** Toca uma nota/batida no instante `t` (segundos do AudioContext). */
function play(ctx: AudioContext, out: AudioNode, lead: Lead, kind: Kind, t: number, dur: number, m = 60, vel = 1) {
  const g = ctx.createGain();
  g.connect(out);
  const env = (peak: number, a: number, rel: number, sustain = 0.8) => {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak * sustain, t + Math.max(a, dur - rel));
    g.gain.linearRampToValueAtTime(0, t + dur + rel);
  };
  const osc = (type: OscillatorType | PeriodicWave, f: number) => {
    const o = ctx.createOscillator();
    if (type instanceof PeriodicWave) o.setPeriodicWave(type);
    else o.type = type;
    o.frequency.value = f;
    o.connect(g);
    o.start(t);
    o.stop(t + dur + 0.3);
    return o;
  };
  const noiseHit = (filter: BiquadFilterType, f: number, peak: number, decay: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx);
    const bq = ctx.createBiquadFilter();
    bq.type = filter;
    bq.frequency.value = f;
    src.connect(bq).connect(g);
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    src.start(t);
    src.stop(t + decay + 0.05);
  };
  switch (kind) {
    case 'lead': {
      const len = Math.max(0.08, dur * 0.92);
      dur = len;
      if (lead === 'flute') {
        env(0.2 * vel, 0.03, 0.08, 0.85);
        const o = osc('triangle', hz(m));
        const lfo = ctx.createOscillator();
        const depth = ctx.createGain();
        lfo.frequency.value = 5.5;
        depth.gain.value = hz(m) * 0.006;
        lfo.connect(depth).connect(o.frequency);
        lfo.start(t + 0.12);
        lfo.stop(t + dur + 0.3);
        const o2 = osc('sine', hz(m + 12));
        const g2 = ctx.createGain();
        o2.disconnect();
        g2.gain.value = 0.25;
        o2.connect(g2).connect(g);
      } else if (lead === 'steel') {
        // tambor de aço: batida brilhante que soa e vai sumindo (parciais 1x, 2x e um pouquinho "fora" em 3x)
        const ring = Math.min(1.1, dur + 0.45);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.2 * vel, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.001, t + ring);
        dur = ring;
        osc('sine', hz(m));
        for (const [mult, amp] of [
          [2, 0.45],
          [3.02, 0.12],
        ]) {
          const o = osc('sine', hz(m) * mult);
          const a = ctx.createGain();
          o.disconnect();
          a.gain.value = amp;
          o.connect(a).connect(g);
        }
      } else if (lead === 'accordion') {
        // acordeão "musette": três palhetas levemente desafinadas entre si (o batimento dá o tremido característico)
        env(0.1 * vel, 0.02, 0.06, 0.9);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2600;
        lp.connect(g);
        for (const [type, cents] of [
          ['sawtooth', 0],
          ['square', 14],
          ['sawtooth', -12],
        ] as const) {
          const o = ctx.createOscillator();
          o.type = type;
          o.frequency.value = hz(m);
          o.detune.value = cents;
          o.connect(lp);
          o.start(t);
          o.stop(t + dur + 0.3);
        }
      } else if (lead === 'whistle') {
        // assobio: senoide pura que "escorrega" para a nota no começo, com vibrato leve
        env(0.17 * vel, 0.02, 0.05, 0.85);
        const o = osc('sine', hz(m));
        o.detune.setValueAtTime(-70, t);
        o.detune.linearRampToValueAtTime(0, t + 0.045);
        const lfo = ctx.createOscillator();
        const depth = ctx.createGain();
        lfo.frequency.value = 6;
        depth.gain.value = hz(m) * 0.008;
        lfo.connect(depth).connect(o.frequency);
        lfo.start(t + 0.08);
        lfo.stop(t + dur + 0.3);
      } else if (lead === 'pluck') {
        // bandolim: corda beliscada (filtro que fecha rápido); notas longas viram "tremolo" (palhetada repetida)
        const n = dur > 0.45 ? Math.floor(dur / 0.08) : 1;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 2;
        lp.connect(g);
        g.gain.setValueAtTime(0.09 * vel, t);
        for (let k = 0; k < n; k++) {
          const tk = t + k * 0.08;
          lp.frequency.setValueAtTime(4200, tk);
          lp.frequency.exponentialRampToValueAtTime(900, tk + 0.07);
        }
        g.gain.setValueAtTime(0.09 * vel, t + Math.max(0, dur - 0.05));
        g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.25);
        for (const d of [0, 8]) {
          const o = ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = hz(m);
          o.detune.value = d;
          o.connect(lp);
          o.start(t);
          o.stop(t + dur + 0.3);
        }
      } else if (lead === 'pipes') {
        // gaita de foles: som "anasalado" e contínuo (onda serrilhada passando por um filtro de banda)
        env(0.12 * vel, 0.015, 0.03, 0.95);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = Math.min(4000, hz(m) * 2.2);
        bp.Q.value = 1.2;
        bp.connect(g);
        for (const [type, cents] of [
          ['sawtooth', 0],
          ['square', 6],
        ] as const) {
          const o = ctx.createOscillator();
          o.type = type;
          o.frequency.value = hz(m);
          o.detune.value = cents;
          o.connect(bp);
          o.start(t);
          o.stop(t + dur + 0.3);
        }
      } else if (lead === 'clarinet') {
        // clarinete: onda quadrada "abafada", com vibrato leve
        env(0.09 * vel, 0.03, 0.06, 0.85);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1700;
        lp.connect(g);
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = hz(m);
        o.connect(lp);
        const lfo = ctx.createOscillator();
        const depth = ctx.createGain();
        lfo.frequency.value = 5;
        depth.gain.value = hz(m) * 0.005;
        lfo.connect(depth).connect(o.frequency);
        o.start(t);
        o.stop(t + dur + 0.3);
        lfo.start(t + 0.1);
        lfo.stop(t + dur + 0.3);
      } else if (lead === 'erhu') {
        // erhu (violino chinês de duas cordas): arco serrilhado, chega deslizando na nota e tem vibrato largo
        env(0.08 * vel, 0.05, 0.08, 0.9);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2400;
        lp.connect(g);
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(m);
        o.detune.setValueAtTime(-90, t);
        o.detune.linearRampToValueAtTime(0, t + 0.08);
        o.connect(lp);
        const lfo = ctx.createOscillator();
        const depth = ctx.createGain();
        lfo.frequency.value = 5.5;
        depth.gain.value = hz(m) * 0.012;
        lfo.connect(depth).connect(o.frequency);
        o.start(t);
        o.stop(t + dur + 0.3);
        lfo.start(t + 0.15);
        lfo.stop(t + dur + 0.3);
      } else if (lead === 'celesta') {
        // celesta / caixinha de música: sininho que soa e vai sumindo (parciais 1x, 2x e 4x)
        const ring = Math.min(1.6, dur + 0.8);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.2 * vel, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.001, t + ring);
        dur = ring;
        osc('sine', hz(m));
        for (const [mult, amp] of [
          [2, 0.18],
          [4, 0.3],
        ]) {
          const o = osc('sine', hz(m) * mult);
          const a = ctx.createGain();
          o.disconnect();
          a.gain.value = amp;
          o.connect(a).connect(g);
        }
      } else if (lead === 'square') {
        env(0.07 * vel, 0.01, 0.05, 0.7);
        osc('square', hz(m));
      } else {
        env(0.09 * vel, 0.01, 0.05, 0.75);
        osc(pulse(ctx, 0.25), hz(m));
      }
      break;
    }
    case 'bass':
      env(0.24 * vel, 0.01, 0.05, 0.7);
      osc('triangle', hz(m));
      break;
    case 'chord':
      env(0.035 * vel, 0.005, 0.04, 0.5);
      osc(pulse(ctx, 0.125), hz(m));
      break;
    case 'arp':
      g.gain.setValueAtTime(0.07 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc('sine', hz(m));
      osc('triangle', hz(m + 12));
      break;
    case 'pad': {
      env(0.035 * vel, 0.25, 0.3, 1);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      lp.connect(g);
      for (const d of [0, 7, -5]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(m + d);
        o.detune.value = d === 0 ? 6 : -6;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.4);
      }
      break;
    }
    case 'kick': {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(130, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      o.connect(g);
      g.gain.setValueAtTime(0.55 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      o.start(t);
      o.stop(t + 0.25);
      break;
    }
    case 'snare':
      noiseHit('bandpass', 1900, 0.22 * vel, 0.13);
      break;
    case 'hat':
      noiseHit('highpass', 7000, 0.06 * vel, 0.04);
      break;
    case 'tom': {
      // tambor afinado (tora / taikô): batida que desce um pouquinho de altura
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(hz(m) * 1.5, t);
      o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.05);
      o.connect(g);
      g.gain.setValueAtTime(0.32 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      o.start(t);
      o.stop(t + 0.3);
      break;
    }
    case 'gong': {
      // gongo: parciais "tortas" (não harmônicas) que soam por bastante tempo
      const ring = Math.max(1.5, dur);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16 * vel, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + ring);
      for (const [mult, amp] of [
        [1, 1],
        [2.76, 0.35],
        [5.4, 0.12],
      ]) {
        const o = ctx.createOscillator();
        const a = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = hz(m) * mult;
        a.gain.value = amp;
        o.connect(a).connect(g);
        o.start(t);
        o.stop(t + ring + 0.1);
      }
      break;
    }
  }
}

// ------------------------------------------------------------------ tocador

/**
 * Toca uma música com relógio preciso.
 * `time` = segundos desde o começo da música (o que está SAINDO na caixa de som agora; negativo antes de começar).
 * Sem áudio disponível (ou som bloqueado pelo navegador), o relógio anda pelo tempo do jogo, em silêncio.
 */
export class Music {
  private ctx?: AudioContext;
  private out?: GainNode;
  private t0 = 0;
  private started = false;
  private silent = false;
  private wall = 0;
  private paused = false;
  private frozen = 0;
  private pausedAt = 0;
  private stopped = false;
  private queue: Ev[] = [];
  private qi = 0;
  /** próximo compasso (na linha do tempo, contando as repetições) a gerar */
  private cursorBar = 0;
  /** duração de um tempo agora (muda com setTempo) */
  private beatSec: number;
  /** tempo extra (1 = normal) */
  private rate = 1;

  constructor(
    private scene: Phaser.Scene,
    readonly song: ParsedSong,
  ) {
    this.beatSec = song.beatSec;
  }

  /**
   * Acelera (ou desacelera) a música sem cortar: 1.1 = 10% mais rápida. Usado quando o chefão passa da metade da vida.
   * (Não use em músicas que comandam o jogo pelo relógio, como as da dança.)
   */
  setTempo(rate: number) {
    if (!this.started || this.stopped || rate === this.rate) return;
    const b = this.beat;
    this.rate = rate;
    const newSec = this.song.beatSec / rate;
    if (this.ctx && !this.silent && !this.paused) {
      // mantém a batida atual no mesmo lugar (na linha do agendamento): só o que vem depois fica mais rápido
      const sb = (this.ctx.currentTime - this.t0) / this.beatSec;
      this.t0 = this.ctx.currentTime - sb * newSec;
      // o que já foi agendado mais à frente seria tocado no tempo antigo: re-agenda a partir de agora
      const nowBeat = sb + 0.25 / newSec;
      this.qi = 0;
      while (this.qi < this.queue.length && this.queue[this.qi].beat < nowBeat) this.qi++;
    } else if (this.silent) this.wall = b * newSec;
    this.beatSec = newSec;
  }

  /** Começa a tocar daqui a `delay` segundos. */
  start(delay = 0.15) {
    this.ctx = audioContext(this.scene);
    const go = () => {
      if (this.started || this.stopped) return;
      const ctx = this.ctx;
      if (ctx && ctx.state === 'running') {
        this.out = ctx.createGain();
        this.out.gain.value = this.song.def.volume ?? 1;
        this.out.connect(bus(ctx, 'music'));
        this.t0 = ctx.currentTime + delay;
      } else {
        this.silent = true;
        this.wall = -delay;
      }
      this.started = true;
    };
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().then(go, go);
      this.scene.time.delayedCall(300, go); // o navegador não deixou: segue em silêncio
    } else go();
  }

  get playing() {
    return this.started && !this.stopped;
  }

  get time(): number {
    if (!this.started) return -99;
    if (this.paused && !this.silent) return this.frozen;
    if (this.silent || !this.ctx) return this.wall;
    const lat = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? this.ctx.baseLatency ?? 0;
    return this.ctx.currentTime - this.t0 - lat;
  }

  get beat() {
    return this.time / this.beatSec;
  }

  /** Duração de uma passada (sem repetir). */
  get length() {
    return this.song.totalBeats * this.beatSec;
  }

  /** Chame todo quadro. */
  update(dt: number) {
    if (!this.started || this.stopped || this.paused) return;
    if (this.silent || !this.ctx || !this.out) {
      this.wall += dt;
      return;
    }
    const { song } = this;
    const beats = song.def.beats;
    const ahead = this.ctx.currentTime - this.t0 + 0.25;
    const totalBars = song.totalBeats / beats;
    const introBars = song.introBeats / beats;
    const bodyBars = totalBars - introBars;
    // gera os eventos compasso a compasso, um pouco antes de precisar (nas músicas que repetem, volta ao começo da forma)
    while (this.cursorBar * beats * this.beatSec < ahead + 1) {
      const abs = this.cursorBar;
      let bar = abs;
      if (abs >= totalBars) {
        if (!song.def.loop) break;
        bar = introBars + ((abs - introBars) % bodyBars);
      }
      const offset = (abs - bar) * beats;
      for (const e of buildEvents(song, bar, bar + 1)) this.queue.push({ ...e, beat: e.beat + offset });
      this.cursorBar++;
    }
    while (this.qi < this.queue.length) {
      const e = this.queue[this.qi];
      const at = this.t0 + e.beat * this.beatSec;
      if (at - this.t0 > ahead) break;
      if (at >= this.ctx.currentTime - 0.02) play(this.ctx, this.out, song.def.lead, e.kind, at, e.dur * this.beatSec, e.midi, e.vel);
      this.qi++;
    }
    if (this.qi > 256) {
      this.queue = this.queue.slice(this.qi - 32);
      this.qi = 32;
    }
  }

  /** Pausa: silencia o que já estava agendado e congela o relógio. */
  pause() {
    if (this.paused) return;
    this.frozen = this.time;
    this.paused = true;
    if (this.ctx && this.out && !this.silent) {
      this.pausedAt = this.ctx.currentTime;
      const old = this.out;
      old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
      setTimeout(() => old.disconnect(), 100);
      this.out = undefined;
    }
  }

  /** Continua de onde parou (re-agenda as notas que tinham sido silenciadas). */
  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.ctx && !this.silent && !this.stopped) {
      this.t0 += this.ctx.currentTime - this.pausedAt;
      this.out = this.ctx.createGain();
      this.out.gain.value = this.song.def.volume ?? 1;
      this.out.connect(bus(this.ctx, 'music'));
      const now = this.ctx.currentTime - this.t0;
      this.qi = 0;
      while (this.qi < this.queue.length && this.queue[this.qi].beat * this.beatSec < now) this.qi++;
    }
  }

  /** Para (com um fade curto). */
  stop(fade = 0.25) {
    if (this.stopped) return;
    this.stopped = true;
    if (this.ctx && this.out) {
      const g = this.out;
      g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
      setTimeout(() => g.disconnect(), fade * 1000 + 200); // (não depende da cena: a música do menu passa de uma tela para outra)
    }
  }
}

// ------------------------------------------------------------------ prévia (gerar um arquivo de áudio)

/**
 * Gera `seconds` segundos da música num buffer de áudio, sem tocar (OfflineAudioContext).
 * Útil para ouvir/compartilhar uma música fora do jogo (ex.: salvar como .wav pelo console do navegador).
 */
export async function renderSong(def: SongDef, seconds: number, sampleRate = 44100): Promise<AudioBuffer> {
  const song = parseSong(def);
  const ctx = new OfflineAudioContext(2, Math.ceil(sampleRate * seconds), sampleRate);
  const out = ctx.createGain();
  out.gain.value = MASTER_VOLUME * (def.volume ?? 1);
  out.connect(ctx.destination);
  const beats = def.beats;
  const totalBars = song.totalBeats / beats;
  const introBars = song.introBeats / beats;
  const bodyBars = totalBars - introBars;
  for (let abs = 0; abs * beats * song.beatSec < seconds; abs++) {
    let bar = abs;
    if (abs >= totalBars) {
      if (!def.loop) break;
      bar = introBars + ((abs - introBars) % bodyBars);
    }
    const offset = (abs - bar) * beats;
    for (const e of buildEvents(song, bar, bar + 1)) {
      const t = (e.beat + offset) * song.beatSec;
      if (t < seconds) play(ctx as unknown as AudioContext, out, def.lead, e.kind, t + 0.05, e.dur * song.beatSec, e.midi, e.vel);
    }
  }
  return ctx.startRendering();
}

/**
 * Musiquinha de vitória feita a partir da música da fase: os 2 primeiros compassos da melodia, um pouco mais rápidos,
 * e um final longo na primeira nota (a "tônica"). Toca uma vez só.
 */
export function jingleOf(def: SongDef): SongDef {
  const sec = def.sections[def.form[0]];
  const bars = sec.melody.split('|').map((b) => b.trim()).filter(Boolean);
  const chords = sec.chords.replace(/\|/g, ' ').split(/\s+/).filter(Boolean);
  const first = bars.flatMap((b) => b.split(/\s+/)).find((n) => n && !n.startsWith('r'))?.split(':')[0] ?? 'C5';
  return {
    ...def,
    id: `${def.id}-vitoria`,
    bpm: Math.round(def.bpm * 1.12),
    intro: 0,
    loop: false,
    sections: { j: { chords: `${chords[0] ?? 'C'} ${chords[1] ?? chords[0] ?? 'C'} ${chords[0] ?? 'C'}`, melody: `${bars[0]} | ${bars[1] ?? bars[0]} | ${first}:${def.beats}` } },
    form: ['j'],
  };
}
