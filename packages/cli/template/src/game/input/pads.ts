import type Phaser from 'phaser';
import { PLAYERS, type PlayerId } from '../constants';
import { storageKey } from '../save';

/**
 * Qual controle (gamepad) é de quem. Por padrão o 1º controle conectado é do P1, o 2º do P2...
 * Na tela inicial, Y no controle (ou T no teclado) troca P1 ↔ P2: útil quando há UM controle só e quem vai
 * usá-lo é o P2 (o P1 fica no teclado). A escolha fica salva.
 */
const KEY = storageKey('pads');
let assign: Partial<Record<PlayerId, number>> = Object.fromEntries(PLAYERS.map((p, i) => [p.id, i]));
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
  if (saved && PLAYERS.every((p) => typeof saved[p.id] === 'number')) assign = saved as typeof assign;
} catch {
  /* sem localStorage: fica o padrão */
}

/** Troca os controles do P1 e do P2. */
export function swapPads() {
  if (PLAYERS.length < 2) return;
  assign = { ...assign, p1: assign.p2, p2: assign.p1 };
  try {
    localStorage.setItem(KEY, JSON.stringify(assign));
  } catch {
    /* ignora */
  }
}

/** Controles conectados agora, na ordem em que foram conectados. */
export function connectedPads(scene: Phaser.Scene) {
  const gp = scene.input.gamepad;
  if (!gp) return [];
  return gp.gamepads.filter((p) => p && p.connected);
}

/** O controle de um jogador (ou undefined se não houver). */
export function padOf(scene: Phaser.Scene, id: PlayerId) {
  const slot = assign[id];
  return slot === undefined ? undefined : connectedPads(scene)[slot];
}
