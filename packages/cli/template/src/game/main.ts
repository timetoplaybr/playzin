import Phaser from 'phaser';
import { COLORS, GAME_H, GAME_W, css } from './constants';
import { Boot } from './scenes/Boot';
import { Opening } from './scenes/Opening';
import { Options } from './scenes/Options';
import { Achievements } from './scenes/Achievements';
import { Play } from './scenes/Play';

/** Cena nova? Importe aqui e coloque na lista `scene` (a primeira da lista é a que abre: o Boot). */
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: GAME_W,
  height: GAME_H,
  parent: 'game-container',
  backgroundColor: css(COLORS.night),
  pixelArt: true,
  roundPixels: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  input: { gamepad: true },
  physics: {
    default: 'arcade',
    arcade: { gravity: { x: 0, y: 0 }, debug: false },
  },
  scene: [Boot, Opening, Options, Achievements, Play],
};

const StartGame = (parent: string) => {
  const game = new Phaser.Game({ ...config, parent });
  // no npm run dev, o jogo fica em window.__game (para inspecionar pelo console do navegador)
  if (import.meta.env.DEV) (window as unknown as { __game: Phaser.Game }).__game = game;
  return game;
};

export default StartGame;
