import type { AudioOutput, BluetoothDevice } from '@playzin/shared';
import { AudioBackend, AudioError, type AudioSnapshot } from './types.js';

const FIXED: AudioOutput[] = [
  { id: 'mock-hdmi', name: 'TV (HDMI)', kind: 'hdmi' },
  { id: 'mock-jack', name: 'Saída de fone (P2)', kind: 'jack' },
];

/**
 * Som simulado: TV e saída P2 sempre presentes, mais uma saída para cada fone ou caixa Bluetooth
 * conectado (no Bluetooth simulado, parear o JBL cria a saída dele; esquecer tira).
 * Nada aqui mexe no som do computador.
 */
export class MockAudioBackend extends AudioBackend {
  readonly name = 'mock' as const;
  private bluetooth: AudioOutput[] = [];
  private current = 'mock-hdmi';
  private chosen = false;
  private volumes = new Map<string, number>([
    ['mock-hdmi', 60],
    ['mock-jack', 60],
  ]);

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  snapshot(): AudioSnapshot {
    return { outputs: this.outputs(), current: this.current, volume: this.volumes.get(this.current) ?? 50, chosen: this.chosen };
  }

  async setOutput(id: string): Promise<void> {
    if (!this.outputs().some((o) => o.id === id)) throw new AudioError('Essa saída de som não está mais disponível.');
    this.current = id;
    this.chosen = true;
    this.emit('changed');
  }

  async setVolume(volume: number): Promise<void> {
    this.volumes.set(this.current, volume);
    this.emit('changed');
  }

  bluetoothChanged(devices: BluetoothDevice[]): void {
    const next: AudioOutput[] = devices
      .filter((d) => d.kind === 'audio' && d.paired && d.connected)
      .map((d) => ({ id: `mock-bt-${d.address}`, name: d.name, kind: 'bluetooth', address: d.address }));
    if (JSON.stringify(next) === JSON.stringify(this.bluetooth)) return;
    this.bluetooth = next;
    for (const o of next) if (!this.volumes.has(o.id)) this.volumes.set(o.id, 40);
    // Como o PipeWire: a saída em uso sumiu, ele cai para a TV.
    if (!this.outputs().some((o) => o.id === this.current)) this.current = 'mock-hdmi';
    this.emit('changed');
  }

  private outputs(): AudioOutput[] {
    return [...FIXED, ...this.bluetooth];
  }
}
