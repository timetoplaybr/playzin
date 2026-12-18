import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isSongDef, type SongDef } from '@playzin/som';
import { CliError } from '../log.js';

/**
 * LER AS MÚSICAS DO JOGO: os arquivos de `songs/` são TypeScript (dados + `import type`). Para ler no Node, eles são
 * empacotados com o empacotador que o próprio jogo já tem (esbuild nos Vite até o 7, rolldown no Vite 8); sem nenhum
 * dos dois, o Node 22.6+ lê TypeScript direto (só se as músicas não importarem outros arquivos sem extensão).
 * O `playzin` continua sem dependências: o empacotador é o do jogo.
 */

export interface FoundSong {
  def: SongDef;
  /** o arquivo (relativo ao jogo) */
  source: string;
}

const SONG_FILE = /\.(ts|mts|js|mjs)$/;

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else if (SONG_FILE.test(e.name) && !/\.d\.[mc]?ts$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) out.push(p);
  }
  return out.sort();
}

type Bundler = { name: string; bundle: (entry: string) => Promise<string> };
/** (só o pedaço das APIs do esbuild e do rolldown que usamos: o `playzin` não depende deles) */
interface Esbuild {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
}
interface Rolldown {
  rolldown(o: Record<string, unknown>): Promise<{ generate(o: Record<string, unknown>): Promise<{ output: { code: string }[] }>; close(): Promise<void> }>;
}

/** O empacotador do jogo (esbuild ou rolldown), se tiver. */
async function findBundler(root: string): Promise<Bundler | undefined> {
  const req = createRequire(path.join(root, 'package.json'));
  const tryResolve = (name: string) => {
    try {
      return req.resolve(name);
    } catch {
      return undefined;
    }
  };
  const esbuildPath = tryResolve('esbuild');
  if (esbuildPath) {
    const imported = (await import(pathToFileURL(esbuildPath).href)) as Esbuild & { default?: Esbuild };
    const mod = imported.default ?? imported;
    return {
      name: 'esbuild',
      bundle: async (entry) => {
        const r = await mod.build({
          stdin: { contents: entry, resolveDir: root, loader: 'ts', sourcefile: 'musicas.ts' },
          bundle: true,
          format: 'esm',
          platform: 'node',
          write: false,
          logLevel: 'silent',
        });
        return r.outputFiles[0].text;
      },
    };
  }
  const rolldownPath = tryResolve('rolldown');
  if (rolldownPath) {
    const { rolldown } = (await import(pathToFileURL(rolldownPath).href)) as Rolldown;
    const ID = '\0playzin-musicas';
    return {
      name: 'rolldown',
      bundle: async (entry) => {
        const b = await rolldown({
          input: ID,
          cwd: root,
          platform: 'node',
          logLevel: 'silent',
          plugins: [{ name: 'playzin-musicas', resolveId: (id: string) => (id === ID ? ID : null), load: (id: string) => (id === ID ? entry : null) }],
        });
        try {
          const { output } = await b.generate({ format: 'esm' });
          return output[0].code;
        } finally {
          await b.close();
        }
      },
    };
  }
  return undefined;
}

/** Sem empacotador: o Node lê os .ts direto (tipos apagados), num processo à parte. */
function loadWithNode(files: string[]): unknown[][] {
  const script = `
    const files = ${JSON.stringify(files.map((f) => pathToFileURL(f).href))};
    const out = [];
    for (const f of files) out.push(Object.values(await import(f)));
    process.stdout.write(JSON.stringify(out));
  `;
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    throw new CliError(
      `Não consegui ler as músicas: ${(r.stderr || '').trim().split('\n').slice(-3).join(' ')}`,
      'Instale um empacotador no jogo (o Vite já traz: npm install) ou use o Node 22.6+ com músicas sem imports.',
    );
  }
  return JSON.parse(r.stdout) as unknown[][];
}

/** Todas as músicas da pasta `dir` (uma ou mais por arquivo: tudo o que for exportado e tiver cara de `SongDef`). */
export async function loadSongs(root: string, dir: string): Promise<FoundSong[]> {
  if (!fs.existsSync(dir)) throw new CliError(`A pasta das músicas não existe: ${path.relative(root, dir) || dir}`, 'Use --pasta <pasta> ou "playzin": { "musicas": "<pasta>" } no package.json.');
  const files = listFiles(dir);
  if (!files.length) throw new CliError(`Nenhuma música em ${path.relative(root, dir)}.`);
  let modules: unknown[][];
  const bundler = await findBundler(root);
  if (bundler) {
    const entry = files.map((f, i) => `export * as m${i} from ${JSON.stringify(f.split(path.sep).join('/'))};`).join('\n');
    let code: string;
    try {
      code = await bundler.bundle(entry);
    } catch (err) {
      throw new CliError(`Não consegui ler as músicas (${bundler.name}): ${(err as Error).message.split('\n').slice(0, 6).join('\n')}`);
    }
    const tmp = path.join(os.tmpdir(), `playzin-musicas-${process.pid}-${Date.now()}.mjs`);
    fs.writeFileSync(tmp, code);
    try {
      const mod = (await import(pathToFileURL(tmp).href)) as Record<string, Record<string, unknown>>;
      modules = files.map((_, i) => Object.values(mod[`m${i}`] ?? {}));
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  } else {
    modules = loadWithNode(files);
  }
  const songs: FoundSong[] = [];
  modules.forEach((values, i) => {
    for (const v of values) {
      // (só os dados: a música vai por JSON para o navegador e para a impressão digital)
      if (isSongDef(v)) songs.push({ def: JSON.parse(JSON.stringify(v)) as SongDef, source: path.relative(root, files[i]).split(path.sep).join('/') });
    }
  });
  return songs;
}
