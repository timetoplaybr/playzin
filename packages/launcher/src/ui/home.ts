import { ACTIONS, getConnectedGamepads, PlayerInput, type Action } from '@playzin/sdk';
import type { AudioOutput, BluetoothDevice, CartridgeInfo, DisplayState, PlaytimeSummary, PowerAction, Profile, SaveSummary } from '@playzin/shared';
import type { Library, LibraryEntry } from '../library';
import type { ConsoleState, ConsoleStore } from '../store';
import { volumeBar, type AudioControl } from '../audio';
import { BluetoothPanel } from './bluetooth-panel';
import { revealSelection } from './panel-scroll';
import { pairedMessage } from './bluetooth-common';
import { ControllersPanel } from './controllers-panel';
import { VirtualKeyboard } from './keyboard';
import { avatarHtml, ProfileScreen } from './profiles';
import { BootSplash, type BootStats } from './boot-splash';
import { ActivityPanel } from './activity-panel';
import { CapturesPanel } from './captures-panel';
import { GamePage } from './game-page';
import { UpdatePanel } from './update-panel';
import { ResetPanel } from './reset-panel';
import { BackupPanel, summary as backupSummary } from './backup-panel';
import { TrophiesPanel } from './trophies-panel';
import { PowerPanel } from './power-panel';
import { PowerScreen } from './power-screen';
import { applyTheme, restoreTheme, setProfileTheme } from './theme';
import { formatPlaytime } from '../playtime';
import { signalIcon, WifiPanel } from './wifi-panel';
import { batteryIcon, connectedPads, isLow } from './battery';
import { icons } from './icons';
import { SCREENSAVER_OPTIONS, screensaverLabel, type Screensaver } from './screensaver';
import type { Sounds } from './sounds';

export const STAGE_WIDTH = 1280;
export const STAGE_HEIGHT = 720;

const TILE_SIZE = 256;
const TILE_GAP = 16;
const SHELF_PADDING = 64;
const VISIBLE_TILES = 4; // quantos cabem inteiros antes de rolar
const REPEAT_DELAY_MS = 380;
const REPEAT_RATE_MS = 110;
/** Último perfil escolhido (fica no navegador do console, junto com as outras chaves do launcher). */
const SKIP_ACTIONS = ACTIONS;
const LAST_PROFILE_KEY = 'playzin:launcher:last-profile';

type Tile =
  | { kind: 'cartridge'; key: string; cartridge: CartridgeInfo; entry?: LibraryEntry }
  | { kind: 'recent'; key: string; entry: LibraryEntry }
  | { kind: 'empty'; key: string };

type SystemId = 'controllers' | 'wifi' | 'activity' | 'trophies' | 'captures' | 'saves' | 'settings' | 'fullscreen' | 'power';
interface SystemButton {
  id: SystemId;
  label: string;
  icon: string;
}

/** Ícones de sistema. "Tela cheia" só aparece quando a janela ainda não ocupa a tela toda. */
function systemButtons(): SystemButton[] {
  const list: SystemButton[] = [
    { id: 'controllers', label: 'Controles', icon: icons.gamepad },
    { id: 'wifi', label: 'Wi-Fi', icon: icons.wifi },
    { id: 'activity', label: 'Atividade', icon: icons.activity },
    { id: 'trophies', label: 'Conquistas', icon: icons.trophy },
    { id: 'captures', label: 'Capturas', icon: icons.camera },
    { id: 'saves', label: 'Dados salvos', icon: icons.save },
    { id: 'settings', label: 'Configurações', icon: icons.settings },
  ];
  if (isFullscreen()) list.push({ id: 'fullscreen', label: 'Sair da tela cheia', icon: icons.shrink });
  else if (canGoFullscreen()) list.push({ id: 'fullscreen', label: 'Tela cheia', icon: icons.expand });
  list.push({ id: 'power', label: 'Desligar', icon: icons.power });
  return list;
}

/** Tela cheia pedida pelo próprio console (Fullscreen API). */
function isFullscreen(): boolean {
  return document.fullscreenElement !== null;
}

/**
 * Dá para pedir tela cheia? Não quando o navegador já ocupa a tela inteira por conta
 * própria: modo quiosque (como no Raspberry Pi), F11 ou o botão verde do Mac.
 */
function canGoFullscreen(): boolean {
  if (!document.fullscreenEnabled) return false;
  const coversScreen = window.innerWidth >= screen.width && window.innerHeight >= screen.height;
  return !coversScreen;
}

type Panel =
  | 'controllers'
  | 'bluetooth'
  | 'wifi'
  | 'activity'
  | 'trophies'
  | 'captures'
  | 'saves'
  | 'settings'
  | 'power'
  | 'game'
  | 'update'
  | 'reset'
  | 'backup'
  | null;

/**
 * Modo ocioso: sem ninguém mexer por este tempo, o menu para as animações de enfeite e lê os
 * controles mais devagar. Sem nada mudando na tela, o Chromium para de produzir quadros: no
 * Raspberry Pi, isso tira do menu parado cerca de metade de um núcleo de CPU.
 */
const IDLE_AFTER_MS = 10_000;
/** Leitura dos controles no modo ocioso (o aperto que acorda é percebido em até isso). */
const IDLE_POLL_MS = 50;

/** Linhas de Configurações, na ordem da tela. Bluetooth, atualização e backup abrem um painel próprio. */
const SETTINGS_ROWS = ['volume', 'output', 'screensaver', 'resolution', 'bluetooth', 'update', 'backup', 'reset'] as const;
type SettingsRow = (typeof SETTINGS_ROWS)[number];
type SettingsPanel = 'bluetooth' | 'update' | 'backup' | 'reset';
/**
 * Painéis em que a tela acompanha o item selecionado (sem mouse, é o único jeito de ver o que está
 * embaixo). Os outros rolam do próprio jeito: página do jogo, atividade e atualização com ↑/↓,
 * conquistas e capturas com a regra deles.
 */
const FOLLOW_SELECTION = new Set<Panel>(['settings', 'saves', 'controllers', 'bluetooth', 'wifi', 'backup', 'power']);
const opensPanel = (row: SettingsRow | undefined): row is SettingsPanel =>
  row === 'bluetooth' || row === 'update' || row === 'backup' || row === 'reset';

export interface HomeActions {
  play(cartridge: CartridgeInfo): void;
  /** Protetor de tela (o menu não responde enquanto ele está na tela; o tempo é escolhido em Configurações). */
  screensaver: Screensaver;
  /** Volume e saída do som. */
  audio: AudioControl;
  /** Medidas da abertura (para o log do daemon). */
  bootStats?: (stats: BootStats) => void;
}

/**
 * Tela inicial no estilo dos consoles atuais: barra de status no topo,
 * fileira de jogos com o selecionado em destaque, ícones de sistema embaixo
 * e as dicas de botões no rodapé. Navega com controle, teclado ou mouse.
 */
export class HomeUI {
  private input = new PlayerInput({ player: 0 });
  private tiles: Tile[] = [];
  private row: 'profile' | 'tiles' | 'system' = 'tiles';
  private tileIndex = 0;
  private systemIndex = 0;
  private focusKey: string | null = null;
  private panel: Panel = null;
  private readonly ctrlPanel: ControllersPanel;
  /** Fones, teclados e mouses (Configurações → Bluetooth). */
  private readonly btPanel: BluetoothPanel;
  private readonly wifiPanel: WifiPanel;
  private readonly activityPanel: ActivityPanel;
  private readonly capturesPanel: CapturesPanel;
  private readonly trophiesPanel: TrophiesPanel;
  /** Página de detalhes do jogo (Y no jogo, ou A num jogo sem o cartucho). */
  private readonly gamePage: GamePage;
  private readonly updatePanel: UpdatePanel;
  /** Configurações → Restaurar padrão de fábrica. */
  private readonly resetPanel: ResetPanel;
  private readonly backupPanel: BackupPanel;
  /** Linha selecionada em Configurações (índice em SETTINGS_ROWS). */
  private settingsRow = 0;
  /** Resolução escolhida com ←/→ e ainda não aplicada (null = a que está valendo). */
  private displayChoice: string | null = null;
  /** Pedido de resolução indo para o daemon (a TV leva alguns segundos para trocar de modo). */
  private displayBusy = false;
  /** Contagem regressiva de "Manter esta resolução?". */
  private displayTimer: number | undefined;
  /** Ao fechar o álbum aberto pela página do jogo, volta para ela. */
  private returnToGame: string | null = null;
  private readonly powerPanel: PowerPanel;
  /** "Desligando…" por cima de tudo. */
  private readonly powerScreen: PowerScreen;
  private readonly keyboard: VirtualKeyboard;
  private readonly profileScreen: ProfileScreen;
  /** Abertura ao ligar (some sozinha, ou com qualquer botão). */
  private readonly splash: BootSplash;
  private sysButtons: SystemButton[] = [];
  private sysSignature = '';
  /** Painel "Dados salvos": lista carregada do console, item selecionado e confirmação de apagar. */
  private saves: SaveSummary[] | null = null;
  /** Tempo de jogo do perfil ativo, por jogo (segundos). */
  private playtime = new Map<string, number>();
  private playtimeTotal = 0;
  private saveIndex = 0;
  private confirmDelete: string | null = null;
  private active = true;
  private rafId: number | undefined;
  /** Modo ocioso: a leitura dos controles roda por timer (IDLE_POLL_MS) em vez de a cada quadro. */
  private idle = false;
  private idleTimer: number | undefined;
  private lastActivity = performance.now();
  private held: { action: Action; since: number; last: number } | null = null;
  private frame = 0;
  private connected = false;
  private toastTimer: number | undefined;
  private tilesSignature = '';

  // elementos
  private readonly el: {
    tiles: HTMLDivElement;
    profile: HTMLButtonElement;
    system: HTMLElement;
    clock: HTMLSpanElement;
    net: HTMLSpanElement;
    pads: HTMLSpanElement;
    hints: HTMLDivElement;
    connState: HTMLSpanElement;
    toast: HTMLDivElement;
    backdrop: HTMLDivElement;
    panel: HTMLDivElement;
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly store: ConsoleStore,
    private readonly library: Library,
    private readonly sounds: Sounds,
    private readonly actions: HomeActions,
  ) {
    root.innerHTML = `
      <header class="topbar">
        <button class="profile" title="Trocar de perfil"><div class="avatar">${icons.user}</div><span class="profile-name"></span></button>
        <div class="status">
          <span class="pads" title="Controles conectados"></span>
          <span class="net" title="Sistema"></span>
          <span class="clock"></span>
        </div>
      </header>
      <section class="shelf"><div class="tiles"></div></section>
      <nav class="system-row"></nav>
      <footer class="bottombar">
        <div class="bottom-left"><span class="conn-state"></span></div>
        <div class="hints"></div>
      </footer>
      <div class="toast" role="status"></div>
      <div class="panel-backdrop" hidden><div class="panel"></div></div>
    `;
    const q = <T extends Element>(s: string) => root.querySelector(s) as T;
    this.el = {
      tiles: q('.tiles'),
      profile: q('.profile'),
      system: q('.system-row'),
      clock: q('.clock'),
      net: q('.net'),
      pads: q('.pads'),
      hints: q('.hints'),
      connState: q('.conn-state'),
      toast: q('.toast'),
      backdrop: q('.panel-backdrop'),
      panel: q('.panel'),
    };
    // Qualquer mudança no painel (inclusive as que os painéis fazem sozinhos): a seleção fica à vista.
    new MutationObserver(() => this.scheduleReveal()).observe(this.el.panel, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });

    this.btPanel = new BluetoothPanel({
      store,
      sounds,
      audio: actions.audio,
      toast: (text, kind) => this.showToast(text, kind),
      rerender: () => {
        if (this.panel === 'bluetooth') this.renderPanel();
        this.renderHints();
      },
    });
    this.ctrlPanel = new ControllersPanel({
      store,
      sounds,
      toast: (text, kind) => this.showToast(text, kind),
      rerender: () => {
        if (this.panel === 'controllers') this.renderPanel();
        this.renderHints();
      },
    });
    this.keyboard = new VirtualKeyboard(root, sounds);
    this.splash = new BootSplash(root, sounds);
    this.splash.onStats = (stats) => this.actions.bootStats?.(stats);
    this.activityPanel = new ActivityPanel({
      store,
      library,
      sounds,
      host: () => this.el.panel,
      hintsChanged: () => this.renderHints(),
    });
    this.trophiesPanel = new TrophiesPanel({
      store,
      library,
      sounds,
      host: () => this.el.panel,
      hintsChanged: () => this.renderHints(),
    });
    this.backupPanel = new BackupPanel({
      store,
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
    });
    this.updatePanel = new UpdatePanel({
      store,
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
    });
    this.resetPanel = new ResetPanel({
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
    });
    this.gamePage = new GamePage({
      store,
      library,
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
      play: (cartridge) => this.actions.play(cartridge),
      openCaptures: (gameId) => {
        this.closePanel(true);
        this.returnToGame = gameId;
        this.openPanel('captures', gameId);
      },
      closed: () => this.closePanel(true),
    });
    this.capturesPanel = new CapturesPanel({
      store,
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
    });
    this.powerPanel = new PowerPanel({
      store,
      sounds,
      host: () => this.el.panel,
      toast: (text, kind) => this.showToast(text, kind),
      hintsChanged: () => this.renderHints(),
    });
    this.powerScreen = new PowerScreen(root, sounds);
    this.wifiPanel = new WifiPanel({
      store,
      sounds,
      keyboard: this.keyboard,
      toast: (text, kind) => this.showToast(text, kind),
      rerender: () => {
        if (this.panel === 'wifi') this.renderPanel();
        this.renderHints();
      },
      isOpen: () => this.panel === 'wifi',
    });
    this.profileScreen = new ProfileScreen(root, {
      store,
      sounds,
      keyboard: this.keyboard,
      toast: (text, kind) => this.showToast(text, kind),
      choose: (profile) => this.chooseProfile(profile),
      close: () => {
        this.sounds.back();
        this.profileScreen.close();
      },
      previewTheme: (color) => this.previewTheme(color),
      hintsChanged: () => {
        this.root.classList.toggle('pf-open', this.profileScreen.isOpen);
        this.renderHints();
      },
    });
    this.el.profile.addEventListener('click', () => {
      if (this.panel) this.closePanel();
      this.row = 'profile';
      this.applyFocus();
      this.openProfiles();
    });
    this.buildSystemRow();
    // A linha de sistema muda quando entra/sai da tela cheia (ícone e texto do botão).
    document.addEventListener('fullscreenchange', () => this.buildSystemRow());
    window.addEventListener('resize', () => this.buildSystemRow());
    // Atalho de teclado: F alterna a tela cheia (no menu).
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyF' && !e.repeat && this.active && !this.panel && !this.keyboard.isOpen) void this.toggleFullscreen();
    });
    this.el.backdrop.addEventListener('click', (e) => {
      if (e.target === this.el.backdrop) this.closePanel();
    });

    store.subscribe((state, prev) => this.onState(state, prev));
    library.onChange(() => this.renderTiles());
    window.addEventListener('gamepadconnected', () => this.updatePads());
    window.addEventListener('gamepaddisconnected', () => this.updatePads());

    this.updateClock();
    window.setInterval(() => this.updateClock(), 5000);
    // Teclado e mouse acordam o modo ocioso na hora (o controle é percebido pela leitura).
    for (const type of ['keydown', 'pointermove', 'pointerdown', 'wheel'] as const) {
      window.addEventListener(type, () => this.wake(), { passive: true });
    }
    this.updatePads();
    this.renderTiles();
    this.renderStatus();
    this.loop();
  }

  setActive(active: boolean): void {
    this.active = active;
    this.held = null;
    if (active) {
      // Leitura nova ao voltar do jogo: o Enter usado no menu rápido ("Sair do jogo") e o que mais
      // foi apertado enquanto o jogo estava aberto não podem "confirmar" nada aqui.
      this.input = new PlayerInput({ player: 0 });
      this.root.classList.remove('sleeping');
      this.el.tiles.querySelectorAll('.launching').forEach((n) => n.classList.remove('launching'));
      this.lastActivity = performance.now();
      this.setIdle(false);
      if (this.rafId === undefined && this.idleTimer === undefined) this.loop();
    } else {
      this.root.classList.add('sleeping');
      this.stopLoop();
    }
  }

  private stopLoop(): void {
    if (this.rafId !== undefined) cancelAnimationFrame(this.rafId);
    if (this.idleTimer !== undefined) window.clearTimeout(this.idleTimer);
    this.rafId = undefined;
    this.idleTimer = undefined;
  }

  /** Alguém mexeu: sai do modo ocioso (volta a ler a cada quadro e a animar). */
  private wake(): void {
    this.lastActivity = performance.now();
    if (!this.idle) return;
    this.setIdle(false);
    if (this.active) {
      this.stopLoop();
      this.loop();
    }
  }

  private setIdle(idle: boolean): void {
    this.idle = idle;
    this.root.classList.toggle('idle', idle);
  }

  /** O console vai reiniciar para usar a versão nova. */
  onUpdateRestarting(version: string): void {
    if (this.panel) this.closePanel(true);
    this.held = null;
    this.powerScreen.updating(version);
  }

  /** Aviso na tela inicial (a atualização usa para "disponível" e "atualizado"). */
  notifyUpdate(text: string, kind: 'info' | 'error' = 'info'): void {
    this.showToast(text, kind);
  }

  /** Bolinha no ícone de Configurações quando há uma versão nova. */
  private renderUpdateBadge(): void {
    const u = this.store.get().update;
    const node = this.el.system.querySelector<HTMLElement>('.sys-btn[data-id="settings"]');
    node?.classList.toggle('has-update', Boolean(u?.supported && u.available && u.phase !== 'installing'));
  }

  /** O console vai desligar/reiniciar agora: tela de "Desligando…" por cima de tudo. */
  onPowerAction(action: PowerAction, simulated: boolean): void {
    if (this.panel) this.closePanel();
    this.held = null;
    this.powerScreen.start(action, simulated);
  }

  /** Restaurar padrão de fábrica começou: "Apagando…" por cima de tudo até o console reiniciar. */
  onFactoryReset(simulated: boolean): void {
    if (this.panel) this.closePanel(true);
    this.held = null;
    this.powerScreen.resetting(simulated);
  }

  onFactoryResetError(message: string): void {
    this.powerScreen.cancel();
    this.showError(message);
  }

  onPowerError(message: string): void {
    this.powerScreen.cancel();
    this.showError(message);
  }

  onWifiConnected(ssid: string): void {
    this.wifiPanel.onConnected(ssid);
  }

  onWifiError(message: string, ssid: string | undefined, wrongPassword: boolean): void {
    this.wifiPanel.onError(message, ssid, wrongPassword);
  }

  /** Um aparelho Bluetooth acabou de ser pareado (aviso do daemon): controles e o resto têm telas separadas. */
  onBluetoothPaired(device: BluetoothDevice, auto: boolean): void {
    this.sounds.insert();
    this.showToast(pairedMessage(device, auto));
    if (device.kind === 'gamepad') this.ctrlPanel.onPaired(device);
    else this.btPanel.onPaired(device);
    if (this.panel === 'controllers' || this.panel === 'bluetooth') this.renderPanel();
    this.renderHints();
  }

  // ---------------------------------------------------------------- perfis

  /** Lista de perfis do daemon (ao conectar e sempre que muda). */
  onProfiles(profiles: Profile[]): void {
    const state = this.store.get();
    const booting = state.profiles === null;
    let profileId = state.profileId;
    if (profileId && !profiles.some((p) => p.id === profileId)) profileId = null;
    // Ao ligar com um perfil só, ele entra direto. Com mais de um, o console pergunta quem vai jogar.
    if (!profileId && booting && profiles.length === 1) profileId = profiles[0].id;
    this.store.update({ profiles, profileId });
    if (profileId) rememberProfile(profileId);
    this.profileScreen.refresh();
    void this.refreshPlaytime();
    if (!profileId && !this.profileScreen.isOpen && state.status !== 'playing') this.openProfiles();
  }

  /** Abre "Quem vai jogar?" (ou a criação do primeiro perfil). */
  openProfiles(): void {
    if (this.store.get().profiles === null) return; // ainda não sabemos quais perfis existem
    if (this.panel) this.closePanel();
    this.held = null;
    this.profileScreen.openPicker(lastProfile());
  }

  private chooseProfile(profile: Profile): void {
    const changed = this.store.get().profileId !== profile.id;
    this.store.update({ profileId: profile.id });
    rememberProfile(profile.id);
    this.profileScreen.close();
    this.row = 'tiles';
    this.applyFocus();
    if (changed) this.showToast(`Olá, ${profile.name}!`);
  }

  /** Mostra o tema de uma cor (prévia), ou volta ao do perfil ativo (null). */
  private previewTheme(color: import('@playzin/shared').ProfileColor | null): void {
    if (color) return applyTheme(color);
    const profile = this.store.profile();
    if (profile) setProfileTheme(profile.color);
    else restoreTheme();
  }

  /** Busca o tempo de jogo do perfil ativo (e o total de cada perfil, para "Quem vai jogar?"). */
  async refreshPlaytime(): Promise<void> {
    const profile = this.store.profile();
    try {
      const totals = await fetch('/api/playtime/totals', { cache: 'no-store' }).then((r) => r.json());
      this.profileScreen.setTotals((totals as { totals?: Record<string, number> }).totals ?? {});
      if (!profile) return;
      const res = await fetch(`/api/playtime?profile=${encodeURIComponent(profile.id)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const summary = (await res.json()) as PlaytimeSummary;
      if (this.store.get().profileId !== profile.id) return; // trocou de perfil no meio
      this.playtime = new Map(summary.games.map((g) => [g.id, g.seconds]));
      this.playtimeTotal = summary.totalSeconds;
    } catch {
      return; // sem daemon: mantém o que já estava na tela
    }
    this.renderPlaytime();
    if (this.panel === 'saves' || this.panel === 'settings') this.renderPanel();
    if (this.panel === 'activity') this.activityPanel.reload();
    if (this.panel === 'game') this.gamePage.reload();
    if (this.panel === 'trophies') this.trophiesPanel.reload();
  }

  private renderPlaytime(): void {
    this.el.tiles.querySelectorAll<HTMLElement>('.tile[data-game]').forEach((node) => {
      const span = node.querySelector('.tile-time');
      const seconds = this.playtime.get(node.dataset.game!) ?? 0;
      if (span) span.textContent = seconds > 0 ? formatPlaytime(seconds) : '';
    });
  }

  private renderProfile(): void {
    const profile = this.store.profile();
    const signature = profile ? `${profile.id}:${profile.name}:${profile.icon}:${profile.color}` : '';
    if (this.el.profile.dataset.sig === signature) return;
    this.el.profile.dataset.sig = signature;
    this.el.profile.innerHTML = profile
      ? `${avatarHtml(profile, 'avatar')}<span class="profile-name">${escapeHtml(profile.name)}</span>`
      : `<div class="avatar">${icons.user}</div><span class="profile-name"></span>`;
  }

  /** Aviso na tela inicial (o launcher usa para a bateria fraca). */
  notify(text: string, kind: 'info' | 'error' = 'info'): void {
    this.showToast(text, kind);
  }

  showError(text: string): void {
    this.sounds.error();
    this.showToast(text, 'error');
  }

  setConnected(connected: boolean): void {
    this.connected = connected;
    this.renderStatus();
  }

  // ---------------------------------------------------------------- estado

  private onState(state: ConsoleState, prev: ConsoleState): void {
    const now = state.cartridge?.slotId;
    const before = prev.cartridge?.slotId;
    let justInserted: string | undefined;

    if (now && now !== before) {
      // Cartucho novo: vai para a frente da fila e ganha o foco.
      this.row = 'tiles';
      this.focusKey = `cart:${state.cartridge!.manifest.id}`;
      justInserted = this.focusKey;
      this.sounds.insert();
    } else if (!now && before && state.status !== 'connecting') {
      this.sounds.eject();
    }

    this.renderTiles(justInserted);
    // Cartucho entrou ou saiu com a página do jogo aberta: muda o "no console" e o botão Jogar.
    if (this.panel === 'game' && state.cartridge !== prev.cartridge) this.gamePage.render();
    if (state.backup !== prev.backup && (this.panel === 'backup' || this.panel === 'settings')) this.renderPanel();
    if (state.update !== prev.update) {
      this.renderUpdateBadge();
      if (this.panel === 'update' || this.panel === 'settings') this.renderPanel();
    }
    this.renderStatus();
    if (state.profiles !== prev.profiles || state.profileId !== prev.profileId) {
      this.renderProfile();
      // Tema do menu = cor do perfil ativo (a tela de perfis mostra prévias enquanto está aberta).
      if (!this.profileScreen.isOpen) this.previewTheme(null);
      if (state.profileId !== prev.profileId) void this.refreshPlaytime();
      // Trocou de perfil com "Dados salvos" aberto: recarrega a lista do novo perfil.
      if (this.panel === 'saves' && state.profileId !== prev.profileId) void this.loadSaves();
      if (this.panel === 'settings') this.renderPanel();
    }
    if (state.bluetooth !== prev.bluetooth || state.phonePads !== prev.phonePads || state.phonePairing !== prev.phonePairing) this.updatePads();
    // Tela Bluetooth e a linha Bluetooth de Configurações (quantos aparelhos conectados).
    if (state.bluetooth !== prev.bluetooth && (this.panel === 'bluetooth' || this.panel === 'settings')) this.renderPanel();
    if (state.wifi !== prev.wifi && this.panel === 'wifi') this.renderPanel();
    // Volume/saída em Configurações; na tela Bluetooth, qual fone está tocando o som.
    if (state.audio !== prev.audio && (this.panel === 'settings' || this.panel === 'bluetooth')) this.renderPanel();
    if (state.power !== prev.power && this.panel === 'power') this.renderPanel();
    if (state.display !== prev.display) this.onDisplay(state.display, prev.display);

    if (state.notice && state.notice !== prev.notice) this.showToast(state.notice.text, state.notice.kind);
  }

  // ---------------------------------------------------------------- fileira de jogos

  private buildTiles(): Tile[] {
    const { cartridge } = this.store.get();
    const tiles: Tile[] = [];
    if (cartridge) {
      const id = cartridge.manifest.id;
      tiles.push({ kind: 'cartridge', key: `cart:${id}`, cartridge, entry: this.library.get(id) });
    } else {
      tiles.push({ kind: 'empty', key: 'empty' });
    }
    for (const entry of this.library.list()) {
      if (entry.id !== cartridge?.manifest.id) tiles.push({ kind: 'recent', key: `recent:${entry.id}`, entry });
    }
    return tiles;
  }

  private renderTiles(justInserted?: string): void {
    this.tiles = this.buildTiles();
    const found = this.focusKey ? this.tiles.findIndex((t) => t.key === this.focusKey) : -1;
    this.tileIndex = found >= 0 ? found : Math.min(this.tileIndex, this.tiles.length - 1);
    this.focusKey = this.tiles[this.tileIndex]?.key ?? null;

    // Só recria os elementos se algo visível mudou (evita cortar animações).
    const signature = this.tiles.map(tileSignature).join('|');
    if (signature === this.tilesSignature && !justInserted) return this.applyFocus();
    this.tilesSignature = signature;

    this.el.tiles.replaceChildren(
      ...this.tiles.map((tile, i) => {
        const node = this.renderTile(tile);
        node.addEventListener('click', () => {
          const wasFocused = this.row === 'tiles' && this.tileIndex === i;
          this.focusTile(i);
          if (wasFocused) this.activate();
        });
        if (tile.key === justInserted) node.classList.add('just-inserted');
        return node;
      }),
    );
    this.renderPlaytime();
    this.applyFocus();
  }

  private renderTile(tile: Tile): HTMLButtonElement {
    const node = document.createElement('button');
    node.className = `tile kind-${tile.kind}`;
    node.dataset.key = tile.key;
    if (tile.kind !== 'empty') node.dataset.game = tile.kind === 'cartridge' ? tile.cartridge.manifest.id : tile.entry.id;

    const title = document.createElement('div');
    title.className = 'tile-title';
    const art = document.createElement('div');
    art.className = 'tile-art';

    if (tile.kind === 'empty') {
      title.textContent = 'Nenhum cartucho';
      art.innerHTML = `<div class="empty-slot">${icons.insert}<span>Insira um cartucho</span></div>`;
    } else {
      const name = tile.kind === 'cartridge' ? tile.cartridge.manifest.name : tile.entry.name;
      const id = tile.kind === 'cartridge' ? tile.cartridge.manifest.id : tile.entry.id;
      const coverSrc = tile.kind === 'cartridge' ? (tile.cartridge.coverUrl ?? tile.entry?.cover) : tile.entry.cover;
      title.textContent = name;
      const time = document.createElement('span');
      time.className = 'tile-time';
      title.append(time);
      if (coverSrc) {
        const img = document.createElement('img');
        img.src = coverSrc;
        img.alt = '';
        img.draggable = false;
        img.addEventListener('error', () => art.replaceChildren(generatedArt(id, name)));
        art.append(img);
      } else {
        art.append(generatedArt(id, name));
      }
      if (tile.kind === 'recent') {
        const badge = document.createElement('div');
        badge.className = 'tile-badge';
        badge.innerHTML = `${icons.cartridge}<span>Insira o cartucho</span>`;
        art.append(badge);
      }
    }

    node.append(title, art);
    return node;
  }

  // ---------------------------------------------------------------- linha de sistema

  private buildSystemRow(): void {
    const buttons = systemButtons();
    const signature = buttons.map((b) => `${b.id}:${b.label}`).join('|');
    if (signature === this.sysSignature) return;
    // Mantém o foco no mesmo botão (pelo id), mesmo que a lista mude.
    const focusedId = this.sysButtons[this.systemIndex]?.id;
    this.sysButtons = buttons;
    this.sysSignature = signature;
    const kept = buttons.findIndex((b) => b.id === focusedId);
    this.systemIndex = kept >= 0 ? kept : clamp(this.systemIndex, 0, buttons.length - 1);

    this.el.system.replaceChildren(
      ...buttons.map((btn, i) => {
        const node = document.createElement('button');
        node.className = 'sys-btn';
        node.dataset.id = btn.id;
        node.innerHTML = `<span class="sys-icon">${btn.icon}</span><span class="sys-label">${btn.label}</span>`;
        node.addEventListener('click', () => {
          const wasFocused = this.row === 'system' && this.systemIndex === i;
          this.row = 'system';
          this.systemIndex = i;
          this.applyFocus();
          if (wasFocused) this.activate();
          else this.sounds.move();
        });
        return node;
      }),
    );
    if (this.tiles.length) this.applyFocus();
    this.renderUpdateBadge();
  }

  // ---------------------------------------------------------------- foco

  private focusTile(index: number): void {
    const changed = this.row !== 'tiles' || this.tileIndex !== index;
    this.row = 'tiles';
    this.tileIndex = index;
    this.focusKey = this.tiles[index]?.key ?? null;
    if (changed) this.sounds.move();
    this.applyFocus();
  }

  private applyFocus(): void {
    const tileNodes = this.el.tiles.children;
    for (let i = 0; i < tileNodes.length; i++) {
      tileNodes[i].classList.toggle('focused', this.row === 'tiles' && i === this.tileIndex);
    }
    this.el.profile.classList.toggle('focused', this.row === 'profile');
    const sysNodes = this.el.system.children;
    for (let i = 0; i < sysNodes.length; i++) {
      sysNodes[i].classList.toggle('focused', this.row === 'system' && i === this.systemIndex);
    }

    // Rola a fileira só quando o foco passa do 4º jogo, como nos consoles.
    const firstVisible = Math.max(0, this.tileIndex - (VISIBLE_TILES - 1));
    const maxOffset = Math.max(0, this.tiles.length * (TILE_SIZE + TILE_GAP) - TILE_GAP - (STAGE_WIDTH - 2 * SHELF_PADDING));
    const offset = Math.min(firstVisible * (TILE_SIZE + TILE_GAP), maxOffset);
    this.el.tiles.style.transform = `translateX(${-offset}px)`;

    this.renderHints();
  }

  private move(dx: number, dy: number): void {
    if (dy < 0 && this.row === 'tiles') {
      this.row = 'profile';
      this.sounds.move();
    } else if (dy > 0 && this.row === 'profile') {
      this.row = 'tiles';
      this.sounds.move();
    } else if (dy > 0 && this.row === 'tiles') {
      this.row = 'system';
      this.sounds.move();
    } else if (dy < 0 && this.row === 'system') {
      this.row = 'tiles';
      this.sounds.move();
    } else if (dx !== 0 && this.row === 'tiles') {
      const next = clamp(this.tileIndex + dx, 0, this.tiles.length - 1);
      if (next !== this.tileIndex) {
        this.tileIndex = next;
        this.focusKey = this.tiles[next].key;
        this.sounds.move();
      }
    } else if (dx !== 0 && this.row === 'system') {
      const next = clamp(this.systemIndex + dx, 0, this.sysButtons.length - 1);
      if (next !== this.systemIndex) {
        this.systemIndex = next;
        this.sounds.move();
      }
    }
    this.applyFocus();
  }

  // ---------------------------------------------------------------- ações

  private activate(): void {
    if (this.row === 'profile') {
      this.sounds.select();
      return this.openProfiles();
    }
    if (this.row === 'system') return this.activateSystem(this.sysButtons[this.systemIndex].id);

    const tile = this.tiles[this.tileIndex];
    if (!tile) return;
    if (tile.kind === 'cartridge') {
      this.sounds.launch();
      this.focusedTileNode()?.classList.add('launching');
      window.setTimeout(() => this.actions.play(tile.cartridge), 220);
    } else if (tile.kind === 'recent') {
      this.openGame(tile.entry.id);
    } else {
      this.sounds.error();
      this.shakeFocused();
      this.showToast('Coloque um cartucho no console para começar');
    }
  }

  /** X / L: remove da lista um jogo cujo cartucho não está inserido. */
  /** Y num jogo da fileira: a página de detalhes dele. */
  private openGameDetails(): void {
    const tile = this.tiles[this.tileIndex];
    if (this.row !== 'tiles' || !tile || tile.kind === 'empty') return;
    this.openGame(tile.kind === 'cartridge' ? tile.cartridge.manifest.id : tile.entry.id);
  }

  private openGame(gameId: string): void {
    this.sounds.select();
    this.returnToGame = null;
    this.openPanel('game', gameId);
  }

  private secondaryAction(): void {
    const tile = this.tiles[this.tileIndex];
    if (this.row !== 'tiles' || tile?.kind !== 'recent') return;
    this.sounds.back();
    this.library.forget(tile.entry.id);
    this.showToast(`“${tile.entry.name}” removido da lista`);
  }

  private activateSystem(id: SystemId): void {
    if (id === 'fullscreen') return void this.toggleFullscreen();
    this.sounds.select();
    this.openPanel(id);
  }

  /**
   * Entra ou sai da tela cheia. O navegador só aceita depois de uma tecla ou clique:
   * apertar A no controle não conta, então nesse caso mostramos como fazer.
   * No Chrome/Edge, a tecla Esc fica "presa" ao console (Keyboard Lock): assim o Esc
   * continua servindo para os jogos e para voltar ao menu, e sair da tela cheia passa a ser
   * segurando Esc por alguns segundos (ou por este mesmo botão).
   */
  private async toggleFullscreen(): Promise<void> {
    const keyboard = (navigator as Navigator & { keyboard?: { lock?(keys: string[]): Promise<void>; unlock?(): void } })
      .keyboard;
    try {
      if (isFullscreen()) {
        keyboard?.unlock?.();
        await document.exitFullscreen();
        this.sounds.back();
        return;
      }
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      this.sounds.select();
      try {
        await keyboard?.lock?.(['Escape']);
        this.showToast('Tela cheia: para sair, segure Esc ou use o botão de novo');
      } catch {
        this.showToast('Tela cheia: para sair, aperte Esc ou use o botão de novo');
      }
    } catch {
      this.sounds.error();
      this.showToast('Para a tela cheia, aperte Enter ou F, ou clique no botão (o navegador não aceita pelo controle)');
    }
  }

  private focusedTileNode(): HTMLElement | undefined {
    return this.el.tiles.children[this.tileIndex] as HTMLElement | undefined;
  }

  private shakeFocused(): void {
    const node = this.focusedTileNode();
    if (!node) return;
    node.classList.remove('shake');
    void node.offsetWidth; // reinicia a animação
    node.classList.add('shake');
  }

  // ---------------------------------------------------------------- painéis

  private openPanel(panel: Exclude<Panel, null>, gameId: string | null = null): void {
    this.panel = panel;
    this.el.panel.scrollTop = 0;
    if (panel === 'game' && gameId) this.gamePage.open(gameId);
    if (panel === 'controllers') this.ctrlPanel.open();
    if (panel === 'bluetooth') this.btPanel.open();
    if (panel === 'wifi') this.wifiPanel.open();
    if (panel === 'activity') this.activityPanel.open();
    if (panel === 'captures') this.capturesPanel.open(gameId);
    if (panel === 'trophies') this.trophiesPanel.open();
    if (panel === 'power') this.powerPanel.open();
    if (panel === 'update') this.updatePanel.open();
    if (panel === 'reset') this.resetPanel.open();
    if (panel === 'backup') this.backupPanel.open();
    this.el.panel.classList.toggle('wide', panel === 'activity');
    this.el.panel.classList.toggle('album', panel === 'captures');
    this.el.panel.classList.toggle('trophies', panel === 'trophies');
    this.el.panel.classList.toggle('game-page', panel === 'game');
    if (panel === 'settings') {
      this.displayChoice = null;
      void this.refreshDisplay();
    }
    if (panel === 'saves') {
      this.saves = null;
      this.saveIndex = 0;
      this.confirmDelete = null;
      void this.loadSaves();
    }
    this.renderPanel();
    this.el.backdrop.hidden = false;
    this.renderHints();
  }

  /** `quiet`: troca de tela por dentro (sem o som de "voltar" e sem voltar para a página do jogo). */
  private closePanel(quiet = false): void {
    if (!this.panel) return;
    const closing = this.panel;
    if (closing === 'controllers') this.ctrlPanel.close();
    if (closing === 'bluetooth') this.btPanel.close();
    if (closing === 'wifi') this.wifiPanel.close();
    if (closing === 'captures') this.capturesPanel.close();
    if (closing === 'game') this.gamePage.close();
    this.panel = null;
    this.el.backdrop.hidden = true;
    if (!quiet) this.sounds.back();
    this.renderHints();
    // Saiu do álbum que a página do jogo abriu: volta para a página.
    const back = this.returnToGame;
    this.returnToGame = null;
    if (!quiet && closing === 'captures' && back) this.openPanel('game', back);
    // Saiu do Bluetooth, da atualização ou do backup: volta para Configurações (de onde eles abrem).
    if (closing === 'reset') this.resetPanel.close();
    if (!quiet && (closing === 'bluetooth' || closing === 'update' || closing === 'backup' || closing === 'reset')) {
      this.settingsRow = SETTINGS_ROWS.indexOf(closing);
      this.openPanel('settings');
    }
  }

  private async loadSaves(): Promise<void> {
    const profile = this.store.profile();
    try {
      if (!profile) throw new Error('sem perfil');
      const res = await fetch(`/api/saves?profile=${encodeURIComponent(profile.id)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { saves: SaveSummary[] };
      this.saves = body.saves;
    } catch {
      this.saves = [];
      this.showToast('Não foi possível ler os dados salvos', 'error');
    }
    this.saveIndex = clamp(this.saveIndex, 0, Math.max(0, this.saves.length - 1));
    if (this.panel === 'saves') this.renderPanel();
  }

  /** X no painel: o primeiro aperto pede confirmação, o segundo apaga. */
  private async deleteSelectedSave(): Promise<void> {
    const save = this.saves?.[this.saveIndex];
    const profile = this.store.profile();
    if (!save || !profile) return;
    if (this.confirmDelete !== save.id) {
      this.confirmDelete = save.id;
      this.sounds.error();
      this.renderPanel();
      return;
    }
    this.confirmDelete = null;
    try {
      const res = await fetch(`/api/saves/${encodeURIComponent(profile.id)}/${encodeURIComponent(save.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok && res.status !== 404) throw new Error(String(res.status));
      this.sounds.back();
      this.showToast(`Progresso de “${save.name}” apagado`);
    } catch {
      this.sounds.error();
      this.showToast('Não foi possível apagar', 'error');
    }
    await this.loadSaves();
  }

  private renderPanel(): void {
    if (this.panel === 'saves') {
      let body: string;
      if (this.saves === null) {
        body = `<p class="muted">Carregando…</p>`;
      } else if (this.saves.length === 0) {
        body = `<p class="muted">Nenhum jogo tem progresso salvo neste perfil ainda.</p>`;
      } else {
        body = `<ul class="save-list">${this.saves
          .map((s, i) => {
            const confirming = this.confirmDelete === s.id;
            return (
              `<li class="${i === this.saveIndex ? 'selected' : ''}${confirming ? ' confirming' : ''}" data-index="${i}">` +
              `<span class="save-name">${escapeHtml(s.name)}</span>` +
              `<span class="save-meta">${confirming ? 'Aperte X de novo para apagar' : [formatDate(s.updatedAt), this.playtime.get(s.id) ? `${formatPlaytime(this.playtime.get(s.id)!)} de jogo` : '', formatBytes(s.bytes)].filter(Boolean).join(' · ')}</span>` +
              `<button class="save-delete" data-index="${i}" title="Apagar progresso">${icons.trash}</button></li>`
            );
          })
          .join('')}</ul>`;
      }
      const owner = this.store.profile();
      this.el.panel.innerHTML = `
        <h2>${icons.save} Dados salvos${owner ? ` de ${escapeHtml(owner.name)}` : ''}</h2>
        ${body}
        <p class="muted">O progresso fica guardado no console, não no cartucho, e é separado por perfil. Apagar não tem volta.</p>`;
      this.el.panel.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
      this.el.panel.querySelectorAll<HTMLElement>('.save-list li').forEach((li) =>
        li.addEventListener('click', (e) => {
          const index = Number(li.dataset.index);
          const onDelete = (e.target as HTMLElement).closest('.save-delete');
          if (index !== this.saveIndex) {
            this.saveIndex = index;
            this.confirmDelete = null;
            this.sounds.move();
          }
          if (onDelete) void this.deleteSelectedSave();
          else this.renderPanel();
        }),
      );
      this.renderHints();
    } else if (this.panel === 'controllers') {
      this.ctrlPanel.render(this.el.panel);
      this.renderHints();
    } else if (this.panel === 'bluetooth') {
      this.btPanel.render(this.el.panel);
      this.renderHints();
    } else if (this.panel === 'wifi') {
      this.wifiPanel.render(this.el.panel);
      this.renderHints();
    } else if (this.panel === 'activity') {
      this.activityPanel.render();
    } else if (this.panel === 'trophies') {
      this.trophiesPanel.render();
    } else if (this.panel === 'backup') {
      this.backupPanel.render();
    } else if (this.panel === 'update') {
      this.updatePanel.render();
    } else if (this.panel === 'reset') {
      this.resetPanel.render();
    } else if (this.panel === 'game') {
      this.gamePage.render();
    } else if (this.panel === 'captures') {
      this.capturesPanel.render();
    } else if (this.panel === 'power') {
      this.powerPanel.render();
    } else if (this.panel === 'settings') {
      const { cartridge } = this.store.get();
      this.el.panel.innerHTML = `
        <h2>${icons.settings} Configurações</h2>
        ${this.renderSoundRows()}
        <div class="setting-row${this.isSettingsRow('screensaver') ? ' selected' : ''}">
          <span class="setting-name">Protetor de tela</span>
          <span class="setting-choice">
            <button class="sc-prev" data-act="ss-prev" title="Menos tempo">${icons.chevronLeft}</button>
            <b>${screensaverLabel(this.actions.screensaver.setting)}</b>
            <button class="sc-next" data-act="ss-next" title="Mais tempo">${icons.chevronLeft}</button>
          </span>
          <span class="setting-help">${
            this.actions.screensaver.setting === 0
              ? 'A tela nunca escurece sozinha. Cuidado com TVs OLED.'
              : 'Sem ninguém mexer nesse tempo, a tela escurece e mostra só o relógio. Jogando, espera pelo menos 15 minutos.'
          }</span>
        </div>
        ${this.renderResolutionRow()}
        <div class="setting-row${this.isSettingsRow('bluetooth') ? ' selected' : ''}">
          <span class="setting-name">Bluetooth</span>
          <span class="setting-choice"><b>${bluetoothSummary(this.store.get().bluetooth)}</b></span>
          <span class="setting-help">Fones, teclados e mouses sem fio. Os controles ficam em Controles.</span>
        </div>
        <div class="setting-row${this.isSettingsRow('update') ? ' selected' : ''}">
          <span class="setting-name">Atualização do sistema</span>
          <span class="setting-choice"><b>${updateSummary(this.store.get().update)}</b></span>
          <span class="setting-help">${
            this.store.get().update?.available
              ? 'Tem versão nova: aperte A para ver as novidades e instalar.'
              : 'Aperte A para procurar uma versão nova (o console também procura sozinho uma vez por dia).'
          }</span>
        </div>
        <div class="setting-row${this.isSettingsRow('backup') ? ' selected' : ''}">
          <span class="setting-name">Backup no pendrive</span>
          <span class="setting-choice"><b>${this.store.get().backup?.drive ? escapeHtml(this.store.get().backup!.drive!.name) : 'Sem pendrive'}</b></span>
          <span class="setting-help">${
            this.store.get().backup?.current
              ? `Guarda ${backupSummary(this.store.get().backup!.current!, true)} num pendrive comum, e traz de volta.`
              : 'Guarda perfis, saves e capturas num pendrive comum, e traz de volta.'
          }</span>
        </div>
        <div class="setting-row danger${this.isSettingsRow('reset') ? ' selected' : ''}">
          <span class="setting-name">Restaurar padrão de fábrica</span>
          <span class="setting-choice"><b>Apagar dados</b></span>
          <span class="setting-help">Apaga perfis, saves, Wi-Fi e aparelhos pareados. Para dar o console a outra pessoa.</span>
        </div>
        <dl class="info">
          <dt>Versão</dt><dd>Playzin ${escapeHtml(this.store.get().update?.version ?? '…')}</dd>
          <dt>Perfil</dt><dd>${escapeHtml(this.store.profile()?.name ?? 'Nenhum')} · ${this.store.get().profiles?.length ?? 0} de 4 no console</dd>
          <dt>Tempo de jogo</dt><dd>${this.playtimeTotal > 0 ? `${formatPlaytime(this.playtimeTotal)} no total` : 'Nada ainda'}</dd>
          <dt>Sistema</dt><dd>${this.connected ? 'Conectado' : 'Desconectado'}</dd>
          <dt>Rede</dt><dd>${networkLabel(this.store.get().wifi)}</dd>
          <dt>Cartucho</dt><dd>${cartridge ? `${escapeHtml(cartridge.manifest.name)} v${escapeHtml(cartridge.manifest.version)}` : 'Nenhum'}</dd>
          <dt>Jogos na lista</dt><dd>${this.library.list().length}</dd>
          <dt>Resolução</dt><dd>${window.innerWidth}×${window.innerHeight}</dd>
        </dl>`;
      const clicks: Record<string, () => void> = {
        'ss-prev': () => this.changeScreensaver(-1),
        'ss-next': () => this.changeScreensaver(1),
        'vol-down': () => this.changeVolume(-1),
        'vol-up': () => this.changeVolume(1),
        'out-prev': () => this.changeOutput(-1),
        'out-next': () => this.changeOutput(1),
        'res-prev': () => this.changeResolution(-1),
        'res-next': () => this.changeResolution(1),
        'res-apply': () => void this.applyResolution(),
        'res-keep': () => void this.confirmResolution(),
        'res-undo': () => void this.revertResolution(),
      };
      this.el.panel.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
        b.addEventListener('click', () => clicks[b.dataset.act!]?.());
      });
    }
  }

  // ---------------------------------------------------------------- barra de status / rodapé

  private renderStatus(): void {
    const { status } = this.store.get();
    // Ícone da barra superior: sinal do Wi-Fi do console. Sem conexão com o sistema, fica vermelho.
    const wifi = this.store.get().wifi;
    if (!this.connected) {
      this.el.net.innerHTML = icons.wifiOff;
      this.el.net.title = 'Sem conexão com o sistema';
    } else if (wifi?.available) {
      this.el.net.innerHTML = wifi.current ? signalIcon(wifi.current.signal) : icons.wifiOff;
      this.el.net.title = wifi.current ? `Wi-Fi: ${wifi.current.ssid}` : 'Sem Wi-Fi';
    } else {
      this.el.net.innerHTML = ''; // no PC, a internet é do próprio computador
    }
    this.el.net.classList.toggle('off', !this.connected);
    this.el.net.classList.toggle('muted-icon', this.connected && Boolean(wifi?.available) && !wifi?.current);
    const bt = this.store.get().bluetooth;
    this.el.connState.textContent =
      !this.connected || status === 'connecting'
        ? 'Conectando ao sistema…'
        : bt?.autoPair
          ? 'Procurando controles Bluetooth: coloque o controle em modo de pareamento'
          : '';
  }

  private renderHints(): void {
    const hint = (glyph: string, label: string) => `<span class="hint"><span class="glyph">${glyph}</span>${label}</span>`;
    let html = '';
    if (this.profileScreen?.isOpen) {
      html = this.profileScreen.hints(hint);
    } else if (this.panel === 'controllers') {
      html = this.ctrlPanel.hints(hint);
    } else if (this.panel === 'bluetooth') {
      html = this.btPanel.hints(hint);
    } else if (this.panel === 'wifi') {
      html = this.wifiPanel.hints(hint);
    } else if (this.panel === 'activity') {
      html = this.activityPanel.hints(hint);
    } else if (this.panel === 'trophies') {
      html = this.trophiesPanel.hints(hint);
    } else if (this.panel === 'backup') {
      html = this.backupPanel.hints(hint);
    } else if (this.panel === 'update') {
      html = this.updatePanel.hints(hint);
    } else if (this.panel === 'reset') {
      html = this.resetPanel.hints(hint);
    } else if (this.panel === 'game') {
      html = this.gamePage.hints(hint);
    } else if (this.panel === 'captures') {
      html = this.capturesPanel.hints(hint);
    } else if (this.panel === 'power') {
      html = this.powerPanel.hints(hint);
    } else if (this.panel === 'saves') {
      html = (this.saves?.length ? hint('X', 'Apagar progresso') : '') + hint('B', 'Voltar');
    } else if (this.panel === 'settings') {
      const row = SETTINGS_ROWS[this.settingsRow];
      const ready = this.actions.audio.ready;
      html =
        row === 'resolution'
          ? this.resolutionHints(hint)
          : row === 'volume'
          ? (ready ? hint('↔', 'Volume') : '') + hint('B', 'Voltar')
          : row === 'output'
            ? (ready && (this.store.get().audio?.outputs.length ?? 0) > 1 ? hint('↔', 'Trocar a saída') : '') + hint('B', 'Voltar')
            : row !== 'screensaver'
              ? hint('A', 'Abrir') + hint('B', 'Voltar')
              : hint('↔', 'Protetor de tela') + hint('X', 'Ver agora') + hint('B', 'Voltar');
    } else if (this.panel) {
      html = hint('B', 'Voltar');
    } else if (this.row === 'profile') {
      html = hint('A', 'Trocar de perfil');
    } else if (this.row === 'system') {
      html = hint('A', 'OK');
    } else {
      const tile = this.tiles[this.tileIndex];
      if (tile?.kind === 'cartridge') html = hint('Y', 'Detalhes') + hint('A', 'Jogar');
      else if (tile?.kind === 'recent') html = hint('X', 'Remover da lista') + hint('A', 'Detalhes');
      else html = hint('A', 'OK');
    }
    this.el.hints.innerHTML = html;
  }

  private revealPending = false;

  private scheduleReveal(): void {
    if (this.revealPending || !FOLLOW_SELECTION.has(this.panel)) return;
    this.revealPending = true;
    requestAnimationFrame(() => {
      this.revealPending = false;
      if (FOLLOW_SELECTION.has(this.panel)) revealSelection(this.el.panel);
    });
  }

  private isSettingsRow(row: SettingsRow): boolean {
    return SETTINGS_ROWS[this.settingsRow] === row;
  }

  /** Volume e saída de som, no topo de Configurações. */
  private renderSoundRows(): string {
    const audio = this.store.get().audio;
    const output = this.actions.audio.output;
    const sel = (row: SettingsRow) => (this.isSettingsRow(row) ? ' selected' : '');
    if (!audio?.available || !output) {
      const problem = audio?.problem ?? (audio ? 'Nenhuma saída de som encontrada.' : 'Carregando…');
      return `
        <div class="setting-row${sel('volume')}">
          <span class="setting-name">Volume</span>
          <span class="setting-choice"><b>${audio ? 'Indisponível' : '…'}</b></span>
          <span class="setting-help">${escapeHtml(problem)}</span>
        </div>
        <div class="setting-row${sel('output')}">
          <span class="setting-name">Saída de som</span>
          <span class="setting-choice"><b>—</b></span>
          <span class="setting-help">Fones e caixas de som Bluetooth se pareiam em Bluetooth, logo abaixo.</span>
        </div>`;
    }
    const many = audio.outputs.length > 1;
    return `
      <div class="setting-row${sel('volume')}">
        <span class="setting-name">Volume</span>
        <span class="setting-choice volume-choice">
          <button class="sc-prev" data-act="vol-down" title="Mais baixo">${icons.chevronLeft}</button>
          <span class="volume-icon">${audio.volume === 0 ? icons.volumeOff : icons.volume}</span>${volumeBar(audio.volume)}
          <button class="sc-next" data-act="vol-up" title="Mais alto">${icons.chevronLeft}</button>
        </span>
        <span class="setting-help">Do som que sai em ${escapeHtml(output.name)}. Jogando, dá para mudar no menu rápido.</span>
      </div>
      <div class="setting-row${sel('output')}">
        <span class="setting-name">Saída de som</span>
        <span class="setting-choice">
          ${many ? `<button class="sc-prev" data-act="out-prev" title="Saída anterior">${icons.chevronLeft}</button>` : ''}
          <b class="output-name">${outputIcon(output)}${escapeHtml(output.name)}</b>
          ${many ? `<button class="sc-next" data-act="out-next" title="Próxima saída">${icons.chevronLeft}</button>` : ''}
        </span>
        <span class="setting-help">${
          output.kind === 'bluetooth'
            ? 'Quando o fone desconectar, o som volta sozinho para a TV.'
            : 'Um fone ou caixa de som Bluetooth vira a saída sozinho quando conecta (pareie em Bluetooth, logo abaixo).'
        }</span>
      </div>`;
  }

  /** ←/→ na linha Volume. */
  private changeVolume(direction: -1 | 1): void {
    if (this.actions.audio.step(direction)) {
      this.sounds.move(); // já no volume novo: serve de amostra
      this.renderPanel();
    }
  }

  /** ←/→ na linha Saída de som. */
  private changeOutput(direction: -1 | 1): void {
    if (this.actions.audio.cycleOutput(direction)) {
      this.sounds.move();
      this.renderPanel();
    }
  }

  // ---------------------------------------------------------------- resolução da tela

  /** "auto" primeiro (a máxima, o padrão), depois as menores que a TV aceita. */
  private resolutionChoices(display: DisplayState): string[] {
    return ['auto', ...display.options.map((o) => o.id)];
  }

  private resolutionLabel(display: DisplayState, id: string): string {
    if (id === 'auto') return display.native ? `Automática (${display.native.width}×${display.native.height})` : 'Automática';
    const option = display.options.find((o) => o.id === id);
    return option ? `${option.label} (${option.width}×${option.height})` : id.replace('x', '×');
  }

  private renderResolutionRow(): string {
    const display = this.store.get().display;
    const sel = this.isSettingsRow('resolution') ? ' selected' : '';
    if (!display?.available) {
      return `
        <div class="setting-row${sel}">
          <span class="setting-name">Resolução da tela</span>
          <span class="setting-choice"><b>${display ? 'Indisponível' : '…'}</b></span>
          <span class="setting-help">${escapeHtml(display?.problem ?? 'Carregando…')}</span>
        </div>`;
    }
    if (display.pending) {
      const seconds = Math.max(0, Math.ceil((display.pending.expiresAt - Date.now()) / 1000));
      return `
        <div class="setting-row resolution-confirm${sel}">
          <span class="setting-name">Manter esta resolução?</span>
          <span class="setting-choice">
            <b>${escapeHtml(this.resolutionLabel(display, display.pending.setting))}</b>
          </span>
          <span class="setting-help">
            A anterior volta sozinha em <b class="res-countdown">${seconds} s</b>.
            <button class="res-btn" data-act="res-keep">Manter</button>
            <button class="res-btn" data-act="res-undo">Desfazer</button>
          </span>
        </div>`;
    }
    const choices = this.resolutionChoices(display);
    const shown = this.displayChoice ?? display.setting;
    const index = choices.indexOf(shown);
    const changed = this.displayChoice !== null && this.displayChoice !== display.setting;
    const help = this.displayBusy
      ? 'Trocando a resolução… a TV pode piscar por alguns segundos.'
      : changed
        ? 'Aperte A para usar esta resolução. Se a TV ficar sem imagem, a anterior volta sozinha em 15 segundos.'
        : choices.length === 1
          ? 'Esta TV não aceita uma resolução menor que esta.'
          : 'Uma resolução menor deixa os jogos mais leves numa TV 4K. A TV amplia a imagem para a tela toda.';
    return `
      <div class="setting-row${sel}">
        <span class="setting-name">Resolução da tela</span>
        <span class="setting-choice">
          ${index > 0 ? `<button class="sc-prev" data-act="res-prev" title="Maior">${icons.chevronLeft}</button>` : ''}
          <b>${escapeHtml(this.resolutionLabel(display, shown))}</b>
          ${index < choices.length - 1 ? `<button class="sc-next" data-act="res-next" title="Menor">${icons.chevronLeft}</button>` : ''}
          ${changed ? '<button class="res-btn" data-act="res-apply">Aplicar</button>' : ''}
        </span>
        <span class="setting-help">${help}</span>
      </div>`;
  }

  private resolutionHints(hint: (glyph: string, label: string) => string): string {
    const display = this.store.get().display;
    if (display?.pending) return hint('A', 'Manter') + hint('B', 'Desfazer');
    if (!display?.available || this.displayBusy) return hint('B', 'Voltar');
    const changed = this.displayChoice !== null && this.displayChoice !== display.setting;
    return (display.options.length > 0 ? hint('↔', 'Resolução') : '') + (changed ? hint('A', 'Aplicar') : '') + hint('B', 'Voltar');
  }

  /** ←/→: só escolhe (a TV não pisca a cada aperto); A aplica. */
  private changeResolution(direction: -1 | 1): void {
    const display = this.store.get().display;
    if (!display?.available || display.pending || this.displayBusy) return;
    const choices = this.resolutionChoices(display);
    const current = choices.indexOf(this.displayChoice ?? display.setting);
    const next = clamp(current + direction, 0, choices.length - 1);
    if (next === current) return;
    this.displayChoice = choices[next] === display.setting ? null : choices[next]!;
    this.sounds.move();
    this.renderPanel();
    this.renderHints();
  }

  private async applyResolution(): Promise<void> {
    const setting = this.displayChoice;
    if (setting === null || this.displayBusy) return;
    this.displayBusy = true;
    this.sounds.select();
    this.renderPanel();
    this.renderHints();
    try {
      const state = await this.postDisplay('', { setting });
      this.displayChoice = null;
      this.store.update({ display: state });
    } catch (err) {
      this.showToast((err as Error).message, 'error');
    } finally {
      this.displayBusy = false;
      if (this.panel === 'settings') this.renderPanel();
      this.renderHints();
    }
  }

  private async confirmResolution(): Promise<void> {
    try {
      this.store.update({ display: await this.postDisplay('/confirm') });
      this.sounds.select();
      this.showToast('Resolução da tela trocada');
    } catch (err) {
      this.showToast((err as Error).message, 'error');
    }
  }

  private async revertResolution(): Promise<void> {
    try {
      this.store.update({ display: await this.postDisplay('/revert') });
      this.sounds.back();
    } catch (err) {
      this.showToast((err as Error).message, 'error');
    }
  }

  private async postDisplay(route: string, body: object = {}): Promise<DisplayState> {
    const res = await fetch(`/api/display${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as DisplayState & { error?: string };
    if (!res.ok) throw new Error(json.error ?? 'Não foi possível trocar a resolução');
    return json;
  }

  /** Configurações abriu: a TV pode ter sido trocada desde o boot. */
  private async refreshDisplay(): Promise<void> {
    try {
      const res = await fetch('/api/display', { cache: 'no-store' });
      if (res.ok) this.store.update({ display: (await res.json()) as DisplayState });
    } catch {
      /* sem o daemon: a linha mostra o último estado */
    }
  }

  private onDisplay(display: DisplayState | null, prev: DisplayState | null): void {
    // A escolha com ←/→ não existe mais nesta TV.
    if (this.displayChoice && display && !this.resolutionChoices(display).includes(this.displayChoice)) this.displayChoice = null;
    if (display?.pending && !prev?.pending) {
      // A TV acabou de trocar: vai para a linha da resolução e conta o tempo para confirmar.
      this.settingsRow = SETTINGS_ROWS.indexOf('resolution');
      window.clearInterval(this.displayTimer);
      this.displayTimer = window.setInterval(() => {
        if (this.panel === 'settings') {
          const el = this.el.panel.querySelector('.res-countdown');
          const pending = this.store.get().display?.pending;
          if (el && pending) el.textContent = `${Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000))} s`;
        }
      }, 250);
    }
    if (!display?.pending) window.clearInterval(this.displayTimer);
    if (this.panel === 'settings') {
      this.renderPanel();
      this.renderHints();
    }
  }

  /** A em Configurações: Bluetooth, atualização e backup abrem o painel deles. */
  private openFromSettings(panel: SettingsPanel): void {
    this.sounds.select();
    this.closePanel(true);
    this.openPanel(panel);
  }

  /** ←/→ em Configurações: tempo do protetor de tela. */
  private changeScreensaver(delta: number): void {
    const current = SCREENSAVER_OPTIONS.indexOf(this.actions.screensaver.setting);
    const next = clamp(current + delta, 0, SCREENSAVER_OPTIONS.length - 1);
    if (next === current) return;
    this.actions.screensaver.set(SCREENSAVER_OPTIONS[next]!);
    this.sounds.move();
    this.renderPanel();
  }

  private updateClock(): void {
    this.el.clock.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  private updatePads(): void {
    const count = getConnectedGamepads().length;
    // Bateria de cada controle Bluetooth ligado (os que informam), ao lado da contagem.
    const batteries = connectedPads(this.store.get().bluetooth)
      .filter((d) => d.battery !== null)
      .slice(0, 4)
      .map(
        (d) =>
          `<span class="pad-battery${isLow(d) ? ' low' : ''}" title="${escapeHtml(d.name)}: ${d.battery}%">` +
          `${batteryIcon(d.battery!, d.charging)}</span>`,
      )
      .join('');
    const html = count > 0 ? `${icons.gamepad}<b>${count}</b>${batteries}` : batteries;
    if (this.el.pads.innerHTML !== html) this.el.pads.innerHTML = html;
    if (this.panel === 'controllers') this.renderPanel();
  }

  private showToast(text: string, kind: 'info' | 'error' = 'info'): void {
    this.el.toast.textContent = text;
    this.el.toast.classList.toggle('error', kind === 'error');
    this.el.toast.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.el.toast.classList.remove('visible'), 3500);
  }

  // ---------------------------------------------------------------- input

  private loop = (): void => {
    this.rafId = undefined;
    this.idleTimer = undefined;
    if (!this.active) return;
    this.input.update();
    const now = performance.now();
    if (ACTIONS.some((a) => this.input.isDown(a))) {
      this.lastActivity = now;
      if (this.idle) this.setIdle(false);
    } else if (!this.idle && now - this.lastActivity > IDLE_AFTER_MS && !this.splash.isOpen) {
      this.setIdle(true);
    }
    // Ocioso: um timer basta (e não pede quadros ao Chromium). Senão, a cada quadro.
    if (this.idle) this.idleTimer = window.setTimeout(this.loop, IDLE_POLL_MS);
    else this.rafId = requestAnimationFrame(this.loop);
    if (++this.frame % 30 === 0) this.updatePads();
    // Protetor de tela na tela (ou acabou de acordar): o aperto que acorda não faz nada no menu.
    if (this.actions.screensaver.blocksInput) {
      this.held = null;
      return;
    }
    // Desligando: nada responde (no simulado, com a tela "apagada", qualquer botão liga de novo).
    if (this.powerScreen.isOpen) {
      if (SKIP_ACTIONS.some((a) => this.input.justPressed(a))) this.powerScreen.wake();
      return;
    }
    // Abertura na tela: qualquer botão pula, e o aperto não vaza para o menu.
    if (this.splash.isOpen) {
      if (SKIP_ACTIONS.some((a) => this.input.justPressed(a))) this.splash.skip();
      return;
    }
    // Teclado virtual aberto: ele recebe todo o input até fechar.
    if (this.keyboard.isOpen) return this.keyboard.update();
    if (this.profileScreen.isOpen) {
      this.profileScreen.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      return;
    }

    if (this.panel === 'wifi') {
      const result = this.wifiPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'activity') {
      const result = this.activityPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'trophies') {
      const result = this.trophiesPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'backup') {
      const result = this.backupPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'reset') {
      const result = this.resetPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        isDown: (a) => this.input.isDown(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'update') {
      const result = this.updatePanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'game') {
      const result = this.gamePage.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'captures') {
      const result = this.capturesPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'power') {
      const result = this.powerPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'controllers') {
      const result = this.ctrlPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'bluetooth') {
      const result = this.btPanel.handleInput({
        justPressed: (a) => this.input.justPressed(a),
        repeatPressed: (a) => this.repeatPressed(a),
      });
      if (result === 'close') this.closePanel();
      return;
    }
    if (this.panel === 'saves') {
      if (this.input.justPressed('back')) return this.closePanel();
      if (this.input.justPressed('action')) void this.deleteSelectedSave();
      const count = this.saves?.length ?? 0;
      for (const [action, , dy] of DIRECTIONS) {
        if (dy === 0 || !this.repeatPressed(action) || count === 0) continue;
        const next = clamp(this.saveIndex + dy, 0, count - 1);
        if (next !== this.saveIndex) {
          this.saveIndex = next;
          this.confirmDelete = null;
          this.sounds.move();
          this.renderPanel();
        }
      }
      return;
    }
    if (this.panel === 'settings') {
      // "Manter esta resolução?": só A (manter) e B (desfazer) até responder ou o tempo acabar.
      if (this.store.get().display?.pending) {
        if (this.input.justPressed('confirm')) void this.confirmResolution();
        else if (this.input.justPressed('back')) void this.revertResolution();
        return;
      }
      if (this.input.justPressed('back')) return this.closePanel();
      for (const [action, dy] of [['up', -1], ['down', 1]] as const) {
        if (!this.repeatPressed(action)) continue;
        const next = clamp(this.settingsRow + dy, 0, SETTINGS_ROWS.length - 1);
        if (next !== this.settingsRow) {
          this.settingsRow = next;
          this.sounds.move();
          this.renderPanel();
          this.renderHints();
        }
      }
      const row = SETTINGS_ROWS[this.settingsRow];
      if (opensPanel(row) && this.input.justPressed('confirm')) return this.openFromSettings(row);
      if (row === 'resolution' && this.input.justPressed('left')) this.changeResolution(-1);
      if (row === 'resolution' && this.input.justPressed('right')) this.changeResolution(1);
      if (row === 'resolution' && this.input.justPressed('confirm')) {
        if (this.displayChoice !== null) return void this.applyResolution();
        return this.closePanel();
      }
      if (this.input.justPressed('confirm')) return this.closePanel();
      if (row === 'volume' && this.repeatPressed('left')) this.changeVolume(-1);
      if (row === 'volume' && this.repeatPressed('right')) this.changeVolume(1);
      if (row === 'output' && this.input.justPressed('left')) this.changeOutput(-1);
      if (row === 'output' && this.input.justPressed('right')) this.changeOutput(1);
      if (row === 'screensaver' && this.repeatPressed('left')) this.changeScreensaver(-1);
      if (row === 'screensaver' && this.repeatPressed('right')) this.changeScreensaver(1);
      if (this.input.justPressed('action')) this.actions.screensaver.start();
      return;
    }
    if (this.panel) {
      if (this.input.justPressed('back') || this.input.justPressed('confirm')) this.closePanel();
      return;
    }

    // Verticais primeiro: "cima + esquerda" no mesmo frame troca de linha e depois anda.
    for (const [action, dx, dy] of DIRECTIONS) {
      if (this.repeatPressed(action)) this.move(dx, dy);
    }
    if (this.input.justPressed('confirm')) this.activate();
    if (this.input.justPressed('action')) this.secondaryAction();
    if (this.input.justPressed('special')) this.openGameDetails();
  };

  /** Direcional com repetição ao segurar (como em qualquer menu de console). */
  private repeatPressed(action: Action): boolean {
    const now = performance.now();
    if (this.input.justPressed(action)) {
      this.held = { action, since: now, last: now };
      return true;
    }
    if (this.held?.action === action) {
      if (!this.input.isDown(action)) {
        this.held = null;
        return false;
      }
      if (now - this.held.since > REPEAT_DELAY_MS && now - this.held.last > REPEAT_RATE_MS) {
        this.held.last = now;
        return true;
      }
    }
    return false;
  }
}

const DIRECTIONS: [Action, number, number][] = [
  ['up', 0, -1],
  ['down', 0, 1],
  ['left', -1, 0],
  ['right', 1, 0],
];

function tileSignature(tile: Tile): string {
  if (tile.kind === 'cartridge') return `${tile.key}:${tile.cartridge.slotId}:${tile.cartridge.coverUrl ?? (tile.entry?.cover ? 'c' : '')}`;
  if (tile.kind === 'recent') return `${tile.key}:${tile.entry.name}:${tile.entry.cover?.length ?? 0}`;
  return tile.key;
}

/** Capa gerada para jogos sem cover: cor estável a partir do id + iniciais. */
function generatedArt(id: string, name: string): HTMLElement {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const div = document.createElement('div');
  div.className = 'generated-art';
  div.style.background = `linear-gradient(135deg, hsl(${hue} 70% 52%), hsl(${(hue + 50) % 360} 65% 32%))`;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  div.innerHTML = `<span class="initials">${escapeHtml(initials)}</span><span class="art-name">${escapeHtml(name)}</span>`;
  return div;
}

function networkLabel(wifi: import('@playzin/shared').WifiState | null): string {
  if (!wifi?.available) return 'Internet do computador';
  if (!wifi.current) return 'Sem Wi-Fi';
  return `${escapeHtml(wifi.current.ssid)}${wifi.current.ip ? ` · ${escapeHtml(wifi.current.ip)}` : ''}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `Hoje, ${time}` : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, ${time}`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}


function lastProfile(): string | null {
  try {
    return localStorage.getItem(LAST_PROFILE_KEY);
  } catch {
    return null;
  }
}

function rememberProfile(id: string): void {
  try {
    localStorage.setItem(LAST_PROFILE_KEY, id);
  } catch {
    /* sem localStorage: o console só não lembra quem jogou por último */
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Resumo da atualização para a linha de Configurações. */
function updateSummary(u: import('@playzin/shared').UpdateState | null): string {
  if (!u) return '…';
  if (!u.supported) return `Playzin ${escapeHtml(u.version)}`;
  if (u.phase === 'downloading') return `Baixando… ${Math.round(u.progress * 100)}%`;
  if (u.phase === 'ready' && u.available) return `${escapeHtml(u.available.version)} pronta para instalar`;
  if (u.available) return `Nova: ${escapeHtml(u.available.version)}`;
  return `Playzin ${escapeHtml(u.version)} · em dia`;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Linha Bluetooth de Configurações: os aparelhos que não são controles. */
function bluetoothSummary(bt: ConsoleState['bluetooth']): string {
  if (!bt) return '…';
  if (!bt.available) return 'Sem Bluetooth';
  const others = bt.devices.filter((d) => d.paired && d.kind !== 'gamepad');
  const on = others.filter((d) => d.connected).length;
  if (others.length === 0) return 'Nenhum aparelho';
  return on > 0 ? `${on} conectado${on > 1 ? 's' : ''}` : `${others.length} pareado${others.length > 1 ? 's' : ''}`;
}

/** Ícone da saída de som (TV, fone com fio ou Bluetooth). */
function outputIcon(o: AudioOutput): string {
  return o.kind === 'hdmi' ? icons.tv : o.kind === 'bluetooth' || o.kind === 'jack' ? icons.headphones : icons.volume;
}
