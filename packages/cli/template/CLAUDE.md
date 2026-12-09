# __GAME_NAME__ — como este projeto é feito

Jogo para o console Playzin, no padrão dos jogos do Playzin (o mesmo do *Di & Bru e o Livro dos Finais Felizes*).
O README explica o jogo e os comandos; aqui ficam as decisões que valem para qualquer mudança.

## Pilha e formato

- Phaser 4 + React 19 + TypeScript (strict) + Vite. React é só a casca (canvas + janela de controles em HTML);
  o jogo inteiro é Phaser.
- Resolução interna fixa **480×270** (16:9), `pixelArt: true`, escala FIT. Tudo é pensado nessa grade.
- Fonte única: Press Start 2P (`@fontsource`, empacotada; o Boot espera ela carregar). Textos sempre com
  `pixelText()` (`scenes/ui.ts`), em tamanhos 8/16/24; maiúsculas acentuadas viram a vogal simples (`fixAccents`).
- Tudo empacotado no build: nada da internet (o console pode estar sem rede). `base: './'` no Vite.

## Regras

- **Texto do jogo e comentários em português do Brasil**, no tom de quem joga ("Peguem as estrelas!").
- **Números de ajuste não ficam espalhados**: vão em `constants.ts` (ou num bloco no topo da cena), com um
  comentário dizendo o que acontece ao mudar.
- **Arte**: toda imagem está no `assets/manifest.ts` (nome, tamanho, quadros) e tem um pintor em
  `assets/placeholders.ts`. O jogo roda inteiro com placeholders; o PNG final em `assets/art/` substitui sozinho.
  Arte nova = manifesto + pintor + seção no `ART_SPECS.md`. Nunca carregue PNG fora do Boot.
- **Som**: sintetizado. Músicas em `audio/songs/` (uma por arquivo, originais), efeitos em `RECIPES` de
  `audio/sfx.ts`. Tocar efeito: `sfx(cena, 'nome')`. Nada de arquivos .mp3/.ogg.
- **Entrada**: as cenas só leem `Controls` (`read()` uma vez por quadro, `readAll`/`mergeStates` nos menus).
  Nada de `keydown` solto para jogabilidade (só para atalhos de sistema e do modo dev). Teclado + controle sempre
  juntos; todo menu funciona com controle, teclado e mouse.
- **Saves**: só pelo `createStore` (`save.ts`), com validação do que veio do disco. Chaves lançadas não mudam de
  formato. Tudo que é salvo tem um `reset` ligado ao APAGAR PROGRESSO.
- **Conquistas**: a lista é `achievements-list.ts` (o build copia para o `playzin.json`); liberar com
  `unlock(cena, id)` / `addProgress(cena, id)`. Ids não mudam depois de lançados.
- **Toda cena**: termina o `create()` com `sceneReady(this, …)` (avisa o React, mostra avisos pendentes, liga a pausa
  do console) e ganha uma página em `help.ts`. Cena com partida pausa por três origens: menu, janela de controles
  (`EventBus` 'help') e menu rápido do console — pausar = física, relógio da cena, tweens, animações e música.
- **Modo dev**: atalhos de teste só atrás de `DEV_MODE` (`?dev`), documentados em `dev.ts` e no README.
- **Versão**: só o `release.sh` mexe no número (package.json → tela de abertura e cartucho).

## Conferir antes de entregar

- `npm run build` sem erros (é o typecheck + build).
- `npm run cartucho` com o Playzin rodando (`npm start` na pasta dele): abre, `ready()` tira o "Carregando…",
  o menu rápido pausa e retoma, VOLTAR AO CONSOLE funciona.
- Jogue com controle e com teclado; com 1 e com o máximo de jogadores.
