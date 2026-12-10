import fs from 'node:fs';
import { CartridgeManager } from './cartridge-manager.js';
import { loadConfig } from './config.js';
import { BluezBackend } from './bluetooth/bluez.js';
import { BluetoothController } from './bluetooth/controller.js';
import { MockBackend } from './bluetooth/mock.js';
import type { BluetoothBackend } from './bluetooth/types.js';
import { AchievementStore } from './achievements-store.js';
import { AudioController } from './audio/controller.js';
import { MockAudioBackend } from './audio/mock.js';
import { PipewireBackend } from './audio/pipewire.js';
import type { AudioBackend } from './audio/types.js';
import { PlaytimeStore } from './playtime-store.js';
import { LogindBackend, MockPowerBackend, PowerController, type PowerBackend } from './power.js';
import { PhoneHub } from './phone/hub.js';
import { Updater } from './update/updater.js';
import { BackupManager } from './backup.js';
import { BackgroundStore } from './background-store.js';
import { FactoryReset } from './factory-reset.js';
import { DisplayController, MockDisplayBackend, WlrRandrBackend, type DisplayBackend } from './display.js';
import { REPO_ROOT } from './config.js';
import { ProfileStore } from './profile-store.js';
import { SaveStore } from './save-store.js';
import { ScreenshotStore } from './screenshot-store.js';
import { WifiController } from './wifi/controller.js';
import { MockWifiBackend } from './wifi/mock.js';
import { NetworkManagerBackend } from './wifi/networkmanager.js';
import type { WifiBackend } from './wifi/types.js';
import { createServer } from './server.js';
import { DirectorySource } from './sources/directory.js';
import type { CartridgeSource } from './sources/types.js';
import { UdisksSource } from './sources/udisks.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const manager = new CartridgeManager({
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });
  const saves = new SaveStore(config.savesDir);
  await saves.init();
  const profiles = new ProfileStore(config.profilesFile, saves);
  await profiles.init();
  const playtime = new PlaytimeStore(config.savesDir);
  const achievements = new AchievementStore(config.savesDir);
  const screenshots = new ScreenshotStore(config.screenshotsDir);

  // O que existe neste sistema: tudo de uma vez (no boot, cada pergunta ao D-Bus pode demorar).
  // INVOCATION_ID: o systemd define para os serviços. Rodando à mão (npm start), é o PC de alguém.
  const underSystemd = Boolean(process.env.INVOCATION_ID);
  const [hasBluez, hasNetworkManager, hasLogind, hasUdisks] = await Promise.all([
    config.bluetooth === 'auto' ? BluezBackend.isAvailable() : false,
    config.wifi === 'auto' ? NetworkManagerBackend.isAvailable() : false,
    config.power === 'auto' && underSystemd ? LogindBackend.isAvailable() : false,
    config.sourceMode === 'auto' ? UdisksSource.isAvailable() : false,
  ]);
  const probedAt = process.uptime();

  let backend: BluetoothBackend | null = null;
  if (config.bluetooth === 'mock') backend = new MockBackend();
  else if (config.bluetooth === 'bluez' || (config.bluetooth === 'auto' && hasBluez)) {
    backend = new BluezBackend();
  }
  const bluetooth = new BluetoothController(backend, {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });

  let wifiBackend: WifiBackend | null = null;
  if (config.wifi === 'mock') wifiBackend = new MockWifiBackend();
  else if (config.wifi === 'networkmanager' || (config.wifi === 'auto' && hasNetworkManager)) {
    wifiBackend = new NetworkManagerBackend();
  }
  const wifi = new WifiController(wifiBackend, {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });

  let powerBackend: PowerBackend | null = null;
  if (config.power === 'mock') powerBackend = new MockPowerBackend();
  else if (config.power === 'logind') powerBackend = new LogindBackend();
  else if (config.power === 'auto') {
    powerBackend = underSystemd && hasLogind ? new LogindBackend() : new MockPowerBackend();
  }
  const power = new PowerController(powerBackend, {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });

  // Som: PipeWire no Pi (o setup.sh instala); simulado no PC de quem desenvolve.
  let audioBackend: AudioBackend | null = null;
  if (config.audio === 'mock') audioBackend = new MockAudioBackend();
  else if (config.audio === 'pipewire' || (config.audio === 'auto' && PipewireBackend.isAvailable())) audioBackend = new PipewireBackend();
  else if (config.audio === 'auto' && !underSystemd) audioBackend = new MockAudioBackend();
  const audio = new AudioController(
    audioBackend,
    { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
    config.audio === 'none'
      ? 'Controle de som desligado.'
      : // Com o serviço de manutenção, a atualização instala o PipeWire; sem ele, só o setup.
        fs.existsSync('/etc/systemd/system/playzin-system.service')
        ? 'Falta o PipeWire (o sistema de som). Ele é instalado pela atualização do sistema; se não vier, veja journalctl -u playzin-system.'
        : 'Falta o PipeWire (o sistema de som). Rode o setup de novo no Pi uma vez: sudo ./scripts/pi/setup.sh',
  );
  // O simulado cria saídas para os fones pareados; o PipeWire olha o som de novo quando o Bluetooth muda.
  bluetooth.on('state', (state) => audio.bluetoothChanged(state.devices));

  // Resolução da TV: wlr-randr no Pi (falando com o cage); uma TV 4K simulada no PC de quem desenvolve.
  let displayBackend: DisplayBackend | null = null;
  if (config.display === 'mock') displayBackend = new MockDisplayBackend();
  else if (config.display === 'wlr-randr' || (config.display === 'auto' && WlrRandrBackend.isAvailable())) displayBackend = new WlrRandrBackend();
  else if (config.display === 'auto' && !underSystemd) displayBackend = new MockDisplayBackend();
  const display = new DisplayController(
    displayBackend,
    config.displayFile,
    { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
    config.display === 'none'
      ? 'Troca de resolução desligada.'
      : 'Falta o wlr-randr (o programa que troca a resolução). Ele é instalado pela atualização do sistema.',
  );

  // Versão do sistema: a do package.json da pasta que está rodando (a do pacote instalado).
  const version = (JSON.parse(fs.readFileSync(`${REPO_ROOT}/package.json`, 'utf8')) as { version?: string }).version ?? '0.0.0';
  const trialMs = Number(process.env.PLAYZIN_UPDATE_TRIAL_MS) || undefined; // só para testes
  // Serviço de manutenção: os caminhos e o systemctl só mudam nos testes.
  const system = process.env.PLAYZIN_SYSTEMCTL
    ? {
        unitFile: process.env.PLAYZIN_SYSTEM_UNIT_FILE ?? '/etc/systemd/system/playzin-system.service',
        resultFile: process.env.PLAYZIN_SYSTEM_RESULT ?? '/var/lib/playzin-system/result.json',
        systemctl: JSON.parse(process.env.PLAYZIN_SYSTEMCTL) as string[],
      }
    : undefined;
  const updater = new Updater({ ...config.update, appRoot: REPO_ROOT, trialMs, system }, version, {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });

  const phone = new PhoneHub(config.phone, {
    info: (m) => app.log.info(m),
    warn: (m) => app.log.warn(m),
  });

  // Backup no pendrive: depois de restaurar, perfis, tempo de jogo, conquistas e capturas leem tudo de novo.
  const backup = new BackupManager(
    { savesDir: config.savesDir, profilesFile: config.profilesFile, screenshotsDir: config.screenshotsDir },
    version,
    [profiles, playtime, achievements, screenshots],
    { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
  );

  const backgrounds = new BackgroundStore(config.backgroundsDir, { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) });

  // Restaurar padrão de fábrica: no console, o serviço playzin-reset (root); no PC, apaga os dados de teste.
  const reset = new FactoryReset(
    {
      unitFile: process.env.PLAYZIN_RESET_UNIT_FILE ?? '/etc/systemd/system/playzin-reset.service',
      systemctl: process.env.PLAYZIN_SYSTEMCTL ? (JSON.parse(process.env.PLAYZIN_SYSTEMCTL) as string[]) : ['systemctl'],
      underSystemd,
      local: { dirs: [config.savesDir, config.screenshotsDir, config.backgroundsDir], files: [config.profilesFile, config.displayFile] },
    },
    { stores: [profiles, playtime, achievements, screenshots], bluetooth, wifi },
    { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
  );

  const app = await createServer(config, manager, saves, profiles, playtime, achievements, bluetooth, wifi, power, screenshots, phone, updater, backup, backgrounds, audio, reset, display);

  const sources: CartridgeSource[] = [];
  const wantUdisks = config.sourceMode === 'udisks' || (config.sourceMode === 'auto' && hasUdisks);
  if (wantUdisks) sources.push(new UdisksSource());
  if (config.sourceMode !== 'udisks') {
    // Garante que a pasta de desenvolvimento exista para os scripts cart:insert/eject.
    for (const dir of config.slotDirs) {
      if (dir.endsWith('dev-slot')) fs.mkdirSync(dir, { recursive: true });
    }
    sources.push(new DirectorySource(config.slotDirs, config.pollIntervalMs, config.driveRoots));
  }

  for (const source of sources) {
    manager.attach(source);
    backup.attach(source);
  }

  // A porta abre o quanto antes: a TV carrega o menu enquanto pendrives, Bluetooth, som e Wi-Fi
  // sobem (cada um avisa a TV pelo WebSocket quando fica pronto). O atualizador vem ANTES da
  // porta: logo depois de uma atualização, é a TV conectando que confirma a versão nova.
  await updater.start();
  await app.listen({ host: config.host, port: config.port });
  const listeningAt = process.uptime();

  const warnOnly = (what: string) => (err: unknown) => app.log.warn(`${what} indisponível: ${(err as Error).message}`);
  await Promise.all([
    // Um pendrive que falha ao iniciar derruba o daemon, como antes (o systemd sobe de novo).
    (async () => {
      for (const source of sources) await source.start();
    })(),
    // No Pi, liga o pareamento automático se não houver controle conhecido. No simulado, só se pedido.
    bluetooth.start({ autoPair: config.autoPair ?? backend?.name === 'bluez' }).catch(warnOnly('Bluetooth')),
    audio.start().catch(warnOnly('Som')),
    wifi.start().catch(warnOnly('Wi-Fi')),
    phone.start(),
  ]);
  // No boot, o daemon pode subir antes do Bluetooth e do Wi-Fi do sistema (ele não espera a rede):
  // se ainda não estavam lá, tenta de novo a cada 3 s, por até 2 minutos.
  const lateRetry = (what: string, check: () => Promise<boolean>, attach: () => Promise<void>) => {
    let tries = 0;
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return; // a verificação anterior ainda não respondeu
      busy = true;
      tries++;
      void check().then(async (ok) => {
        busy = false;
        if (!ok && tries < 40) return;
        clearInterval(timer);
        if (!ok) return app.log.warn(`${what}: não apareceu em 2 minutos`);
        await attach();
        app.log.info(`${what}: apareceu depois do início (${tries * 3} s)`);
      });
    }, 3000);
    return timer;
  };
  const lateTimers: NodeJS.Timeout[] = [];
  if (!backend && config.bluetooth === 'auto' && underSystemd) {
    lateTimers.push(
      lateRetry('bluetooth', BluezBackend.isAvailable, () =>
        bluetooth.attach(new BluezBackend(), { autoPair: config.autoPair ?? true }).catch(warnOnly('Bluetooth')),
      ),
    );
  }
  if (!wifiBackend && config.wifi === 'auto' && underSystemd) {
    lateTimers.push(lateRetry('wi-fi', NetworkManagerBackend.isAvailable, () => wifi.attach(new NetworkManagerBackend()).catch(warnOnly('Wi-Fi'))));
  }

  app.log.info(`Playzin ${version} pronto em http://${config.host}:${config.port}`);
  app.log.info(
    `[boot] desde o início do daemon: sistema verificado em ${probedAt.toFixed(1)} s, porta aberta em ${listeningAt.toFixed(1)} s, tudo pronto em ${process.uptime().toFixed(1)} s`,
  );
  app.log.info(`fontes de cartucho: ${sources.map((s) => s.name).join(', ')}`);
  app.log.info(`saves em: ${config.savesDir}`);
  app.log.info(`capturas em: ${config.screenshotsDir}`);
  app.log.info(`perfis: ${profiles.list().map((p) => p.name).join(', ') || 'nenhum ainda'}`);
  app.log.info(`bluetooth: ${backend ? (backend.name === 'mock' ? 'simulado' : 'BlueZ') : 'indisponível'}`);
  app.log.info(`wi-fi: ${wifiBackend ? (wifiBackend.name === 'mock' ? 'simulado' : 'NetworkManager') : 'indisponível'}`);
  app.log.info(`som: ${audioBackend ? (audioBackend.name === 'mock' ? 'simulado' : 'PipeWire') : 'indisponível'}`);
  app.log.info(`resolução: ${displayBackend ? (displayBackend.name === 'mock' ? 'simulada' : 'wlr-randr') : 'indisponível'}`);
  app.log.info(`desligar: ${powerBackend ? (powerBackend.name === 'mock' ? 'simulado' : 'logind') : 'indisponível'}`);
  app.log.info(`atualização pelo Wi-Fi: ${updater.getState().supported ? config.update.url : (updater.getState().problem ?? 'desligada')}`);
  if (config.sourceMode !== 'udisks') {
    app.log.info(`pastas observadas: ${config.slotDirs.join(', ')}`);
    if (config.driveRoots.length) app.log.info(`unidades observadas: ${config.driveRoots.map((d) => d.slice(0, 2)).join(' ')}`);
  }

  const shutdown = async () => {
    for (const timer of lateTimers) clearInterval(timer);
    for (const source of sources) await source.stop();
    await bluetooth.stop();
    await wifi.stop();
    await audio.stop();
    display.stop();
    await phone.stop();
    updater.stop();
    await app.close();
    process.exit(0);
  };
  // Versão nova (ou de volta para a anterior) no lugar: sai e o systemd sobe o daemon de novo, já nela.
  updater.on('restart', () => setTimeout(() => void shutdown(), 800));
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Falha ao iniciar o Playzin:', err);
  process.exit(1);
});
