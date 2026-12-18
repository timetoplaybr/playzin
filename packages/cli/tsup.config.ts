import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

/**
 * A versão do motor de som: um hash do código que decide como as músicas soam (formato, estilos, instrumentos,
 * geração). Mudou = o `playzin musicas` gera tudo de novo, e o modo dev do jogo avisa que os arquivos estão velhos.
 */
const SOM_ENGINE = (() => {
  const h = createHash('sha256');
  for (const f of ['song', 'styles', 'instruments', 'bars', 'render']) {
    h.update(readFileSync(new URL(`../som/src/${f}.ts`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  }
  return h.digest('hex').slice(0, 12);
})();
const define = { __PLAYZIN_SOM_ENGINE__: JSON.stringify(SOM_ENGINE) };

// Tudo empacotado num arquivo só, sem dependências em tempo de execução:
// o pacote funciona instalado por pasta (npm install -D ../playzin/packages/cli),
// pelo GitHub ou pelo npm, sem precisar dos outros pacotes do monorepo.
export default defineConfig([
  {
    entry: { cli: 'src/cli.ts' },
    format: 'esm',
    platform: 'node',
    target: 'node20',
    noExternal: [/.*/],
    banner: { js: '#!/usr/bin/env node' },
    define,
    clean: true,
  },
  {
    entry: { sdk: 'src/sdk.ts' },
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    noExternal: [/.*/],
    dts: { resolve: true },
  },
  {
    entry: { som: 'src/som.ts' },
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    noExternal: [/.*/],
    define,
    dts: { resolve: true },
  },
  // a página que o `playzin musicas` abre no navegador sem janela (lida pelo comando: dist/som-render.global.js)
  {
    entry: { 'som-render': 'src/musicas/page.ts' },
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    noExternal: [/.*/],
    define,
  },
]);
