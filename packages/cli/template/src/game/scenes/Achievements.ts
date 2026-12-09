import Phaser from 'phaser';
import { COLORS, GAME_W } from '../constants';
import { ACHIEVEMENTS, countOf, isUnlocked, trophy, unlockedCount } from '../achievements';
import { allControls, readAll, type Controls } from '../input/Controls';
import { pauseMenuMusic, resumeMenuMusic, updateMenuMusic } from '../audio/menuMusic';
import { sfx } from '../audio/sfx';
import { pixelText, sceneReady } from './ui';

/** Quantas conquistas cabem na tela de uma vez (o resto rola com cima/baixo). */
const PER_PAGE = 5;
const ROW_H = 34;

/**
 * CONQUISTAS: a lista, com troféu aceso nas liberadas, contagem nas de "N vezes" e "???" nas secretas.
 * Cima/baixo rola · Esc/B volta.
 */
export class Achievements extends Phaser.Scene {
  private controls: Controls[] = [];
  private top = 0;
  private list!: Phaser.GameObjects.Container;
  private leaving = false;

  constructor() {
    super('Achievements');
  }

  create() {
    this.top = 0;
    this.leaving = false;
    this.controls = allControls(this);
    this.cameras.main.fadeIn(250, 18, 12, 36);
    this.add.image(0, 0, 'bg_sky').setOrigin(0).setDepth(-10).setAlpha(0.5);
    pixelText(this, GAME_W / 2, 20, 'CONQUISTAS', 16, COLORS.gold);
    pixelText(this, GAME_W / 2, 40, `${unlockedCount()} de ${ACHIEVEMENTS.length}`, 8, COLORS.soft);
    pixelText(this, GAME_W / 2, 256, 'CIMA/BAIXO rola · ESC/B volta', 8, COLORS.dim);
    this.list = this.add.container(0, 0);
    this.draw();
    sceneReady(this, { onPause: pauseMenuMusic, onResume: resumeMenuMusic });
  }

  private draw() {
    this.list.removeAll(true);
    ACHIEVEMENTS.slice(this.top, this.top + PER_PAGE).forEach((a, i) => {
      const y = 70 + i * ROW_H;
      const on = isUnlocked(a.id);
      const secret = a.hidden && !on;
      this.list.add(this.add.rectangle(GAME_W / 2, y + 6, 420, ROW_H - 4, COLORS.panel, on ? 0.95 : 0.7).setStrokeStyle(1, on ? COLORS.gold : COLORS.dim));
      this.list.add(trophy(this, 46, y + 6, on));
      this.list.add(pixelText(this, 66, y, secret ? '???' : a.name, 8, on ? COLORS.gold : 0xfff4dc, 0));
      const desc = secret ? 'Uma conquista secreta.' : a.goal && !on ? `${a.desc} (${countOf(a.id)}/${a.goal})` : a.desc;
      this.list.add(pixelText(this, 66, y + 13, desc, 8, COLORS.soft, 0));
    });
    if (this.top > 0) this.list.add(pixelText(this, GAME_W / 2, 56, '^', 8, COLORS.soft));
    if (this.top + PER_PAGE < ACHIEVEMENTS.length) this.list.add(pixelText(this, GAME_W / 2, 70 + PER_PAGE * ROW_H - 6, 'v', 8, COLORS.soft));
  }

  update(_time: number, delta: number) {
    updateMenuMusic(this, delta / 1000);
    if (this.leaving) return;
    const input = readAll(this.controls);
    if (input.cancelPressed || input.confirmPressed) {
      this.leaving = true;
      sfx(this, 'menu_back');
      this.scene.start('Opening');
      return;
    }
    const max = Math.max(0, ACHIEVEMENTS.length - PER_PAGE);
    const top = Phaser.Math.Clamp(this.top + input.stepY, 0, max);
    if (top !== this.top) {
      this.top = top;
      sfx(this, 'menu_move');
      this.draw();
    }
  }
}
