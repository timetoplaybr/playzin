import { EventEmitter } from 'node:events';
import type { AudioOutput, BluetoothDevice } from '@playzin/shared';

/** O som como o backend enxerga agora. */
export interface AudioSnapshot {
  outputs: AudioOutput[];
  /** id da saída em uso (null = nenhuma). */
  current: string | null;
  /** Volume da saída em uso, 0–100. */
  volume: number;
  /**
   * Alguém já escolheu uma saída (pela tela, ou o console ao trocar para um fone)? Enquanto não,
   * quem escolhe é o sistema de som, que às vezes prefere a saída de fone (P2) à TV.
   */
  chosen: boolean;
}

export interface AudioBackendEvents {
  changed: [];
  error: [error: Error];
}

/**
 * Quem fala com o som de verdade. Implementações:
 * - PipewireBackend: Raspberry Pi, pelos comandos do PipeWire (pw-dump e wpctl)
 * - MockAudioBackend: som simulado, para testar as telas no PC
 */
export abstract class AudioBackend extends EventEmitter<AudioBackendEvents> {
  abstract readonly name: 'pipewire' | 'mock';
  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;
  /** null = o sistema de som não respondeu (ainda subindo, ou parou). */
  abstract snapshot(): AudioSnapshot | null;
  abstract setOutput(id: string): Promise<void>;
  /** Volume da saída em uso, 0–100. */
  abstract setVolume(volume: number): Promise<void>;
  /**
   * A lista do Bluetooth mudou. O simulado cria uma saída para cada fone conectado; o PipeWire
   * olha de novo logo (a saída do fone aparece um pouco depois de ele conectar).
   */
  bluetoothChanged(_devices: BluetoothDevice[]): void {}
}

/** Erro com mensagem pronta para mostrar na TV. */
export class AudioError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
