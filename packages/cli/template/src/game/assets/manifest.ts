import { PLAYERS } from '../constants';

/**
 * MANIFESTO DE ARTES — a lista de todas as imagens do jogo, com nome de arquivo e tamanho.
 *
 * Coloque os PNGs reais em `src/game/assets/art/sprites/` e `src/game/assets/art/backgrounds/` com exatamente
 * estes nomes e tamanhos. Se um arquivo não existir, o Boot gera um placeholder em código (placeholders.ts):
 * o jogo roda desde o primeiro dia e cada arte real substitui o placeholder sozinha, sem mexer em código.
 * Com `npm run dev` rodando, basta salvar o PNG na pasta que a página recarrega. Tamanho errado = aviso no
 * console do navegador ("[arte] ... esperado ...").
 *
 * Layout de toda spritesheet: grade de `cols` x `rows`, quadros lidos da esquerda para a direita, de cima para
 * baixo (índice = linha * cols + coluna), sem margem nem espaçamento. A especificação de cada arte (o que tem em
 * cada linha, paleta, direção) fica no ART_SPECS.md.
 */

export interface SheetDef {
  key: string;
  file: string;
  frameWidth: number;
  frameHeight: number;
  cols: number;
  rows: number;
}

export interface ImageDef {
  key: string;
  file: string;
  width: number;
  height: number;
}

export interface AnimDef {
  key: string;
  sheet: string;
  frames: number[];
  frameRate: number;
  repeat: number; // -1 = loop
}

const sheet = (key: string, frameWidth: number, frameHeight: number, cols: number, rows: number): SheetDef => ({
  key,
  file: `sprites/${key}.png`,
  frameWidth,
  frameHeight,
  cols,
  rows,
});

const image = (key: string, width: number, height: number): ImageDef => ({ key, file: `backgrounds/${key}.png`, width, height });

export const SHEETS: SheetDef[] = [
  // Jogadores (um arquivo por jogador: p1.png, p2.png...) — 4 colunas x 2 linhas
  // linha 0: andar (4) | linha 1: parado (2) + dano (2)
  ...PLAYERS.map((p) => sheet(p.id, 16, 24, 4, 2)),

  // Itens
  sheet('star', 16, 16, 4, 1), // estrela girando (exemplo de coletável)

  // Efeitos
  sheet('poof', 32, 32, 6, 1), // fumacinha (pegou / sumiu)
];

export const IMAGES: ImageDef[] = [
  // Cenário (parallax): céu fixo + camadas que repetem na horizontal (480 de largura)
  image('bg_sky', 480, 270),
  image('bg_hills', 480, 270),
];

export const ANIMS: AnimDef[] = [
  ...PLAYERS.flatMap((p) => [
    { key: `${p.id}_walk`, sheet: p.id, frames: [0, 1, 2, 3], frameRate: 8, repeat: -1 },
    { key: `${p.id}_idle`, sheet: p.id, frames: [4, 5], frameRate: 2, repeat: -1 },
    { key: `${p.id}_hurt`, sheet: p.id, frames: [6, 7], frameRate: 10, repeat: 3 },
  ]),
  { key: 'star_spin', sheet: 'star', frames: [0, 1, 2, 3], frameRate: 8, repeat: -1 },
  { key: 'poof', sheet: 'poof', frames: [0, 1, 2, 3, 4, 5], frameRate: 18, repeat: 0 },
];
