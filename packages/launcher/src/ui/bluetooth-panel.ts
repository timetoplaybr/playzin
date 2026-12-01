import type { BluetoothDevice, BluetoothKind, BluetoothState } from '@playzin/shared';
import type { AudioControl } from '../audio';
import type { ConsoleStore } from '../store';
import { batteryLabel } from './battery';
import { escapeHtml, forgetDevice, isGamepad, kindIcon, kindLabel, requestPair, setScan } from './bluetooth-common';
import type { PanelInput } from './controllers-panel';
import { icons } from './icons';
import type { Sounds } from './sounds';

interface Deps {
  store: ConsoleStore;
  sounds: Sounds;
  audio: AudioControl;
  toast(text: string, kind?: 'info' | 'error'): void;
  rerender(): void;
}

type Item = { type: 'add' } | { type: 'device'; device: BluetoothDevice };

/** Seções da lista de pareados, na ordem da tela. */
const SECTIONS: { title: string; kinds: BluetoothKind[] }[] = [
  { title: 'Áudio', kinds: ['audio'] },
  { title: 'Teclados e mouses', kinds: ['keyboard', 'mouse'] },
  { title: 'Outros', kinds: ['other'] },
];

/**
 * Painel "Bluetooth" (em Configurações): fones, teclados, mouses e outros aparelhos sem fio.
 * Os controles de jogo ficam na tela Controles, que cuida também da ordem dos jogadores.
 *
 *   main → "Adicionar aparelho" + pareados, por seção. A num desligado = conectar; A num fone
 *          conectado que não está tocando = o som vai para ele; X duas vezes = esquecer.
 *   scan → aparelhos por perto, menos controles (A = parear, B = voltar)
 */
export class BluetoothPanel {
  private view: 'main' | 'scan' = 'main';
  private index = 0;
  private confirmForget: string | null = null;
  private focusAddress: string | null = null;

  constructor(private readonly deps: Deps) {}

  open(): void {
    this.view = 'main';
    this.index = 0;
    this.confirmForget = null;
  }

  close(): void {
    if (this.view === 'scan') void this.scan(false);
    this.view = 'main';
  }

  /** Um aparelho (que não é controle) acabou de ser pareado: volta para a lista, com ele selecionado. */
  onPaired(device: BluetoothDevice): void {
    if (this.view !== 'scan') return;
    this.view = 'main';
    void this.scan(false);
    this.focusAddress = device.address;
  }

  // ---------------------------------------------------------------- dados

  private bt(): BluetoothState | null {
    return this.deps.store.get().bluetooth;
  }

  private paired(): BluetoothDevice[] {
    const devices = this.bt()?.devices.filter((d) => d.paired && !isGamepad(d)) ?? [];
    // Na ordem das seções, para a seleção andar na mesma ordem da tela.
    return SECTIONS.flatMap((s) => devices.filter((d) => s.kinds.includes(d.kind)));
  }

  private mainItems(): Item[] {
    if (!this.bt()?.available) return [];
    return [{ type: 'add' }, ...this.paired().map((device) => ({ type: 'device' as const, device }))];
  }

  private found(): BluetoothDevice[] {
    return this.bt()?.devices.filter((d) => !d.paired && !isGamepad(d)) ?? [];
  }

  /** A saída de som deste fone, se ele estiver conectado (e o PipeWire já tiver criado a saída). */
  private outputOf(d: BluetoothDevice) {
    return this.deps.store.get().audio?.outputs.find((o) => o.address === d.address) ?? null;
  }

  /** O que o A faz num aparelho pareado. */
  private mainAction(d: BluetoothDevice): 'connect' | 'use' | null {
    if (d.pairing) return null;
    if (!d.connected) return 'connect';
    const output = this.outputOf(d);
    if (d.kind === 'audio' && output && this.deps.store.get().audio?.current !== output.id) return 'use';
    return null;
  }

  private count(): number {
    return this.view === 'main' ? this.mainItems().length : this.found().length;
  }

  // ---------------------------------------------------------------- input

  handleInput(input: PanelInput): 'close' | void {
    if (input.justPressed('back')) {
      if (this.view === 'scan') {
        this.view = 'main';
        this.index = 0;
        void this.scan(false);
        this.deps.sounds.back();
        this.deps.rerender();
        return;
      }
      return 'close';
    }
    for (const [action, dy] of [['up', -1], ['down', 1]] as const) {
      if (!input.repeatPressed(action)) continue;
      const next = Math.max(0, Math.min(this.count() - 1, this.index + dy));
      if (next !== this.index) {
        this.index = next;
        this.confirmForget = null;
        this.deps.sounds.move();
        this.deps.rerender();
      }
    }
    if (input.justPressed('confirm')) this.activate();
    if (input.justPressed('action')) void this.forgetSelected();
  }

  private activate(): void {
    if (this.view === 'main') {
      const item = this.mainItems()[this.index];
      if (item?.type === 'device') return this.activateDevice(item.device);
      if (item?.type !== 'add') return;
      this.view = 'scan';
      this.index = 0;
      this.deps.sounds.select();
      void this.scan(true);
      this.deps.rerender();
      return;
    }
    const device = this.found()[this.index];
    if (!device || device.pairing) return;
    this.connect(device);
  }

  /** A num pareado: conecta de novo (fone que não volta sozinho) ou manda o som para ele. */
  private activateDevice(device: BluetoothDevice): void {
    const action = this.mainAction(device);
    if (action === 'connect') {
      this.deps.toast(`Conectando ${device.name}… (ligue o aparelho, perto do console)`);
      this.connect(device);
    } else if (action === 'use') {
      const output = this.outputOf(device)!;
      this.deps.sounds.select();
      void this.deps.audio.setOutput(output.id).then(() => this.deps.toast(`Som saindo por: ${output.name}`));
    }
  }

  /** Parear um novo, ou reconectar um pareado: o resultado chega pelo WebSocket (bluetooth-paired / bluetooth-error). */
  private connect(device: BluetoothDevice): void {
    this.deps.sounds.select();
    requestPair(device.address).catch((err: Error) => {
      this.deps.sounds.error();
      this.deps.toast(err.message, 'error');
    });
  }

  /** X num pareado: o primeiro aperto pede confirmação, o segundo esquece. */
  private async forgetSelected(): Promise<void> {
    if (this.view !== 'main') return;
    const item = this.mainItems()[this.index];
    if (item?.type !== 'device') return;
    const { device } = item;
    if (this.confirmForget !== device.address) {
      this.confirmForget = device.address;
      this.deps.sounds.error();
      this.deps.rerender();
      return;
    }
    this.confirmForget = null;
    try {
      await forgetDevice(device.address);
      this.deps.sounds.back();
      this.deps.toast(`“${device.name}” esquecido`);
      this.index = Math.max(0, this.index - 1);
    } catch (err) {
      this.deps.sounds.error();
      this.deps.toast((err as Error).message, 'error');
    }
    this.deps.rerender();
  }

  private async scan(on: boolean): Promise<void> {
    try {
      await setScan(on);
    } catch (err) {
      if (on) {
        this.deps.sounds.error();
        this.deps.toast((err as Error).message, 'error');
      }
    }
  }

  // ---------------------------------------------------------------- desenho

  hints(hint: (glyph: string, label: string) => string): string {
    if (this.view === 'scan') {
      const d = this.found()[this.index];
      return (d && !d.pairing ? hint('A', 'Parear') : '') + hint('B', 'Voltar');
    }
    const item = this.mainItems()[this.index];
    if (item?.type === 'add') return hint('A', 'Adicionar') + hint('B', 'Voltar');
    if (item?.type === 'device') {
      const action = this.mainAction(item.device);
      const a = action === 'connect' ? hint('A', 'Conectar') : action === 'use' ? hint('A', 'Usar para o som') : '';
      return a + hint('X', 'Esquecer') + hint('B', 'Voltar');
    }
    return hint('B', 'Voltar');
  }

  render(el: HTMLElement): void {
    if (this.focusAddress && this.view === 'main') {
      const i = this.mainItems().findIndex((it) => it.type === 'device' && it.device.address === this.focusAddress);
      if (i >= 0) {
        this.index = i;
        this.focusAddress = null;
      }
    }
    this.index = Math.max(0, Math.min(this.index, Math.max(0, this.count() - 1)));
    el.innerHTML = this.view === 'scan' ? this.renderScan() : this.renderMain();
    el.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
    el.querySelectorAll<HTMLElement>('[data-index]').forEach((node) =>
      node.addEventListener('click', (e) => {
        const i = Number(node.dataset.index);
        const wasSelected = i === this.index;
        this.index = i;
        if ((e.target as HTMLElement).closest('.save-delete')) return void this.forgetSelected();
        if (wasSelected) this.activate();
        else {
          this.confirmForget = null;
          this.deps.sounds.move();
          this.deps.rerender();
        }
      }),
    );
  }

  private title(): string {
    return `${icons.bluetooth} Bluetooth${this.bt()?.backend === 'mock' ? ' <span class="badge">simulado</span>' : ''}`;
  }

  private renderMain(): string {
    const bt = this.bt();
    if (!bt) return `<h2>${this.title()}</h2><p class="muted">Conectando ao sistema…</p>`;
    if (!bt.available) {
      return `<h2>${this.title()}</h2>
        <p class="muted">Este computador não tem o Bluetooth do console. No Raspberry Pi, é aqui que você pareia fones,
        teclados e mouses. Para testar esta tela no PC, ligue o console com <code>npm run start:simulado</code>.</p>`;
    }
    const sel = (i: number) => (i === this.index ? ' selected' : '');
    let html = `<ul class="save-list"><li class="bt-add${sel(0)}" data-index="0"><span class="bt-add-icon">${icons.plus}</span><span class="save-name">Adicionar aparelho</span></li></ul>`;
    const paired = this.paired();
    let i = 1;
    for (const section of SECTIONS) {
      const devices = paired.filter((d) => section.kinds.includes(d.kind));
      if (devices.length === 0) continue;
      html += `<h3 class="section-title">${section.title}</h3><ul class="save-list">`;
      for (const d of devices) {
        const confirming = this.confirmForget === d.address;
        const battery = d.battery !== null ? ` · ${batteryLabel(d)}` : '';
        const playing = d.kind === 'audio' && d.connected && this.outputOf(d)?.id === this.deps.store.get().audio?.current;
        const meta = confirming
          ? 'Aperte X de novo para esquecer'
          : d.pairing
            ? '<span class="busy">Conectando…</span>'
            : !d.connected
              ? 'Pareado · desligado'
              : playing
                ? `<span class="playing">${icons.volume} O som sai aqui</span>${battery}`
                : `Conectado${battery}`;
        html +=
          `<li class="${sel(i)}${confirming ? ' confirming' : ''}" data-index="${i}">` +
          `<span class="save-name">${kindIcon(d)} ${escapeHtml(d.name)}</span><span class="save-meta">${meta}</span>` +
          `<button class="save-delete" title="Esquecer">${icons.trash}</button></li>`;
        i++;
      }
      html += '</ul>';
    }
    if (paired.length === 0) html += `<p class="muted">Nenhum fone, teclado ou mouse pareado ainda.</p>`;
    return `<h2>${this.title()}</h2>${html}
      <p class="muted">Controles de jogo ficam em <b>Controles</b>, na tela inicial.</p>`;
  }

  private renderScan(): string {
    const bt = this.bt();
    const found = this.found();
    const list = found.length
      ? `<ul class="save-list">${found
          .map((d, i) => {
            const selected = i === this.index ? ' selected' : '';
            const meta = d.pairing ? '<span class="busy">Pareando…</span>' : kindLabel(d);
            return `<li class="${selected}${d.pairing ? ' pairing' : ''}" data-index="${i}"><span class="save-name">${kindIcon(d)} ${escapeHtml(d.name)}</span><span class="save-meta">${meta}</span></li>`;
          })
          .join('')}</ul>`
      : `<p class="muted searching"><span class="mini-spinner"></span>Procurando… deixe o aparelho perto do console.</p>`;
    return `
      <h2>${icons.plus} Adicionar aparelho${bt?.backend === 'mock' ? ' <span class="badge">simulado</span>' : ''}</h2>
      <p class="muted">Coloque o fone, a caixa de som, o teclado ou o mouse em modo de pareamento (normalmente,
        segurando o botão de Bluetooth até a luz piscar). Para controles de jogo, use a tela <b>Controles</b>.</p>
      ${found.length ? `<h3 class="section-title">Encontrados ${bt?.scanning ? '<span class="mini-spinner"></span>' : ''}</h3>` : ''}
      ${list}`;
  }
}
