import type { Action } from '@playzin/sdk';
import { icons } from './icons';
import type { Sounds } from './sounds';

/** Tempo segurando A (ou o botão do mouse) para apagar tudo. */
const HOLD_MS = 3000;

interface Deps {
  sounds: Sounds;
  host(): HTMLElement;
  toast(text: string, kind?: 'info' | 'error'): void;
  hintsChanged(): void;
}

export interface ResetInput {
  justPressed(action: Action): boolean;
  isDown(action: Action): boolean;
}

/**
 * Configurações → Restaurar padrão de fábrica. Mostra o que vai ser apagado e o que continua, e só
 * apaga com A segurado por 3 segundos (um aperto sem querer nunca apaga nada). O A que abriu esta
 * tela não conta: é preciso soltar e segurar de novo.
 *
 * Quem apaga é o daemon (no console, um serviço do sistema, que reinicia o Pi no fim). Quando ele
 * começa, a TV mostra "Apagando…" (PowerScreen.resetting).
 */
export class ResetPanel {
  private holdStart: number | null = null;
  /** Só conta depois de o A ser solto uma vez (o A que abriu a tela ainda pode estar apertado). */
  private armed = false;
  private sent = false;
  private pointerRaf: number | undefined;

  constructor(private readonly deps: Deps) {}

  open(): void {
    this.holdStart = null;
    this.armed = false;
    this.sent = false;
  }

  close(): void {
    this.stopPointer();
    this.holdStart = null;
  }

  handleInput(input: ResetInput): 'close' | void {
    if (this.sent) return;
    if (input.justPressed('back')) return 'close';
    const down = input.isDown('confirm');
    if (!down) {
      this.armed = true;
      if (this.holdStart !== null) this.cancelHold();
      return;
    }
    if (this.armed) this.holding();
  }

  hints(hint: (glyph: string, label: string) => string): string {
    return hint('A', 'Segure para apagar') + hint('B', 'Voltar');
  }

  render(): void {
    const host = this.deps.host();
    host.innerHTML = `
      <h2>${icons.trash} Restaurar padrão de fábrica</h2>
      <p class="muted">O console volta como novo, pronto para outra pessoa: a abertura, a criação do primeiro
        perfil e a escolha do Wi-Fi aparecem de novo.</p>
      <div class="reset-cols">
        <div>
          <h3 class="section-title">Vai ser apagado</h3>
          <ul class="reset-list gone">
            <li>Perfis, saves e conquistas</li>
            <li>Tempo de jogo e capturas de tela</li>
            <li>Redes Wi-Fi salvas (com as senhas)</li>
            <li>Controles, fones e teclados pareados</li>
            <li>Ajustes: protetor de tela, botões, volume</li>
          </ul>
        </div>
        <div>
          <h3 class="section-title">Continua</h3>
          <ul class="reset-list kept">
            <li>A versão do sistema</li>
            <li>Os jogos nos pendrives</li>
            <li>Os backups feitos em pendrive</li>
          </ul>
        </div>
      </div>
      <p class="reset-tip">Quer guardar algo? Antes, faça um <b>Backup no pendrive</b> (em Configurações).</p>
      <button class="reset-hold" type="button">
        <span class="reset-fill"></span>
        <span class="reset-label">Segure A para apagar tudo</span>
      </button>`;
    const button = host.querySelector<HTMLButtonElement>('.reset-hold')!;
    // Mouse (opcional): segurar o botão faz o mesmo que segurar A.
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.startPointer();
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
      button.addEventListener(type, () => {
        this.stopPointer();
        if (this.holdStart !== null && !this.sent) this.cancelHold();
      });
    }
    this.deps.hintsChanged();
  }

  private holding(): void {
    const now = performance.now();
    if (this.holdStart === null) {
      this.holdStart = now;
      this.deps.sounds.select();
      this.setLabel('Continue segurando…');
    }
    const progress = Math.min(1, (now - this.holdStart) / HOLD_MS);
    this.setProgress(progress);
    if (progress >= 1) void this.confirm();
  }

  private cancelHold(): void {
    this.holdStart = null;
    this.setProgress(0);
    this.setLabel('Segure A para apagar tudo');
  }

  private startPointer(): void {
    if (this.sent) return;
    this.stopPointer();
    const tick = () => {
      this.holding();
      if (!this.sent) this.pointerRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  private stopPointer(): void {
    if (this.pointerRaf !== undefined) cancelAnimationFrame(this.pointerRaf);
    this.pointerRaf = undefined;
  }

  private setProgress(p: number): void {
    const fill = this.deps.host().querySelector<HTMLElement>('.reset-fill');
    if (fill) fill.style.transform = `scaleX(${p})`;
  }

  private setLabel(text: string): void {
    const label = this.deps.host().querySelector<HTMLElement>('.reset-label');
    if (label) label.textContent = text;
  }

  private async confirm(): Promise<void> {
    if (this.sent) return;
    this.sent = true;
    this.stopPointer();
    this.setLabel('Apagando…');
    try {
      const res = await fetch('/api/factory-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'apagar-tudo' }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `erro ${res.status}`);
      }
      // A tela de "Apagando…" chega pelo WebSocket (factory-reset).
    } catch (err) {
      this.sent = false;
      this.armed = false;
      this.cancelHold();
      this.deps.sounds.error();
      this.deps.toast((err as Error).message || 'Não foi possível falar com o console', 'error');
    }
  }
}
