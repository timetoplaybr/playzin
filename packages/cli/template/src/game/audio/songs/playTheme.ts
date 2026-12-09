import type { SongDef } from '../Music';

/**
 * Música da partida (original). Uma música por arquivo nesta pasta; a cena toca com
 * `new Music(this, parseSong(PLAY_THEME))` + `start()` e chama `update(dt)` todo quadro.
 */
export const PLAY_THEME: SongDef = {
  id: 'partida',
  title: 'CORRIDA DAS ESTRELAS',
  bpm: 132,
  beats: 4,
  style: 'dance',
  lead: 'pulse',
  intro: 1,
  loop: true,
  sections: {
    A: {
      chords: 'Am F C G | Am F G E',
      melody:
        'A4:0.5 C5:0.5 E5:1 A5:1 E5:1 | F5:1 E5:0.5 D5:0.5 C5:2 | E5:0.5 G5:0.5 C6:1 B5:1 G5:1 | D5:1 G5:1 B4:2 | ' +
        'A4:0.5 C5:0.5 E5:1 A5:1 C6:1 | A5:1 G5:0.5 F5:0.5 E5:2 | D5:1 G5:1 B5:1 D6:1 | B5:2 G#5:2',
    },
  },
  form: ['A'],
};
