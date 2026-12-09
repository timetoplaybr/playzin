// @ts-expect-error -- o jogo não instala @types/node (mudaria os tipos do jogo); aqui roda no Node
import fs from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };
import { playzinAchievements } from './src/game/achievements-list.ts';

/**
 * Mantém o "achievements" do public/playzin.json igual à lista do jogo (src/game/achievements-list.ts),
 * para o console Playzin conhecer as mesmas conquistas. Roda no começo do build e do `npm run dev`;
 * só regrava o arquivo quando a lista mudou.
 */
function playzinManifestAchievements(): Plugin {
  const file = new URL('./public/playzin.json', import.meta.url);
  return {
    name: 'playzin-achievements',
    buildStart() {
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8') as string) as Record<string, unknown>;
      const achievements = playzinAchievements();
      if (JSON.stringify(manifest.achievements) === JSON.stringify(achievements)) return;
      manifest.achievements = achievements;
      fs.writeFileSync(file, JSON.stringify(manifest, null, 2).replace(/\[\s+(\d+),\s+(\d+)\s+\]/, '[$1, $2]') + '\n');
      this.info('public/playzin.json: conquistas atualizadas a partir de achievements-list.ts');
    },
  };
}

export default defineConfig({
  plugins: [react(), playzinManifestAchievements()],
  // a versão do jogo (do package.json; o release.sh sobe ela) aparece no menu inicial
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // obrigatório para cartuchos: o console serve o jogo em /cart/<slot>/, não na raiz
  base: './',
  // o Phaser sozinho passa de 1 MB: não é problema num cartucho (tudo é local)
  build: { chunkSizeWarningLimit: 2000 },
  server: { port: 8080 },
});
