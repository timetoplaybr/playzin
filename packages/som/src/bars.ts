import { play } from './instruments.js';
import type { ParsedSong } from './song.js';
import { buildEvents } from './styles.js';

/**
 * COMPASSOS PRONTOS: cada compasso é gerado UMA vez em memória (OfflineAudioContext, mono) e depois só é tocado como
 * áudio pronto. Gerar compasso a compasso é ~40 vezes mais rápido que gerar a música inteira de uma vez (num
 * OfflineAudioContext só, todas as notas existem ao mesmo tempo). É a base do export (`playzin musicas`) e do
 * tocador ao vivo (que gera em segundo plano enquanto toca).
 */

/** folga (s) gerada depois do fim de cada compasso: o que ainda soa (o fim das notas, o prato); o silêncio é cortado */
const BAR_TAIL = 2.5;
/** margem (s) antes do começo do compasso no áudio gerado (algumas notas mexem um pouquinho antes do tempo) */
const BAR_PRE = 0.02;
/** quantas músicas ficam prontas na memória (cada uma ocupa alguns MB): a da fase, a do menu e a vinheta */
const BANK_KEEP = 3;
/** abaixo disso (amplitude), o fim do compasso gerado conta como silêncio e é cortado */
const TAIL_SILENCE = 1e-4;

/**
 * Um compasso gerado: o áudio começa `pre` segundos antes do compasso (`pre` é um número inteiro de amostras).
 * `null` = compasso sem nenhum som.
 */
export type ReadyBar = { buf: AudioBuffer; pre: number } | null;

/** Gera um compasso em memória (OfflineAudioContext, mono), com o fim de cada nota; o silêncio no final é cortado. */
export async function renderBar(song: ParsedSong, bar: number, sampleRate: number): Promise<ReadyBar> {
  const ev = buildEvents(song, bar, bar + 1);
  if (!ev.length) return null;
  const beat0 = bar * song.def.beats;
  const sec = song.beatSec;
  let pre = BAR_PRE;
  let end = song.def.beats * sec;
  for (const e of ev) {
    pre = Math.max(pre, BAR_PRE - (e.beat - beat0) * sec);
    end = Math.max(end, (e.beat - beat0 + e.dur) * sec);
  }
  // (amostras inteiras: assim o export encaixa os compassos sem arredondar o começo de cada um)
  pre = Math.ceil(pre * sampleRate) / sampleRate;
  const ctx = new OfflineAudioContext(1, Math.ceil(sampleRate * (pre + end + BAR_TAIL)), sampleRate);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  for (const e of ev) play(ctx, out, e.lead ?? song.def.lead, e.kind, pre + (e.beat - beat0) * sec, e.dur * sec, e.midi, e.vel);
  const full = await ctx.startRendering();
  const d = full.getChannelData(0);
  let n = d.length;
  while (n > 1 && Math.abs(d[n - 1]) < TAIL_SILENCE) n--;
  const buf = new AudioBuffer({ length: n, sampleRate, numberOfChannels: 1 });
  buf.copyToChannel(d.subarray(0, n), 0);
  return { buf, pre };
}

// ------------------------------------------------------------------ banco (tocador ao vivo)

/** Os compassos prontos de uma música (uma passada: introdução + forma; as repetições reaproveitam). */
export interface Bank {
  song: ParsedSong;
  sampleRate: number;
  /** `undefined` = ainda não ficou pronto */
  bars: (ReadyBar | undefined)[];
  /** próximo compasso a gerar */
  next: number;
  /** quando foi pedida por último (a mais recente é gerada primeiro; a mais antiga sai da memória) */
  used: number;
  /** o navegador não conseguiu gerar: fica tudo ao vivo */
  failed: boolean;
}

const banks = new Map<string, Bank>();
let bankClock = 0;
let rendering = false;

/** Os compassos prontos de `song` (começa a gerar em segundo plano, se ainda não estiverem). */
export function bankOf(song: ParsedSong, sampleRate: number): Bank | undefined {
  if (typeof OfflineAudioContext === 'undefined') return undefined;
  const key = `${song.def.id}@${song.def.bpm}@${sampleRate}`;
  let b = banks.get(key);
  if (!b) {
    b = { song, sampleRate, bars: [], next: 0, used: 0, failed: false };
    banks.set(key, b);
    // sai da memória a pedida há mais tempo (quem ainda estiver tocando continua com a sua)
    while (banks.size > BANK_KEEP) {
      let old: string | undefined;
      let oldUsed = Infinity;
      for (const [k, v] of banks) if (v.used < oldUsed) [old, oldUsed] = [k, v.used];
      if (old === undefined) break;
      banks.delete(old);
    }
  }
  b.used = ++bankClock;
  void pump();
  return b;
}

/** Gera os compassos que faltam, um de cada vez (a música pedida por último primeiro). */
async function pump() {
  if (rendering) return;
  rendering = true;
  try {
    for (;;) {
      let b: Bank | undefined;
      for (const v of banks.values()) if (!v.failed && v.next < v.song.totalBeats / v.song.def.beats && (!b || v.used > b.used)) b = v;
      if (!b) break;
      const bar = b.next++;
      try {
        b.bars[bar] = await renderBar(b.song, bar, b.sampleRate);
      } catch {
        b.failed = true;
      }
    }
  } finally {
    rendering = false;
  }
}
