import { EventEmitter } from 'node:events';
import type { AudioOutput, AudioState, BluetoothDevice } from '@playzin/shared';
import { AudioError, type AudioBackend, type AudioSnapshot } from './types.js';

export interface AudioControllerEvents {
  state: [state: AudioState];
  /** O som trocou de saída sozinho. `from`: o fone que saiu (quando reason = disconnected). */
  switched: [output: AudioOutput, reason: 'connected' | 'disconnected', from?: string];
}

/**
 * Regras do console em cima do backend de som:
 * - um fone ou caixa Bluetooth que conecta vira a saída do som na hora;
 * - quando ele desconecta, o som volta para onde estava antes (normalmente a TV);
 * - a TV fica sabendo (aviso "o som voltou para a TV"), para ninguém ficar sem som sem entender;
 * - enquanto ninguém escolheu uma saída, o som vai para a TV (o sistema de som, sozinho, às vezes
 *   prefere a saída de fone P2 do Raspberry Pi, e aí a TV fica muda).
 */
export class AudioController extends EventEmitter<AudioControllerEvents> {
  private known = new Map<string, AudioOutput>();
  private current: string | null = null;
  /** Saída em uso antes de um fone Bluetooth entrar (para onde o som volta quando ele sai). */
  private beforeBluetooth: string | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** Já tentou pôr o som na TV (quando ninguém escolheu)? Uma vez só, para não insistir se falhar. */
  private triedTv = false;
  private stateTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly backend: AudioBackend | null,
    private readonly log: { info: (m: string) => void; warn: (m: string) => void },
    /** Por que não há controle de som (quando backend = null). */
    private readonly missing = 'Este console não controla o som.',
  ) {
    super();
    backend?.on('changed', () => {
      this.chain = this.chain.then(() => this.onChanged()).catch((err) => log.warn(`[som] ${(err as Error).message}`));
    });
    backend?.on('error', (err) => log.warn(`[som] ${err.message}`));
  }

  get available(): boolean {
    return this.backend !== null;
  }

  async start(): Promise<void> {
    await this.backend?.start();
  }

  async stop(): Promise<void> {
    clearTimeout(this.stateTimer);
    await this.backend?.stop();
  }

  state(): AudioState {
    if (!this.backend) return { available: false, backend: 'none', outputs: [], current: null, volume: 0, problem: this.missing };
    const snap = this.backend.snapshot();
    if (!snap) {
      return {
        available: false,
        backend: this.backend.name,
        outputs: [],
        current: null,
        volume: 0,
        problem: 'O sistema de som não está respondendo (ele sobe junto com a tela; espere um pouco).',
      };
    }
    return { available: true, backend: this.backend.name, outputs: snap.outputs, current: snap.current, volume: snap.volume };
  }

  /** O Bluetooth mudou (o daemon repassa a lista de aparelhos). */
  bluetoothChanged(devices: BluetoothDevice[]): void {
    this.backend?.bluetoothChanged(devices);
  }

  async setOutput(id: string): Promise<void> {
    const snap = this.require();
    const output = snap.outputs.find((o) => o.id === id);
    if (!output) throw new AudioError('Essa saída de som não está mais disponível.');
    // Escolher outra saída à mão com o fone ainda conectado: é para lá que o som volta depois.
    if (output.kind !== 'bluetooth') this.beforeBluetooth = id;
    await this.backend!.setOutput(id);
    this.scheduleState();
  }

  async setVolume(volume: number): Promise<void> {
    this.require();
    if (!Number.isFinite(volume)) throw new AudioError('Volume inválido.', 400);
    await this.backend!.setVolume(Math.max(0, Math.min(100, Math.round(volume))));
    this.scheduleState();
  }

  private require(): AudioSnapshot {
    if (!this.backend) throw new AudioError(this.missing);
    const snap = this.backend.snapshot();
    if (!snap) throw new AudioError('O sistema de som não está respondendo.');
    return snap;
  }

  /** Compara com a lista anterior: fone novo vira a saída; fone que saiu devolve o som. */
  private async onChanged(): Promise<void> {
    const snap = this.backend?.snapshot();
    if (!snap) {
      // O sistema de som caiu: quando voltar, a lista inteira "aparece" de novo, e isso não é um fone novo.
      this.known.clear();
      this.scheduleState();
      return;
    }
    const prev = this.known;
    const now = new Map(snap.outputs.map((o) => [o.id, o]));
    let current = snap.current;

    // Ninguém escolheu ainda: TV. (Escolher grava a escolha, então isso acontece uma vez só.)
    const tv = snap.outputs.find((o) => o.kind === 'hdmi');
    if (!snap.chosen && !this.triedTv && tv && current !== tv.id && now.get(current ?? '')?.kind !== 'bluetooth') {
      this.triedTv = true;
      this.log.info(`[som] nenhuma saída escolhida ainda: usando ${tv.name}`);
      current = await this.trySet(tv.id, current);
    }

    if (prev.size > 0) {
      const added = snap.outputs.filter((o) => o.kind === 'bluetooth' && !prev.has(o.id));
      const lost = this.current ? prev.get(this.current) : undefined;
      const newest = added.at(-1);
      if (newest) {
        if (this.current && prev.get(this.current)?.kind !== 'bluetooth') this.beforeBluetooth = this.current;
        if (current !== newest.id) current = await this.trySet(newest.id, current);
        this.log.info(`[som] fone conectado: ${newest.name}, o som vai para ele`);
        this.emit('switched', newest, 'connected');
      } else if (lost && lost.kind === 'bluetooth' && !now.has(lost.id)) {
        // O backend já pode ter escolhido outra saída sozinho; o console prefere a de antes do fone.
        const target =
          (this.beforeBluetooth && now.get(this.beforeBluetooth)) ||
          snap.outputs.find((o) => o.kind === 'hdmi') ||
          (current && now.get(current)) ||
          snap.outputs[0];
        if (target) {
          if (current !== target.id) current = await this.trySet(target.id, current);
          this.log.info(`[som] ${lost.name} desconectou, o som voltou para ${target.name}`);
          this.emit('switched', target, 'disconnected', lost.name);
        }
      }
    }

    this.known = now;
    this.current = current;
    this.scheduleState();
  }

  private async trySet(id: string, fallback: string | null): Promise<string | null> {
    try {
      await this.backend!.setOutput(id);
      return id;
    } catch (err) {
      this.log.warn(`[som] não consegui trocar a saída: ${(err as Error).message}`);
      return fallback;
    }
  }

  /** Junta várias mudanças seguidas num aviso só para a TV. */
  private scheduleState(): void {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined;
      this.emit('state', this.state());
    }, 100);
  }
}
