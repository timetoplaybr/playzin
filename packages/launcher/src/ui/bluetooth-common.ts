import type { BluetoothDevice } from '@playzin/shared';
import { icons } from './icons';

/**
 * O que as duas telas de Bluetooth têm em comum: Controles (só controles) e Bluetooth, em
 * Configurações (fones, teclados, mouses e o resto). As duas falam com o mesmo Bluetooth do
 * console; cada uma só mostra os aparelhos dela.
 */

export function isGamepad(d: BluetoothDevice): boolean {
  return d.kind === 'gamepad';
}

export function kindIcon(d: BluetoothDevice): string {
  const icon = { gamepad: icons.gamepad, keyboard: icons.keyboard, mouse: icons.mouse, audio: icons.headphones, other: icons.bluetooth }[d.kind];
  return `<span class="kind-icon">${icon}</span>`;
}

export function kindLabel(d: BluetoothDevice): string {
  return { gamepad: 'Controle', keyboard: 'Teclado', mouse: 'Mouse', audio: 'Fone ou caixa de som', other: 'Aparelho' }[d.kind];
}

/** Aviso da TV quando um aparelho acaba de ser pareado. */
export function pairedMessage(d: BluetoothDevice, auto: boolean): string {
  if (d.kind === 'gamepad') return auto ? `Controle conectado automaticamente: ${d.name}` : `Controle conectado: ${d.name}`;
  return `${kindLabel(d)} conectado: ${d.name}`;
}

async function call(url: string, init: RequestInit): Promise<void> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `erro ${res.status}`);
}

/** Pede o pareamento. O resultado chega pelo WebSocket (bluetooth-paired / bluetooth-error). */
export function requestPair(address: string): Promise<void> {
  return call(`/api/bluetooth/devices/${encodeURIComponent(address)}/pair`, { method: 'POST' });
}

export function forgetDevice(address: string): Promise<void> {
  return call(`/api/bluetooth/devices/${encodeURIComponent(address)}`, { method: 'DELETE' });
}

export function setScan(on: boolean): Promise<void> {
  return call('/api/bluetooth/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
