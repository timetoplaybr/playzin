import type { Chord, Lead, ParsedSong, Style } from './song.js';

/**
 * O ACOMPANHAMENTO: o que cada estilo toca num compasso (baixo, acordes, bateria) e a lista de eventos de um trecho
 * da música (acompanhamento + melodia), já com o balanço do swing.
 */

export type Kind = 'lead' | 'bass' | 'chord' | 'arp' | 'pad' | 'kick' | 'snare' | 'hat' | 'tom' | 'gong' | 'power' | 'chug' | 'gnote' | 'crash' | 'sbass' | 'sarp' | 'spad' | 'zither' | 'block';
export interface Ev {
  beat: number;
  dur: number;
  kind: Kind;
  midi?: number;
  vel: number;
  /** instrumento de uma nota `lead` que não é o da melodia (o contracanto) */
  lead?: Lead;
}

/** o que o riff substitui no acompanhamento do estilo: a guitarra e o baixo */
const RIFF_REPLACES = new Set<Kind>(['power', 'chug', 'bass', 'sbass']);
/** volume do contracanto (1 = o da melodia) */
const COUNTER_VEL = 0.7;
/** volume das notas do riff, por jeito de tocar */
const RIFF_VEL = { mute: 0.95, open: 0.85, single: 0.9 } as const;
/** volume do baixo que dobra o riff (1 = o do estilo) */
const RIFF_BASS_VEL = 0.9;

/** Acompanhamento de um compasso, conforme o estilo. */
/** A nota grave do acorde de quinta da guitarra (entre Mi2 e Ré#3, a região das cordas graves). */
function powerRoot(c: Chord) {
  let r = c.root - 12;
  while (r < 40) r += 12;
  while (r > 51) r -= 12;
  return r;
}

function accompaniment(style: Style, beats: number, b0: number, c: Chord): Ev[] {
  const ev: Ev[] = [];
  /** compasso (contando a introdução), para o que acontece de tantos em tantos compassos */
  const bar = Math.round(b0 / beats);
  const add = (beat: number, dur: number, kind: Kind, m?: number, vel = 1) => ev.push({ beat: b0 + beat, dur, kind, midi: m, vel });
  const up = (m: number) => m + 12;
  switch (style) {
    case 'waltz':
      add(0, 1, 'bass', c.root - 12);
      for (const t of [1, 2]) for (const m of c.tones) add(t, 0.45, 'chord', up(m), 0.8);
      add(0, 0.2, 'hat', undefined, 0.35);
      break;
    case 'polka':
      add(0, 1, 'bass', c.root - 12);
      add(2, 1, 'bass', c.root - 12 + 7);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.4, 'chord', up(m), 0.9);
      add(0, 0.2, 'kick');
      add(2, 0.2, 'kick');
      add(1, 0.2, 'snare', undefined, 0.7);
      add(3, 0.2, 'snare', undefined, 0.7);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, 0.5);
      break;
    case 'dance':
      for (let t = 0; t < beats; t += 0.5) add(t, 0.45, 'bass', c.root - 12 + ((t * 2) % 2 ? 12 : 0), 0.9);
      for (let t = 0; t < beats; t++) add(t, 0.2, 'kick');
      add(1, 0.2, 'snare');
      add(3, 0.2, 'snare');
      for (let t = 0.5; t < beats; t += 1) add(t, 0.1, 'hat', undefined, 0.7);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.4, 'arp', up(c.tones[i % 3]) + (i % 6 >= 3 ? 12 : 0), 0.6);
      break;
    case 'ballad':
      // baixo em mínimas, arpejo suave em colcheias e uma "cama" de fundo
      add(0, 1.9, 'bass', c.root - 12, 0.9);
      add(2, 1.9, 'bass', c.root - 12 + 7, 0.75);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.45, 'arp', up(c.tones[[0, 1, 2, 1][i % 4]]) + (i % 8 >= 4 ? 12 : 0), 0.45);
      add(0, beats, 'pad', c.tones[1] + 12, 0.5);
      add(0, 0.2, 'kick', undefined, 0.45);
      for (let t = 0.5; t < beats; t += 1) add(t, 0.1, 'hat', undefined, 0.25);
      break;
    case 'desert':
      // ritmo de darbuka (maqsum): DUM tek . tek DUM . tek . — e um bordão grave contínuo na tônica
      add(0, 0.2, 'kick', undefined, 0.8);
      add(2, 0.2, 'kick', undefined, 0.7);
      for (const t of [0.5, 1.5, 3]) add(t, 0.15, 'snare', undefined, 0.45);
      for (const t of [1, 2.5, 3.5]) add(t, 0.1, 'hat', undefined, 0.35);
      add(0, 1.5, 'bass', c.root - 12, 0.9);
      add(2, 0.5, 'bass', c.root - 12, 0.8);
      add(3, 1, 'bass', c.root - 12 + 7, 0.7);
      // "cordas dedilhadas" curtinhas nos teks
      for (const t of [0.5, 1.5, 3]) for (const m of c.tones) add(t, 0.3, 'chord', up(m), 0.9);
      add(0, beats, 'pad', c.root + 12, 0.45);
      break;
    case 'calypso':
      // baixo sincopado (o "balanço" do Caribe), acordes curtinhos nos contratempos, chocalho e bongôs
      add(0, 1.4, 'bass', c.root - 12, 1);
      add(1.5, 0.45, 'bass', c.root - 12, 0.8);
      add(2, 0.9, 'bass', c.root - 12 + 7, 0.9);
      add(3, 0.9, 'bass', c.tones[1] - 12, 0.85);
      for (let t = 0.5; t < beats; t += 1) for (const m of c.tones) add(t, 0.22, 'chord', up(m), 1);
      add(0, 0.2, 'kick', undefined, 0.6);
      add(2, 0.2, 'kick', undefined, 0.5);
      for (const t of [1.5, 3]) add(t, 0.12, 'snare', undefined, 0.35);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.08, 'hat', undefined, t % 1 ? 0.45 : 0.25);
      break;
    case 'musette': {
      // valsa francesa de acordeão: "um-pá-pá", com o baixo alternando tônica e quinta a cada compasso
      const alt = Math.round(b0 / beats) % 2 ? 7 - 12 : 0;
      add(0, 0.9, 'bass', c.root - 12 + alt, 1.1);
      for (const t of [1, 2]) for (const m of c.tones) add(t, 0.35, 'chord', up(m), 1.3);
      add(0, 0.15, 'kick', undefined, 0.35);
      for (const t of [1, 2]) add(t, 0.06, 'hat', undefined, 0.3);
      break;
    }
    case 'march':
      // marchinha de trabalho: baixo "pum-pum" (tônica e quinta), acordes curtos nos contratempos,
      // bloquinho de madeira marcando o passo e um sininho de glockenspiel no começo do compasso
      add(0, 0.5, 'bass', c.root - 12, 1);
      add(2, 0.5, 'bass', c.root - 12 + 7, 0.9);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.25, 'chord', up(m), 1.1);
      add(0, 0.15, 'kick', undefined, 0.5);
      add(2, 0.15, 'kick', undefined, 0.4);
      for (const t of [1, 3]) add(t, 0.1, 'snare', undefined, 0.25);
      for (let t = 0; t < beats; t += 1) add(t, 0.05, 'hat', undefined, 0.5);
      add(0, 0.5, 'arp', c.tones[2] + 24, 0.5);
      break;
    case 'folk':
      // 6/8 (cada "tempo" é uma colcheia): violão batido (cordas levemente defasadas), baixo em tônica e quinta, pandeirola
      add(0, 1.5, 'bass', c.root - 12, 1);
      add(3, 1.5, 'bass', c.root - 12 + 7, 0.9);
      for (const t of [0, 2, 3, 5]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.04, 0.8, 'chord', up(m), t % 3 ? 0.75 : 1));
      add(0, 0.15, 'kick', undefined, 0.4);
      for (const t of [2, 5]) add(t, 0.08, 'hat', undefined, 0.45);
      for (const t of [1, 4]) add(t, 0.06, 'hat', undefined, 0.2);
      break;
    case 'gallop':
      // galope apressado: "pum-pá" no baixo, acordes nos contratempos, e o tique-taque do relógio a cada tempo
      for (let t = 0; t < beats; t++) add(t, 0.45, 'bass', c.root - 12 + (t % 2 ? 7 : 0), 1);
      for (let t = 0.5; t < beats; t += 1) for (const m of c.tones.slice(0, 3)) add(t, 0.22, 'chord', up(m), 0.9);
      add(0, 0.15, 'kick', undefined, 0.6);
      add(2, 0.15, 'kick', undefined, 0.5);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.4);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.06, 'hat', undefined, 0.25);
      for (let t = 0; t < beats; t++) add(t, 0.1, 'arp', c.root + (t % 2 ? 31 : 36), 0.3);
      break;
    case 'island':
      // tambores de tora (agudo/grave), ukulele batido, baixo e um tambor grande nos tempos fortes
      add(0, 1, 'bass', c.root - 12, 1);
      add(2, 1, 'bass', c.root - 12, 0.9);
      add(3, 1, 'bass', c.root - 12 + 7, 0.85);
      for (const t of [0, 1, 1.5, 2.5, 3]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.03, 0.3, 'chord', up(m) + 12, t % 1 ? 0.6 : 0.85));
      for (const [t, hi] of [
        [0, 1],
        [0.5, 0],
        [1, 1],
        [1.75, 1],
        [2, 0],
        [2.5, 1],
        [3, 1],
        [3.5, 0],
      ] as const)
        add(t, 0.2, 'tom', hi ? 64 : 57, hi ? 0.7 : 0.8);
      add(0, 0.2, 'kick', undefined, 0.7);
      add(2, 0.2, 'kick', undefined, 0.6);
      break;
    case 'wind':
      // cordas suaves de fundo, harpa subindo em arpejo, baixo longo e um tambor de moldura batendo como coração
      add(0, beats, 'pad', c.tones[1] + 12, 0.9);
      add(0, beats - 0.1, 'bass', c.root - 12, 0.7);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.45, 'arp', up(c.tones[i % 3]) + (i >= beats ? 12 : 0), 0.5);
      add(0, 0.2, 'kick', undefined, 0.55);
      add(0.5, 0.2, 'kick', undefined, 0.3);
      add(2, 0.2, 'kick', undefined, 0.45);
      add(2.5, 0.2, 'kick', undefined, 0.25);
      break;
    case 'gamelan':
      // gongo grande no começo do compasso, sininhos de metal entrelaçados, tambores (kendang)
      add(0, beats, 'gong', c.root - 12, Math.round(b0 / beats) % 2 ? 0.45 : 0.75);
      add(2, 2, 'gong', c.root + 7 - 12, 0.3);
      add(0, 1, 'bass', c.root - 12, 0.9);
      add(2, 1, 'bass', c.root - 12, 0.8);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.3, 'arp', up(c.tones[[0, 2, 1, 2][i % 4]]) + 12, i % 2 ? 0.35 : 0.5);
      for (const t of [0, 1.75, 2.5]) add(t, 0.15, 'kick', undefined, 0.6);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.45);
      add(3.5, 0.2, 'tom', 62, 0.6);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.05, 'hat', undefined, 0.22);
      break;
    case 'celtic':
      // jiga 6/8: bordão de gaita (tônica + quinta), bodhrán, violão "picado" e baixo
      add(0, beats, 'pad', c.root + 12, 0.8);
      add(0, 2.5, 'bass', c.root - 12, 0.9);
      add(3, 2.5, 'bass', c.root - 12 + 7, 0.8);
      for (const t of [0, 3]) c.tones.slice(0, 3).forEach((m, i) => add(t + i * 0.03, 0.4, 'chord', up(m), 0.9));
      add(0, 0.15, 'kick', undefined, 0.7);
      add(3, 0.15, 'kick', undefined, 0.5);
      for (const t of [2, 5]) add(t, 0.1, 'snare', undefined, 0.3);
      for (const t of [1, 4]) add(t, 0.06, 'hat', undefined, 0.25);
      break;
    case 'bossa': {
      // bossa nova: o baixo "tônica... quinta" puxado, o violão batendo no ritmo que alterna de um compasso para o
      // outro (3 batidas, depois 2), aro da caixa junto com o violão e o chocalho bem baixinho
      for (const [t, d, k] of [
        [0, 1.4, 0],
        [1.5, 0.45, 7],
        [2, 1.4, 0],
        [3.5, 0.45, 7],
      ] as const) {
        if (t < beats) add(t, d, 'bass', c.root - 12 + k, t % 1 ? 0.75 : 0.95);
      }
      const hits = bar % 2 ? [0, 1.5, 3] : [1, 2.5];
      for (const t of hits) {
        for (const m of c.tones) add(t, 0.35, 'chord', up(m), 0.7);
        add(t, 0.08, 'snare', undefined, 0.18);
      }
      for (let t = 0; t < beats; t += 0.5) add(t, 0.06, 'hat', undefined, t % 1 ? 0.22 : 0.14);
      add(0, 0.2, 'kick', undefined, 0.35);
      break;
    }
    case 'swing': {
      // jazz de Nova Orleans: baixo andando (uma nota por tempo), piano nos tempos 2 e 4, prato de condução
      const walk = [c.tones[0], c.tones[1], c.tones[2], c.tones[3] ?? c.tones[2] + 2];
      for (let t = 0; t < beats; t++) add(t, 0.9, 'bass', walk[t % 4] - 12, t % 2 ? 0.85 : 1);
      for (const t of [1, 3]) for (const m of c.tones) add(t, 0.4, 'chord', up(m), 0.85);
      for (const t of [0, 1, 1.5, 2, 3, 3.5]) add(t, 0.1, 'hat', undefined, t % 1 ? 0.3 : 0.45);
      add(0, 0.15, 'kick', undefined, 0.3);
      for (const t of [1, 3]) add(t, 0.1, 'snare', undefined, 0.2);
      break;
    }
    case 'martial':
      // tambores de guerra (taikô), gongo, alaúde (pipa) dedilhado e baixo
      add(0, beats, 'gong', c.root - 12, 0.4);
      add(0, 1.5, 'bass', c.root - 12, 1);
      add(2, 1, 'bass', c.root - 12, 0.85);
      for (const [t, v] of [
        [0, 1],
        [0.75, 0.55],
        [2, 0.9],
      ] as const)
        add(t, 0.2, 'kick', undefined, v);
      for (const [t, m] of [
        [2.5, 52],
        [3, 55],
        [3.25, 55],
        [3.5, 59],
      ] as const)
        add(t, 0.2, 'tom', m, 0.7);
      for (const t of [1, 3]) add(t, 0.12, 'snare', undefined, 0.45);
      for (const t of [0.5, 1.5, 2.5]) for (const m of c.tones.slice(0, 3)) add(t, 0.25, 'chord', up(m), 0.75);
      break;
    case 'winter':
      // inverno nórdico: "coro" suave ao fundo, caixinha de música em arpejo, tímpano e um brilho de sininho
      add(0, beats, 'pad', c.tones[1] + 12, 0.9);
      add(0, beats, 'pad', c.root + 12, 0.6);
      add(0, beats - 0.2, 'bass', c.root - 12, 0.75);
      for (let i = 0; i < beats * 2; i++) add(i * 0.5, 0.4, 'arp', up(c.tones[[0, 2, 1, 2][i % 4]]) + 12, i % 2 ? 0.3 : 0.45);
      add(0, 0.3, 'tom', c.root + 12 - 24, 0.6);
      add(2, 0.3, 'tom', c.root + 12 - 24, 0.4);
      for (let t = 0.5; t < beats; t += 1) add(t, 0.05, 'hat', undefined, 0.15);
      break;
    case 'rock': {
      // rock reto: acorde de quinta aberto no 1, depois abafados (palm mute) em colcheias; baixo junto; bateria
      // com caixa no 2 e no 4; prato de ataque a cada 4 compassos
      const pr = powerRoot(c);
      add(0, 1.4, 'power', pr, 1);
      for (const t of [1.5, 2, 2.5, 3, 3.5]) add(t, 0.4, 'chug', pr, t % 1 ? 0.75 : 0.95);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.42, 'bass', pr, t % 1 ? 0.75 : 1);
      add(0, 0.2, 'kick');
      add(1.5, 0.2, 'kick', undefined, 0.7);
      add(2, 0.2, 'kick');
      add(1, 0.2, 'snare');
      add(3, 0.2, 'snare');
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, t % 1 ? 0.35 : 0.6);
      if (bar % 4 === 0) add(0, 1.5, 'crash');
      break;
    }
    case 'hardrock': {
      // rock pesado e rápido: abafados o tempo todo, acentos abertos no 1 e no "e" do 3 (deslocado), bumbo
      // dobrado, caixa forte no 2 e no 4; prato a cada 4 compassos e no meio do 4º
      const pr = powerRoot(c);
      for (let t = 0; t < beats; t += 0.5) {
        if (t === 0 || t === 2.5) add(t, t === 0 ? 1.4 : 0.9, 'power', pr, 1);
        else if (t !== 1 && t !== 3) add(t, 0.4, 'chug', pr, 0.85);
      }
      for (let t = 0; t < beats; t += 0.5) add(t, 0.42, 'bass', pr, t === 0 || t === 2.5 ? 1 : 0.8);
      for (const t of [0, 0.5, 2, 2.5]) add(t, 0.2, 'kick', undefined, t % 1 ? 0.75 : 1);
      add(1, 0.2, 'snare', undefined, 1.15);
      add(3, 0.2, 'snare', undefined, 1.15);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, t % 1 ? 0.4 : 0.7);
      if (bar % 4 === 0) add(0, 1.5, 'crash');
      if (bar % 4 === 3) add(2.5, 1, 'crash', undefined, 0.7);
      break;
    }
    case 'cyber':
    case 'cyberrock':
    case 'cyberrun': {
      // SYNTHWAVE DE LUTA (cyberpunk), em três sabores que dividem a base: "cama" que pulsa com o bumbo, palmas fortes
      // no 2 e no 4, chimbal em semicolcheias, prato a cada 4 compassos e virada de caixa no fim do 4º.
      //  - cyber (menu): baixo serrilhado em semicolcheias (a oitava pulando), bumbo reto, arpejo correndo e a guitarra
      //    cortando no 1 e no "e" do 3;
      //  - cyberrock (luta): mais pesado, a guitarra abafada o tempo todo (como o hard rock), bumbo dobrado e deslocado,
      //    baixo em colcheias junto com a guitarra e o arpejo mais calmo por cima;
      //  - cyberrun (perseguição): baixo galopando (um-ta-ta em cada tempo), bumbo reto e arpejo sempre subindo.
      const pr = powerRoot(c);
      const fill = bar % 4 === 3;
      for (const t of [1, 3]) if (!(fill && t === 3)) add(t, 0.2, 'snare', undefined, 1.2);
      if (fill) for (let k = 0; k < 4; k++) add(3 + k * 0.25, 0.15, 'snare', undefined, 0.6 + k * 0.2);
      for (let t = 0; t < beats; t += 0.25) add(t, 0.08, 'hat', undefined, t % 1 === 0.5 ? 0.75 : 0.3);
      add(0, beats, 'spad', c.tones[0] + 12, 0.8);
      add(0, beats, 'spad', c.tones[1] + 12, 0.6);
      if (bar % 4 === 0) add(0, 1.5, 'crash');
      const arpAt = (i: number, k: number, vel: number, len = 0.2) =>
        add(i * 0.25, len, 'sarp', up(k === 3 ? c.tones[0] + 12 : c.tones[k]) + 12, vel);
      if (style === 'cyber') {
        for (let i = 0; i < beats * 4; i++) add(i * 0.25, 0.22, 'sbass', c.root - 12 + (i % 4 === 2 ? 12 : 0), i % 4 === 0 ? 1 : 0.7);
        for (let t = 0; t < beats; t++) add(t, 0.2, 'kick', undefined, 1.05);
        const arp = [0, 1, 2, 3, 2, 1, 0, 2];
        for (let i = 0; i < beats * 4; i++) arpAt(i, arp[i % arp.length], i % 2 ? 0.6 : 0.9);
        add(0, 0.9, 'power', pr, 0.55);
        add(2.5, 0.6, 'power', pr, 0.45);
      } else if (style === 'cyberrock') {
        for (let t = 0; t < beats; t += 0.5) {
          const accent = t === 0 || t === 2.5;
          add(t, 0.45, 'sbass', c.root - 12, accent ? 1 : 0.75);
          if (accent) add(t, t === 0 ? 1.4 : 0.9, 'power', pr, 0.8);
          else if (t !== 1 && t !== 3) add(t, 0.4, 'chug', pr, 0.75);
        }
        for (const t of [0, 0.75, 2, 2.5]) add(t, 0.2, 'kick', undefined, t % 1 ? 0.8 : 1.05);
        const arp = [0, 1, 2, 1];
        for (let i = 0; i < beats * 2; i++) arpAt(i * 2, arp[i % arp.length] + (i >= beats ? 1 : 0), 0.6, 0.4);
        if (bar % 4 === 3) add(2.5, 1, 'crash', undefined, 0.7);
      } else {
        for (let t = 0; t < beats; t++) {
          add(t, 0.45, 'sbass', c.root - 12, 1);
          add(t + 0.5, 0.22, 'sbass', c.root, 0.75);
          add(t + 0.75, 0.22, 'sbass', c.root, 0.7);
          add(t, 0.2, 'kick', undefined, 1.05);
        }
        const arp = [0, 1, 2, 3];
        for (let i = 0; i < beats * 4; i++) arpAt(i, arp[i % 4], i % 4 === 0 ? 0.9 : 0.6);
        add(0, 0.9, 'power', pr, 0.5);
        add(2, 0.9, 'power', pr, 0.4);
      }
      break;
    }
    case 'dojo': {
      // TREINO DE KUNG FU (sem pressa): batida "boom-bap" de cabeça balançando (bumbo no 1 e no "e" do 2, caixa
      // macia no 2 e no 4), bloco de madeira marcando o passo como o mestre batendo o bastão, cítara (guzheng)
      // dedilhando o acorde em pentatônica, baixo redondo, cordas bem baixinho; gongo a cada 8 compassos e uma
      // virada de taikô no fim de cada 4.
      const fill = bar % 4 === 3;
      add(0, 0.2, 'kick', undefined, 0.85);
      add(1.5, 0.2, 'kick', undefined, 0.55);
      add(2.5, 0.2, 'kick', undefined, 0.7);
      add(1, 0.2, 'snare', undefined, 0.55);
      if (!fill) add(3, 0.2, 'snare', undefined, 0.55);
      for (let t = 0; t < beats; t += 0.5) add(t, 0.05, 'hat', undefined, t % 1 ? 0.18 : 0.3);
      for (const [t, v] of [
        [0.5, 0.7],
        [2, 0.5],
        [2.75, 0.45],
      ] as const)
        add(t, 0.1, 'block', bar % 2 ? 79 : 76, v);
      if (fill)
        for (const [t, m] of [
          [3, 50],
          [3.25, 50],
          [3.5, 55],
          [3.75, 57],
        ] as const)
          add(t, 0.2, 'tom', m, 0.55);
      if (bar % 8 === 0) add(0, 3, 'gong', c.root - 12, 0.55);
      add(0, 1.4, 'bass', c.root - 12, 0.85);
      add(1.5, 0.5, 'bass', c.root - 5, 0.6);
      add(2.5, 1, 'bass', c.root - 12, 0.75);
      add(3.5, 0.5, 'bass', c.root, 0.55);
      add(0, beats, 'pad', c.tones[1] + 12, 0.45);
      // a cítara: compassos pares sobem o acorde em colcheias; ímpares só respondem (menos notas, mais respiro)
      const z = [c.tones[0], c.tones[1], c.tones[2], c.tones[0] + 12, c.tones[1] + 12];
      if (bar % 2 === 0) for (let i = 0; i < 5; i++) add(i * 0.5, 0.5, 'zither', z[i] + 12, 0.75 - i * 0.06);
      else
        for (const [t, k] of [
          [0, 3],
          [1, 2],
          [2.5, 4],
          [3, 3],
        ] as const)
          add(t, 0.5, 'zither', z[k] + 12, 0.55);
      break;
    }
    case 'boss':
      for (let t = 0; t < beats; t += 0.5) add(t, 0.4, 'bass', c.root - 12, t % 1 ? 0.7 : 1);
      add(0, 0.2, 'kick');
      add(1.5, 0.2, 'kick');
      add(2, 0.2, 'kick');
      add(1, 0.2, 'snare');
      add(3, 0.2, 'snare');
      for (let t = 0; t < beats; t += 0.5) add(t, 0.1, 'hat', undefined, 0.5);
      add(0, beats, 'pad', c.tones[1] + 12, 0.8);
      break;
  }
  return ev;
}

export function buildEvents(song: ParsedSong, fromBar: number, toBar: number): Ev[] {
  const { def } = song;
  const ev: Ev[] = [];
  for (let bar = fromBar; bar < toBar; bar++) {
    const acc = accompaniment(def.style, def.beats, bar * def.beats, song.chords[bar]);
    if (!song.riffBars.has(bar)) {
      ev.push(...acc);
      continue;
    }
    // compasso com riff: a guitarra e o baixo do estilo saem; o baixo (do tipo que o estilo usa) dobra o riff
    const bassKind: Kind = acc.some((e) => e.kind === 'sbass') ? 'sbass' : 'bass';
    ev.push(...acc.filter((e) => !RIFF_REPLACES.has(e.kind)));
    for (const n of song.riff) {
      if (n.bar !== bar) continue;
      const kind: Kind = n.pick === 'open' ? 'power' : n.pick === 'single' ? 'gnote' : 'chug';
      ev.push({ beat: n.beat, dur: n.dur, kind, midi: n.midi, vel: RIFF_VEL[n.pick] });
      let b = n.midi - 12;
      while (b < 28) b += 12; // (abaixo do Mi1 o baixo vira ronco)
      ev.push({ beat: n.beat, dur: n.pick === 'mute' ? Math.min(n.dur, 0.45) : n.dur * 0.95, kind: bassKind, midi: b, vel: RIFF_BASS_VEL });
    }
  }
  for (const n of song.melody) if (n.bar >= fromBar && n.bar < toBar) ev.push({ beat: n.beat, dur: n.dur, kind: 'lead', midi: n.midi, vel: 1 });
  const counter = def.counter ?? def.lead;
  for (const n of song.counter)
    if (n.bar >= fromBar && n.bar < toBar) ev.push({ beat: n.beat, dur: n.dur, kind: 'lead', midi: n.midi, vel: COUNTER_VEL, lead: counter });
  if (def.swing) {
    // colcheias "balançadas": o que cai na metade do tempo passa para 2/3 do tempo
    const sw = (x: number) => {
      const f = x - Math.floor(x);
      return Math.abs(f - 0.5) < 1e-6 ? Math.floor(x) + 2 / 3 : x;
    };
    for (const e of ev) {
      const start = sw(e.beat);
      e.dur = Math.max(0.05, sw(e.beat + e.dur) - start);
      e.beat = start;
    }
  }
  return ev.sort((a, b) => a.beat - b.beat);
}
