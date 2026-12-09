import Phaser from 'phaser';
import { onLauncherMessage } from 'playzin/sdk';
import { COLORS, FONT, css } from '../constants';
import { EventBus } from '../EventBus';
import { showPendingToasts } from '../achievements';
import { sfx } from '../audio/sfx';
import type { InputState } from '../input/Controls';

// ------------------------------------------------------------------ textos

/**
 * A fonte pixelada não tem bons glifos para vogais MAIÚSCULAS acentuadas (Ó vira "ó", Ô vira "8"),
 * então elas viram a vogal simples. Minúsculas acentuadas e Ç funcionam normalmente.
 */
export const fixAccents = (text: string) => text.replace(/[ÀÁÂÃÄÈÉÊËÌÍÎÏÒÓÔÕÖÙÚÛÜ]/g, (c) => c.normalize('NFD')[0]);

/** Texto na fonte pixelada, com contorno. Tamanhos múltiplos de 8 (8, 16, 24) ficam nítidos. */
export function pixelText(scene: Phaser.Scene, x: number, y: number, text: string, size = 8, color: number = COLORS.ink, origin = 0.5) {
  return scene.add
    .text(x, y, fixAccents(text), {
      fontFamily: FONT,
      fontSize: `${size}px`,
      color: css(color),
      align: 'center',
      stroke: css(COLORS.night),
      strokeThickness: Math.max(2, size / 4),
      resolution: 2,
    })
    .setOrigin(origin, 0.5)
    .setScrollFactor(0); // textos de interface ficam presos à tela, mesmo quando a câmera anda
}

// ------------------------------------------------------------------ cenário

/** Céu fixo + camadas que repetem na horizontal, cada uma andando numa velocidade (`factor`). */
export class Parallax {
  private layers: { sprite: Phaser.GameObjects.TileSprite; factor: number }[] = [];

  constructor(scene: Phaser.Scene, w: number, h: number, sky: string, layers: { key: string; factor: number }[]) {
    scene.add.image(0, 0, sky).setOrigin(0).setDepth(-10).setScrollFactor(0);
    layers.forEach((l, i) =>
      this.layers.push({
        sprite: scene.add.tileSprite(0, 0, w, h, l.key).setOrigin(0).setDepth(-9 + i).setScrollFactor(0),
        factor: l.factor,
      }),
    );
  }

  /** Rolagem automática (cenas que "andam sozinhas"). */
  scroll(px: number) {
    for (const l of this.layers) l.sprite.tilePositionX += px * l.factor;
  }

  /** Rolagem presa à câmera (fases com câmera). */
  setX(cameraX: number) {
    for (const l of this.layers) l.sprite.tilePositionX = cameraX * l.factor;
  }
}

// ------------------------------------------------------------------ toda cena

/**
 * Chame no fim do `create()` de TODA cena:
 *  - avisa o React qual é a cena (a janela de controles mostra a página dela, help.ts);
 *  - mostra os avisos de conquista que ficaram para trás;
 *  - liga o menu rápido do console Playzin (pausa/retoma) aos `onPause`/`onResume` da cena, se houver.
 */
export function sceneReady(scene: Phaser.Scene, launcher?: { onPause: () => void; onResume: () => void }) {
  showPendingToasts(scene);
  if (launcher) {
    const off = onLauncherMessage((type) => (type === 'pause' ? launcher.onPause() : launcher.onResume()));
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
  }
  EventBus.emit('current-scene-ready', scene);
}

// ------------------------------------------------------------------ menu em lista

export interface MenuItem {
  label: string;
  /** linha de ajuda embaixo do menu quando o item está escolhido */
  detail?: string | (() => string);
  /** valor mostrado à direita (ex.: "60%", "LIGADO"); recalculado em `refresh()` */
  value?: () => string;
  /** esquerda/direita no item (volume, liga/desliga) */
  onChange?: (dir: -1 | 1) => void;
  /** confirmar no item */
  onConfirm?: () => void;
}

export interface MenuOptions {
  x: number;
  y: number;
  /** distância entre as linhas */
  gap?: number;
  /** onde começa o valor (x, alinhado à esquerda), para itens com `value` */
  valueX?: number;
  /** y da linha de ajuda (detail); sem isto, não mostra */
  detailY?: number;
  size?: number;
  /** profundidade (menus por cima do jogo, ex.: a pausa) */
  depth?: number;
}

/**
 * Menu vertical padrão: cima/baixo escolhe, esquerda/direita muda o valor, confirmar (Espaço/Enter/A) executa.
 * Também dá para clicar. A cena chama `menu.update(readAll(controles))` todo quadro.
 */
export class MenuList {
  sel = 0;
  private labels: Phaser.GameObjects.Text[] = [];
  private values: (Phaser.GameObjects.Text | undefined)[] = [];
  private cursor: Phaser.GameObjects.Text;
  private detail?: Phaser.GameObjects.Text;
  private gap: number;
  /** false = ignora a entrada (ex.: enquanto troca de cena) */
  enabled = true;

  constructor(
    private scene: Phaser.Scene,
    readonly items: MenuItem[],
    private opts: MenuOptions,
  ) {
    this.gap = opts.gap ?? 20;
    const size = opts.size ?? 8;
    items.forEach((item, i) => {
      const y = opts.y + i * this.gap;
      const t = pixelText(scene, opts.x, y, item.label, size, 0xfff4dc, 0).setInteractive({ useHandCursor: true });
      t.on('pointerdown', () => {
        if (!this.enabled) return;
        if (this.sel === i) this.confirm();
        else this.select(i);
      });
      this.labels.push(t);
      this.values.push(item.value ? pixelText(scene, opts.valueX ?? opts.x + 180, y, '', size, COLORS.soft, 0) : undefined);
    });
    this.cursor = pixelText(scene, opts.x - 12, opts.y, '>', size, COLORS.gold);
    scene.tweens.add({ targets: this.cursor, x: opts.x - 9, duration: 300, yoyo: true, repeat: -1 });
    if (opts.detailY !== undefined) this.detail = pixelText(scene, scene.scale.width / 2, opts.detailY, '', 8, COLORS.soft);
    if (opts.depth !== undefined) for (const o of this.objects) o.setDepth(opts.depth);
    this.refresh();
  }

  private get objects() {
    return [...this.labels, ...this.values.filter((v) => !!v), this.cursor, ...(this.detail ? [this.detail] : [])];
  }

  /** Mostra/esconde o menu (escondido, também não aceita entrada). */
  setVisible(visible: boolean) {
    for (const o of this.objects) o.setVisible(visible);
    this.enabled = visible;
  }

  select(i: number, sound = true) {
    this.sel = (i + this.items.length) % this.items.length;
    if (sound) sfx(this.scene, 'menu_move');
    this.refresh();
  }

  confirm() {
    const item = this.items[this.sel];
    if (!item.onConfirm) return;
    sfx(this.scene, 'menu_ok');
    item.onConfirm();
  }

  update(input: InputState) {
    if (!this.enabled) return;
    if (input.stepY) this.select(this.sel + input.stepY);
    else if (input.stepX && this.items[this.sel].onChange) {
      this.items[this.sel].onChange!(input.stepX as -1 | 1);
      sfx(this.scene, 'menu_move');
      this.refresh();
    } else if (input.confirmPressed) this.confirm();
  }

  /** Redesenha valores, cor do escolhido e a ajuda. */
  refresh() {
    this.items.forEach((item, i) => {
      this.labels[i].setColor(css(i === this.sel ? COLORS.gold : 0xfff4dc));
      const v = this.values[i];
      if (v && item.value) v.setText(fixAccents(item.value()));
    });
    this.cursor.y = this.opts.y + this.sel * this.gap;
    const d = this.items[this.sel].detail;
    this.detail?.setText(fixAccents(typeof d === 'function' ? d() : (d ?? '')));
  }
}
