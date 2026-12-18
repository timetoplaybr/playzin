/**
 * A PÁGINA DO EXPORT: roda dentro do Chrome/Edge sem janela que o `playzin musicas` abre (o Web Audio só existe no
 * navegador). Pega a lista de trabalho no servidor do comando, gera cada música (`renderSong`), codifica em Opus
 * (WebCodecs), empacota em Ogg, confere decodificando de volta e manda o arquivo pronto para o comando gravar.
 */
import { renderSong, type SongDef } from '@playzin/som';
import { oggOpus } from './ogg.js';

export interface Job {
  key: string;
  def: SongDef;
  rate: number;
  kbps: number;
  sampleRate: number;
}

export interface JobResult {
  key: string;
  samples: number;
  sampleRate: number;
  bpm: number;
  startSample: number;
  introEndSample: number;
  loopStartSample: number;
  loopEndSample: number;
  gain: number;
  bars: number;
  /** tempo para gerar e codificar (ms) */
  ms: number;
  /** a conferência do arquivo decodificado de volta */
  check: {
    samples: number;
    /** o estalo da emenda: o salto a mais na volta do fim do trecho para o começo (amplitude, e em dB perto do som ali) */
    click: number;
    clickDb: number;
    /** a diferença entre as duas codificações do mesmo trecho (o começo e a continuação), em dB perto do som ali */
    codecDb: number;
    /** a maior diferença entre o começo do trecho que repete e o que vem depois do fim dele, antes de codificar (~0) */
    sourceRepeat: number;
  };
}

const post = (path: string, body: BodyInit) => fetch(path, { method: 'POST', body });

async function encode(pcm: Float32Array, sampleRate: number, kbps: number): Promise<{ packets: Uint8Array[]; preSkip: number }> {
  const packets: Uint8Array[] = [];
  let preSkip = 312; // (o padrão do libopus a 48 kHz; o codificador costuma dizer no cabeçalho)
  let failure: unknown;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      packets.push(b);
      const desc = meta?.decoderConfig?.description;
      if (desc) {
        const bytes = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc);
        if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 8)) === 'OpusHead') preSkip = bytes[10] | (bytes[11] << 8);
      }
    },
    error: (e) => (failure = e),
  });
  enc.configure({ codec: 'opus', sampleRate, numberOfChannels: 1, bitrate: kbps * 1000 });
  const step = sampleRate; // um segundo por vez
  for (let i = 0; i < pcm.length; i += step) {
    const data = pcm.slice(i, Math.min(pcm.length, i + step));
    enc.encode(new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round((i / sampleRate) * 1e6), data }));
  }
  await enc.flush();
  enc.close();
  if (failure) throw failure;
  return { packets, preSkip };
}

function rms(d: Float32Array, from: number, to: number, f: (i: number) => number) {
  let s = 0;
  for (let i = from; i < to; i++) s += f(i) ** 2;
  return Math.sqrt(s / Math.max(1, to - from));
}

/** O tamanho da janela (amostras, de cada lado) em que as duas codificações são comparadas para escolher a emenda. */
const SEAM_WINDOW = 32;

async function run(job: Job): Promise<void> {
  const t0 = performance.now();
  const r = await renderSong(job.def, job.rate, job.sampleRate);
  const { packets, preSkip } = await encode(r.pcm, job.sampleRate, job.kbps);
  const decode = async (bytes: Uint8Array) => (await new OfflineAudioContext(1, 1, job.sampleRate).decodeAudioData(bytes.slice().buffer)).getChannelData(0);
  let L = r.loopStartSample;
  let samples = r.samples;
  if (r.loopRange) {
    // a emenda: o codificador erra um pouquinho diferente no começo do trecho e na continuação dele (que deviam ser
    // iguais); escolhe, no primeiro compasso do trecho, o ponto em que as duas versões decodificadas mais se parecem
    const full = await decode(oggOpus(packets, preSkip, r.pcm.length, job.sampleRate));
    const P = r.loopPeriod;
    const w = SEAM_WINDOW;
    const [from, to] = r.loopRange;
    const sq = (i: number) => (full[i] - full[i + P]) ** 2;
    let cost = 0;
    for (let i = from - w; i <= from + w; i++) cost += sq(i);
    let best = Infinity;
    for (let c = from; c < to && c + P + w + 1 < full.length; c++) {
      if (cost < best) [best, L] = [cost, c];
      cost += sq(c + w + 1) - sq(c - w);
    }
    samples = L + P + r.loopTail;
  }
  const E = r.loopRange ? L + r.loopPeriod : r.loopEndSample;
  const ogg = oggOpus(packets, preSkip, samples, job.sampleRate);
  // confere: decodifica de volta (mesma taxa, sem converter) e mede a emenda
  const d = await decode(ogg);
  const src = r.pcm;
  const n = Math.min(4000, E - L - 1);
  const db = (x: number, ref: number) => Math.round(20 * Math.log10(Math.max(x, 1e-9) / Math.max(ref, 1e-9)) * 10) / 10;
  // o arquivo guarda a continuação depois do fim do trecho: o "estalo" da emenda é a diferença entre o que toca depois
  // do salto (o começo do trecho) e o que tocaria sem salto (a continuação), perto do volume do som ali
  const local = rms(d, E - 480, E + 480, (i) => d[i]);
  const click = Math.abs(d[L] - d[E]);
  const codec = rms(d, 1, 480, (j) => d[L + j] - d[E + j]);
  // a música gerada se repete mesmo? (o começo do trecho = o que vem depois do fim)
  let sourceRepeat = 0;
  for (let i = 0; i < n; i++) sourceRepeat = Math.max(sourceRepeat, Math.abs(src[L + i] - src[E + i]));
  const result: JobResult = {
    key: job.key,
    samples,
    sampleRate: r.sampleRate,
    bpm: r.bpm,
    startSample: r.startSample,
    introEndSample: r.introEndSample,
    loopStartSample: L,
    loopEndSample: E,
    gain: r.gain,
    bars: r.bars,
    ms: Math.round(performance.now() - t0),
    check: { samples: d.length, click, clickDb: db(click, local), codecDb: db(codec, local), sourceRepeat },
  };
  const meta = new TextEncoder().encode(JSON.stringify(result));
  const body = new Uint8Array(4 + meta.length + ogg.length);
  new DataView(body.buffer).setUint32(0, meta.length, true);
  body.set(meta, 4);
  body.set(ogg, 4 + meta.length);
  await post(`/resultado?key=${encodeURIComponent(job.key)}`, body);
}

async function main() {
  try {
    if (typeof AudioEncoder === 'undefined' || typeof OfflineAudioContext === 'undefined') {
      throw new Error('este navegador não tem WebCodecs (AudioEncoder) ou Web Audio: use um Chrome/Edge/Chromium recente');
    }
    const { jobs, parallel } = (await (await fetch('/trabalho')).json()) as { jobs: Job[]; parallel: number };
    const queue = [...jobs];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          await run(job);
        } catch (e) {
          await post(`/erro?key=${encodeURIComponent(job.key)}`, String((e as Error)?.stack ?? e));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, parallel) }, worker));
    await post('/fim', '');
  } catch (e) {
    await post('/erro', String((e as Error)?.stack ?? e));
  }
}

void main();
