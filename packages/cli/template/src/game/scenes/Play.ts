import Phaser from 'phaser';
import { COLORS, GAME_H, GAME_W, PLAYER, PLAYERS, ROUND, type PlayerDef } from '../constants';
import { DEV_MODE } from '../dev';
import { EventBus } from '../EventBus';
import { addProgress, unlock } from '../achievements';
import { bestScore, finishRound } from '../progress';
import { Controls, mergeStates } from '../input/Controls';
import { Music, parseSong } from '../audio/Music';
import { PLAY_THEME } from '../audio/songs/playTheme';
import { sfx } from '../audio/sfx';
import { MenuList, Parallax, pixelText, sceneReady } from './ui';

/** Onde a área de jogo começa (abaixo do HUD). */
const PLAY_TOP = 24;

type PauseReason = 'menu' | 'help' | 'launcher';

interface Player {
  def: PlayerDef;
  ctl: Controls;
  sprite: Phaser.Physics.Arcade.Sprite;
  joined: boolean;
}

/**
 * PARTIDA DE EXEMPLO — peguem o máximo de estrelas antes do tempo acabar. Mostra o esqueleto de uma cena de jogo:
 *  - jogadores entram a qualquer momento apertando AÇÃO (o P1 já começa dentro);
 *  - movimento com inércia (PLAYER.accel), HUD fixo, música da fase;
 *  - PAUSA com três origens: o menu (START/P/Esc), a janela de controles (H/LB, no React) e o menu rápido do
 *    console Playzin. Pausado, nada anda: física, relógio, tweens, animações e música;
 *  - conquistas, recorde salvo e atalhos do modo dev (K, J).
 * Troque pela primeira fase do seu jogo (e apague o que não usar).
 */
export class Play extends Phaser.Scene {
  private players: Player[] = [];
  private stars!: Phaser.Physics.Arcade.Group;
  private bg!: Parallax;
  private music?: Music;
  private score = 0;
  private timeLeft = 0;
  private over = false;
  private overAt = 0;
  private pauses = new Set<PauseReason>();
  private pauseBox!: Phaser.GameObjects.Container;
  private pauseMenu!: MenuList;
  private hudScore!: Phaser.GameObjects.Text;
  private hudTime!: Phaser.GameObjects.Text;
  private joinHint?: Phaser.GameObjects.Text;

  constructor() {
    super('Play');
  }

  create() {
    this.score = 0;
    this.timeLeft = ROUND.seconds;
    this.over = false;
    this.pauses = new Set();
    this.cameras.main.fadeIn(300, 18, 12, 36);

    this.bg = new Parallax(this, GAME_W, GAME_H, 'bg_sky', [{ key: 'bg_hills', factor: 1 }]);
    this.physics.world.setBounds(0, PLAY_TOP, GAME_W, GAME_H - PLAY_TOP);
    this.stars = this.physics.add.group();

    this.players = PLAYERS.map((def, i) => {
      const x = GAME_W / 2 + (i - (PLAYERS.length - 1) / 2) * 40;
      const sprite = this.physics.add.sprite(x, GAME_H / 2 + 30, def.id).setCollideWorldBounds(true).setDepth(10);
      sprite.play(`${def.id}_idle`);
      const p: Player = { def, ctl: new Controls(this, def.id), sprite, joined: i === 0 };
      sprite.setVisible(p.joined);
      this.physics.add.overlap(sprite, this.stars, (_a, star) => this.collect(p, star as Phaser.Physics.Arcade.Sprite));
      return p;
    });

    // HUD (preso à tela)
    this.add.rectangle(GAME_W / 2, PLAY_TOP / 2, GAME_W, PLAY_TOP, COLORS.night, 0.7).setScrollFactor(0).setDepth(90);
    this.hudScore = pixelText(this, 8, 12, '', 8, COLORS.gold, 0).setDepth(91);
    this.hudTime = pixelText(this, GAME_W / 2, 12, '', 8, COLORS.ink).setDepth(91);
    pixelText(this, GAME_W - 8, 12, `RECORDE ${bestScore()}`, 8, COLORS.soft, 1).setDepth(91);
    if (PLAYERS.length > 1) {
      this.joinHint = pixelText(this, GAME_W / 2, GAME_H - 10, 'Mais gente? Aperte AÇÃO no seu controle para entrar', 8, COLORS.soft).setDepth(91);
    }
    this.refreshHud();

    this.time.addEvent({ delay: ROUND.spawnMs, loop: true, callback: () => this.spawnStar() });
    this.spawnStar();

    this.music = new Music(this, parseSong(PLAY_THEME));
    this.music.start(0.3);

    this.buildPauseMenu();

    // a janela de controles (React) pausa a partida enquanto está aberta
    const onHelp = (open: boolean) => this.setPaused('help', open);
    EventBus.on('help', onHelp);

    if (DEV_MODE) {
      const kb = this.input.keyboard!;
      kb.on('keydown-K', () => !this.over && this.finish());
      kb.on('keydown-J', () => !this.over && ((this.score += 10), this.refreshHud()));
    }

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      EventBus.off('help', onHelp);
      this.music?.stop(0.05);
      this.anims.resumeAll(); // (as animações são do jogo todo, não só da cena)
    });

    // o menu rápido do console Playzin pausa e retoma a partida
    sceneReady(this, { onPause: () => this.setPaused('launcher', true), onResume: () => this.setPaused('launcher', false) });
  }

  update(_time: number, delta: number) {
    const dt = delta / 1000;
    this.music?.update(dt);
    const states = this.players.map((p) => p.ctl.read());
    const all = mergeStates(states);

    // pausado pela ajuda ou pelo console: quem cuida da entrada é o React / o console
    if (this.pauses.has('help') || this.pauses.has('launcher')) return;

    if (this.over) {
      if (this.time.now - this.overAt > 800 && (all.confirmPressed || all.cancelPressed || all.startPressed)) this.leave();
      return;
    }

    if (all.startPressed) return this.setPaused('menu', !this.pauses.has('menu'));
    if (this.pauses.has('menu')) {
      if (all.cancelPressed) return this.setPaused('menu', false);
      this.pauseMenu.update(all);
      return;
    }

    this.bg.scroll(delta * 0.01);
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.refreshHud();
    if (this.timeLeft <= 0) return this.finish();

    this.players.forEach((p, i) => {
      const s = states[i];
      if (!p.joined) {
        if (s.firePressed) this.join(p);
        return;
      }
      // movimento com inércia: a velocidade corre atrás do alvo
      const k = Math.min(1, PLAYER.accel * dt);
      const body = p.sprite.body as Phaser.Physics.Arcade.Body;
      body.velocity.x += (s.x * PLAYER.speed - body.velocity.x) * k;
      body.velocity.y += (s.y * PLAYER.speed - body.velocity.y) * k;
      const moving = Math.abs(s.x) + Math.abs(s.y) > 0.1;
      p.sprite.play(`${p.def.id}_${moving ? 'walk' : 'idle'}`, true);
      if (s.x !== 0) p.sprite.setFlipX(s.x < 0);
    });
  }

  // ------------------------------------------------------------------ jogo

  private join(p: Player) {
    p.joined = true;
    p.sprite.setVisible(true).setAlpha(0);
    this.tweens.add({ targets: p.sprite, alpha: 1, duration: 300 });
    sfx(this, 'ready');
    p.ctl.rumble(120, 0.4);
    if (this.players.every((q) => q.joined)) this.joinHint?.destroy();
  }

  private spawnStar() {
    if (this.over) return;
    const star = this.stars.create(Phaser.Math.Between(20, GAME_W - 20), Phaser.Math.Between(PLAY_TOP + 16, GAME_H - 24), 'star') as Phaser.Physics.Arcade.Sprite;
    star.play('star_spin').setScale(0);
    this.tweens.add({ targets: star, scale: 1, duration: 200, ease: 'Back.Out' });
    // some sozinha depois de um tempo (o relógio da cena pausa junto com a partida)
    this.time.delayedCall(6000, () => star.active && this.vanish(star));
  }

  private collect(p: Player, star: Phaser.Physics.Arcade.Sprite) {
    if (!p.joined || !star.active || this.over) return;
    this.vanish(star);
    this.score++;
    this.refreshHud();
    sfx(this, 'gem');
    p.ctl.rumble(60, 0.25);
    unlock(this, 'first_star');
    addProgress(this, 'stars100');
    if (this.timeLeft < 1) unlock(this, 'last_second');
  }

  private vanish(star: Phaser.Physics.Arcade.Sprite) {
    const poof = this.add.sprite(star.x, star.y, 'poof').setDepth(20);
    poof.play('poof').once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => poof.destroy());
    star.destroy();
  }

  private finish() {
    this.over = true;
    this.overAt = this.time.now;
    this.physics.pause();
    this.music?.stop(0.6);
    const previous = bestScore();
    const record = finishRound(this.score);
    if (record && previous > 0) unlock(this, 'record');
    sfx(this, 'victory');

    this.add.rectangle(GAME_W / 2, GAME_H / 2, 260, 110, COLORS.panel, 0.95).setStrokeStyle(2, COLORS.gold).setDepth(100);
    pixelText(this, GAME_W / 2, GAME_H / 2 - 30, 'FIM!', 16, COLORS.gold).setDepth(101);
    pixelText(this, GAME_W / 2, GAME_H / 2, `${this.score} estrelas`, 8, COLORS.ink).setDepth(101);
    pixelText(this, GAME_W / 2, GAME_H / 2 + 14, record ? 'NOVO RECORDE!' : `Recorde: ${bestScore()}`, 8, record ? COLORS.gold : COLORS.soft).setDepth(101);
    pixelText(this, GAME_W / 2, GAME_H / 2 + 38, 'aperte AÇÃO para voltar', 8, COLORS.dim).setDepth(101);
  }

  private leave() {
    this.scene.start('Opening');
  }

  private refreshHud() {
    this.hudScore.setText(`ESTRELAS ${this.score}`);
    this.hudTime.setText(String(Math.ceil(this.timeLeft)));
    this.hudTime.setColor(this.timeLeft <= 10 ? '#ff5f5f' : '#f6e7c8');
  }

  // ------------------------------------------------------------------ pausa

  private buildPauseMenu() {
    this.pauseBox = this.add.container(0, 0, [
      this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W, GAME_H, COLORS.night, 0.6),
      this.add.rectangle(GAME_W / 2, GAME_H / 2, 220, 100, COLORS.panel, 0.95).setStrokeStyle(2, COLORS.gold),
      pixelText(this, GAME_W / 2, GAME_H / 2 - 28, 'PAUSA', 16, COLORS.gold),
    ]);
    this.pauseBox.setDepth(200).setVisible(false);
    this.pauseMenu = new MenuList(
      this,
      [
        { label: 'CONTINUAR', onConfirm: () => this.setPaused('menu', false) },
        { label: 'SAIR PARA O MENU', onConfirm: () => this.leave() },
      ],
      { x: GAME_W / 2 - 64, y: GAME_H / 2, gap: 16, depth: 201 },
    );
    this.pauseMenu.setVisible(false);
  }

  /** Liga/desliga uma origem de pausa. A partida fica parada enquanto houver qualquer uma. */
  private setPaused(reason: PauseReason, on: boolean) {
    const was = this.pauses.size > 0;
    if (on) this.pauses.add(reason);
    else this.pauses.delete(reason);
    const now = this.pauses.size > 0;
    if (was !== now && !this.over) {
      if (now) {
        this.physics.pause();
        this.time.paused = true;
        this.tweens.pauseAll();
        this.anims.pauseAll();
        this.music?.pause();
      } else {
        this.physics.resume();
        this.time.paused = false;
        this.tweens.resumeAll();
        this.anims.resumeAll();
        this.music?.resume();
      }
      if (reason === 'menu') sfx(this, 'pause');
    }
    const showMenu = this.pauses.has('menu') && !this.over;
    this.pauseBox.setVisible(showMenu);
    this.pauseMenu.setVisible(showMenu);
    if (showMenu) this.pauseMenu.select(0, false);
  }
}
