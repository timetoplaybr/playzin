import type { Sounds } from './sounds';

/** Duração da abertura completa (ms), sem contar o sumiço final. */
const DURATION = 2600;
const FADE = 450;
/** Espera no máximo isto pela página "assentar" antes de começar (a fenda já aparece parada). */
const MAX_WAIT_MS = 1500;
/** Quadros seguidos abaixo deste tempo = a página parou de carregar coisas pesadas. */
const QUIET_FRAME_MS = 40;
const QUIET_FRAMES = 4;

/** Como a abertura rodou (vai para o log do daemon: journalctl -u playzin-daemon | grep abertura). */
export interface BootStats {
  /** Quanto esperou a página assentar antes de começar. */
  waitedMs: number;
  frames: number;
  fps: number;
  /** Pior intervalo entre dois quadros. */
  worstMs: number;
  /** Quadros que demoraram mais de 50 ms (engasgos visíveis). */
  slowFrames: number;
}

/**
 * Abertura do Playzin ao ligar: um cartucho desce e encaixa na fenda, o nome aparece letra
 * por letra e toca um acorde de boas-vindas. Qualquer botão, tecla ou clique pula.
 * Desenho e sons próprios do Playzin.
 *
 * Para ficar fluida num Raspberry Pi:
 * - só começa depois que a página "assenta" (o Chromium acabou de abrir, o menu está montando, o
 *   som está sendo aberto); até lá mostra a fenda parada;
 * - o som é preparado antes e os dois sons são agendados de uma vez no relógio do áudio (abrir o
 *   áudio no meio da animação travava um quadro bem na hora do encaixe);
 * - só anima transform e opacity, que a placa de vídeo move sem redesenhar nada;
 * - o menu por baixo fica com as animações pausadas até a abertura sair.
 */
export class BootSplash {
  private readonly el: HTMLDivElement;
  private timers: number[] = [];
  private closing = false;
  private done = false;
  private resolveFinished!: () => void;
  /** Resolve quando a abertura sumiu da tela. */
  readonly finished = new Promise<void>((resolve) => (this.resolveFinished = resolve));
  /** Chamado uma vez, quando a abertura termina, com as medidas dos quadros. */
  onStats: (stats: BootStats) => void = () => undefined;
  private frameTimes: number[] = [];
  private waitedMs = 0;
  private measuring = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly sounds: Sounds,
  ) {
    const letters = [...'Playzin']
      .map((c, i) => `<span class="boot-letter${i >= 4 ? ' accent' : ''}" data-c="${c}" style="--i:${i}">${c}</span>`)
      .join('');
    this.el = document.createElement('div');
    this.el.className = 'boot waiting';
    this.el.innerHTML = `
      <div class="boot-mark">
        <div class="boot-slot-area">
          <div class="boot-cart"><span class="boot-cart-label"></span><span class="boot-cart-grip"></span></div>
        </div>
        <div class="boot-slot"></div>
        <div class="boot-ring"></div>
      </div>
      <div class="boot-word" aria-label="Playzin">${letters}</div>
      <div class="boot-tagline">seu console de cartuchos</div>`;
    host.append(this.el);
    host.classList.add('booting');
    this.el.addEventListener('pointerdown', () => this.skip());

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced) this.el.classList.add('reduced');
    void this.begin(reduced);
  }

  get isOpen(): boolean {
    return !this.done;
  }

  /** Encerra a abertura (com o sumiço suave). */
  skip(): void {
    if (this.closing) return;
    this.closing = true;
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers = [];
    this.el.classList.remove('waiting');
    this.el.classList.add('leaving');
    this.host.classList.remove('booting');
    window.setTimeout(() => {
      this.el.remove();
      this.done = true;
      this.measuring = false;
      this.reportStats();
      this.resolveFinished();
    }, FADE);
  }

  /** Espera a página assentar e o som ficar pronto; aí solta a animação e agenda os sons. */
  private async begin(reduced: boolean): Promise<void> {
    const t0 = performance.now();
    await Promise.race([Promise.all([document.fonts?.ready, this.sounds.warmUp(), quietFrames()]), sleep(MAX_WAIT_MS)]);
    if (this.closing) return;
    this.waitedMs = Math.round(performance.now() - t0);
    this.el.classList.remove('waiting');
    // No relógio do áudio: tocam na hora certa mesmo que a tela engasgue.
    this.sounds.bootClick(0.52);
    this.sounds.bootChime(1.25);
    this.measure();
    this.at(reduced ? 1200 : DURATION, () => this.skip());
  }

  private measure(): void {
    this.measuring = true;
    const tick = (now: number) => {
      if (!this.measuring) return;
      this.frameTimes.push(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private reportStats(): void {
    const t = this.frameTimes;
    if (t.length < 2) return;
    const gaps = t.slice(1).map((v, i) => v - t[i]!);
    const total = t[t.length - 1]! - t[0]!;
    this.onStats({
      waitedMs: this.waitedMs,
      frames: gaps.length,
      fps: Math.round((gaps.length / total) * 1000),
      worstMs: Math.round(Math.max(...gaps)),
      slowFrames: gaps.filter((g) => g > 50).length,
    });
  }

  private at(ms: number, fn: () => void): void {
    this.timers.push(window.setTimeout(fn, ms));
  }
}

/** Resolve quando alguns quadros seguidos saem rápidos (a página parou de trabalhar pesado). */
function quietFrames(): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    let last = start;
    let calm = 0;
    const tick = (now: number) => {
      calm = now - last < QUIET_FRAME_MS ? calm + 1 : 0;
      last = now;
      if (calm >= QUIET_FRAMES || now - start > MAX_WAIT_MS) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
