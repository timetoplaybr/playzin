import { PLAYERS, type PlayerId } from './constants';

/**
 * JANELA DE CONTROLES (H ou F1 no teclado, LB no controle) — o conteúdo muda com a tela em que vocês estão.
 * O React (App.tsx) desenha; aqui ficam só os textos. Cena nova = uma página nova em HELP (pela chave da cena).
 *
 * Cada página tem:
 *  - `rows`: uma linha por ação, com as teclas de cada jogador no teclado (`keys`) e as do controle (`pad`);
 *  - `tips`: 1 a 3 frases curtas com o objetivo / o truque da tela.
 * Teclas vão entre colchetes e viram "botõezinhos": '[W] [A] [S] [D]', '[Shift] esq. ou [F]'.
 * Ícones: '[↑]' '[↓]' '[←]' '[→]' (setas) · '[setas]' (as quatro) · '[+]' (direcional do controle).
 * Na coluna do controle, '[A]' '[B]' '[X]' '[Y]' viram os botões redondos coloridos; '[LB]' '[START]' etc. viram botões compridos.
 * O jogo também pode abrir a janela sozinho: `EventBus.emit('open-help')`.
 */

export interface HelpRow {
  /** o que faz */
  label: string;
  /** teclas de cada jogador que joga no teclado (P1 e P2) */
  keys: Partial<Record<PlayerId, string>>;
  pad: string;
}

export interface HelpPage {
  title: string;
  rows: HelpRow[];
  tips?: string[];
  /** linha de baixo; cada trecho separado por '·' vira uma etiqueta */
  footer?: string;
  /** é uma tela de jogo (mostra o rodapé padrão das partidas) */
  inGame?: boolean;
}

const SOLO = PLAYERS.length === 1;

/** Teclas do P1 e do P2 (jogando sozinho, o P1 usa as duas). */
const kb = (p1: string, p2: string): HelpRow['keys'] => (SOLO ? { p1: `${p1} ou ${p2}` } : { p1, p2 });

// ------------------------------------------------------------------ peças que se repetem

const MOVE = (label = 'mover'): HelpRow => ({ label, keys: kb('[W] [A] [S] [D]', '[setas]'), pad: '[L] ou [+]' });
const ACTION = (label = 'ação'): HelpRow => ({ label, keys: kb('[Espaço]', '[Enter]'), pad: '[A] [X] [RB]' });
const MENU_MOVE: HelpRow = { label: 'escolher', keys: kb('[W] [S]', '[↑] [↓]'), pad: '[+]' };
const MENU_OK: HelpRow = { label: 'confirmar', keys: kb('[Espaço]', '[Enter]'), pad: '[A]' };
const MENU_BACK: HelpRow = { label: 'voltar', keys: { p1: '[Esc]', ...(SOLO ? {} : { p2: '[Esc]' }) }, pad: '[B]' };

/** Rodapé padrão das telas de jogo. */
export const GAME_FOOTER = 'pausa [P] [Esc] [START] · som [N] (na abertura)';

// ------------------------------------------------------------------ páginas (pela chave da cena)

export const HELP: Record<string, HelpPage> = {
  Opening: {
    title: 'MENU PRINCIPAL',
    rows: [MENU_MOVE, MENU_OK, ...(SOLO ? [] : [{ label: 'trocar controles P1/P2', keys: { p1: '[T]', p2: '[T]' }, pad: '[Y]' }])],
    tips: ['N liga e desliga o som.'],
    footer: '',
  },
  Options: {
    title: 'OPÇÕES',
    rows: [MENU_MOVE, { label: 'mudar', keys: kb('[A] [D]', '[←] [→]'), pad: '[+]' }, MENU_OK, MENU_BACK],
  },
  Achievements: {
    title: 'CONQUISTAS',
    rows: [{ label: 'rolar', keys: kb('[W] [S]', '[↑] [↓]'), pad: '[+]' }, MENU_BACK],
  },
  Play: {
    title: 'PARTIDA',
    rows: [MOVE('andar'), ACTION('entrar na partida')],
    tips: ['Peguem o máximo de estrelas antes do tempo acabar.', 'As estrelas somem depois de um tempo: corram!'],
    inGame: true,
  },
};

/** A página da cena atual (cenas sem página mostram uma genérica). */
export function helpFor(scene: string): HelpPage {
  return HELP[scene] ?? { title: 'CONTROLES', rows: [MOVE(), ACTION()], inGame: false };
}
