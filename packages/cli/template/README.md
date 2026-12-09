# __GAME_NAME__

Jogo 2D para o console **Playzin** (e qualquer navegador), feito com **Phaser 4 + React + TypeScript + Vite**.
Criado com `playzin new`, a partir do padrão do *Di & Bru e o Livro dos Finais Felizes*.

> ✏️ Conte aqui o jogo em duas linhas: o que é, para quantos jogadores, qual a graça.

## Rodando

```bash
npm install
npm run dev      # http://localhost:8080  (com ?dev no fim: modo desenvolvedor)
npm run build    # typecheck + gera dist/ (abre em qualquer servidor estático)
```

O pacote `playzin` vem direto da pasta do console (`"playzin": "file:__PLAYZIN_CLI__"` no `package.json`): as
duas pastas ficam lado a lado e o Playzin precisa ter sido compilado uma vez (`npm install && npm run build` nele).

## Rodando no console Playzin

```bash
npm run cartucho                                # compila, confere e "insere" no console de desenvolvimento
npm run cartucho:pendrive -- /Volumes/PENDRIVE  # compila, confere, limpa o pendrive e grava (Windows: E:\)
npx playzin check                               # só confere o último build
```

- `public/playzin.json`: identidade do cartucho (id `__GAME_ID__`, nome, jogadores). A versão é copiada do
  `package.json` a cada build e as conquistas, do `achievements-list.ts` (plugin no `vite.config.ts`).
- `public/cover.png` (512×512) e `public/background.jpg` (1920×1080, até 1,5 MB): capa e arte de fundo do console.
  Ainda não existem: crie e acrescente `"cover"` / `"background"` no `playzin.json`.
- Integração com o SDK (`playzin/sdk`): `ready()` no Boot, **VOLTAR AO CONSOLE** no menu (`exitToMenu()`), pausa pelo
  menu rápido do console (`onLauncherMessage`, em `sceneReady`), entrada travada com o menu aberto
  (`isPausedByLauncher`, no `Controls`) e conquistas (`unlockAchievement`).

## Controles

| | P1 | P2 | Controle |
|---|---|---|---|
| Mover | W A S D | setas | analógico / direcional |
| Ação / confirmar | Espaço | Enter | A, X, RB |
| Especial | Shift esq. / F | Shift dir. / . | B |
| Pausa | P / Esc | P / Esc | START |
| Voltar (menus) | Esc / Backspace | Esc / Backspace | B / BACK |
| Janela de controles | H | H | LB |

Jogando sozinho, o P1 usa o teclado todo. O 1º controle é do P1, o 2º do P2...; **Y** (ou **T**) na abertura troca
os controles do P1 e do P2. **N** na abertura liga/desliga o som.

## Modo desenvolvedor

Abra com **`?dev`** no endereço (`http://localhost:8080/?dev`). Sem isso, nada muda para quem joga.
`?dev&cena=Play` abre direto numa cena. Na partida: **K** termina na hora · **J** +10 estrelas. Os atalhos ficam em `src/game/dev.ts` (anote os novos lá e aqui).

## Estrutura

```
src/
  main.tsx, App.tsx, App.css      shell React: canvas do Phaser + janela de controles (H / LB)
  PhaserGame.tsx                  ponte React ↔ Phaser
  game/
    main.ts                       config do Phaser e a lista de cenas
    constants.ts                  id, título, resolução (480×270), cores, jogadores, números de ajuste
    save.ts                       createStore: saves no localStorage com o prefixo do jogo
    progress.ts                   o progresso (recorde, partidas) e APAGAR PROGRESSO
    achievements-list.ts          a lista das conquistas (vai para o playzin.json)
    achievements.ts               liberar, contar, sincronizar com o console, aviso na tela
    dev.ts                        modo desenvolvedor (?dev)
    help.ts                       textos da janela de controles, uma página por cena
    EventBus.ts                   eventos entre o React e o Phaser
    input/Controls.ts             teclado + controle por jogador (InputState), travado com o menu do console aberto
    input/pads.ts                 qual controle é de quem (troca P1/P2)
    audio/Music.ts                sintetizador chiptune (Web Audio) + tocador; volumes e mudo salvos
    audio/sfx.ts                  efeitos sonoros sintetizados: sfx(cena, 'nome')
    audio/menuMusic.ts            tema do menu
    audio/songs/                  uma música por arquivo
    assets/manifest.ts            lista de spritesheets, imagens e animações (nomes e tamanhos)
    assets/placeholders.ts        arte provisória desenhada em código
    assets/art/sprites/           ← PNGs finais das spritesheets
    assets/art/backgrounds/       ← PNGs finais dos cenários
    scenes/ui.ts                  pixelText, Parallax, MenuList, sceneReady
    scenes/Boot.ts                carrega a arte (ou gera placeholders), anima, avisa o console
    scenes/Opening.ts             abertura + menu principal (+ VOLTAR AO CONSOLE no Playzin)
    scenes/Options.ts             volumes e apagar progresso
    scenes/Achievements.ts        tela de conquistas
    scenes/Play.ts                a partida de exemplo (troque pela primeira fase)
```

## Arte

Especificação em **[ART_SPECS.md](./ART_SPECS.md)**. Cada PNG salvo em `src/game/assets/art/` com o nome e o
tamanho do `manifest.ts` substitui o placeholder sozinho; tamanho errado gera um aviso no console do navegador.

## Som

Sem arquivos de áudio: músicas e efeitos são sintetizados (`audio/`). Música nova: copie um arquivo de
`audio/songs/`, escreva acordes e melodia (`nota:duração`, compassos separados por `|`). Efeito novo: uma receita
em `RECIPES` (`audio/sfx.ts`).

## Versões

A versão do jogo é o `version` do `package.json`: aparece no canto da abertura (`__APP_VERSION__`) e vai para o
cartucho a cada build. Para fechar uma versão (na `main`, sem nada pendente; no Windows, pelo Git Bash):

```bash
./release.sh                  # mostra a versão atual e as próximas possíveis
./release.sh minor --dry-run  # ensaia
./release.sh minor            # build, sobe a versão (package.json, lock, playzin.json), commit, tag e push
```

`major` = mudança grande (save incompatível) · `minor` = novidade (fase, modo, tela) · `patch` = correção.
