import { bankOf, type Bank, type ReadyBar } from './bars.js';
import { play } from './instruments.js';
import type { ParsedSong } from './song.js';
import { buildEvents, type Ev } from './styles.js';

/**
 * O que os dois tocadores (o de arquivo, `FilePlayer`, e o sintetizador ao vivo, `LivePlayer`) sabem fazer: o jogo
 * usa qualquer um deles do mesmo jeito.
 */
export interface SongPlayer {
  /** começa daqui a `delay` segundos (`fromBeat`: entra no meio da música, nesse tempo) */
  start(delay: number, fromBeat?: number): void;
  /** chame todo quadro */
  update(): void;
  /** pausa: cala o que estava agendado e congela o relógio */
  pause(): void;
  /** continua de onde parou */
  resume(): void;
  /** para, sumindo em `fade` segundos */
  stop(fade: number): void;
  /** acelera/desacelera sem cortar (1 = normal) */
  setTempo(rate: number): void;
  /** o tempo (batida) da música agora, pelo relógio do AudioContext (sem a latência da saída); negativo antes de começar */
  readonly beat: number;
  /** duração de um tempo agora, em segundos (muda com `setTempo`) */
  readonly beatSec: number;
}

/** Um compasso pronto que já foi agendado para tocar. */
interface BarSrc {
  node: AudioBufferSourceNode;
  ready: NonNullable<ReadyBar>;
  /** tempo (na linha do tempo, contando as repetições) em que o compasso começa */
  beat: number;
  /** compasso da música (uma passada) */
  bar: number;
  /** quando começa a tocar (tempo do AudioContext) */
  at: number;
}

/**
 * O SINTETIZADOR AO VIVO: toca uma música direto dos dados, agendando as notas um pouco antes da hora. Para não pesar,
 * cada compasso é gerado uma vez em memória (em segundo plano, ver `bars.ts`) e depois só é tocado como áudio pronto;
 * enquanto um compasso ainda não ficou pronto (ou com a música acelerada por `setTempo`), ele é sintetizado ao vivo.
 *
 * Nos jogos, o normal é tocar os arquivos exportados (`FilePlayer`); este fica para quando o arquivo não existe
 * (música nova ou mudada no modo dev).
 */
export class LivePlayer implements SongPlayer {
  private out?: GainNode;
  private t0 = 0;
  private started = false;
  private paused = false;
  private frozen = 0;
  private pausedAt = 0;
  private stopped = false;
  private queue: Ev[] = [];
  private qi = 0;
  /** próximo compasso (na linha do tempo, contando as repetições) a gerar */
  private cursorBar = 0;
  /** duração de um tempo agora (muda com setTempo) */
  beatSec: number;
  /** tempo extra (1 = normal) */
  private rate = 1;
  /** os compassos prontos desta música (sem: tudo ao vivo) */
  private bank?: Bank;
  /** os compassos prontos já agendados (os que ainda não acabaram) */
  private srcs: BarSrc[] = [];

  constructor(
    private ctx: AudioContext,
    private dest: AudioNode,
    readonly song: ParsedSong,
  ) {
    this.beatSec = song.beatSec;
  }

  get beat(): number {
    if (!this.started) return -99;
    if (this.paused) return this.frozen;
    return (this.ctx.currentTime - this.t0) / this.beatSec;
  }

  start(delay = 0.15, fromBeat = 0) {
    if (this.started || this.stopped) return;
    this.out = this.ctx.createGain();
    this.out.gain.value = this.song.def.volume ?? 1;
    this.out.connect(this.dest);
    this.t0 = this.ctx.currentTime + delay - fromBeat * this.beatSec;
    // entrando no meio: começa no próximo compasso inteiro
    if (fromBeat > 0) this.cursorBar = Math.ceil(fromBeat / this.song.def.beats - 1e-9);
    this.bank = bankOf(this.song, this.ctx.sampleRate);
    this.started = true;
  }

  setTempo(rate: number) {
    if (!this.started || this.stopped || rate === this.rate) return;
    this.rate = rate;
    const newSec = this.song.beatSec / rate;
    if (!this.paused) {
      // mantém a batida atual no mesmo lugar (na linha do agendamento): só o que vem depois fica mais rápido
      const sb = (this.ctx.currentTime - this.t0) / this.beatSec;
      this.t0 = this.ctx.currentTime - sb * newSec;
      // o que já foi agendado mais à frente seria tocado no tempo antigo: re-agenda a partir de agora
      const nowBeat = sb + 0.25 / newSec;
      this.qi = 0;
      while (this.qi < this.queue.length && this.queue[this.qi].beat < nowBeat) this.qi++;
      // compassos prontos: o que ainda não começou volta a ser ao vivo (no tempo novo); o que já está tocando
      // acompanha o tempo novo até acabar (por um instante, um pouco mais agudo/grave)
      const now = this.ctx.currentTime;
      const beats = this.song.def.beats;
      let requeue = false;
      this.srcs = this.srcs.filter((s) => {
        if (s.at <= now) {
          s.node.playbackRate.setValueAtTime(rate, now);
          return true;
        }
        s.node.stop();
        s.node.disconnect();
        for (const e of buildEvents(this.song, s.bar, s.bar + 1)) this.queue.push({ ...e, beat: e.beat + s.beat - s.bar * beats });
        requeue = true;
        return false;
      });
      if (requeue) {
        const rest = this.queue.slice(this.qi).sort((a, b) => a.beat - b.beat);
        this.queue = this.queue.slice(0, this.qi).concat(rest);
      }
    } else {
      // pausado: o relógio congelado continua na mesma batida
      this.t0 = this.pausedAt - this.frozen * newSec;
    }
    this.beatSec = newSec;
  }

  update() {
    if (!this.started || this.stopped || this.paused || !this.out) return;
    const { song, ctx } = this;
    const beats = song.def.beats;
    const ahead = ctx.currentTime - this.t0 + 0.25;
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
      const ready = this.rate === 1 && this.bank && !this.bank.failed ? this.bank.bars[bar] : undefined;
      if (ready !== undefined) {
        // compasso pronto: agenda já (bem antes da hora, então um quadro lento do jogo não faz ele falhar)
        if (ready) this.playBar(ready, abs * beats, bar);
      } else for (const e of buildEvents(song, bar, bar + 1)) this.queue.push({ ...e, beat: e.beat + offset });
      this.cursorBar++;
    }
    // esquece os compassos prontos que já acabaram
    if (this.srcs.length) {
      const now = ctx.currentTime;
      this.srcs = this.srcs.filter((s) => s.at + s.ready.buf.duration / this.rate > now);
    }
    while (this.qi < this.queue.length) {
      const e = this.queue[this.qi];
      const at = this.t0 + e.beat * this.beatSec;
      if (at - this.t0 > ahead) break;
      if (at >= ctx.currentTime - 0.02) play(ctx, this.out, e.lead ?? song.def.lead, e.kind, at, e.dur * this.beatSec, e.midi, e.vel);
      this.qi++;
    }
    if (this.qi > 256) {
      this.queue = this.queue.slice(this.qi - 32);
      this.qi = 32;
    }
  }

  pause() {
    if (this.paused || !this.started) return;
    this.frozen = this.beat;
    this.paused = true;
    this.pausedAt = this.ctx.currentTime;
    if (this.out) {
      for (const s of this.srcs) s.node.stop(this.pausedAt + 0.05);
      const old = this.out;
      old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
      setTimeout(() => old.disconnect(), 100);
      this.out = undefined;
    }
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.stopped) return;
    this.t0 += this.ctx.currentTime - this.pausedAt;
    this.out = this.ctx.createGain();
    this.out.gain.value = this.song.def.volume ?? 1;
    this.out.connect(this.dest);
    const now = this.ctx.currentTime - this.t0;
    this.qi = 0;
    while (this.qi < this.queue.length && this.queue[this.qi].beat * this.beatSec < now) this.qi++;
    // os compassos prontos que tinham sido calados continuam do ponto em que estavam
    const old = this.srcs;
    this.srcs = [];
    for (const s of old) this.playBar(s.ready, s.beat, s.bar);
  }

  /** Agenda um compasso pronto que começa no tempo `beat` (se a hora já passou, entra no meio dele). */
  private playBar(ready: NonNullable<ReadyBar>, beat: number, bar: number) {
    if (!this.out) return;
    const at = this.t0 + beat * this.beatSec - ready.pre / this.rate;
    const now = this.ctx.currentTime;
    const skip = Math.max(0, (now - at) * this.rate);
    if (skip >= ready.buf.duration) return;
    const node = this.ctx.createBufferSource();
    node.buffer = ready.buf;
    node.playbackRate.value = this.rate;
    node.connect(this.out);
    node.start(Math.max(at, now), skip);
    this.srcs.push({ node, ready, beat, bar, at });
  }

  stop(fade = 0.25) {
    if (this.stopped) return;
    this.stopped = true;
    if (this.out) {
      const g = this.out;
      g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
      setTimeout(() => g.disconnect(), fade * 1000 + 200);
    }
  }
}
