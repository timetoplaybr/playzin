import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_FILE, validateManifest, type CartridgeManifest } from '@playzin/shared';
import { c, CliError, log } from './log.js';
import { slugify, writeManifest } from './project.js';

/**
 * `playzin new <pasta>`: cria um jogo novo a partir do template (packages/cli/template), que é o padrão dos jogos
 * do Playzin tirado do "Di & Bru e o Livro dos Finais Felizes": Phaser 4 + React + TS + Vite, 480×270 em pixel
 * art, arte por manifesto com placeholders em código, som sintetizado, controles por jogador, conquistas ligadas ao
 * playzin.json, modo ?dev, janela de controles, release.sh e o SDK já integrado.
 */
export interface NewGameOptions {
  name?: string;
  id?: string;
  author?: string;
  players: CartridgeManifest['players'];
  install: boolean;
  git: boolean;
}

/** Arquivos de texto do template: neles os marcadores __ASSIM__ são trocados pelos dados do jogo. */
const TEXT_FILES = /\.(ts|tsx|json|md|html|css|sh)$|^_gitignore$/;

/** O npm não publica ".gitignore": no template ele se chama "_gitignore". */
const RENAMES: Record<string, string> = { _gitignore: '.gitignore' };

/** Raiz do pacote `playzin` (onde ficam dist/ e template/), seguindo links: instalado por pasta, é o monorepo. */
function cliRoot(): string {
  return fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
}

export function createGame(target: string | undefined, opts: NewGameOptions): void {
  if (!target) {
    throw new CliError('Informe a pasta do jogo novo.', 'Ex.: playzin new ../meu-jogo --name "Meu Jogo" --players 1-2');
  }
  // via "npm run", o npm troca a pasta atual: INIT_CWD é onde a pessoa digitou o comando
  const dest = path.resolve(process.env.INIT_CWD ?? process.cwd(), target);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
    throw new CliError(`"${dest}" já existe e não está vazia.`, 'Escolha outra pasta (o jogo novo é criado nela).');
  }

  const root = cliRoot();
  const template = path.join(root, 'template');
  if (!fs.existsSync(template)) throw new CliError(`Template não encontrado em ${template}.`);
  if (!fs.existsSync(path.join(root, 'dist', 'sdk.js'))) {
    log.warn('O pacote playzin ainda não foi compilado: rode "npm run build" na pasta do Playzin antes do npm install do jogo.');
  }

  const folder = path.basename(dest);
  const name = (opts.name ?? humanize(folder)).trim();
  const id = opts.id ?? slugify(opts.name ?? folder);
  const maxPlayers = Array.isArray(opts.players) ? opts.players[1] : (opts.players ?? 1);
  if (maxPlayers > 4) throw new CliError('O template vem com até 4 jogadores (--players 1 a 4).');
  const author = opts.author ?? gitUserName();

  const manifest: CartridgeManifest = {
    id,
    name,
    version: '0.1.0',
    entry: 'index.html',
    players: opts.players,
    ...(author ? { author } : {}),
  };
  const check = validateManifest(manifest);
  if (!check.ok) throw new CliError(`Dados do jogo inválidos:\n  - ${check.errors.join('\n  - ')}`, 'Ajuste --name / --id.');

  // de onde o jogo instala o pacote playzin (caminho relativo: as pastas ficam lado a lado)
  let cliPath = path.relative(dest, root).split(path.sep).join('/');
  if (path.isAbsolute(cliPath)) cliPath = root.split(path.sep).join('/'); // outra unidade no Windows

  const tokens: Record<string, string> = {
    __PKG_NAME__: slugify(folder),
    __GAME_ID__: id,
    __GAME_NAME__: name,
    __GAME_NAME_HTML__: escapeHtml(name),
    __GAME_TITLE_JSON__: JSON.stringify(name.toUpperCase()),
    __MAX_PLAYERS__: String(maxPlayers),
    __PLAYZIN_CLI__: cliPath,
  };

  log.step(`Criando ${c.bold(name)} em ${dest}`);
  fs.mkdirSync(dest, { recursive: true });
  copyTemplate(template, dest, tokens);
  writeManifest(path.join(dest, 'public', MANIFEST_FILE), manifest);
  fs.chmodSync(path.join(dest, 'release.sh'), 0o755);
  log.ok(`Jogo criado (id "${id}", ${describePlayers(opts.players)}).`);

  if (opts.git) initGit(dest);
  if (opts.install) {
    log.step('Instalando as dependências (npm install)…');
    const result = spawnSync('npm', ['install'], { cwd: dest, stdio: 'inherit', shell: process.platform === 'win32' });
    if (result.status !== 0) log.warn('O npm install falhou (veja acima). Rode de novo dentro da pasta do jogo.');
    else log.ok('Dependências instaladas.');
  }

  const rel = path.relative(process.env.INIT_CWD ?? process.cwd(), dest) || '.';
  console.log(`
${c.bold('Próximos passos')}
  cd ${rel}${opts.install ? '' : '\n  npm install'}
  npm run dev                ${c.dim('# http://localhost:8080  (?dev = modo desenvolvedor)')}
  npm run cartucho           ${c.dim('# testa no console (com o Playzin rodando: npm start na pasta dele)')}

  Leia o ${c.bold('CLAUDE.md')} (as regras do padrão) e o ${c.bold('README.md')} do jogo.
  Falta: ${c.bold('public/cover.png')} (512×512) e ${c.bold('public/background.jpg')} (1920×1080) no playzin.json.
`);
}

function copyTemplate(from: string, to: string, tokens: Record<string, string>): void {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, RENAMES[entry.name] ?? entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      copyTemplate(src, dst, tokens);
    } else if (entry.isFile()) {
      if (TEXT_FILES.test(entry.name)) {
        let text = fs.readFileSync(src, 'utf8');
        for (const [k, v] of Object.entries(tokens)) text = text.split(k).join(v);
        fs.writeFileSync(dst, text);
      } else {
        fs.copyFileSync(src, dst);
      }
    }
  }
}

function initGit(dest: string): void {
  const git = (...args: string[]) => spawnSync('git', args, { cwd: dest, encoding: 'utf8' });
  if (git('--version').status !== 0) return log.warn('git não encontrado: o repositório não foi criado.');
  if (git('init', '-b', 'main').status !== 0) return log.warn('Não consegui criar o repositório git.');
  git('add', '-A');
  // o release.sh precisa ser executável também para quem clonar (no Windows o sistema de arquivos não guarda isso)
  git('update-index', '--chmod=+x', 'release.sh');
  const commit = git('commit', '-q', '-m', 'chore: jogo novo (playzin new)');
  if (commit.status !== 0) {
    log.warn('Repositório criado, mas o primeiro commit falhou (o git tem user.name e user.email?). Faça o commit à mão.');
  } else {
    log.ok('Repositório git criado na branch main, com o primeiro commit.');
  }
}

function gitUserName(): string | undefined {
  const r = spawnSync('git', ['config', 'user.name'], { encoding: 'utf8' });
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name ? name.split(/\s+/)[0] : undefined;
}

function describePlayers(players: CartridgeManifest['players']): string {
  if (Array.isArray(players)) return `${players[0]} a ${players[1]} jogadores`;
  return players === 1 || players === undefined ? '1 jogador' : `${players} jogadores`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function humanize(name: string): string {
  return name
    .replace(/^@[^/]+\//, '')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 80);
}
