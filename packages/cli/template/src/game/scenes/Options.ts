import Phaser from 'phaser';
import { COLORS, GAME_W } from '../constants';
import { allControls, readAll, type Controls } from '../input/Controls';
import { getVolume, setVolume, type VolumeKind } from '../audio/Music';
import { pauseMenuMusic, resumeMenuMusic, updateMenuMusic } from '../audio/menuMusic';
import { sfx } from '../audio/sfx';
import { resetProgress } from '../progress';
import { resetAchievements } from '../achievements';
import { MenuList, pixelText, sceneReady } from './ui';

/** Quanto tempo o APAGAR PROGRESSO fica "armado" esperando a confirmação (ms). */
const RESET_ARM_MS = 2500;

/**
 * OPÇÕES: volume da música, volume dos efeitos e apagar o progresso (confirmar duas vezes).
 * Cima/baixo escolhe · esquerda/direita muda · confirmar executa · voltar (Esc/B) sai.
 */
export class Options extends Phaser.Scene {
  private controls: Controls[] = [];
  private menu!: MenuList;
  private resetArmedAt = -1e9;
  private leaving = false;

  constructor() {
    super('Options');
  }

  create() {
    this.leaving = false;
    this.resetArmedAt = -1e9;
    this.controls = allControls(this);
    this.cameras.main.fadeIn(250, 18, 12, 36);

    this.add.image(0, 0, 'bg_sky').setOrigin(0).setDepth(-10).setAlpha(0.5);
    this.add.rectangle(GAME_W / 2, 135, 400, 200, COLORS.panel, 0.92).setStrokeStyle(2, COLORS.gold);
    pixelText(this, GAME_W / 2, 56, 'OPÇÕES', 16, COLORS.gold);

    const volume = (kind: VolumeKind) => ({
      value: () => `${'#'.repeat(Math.round(getVolume(kind) * 10)).padEnd(10, '-')} ${Math.round(getVolume(kind) * 100)}%`,
      onChange: (d: -1 | 1) => {
        setVolume(this, kind, getVolume(kind) + d * 0.1);
        if (kind === 'sfx') sfx(this, 'beep');
      },
    });
    const armed = () => this.time.now - this.resetArmedAt < RESET_ARM_MS;
    this.menu = new MenuList(
      this,
      [
        { label: 'MÚSICA', detail: 'Esquerda/direita mudam o volume', ...volume('music') },
        { label: 'EFEITOS SONOROS', detail: 'Esquerda/direita mudam o volume', ...volume('sfx') },
        {
          label: 'APAGAR PROGRESSO',
          detail: () => (armed() ? 'Confirme de novo para apagar TUDO' : 'Recorde e conquistas voltam do zero'),
          onConfirm: () => {
            if (!armed()) {
              this.resetArmedAt = this.time.now;
              this.time.delayedCall(RESET_ARM_MS, () => this.menu.refresh());
            } else {
              resetProgress();
              resetAchievements();
              this.resetArmedAt = -1e9;
              sfx(this, 'gameover');
            }
            this.menu.refresh();
          },
        },
        { label: 'VOLTAR', onConfirm: () => this.back() },
      ],
      { x: 110, y: 96, gap: 24, valueX: 250, detailY: 210 },
    );
    pixelText(this, GAME_W / 2, 252, 'CIMA/BAIXO escolhe · LADOS mudam · ESC/B volta', 8, COLORS.dim);

    sceneReady(this, { onPause: pauseMenuMusic, onResume: resumeMenuMusic });
  }

  update(_time: number, delta: number) {
    updateMenuMusic(this, delta / 1000);
    if (this.leaving) return;
    const input = readAll(this.controls);
    if (input.cancelPressed) return this.back();
    this.menu.update(input);
  }

  private back() {
    if (this.leaving) return;
    this.leaving = true;
    sfx(this, 'menu_back');
    this.scene.start('Opening');
  }
}
