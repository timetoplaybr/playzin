import Phaser from 'phaser';
import { isPausedByLauncher } from 'playzin/sdk';
import { PLAYERS, type PlayerId } from '../constants';
import { padOf } from './pads';

/**
 * CONTROLES de um jogador: teclado + controle (gamepad) lidos juntos, uma vez por quadro, com `read()`.
 * As cenas nunca leem teclas/botões soltos para a jogabilidade: perguntam ao InputState ("apertou pular?").
 *
 * Teclado (com 2+ jogadores): P1 = W A S D + Espaço (ação) + Shift esq./F (especial) ·
 *                             P2 = setas + Enter/0 do numérico (ação) + Shift dir./. (especial).
 * Jogando sozinho, o P1 usa as duas metades do teclado. P3 e P4 só com controle.
 * Controle (padrão Xbox): analógico/direcional movem · A = ação (ou pular, com `platformer`) · X/RB/RT = ação ·
 * B = especial · START = pausa · BACK/View = voltar · Y = trocar controles (tela inicial).
 * Teclas de sistema (todas as pessoas): P/Esc = pausa · Esc/Backspace = voltar.
 *
 * Com o menu rápido do console Playzin aberto, ninguém aperta nada (o jogo está pausado por fora).
 */
export interface InputState {
  /** -1..1 (analógico, direcional ou teclas) */
  x: number;
  y: number;
  /** passo de menu neste quadro: -1, 0 ou 1 (borda: não repete segurando) */
  stepX: number;
  stepY: number;
  /** botão de ação segurado / apertado neste quadro */
  fire: boolean;
  firePressed: boolean;
  /** confirmar nos menus (= apertou ação: Espaço, Enter, A) */
  confirmPressed: boolean;
  /** pular (com `platformer`: A no controle, "para cima" no teclado) */
  jump: boolean;
  jumpPressed: boolean;
  /** segurando para baixo (descer de plataformas, agachar) */
  down: boolean;
  specialPressed: boolean;
  /** pausa: START no controle, P/Esc no teclado */
  startPressed: boolean;
  /** voltar nos menus: B ou BACK no controle, Esc/Backspace no teclado */
  cancelPressed: boolean;
  /** Y do controle (ou T): trocar quem usa qual controle, na tela inicial */
  swapPressed: boolean;
}

/** Botões no padrão "standard" (Xbox): A=0 B=1 X=2 Y=3 LB=4 RB=5 LT=6 RT=7 View=8 Menu=9 L3=10 R3=11. */
const BTN = { A: 0, B: 1, X: 2, Y: 3, RB: 5, RT: 7, BACK: 8, START: 9 };

type Scheme = { up: string[]; down: string[]; left: string[]; right: string[]; fire: string[]; special: string[] };

const P1: Scheme = { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], fire: ['Space'], special: ['ShiftLeft', 'KeyF'] };
const P2: Scheme = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  fire: ['Enter', 'NumpadEnter', 'Numpad0'],
  special: ['ShiftRight', 'Period'],
};
const merge = (a: Scheme, b: Scheme): Scheme => ({
  up: [...a.up, ...b.up],
  down: [...a.down, ...b.down],
  left: [...a.left, ...b.left],
  right: [...a.right, ...b.right],
  fire: [...a.fire, ...b.fire],
  special: [...a.special, ...b.special],
});
const NONE: Scheme = { up: [], down: [], left: [], right: [], fire: [], special: [] };

function schemeOf(id: PlayerId): Scheme {
  if (PLAYERS.length === 1) return merge(P1, P2);
  return id === 'p1' ? P1 : id === 'p2' ? P2 : NONE;
}

const START_KEYS = ['KeyP', 'Escape'];
const CANCEL_KEYS = ['Escape', 'Backspace'];
const SWAP_KEYS = ['KeyT'];

export interface ControlsOptions {
  /** Plataforma: no controle, A pula (e não é ação); no teclado, pular é "para cima". */
  platformer?: boolean;
}

export class Controls {
  /** teclas seguradas agora (event.code: independe do layout ABNT/US) */
  private held = new Set<string>();
  /** teclas apertadas desde a última leitura (toques mais curtos que um quadro também contam) */
  private tapped = new Set<string>();
  private prevBtn: Record<number, boolean> = {};
  private prevFire = false;
  private prevJump = false;
  private prevX = 0;
  private prevY = 0;
  private scheme: Scheme;
  /** a última leitura */
  last?: InputState;

  constructor(
    private scene: Phaser.Scene,
    readonly id: PlayerId,
    private opts: ControlsOptions = {},
  ) {
    this.scheme = schemeOf(id);
    const kb = scene.input.keyboard!;
    const onDown = (e: KeyboardEvent) => {
      if (!e.repeat) this.tapped.add(e.code);
      this.held.add(e.code);
    };
    const onUp = (e: KeyboardEvent) => this.held.delete(e.code);
    // a janela perdeu o foco: nada fica "preso" apertado
    const onBlur = () => this.held.clear();
    kb.on('keydown', onDown);
    kb.on('keyup', onUp);
    window.addEventListener('blur', onBlur);
    // impede a página de rolar com Espaço/setas
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT');
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      kb.off('keydown', onDown);
      kb.off('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  private pad() {
    return padOf(this.scene, this.id);
  }

  /** Este jogador está com um controle? */
  get hasPad() {
    return !!this.pad();
  }

  /** Vibra o controle (se ele suportar). */
  rumble(ms = 160, strength = 0.5) {
    const act = this.pad()?.vibration as
      | { playEffect?: (type: string, p: { duration: number; strongMagnitude: number; weakMagnitude: number }) => Promise<unknown> }
      | undefined;
    try {
      act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 })?.catch?.(() => {});
    } catch {
      /* controle sem vibração */
    }
  }

  /** Botão apertado agora (borda), lido direto do controle. */
  private edge(pad: Phaser.Input.Gamepad.Gamepad | undefined, i: number) {
    const down = !!pad?.buttons[i]?.pressed;
    const was = this.prevBtn[i] ?? false;
    this.prevBtn[i] = down;
    return down && !was;
  }

  read(): InputState {
    const tapped = this.tapped;
    this.tapped = new Set();
    const pad = this.pad();

    // menu rápido do console aberto: tudo solto (e as bordas são consumidas, para nada vazar ao voltar)
    if (isPausedByLauncher()) {
      for (const b of Object.values(BTN)) this.edge(pad, b);
      this.prevFire = this.prevJump = false;
      this.prevX = this.prevY = 0;
      return (this.last = NEUTRAL);
    }

    const s = this.scheme;
    const any = (codes: string[]) => codes.some((c) => this.held.has(c));
    const tap = (codes: string[]) => codes.some((c) => tapped.has(c));

    let x = (any(s.right) ? 1 : 0) - (any(s.left) ? 1 : 0);
    let y = (any(s.down) ? 1 : 0) - (any(s.up) ? 1 : 0);
    let fire = any(s.fire);
    let jump = this.opts.platformer ? any(s.up) : false;
    let down = any(s.down);
    let specialPressed = tap(s.special);
    const fireTapped = tap(s.fire);
    const jumpTapped = !!this.opts.platformer && tap(s.up);

    // teclas de sistema valem para todos
    let startPressed = tap(START_KEYS);
    let cancelPressed = tap(CANCEL_KEYS);
    let swapPressed = tap(SWAP_KEYS);

    // B: "voltar" nos menus e "especial" no jogo (cada cena usa o que precisa)
    const bPressed = this.edge(pad, BTN.B);
    startPressed = this.edge(pad, BTN.START) || startPressed;
    cancelPressed = bPressed || this.edge(pad, BTN.BACK) || cancelPressed;
    swapPressed = this.edge(pad, BTN.Y) || swapPressed;
    specialPressed = specialPressed || bPressed;
    if (pad) {
      const dz = 0.25;
      const sx = pad.leftStick.x;
      const sy = pad.leftStick.y;
      if (Math.abs(sx) > dz) x = sx;
      if (Math.abs(sy) > dz) y = sy;
      if (pad.left) x = -1;
      if (pad.right) x = 1;
      if (pad.up) y = -1;
      if (pad.down) y = 1;
      down = down || pad.down || sy > 0.5;
      const a = !!pad.buttons[BTN.A]?.pressed;
      const other = !!pad.buttons[BTN.X]?.pressed || !!pad.buttons[BTN.RB]?.pressed || Number(pad.buttons[BTN.RT]?.value) > 0.3;
      if (this.opts.platformer) {
        jump = jump || a;
        fire = fire || other;
      } else {
        fire = fire || a || other;
      }
    }

    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }

    fire = fire || fireTapped;
    jump = jump || jumpTapped;
    const firePressed = fireTapped || (fire && !this.prevFire);
    const jumpPressed = jumpTapped || (jump && !this.prevJump);
    this.prevFire = fire;
    this.prevJump = jump;

    // passos de menu: só na borda (passou de meio caminho agora)
    const step = (v: number, prev: number) => (Math.abs(v) > 0.5 && Math.abs(prev) <= 0.5 ? Math.sign(v) : 0);
    const stepX = step(x, this.prevX);
    const stepY = step(y, this.prevY);
    this.prevX = x;
    this.prevY = y;

    this.last = {
      x,
      y,
      stepX,
      stepY,
      fire,
      firePressed,
      confirmPressed: firePressed,
      jump,
      jumpPressed,
      down,
      specialPressed,
      startPressed,
      cancelPressed,
      swapPressed,
    };
    return this.last;
  }
}

const NEUTRAL: InputState = {
  x: 0,
  y: 0,
  stepX: 0,
  stepY: 0,
  fire: false,
  firePressed: false,
  confirmPressed: false,
  jump: false,
  jumpPressed: false,
  down: false,
  specialPressed: false,
  startPressed: false,
  cancelPressed: false,
  swapPressed: false,
};

/** Controles de todos os jogadores do jogo (um por jogador, na ordem de PLAYERS). */
export const allControls = (scene: Phaser.Scene, opts?: ControlsOptions) => PLAYERS.map((p) => new Controls(scene, p.id, opts));

/** Lê todos e junta (para menus: qualquer pessoa pode mexer). Leia UMA vez por quadro. */
export const readAll = (list: Controls[]) => mergeStates(list.map((c) => c.read()));

/** Junta leituras já feitas (quando a cena precisa delas separadas e juntas no mesmo quadro). */
export function mergeStates(states: InputState[]): InputState {
  const pick = (k: keyof InputState) => states.some((s) => s[k]);
  const firstStep = (k: 'stepX' | 'stepY') => states.find((s) => s[k] !== 0)?.[k] ?? 0;
  return {
    x: states.find((s) => s.x !== 0)?.x ?? 0,
    y: states.find((s) => s.y !== 0)?.y ?? 0,
    stepX: firstStep('stepX'),
    stepY: firstStep('stepY'),
    fire: pick('fire'),
    firePressed: pick('firePressed'),
    confirmPressed: pick('confirmPressed'),
    jump: pick('jump'),
    jumpPressed: pick('jumpPressed'),
    down: pick('down'),
    specialPressed: pick('specialPressed'),
    startPressed: pick('startPressed'),
    cancelPressed: pick('cancelPressed'),
    swapPressed: pick('swapPressed'),
  };
}
