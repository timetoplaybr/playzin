#!/usr/bin/env node
// Serviço de manutenção do Playzin (roda como root, pelo playzin-system.service).
//
// Aplica a parte de sistema de uma versão nova (pacotes, permissões, serviços) ANTES de o console
// passar a usá-la. O daemon (usuário playzin) deixa o pacote baixado e o manifesto assinado em
// /var/lib/playzin/update/system/ e pede este serviço; daqui em diante nada vindo de lá é confiado:
//   1. confere a assinatura do manifesto com a chave de /etc/playzin (que só o root altera);
//   2. copia o pacote para /var/lib/playzin-system (só do root) e confere o sha256 DA CÓPIA;
//   3. extrai a cópia lá e roda o scripts/pi/system-setup.sh dela, com --if-changed;
//   4. grava o resultado em /var/lib/playzin-system/result.json (o daemon lê, não escreve).
// Assim, só código assinado pelo Playzin roda como root.
//
// Instalado pelo system-setup.sh em /usr/local/lib/playzin/system-agent.mjs.
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Os caminhos só mudam nos testes (o serviço do systemd não passa estas variáveis).
const REQUEST = process.env.PLAYZIN_AGENT_REQUEST ?? '/var/lib/playzin/update/system';
const WORK = process.env.PLAYZIN_AGENT_WORK ?? '/var/lib/playzin-system';
const KEY = process.env.PLAYZIN_AGENT_KEY ?? '/etc/playzin/release-public.pem';
const TAR = process.env.PLAYZIN_AGENT_TAR ?? 'tar';
const BASH = process.env.PLAYZIN_AGENT_BASH ?? 'bash';
const MAX_BYTES = 500 * 1024 * 1024;

const result = { version: null, ok: false, restartKiosk: false, error: null, at: new Date().toISOString() };

try {
  fs.mkdirSync(WORK, { recursive: true, mode: 0o755 });
  // Um resultado velho não pode passar por resultado desta vez.
  fs.rmSync(path.join(WORK, 'result.json'), { force: true });

  const manifest = JSON.parse(readNoFollow(path.join(REQUEST, 'release.json'), 64 * 1024).toString('utf8'));
  const { version, sha256, signature } = manifest ?? {};
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/.test(version)) fail('versão inválida no pedido');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) fail('sha256 inválido no pedido');
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(signature)) fail('assinatura inválida no pedido');
  result.version = version;

  // 1. Assinatura (a mesma mensagem que o daemon confere: versão + sha256 do pacote).
  const key = fs.readFileSync(KEY, 'utf8');
  const valid = crypto.verify(null, Buffer.from(`playzin-release:${version}:${sha256}`), key, Buffer.from(signature, 'base64'));
  if (!valid) fail('a versão não tem uma assinatura válida do Playzin');

  // 2. Cópia só do root, e o sha256 conferido nela (o original pode mudar depois de conferido).
  const copy = path.join(WORK, 'release.tar.gz');
  fs.writeFileSync(copy, readNoFollow(path.join(REQUEST, 'release.tar.gz'), MAX_BYTES), { mode: 0o600 });
  const hash = crypto.createHash('sha256').update(fs.readFileSync(copy)).digest('hex');
  if (hash !== sha256) fail('o pacote não confere com a assinatura');

  // 3. Extrai e roda a parte de sistema desta versão.
  const dir = path.join(WORK, 'release');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { mode: 0o700 });
  run(TAR, ['--no-same-owner', '-xzf', copy, '-C', dir], 'extrair o pacote');
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (pkg.version !== version) fail(`o pacote é da versão ${pkg.version}, não da ${version}`);
  const script = path.join(dir, 'scripts/pi/system-setup.sh');
  if (!fs.existsSync(script)) fail('o pacote não tem a parte de sistema (scripts/pi/system-setup.sh)');
  run(BASH, [script, '--if-changed', dir], 'instalar os programas e configurações da versão');

  result.restartKiosk = fs.existsSync(path.join(WORK, 'restart-kiosk'));
  fs.rmSync(path.join(WORK, 'restart-kiosk'), { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(copy, { force: true });
  result.ok = true;
  console.log(`playzin-system: parte de sistema da versão ${version} aplicada`);
} catch (err) {
  result.error = err.message;
  console.error(`playzin-system: ${err.message}`);
}

fs.writeFileSync(path.join(WORK, 'result.json'), `${JSON.stringify(result)}\n`, { mode: 0o644 });
process.exit(result.ok ? 0 : 1);

function fail(message) {
  throw new Error(message);
}

/** Lê um arquivo da pasta do daemon sem seguir links (e com limite de tamanho). */
function readNoFollow(file, max) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) fail(`${path.basename(file)} não é um arquivo`);
    if (stat.size > max) fail(`${path.basename(file)} é grande demais`);
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function run(cmd, args, what) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  if (r.error) fail(`não consegui ${what}: ${r.error.message}`);
  if (r.status !== 0) fail(`não consegui ${what} (código ${r.status}; detalhes: journalctl -u playzin-system)`);
}
