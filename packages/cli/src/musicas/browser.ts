import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * O navegador que gera as músicas: um Chrome, Edge ou Chromium já instalado, aberto sem janela (headless). É o mesmo
 * motor de áudio do console (Chromium no Raspberry Pi), então o arquivo soa igual ao sintetizador no jogo.
 */

/** Onde procurar, por sistema (o primeiro que existir). `PLAYZIN_NAVEGADOR` ou `--navegador` passam na frente. */
function candidates(): string[] {
  const env = process.env;
  if (process.platform === 'win32') {
    const roots = [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.flatMap((r) => [
      path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(r, 'Chromium', 'Application', 'chrome.exe'),
    ]);
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    ];
  }
  // Linux (inclusive o Raspberry Pi): pelo PATH
  return ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable'].flatMap((name) => {
    const r = spawnSync('which', [name], { encoding: 'utf8' });
    return r.status === 0 && r.stdout.trim() ? [r.stdout.trim()] : [];
  });
}

export function findBrowser(explicit?: string): string | undefined {
  const wanted = explicit ?? process.env.PLAYZIN_NAVEGADOR;
  if (wanted) return wanted;
  return candidates().find((p) => fs.existsSync(p));
}

export interface Browser {
  proc: ChildProcess;
  /** fecha o navegador e apaga o perfil temporário */
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Abre `url` no navegador sem janela, com um perfil temporário (apagado no `close`). */
export function launchBrowser(exe: string, url: string): Browser {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'playzin-musicas-'));
  const proc = spawn(
    exe,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      '--mute-audio',
      // (gerar música é trabalho pesado: sem estas, o navegador desacelera uma aba "escondida")
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      url,
    ],
    { stdio: 'ignore' },
  );
  const exited = new Promise<void>((r) => proc.once('exit', () => r()));
  let closing: Promise<void> | undefined;
  return {
    proc,
    close() {
      closing ??= (async () => {
        // no Windows o Chrome abre vários processos: derruba a árvore toda
        if (process.platform === 'win32' && proc.pid) spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
        else proc.kill();
        await Promise.race([exited, sleep(3000)]);
        // o perfil temporário (o navegador pode demorar um instante a soltar os arquivos)
        for (let i = 0; i < 15; i++) {
          try {
            fs.rmSync(profile, { recursive: true, force: true });
            return;
          } catch {
            await sleep(200);
          }
        }
      })();
      return closing;
    },
  };
}
