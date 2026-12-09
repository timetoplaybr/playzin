/**
 * CONSTANTES DO JOGO: identidade, resolução, cores, jogadores e os números de ajuste (velocidades, vidas...).
 * Números que mudam a dificuldade ficam aqui (ou num bloco no topo da cena que usa), com um comentário dizendo
 * o que acontece ao aumentar/diminuir. Nada de número mágico espalhado pelo código.
 */

/** Identificador do jogo: o mesmo "id" do public/playzin.json. Prefixa as chaves de save (save.ts). */
export const GAME_ID = '__GAME_ID__';

// Textos gerais. Os textos de cada tela/fase ficam na própria cena (ou num arquivo de dados dela).
export const TEXTS = {
  gameTitle: __GAME_TITLE_JSON__,
  subtitle: '',
};

// Resolução interna (pixel art). O canvas é escalado para caber na tela (16:9), sem suavizar.
export const GAME_W = 480;
export const GAME_H = 270;

export const COLORS = {
  gold: 0xf2c14e,
  ink: 0xf6e7c8,
  /** fundo (o mesmo de --bg no App.css e do backgroundColor do Phaser) */
  night: 0x120c24,
  /** caixas de menu */
  panel: 0x1d1433,
  /** textos secundários */
  soft: 0xc8b8ff,
  dim: 0x6a5a9a,
};

/** A fonte pixelada (carregada pelo @fontsource no main.tsx; o Boot espera ela antes de desenhar textos). */
export const FONT = '"Press Start 2P", monospace';

// ------------------------------------------------------------------ jogadores

export type PlayerId = 'p1' | 'p2' | 'p3' | 'p4';

export interface PlayerDef {
  id: PlayerId;
  /** nome curto (aparece no HUD, na janela de controles e nos avisos) */
  name: string;
  /** cor-tema (HUD, tiro, contorno) */
  color: number;
}

/** Quantos jogadores o jogo aceita (o máximo de "players" no playzin.json). */
export const MAX_PLAYERS = __MAX_PLAYERS__;

/** Os jogadores, na ordem dos controles (o 1º controle é do P1...). Troque nomes e cores pelos do seu jogo. */
export const PLAYERS: PlayerDef[] = (
  [
    { id: 'p1', name: 'P1', color: 0x4a86ff },
    { id: 'p2', name: 'P2', color: 0xff5fa2 },
    { id: 'p3', name: 'P3', color: 0x5ad06a },
    { id: 'p4', name: 'P4', color: 0xf2a03a },
  ] satisfies PlayerDef[]
).slice(0, MAX_PLAYERS);

/** Cor #rrggbb (para CSS e textos do Phaser) a partir de 0xrrggbb. */
export const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

// ------------------------------------------------------------------ ajustes (exemplo: a cena Play)

export const PLAYER = {
  speed: 120,
  /** quanto maior, mais "seco" o controle (menos inércia) */
  accel: 12,
  /** invencibilidade depois de um dano (ms) */
  invulnMs: 1600,
};

export const ROUND = {
  /** duração da partida de exemplo (s) */
  seconds: 60,
  /** a cada quantos ms aparece uma estrela */
  spawnMs: 900,
};
