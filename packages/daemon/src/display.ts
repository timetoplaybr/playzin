import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { DISPLAY_CONFIRM_MS, DISPLAY_PRESETS, type DisplayResolution, type DisplayState } from '@playzin/shared';

/**
 * Resolução da TV (Configurações → Resolução da tela).
 *
 * O padrão continua o de sempre: o cage abre a tela na resolução máxima da TV (o modo "preferido"
 * que ela informa). Numa TV 4K, isso é muito pixel para o Raspberry Pi desenhar, e os jogos ficam
 * lentos; aqui dá para escolher uma resolução menor (a TV amplia a imagem).
 *
 * - Quais resoluções: só as da lista DISPLAY_PRESETS que a TV conectada aceita (a lista de modos
 *   que ela mesma informa) e que são menores que a máxima. Nunca uma maior do que a saída aguenta.
 * - Trocar: na hora, pelo wlr-randr (o cage aceita mudanças de tela por ele). A tela da TV pisca
 *   e volta na resolução nova.
 * - Confirmar: a resolução nova só fica se alguém confirmar na TV em DISPLAY_CONFIRM_MS. Se a TV
 *   ficar sem imagem, ninguém confirma e a anterior volta sozinha.
 * - Guardar: a escolha confirmada vai para um arquivo (display-mode, ao lado da pasta de saves) que
 *   o kiosk.sh lê ao abrir a tela, antes do Chromium. Sem o arquivo, a máxima (o padrão). Se a TV
 *   for outra e não aceitar a resolução guardada, o kiosk.sh também fica na máxima.
 */

/** Um modo que a TV aceita, como o wlr-randr informa. */
export interface OutputMode {
  width: number;
  height: number;
  /** Hz, como número (60). */
  refresh: number;
  /** Hz exatamente como o wlr-randr escreveu ("59.940002"): é assim que ele aceita de volta. */
  refreshText: string;
  preferred: boolean;
  current: boolean;
}

export interface OutputInfo {
  name: string;
  enabled: boolean;
  modes: OutputMode[];
}

export interface DisplayBackend {
  readonly name: 'wlr-randr' | 'mock';
  /** Saídas de vídeo conectadas. Erro = a tela ainda não abriu, ou o sistema não deixa trocar. */
  outputs(): Promise<OutputInfo[]>;
  setMode(output: string, mode: OutputMode): Promise<void>;
}

export class DisplayError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

/**
 * Lê a saída de texto do wlr-randr:
 *
 *   HDMI-A-1 "Samsung Electric Company SAMSUNG (HDMI-A-1)"
 *     Enabled: yes
 *     Modes:
 *       3840x2160 px, 30.000000 Hz (preferred, current)
 *       1920x1080 px, 60.000000 Hz
 */
export function parseWlrRandr(text: string): OutputInfo[] {
  const outputs: OutputInfo[] = [];
  let out: OutputInfo | null = null;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      out = { name: line.split(/\s/)[0]!, enabled: true, modes: [] };
      outputs.push(out);
      continue;
    }
    if (!out) continue;
    const enabled = /^\s+Enabled:\s*(\w+)/.exec(line);
    if (enabled) out.enabled = enabled[1] === 'yes';
    const mode = /^\s+(\d+)x(\d+) px, ([\d.]+) Hz(?: \(([^)]*)\))?/.exec(line);
    if (mode) {
      const flags = mode[4] ?? '';
      out.modes.push({
        width: Number(mode[1]),
        height: Number(mode[2]),
        refresh: Number(mode[3]),
        refreshText: mode[3]!,
        preferred: /\bpreferred\b/.test(flags),
        current: /\bcurrent\b/.test(flags),
      });
    }
  }
  return outputs;
}

/** A resolução "Automática": a preferida da TV (a que o cage usa sozinho) ou, sem ela, a maior. */
export function nativeMode(modes: OutputMode[]): OutputMode | null {
  const preferred = modes.find((m) => m.preferred);
  if (preferred) return preferred;
  return [...modes].sort((a, b) => b.width * b.height - a.width * a.height || b.refresh - a.refresh)[0] ?? null;
}

/** Resoluções da lista padrão que a TV aceita e são menores que a máxima dela. */
export function availableOptions(modes: OutputMode[]): DisplayResolution[] {
  const native = nativeMode(modes);
  if (!native) return [];
  return DISPLAY_PRESETS.filter(
    (p) =>
      p.width <= native.width &&
      p.height <= native.height &&
      p.width * p.height < native.width * native.height &&
      modes.some((m) => m.width === p.width && m.height === p.height),
  ).map((p) => ({ id: resolutionId(p.width, p.height), width: p.width, height: p.height, label: p.label }));
}

/**
 * Entre os modos com esse tamanho, a taxa mais perto de 60 Hz sem passar dela (mais quadros por
 * segundo é mais trabalho para o Pi; menos que 60 deixa o jogo travado).
 */
export function pickMode(modes: OutputMode[], width: number, height: number): OutputMode | null {
  const same = modes.filter((m) => m.width === width && m.height === height);
  const upTo60 = same.filter((m) => m.refresh <= 60.5).sort((a, b) => b.refresh - a.refresh);
  return upTo60[0] ?? same.sort((a, b) => a.refresh - b.refresh)[0] ?? null;
}

export function resolutionId(width: number, height: number): string {
  return `${width}x${height}`;
}

// ---------------------------------------------------------------- backends

/**
 * Raspberry Pi: wlr-randr, falando com o cage pelo protocolo de configuração de telas do Wayland.
 * O daemon roda com o mesmo usuário da tela (playzin), então alcança o Wayland dela em
 * /run/user/<uid>.
 */
export class WlrRandrBackend implements DisplayBackend {
  readonly name = 'wlr-randr' as const;

  static isAvailable(): boolean {
    return process.platform === 'linux' && which('wlr-randr') !== null;
  }

  async outputs(): Promise<OutputInfo[]> {
    return parseWlrRandr(await this.run([]));
  }

  async setMode(output: string, mode: OutputMode): Promise<void> {
    await this.run(['--output', output, '--mode', `${mode.width}x${mode.height}@${mode.refreshText}Hz`]);
  }

  private run(args: string[]): Promise<string> {
    const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;
    const display = process.env.WAYLAND_DISPLAY ?? findWaylandSocket(runtime);
    if (!display) return Promise.reject(new DisplayError('A tela ainda não abriu', 503));
    const env = { ...process.env, XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display };
    return new Promise((resolve, reject) => {
      execFile('wlr-randr', args, { env, timeout: 5000 }, (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const text = (stderr || err.message).trim().split('\n')[0] ?? '';
        reject(
          /output.management|not support/i.test(text)
            ? new DisplayError('O sistema de tela desta versão não deixa trocar a resolução', 501)
            : new DisplayError(`wlr-randr: ${text}`, 500),
        );
      });
    });
  }
}

/** O cage cria o Wayland em /run/user/<uid>/wayland-N. */
function findWaylandSocket(runtime: string): string | null {
  try {
    return (
      fs
        .readdirSync(runtime)
        .filter((name) => /^wayland-\d+$/.test(name))
        .sort()[0] ?? null
    );
  } catch {
    return null;
  }
}

/** Uma TV 4K de mentira, para testar a tela no PC (nada muda de verdade). */
export class MockDisplayBackend implements DisplayBackend {
  readonly name = 'mock' as const;
  private readonly modes: OutputMode[] = [
    [3840, 2160, 60],
    [3840, 2160, 30],
    [2560, 1440, 60],
    [1920, 1080, 120],
    [1920, 1080, 60],
    [1920, 1080, 50],
    [1280, 720, 60],
    [720, 480, 60],
  ].map(([width, height, refresh], i) => ({
    width: width!,
    height: height!,
    refresh: refresh!,
    refreshText: refresh!.toFixed(6),
    preferred: i === 0,
    current: i === 0,
  }));

  async outputs(): Promise<OutputInfo[]> {
    return [{ name: 'HDMI-A-1', enabled: true, modes: this.modes.map((m) => ({ ...m })) }];
  }

  async setMode(_output: string, mode: OutputMode): Promise<void> {
    for (const m of this.modes) m.current = m.width === mode.width && m.height === mode.height && m.refreshText === mode.refreshText;
  }
}

// ---------------------------------------------------------------- controlador

export interface DisplayControllerEvents {
  state: [state: DisplayState];
  reverted: [reason: 'timeout' | 'user'];
}

interface Pending {
  setting: string;
  mode: OutputMode;
  previous: OutputMode | null;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

export class DisplayController extends EventEmitter<DisplayControllerEvents> {
  private output: OutputInfo | null = null;
  private problem: string | undefined;
  private pending: Pending | null = null;
  private refreshing: Promise<void> | null = null;
  /** Fila: uma troca de cada vez (a TV leva alguns segundos para mudar de modo). */
  private busy = false;

  constructor(
    private readonly backend: DisplayBackend | null,
    /** Onde a escolha confirmada fica (o kiosk.sh lê no boot). */
    private readonly file: string,
    private readonly log: { info: (m: string) => void; warn: (m: string) => void },
    private readonly unavailable = 'Trocar a resolução não funciona neste console.',
    private readonly confirmMs = DISPLAY_CONFIRM_MS,
  ) {
    super();
  }

  /** O que está guardado: "auto" (sem arquivo) ou "1920x1080". */
  private saved(): { setting: string; refresh: string | null } {
    try {
      const text = fs.readFileSync(this.file, 'utf8').trim();
      const match = /^(\d+x\d+)@([\d.]+)$/.exec(text);
      if (match) return { setting: match[1]!, refresh: match[2]! };
    } catch {
      /* sem arquivo: o padrão */
    }
    return { setting: 'auto', refresh: null };
  }

  state(): DisplayState {
    const modes = this.output?.modes ?? [];
    const native = nativeMode(modes);
    const current = modes.find((m) => m.current) ?? null;
    const options = availableOptions(modes);
    const saved = this.saved().setting;
    return {
      available: Boolean(this.backend && this.output),
      backend: this.backend?.name ?? 'none',
      output: this.output?.name ?? null,
      native: native ? { width: native.width, height: native.height } : null,
      current: current ? { width: current.width, height: current.height, refresh: current.refresh } : null,
      // Guardada, mas esta TV não aceita: o kiosk.sh abriu na máxima.
      setting: options.some((o) => o.id === saved) ? saved : 'auto',
      options,
      pending: this.pending ? { setting: this.pending.setting, expiresAt: this.pending.expiresAt } : null,
      problem: this.backend ? this.problem : this.unavailable,
    };
  }

  /** Lê de novo a TV (pode ter sido trocada) e avisa a tela. */
  refresh(): Promise<void> {
    if (!this.backend) return Promise.resolve();
    this.refreshing ??= this.read().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async read(): Promise<void> {
    const before = JSON.stringify(this.state());
    try {
      const outputs = await this.backend!.outputs();
      this.output = outputs.find((o) => o.enabled && o.modes.length > 0) ?? null;
      this.problem = this.output ? undefined : 'Nenhuma TV conectada.';
    } catch (err) {
      this.output = null;
      this.problem = (err as Error).message;
    }
    if (JSON.stringify(this.state()) !== before) this.emit('state', this.state());
  }

  /** Troca a resolução na hora; ela só fica guardada depois de confirm(). */
  async choose(setting: unknown): Promise<DisplayState> {
    if (typeof setting !== 'string') throw new DisplayError('"setting" precisa ser "auto" ou uma resolução', 400);
    if (!this.backend) throw new DisplayError(this.unavailable, 501);
    if (this.pending) throw new DisplayError('Confirme ou desfaça a troca de resolução anterior primeiro');
    if (this.busy) throw new DisplayError('A tela ainda está trocando de resolução');
    this.busy = true;
    try {
      await this.refresh();
      const output = this.output;
      if (!output) throw new DisplayError(this.problem ?? 'Nenhuma TV conectada.');
      const option = availableOptions(output.modes).find((o) => o.id === setting);
      // Nunca uma resolução fora da lista: maior que a TV, ou que ela não aceita.
      if (setting !== 'auto' && !option) throw new DisplayError('Esta TV não aceita essa resolução', 400);
      const target = option ? pickMode(output.modes, option.width, option.height) : nativeMode(output.modes);
      if (!target) throw new DisplayError('Esta TV não aceita essa resolução', 400);
      const previous = output.modes.find((m) => m.current) ?? null;

      if (previous && sameMode(previous, target)) {
        // Já está nela (ex.: escolheu 4K numa TV que abriu em 4K): só guarda.
        this.persist(setting, target);
        this.emit('state', this.state());
        return this.state();
      }

      this.log.info(`[tela] ${output.name}: ${describe(previous)} → ${describe(target)} (esperando confirmação)`);
      await this.backend.setMode(output.name, target);
      const expiresAt = Date.now() + this.confirmMs;
      this.pending = { setting, mode: target, previous, expiresAt, timer: setTimeout(() => void this.revert('timeout'), this.confirmMs) };
      await this.read();
      this.emit('state', this.state());
      return this.state();
    } finally {
      this.busy = false;
    }
  }

  /** A pessoa viu a imagem na resolução nova e quer manter. */
  confirm(): DisplayState {
    const pending = this.pending;
    if (!pending) throw new DisplayError('Nenhuma troca de resolução esperando confirmação');
    clearTimeout(pending.timer);
    this.pending = null;
    this.persist(pending.setting, pending.mode);
    this.log.info(`[tela] resolução confirmada: ${pending.setting === 'auto' ? 'automática' : describe(pending.mode)}`);
    this.emit('state', this.state());
    return this.state();
  }

  /** Volta para a resolução de antes (ninguém confirmou a tempo, ou a pessoa desfez). */
  async revert(reason: 'timeout' | 'user'): Promise<DisplayState> {
    const pending = this.pending;
    if (!pending) {
      if (reason === 'user') throw new DisplayError('Nenhuma troca de resolução esperando confirmação');
      return this.state();
    }
    clearTimeout(pending.timer);
    this.pending = null;
    this.log.info(`[tela] voltando para ${describe(pending.previous)} (${reason === 'timeout' ? 'ninguém confirmou' : 'desfeito na TV'})`);
    try {
      if (pending.previous && this.output) await this.backend!.setMode(this.output.name, pending.previous);
    } catch (err) {
      this.log.warn(`[tela] não consegui voltar a resolução: ${(err as Error).message}`);
    }
    await this.read();
    this.emit('state', this.state());
    this.emit('reverted', reason);
    return this.state();
  }

  private persist(setting: string, mode: OutputMode): void {
    try {
      if (setting === 'auto') {
        fs.rmSync(this.file, { force: true });
      } else {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, `${mode.width}x${mode.height}@${mode.refreshText}\n`);
        fs.renameSync(tmp, this.file);
      }
    } catch (err) {
      this.log.warn(`[tela] não consegui guardar a resolução: ${(err as Error).message}`);
      throw new DisplayError('Não foi possível guardar a resolução', 500);
    }
  }

  stop(): void {
    if (this.pending) clearTimeout(this.pending.timer);
  }
}

function sameMode(a: OutputMode, b: OutputMode): boolean {
  return a.width === b.width && a.height === b.height && a.refreshText === b.refreshText;
}

function describe(mode: OutputMode | null): string {
  return mode ? `${mode.width}x${mode.height}@${Math.round(mode.refresh)}Hz` : '?';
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
