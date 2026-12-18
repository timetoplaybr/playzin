import type { SongPlayer } from './live.js';
import { MUSIC_MANIFEST, type MusicEntry, type MusicManifest, type MusicTrack } from './manifest.js';

/**
 * O TOCADOR DE ARQUIVOS: as músicas exportadas pelo `playzin musicas` (Ogg Opus, mono) tocadas com um
 * AudioBufferSourceNode só (introdução e depois o trecho que repete, sem emenda). Custa quase nada para o
 * processador de áudio, ao contrário de sintetizar as notas ao vivo.
 *
 *   const lib = MusicLibrary.for(ctx);              // um por AudioContext (lê musicas/musicas.json)
 *   const p = new FilePlayer(lib, ctx, saida, 'invasao', 112);
 *   p.start(0.3);  p.setTempo(1.25);  p.pause();  p.resume();  p.stop(0.6);
 */

/** quantas músicas ficam decodificadas na memória (cada minuto de música ocupa ~11 MB): a da fase, a do menu e mais uma */
const KEEP_SONGS = 3;
/** antecedência (s) para começar um arquivo (o processador de áudio precisa de alguns milissegundos) */
const LEAD = 0.03;
/** troca de variante (alarme): duração da mistura entre o arquivo velho e o novo (s) */
const CROSSFADE = 0.08;
/** entrando no meio da música (o arquivo demorou a carregar, voltou da pausa): sobe o volume em tanto tempo (s) */
const FADE_IN = 0.03;

interface Cached {
  song: string;
  promise: Promise<AudioBuffer>;
  buf?: AudioBuffer;
  used: number;
}

/** As músicas exportadas de um jogo: o manifesto e os arquivos já decodificados (carrega sob demanda). */
export class MusicLibrary {
  private static libs = new WeakMap<BaseAudioContext, Map<string, MusicLibrary>>();

  /** A biblioteca de `base` (pasta com o musicas.json, relativa à página) neste AudioContext. */
  static for(ctx: BaseAudioContext, base = 'musicas/'): MusicLibrary {
    let m = MusicLibrary.libs.get(ctx);
    if (!m) MusicLibrary.libs.set(ctx, (m = new Map()));
    let lib = m.get(base);
    if (!lib) m.set(base, (lib = new MusicLibrary(ctx, base)));
    return lib;
  }

  /** o manifesto, depois de carregado (`null` = não existe / não deu para ler) */
  loaded?: MusicManifest | null;
  private manifestP?: Promise<MusicManifest | null>;
  private cache = new Map<string, Cached>();
  private pinned = new Set<string>();
  private clock = 0;

  private constructor(
    readonly ctx: BaseAudioContext,
    readonly base: string,
  ) {}

  /** Lê o manifesto (uma vez). Sem ele (ainda não exportou), devolve `null`. */
  manifest(): Promise<MusicManifest | null> {
    this.manifestP ??= fetch(this.base + MUSIC_MANIFEST)
      .then((r) => (r.ok ? (r.json() as Promise<MusicManifest>) : null))
      .catch(() => null)
      .then((m) => (this.loaded = m && typeof m === 'object' && m.songs ? m : null));
    return this.manifestP;
  }

  async entry(id: string): Promise<MusicEntry | undefined> {
    return (await this.manifest())?.songs[id];
  }

  /** Nunca tira esta música da memória (ex.: a do menu, que volta toda hora). */
  pin(id: string) {
    this.pinned.add(id);
  }

  /** O arquivo já decodificado (ou `undefined`, se ainda não). */
  peek(track: MusicTrack): AudioBuffer | undefined {
    const c = this.cache.get(track.file);
    if (c) c.used = ++this.clock;
    return c?.buf;
  }

  /** Baixa e decodifica um arquivo (uma vez; quem pedir de novo recebe o mesmo). */
  load(song: string, track: MusicTrack): Promise<AudioBuffer> {
    let c = this.cache.get(track.file);
    if (!c) {
      const entry: Cached = {
        song,
        used: ++this.clock,
        promise: fetch(this.base + track.file)
          .then((r) => {
            if (!r.ok) throw new Error(`música ${track.file}: ${r.status}`);
            return r.arrayBuffer();
          })
          .then((data) => this.ctx.decodeAudioData(data))
          .then((buf) => (entry.buf = buf)),
      };
      entry.promise.catch(() => this.cache.delete(track.file));
      this.cache.set(track.file, (c = entry));
      this.trim(song);
    }
    c.used = ++this.clock;
    return c.promise;
  }

  /** Carrega uma música (e as variantes dela) sem tocar: chame antes, para ela já estar pronta na hora. */
  async preload(id: string, variants = true): Promise<void> {
    const e = await this.entry(id);
    if (!e) return;
    await Promise.all([e, ...(variants ? e.variants : [])].map((t) => this.load(id, t))).catch(() => undefined);
  }

  /** Tira da memória as músicas pedidas há mais tempo (quem estiver tocando continua com o áudio dela). */
  private trim(keep: string) {
    const last = new Map<string, number>();
    for (const c of this.cache.values()) last.set(c.song, Math.max(last.get(c.song) ?? 0, c.used));
    const loose = [...last].filter(([s]) => s !== keep && !this.pinned.has(s)).sort((a, b) => a[1] - b[1]);
    let over = last.size - KEEP_SONGS;
    for (const [song] of loose) {
      if (over-- <= 0) break;
      for (const [file, c] of this.cache) if (c.song === song) this.cache.delete(file);
    }
  }
}

/** Um ponto do relógio: em `ctx` (tempo do AudioContext) a música estava no tempo `beat`, andando `sec` s por tempo. */
interface Anchor {
  ctx: number;
  beat: number;
  sec: number;
}

/** Um arquivo tocando. */
interface Src {
  track: MusicTrack;
  node: AudioBufferSourceNode;
  gain: GainNode;
  /** a velocidade em que está tocando (playbackRate) */
  speed: number;
}

export interface FilePlayerOptions {
  /**
   * A música não está no manifesto (ou `accept` recusou): o jogo decide o que fazer (ex.: no modo dev, tocar ao vivo).
   * `beat` = onde a música estaria agora. Sem isto, segue calado (o relógio continua andando).
   */
  onMissing?: (why: string, beat: number) => void;
  /** confere a música do manifesto antes de usar (ex.: no modo dev, se não está velha); devolve o motivo para recusar */
  accept?: (entry: MusicEntry, manifest: MusicManifest) => string | undefined;
  /**
   * Se o arquivo ainda não carregou na hora do `start`, espera até tantos segundos por ele para começar do começo
   * (o relógio fica parado no 0 enquanto isso). Passou disso, o relógio anda e a música entra no meio quando chegar.
   * Padrão 3; use 0 quando o jogo anda pelo relógio da música (fase de ritmo).
   */
  wait?: number;
}

/**
 * Toca uma música exportada. O relógio (`beat`) anda pelo AudioContext desde o `start`, mesmo antes do arquivo
 * carregar (fica em silêncio e entra no ponto certo quando chega).
 *
 * `setTempo`: se a música tem uma variante nesse andamento (ex.: 1.25), troca para ela no próximo meio tempo, com
 * uma mistura curtinha (mesma altura); senão, acelera/desacelera o áudio (o tom muda junto, como um disco).
 */
export class FilePlayer implements SongPlayer {
  private entry?: MusicEntry;
  private missing = false;
  private out?: GainNode;
  private src?: Src;
  /** trocando de variante: o arquivo que está saindo (até o fim da mistura) */
  private leaving?: Src;
  /** a hora (AudioContext) em que a troca de variante termina */
  private switchEnd = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private anchors: Anchor[] = [];
  private started = false;
  private paused = false;
  /** esperando o arquivo para começar do começo (até esta hora do AudioContext) */
  private holdUntil = 0;
  private holdTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private frozen = 0;
  private rate = 1;
  /** duração de um tempo no andamento original */
  private readonly baseSec: number;

  constructor(
    private lib: MusicLibrary,
    private ctx: AudioContext,
    private dest: AudioNode,
    readonly id: string,
    bpm: number,
    private opts: FilePlayerOptions = {},
  ) {
    this.baseSec = 60 / bpm;
    // já começa a carregar (o arquivo e as variantes), antes do `start`
    void lib.entry(id).then((e) => {
      if (this.stopped) return;
      const why = !e ? 'não foi exportada' : this.lib.loaded && this.opts.accept?.(e, this.lib.loaded);
      if (why || !e) {
        this.missing = true;
        this.opts.onMissing?.(why || 'não foi exportada', this.beat);
        return;
      }
      this.entry = e;
      for (const t of [e, ...e.variants]) void lib.load(id, t).then(() => this.retarget(), () => undefined);
    });
  }

  /** duração de um tempo agora */
  get beatSec() {
    return this.baseSec / this.rate;
  }

  get beat(): number {
    if (!this.started) return -99;
    if (this.paused) return this.frozen;
    if (this.holdUntil) return Math.min(0, this.beatAt(this.ctx.currentTime));
    return this.beatAt(this.ctx.currentTime);
  }

  /** O arquivo não existe: este tocador não vai tocar nada (só o relógio anda). */
  get isMissing() {
    return this.missing;
  }

  start(delay = 0.15, fromBeat = 0) {
    if (this.started || this.stopped) return;
    this.started = true;
    this.out = this.ctx.createGain();
    this.out.connect(this.dest);
    const now = this.ctx.currentTime;
    this.anchors = [{ ctx: now + delay, beat: fromBeat, sec: this.beatSec }];
    const wait = this.opts.wait ?? 3;
    const want = this.wanted();
    if (wait > 0 && fromBeat === 0 && !this.missing && !(want && this.lib.peek(want))) {
      // o arquivo ainda não chegou: segura o começo (quando ele chegar, `retarget` começa do começo)
      this.holdUntil = now + delay + wait;
      this.holdTimer = setTimeout(() => {
        // demorou demais: o relógio segue de onde estaria, e a música entra no meio quando chegar
        this.holdUntil = 0;
      }, (delay + wait) * 1000);
    }
    this.retarget();
  }

  update() {
    // (nada a agendar: o arquivo toca sozinho) só esquece os pontos de relógio e o arquivo da troca que já passaram
    const now = this.ctx.currentTime;
    while (this.anchors.length > 1 && this.anchors[1].ctx <= now) this.anchors.shift();
    if (this.leaving && now > this.switchEnd) this.leaving = undefined;
  }

  setTempo(rate: number) {
    if (!this.started || this.stopped || rate === this.rate) return;
    this.rate = rate;
    this.retarget();
  }

  pause() {
    if (this.paused || !this.started || this.stopped) return;
    this.frozen = this.beat;
    this.paused = true;
    this.holdUntil = 0;
    clearTimeout(this.holdTimer);
    clearTimeout(this.retry);
    for (const s of [this.src, this.leaving]) if (s) this.drop(s, 0.01);
    this.src = this.leaving = undefined;
  }

  resume() {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.anchors = [{ ctx: this.ctx.currentTime + LEAD, beat: this.frozen, sec: this.beatSec }];
    this.retarget();
  }

  stop(fade = 0.25) {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.holdTimer);
    const out = this.out;
    if (out) {
      out.gain.setTargetAtTime(0, this.ctx.currentTime, Math.max(0.005, fade / 3));
      for (const s of [this.src, this.leaving]) s?.node.stop(this.ctx.currentTime + fade + 0.2);
      setTimeout(() => out.disconnect(), fade * 1000 + 300);
    }
    this.src = this.leaving = undefined;
  }

  // ------------------------------------------------------------------ relógio

  private anchorAt(t: number) {
    let a = this.anchors[0];
    for (const b of this.anchors) if (b.ctx <= t) a = b;
    return a;
  }

  private beatAt(t: number) {
    const a = this.anchorAt(t);
    return a.beat + (t - a.ctx) / a.sec;
  }

  private timeAt(beat: number) {
    const a = this.anchors[this.anchors.length - 1];
    return a.ctx + (beat - a.beat) * a.sec;
  }

  /** A partir de `t`, um tempo dura `sec` (o que vinha depois de `t` é descartado). */
  private reanchor(t: number, sec: number) {
    const beat = this.beatAt(t);
    this.anchors = this.anchors.filter((a) => a.ctx < t);
    this.anchors.push({ ctx: t, beat, sec });
  }

  // ------------------------------------------------------------------ arquivos

  /** Onde fica o tempo `beat` no arquivo (s); `undefined` = depois do fim (música que não repete). */
  private fileSec(track: MusicTrack, beat: number): number | undefined {
    let s = track.start + (beat * 60) / track.bpm;
    if (this.entry?.loop && s >= track.loopEnd) s = track.loopStart + ((s - track.loopStart) % (track.loopEnd - track.loopStart));
    return s < track.duration ? s : undefined;
  }

  /** O arquivo certo para o andamento pedido: a variante mais perto (ou o original). */
  private wanted(): MusicTrack | undefined {
    const e = this.entry;
    if (!e) return undefined;
    let best: MusicTrack = e;
    for (const v of e.variants) if (Math.abs(v.rate - this.rate) < Math.abs(best.rate - this.rate) - 1e-6) best = v;
    return best;
  }

  /** O relógio passa a andar no andamento atual a partir de `t` (se já não estava). */
  private pace(t: number) {
    const sec = this.beatSec;
    if (Math.abs(this.anchorAt(t).sec - sec) > 1e-9) this.reanchor(t, sec);
  }

  /** Deixa tocando o que devia estar tocando (chamado a cada mudança e quando um arquivo termina de carregar). */
  private retarget() {
    if (!this.started || this.paused || this.stopped) return;
    const now = this.ctx.currentTime;
    if (now < this.switchEnd) {
      // no meio de uma troca de variante: confere de novo quando ela acabar
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.retarget(), (this.switchEnd - now) * 1000 + 20);
      return;
    }
    const want = this.wanted();
    const ready = want && this.lib.peek(want);
    const cur = this.src;
    if (!want || !ready || (cur && cur.track === want)) {
      // nada novo para tocar agora (ou o mesmo arquivo; ou a variante ainda carregando): só muda a velocidade
      this.pace(now);
      if (cur) {
        const speed = this.rate / cur.track.rate;
        if (Math.abs(speed - cur.speed) > 1e-4) {
          cur.node.playbackRate.setValueAtTime(speed, now);
          cur.speed = speed;
        }
      }
      return; // (quando o arquivo carregar, `retarget` é chamado de novo)
    }
    if (!cur) {
      if (this.holdUntil) {
        // estava esperando o arquivo: começa do começo (o tempo 0 logo depois da folguinha do arquivo)
        const zero = Math.max(this.anchors[0].ctx, now + LEAD + want.start / (this.rate / want.rate));
        this.anchors = [{ ctx: zero, beat: 0, sec: this.beatSec }];
        this.holdUntil = 0;
        clearTimeout(this.holdTimer);
      }
      this.pace(now);
      return this.join(want, ready);
    }
    // troca de variante no próximo meio tempo (contado no passo de agora), misturando os dois por um instante
    const at = this.timeAt(Math.ceil(this.beatAt(now + LEAD + CROSSFADE) * 2) / 2);
    const from = at - CROSSFADE / 2;
    this.pace(from);
    this.switchEnd = at + CROSSFADE / 2;
    this.drop(cur, CROSSFADE, from);
    this.leaving = cur;
    this.src = undefined;
    this.join(want, ready, from);
  }

  /** Começa a tocar `track` em `when` (ou o quanto antes), no ponto do arquivo que corresponde ao relógio. */
  private join(track: MusicTrack, buf: AudioBuffer, when?: number) {
    if (!this.out) return;
    const speed = this.rate / track.rate;
    const now = this.ctx.currentTime;
    const zero = this.timeAt(this.beatOfFileStart(track));
    let at = Math.max(now + LEAD, when ?? 0);
    let offset: number | undefined;
    if (when === undefined && zero >= at) {
      // começa do começo do arquivo (o normal: `start` com um pouquinho de antecedência)
      at = zero;
      offset = 0;
    } else {
      offset = this.fileSec(track, this.beatAt(at));
      if (offset === undefined) return; // já acabou
    }
    const node = this.ctx.createBufferSource();
    node.buffer = buf;
    node.playbackRate.value = speed;
    if (this.entry!.loop) {
      node.loop = true;
      node.loopStart = track.loopStart;
      node.loopEnd = track.loopEnd;
    }
    const gain = this.ctx.createGain();
    if (when !== undefined || offset > track.start + 0.01) {
      // entrando no meio (ou misturando com o arquivo que sai): sobe o volume
      const fade = when !== undefined ? CROSSFADE : FADE_IN;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(track.gain, at + fade);
    } else gain.gain.value = track.gain;
    node.connect(gain).connect(this.out);
    node.start(at, offset);
    this.src = { track, node, gain, speed };
  }

  /** o tempo (batida) que cai no começo do arquivo (antes do 0: a folguinha do ataque) */
  private beatOfFileStart(track: MusicTrack) {
    return -(track.start * track.bpm) / 60;
  }

  /** Some com um arquivo tocando em `fade` s (a partir de `from`). */
  private drop(s: Src, fade: number, from = this.ctx.currentTime) {
    s.gain.gain.cancelScheduledValues(from);
    s.gain.gain.setValueAtTime(s.gain.gain.value, from);
    s.gain.gain.linearRampToValueAtTime(0, from + fade);
    s.node.stop(from + fade + 0.02);
    setTimeout(() => s.gain.disconnect(), (from + fade - this.ctx.currentTime) * 1000 + 200);
  }
}
