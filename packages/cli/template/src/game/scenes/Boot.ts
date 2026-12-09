import Phaser from 'phaser';
import { ready as playzinReady } from 'playzin/sdk';
import { ANIMS, IMAGES, SHEETS } from '../assets/manifest';
import { makePlaceholderImage, makePlaceholderSheet } from '../assets/placeholders';
import { COLORS, GAME_H, GAME_W } from '../constants';
import { syncToPlayzin } from '../achievements';
import { DEV_MODE, params } from '../dev';

// Descobre em tempo de build quais PNGs existem na pasta de artes.
const ART = import.meta.glob('../assets/art/**/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const artUrl = (file: string) => ART[`../assets/art/${file}`];

/**
 * Carrega as artes reais (as que existirem), gera placeholders para o que faltar, cria as animações,
 * espera a fonte pixelada e avisa o console Playzin que o jogo está pronto.
 */
export class Boot extends Phaser.Scene {
  private failed = new Set<string>();

  constructor() {
    super('Boot');
  }

  init() {
    this.failed = new Set();
  }

  preload() {
    const bar = this.add.rectangle(GAME_W / 2 - 100, GAME_H / 2, 0, 6, COLORS.gold).setOrigin(0, 0.5);
    this.add.rectangle(GAME_W / 2, GAME_H / 2, 204, 10).setStrokeStyle(1, COLORS.ink);
    this.load.on(Phaser.Loader.Events.PROGRESS, (v: number) => (bar.width = 200 * v));
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => this.failed.add(file.key));

    for (const s of SHEETS) {
      const url = artUrl(s.file);
      if (url) this.load.spritesheet(s.key, url, { frameWidth: s.frameWidth, frameHeight: s.frameHeight });
      else this.failed.add(s.key);
    }
    for (const i of IMAGES) {
      const url = artUrl(i.file);
      if (url) this.load.image(i.key, url);
      else this.failed.add(i.key);
    }
  }

  create() {
    const placeholders: string[] = [];
    for (const s of SHEETS) {
      const ok = !this.failed.has(s.key) && this.textures.exists(s.key) && this.textures.get(s.key).key !== '__MISSING';
      if (!ok) {
        makePlaceholderSheet(this, s);
        placeholders.push(s.key);
        continue;
      }
      const src = this.textures.get(s.key).getSourceImage() as HTMLImageElement;
      const w = s.frameWidth * s.cols;
      const h = s.frameHeight * s.rows;
      if (src.width !== w || src.height !== h) {
        console.warn(`[arte] ${s.file} tem ${src.width}x${src.height}px, esperado ${w}x${h}px (${s.cols}x${s.rows} quadros de ${s.frameWidth}x${s.frameHeight}).`);
      }
    }
    for (const i of IMAGES) {
      const ok = !this.failed.has(i.key) && this.textures.exists(i.key);
      if (!ok) {
        makePlaceholderImage(this, i);
        placeholders.push(i.key);
        continue;
      }
      const src = this.textures.get(i.key).getSourceImage() as HTMLImageElement;
      if (src.width !== i.width || src.height !== i.height) {
        console.warn(`[arte] ${i.file} tem ${src.width}x${src.height}px, esperado ${i.width}x${i.height}px.`);
      }
    }
    if (placeholders.length) console.info(`[arte] usando placeholders para: ${placeholders.join(', ')}`);

    for (const a of ANIMS) {
      if (this.anims.exists(a.key)) this.anims.remove(a.key);
      this.anims.create({
        key: a.key,
        frames: this.anims.generateFrameNumbers(a.sheet, { frames: a.frames }),
        frameRate: a.frameRate,
        repeat: a.repeat,
      });
    }

    const go = () => {
      // o React (StrictMode) pode destruir o jogo antes da fonte terminar de carregar
      if (!this.sys.game || !this.scene.manager) return;
      playzinReady(); // no console Playzin: tira a tela de "Carregando…"
      syncToPlayzin(); // conquistas que o save já tinha vão para o perfil do console (sem aviso)
      // modo dev: ?dev&cena=Play abre direto numa cena (para testar sem passar pelos menus)
      const jump = DEV_MODE ? params.get('cena') : null;
      this.scene.start(jump && this.scene.get(jump) ? jump : 'Opening');
    };
    // garante a fonte pixelada antes de desenhar textos
    if (document.fonts?.load) {
      Promise.race([document.fonts.load('8px "Press Start 2P"'), new Promise((r) => setTimeout(r, 1500))]).then(go, go);
    } else go();
  }
}
