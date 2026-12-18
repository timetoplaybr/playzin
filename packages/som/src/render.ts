import { renderBar, type ReadyBar } from './bars.js';
import { atTempo, parseSong, type SongDef } from './song.js';

/**
 * GERAR A MÚSICA INTEIRA (para exportar): cada compasso é gerado uma vez (`renderBar`) e os compassos são somados
 * numa linha do tempo, já preparada para repetir sem emenda.
 *
 * A REPETIÇÃO: o fim de cada compasso continua soando por cima do seguinte (o fim das notas, o prato). Na primeira
 * passada, o que soa por cima do começo da forma é o fim da INTRODUÇÃO; nas repetições, é o fim da FORMA. Por isso o
 * trecho que repete não começa no começo da forma: começa `k` compassos depois (o suficiente para o que vinha antes
 * já ter sumido; no ponto mais quieto desse compasso) e dura exatamente uma forma, com a segunda passada já somada
 * por cima. Assim:
 *  - tocar do começo do arquivo até o fim do trecho é exatamente a música (introdução + forma), sem nada dobrado;
 *  - voltar do fim do trecho para o começo dele cai no MESMO som (a passada seguinte é a mesma soma, deslocada de uma
 *    forma inteira, em amostras inteiras): a emenda não existe.
 * O arquivo fica só `k` compassos (1 ou 2) mais longo que a música (e guarda um pedacinho depois do fim do trecho).
 */

/** folguinha (s) antes do tempo 0 no arquivo (ataque das notas que começam um pouquinho antes) */
const START_PAD = 0.05;
/** o áudio é gerado com este pico (um pouco abaixo do máximo, para o codificador não estourar) */
const PEAK = 0.9;
/** depois do fim, gera mais um pouco para o codificador (que trabalha em blocos) ver a continuação */
const ENCODER_TAIL = 0.5;
/** o arquivo guarda um pedacinho (s) depois do fim do trecho que repete (a continuação: serve para conferir a emenda) */
const LOOP_TAIL = 0.1;
/** para achar o ponto mais quieto da emenda: mede o volume em ± tanto tempo (s) em volta de cada ponto */
const EMENDA_WINDOW = 0.005;

export interface RenderedSong {
  /** o áudio (mono), normalizado para o pico `PEAK`; vai além de `samples` (o codificador precisa ver a continuação) */
  pcm: Float32Array;
  /** tamanho de verdade da música (o arquivo decodificado deve ter exatamente isto) */
  samples: number;
  sampleRate: number;
  bpm: number;
  /** amostra do tempo 0 */
  startSample: number;
  /** amostra do fim da introdução */
  introEndSample: number;
  /** o trecho que repete (sem `loop`: 0 e `samples`) */
  loopStartSample: number;
  loopEndSample: number;
  /**
   * (só com `loop`) onde a emenda pode cair: [de, até) para o começo do trecho; o fim é o começo + `loopPeriod`. O
   * export escolhe o ponto exato depois de codificar (onde as duas codificações mais se parecem) e corta o arquivo em
   * `loopEnd` + `loopTail`. O `pcm` cobre o intervalo todo.
   */
  loopRange?: [number, number];
  loopPeriod: number;
  loopTail: number;
  /** volume para tocar o arquivo e soar como o sintetizador (inclui o `volume` da música) */
  gain: number;
  /** compassos de uma passada (introdução + forma) */
  bars: number;
}

/**
 * Gera a música `def` no andamento `rate` (1 = original): introdução + forma (+ o trecho da repetição, ver acima) ou,
 * sem `loop`, até o último som acabar. `onBar` conta o progresso.
 */
export async function renderSong(def: SongDef, rate = 1, sampleRate = 48000, onBar?: (done: number, total: number) => void): Promise<RenderedSong> {
  const song = parseSong(atTempo(def, rate));
  const beats = def.beats;
  const total = Math.round(song.totalBeats / beats);
  const intro = def.intro;
  const body = total - intro;
  const barLen = beats * song.beatSec * sampleRate; // (amostras, pode ser fracionário)

  const ready: ReadyBar[] = [];
  for (let b = 0; b < total; b++) {
    ready[b] = await renderBar(song, b, sampleRate);
    onBar?.(b + 1, total);
  }
  let pre = Math.round(START_PAD * sampleRate);
  for (const r of ready) if (r) pre = Math.max(pre, Math.round(r.pre * sampleRate));
  const startSample = pre;
  /** onde começa o compasso `b` da primeira passada */
  const pos = (b: number) => startSample + Math.round(b * barLen);
  /** até onde soa o compasso `b`, se começar em `at` */
  const endOf = (b: number, at: number) => (ready[b] ? at - Math.round(ready[b]!.pre * sampleRate) + ready[b]!.buf.length : at);

  const introEnd = pos(intro);
  const loop = !!def.loop && body > 0;
  const period = Math.round(body * barLen);
  /** as posições de cada compasso na linha do tempo: [compasso, onde começa] */
  const place: [number, number][] = [];
  for (let b = 0; b < total; b++) place.push([b, pos(b)]);
  let mixLen: number;
  let firstLoop = 0;
  if (loop) {
    // quanto o que vem antes da forma (a introdução; nas repetições, a forma anterior) soa por cima dela
    const bodyEnd = introEnd + period;
    let over = 0;
    for (let b = 0; b < intro; b++) over = Math.max(over, endOf(b, pos(b)) - introEnd);
    for (let b = intro; b < total; b++) over = Math.max(over, endOf(b, pos(b)) - bodyEnd);
    firstLoop = introEnd + Math.round(Math.max(0, Math.ceil(over / barLen - 1e-9)) * barLen);
    // (gera até um compasso a mais: a emenda pode cair em qualquer ponto do primeiro compasso do trecho)
    mixLen = firstLoop + period + Math.ceil(barLen) + Math.round((LOOP_TAIL + ENCODER_TAIL) * sampleRate);
    // as passadas seguintes, deslocadas de uma forma inteira (amostras inteiras: a soma se repete igualzinha)
    for (let p = 1; introEnd + p * period - startSample < mixLen; p++) for (let b = intro; b < total; b++) place.push([b, pos(b) + p * period]);
  } else {
    mixLen = pos(total);
    for (const [b, at] of place) mixLen = Math.max(mixLen, endOf(b, at));
    mixLen += Math.round(ENCODER_TAIL * sampleRate);
  }

  const mix = new Float32Array(mixLen);
  for (const [b, at] of place) {
    const r = ready[b];
    if (!r) continue;
    const d = r.buf.getChannelData(0);
    const from = at - Math.round(r.pre * sampleRate);
    const n = Math.min(d.length, mixLen - from);
    for (let i = 0; i < n; i++) mix[from + i] += d[i];
  }

  let samples: number;
  let loopStart: number;
  let loopEnd: number;
  if (loop) {
    // a emenda vai no ponto mais quieto do primeiro compasso do trecho (o codificador erra um pouquinho diferente
    // dos dois lados da emenda: no silêncio, esse erro some)
    const w = Math.round(EMENDA_WINDOW * sampleRate);
    let best = firstLoop;
    let bestE = Infinity;
    let e = 0;
    for (let i = firstLoop - w; i < firstLoop + w; i++) e += mix[i] ** 2;
    for (let c = firstLoop; c < firstLoop + barLen; c++) {
      if (e < bestE) [bestE, best] = [e, c];
      e += mix[c + w] ** 2 - mix[c - w] ** 2;
    }
    loopStart = best;
    loopEnd = loopStart + period;
    samples = loopEnd + Math.round(LOOP_TAIL * sampleRate);
  } else {
    samples = mixLen - Math.round(ENCODER_TAIL * sampleRate);
    loopStart = 0;
    loopEnd = samples;
  }

  const pcm = mix;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const scale = peak > 0 ? PEAK / peak : 1;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= scale;
  return {
    pcm,
    samples,
    sampleRate,
    bpm: song.def.bpm,
    startSample,
    introEndSample: introEnd,
    loopStartSample: loopStart,
    loopEndSample: loopEnd,
    loopRange: loop ? [firstLoop, firstLoop + Math.floor(barLen)] : undefined,
    loopPeriod: period,
    loopTail: Math.round(LOOP_TAIL * sampleRate),
    gain: (def.volume ?? 1) / scale,
    bars: total,
  };
}
