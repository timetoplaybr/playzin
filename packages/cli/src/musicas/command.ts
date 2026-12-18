import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_VERSION, MUSIC_MANIFEST, parseSong, songHash, type MusicEntry, type MusicManifest, type MusicTrack, type SongDef } from '@playzin/som';
import { c, CliError, formatBytes, log } from '../log.js';
import { relative, type GameProject } from '../project.js';
import { findBrowser, launchBrowser } from './browser.js';
import type { Job, JobResult } from './page.js';
import { loadSongs, type FoundSong } from './songs.js';

/**
 * `playzin musicas`: gera os arquivos de áudio das músicas do jogo (as que são escritas como dados, ver
 * @playzin/som) em `public/musicas/`, com o manifesto `musicas.json` que o tocador lê. Só refaz o que mudou
 * (a impressão digital de cada música + a versão do motor); `--todas` refaz tudo.
 */

/** pasta padrão das músicas (a dos jogos no padrão Playzin) */
const DEFAULT_SONGS = 'src/game/audio/songs';
/** qualidade padrão (kbit/s, mono): Opus a 64 já é transparente para estas músicas */
const DEFAULT_KBPS = 64;
/** taxa de amostragem dos arquivos (a do Opus) */
const SAMPLE_RATE = 48000;
/** sem resposta do navegador por tanto tempo (ms), desiste */
const STALL_MS = 180_000;

export interface MusicOptions {
  pasta?: string;
  todas?: boolean;
  conferir?: boolean;
  kbps?: string;
  navegador?: string;
  paralelo?: string;
}

interface Paths {
  songsDir: string;
  outDir: string;
  manifestPath: string;
}

function paths(project: GameProject, pasta?: string): Paths {
  const cfg = (project.pkg.playzin as { musicas?: unknown } | undefined)?.musicas;
  const songsDir = path.resolve(project.root, pasta ?? (typeof cfg === 'string' ? cfg : DEFAULT_SONGS));
  const outDir = path.join(project.publicDir, 'musicas');
  return { songsDir, outDir, manifestPath: path.join(outDir, MUSIC_MANIFEST) };
}

function readMusicManifest(file: string): MusicManifest | undefined {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8')) as MusicManifest;
    return m && m.format === 1 && m.songs ? m : undefined;
  } catch {
    return undefined;
  }
}

const trackFile = (id: string, rate: number) => (rate === 1 ? `${id}.ogg` : `${id}@${rate}.ogg`);
const ratesOf = (def: SongDef) => [1, ...[...new Set(def.variants ?? [])].filter((r) => r > 0 && r !== 1).sort((a, b) => a - b)];

/** As músicas da pasta, conferidas (ids válidos e sem repetir). */
async function songsOf(project: GameProject, p: Paths): Promise<FoundSong[]> {
  const found = await loadSongs(project.root, p.songsDir);
  const byId = new Map<string, FoundSong>();
  for (const s of found) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(s.def.id)) throw new CliError(`A música de ${s.source} tem um id que não serve de nome de arquivo: "${s.def.id}" (use letras, números, . - _).`);
    const other = byId.get(s.def.id);
    if (other && songHash(other.def) !== songHash(s.def)) throw new CliError(`Duas músicas com o id "${s.def.id}": ${other.source} e ${s.source}.`);
    if (!other) byId.set(s.def.id, s);
  }
  return [...byId.values()].sort((a, b) => a.def.id.localeCompare(b.def.id));
}

/** O que está velho no export (o que mudou, o que falta, o que sobrou), sem gerar nada. */
function staleness(songs: FoundSong[], old: MusicManifest | undefined, p: Paths, kbps: number) {
  const engineChanged = !!old && old.engine !== ENGINE_VERSION;
  const stale: FoundSong[] = [];
  for (const s of songs) {
    const e = old?.songs[s.def.id];
    const ok =
      !!old &&
      !engineChanged &&
      old.kbps === kbps &&
      !!e &&
      e.hash === songHash(s.def) &&
      ratesOf(s.def).every((r) => {
        const t = r === 1 ? e : e.variants.find((v) => v.rate === r);
        return !!t && fs.existsSync(path.join(p.outDir, t.file));
      }) &&
      e.variants.length === ratesOf(s.def).length - 1;
    if (!ok) stale.push(s);
  }
  const removed = old ? Object.keys(old.songs).filter((id) => !songs.some((s) => s.def.id === id)) : [];
  return { stale, removed, engineChanged };
}

/** Para o `playzin build`/`check`: avisos se as músicas mudaram desde o último export (vazio = tudo certo). */
export async function musicWarnings(project: GameProject): Promise<string[]> {
  const p = paths(project);
  const old = readMusicManifest(p.manifestPath);
  if (!old) return [];
  try {
    const songs = await songsOf(project, p);
    const { stale, removed } = staleness(songs, old, p, old.kbps);
    const names = [...stale.map((s) => s.def.id), ...removed.map((id) => `${id} (apagada)`)];
    return names.length ? [`As músicas mudaram desde o último export (${names.join(', ')}): rode "npx playzin musicas".`] : [];
  } catch (err) {
    return [`Não consegui conferir as músicas exportadas: ${(err as Error).message}`];
  }
}

export async function exportMusic(project: GameProject, opts: MusicOptions): Promise<void> {
  const p = paths(project, opts.pasta);
  const kbps = opts.kbps ? Number(opts.kbps) : DEFAULT_KBPS;
  if (!Number.isFinite(kbps) || kbps < 16 || kbps > 256) throw new CliError(`--kbps inválido: "${opts.kbps}" (use de 16 a 256).`);
  const t0 = Date.now();
  const songs = await songsOf(project, p);
  for (const s of songs) for (const w of parseSong(s.def).warnings) log.warn(`${s.source}: ${w}`);
  const old = readMusicManifest(p.manifestPath);
  const { stale, removed, engineChanged } = staleness(songs, old, p, kbps);
  const todo = opts.todas ? songs : stale;

  if (opts.conferir) {
    if (!todo.length && !removed.length) return log.ok(`Músicas em dia: ${songs.length} em ${relative(p.outDir)}.`);
    for (const s of todo) log.warn(`${s.def.id} ${c.dim(`(${s.source})`)}: ${old?.songs[s.def.id] ? 'mudou' : 'ainda não foi exportada'}`);
    for (const id of removed) log.warn(`${id}: não existe mais (o arquivo sobrou)`);
    throw new CliError('As músicas exportadas estão velhas.', 'Rode "npx playzin musicas".');
  }

  if (engineChanged) log.info(c.dim('O motor de som mudou desde o último export: gerando tudo de novo.'));
  const entries: Record<string, MusicEntry> = {};
  for (const s of songs) if (!todo.includes(s) && old?.songs[s.def.id]) entries[s.def.id] = { ...old.songs[s.def.id], source: s.source, title: s.def.title };

  if (todo.length) {
    const jobs: Job[] = todo.flatMap((s) => ratesOf(s.def).map((rate) => ({ key: `${s.def.id}@${rate}`, def: s.def, rate, kbps, sampleRate: SAMPLE_RATE })));
    log.step(`Gerando ${todo.length} música${todo.length > 1 ? 's' : ''} (${jobs.length} arquivo${jobs.length > 1 ? 's' : ''}) num navegador sem janela…`);
    const results = await render(jobs, opts);
    fs.mkdirSync(p.outDir, { recursive: true });
    for (const s of todo) {
      const tracks = ratesOf(s.def).map((rate) => {
        const { result, ogg } = results.get(`${s.def.id}@${rate}`)!;
        const file = trackFile(s.def.id, rate);
        fs.writeFileSync(path.join(p.outDir, file), ogg);
        return toTrack(rate, file, result, ogg.length);
      });
      const [base, ...variants] = tracks;
      entries[s.def.id] = {
        id: s.def.id,
        title: s.def.title,
        hash: songHash(s.def),
        source: s.source,
        beats: s.def.beats,
        introBars: s.def.intro,
        bars: results.get(`${s.def.id}@1`)!.result.bars,
        loop: !!s.def.loop,
        ...base,
        variants,
      };
      const extra = variants.map((v) => ` + ${c.dim(`@${v.rate}`)} ${formatBytes(v.bytes)}`).join('');
      log.ok(`${s.def.id.padEnd(14)} ${clock(base.duration)}  ${formatBytes(base.bytes)}${extra} ${c.dim(`(${s.source})`)}`);
    }
  }

  // apaga os arquivos que não são mais de nenhuma música (só os que o export anterior criou)
  const keep = new Set(Object.values(entries).flatMap((e) => [e.file, ...e.variants.map((v) => v.file)]));
  for (const e of Object.values(old?.songs ?? {})) {
    for (const f of [e.file, ...e.variants.map((v) => v.file)]) {
      if (!keep.has(f) && fs.existsSync(path.join(p.outDir, f))) {
        fs.rmSync(path.join(p.outDir, f));
        log.ok(`Removido: ${f}`);
      }
    }
  }

  const manifest: MusicManifest = { format: 1, engine: ENGINE_VERSION, codec: 'opus', kbps, songs: {} };
  for (const id of Object.keys(entries).sort()) manifest.songs[id] = entries[id];
  const json = JSON.stringify(manifest, null, 2) + '\n';
  const before = fs.existsSync(p.manifestPath) ? fs.readFileSync(p.manifestPath, 'utf8') : '';
  if (json !== before) {
    fs.mkdirSync(p.outDir, { recursive: true });
    fs.writeFileSync(p.manifestPath, json);
  }
  const all = Object.values(manifest.songs);
  const bytes = all.reduce((a, e) => a + e.bytes + e.variants.reduce((b, v) => b + v.bytes, 0), 0);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (!todo.length) log.ok(`Músicas em dia: ${all.length} em ${relative(p.outDir)} (${formatBytes(bytes)}).`);
  else log.ok(`${todo.length} de ${all.length} músicas geradas em ${secs} s; ${relative(p.outDir)} tem ${formatBytes(bytes)}.`);
}

const round = (x: number, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function toTrack(rate: number, file: string, r: JobResult, bytes: number): MusicTrack {
  const sec = (n: number) => round(n / r.sampleRate);
  return {
    rate,
    file,
    bpm: round(r.bpm, 4),
    sampleRate: r.sampleRate,
    samples: r.samples,
    duration: sec(r.samples),
    startSample: r.startSample,
    start: sec(r.startSample),
    introEndSample: r.introEndSample,
    introEnd: sec(r.introEndSample),
    loopStartSample: r.loopStartSample,
    loopStart: sec(r.loopStartSample),
    loopEndSample: r.loopEndSample,
    loopEnd: sec(r.loopEndSample),
    gain: round(r.gain),
    bytes,
  };
}

// ---------------------------------------------------------------- o navegador

/** O código da página do export (empacotado junto com o comando: dist/som-render.global.js). */
function pageScript(): string {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'som-render.global.js');
  if (!fs.existsSync(file)) throw new CliError(`Faltou o ${path.basename(file)} ao lado do comando playzin.`, 'Compile o Playzin de novo (npm run build).');
  return fs.readFileSync(file, 'utf8');
}

/** Gera os arquivos no navegador: um servidor local entrega o trabalho e recebe os arquivos prontos. */
async function render(jobs: Job[], opts: MusicOptions): Promise<Map<string, { result: JobResult; ogg: Buffer }>> {
  const exe = findBrowser(opts.navegador);
  if (!exe) {
    throw new CliError(
      'Não encontrei um Chrome, Edge ou Chromium para gerar as músicas.',
      'Instale um deles ou diga onde está: --navegador <caminho> (ou a variável PLAYZIN_NAVEGADOR).',
    );
  }
  const script = pageScript();
  const parallel = Math.max(1, Math.min(8, Number(opts.paralelo) || 3));
  const results = new Map<string, { result: JobResult; ogg: Buffer }>();
  const errors: string[] = [];
  let last = Date.now();
  let finish!: () => void;
  const finished = new Promise<void>((r) => (finish = r));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const body = async () => {
      const parts: Buffer[] = [];
      for await (const ch of req) parts.push(ch as Buffer);
      return Buffer.concat(parts);
    };
    last = Date.now();
    if (req.method === 'GET' && url.pathname === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(`<!doctype html><meta charset="utf-8"><title>playzin musicas</title><script>${script.replace(/<\/script/gi, '<\\/script')}</script>`);
    }
    if (req.method === 'GET' && url.pathname === '/trabalho') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ jobs, parallel }));
    }
    if (req.method === 'POST' && url.pathname === '/resultado') {
      const b = await body();
      const n = b.readUInt32LE(0);
      const result = JSON.parse(b.subarray(4, 4 + n).toString('utf8')) as JobResult;
      const ogg = b.subarray(4 + n);
      const job = jobs.find((j) => j.key === result.key);
      if (result.check.samples !== result.samples) errors.push(`${result.key}: o arquivo decodificado tem ${result.check.samples} amostras (esperava ${result.samples})`);
      else if (job?.def.loop && (result.check.sourceRepeat > 1e-4 || (result.check.click > 0.01 && result.check.clickDb > -12))) {
        log.warn(`${result.key}: a emenda da repetição pode estalar (${result.check.clickDb} dB)`);
      }
      if (process.env.PLAYZIN_DEBUG) log.info(c.dim(JSON.stringify(result.check)));
      results.set(result.key, { result, ogg });
      process.stdout.write(c.dim(`  ${results.size}/${jobs.length} ${result.key} (${(result.ms / 1000).toFixed(1)} s)\n`));
    } else if (req.method === 'POST' && url.pathname === '/erro') {
      const key = url.searchParams.get('key');
      errors.push(`${key ? `${key}: ` : ''}${(await body()).toString('utf8')}`);
      if (!key) finish();
    } else if (req.method === 'POST' && url.pathname === '/fim') {
      await body();
      finish();
    }
    res.end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const browser = launchBrowser(exe, `http://127.0.0.1:${port}/`);
  let exitedEarly = false;
  browser.proc.once('exit', () => {
    exitedEarly = true;
  });
  const watchdog = setInterval(() => {
    if (Date.now() - last > STALL_MS) {
      errors.push(`o navegador parou de responder (${STALL_MS / 1000} s sem notícias)`);
      finish();
    }
    // (no Windows o processo que abrimos às vezes passa a vez para outro e sai: só conta se nada chegou)
    if (exitedEarly && results.size === 0 && Date.now() - last > 15_000) {
      errors.push(`o navegador fechou sozinho (${exe})`);
      finish();
    }
  }, 1000);
  try {
    await finished;
  } finally {
    clearInterval(watchdog);
    await browser.close();
    server.close();
  }
  if (errors.length) throw new CliError(`Não consegui gerar as músicas:\n  ${errors.join('\n  ').slice(0, 4000)}`);
  const lost = jobs.filter((j) => !results.has(j.key));
  if (lost.length) throw new CliError(`O navegador não devolveu: ${lost.map((j) => j.key).join(', ')}`);
  return results;
}
