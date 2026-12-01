import { VOLUME_STEP, type AudioOutput, type AudioState } from '@playzin/shared';
import type { ConsoleStore } from './store';

/** Por quanto tempo o volume mexido na tela vale mais que o que o daemon manda de volta. */
const LOCAL_WINS_MS = 800;

/**
 * Volume e saída do som (Configurações e menu rápido). A tela muda na hora; o pedido vai para o
 * daemon em seguida, um por vez (segurar a seta não enfileira dezenas de pedidos).
 */
export class AudioControl {
  private pendingVolume: number | null = null;
  private sending = false;
  private touchedAt = 0;

  constructor(
    private readonly store: ConsoleStore,
    private readonly onError: (message: string) => void,
  ) {}

  get state(): AudioState | null {
    return this.store.get().audio;
  }

  /** Dá para mexer no som agora? */
  get ready(): boolean {
    const s = this.state;
    return Boolean(s?.available && s.current);
  }

  get output(): AudioOutput | null {
    const s = this.state;
    return s?.outputs.find((o) => o.id === s.current) ?? null;
  }

  /** Estado novo do daemon. Logo depois de mexer no volume, o da tela vale (o do daemon pode estar atrasado). */
  receive(state: AudioState): AudioState {
    const local = this.state;
    if (local && Date.now() - this.touchedAt < LOCAL_WINS_MS && local.current === state.current) {
      return { ...state, volume: local.volume };
    }
    return state;
  }

  /** Um passo para cima (1) ou para baixo (-1). false = já estava no limite (ou sem som). */
  step(direction: -1 | 1): boolean {
    const s = this.state;
    if (!s?.available || !s.current) return false;
    const next = Math.max(0, Math.min(100, Math.round((s.volume + direction * VOLUME_STEP) / VOLUME_STEP) * VOLUME_STEP));
    if (next === s.volume) return false;
    this.touchedAt = Date.now();
    this.store.update({ audio: { ...s, volume: next } });
    this.pendingVolume = next;
    void this.flush();
    return true;
  }

  /** Próxima saída da lista (1) ou a anterior (-1). Devolve a nova, ou null se não mudou. */
  cycleOutput(direction: -1 | 1): AudioOutput | null {
    const s = this.state;
    if (!s?.available || s.outputs.length < 2) return null;
    const index = s.outputs.findIndex((o) => o.id === s.current);
    const next = s.outputs[Math.max(0, Math.min(s.outputs.length - 1, index + direction))];
    if (!next || next.id === s.current) return null;
    void this.setOutput(next.id);
    return next;
  }

  async setOutput(id: string): Promise<void> {
    const s = this.state;
    if (s) this.store.update({ audio: { ...s, current: id } });
    try {
      const fresh = await post('/api/audio/output', { id });
      this.store.update({ audio: fresh });
    } catch (err) {
      this.onError((err as Error).message);
      if (s) this.store.update({ audio: s });
    }
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.pendingVolume !== null) {
        const volume = this.pendingVolume;
        this.pendingVolume = null;
        await post('/api/audio/volume', { volume }).catch((err: Error) => this.onError(err.message));
      }
    } finally {
      this.sending = false;
    }
  }
}

/** Barra de volume com a porcentagem (Configurações e menu rápido). */
export function volumeBar(volume: number): string {
  return `<span class="volume-bar" aria-hidden="true"><span style="width:${volume}%"></span></span><b class="volume-num">${volume}%</b>`;
}

async function post(url: string, body: unknown): Promise<AudioState> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as AudioState & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Não consegui mudar o som (${res.status})`);
  return data;
}
