import Phaser from 'phaser';
import { audioContext, isMuted, Music, parseSong, setMuted, type SongDef } from './Music';

/**
 * TEMA DO MENU (original, escrito para este jogo — troque pela música de vocês).
 * Toca na abertura e nos menus; para quando a partida começa e continua de onde estava ao trocar de tela.
 *
 * Como escrever: um acorde por compasso em `chords` e a melodia em `melody` ('nota:duração', compassos
 * separados por '|', 'r:1' = pausa). Cada compasso precisa somar `beats` tempos (o console do navegador avisa
 * se não somar). Estilos e instrumentos: veja `Style` e `Lead` em Music.ts.
 */
export const THEME: SongDef = {
  id: 'tema',
  title: 'TEMA',
  bpm: 104,
  beats: 4,
  style: 'ballad',
  lead: 'square',
  intro: 2,
  loop: true,
  sections: {
    A: {
      chords: 'F C Dm Bb | F C Bb C',
      melody:
        'A4:1 C5:1 F5:2 | E5:1 D5:1 C5:2 | D5:1 F5:1 A5:1.5 G5:0.5 | F5:2 D5:2 | ' +
        'C5:1 F5:1 A5:1 C6:1 | G5:1.5 F5:0.5 E5:2 | D5:1 F5:1 Bb5:1 A5:1 | G5:3 r:1',
    },
    B: {
      chords: 'Dm Bb F C | Dm Bb C F',
      melody:
        'A5:1.5 G5:0.5 F5:1 D5:1 | F5:1 D5:1 Bb4:2 | C5:1 F5:1 A5:2 | G5:1 E5:1 C5:2 | ' +
        'D5:1 F5:1 A5:1 D6:1 | C6:1.5 Bb5:0.5 A5:1 F5:1 | G5:1 A5:1 G5:1 E5:1 | F5:3 r:1',
    },
  },
  form: ['A', 'A', 'B', 'A'],
};

const SONG = parseSong(THEME);
let music: Music | undefined;

/**
 * Chame todo quadro nas telas de menu. Começa o tema assim que o navegador libera o som
 * (os navegadores só deixam tocar depois do primeiro clique ou tecla) e continua de onde estava ao trocar de tela.
 */
export function updateMenuMusic(scene: Phaser.Scene, dt: number) {
  if (!music) {
    const ctx = audioContext(scene);
    if (!ctx || ctx.state !== 'running') return;
    music = new Music(scene, SONG);
    music.start(0.1);
  }
  music.update(dt);
}

/** Pausa/retoma o tema (menu rápido do console aberto). */
export const pauseMenuMusic = () => music?.pause();
export const resumeMenuMusic = () => music?.resume();

/** Some com o tema (ao começar a partida). */
export function stopMenuMusic(fade = 0.8) {
  music?.stop(fade);
  music = undefined;
}

/** N liga/desliga o som (fica salvo). Devolve se ficou mudo. */
export function toggleMute(scene: Phaser.Scene) {
  setMuted(scene, !isMuted());
  return isMuted();
}
