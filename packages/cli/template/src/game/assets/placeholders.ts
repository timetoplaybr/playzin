/**
 * ARTE PROVISÓRIA gerada por código (canvas), no tamanho exato do manifest.ts.
 *
 * Só é usada quando o PNG correspondente não existe em src/game/assets/art/. Assim o jogo roda desde já e cada
 * arte real substitui o placeholder automaticamente. Capriche o suficiente para dar para jogar e entender a
 * cena (silhueta, cor, animação legível): o placeholder também é o "molde" para quem desenhar a arte final.
 *
 * Para uma arte nova: acrescente no manifest.ts e um pintor aqui em PAINTERS (sheets) ou BG (imagens).
 * Sem pintor, aparece um quadro magenta com o número do quadro (fácil de notar).
 */
import Phaser from 'phaser';
import { PLAYERS, css } from '../constants';
import type { ImageDef, SheetDef } from './manifest';

type Ctx = CanvasRenderingContext2D;
/** Pinta um quadro: (0,0) é o canto do quadro; `frame` é o índice na folha. */
type Painter = (ctx: Ctx, frame: number, col: number, row: number, fw: number, fh: number) => void;

/** Retângulo cheio (o "pixel" de tudo aqui). */
const r = (ctx: Ctx, x: number, y: number, w: number, h: number, color: string) => {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
};

/** Escurece uma cor #rrggbb (k = 0.65 → 35% mais escura). */
const darken = (hex: string, k = 0.65) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(v * k).toString(16).padStart(2, '0');
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
};

const OUTLINE = '#120c24';
const SKIN = '#f2c29a';

// ---------------------------------------------------------------- pintores

/** Bonequinho 16x24 na cor do jogador. Linha 0: andar · linha 1: parado (0-1) e dano (2-3). */
const hero =
  (color: string): Painter =>
  (ctx, _frame, col, row) => {
    const hurt = row === 1 && col >= 2;
    const bob = row === 1 && col === 1 ? 1 : 0; // respirando
    const step = row === 0 ? [0, 1, 0, -1][col] : 0;
    const main = hurt ? '#ffffff' : color;
    // pernas
    r(ctx, 5 + step, 18, 3, 6, OUTLINE);
    r(ctx, 8 - step, 18, 3, 6, OUTLINE);
    r(ctx, 6 + step, 18, 1, 5, darken(main));
    r(ctx, 9 - step, 18, 1, 5, darken(main));
    // corpo
    r(ctx, 3, 10 + bob, 10, 9, OUTLINE);
    r(ctx, 4, 11 + bob, 8, 7, main);
    r(ctx, 4, 16 + bob, 8, 2, darken(main));
    // cabeça
    r(ctx, 4, 2 + bob, 8, 9, OUTLINE);
    r(ctx, 5, 3 + bob, 6, 7, SKIN);
    r(ctx, 5, 3 + bob, 6, 2, darken(main, 0.5)); // cabelo
    // olhos (olhando para a direita); no dano, fechados
    if (hurt) r(ctx, 8, 6 + bob, 3, 1, OUTLINE);
    else {
      r(ctx, 8, 6 + bob, 1, 2, OUTLINE);
      r(ctx, 10, 6 + bob, 1, 2, OUTLINE);
    }
  };

const star: Painter = (ctx, frame, _c, _r, fw, fh) => {
  // gira "achatando" na horizontal
  const w = [10, 6, 2, 6][frame];
  const cx = fw / 2;
  const cy = fh / 2;
  r(ctx, cx - w / 2 - 1, cy - 6, w + 2, 12, OUTLINE);
  r(ctx, cx - w / 2, cy - 5, w, 10, '#f2c14e');
  r(ctx, cx - w / 2, cy - 5, Math.max(1, w / 3), 4, '#fff1a0');
};

const poof: Painter = (ctx, frame, _c, _r, fw, fh) => {
  const k = frame / 5;
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const d = 4 + k * 10;
    const s = Math.max(1, 6 * (1 - k));
    r(ctx, fw / 2 + Math.cos(a) * d - s / 2, fh / 2 + Math.sin(a) * d - s / 2, s, s, frame < 3 ? '#ffffff' : '#c8b8ff');
  }
};

const PAINTERS: Record<string, Painter> = {
  ...Object.fromEntries(PLAYERS.map((p) => [p.id, hero(css(p.color))])),
  star,
  poof,
};

const BG: Record<string, (ctx: Ctx, w: number, h: number) => void> = {
  bg_sky: (ctx, w, h) => {
    // céu da noite em faixas
    const bands = ['#120c24', '#181033', '#1e1540', '#261a4c', '#2e2058', '#3a2862', '#4a3070', '#5c3a78'];
    const bh = Math.ceil(h / bands.length);
    bands.forEach((c, i) => r(ctx, 0, i * bh, w, bh, c));
  },
  bg_hills: (ctx, w, h) => {
    // morros (repetem na horizontal: o começo e o fim se encaixam)
    for (let x = 0; x < w; x++) {
      const y = h - 70 + Math.round(Math.sin((x / w) * Math.PI * 4) * 14 + Math.sin((x / w) * Math.PI * 10) * 5);
      r(ctx, x, y, 1, h - y, '#241848');
      r(ctx, x, y, 1, 2, '#33205a');
    }
  },
};

// ---------------------------------------------------------------- geração

export function makePlaceholderSheet(scene: Phaser.Scene, def: SheetDef) {
  const w = def.frameWidth * def.cols;
  const h = def.frameHeight * def.rows;
  if (scene.textures.exists(def.key)) scene.textures.remove(def.key);
  const tex = scene.textures.createCanvas(def.key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = false;
  const paint = PAINTERS[def.key];
  for (let row = 0; row < def.rows; row++) {
    for (let col = 0; col < def.cols; col++) {
      const i = row * def.cols + col;
      const x = col * def.frameWidth;
      const y = row * def.frameHeight;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, def.frameWidth, def.frameHeight);
      ctx.clip();
      ctx.translate(x, y);
      if (paint) paint(ctx, i, col, row, def.frameWidth, def.frameHeight);
      else missing(ctx, i, def.frameWidth, def.frameHeight);
      ctx.restore();
      tex.add(i, 0, x, y, def.frameWidth, def.frameHeight);
    }
  }
  tex.refresh();
}

export function makePlaceholderImage(scene: Phaser.Scene, def: ImageDef) {
  if (scene.textures.exists(def.key)) scene.textures.remove(def.key);
  const tex = scene.textures.createCanvas(def.key, def.width, def.height);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = false;
  const paint = BG[def.key];
  if (paint) paint(ctx, def.width, def.height);
  else missing(ctx, 0, def.width, def.height);
  tex.refresh();
}

/** Sem pintor: quadro magenta com o número (para notar e criar o pintor). */
function missing(ctx: Ctx, frame: number, w: number, h: number) {
  r(ctx, 0, 0, w, h, '#ff00ff');
  r(ctx, 1, 1, w - 2, h - 2, '#a000a0');
  ctx.fillStyle = '#ffffff';
  ctx.font = '8px monospace';
  ctx.fillText(String(frame), 2, Math.min(h - 2, 9));
}
