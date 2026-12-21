/**
 * O FORMATO DAS MÚSICAS: uma música é escrita como dados (acordes + melodia por compasso, ver `SongDef`) e o
 * acompanhamento (baixo, acordes, bateria) sai do estilo. Os arquivos das músicas ficam no jogo; o tipo e a leitura
 * ficam aqui, para o jogo, o tocador e o `playzin musicas` (que exporta os arquivos de áudio) lerem do mesmo jeito.
 */

// ------------------------------------------------------------------ notas

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'C#5' / 'Bb4' → número MIDI (C4 = 60). */
export function midi(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`nota inválida: ${name}`);
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

export const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

// ------------------------------------------------------------------ músicas

export type Style = 'waltz' | 'polka' | 'dance' | 'boss' | 'ballad' | 'desert' | 'calypso' | 'musette' | 'march'
  | 'folk' | 'gallop' | 'island' | 'wind' | 'gamelan' | 'celtic' | 'swing' | 'martial' | 'winter' | 'rock' | 'hardrock' | 'cyber' | 'cyberrock' | 'cyberrun' | 'dojo' | 'bossa';
export type Lead = 'flute' | 'square' | 'pulse' | 'steel' | 'accordion' | 'whistle' | 'pluck' | 'pipes' | 'clarinet' | 'erhu' | 'celesta' | 'guitar' | 'synth' | 'stab';

export interface SectionDef {
  /** um acorde por compasso, separados por espaço ('|' é ignorado): 'F Dm Bb C' (m = menor, dim = diminuto) */
  chords: string;
  /** notas da melodia, compassos separados por '|': 'A4:1 C5:1 F5:1 | A5:2 G5:1' — 'r:1' = pausa (duração em tempos) */
  melody: string;
  /**
   * opcional: RIFF da guitarra base, escrito nota a nota como a melodia (um compasso por acorde). A nota é a mais grave
   * da guitarra (escreva entre Mi2 e Mi4); o baixo dobra o riff uma oitava abaixo. Nos compassos com riff, ele toma o
   * lugar da guitarra e do baixo que o estilo tocaria (a bateria, o arpejo e a "cama" continuam).
   *  - 'D3:0.5' = abafada (palm mute: curta e escura, com a quinta)
   *  - 'D3!:1'  = acorde de quinta aberto, soando a duração toda (os acentos)
   *  - 'D3*:0.5' = nota solta aberta, sem a quinta (escalas, cromatismos, "solinhos" graves)
   * Deixe um compasso só com 'r:4' para a guitarra ficar quieta nele (o baixo também).
   */
  riff?: string;
  /**
   * opcional: CONTRACANTO, uma segunda voz por cima ou por baixo da melodia (mesma escrita, um compasso por acorde),
   * tocada pelo instrumento `counter` da música, um pouco mais baixa que a melodia.
   */
  counter?: string;
}

export interface SongDef {
  /** identifica a música (e o arquivo exportado: `public/musicas/<id>.ogg`); não repita entre músicas */
  id: string;
  title: string;
  bpm: number;
  /** tempos por compasso (3 = valsa) */
  beats: number;
  style: Style;
  lead: Lead;
  /** compassos só de acompanhamento antes da melodia (a contagem "3, 2, 1") */
  intro: number;
  sections: Record<string, SectionDef>;
  /** ordem das seções */
  form: string[];
  /** repete a forma para sempre (depois da introdução) */
  loop?: boolean;
  /** instrumento do contracanto das seções (`counter`); sem ele, o mesmo da melodia */
  counter?: Lead;
  /** volume desta música (1 = normal), para todas soarem parecidas */
  volume?: number;
  /** balanço de jazz: as colcheias do contratempo atrasam (tocam em 2/3 do tempo) */
  swing?: boolean;
  /**
   * andamentos extras exportados junto (1.25 = 25% mais rápida, mesma altura): é para onde `setTempo` troca a música
   * sem mudar o tom (ex.: o alarme da invasão). Outros andamentos só aceleram/desaceleram o áudio (e o tom muda junto).
   */
  variants?: number[];
}

export interface MelodyNote {
  /** tempo (em tempos, contando a introdução) em que a nota começa */
  beat: number;
  dur: number;
  midi: number;
  /** compasso (contando a introdução) */
  bar: number;
  /** índice da seção em `form` */
  part: number;
}

/** Como a guitarra base toca uma nota do riff. */
export type Pick = 'mute' | 'open' | 'single';

export interface RiffNote {
  beat: number;
  dur: number;
  /** a nota mais grave (o acorde de quinta é montado a partir dela) */
  midi: number;
  pick: Pick;
  bar: number;
}

export interface Chord {
  root: number;
  tones: number[];
}

export interface ParsedSong {
  def: SongDef;
  beatSec: number;
  /** melodia de UMA passada pela forma */
  melody: MelodyNote[];
  /** contracanto de uma passada (vazio se nenhuma seção tiver) */
  counter: MelodyNote[];
  /** riff da guitarra base de uma passada (vazio se nenhuma seção tiver) */
  riff: RiffNote[];
  /** compassos (contando a introdução) em que há riff: neles o estilo não toca guitarra nem baixo */
  riffBars: Set<number>;
  /** acorde de cada compasso de uma passada (introdução incluída) */
  chords: Chord[];
  introBeats: number;
  /** duração (em tempos) da forma, sem a introdução */
  bodyBeats: number;
  totalBeats: number;
  /** problemas de escrita (compasso com tempos de mais/de menos, acordes x compassos): o jogo mostra no modo dev */
  warnings: string[];
}

function parseChord(s: string): Chord {
  // C, Cm, Cdim, C7 (com sétima), Cm7, Cmaj7
  const m = /^([A-G][#b]?)(maj7|m7|7|m|dim)?$/.exec(s);
  if (!m) throw new Error(`acorde inválido: ${s}`);
  const root = midi(`${m[1]}3`);
  const q = m[2] ?? '';
  const third = q === 'm' || q === 'm7' || q === 'dim' ? 3 : 4;
  const fifth = q === 'dim' ? 6 : 7;
  const tones = [root, root + third, root + fifth];
  if (q === '7' || q === 'm7') tones.push(root + 10);
  if (q === 'maj7') tones.push(root + 11);
  return { root, tones };
}

const PICKS: Record<string, Pick> = { '': 'mute', '!': 'open', '*': 'single' };

/**
 * Lê uma linha de notas (melodia, contracanto ou riff) de uma seção: chama `put` para cada nota com o compasso e o
 * tempo de início (contando a introdução) e confere se cada compasso fecha.
 */
function readLine(
  def: SongDef,
  where: string,
  text: string,
  firstBar: number,
  warnings: string[],
  put: (bar: number, beat: number, dur: number, note: string, mark: string) => void,
) {
  const bars = text.split('|').map((b) => b.trim());
  bars.forEach((b, i) => {
    let t = 0;
    for (const tok of b.split(/\s+/).filter(Boolean)) {
      const [n, d] = tok.split(':');
      const dur = Number(d);
      if (!(dur > 0)) {
        warnings.push(`${def.id}/${where} compasso ${i + 1}: duração inválida em "${tok}"`);
        continue;
      }
      if (n !== 'r') {
        const m = /^(.+?)([!*]?)$/.exec(n)!;
        put(firstBar + i, (firstBar + i) * def.beats + t, dur, m[1], m[2]);
      }
      t += dur;
    }
    if (Math.abs(t - def.beats) > 1e-6) warnings.push(`${def.id}/${where} compasso ${i + 1}: ${t} tempos`);
  });
  return bars.length;
}

export function parseSong(def: SongDef): ParsedSong {
  const melody: MelodyNote[] = [];
  const counter: MelodyNote[] = [];
  const riff: RiffNote[] = [];
  const riffBars = new Set<number>();
  const chords: Chord[] = [];
  const warnings: string[] = [];
  const introBeats = def.intro * def.beats;
  let bar = 0;
  const first = parseChord(def.sections[def.form[0]].chords.split(/[\s|]+/).filter(Boolean)[0]);
  for (let i = 0; i < def.intro; i++) chords[bar++] = first;
  def.form.forEach((name, part) => {
    const sec = def.sections[name];
    const cs = sec.chords.split(/[\s|]+/).filter(Boolean).map(parseChord);
    const n = readLine(def, name, sec.melody, bar, warnings, (b, beat, dur, note) => melody.push({ beat, dur, midi: midi(note), bar: b, part }));
    if (cs.length !== n) warnings.push(`${def.id}/${name}: ${cs.length} acordes x ${n} compassos`);
    if (sec.counter !== undefined) {
      const k = readLine(def, `${name} (contracanto)`, sec.counter, bar, warnings, (b, beat, dur, note) =>
        counter.push({ beat, dur, midi: midi(note), bar: b, part }),
      );
      if (k !== n) warnings.push(`${def.id}/${name}: contracanto com ${k} compassos x ${n} da melodia`);
    }
    if (sec.riff !== undefined) {
      const k = readLine(def, `${name} (riff)`, sec.riff, bar, warnings, (b, beat, dur, note, mark) =>
        riff.push({ beat, dur, midi: midi(note), pick: PICKS[mark], bar: b }),
      );
      if (k !== n) warnings.push(`${def.id}/${name}: riff com ${k} compassos x ${n} da melodia`);
      for (let i = 0; i < Math.min(k, n); i++) riffBars.add(bar + i);
    }
    for (let i = 0; i < n; i++) chords[bar++] = cs[i] ?? cs[cs.length - 1];
  });
  const totalBeats = bar * def.beats;
  return {
    def,
    beatSec: 60 / def.bpm,
    melody,
    counter,
    riff,
    riffBars,
    chords,
    introBeats,
    bodyBeats: totalBeats - introBeats,
    totalBeats,
    warnings,
  };
}

/** A mesma música em outro andamento (`rate` 1.25 = 25% mais rápida): é assim que as variantes são geradas. */
export function atTempo(def: SongDef, rate: number): SongDef {
  return rate === 1 ? def : { ...def, bpm: def.bpm * rate };
}

/** É uma música? (para achar as músicas entre o que um arquivo exporta) */
export function isSongDef(x: unknown): x is SongDef {
  const d = x as SongDef;
  return !!d && typeof d === 'object' && typeof d.id === 'string' && typeof d.bpm === 'number' && typeof d.beats === 'number'
    && !!d.sections && typeof d.sections === 'object' && Array.isArray(d.form);
}

// ------------------------------------------------------------------ impressão digital

/** JSON com as chaves em ordem (a mesma música dá sempre o mesmo texto). */
export function stableJson(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stableJson).join(',')}]`;
  if (x && typeof x === 'object') {
    return `{${Object.keys(x)
      .filter((k) => (x as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((x as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(x);
}

/** Hash curto (53 bits, em hexadecimal) de um texto: o mesmo no navegador e no Node. */
export function hashText(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** A impressão digital de uma música: muda quando qualquer coisa dela muda (é como o export sabe o que refazer). */
export const songHash = (def: SongDef) => hashText(stableJson(def));

/**
 * A versão do motor (instrumentos, estilos, geração): na compilação do pacote `playzin` vira um hash do código do
 * som, então mexer num instrumento faz o `playzin musicas` gerar tudo de novo. Fora dela fica 'dev'.
 */
declare const __PLAYZIN_SOM_ENGINE__: string | undefined;
export const ENGINE_VERSION: string = typeof __PLAYZIN_SOM_ENGINE__ === 'string' ? __PLAYZIN_SOM_ENGINE__ : 'dev';

// ------------------------------------------------------------------ vinheta

/**
 * Musiquinha de vitória feita a partir de uma música: os 2 primeiros compassos da melodia, um pouco mais rápidos,
 * e um final longo na primeira nota (a "tônica"). Toca uma vez só.
 */
export function jingleOf(def: SongDef): SongDef {
  const sec = def.sections[def.form[0]];
  const bars = sec.melody.split('|').map((b) => b.trim()).filter(Boolean);
  const chords = sec.chords.replace(/\|/g, ' ').split(/\s+/).filter(Boolean);
  const first = bars.flatMap((b) => b.split(/\s+/)).find((n) => n && !n.startsWith('r'))?.split(':')[0] ?? 'C5';
  return {
    ...def,
    id: `${def.id}-vitoria`,
    bpm: Math.round(def.bpm * 1.12),
    intro: 0,
    loop: false,
    variants: undefined,
    // (só a melodia: o riff e o contracanto ficam de fora da vinheta)
    sections: { j: { chords: `${chords[0] ?? 'C'} ${chords[1] ?? chords[0] ?? 'C'} ${chords[0] ?? 'C'}`, melody: `${bars[0]} | ${bars[1] ?? bars[0]} | ${first}:${def.beats}` } },
    form: ['j'],
  };
}
