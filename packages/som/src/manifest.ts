/**
 * O MANIFESTO DAS MÚSICAS EXPORTADAS (`public/musicas/musicas.json`), escrito pelo `playzin musicas` e lido pelo
 * tocador (`MusicLibrary`). Tempos em segundos e em amostras (do arquivo decodificado, na `sampleRate` dele).
 */

export const MUSIC_MANIFEST = 'musicas.json';

/** Um arquivo de áudio de uma música, num andamento. */
export interface MusicTrack {
  /** andamento em relação ao original (1 = o original; 1.25 = 25% mais rápido, mesma altura) */
  rate: number;
  /** nome do arquivo, ao lado do manifesto */
  file: string;
  bpm: number;
  sampleRate: number;
  /** tamanho do áudio decodificado */
  samples: number;
  duration: number;
  /** onde fica o tempo 0 da música no arquivo (há uma folguinha antes, para o ataque das notas) */
  startSample: number;
  start: number;
  /** fim da introdução (começo da forma) */
  introEndSample: number;
  introEnd: number;
  /** o trecho que repete para sempre (nas músicas sem `loop`, é o arquivo todo e não repete) */
  loopStartSample: number;
  loopStart: number;
  loopEndSample: number;
  loopEnd: number;
  /** volume para tocar o arquivo (ele é gravado no volume máximo; já inclui o `volume` da música) */
  gain: number;
  /** tamanho do arquivo */
  bytes: number;
}

/** Uma música exportada: o arquivo no andamento original e as variantes (`variants` da música). */
export interface MusicEntry extends MusicTrack {
  id: string;
  title: string;
  /** impressão digital da música (`songHash`): diferente da música atual = o arquivo está velho */
  hash: string;
  /** tempos por compasso */
  beats: number;
  /** compassos de introdução */
  introBars: number;
  /** compassos de uma passada (introdução + forma) */
  bars: number;
  loop: boolean;
  /** o de onde veio (arquivo da música, relativo ao jogo) */
  source: string;
  variants: MusicTrack[];
}

export interface MusicManifest {
  /** versão deste formato */
  format: 1;
  /** versão do motor que gerou (`ENGINE_VERSION`): mudou = gerar tudo de novo */
  engine: string;
  codec: 'opus';
  /** qualidade (kbit/s, mono) */
  kbps: number;
  songs: Record<string, MusicEntry>;
}
