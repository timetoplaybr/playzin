import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AudioOutput, AudioOutputKind } from '@playzin/shared';
import { AudioBackend, AudioError, type AudioSnapshot } from './types.js';

/** De quanto em quanto tempo o console olha o som (fone que liga/desliga, volume mudado no fone). */
const POLL_MS = 2000;

/**
 * Som no Raspberry Pi pelo PipeWire (instalado pelo setup.sh, rodando como serviço do usuário
 * playzin, o mesmo do daemon e do Chromium). Lê tudo com `pw-dump` e muda com `wpctl`.
 *
 * O PipeWire também é quem toca o som nos fones Bluetooth: com ele rodando, o BlueZ consegue
 * conectar o perfil de áudio (A2DP) e o fone vira uma saída de som como a TV.
 */
export class PipewireBackend extends AudioBackend {
  readonly name = 'pipewire' as const;
  private snap: AudioSnapshot | null = null;
  /** Saída → número do nó no PipeWire (o wpctl trabalha com o número, que muda a cada conexão). */
  private nodeIds = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;
  private soon: NodeJS.Timeout[] = [];
  private polling: Promise<void> | null = null;
  private failing = false;

  /** O PipeWire está instalado? (Se ele ainda não subiu, o console espera: a lista vem depois.) */
  static isAvailable(): boolean {
    if (process.platform !== 'linux') return false;
    return Boolean(which('wpctl') && which('pw-dump'));
  }

  async start(): Promise<void> {
    await this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    for (const t of this.soon) clearTimeout(t);
  }

  snapshot(): AudioSnapshot | null {
    return this.snap;
  }

  async setOutput(id: string): Promise<void> {
    const node = this.nodeIds.get(id);
    if (node === undefined) throw new AudioError('Essa saída de som não está mais disponível.');
    await this.wpctl(['set-default', String(node)]);
    await this.poll();
  }

  async setVolume(volume: number): Promise<void> {
    const id = this.snap?.current;
    const node = id ? this.nodeIds.get(id) : undefined;
    if (node === undefined) throw new AudioError('Nenhuma saída de som em uso.');
    await this.wpctl(['set-volume', String(node), (volume / 100).toFixed(2)]);
    if (volume > 0) await this.wpctl(['set-mute', String(node), '0']).catch(() => undefined);
    await this.poll();
  }

  bluetoothChanged(): void {
    // A saída do fone aparece um pouco depois de o Bluetooth dizer "conectado".
    for (const t of this.soon) clearTimeout(t);
    this.soon = [500, 1500, 3500].map((ms) => setTimeout(() => void this.poll(), ms));
  }

  private poll(): Promise<void> {
    // Uma leitura por vez: pedidos que chegam durante a leitura esperam por ela.
    this.polling ??= this.read().finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  private async read(): Promise<void> {
    let next: AudioSnapshot | null;
    try {
      next = await this.readSnapshot();
      this.failing = false;
    } catch (err) {
      if (!this.failing) this.emit('error', new Error(`PipeWire não respondeu: ${(err as Error).message}`));
      this.failing = true;
      next = null;
    }
    if (JSON.stringify(next) === JSON.stringify(this.snap)) return;
    this.snap = next;
    this.emit('changed');
  }

  private async readSnapshot(): Promise<AudioSnapshot> {
    const objects = JSON.parse(await run('pw-dump', [], 8000)) as PwObject[];
    let defaultSink: string | null = null;
    let chosen = false;
    const sinks: { id: number; props: Record<string, unknown> }[] = [];
    for (const obj of objects) {
      const props = obj.info?.props ?? obj.props ?? {};
      if (obj.type === 'PipeWire:Interface:Node' && props['media.class'] === 'Audio/Sink') sinks.push({ id: obj.id, props });
      if (obj.type === 'PipeWire:Interface:Metadata' && props['metadata.name'] === 'default') {
        for (const entry of obj.metadata ?? []) {
          // "configured" = a escolha de alguém (wpctl set-default), que o WirePlumber guarda entre boots.
          if (entry.key === 'default.configured.audio.sink') chosen = true;
          if (entry.key !== 'default.audio.sink') continue;
          const value = typeof entry.value === 'string' ? safeJson(entry.value) : entry.value;
          if (value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string') {
            defaultSink = (value as { name: string }).name;
          }
        }
      }
    }

    this.nodeIds.clear();
    const outputs: (AudioOutput & { port?: number })[] = [];
    for (const sink of sinks) {
      const output = describe(sink.props);
      if (!output) continue;
      // HDMI sem TV ligada nele (o Pi 4 tem duas portas): não aparece, a não ser que esteja em uso.
      if (output.kind === 'hdmi' && output.port !== undefined && output.id !== defaultSink && hdmiStatus(output.port) === 'disconnected') {
        continue;
      }
      this.nodeIds.set(output.id, sink.id);
      outputs.push(output);
    }
    // Duas TVs/monitores ligados: "TV (HDMI 1)" e "TV (HDMI 2)".
    const hdmis = outputs.filter((o) => o.kind === 'hdmi');
    if (hdmis.length > 1) for (const o of hdmis) if (o.port !== undefined) o.name = `TV (HDMI ${o.port})`;
    outputs.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name));

    const current = defaultSink && this.nodeIds.has(defaultSink) ? defaultSink : null;
    let volume = 0;
    if (current) {
      const text = await this.wpctl(['get-volume', String(this.nodeIds.get(current))]).catch(() => '');
      const match = /Volume:\s*([\d.]+)/.exec(text);
      if (match) volume = Math.round(Number(match[1]) * 100);
    }
    return { outputs: outputs.map(({ port: _p, ...o }) => o), current, volume: Math.max(0, Math.min(100, volume)), chosen };
  }

  private wpctl(args: string[]): Promise<string> {
    return run('wpctl', args, 5000);
  }
}

interface PwObject {
  id: number;
  type: string;
  info?: { props?: Record<string, unknown> };
  props?: Record<string, unknown>;
  metadata?: { key: string; value: unknown }[];
}

const KIND_ORDER: Record<AudioOutputKind, number> = { hdmi: 0, jack: 1, bluetooth: 2, other: 3 };

/** Uma saída do PipeWire → nome e tipo para a TV. */
function describe(props: Record<string, unknown>): (AudioOutput & { port?: number }) | null {
  const id = str(props['node.name']);
  if (!id) return null;
  const description = str(props['node.description']) || str(props['device.description']);
  if (str(props['device.api']) === 'bluez5') {
    const address = str(props['api.bluez5.address']).toUpperCase() || undefined;
    return { id, name: description || 'Fone Bluetooth', kind: 'bluetooth', address };
  }
  const card = str(props['alsa.card_name']) || str(props['alsa.long_card_name']);
  const text = `${id} ${card} ${description}`.toLowerCase();
  if (/hdmi/.test(text)) {
    const n = /hdmi-?(\d)/i.exec(card) ?? /hdmi-?(\d)/i.exec(id);
    return { id, name: 'TV (HDMI)', kind: 'hdmi', port: n ? Number(n[1]) + 1 : undefined };
  }
  if (/headphones|bcm2835|analog/.test(text)) return { id, name: 'Saída de fone (P2)', kind: 'jack' };
  if (/dummy|null/.test(text)) return null; // "saída falsa" do PipeWire quando não há placa de som
  return { id, name: description || id, kind: 'other' };
}

/** "connected" / "disconnected" da porta HDMI n (1 ou 2), ou null se não der para saber. */
function hdmiStatus(port: number): string | null {
  try {
    const dir = '/sys/class/drm';
    const entry = fs.readdirSync(dir).find((name) => name.endsWith(`-HDMI-A-${port}`));
    return entry ? fs.readFileSync(path.join(dir, entry, 'status'), 'utf8').trim() : null;
  } catch {
    return null;
  }
}

function run(cmd: string, args: string[], timeout: number): Promise<string> {
  // O daemon roda como serviço do sistema (sem sessão de login): o PipeWire do usuário fica em /run/user/<uid>.
  const env = { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}` };
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env, timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n')[0]));
      else resolve(stdout);
    });
  });
}

function which(cmd: string): string | null {
  for (const dir of (process.env.PATH ?? '/usr/bin:/bin').split(':')) {
    const file = path.join(dir, cmd);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch {
      /* próxima pasta */
    }
  }
  return null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
