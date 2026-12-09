import Phaser from 'phaser';
import { exitToMenu as exitToPlayzin, isInsidePlayzin } from 'playzin/sdk';
import { COLORS, GAME_H, GAME_W, PLAYERS, TEXTS } from '../constants';
import { DEV_MODE } from '../dev';
import { ACHIEVEMENTS, unlockedCount } from '../achievements';
import { bestScore } from '../progress';
import { allControls, readAll, type Controls } from '../input/Controls';
import { swapPads } from '../input/pads';
import { pauseMenuMusic, resumeMenuMusic, stopMenuMusic, toggleMute, updateMenuMusic } from '../audio/menuMusic';
import { sfx } from '../audio/sfx';
import { MenuList, Parallax, pixelText, sceneReady, type MenuItem } from './ui';

/**
 * ABERTURA: título, menu principal e versão do jogo. Daqui saem todas as telas.
 * N liga/desliga o som · Y (controle) ou T troca os controles do P1 e do P2.
 * No console Playzin, o menu ganha VOLTAR AO CONSOLE.
 */
export class Opening extends Phaser.Scene {
  private controls: Controls[] = [];
  private menu!: MenuList;
  private bg!: Parallax;
  private leaving = false;

  constructor() {
    super('Opening');
  }

  create() {
    this.leaving = false;
    this.controls = allControls(this);
    this.cameras.main.fadeIn(300, 18, 12, 36);
    this.bg = new Parallax(this, GAME_W, GAME_H, 'bg_sky', [{ key: 'bg_hills', factor: 1 }]);
    this.stars();

    const title = pixelText(this, GAME_W / 2, 64, TEXTS.gameTitle, 24, COLORS.gold);
    this.tweens.add({ targets: title, y: 68, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    if (TEXTS.subtitle) pixelText(this, GAME_W / 2, 92, TEXTS.subtitle, 8, COLORS.soft);

    // os jogadores, de enfeite
    PLAYERS.forEach((p, i) => {
      const x = GAME_W / 2 + (i - (PLAYERS.length - 1) / 2) * 28;
      this.add.sprite(x, 124, p.id).setScale(2).play(`${p.id}_idle`);
    });

    const items: MenuItem[] = [
      { label: 'JOGAR', detail: () => (bestScore() ? `Recorde: ${bestScore()} estrelas` : 'Peguem todas as estrelas!'), onConfirm: () => this.go('Play') },
      { label: 'CONQUISTAS', detail: () => `${unlockedCount()} de ${ACHIEVEMENTS.length} conquistas`, onConfirm: () => this.go('Achievements') },
      { label: 'OPÇÕES', detail: 'Som e progresso', onConfirm: () => this.go('Options') },
    ];
    // no console Playzin, uma opção a mais para voltar à tela inicial dele
    if (isInsidePlayzin()) items.push({ label: 'VOLTAR AO CONSOLE', detail: 'Sair do jogo', onConfirm: () => exitToPlayzin() });
    this.menu = new MenuList(this, items, { x: GAME_W / 2 - 50, y: 168, gap: 16, detailY: 240 });

    // versão do jogo, discreta no canto de baixo
    pixelText(this, GAME_W - 4, GAME_H - 3, `v${__APP_VERSION__}`, 8, COLORS.soft).setOrigin(1, 1).setAlpha(0.35);
    if (DEV_MODE) pixelText(this, 4, 8, 'DEV', 8, 0xff5f5f, 0);

    const kb = this.input.keyboard!;
    kb.on('keydown-N', () => this.notice(toggleMute(this) ? 'SOM DESLIGADO' : 'SOM LIGADO'));

    sceneReady(this, { onPause: pauseMenuMusic, onResume: resumeMenuMusic });
  }

  update(_time: number, delta: number) {
    updateMenuMusic(this, delta / 1000);
    this.bg.scroll(delta * 0.01);
    const input = readAll(this.controls);
    if (this.leaving) return;
    if (input.swapPressed && PLAYERS.length > 1) {
      swapPads();
      sfx(this, 'menu_ok');
      this.notice('CONTROLES DO P1 E DO P2 TROCADOS');
    }
    this.menu.update(input);
  }

  private go(scene: string) {
    if (this.leaving) return;
    this.leaving = true;
    this.menu.enabled = false;
    if (scene === 'Play') stopMenuMusic();
    this.cameras.main.fadeOut(250, 18, 12, 36);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start(scene));
  }

  private notice(text: string) {
    const t = pixelText(this, GAME_W - 8, 10, text, 8, COLORS.soft, 1);
    this.tweens.add({ targets: t, alpha: 0, duration: 600, delay: 900, onComplete: () => t.destroy() });
  }

  /** Estrelinhas piscando por cima do céu. */
  private stars() {
    for (let i = 0; i < 40; i++) {
      const big = Math.random() < 0.2;
      const star = this.add.rectangle(Phaser.Math.Between(4, GAME_W - 4), Phaser.Math.Between(4, 150), big ? 2 : 1, big ? 2 : 1, 0xfff4d0).setDepth(-9.5); // entre o céu e os morros
      this.tweens.add({ targets: star, alpha: 0.15, duration: Phaser.Math.Between(700, 1800), yoyo: true, repeat: -1, delay: Phaser.Math.Between(0, 1500) });
    }
  }
}
