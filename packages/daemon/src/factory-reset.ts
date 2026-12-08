import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BluetoothController } from './bluetooth/controller.js';
import type { Reloadable } from './backup.js';
import type { WifiController } from './wifi/controller.js';

/** O que o daemon pede ao confirmar (evita um pedido acidental à API). */
export const RESET_CONFIRMATION = 'apagar-tudo';
/** Tempo para a TV mostrar "Apagando…" antes de o serviço fechar a tela. */
const SHOW_SCREEN_MS = 800;

export class ResetError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

export interface FactoryResetOptions {
  /** No console: o serviço que apaga (root). */
  unitFile: string;
  systemctl: string[];
  /** Rodando como serviço do systemd (o console de verdade)? */
  underSystemd: boolean;
  /** No PC (simulado): o que apagar. */
  local: { dirs: string[]; files: string[] };
}

export interface FactoryResetEvents {
  /** Começou: a TV mostra "Apagando…" (simulated = no PC, a tela recarrega sozinha). */
  started: [simulated: boolean];
  error: [message: string];
}

/**
 * Restaurar padrão de fábrica: apaga os dados de quem usa o console (perfis, saves, capturas, Wi-Fi,
 * aparelhos pareados, ajustes) e deixa o console como novo. A versão do sistema e o acesso de
 * administrador ficam.
 *
 * - No console: quem apaga é o playzin-reset.service (root, scripts/pi/files/factory-reset.sh),
 *   que também reinicia o Pi. O daemon só pede (permissão no polkit, só para iniciar esse serviço).
 * - No PC (npm start): apaga os dados de teste do próprio daemon, esquece os aparelhos e redes
 *   simulados e recarrega tudo; a tela limpa o que guarda e recarrega.
 */
export class FactoryReset extends EventEmitter<FactoryResetEvents> {
  private running = false;

  constructor(
    private readonly options: FactoryResetOptions,
    private readonly parts: { stores: Reloadable[]; bluetooth: BluetoothController; wifi: WifiController },
    private readonly log: { info: (m: string) => void; warn: (m: string) => void },
  ) {
    super();
  }

  /** Confere e começa. O resultado vai pelos eventos (no console, o Pi reinicia). */
  async request(confirmation: unknown): Promise<void> {
    if (confirmation !== RESET_CONFIRMATION) throw new ResetError('Confirmação inválida.', 400);
    if (this.running) throw new ResetError('Já estou apagando.');
    const hasService = await fs
      .access(this.options.unitFile)
      .then(() => true)
      .catch(() => false);
    if (this.options.underSystemd && !hasService) {
      throw new ResetError('Este console precisa de uma atualização do sistema para restaurar o padrão de fábrica.');
    }
    this.running = true;
    this.log.info('[reset] restaurar padrão de fábrica: começando');
    if (hasService) {
      this.emit('started', false);
      setTimeout(() => void this.runService(), SHOW_SCREEN_MS);
    } else {
      void this.runLocal();
    }
  }

  private async runService(): Promise<void> {
    const [cmd, ...args] = this.options.systemctl;
    execFile(cmd!, [...args, 'start', '--no-block', '--no-ask-password', 'playzin-reset.service'], { timeout: 30_000 }, (err, _out, stderr) => {
      if (!err) return; // o serviço para o daemon e reinicia o Pi
      this.running = false;
      const text = String(stderr || err.message).trim();
      this.log.warn(`[reset] não consegui iniciar o serviço: ${text}`);
      this.emit(
        'error',
        /not authorized|access denied|interactive authentication/i.test(text)
          ? 'O console não tem permissão para restaurar o padrão de fábrica (falta a atualização do sistema).'
          : `Não consegui restaurar o padrão de fábrica: ${text.slice(0, 200)}`,
      );
    });
  }

  /** No PC: apaga os dados de teste e recarrega (o mesmo resultado, sem reiniciar o computador). */
  private async runLocal(): Promise<void> {
    try {
      for (const dir of this.options.local.dirs) {
        await fs.rm(dir, { recursive: true, force: true });
        await fs.mkdir(dir, { recursive: true });
      }
      // O arquivo e as cópias dele (profiles.json.bak, temporários): sem a cópia de segurança apagada,
      // os perfis voltariam ao recarregar.
      for (const file of this.options.local.files) {
        const dir = path.dirname(file);
        const base = path.basename(file);
        const siblings = await fs.readdir(dir).catch(() => [] as string[]);
        for (const name of siblings) {
          if (name === base || name.startsWith(`${base}.`)) await fs.rm(path.join(dir, name), { force: true });
        }
      }
      const { bluetooth, wifi, stores } = this.parts;
      for (const d of bluetooth.state().devices.filter((x) => x.paired)) {
        await bluetooth.forget(d.address).catch(() => undefined);
      }
      for (const ssid of wifi.knownNetworks()) await wifi.forget(ssid).catch(() => undefined);
      for (const store of stores) await store.reload();
      this.log.info('[reset] dados apagados (simulado no PC)');
      this.emit('started', true);
    } catch (err) {
      this.log.warn(`[reset] ${(err as Error).message}`);
      this.emit('error', `Não consegui apagar tudo: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
