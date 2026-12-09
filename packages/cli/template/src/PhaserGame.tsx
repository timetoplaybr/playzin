import { forwardRef, useEffect, useLayoutEffect, useRef } from 'react';
import StartGame from './game/main';
import { EventBus } from './game/EventBus';

export interface IRefPhaserGame {
  game: Phaser.Game | null;
  scene: Phaser.Scene | null;
}

interface Props {
  onSceneChange?: (sceneKey: string) => void;
}

export const PhaserGame = forwardRef<IRefPhaserGame, Props>(function PhaserGame({ onSceneChange }, ref) {
  const game = useRef<Phaser.Game | null>(null);

  useLayoutEffect(() => {
    if (game.current === null) {
      game.current = StartGame('game-container');
      if (typeof ref === 'function') ref({ game: game.current, scene: null });
      else if (ref) ref.current = { game: game.current, scene: null };
    }
    return () => {
      if (game.current) {
        game.current.destroy(true);
        game.current = null;
      }
    };
  }, [ref]);

  useEffect(() => {
    const handler = (scene: Phaser.Scene) => {
      onSceneChange?.(scene.scene.key);
      if (typeof ref === 'function') ref({ game: game.current, scene });
      else if (ref) ref.current = { game: game.current, scene };
    };
    EventBus.on('current-scene-ready', handler);
    return () => {
      EventBus.removeListener('current-scene-ready', handler);
    };
  }, [onSceneChange, ref]);

  return <div id="game-container" />;
});
