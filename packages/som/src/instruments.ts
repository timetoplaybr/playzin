import { hz, type Lead } from './song.js';
import type { Kind } from './styles.js';

/**
 * OS INSTRUMENTOS: cada nota/batida vira um pequeno grafo de Web Audio (osciladores, filtros, envelopes). Funciona
 * igual num AudioContext (ao vivo) e num OfflineAudioContext (gerando áudio em memória, como faz o export).
 */

// ------------------------------------------------------------------ economia de processamento
//
// O som é sintetizado ao vivo pelo processador de áudio do navegador, que tem ~3 ms para cada bloco de 128 amostras:
// se passar disso, o som picota (e, sobrecarregado, chega a ficar mudo até aliviar). Por isso:
//  - filtros e osciladores recalculam por BLOCO ('k-rate'), não por amostra: as varreduras de filtro e os deslizes de
//    nota andam em degraus de ~3 ms, que não dá para ouvir, e o custo cai muito;
//  - os chiados da bateria (chimbal, caixa, prato) usam ruído JÁ FILTRADO, preparado uma vez, em vez de um filtro
//    ligado a cada batida (o chimbal sozinho toca 16 vezes por compasso nas músicas mais rápidas).

/** Os parâmetros recalculam uma vez por bloco (ver acima). Navegador sem suporte ignora. */
export function kRate(...params: AudioParam[]) {
  for (const p of params) if ('automationRate' in p) p.automationRate = 'k-rate';
}

/** Filtro (econômico: ver `kRate`). */
export function filterNode(ctx: BaseAudioContext) {
  const f = ctx.createBiquadFilter();
  kRate(f.frequency, f.Q, f.detune, f.gain);
  return f;
}

/** Oscilador (econômico: ver `kRate`). */
export function oscNode(ctx: BaseAudioContext) {
  const o = ctx.createOscillator();
  kRate(o.frequency, o.detune);
  return o;
}

/** (por taxa de amostragem: o mesmo chiado serve para o som ao vivo e para os compassos gerados em memória) */
const filteredNoises = new Map<number, Map<string, AudioBuffer>>();

/**
 * Meio segundo de chiado já passado por um filtro fixo (o mesmo cálculo do BiquadFilter do navegador, Q = 1), guardado
 * por tipo e frequência: tocar o buffer pronto sai muito mais barato que filtrar ao vivo a cada batida.
 */
export function filteredNoise(ctx: BaseAudioContext, type: 'lowpass' | 'highpass' | 'bandpass', f: number) {
  let cache = filteredNoises.get(ctx.sampleRate);
  if (!cache) filteredNoises.set(ctx.sampleRate, (cache = new Map()));
  const key = `${type}:${f}`;
  let b = cache.get(key);
  if (b) return b;
  // coeficientes do "Audio EQ Cookbook", como a especificação do Web Audio os usa com Q = 1 (o padrão do filtro):
  // no passa-baixa/passa-alta o Q é em dB; no passa-banda, não
  const w = (2 * Math.PI * Math.min(f, ctx.sampleRate / 2 - 1)) / ctx.sampleRate;
  const alpha = type === 'bandpass' ? Math.sin(w) / 2 : Math.sin(w) / (2 * 10 ** (1 / 20));
  const cos = Math.cos(w);
  const [b0, b1, b2] =
    type === 'lowpass' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : type === 'highpass' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const len = Math.floor(ctx.sampleRate * 0.5);
  b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  // uma volta "de aquecimento" antes de gravar (o filtro começa sem o estalo do início)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < len; i++) {
      const x = Math.random() * 2 - 1;
      const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      if (pass === 1) d[i] = y;
    }
  }
  cache.set(key, b);
  return b;
}

const pulses = new WeakMap<BaseAudioContext, Record<string, PeriodicWave>>();

/** Onda quadrada "fina" (pulso de 25% / 12,5%), o som clássico de videogame antigo. */
function pulse(ctx: BaseAudioContext, duty: number) {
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

const drives = new WeakMap<BaseAudioContext, Float32Array>();
/** Curva da distorção da guitarra (satura suave: quanto maior `k`, mais "sujo"). */
function driveCurve(ctx: BaseAudioContext) {
  let c = drives.get(ctx);
  if (!c) {
    const n = 1024;
    const k = 12;
    c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    drives.set(ctx, c);
  }
  return c;
}

/**
 * Guitarra distorcida: ondas serrilhadas (levemente desafinadas entre si) → ganho → distorção → filtro.
 * `cutoff` baixo = abafado (palm mute); alto = aberto. Devolve os osciladores (para quem quiser mexer na altura).
 */
function guitar(ctx: BaseAudioContext, out: AudioNode, freqs: number[], t: number, stopAt: number, cutoff: number) {
  const pre = ctx.createGain();
  pre.gain.value = 2.5;
  const shaper = ctx.createWaveShaper();
  shaper.curve = driveCurve(ctx) as Float32Array<ArrayBuffer>;
  // (sem superamostragem: o filtro passa-baixa logo depois já abafa o chiado extra, e custa bem menos)
  shaper.oversample = 'none';
  const hp = filterNode(ctx);
  hp.type = 'highpass';
  hp.frequency.value = 90;
  const lp = filterNode(ctx);
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.Q.value = 0.8;
  pre.connect(shaper).connect(hp).connect(lp).connect(out);
  return freqs.map((f, i) => {
    const o = oscNode(ctx);
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.detune.value = i % 2 ? 7 : -5;
    const a = ctx.createGain();
    a.gain.value = 0.5 / freqs.length + 0.2;
    o.connect(a).connect(pre);
    o.start(t);
    o.stop(stopAt);
    return o;
  });
}

/** Toca uma nota/batida no instante `t` (segundos do AudioContext). */
export function play(ctx: BaseAudioContext, out: AudioNode, lead: Lead, kind: Kind, t: number, dur: number, m = 60, vel = 1) {
  const g = ctx.createGain();
  g.connect(out);
  const env = (peak: number, a: number, rel: number, sustain = 0.8) => {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak * sustain, t + Math.max(a, dur - rel));
    g.gain.linearRampToValueAtTime(0, t + dur + rel);
  };
  const osc = (type: OscillatorType | PeriodicWave, f: number) => {
    const o = oscNode(ctx);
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
    // chiado já filtrado (ver `filteredNoise`): sem filtro ligado a cada batida
    src.buffer = filteredNoise(ctx, filter as 'lowpass' | 'highpass' | 'bandpass', f);
    src.loop = decay > 0.45; // o chiado guardado tem meio segundo: os longos (prato) repetem ele
    src.connect(g);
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
        const lfo = oscNode(ctx);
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
        const lp = filterNode(ctx);
        lp.type = 'lowpass';
        lp.frequency.value = 2600;
        lp.connect(g);
        for (const [type, cents] of [
          ['sawtooth', 0],
          ['square', 14],
          ['sawtooth', -12],
        ] as const) {
          const o = oscNode(ctx);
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
        const lfo = oscNode(ctx);
        const depth = ctx.createGain();
        lfo.frequency.value = 6;
        depth.gain.value = hz(m) * 0.008;
        lfo.connect(depth).connect(o.frequency);
        lfo.start(t + 0.08);
        lfo.stop(t + dur + 0.3);
      } else if (lead === 'pluck') {
        // bandolim: corda beliscada (filtro que fecha rápido); notas longas viram "tremolo" (palhetada repetida)
        const n = dur > 0.45 ? Math.floor(dur / 0.08) : 1;
        const lp = filterNode(ctx);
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
          const o = oscNode(ctx);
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
        const bp = filterNode(ctx);
        bp.type = 'bandpass';
        bp.frequency.value = Math.min(4000, hz(m) * 2.2);
        bp.Q.value = 1.2;
        bp.connect(g);
        for (const [type, cents] of [
          ['sawtooth', 0],
          ['square', 6],
        ] as const) {
          const o = oscNode(ctx);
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
        const lp = filterNode(ctx);
        lp.type = 'lowpass';
        lp.frequency.value = 1700;
        lp.connect(g);
        const o = oscNode(ctx);
        o.type = 'square';
        o.frequency.value = hz(m);
        o.connect(lp);
        const lfo = oscNode(ctx);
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
        const lp = filterNode(ctx);
        lp.type = 'lowpass';
        lp.frequency.value = 2400;
        lp.connect(g);
        const o = oscNode(ctx);
        o.type = 'sawtooth';
        o.frequency.value = hz(m);
        o.detune.setValueAtTime(-90, t);
        o.detune.linearRampToValueAtTime(0, t + 0.08);
        o.connect(lp);
        const lfo = oscNode(ctx);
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
      } else if (lead === 'guitar') {
        // guitarra solo: distorcida, chega deslizando na nota e, nas notas longas, ganha vibrato
        env(0.05 * vel, 0.006, 0.07, 0.9);
        const [o] = guitar(ctx, g, [hz(m), hz(m) * 1.003], t, t + dur + 0.3, 3400);
        o.detune.setValueAtTime(-70, t);
        o.detune.linearRampToValueAtTime(0, t + 0.045);
        if (dur > 0.35) {
          const lfo = oscNode(ctx);
          const depth = ctx.createGain();
          lfo.frequency.value = 6;
          depth.gain.setValueAtTime(0, t);
          depth.gain.linearRampToValueAtTime(hz(m) * 0.014, t + Math.min(0.5, dur * 0.6));
          lfo.connect(depth).connect(o.frequency);
          lfo.start(t + 0.1);
          lfo.stop(t + dur + 0.3);
        }
      } else if (lead === 'synth') {
        // sintetizador de ação: duas serrilhadas desafinadas + quadrada uma oitava abaixo, filtro que abre no ataque,
        // chega deslizando na nota e ganha vibrato nas notas longas
        env(0.075 * vel, 0.008, 0.06, 0.85);
        const lp = filterNode(ctx);
        lp.type = 'lowpass';
        lp.Q.value = 3;
        lp.frequency.setValueAtTime(6500, t);
        lp.frequency.exponentialRampToValueAtTime(2600, t + 0.18);
        lp.connect(g);
        // [onda, semitons, desafinação em cents, volume]
        const voices = [
          ['sawtooth', 0, -9, 0.45],
          ['sawtooth', 0, 9, 0.45],
          ['square', -12, 0, 0.25],
        ] as const;
        const oscs = voices.map(([type, semi, cents, amp]) => {
          const o = oscNode(ctx);
          o.type = type;
          o.frequency.value = hz(m + semi);
          o.detune.setValueAtTime(cents - 45, t);
          o.detune.linearRampToValueAtTime(cents, t + 0.03);
          const a = ctx.createGain();
          a.gain.value = amp;
          o.connect(a).connect(lp);
          o.start(t);
          o.stop(t + dur + 0.3);
          return o;
        });
        if (dur > 0.3) {
          const lfo = oscNode(ctx);
          const depth = ctx.createGain();
          lfo.frequency.value = 5.5;
          depth.gain.setValueAtTime(0, t);
          depth.gain.linearRampToValueAtTime(18, t + Math.min(0.4, dur * 0.6));
          lfo.connect(depth);
          for (const o of oscs) depth.connect(o.detune);
          lfo.start(t);
          lfo.stop(t + dur + 0.3);
        }
      } else if (lead === 'stab') {
        // stab de sintetizador (o "golpe" das trilhas de ação): serrilhadas desafinadas dobradas na oitava, filtro que
        // abre e fecha rápido e o som caindo logo, mesmo nas notas longas (é ataque, não sustentação)
        const fall = Math.min(0.25, dur);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.085 * vel, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.03 * vel, t + fall);
        g.gain.setValueAtTime(0.03 * vel, t + Math.max(fall, dur));
        g.gain.linearRampToValueAtTime(0, t + Math.max(fall, dur) + 0.08);
        const lp = filterNode(ctx);
        lp.type = 'lowpass';
        lp.Q.value = 5;
        lp.frequency.setValueAtTime(7000, t);
        lp.frequency.exponentialRampToValueAtTime(900, t + 0.2);
        lp.connect(g);
        // [onda, semitons, desafinação em cents, volume]
        for (const [type, semi, cents, amp] of [
          ['sawtooth', 0, -8, 0.4],
          ['sawtooth', 0, 8, 0.4],
          ['sawtooth', 12, 0, 0.3],
          ['square', -12, 0, 0.2],
        ] as const) {
          const o = oscNode(ctx);
          o.type = type;
          o.frequency.value = hz(m + semi);
          o.detune.value = cents;
          const a = ctx.createGain();
          a.gain.value = amp;
          o.connect(a).connect(lp);
          o.start(t);
          o.stop(t + Math.max(fall, dur) + 0.2);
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
      const lp = filterNode(ctx);
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      lp.connect(g);
      for (const d of [0, 7, -5]) {
        const o = oscNode(ctx);
        o.type = 'sawtooth';
        o.frequency.value = hz(m + d);
        o.detune.value = d === 0 ? 6 : -6;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.4);
      }
      break;
    }
    case 'power':
      // acorde de quinta aberto (tônica, quinta e oitava), soando
      env(0.045 * vel, 0.004, 0.08, 0.75);
      guitar(ctx, g, [hz(m), hz(m + 7), hz(m + 12)], t, t + dur + 0.3, 2600);
      break;
    case 'chug':
      // abafado (palm mute): curtinho e escuro
      g.gain.setValueAtTime(0.06 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      guitar(ctx, g, [hz(m), hz(m + 7)], t, t + 0.2, 1000);
      break;
    case 'gnote':
      // nota solta da guitarra base, aberta e sem a quinta (as escalas e cromatismos dos riffs)
      env(0.05 * vel, 0.004, 0.06, 0.7);
      guitar(ctx, g, [hz(m), hz(m) * 1.004], t, t + dur + 0.3, 2200);
      break;
    case 'sbass': {
      // baixo de sintetizador: serrilhada grossa + quadrada uma oitava abaixo, filtro que fecha rápido ("pulsado")
      g.gain.setValueAtTime(0.13 * vel, t);
      g.gain.setValueAtTime(0.13 * vel, t + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);
      const lp = filterNode(ctx);
      lp.type = 'lowpass';
      lp.Q.value = 6;
      lp.frequency.setValueAtTime(1500 * vel, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.12);
      lp.connect(g);
      for (const [type, semi] of [
        ['sawtooth', 0],
        ['square', -12],
      ] as const) {
        const o = oscNode(ctx);
        o.type = type;
        o.frequency.value = hz(m + semi);
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.08);
      }
      break;
    }
    case 'sarp': {
      // arpejo de sintetizador: bipe serrilhado curtinho, com o filtro fechando
      g.gain.setValueAtTime(0.045 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      const lp = filterNode(ctx);
      lp.type = 'lowpass';
      lp.Q.value = 4;
      lp.frequency.setValueAtTime(4200, t);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.12);
      lp.connect(g);
      for (const d of [0, 9]) {
        const o = oscNode(ctx);
        o.type = 'sawtooth';
        o.frequency.value = hz(m);
        o.detune.value = d;
        o.connect(lp);
        o.start(t);
        o.stop(t + 0.2);
      }
      break;
    }
    case 'spad': {
      // "cama" de cordas sintéticas que abaixa a cada tempo e volta (o "bombeado" das músicas eletrônicas)
      const peak = 0.03 * vel;
      const q = dur / 4;
      g.gain.setValueAtTime(0, t);
      for (let k = 0; k < 4; k++) {
        g.gain.setValueAtTime(peak * 0.15, t + k * q);
        g.gain.linearRampToValueAtTime(peak, t + k * q + q * 0.7);
      }
      g.gain.linearRampToValueAtTime(0, t + dur + 0.1);
      const lp = filterNode(ctx);
      lp.type = 'lowpass';
      lp.frequency.value = 1800;
      lp.connect(g);
      for (const d of [-12, 12]) {
        const o = oscNode(ctx);
        o.type = 'sawtooth';
        o.frequency.value = hz(m);
        o.detune.value = d;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.2);
      }
      break;
    }
    case 'zither': {
      // cítara chinesa (guzheng) dedilhada: ataque de unha brilhante que abafa rápido, com um leve "dobrar" da corda
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.1 * vel, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      const lp = filterNode(ctx);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(5200, t);
      lp.frequency.exponentialRampToValueAtTime(900, t + 0.25);
      lp.connect(g);
      for (const [type, mult, amp] of [
        ['triangle', 1, 1],
        ['sawtooth', 2, 0.25],
      ] as const) {
        const o = oscNode(ctx);
        const a = ctx.createGain();
        o.type = type;
        o.frequency.value = hz(m) * mult;
        o.detune.setValueAtTime(-25, t);
        o.detune.linearRampToValueAtTime(0, t + 0.06);
        a.gain.value = amp;
        o.connect(a).connect(lp);
        o.start(t);
        o.stop(t + 1);
      }
      break;
    }
    case 'block': {
      // bloco de madeira (o bastão do mestre marcando o passo): "toc" seco e agudo
      const o = oscNode(ctx);
      o.type = 'sine';
      o.frequency.setValueAtTime(hz(m) * 1.2, t);
      o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.02);
      o.connect(g);
      g.gain.setValueAtTime(0.16 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      o.start(t);
      o.stop(t + 0.09);
      break;
    }
    case 'crash':
      // prato de ataque: chiado agudo que demora a sumir
      noiseHit('highpass', 5200, 0.11 * vel, 1.1);
      break;
    case 'kick': {
      const o = oscNode(ctx);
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
      const o = oscNode(ctx);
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
        const o = oscNode(ctx);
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
