# Playzin

Um console caseiro: um Raspberry Pi ligado na TV que roda jogos HTML/JS a partir de
**cartuchos** (pendrives). Plugou o cartucho, o jogo aparece. Tirou, volta para o menu.

```
[pendrive] → daemon (Node/TS) ── WebSocket ──→ launcher (Phaser) ──→ jogo num iframe
               ├─ detecta e monta o cartucho
               ├─ valida o playzin.json
               └─ serve os arquivos em http://127.0.0.1:7777/cart/...
```

## Estrutura

| Pasta | O que é |
|---|---|
| `packages/shared` | Tipos e contratos comuns (manifesto, mensagens do WebSocket) |
| `packages/daemon` | O "kernel": servidor Fastify, WebSocket e detecção de cartuchos |
| `packages/launcher` | A tela inicial do console (HTML/CSS/TS): fileira de jogos, ícones de sistema, sons |
| `packages/sdk` | Lib que os jogos importam: input unificado, saves, `ready()`, `exitToMenu()` |
| `packages/som` | O som das músicas dos jogos: formato das músicas, sintetizador, export e tocador de arquivos |
| `packages/cli` | Pacote **`playzin`**: o comando que prepara/valida/grava cartuchos + o SDK (`playzin/sdk`) e o som (`playzin/som`) |
| `cartridges/hello-playzin` | Cartucho de exemplo |
| `scripts/pi` | Setup do Raspberry Pi (systemd, cage, Chromium, polkit) |
| `dev-slot/` | "Slot de cartucho" de mentira para desenvolver sem pendrive |

## Rodando no computador

Requer Node 20+.

```bash
npm install
npm start               # compila tudo e sobe o daemon
```

Abra **http://127.0.0.1:7777** e, em outro terminal:

```bash
npm run cart:insert     # "insere" o cartucho de exemplo (copia para dev-slot/)
npm run cart:eject      # remove todos os cartuchos do dev-slot
```

Inserir de novo um jogo que já está no console troca a fita sozinho: o daemon percebe que o
`playzin.json` do cartucho mudou, tira o antigo (o jogo aberto volta ao menu) e carrega a versão
nova. O mesmo vale para um pendrive regravado com o console ligado.

**Com um pendrive de verdade:** no Mac, o daemon observa `/Volumes`; no Windows, a raiz de cada
unidade (D:, E:, F:… menos a do sistema). Copie o cartucho
para a raiz do pendrive e plugue:

```bash
npm run cart:pack -- /Volumes/NOME_DO_PENDRIVE   # cartucho de exemplo
```

Para os seus jogos, use o comando `playzin` dentro da pasta de cada um (próxima seção).

### A tela inicial

Ao ligar, o console mostra uma abertura de uns 3 segundos: um cartucho encaixa na fenda, o nome
Playzin aparece letra por letra e toca um acorde. Qualquer botão, tecla ou clique pula a abertura.

- **Fileira de jogos:** o cartucho inserido aparece primeiro; os jogos que já passaram pelo
  console ficam logo depois, esmaecidos, pedindo para inserir o cartucho.
- **Página do jogo:** **Y** num jogo (ou **A** num jogo sem o cartucho) abre a página de detalhes:
  capa, nome, autor, versão, quantos jogadores, se o cartucho está no console e a descrição (do
  `playzin.json`); do perfil ativo, tempo jogado, partidas, última vez, conquistas e progresso salvo;
  a lista de conquistas e as últimas capturas. Ações (← →, A): **Jogar**, **Ver capturas** (o álbum
  já filtrado no jogo; B volta para a página), **Apagar progresso** e **Remover da lista** (essas
  duas pedem A duas vezes). ↑ ↓ rolam a página. Funciona com o cartucho fora: o console guarda os
  dados do jogo quando ele entra.
- **Perfil:** o avatar no canto superior esquerdo mostra quem está jogando; suba até ele (ou clique)
  para trocar de perfil. Veja [Perfis](#perfis-até-4-pessoas-por-console).
- **Ícones de sistema:** Controles (pareamento dos controles), Wi-Fi (escolher a rede), Atividade (tempo
  de jogo do perfil, jogo a jogo, e quanto cada perfil jogou de cada um), Capturas (o álbum de
  capturas de tela, veja [Capturas de tela](#capturas-de-tela)), Dados salvos (progresso de cada
  jogo, com opção de apagar), Configurações (volume e saída de som, protetor de tela, Bluetooth
  para fones, teclados e mouses, atualização, backup, restaurar padrão de fábrica, versão, status), Tela cheia (também pela tecla **F**)
  e Desligar (veja [Desligar e reiniciar](#desligar-e-reiniciar)).
  O botão de tela cheia some quando o navegador já ocupa a tela toda (modo quiosque do Pi, F11).
  No Chrome/Edge, em tela cheia o Esc continua indo para o jogo; para sair, segure Esc ou use o botão.
- Navegue com direcional/setas, mouse (clique seleciona, segundo clique abre) ou controle.

### Protetor de tela

Depois de um tempo sem ninguém mexer em controle, teclado ou mouse, a tela escurece e mostra só o
relógio e a data, bem fracos, mudando de lugar a cada 20 segundos. Protege TVs OLED de marcar a
imagem do menu e economiza energia. Qualquer botão acorda, e esse aperto não faz nada no menu nem
no jogo.

- O tempo é escolhido em **Configurações** (← →): 2, 5 (padrão), 10, 15 ou 30 minutos, ou Nunca.
  **X** mostra o protetor na hora. A escolha fica guardada no console.
- **Jogando**, ele espera pelo menos 15 minutos (cenas sem controle, textos longos) e **pausa o
  jogo** enquanto está na tela, como o menu rápido. Ao acordar, o jogo continua.

### Resolução da tela

Por padrão, o console usa a **resolução máxima da TV**, como sempre. Numa TV 4K isso é muito pixel
para o Raspberry Pi desenhar e os jogos ficam mais lentos. Em **Configurações → Resolução da tela**
dá para escolher uma menor (a TV amplia a imagem para a tela toda):

- **← →** escolhe entre **Automática** (a máxima da TV) e as resoluções menores que **a TV
  conectada aceita**: 4K, 1440p, 1080p, 900p e 720p. Nunca aparece uma maior do que a TV aguenta.
- **A** aplica. A TV pisca e mostra a resolução nova perguntando **Manter esta resolução?**:
  **A** mantém, **B** desfaz. Sem resposta em 15 segundos (a TV ficou sem imagem, por exemplo), a
  anterior volta sozinha.
- A escolha fica guardada e vale a cada vez que o console liga. Ligado em outra TV que não aceita
  essa resolução, o console usa a máxima dela. O padrão de fábrica volta para Automática.

No Pi, quem troca é o `wlr-randr` (instalado pela atualização do sistema), falando com o cage.

### O menu rápido

Durante o jogo, o botão Xbox/PS (ou View + Menu, ou Esc segurados por 1 s) abre um menu por
cima do jogo, com o nome e a capa do jogo, quem está jogando, há quanto tempo e quantos
controles estão ligados:

- **Continuar:** volta para o jogo (também com B, Esc ou o botão Xbox de novo);
- **Capturar tela:** volta para o jogo e tira uma captura da tela (o menu não aparece nela);
- **Reiniciar jogo:** grava os saves e recarrega o jogo do começo (A duas vezes);
- **Sair do jogo:** volta para a tela inicial (A duas vezes).

Enquanto o menu está aberto, o jogo fica pausado: jogos com o SDK recebem um aviso de pausa e
o `PlayerInput` não enxerga os botões usados no menu. Nos jogos sem o SDK, o console pausa os
`<audio>`/`<video>` da página e tira o teclado do jogo, mas o jogo em si continua rodando.

| Ação | Teclado | Controle |
|---|---|---|
| Navegar | setas / WASD | direcional ou analógico |
| Jogar / OK | Enter / Espaço | A |
| Voltar / fechar painel | Backspace | B |
| Página do jogo (detalhes) | I | Y |
| Remover jogo da lista / editar perfil | L | X |
| Menu rápido (durante o jogo) | segurar Esc por 1 s | botão Xbox/PS, ou View + Menu por 1 s |
| Capturar a tela (durante o jogo) | F8 ou Print Screen | View + RB |

### Capturas de tela

Como nos consoles atuais, dá para tirar uma foto da tela do jogo a qualquer momento:
**View + RB** no controle, **F8** ou **Print Screen** no teclado, ou **Capturar tela** no menu
rápido. A tela pisca, toca um som de câmera e aparece "Captura salva" com a miniatura.

- **Capturas**, na tela inicial, mostra o álbum: a grade das mais novas para as mais antigas
  (**Y** filtra por jogo), **A** abre a foto (← → passam para a anterior/próxima, com quem estava
  jogando e quando) e **X** duas vezes apaga.
- O álbum é um só para o console (como no Switch): cada captura guarda quem estava jogando, e
  excluir um perfil não apaga as fotos dele.
- Os jogos não precisam fazer nada. O console lê o `<canvas>` do jogo (Phaser, Pixi, three.js,
  canvas 2D), inclusive WebGL, na resolução do próprio jogo: um jogo de 1280×720 sai 1280×720 mesmo
  numa TV 4K, e pixel art pequena é ampliada sem borrar. Textos e botões feitos em HTML por cima
  do canvas não entram na captura; jogos feitos só de HTML, sem canvas, não podem ser capturados.
- Ficam em JPEG em `.playzin-data/screenshots/` no computador e em `/var/lib/playzin/screenshots/` no
  Pi (imagem, miniatura e um `.json` com jogo, perfil e data). O console guarda até 1000 capturas
  e para de gravar se o cartão ficar com menos de 200 MB livres (os saves têm prioridade).

### Desenvolvendo o launcher com hot reload

```bash
npm run dev:daemon      # terminal 1 (porta 7777)
npm run dev:launcher    # terminal 2 → http://localhost:5173 (repassa /ws, /api e /cart ao daemon)
```

## Criando um cartucho

Um cartucho é o **build do jogo** com um `playzin.json` na raiz (e, de preferência, uma capa).
O pacote `playzin` (em `packages/cli`) cuida de tudo isso para qualquer jogo.

### Jogo novo do zero: `playzin new`

Para começar um jogo já no padrão dos jogos do Playzin (o mesmo do *Di & Bru e o Livro dos Finais
Felizes*), com o Playzin compilado (`npm install && npm run build` aqui):

```bash
npm run novo-jogo -- ../meu-jogo --name "Meu Jogo" --players 1-2
```

Cria a pasta ao lado do Playzin, já com git (branch `main` e o primeiro commit) e `npm install`
(`--no-git` e `--no-install` pulam esses passos; `--id` e `--author` mudam o que vai no `playzin.json`).
O jogo nasce rodando, com uma partida de exemplo, e segue as mesmas decisões do Di & Bru:

- **Phaser 4 + React + TypeScript + Vite**, resolução interna **480×270** em pixel art, fonte Press Start 2P
  empacotada, `base: './'`;
- **arte por manifesto** (`assets/manifest.ts`): cada imagem tem um placeholder desenhado em código e o PNG
  final em `assets/art/` substitui sozinho; especificação no `ART_SPECS.md`;
- **som sintetizado** (Web Audio, sem arquivos): o motor de música e os efeitos do Di & Bru;
- **controles por jogador** (teclado + controle juntos, troca de controle P1/P2), entrada travada com o menu
  rápido do console aberto;
- **saves** com prefixo do jogo e validação (`createStore`), **conquistas** numa lista só que o build copia
  para o `playzin.json`;
- **pausa** pelo menu, pela janela de controles (H / LB, em HTML) e pelo menu rápido do console;
- **SDK integrado**: `ready()`, VOLTAR AO CONSOLE, `unlockAchievement`, `onLauncherMessage`;
- **modo dev** (`?dev`, e `?dev&cena=Play` abre direto numa cena), versão no canto da abertura e `release.sh`;
- `README.md` e `CLAUDE.md` com a estrutura e as regras do padrão.

O template fica em `packages/cli/template/` (marcadores `__ASSIM__` são trocados pelos dados do jogo).
Uma melhoria que deve valer para os próximos jogos vai lá.

### 1. Instalar num jogo que já existe (uma vez)

Com o jogo numa pasta **ao lado** do Playzin (`.../playzin/` e `.../meu-jogo/`) e o Playzin já
compilado (`npm install && npm run build` aqui):

```bash
cd ../meu-jogo
npm install -D ../playzin/packages/cli
npx playzin init --players 1-2
```

O `init` cria `public/playzin.json` (id, nome a partir do `<title>`, versão do `package.json`),
adiciona os scripts `cartucho` e `cartucho:pendrive` e avisa se falta `base: './'` no Vite.
Como a instalação é um link para esta pasta, melhorias no Playzin chegam ao jogo sem reinstalar.

### 2. Usar

```bash
npm run cartucho                                 # compila, confere e insere no console de desenvolvimento
npm run cartucho:pendrive -- /Volumes/PENDRIVE   # compila, confere, limpa o pendrive e grava (Windows: E:\)
npx playzin check                                # só confere o último build
npx playzin eject                                # tira o jogo do console de desenvolvimento
npx playzin musicas                              # gera os arquivos das músicas (veja Músicas, abaixo)
npx playzin help
```

A cada build, o comando:
- copia a versão do `package.json` para o `playzin.json` (a do `package.json` vale);
- confere o manifesto, o arquivo de entrada e a capa (quadrada, até 400 KB);
- recusa caminhos absolutos no HTML (o jogo roda em `/cart/<slot>/`, então no Vite use `base: './'`);
- avisa se o jogo carrega coisas da internet (o console pode estar sem rede);
- avisa se as músicas mudaram depois do último `playzin musicas`.

No `pack`, o pendrive é limpo antes de gravar, mas só se estiver vazio ou já for um cartucho
Playzin. Com outros arquivos, o comando para e lista o que encontrou (use `--force` para apagar
mesmo assim). Pastas de projeto, a pasta pessoal e a unidade do sistema nunca são aceitas.

### O playzin.json

```json
{
  "id": "chapelao",
  "name": "Chapelão the Game",
  "version": "1.0.0",
  "entry": "index.html",
  "cover": "cover.png",
  "background": "background.jpg",
  "players": [1, 2]
}
```

- `id`: minúsculas, números, `.`, `-` ou `_`. Identifica o jogo na lista do console.
- `entry` (padrão `index.html`) e `cover` são caminhos relativos à raiz do cartucho.
- A capa aparece num bloco **quadrado**: use **512×512** (PNG ou JPG, até 400 KB) em `public/cover.png`.
  Sem capa, o console gera uma com as iniciais do jogo.
- `background` (opcional): a **arte de fundo**. Ela aparece atrás do topo da **página do jogo**
  (detalhes), suavizada e sumindo para baixo; a tela inicial continua com o fundo normal. Use
  **1920×1080** (16:9) em JPG ou PNG, até 1,5 MB, em `public/background.jpg`; o que importa fica na
  parte de cima da imagem. O console guarda uma cópia, então a arte aparece também com o cartucho
  fora. O `playzin check` avisa se ela não existe, é grande demais ou não é 16:9.
- `achievements` (opcional): as conquistas do jogo. Veja [Conquistas](#conquistas).

### Conquistas

O jogo declara as conquistas no `playzin.json` e desbloqueia pelo SDK:

```json
"achievements": [
  { "id": "primeira-estrela", "name": "Primeira estrela", "description": "Pegue a sua primeira estrela." },
  { "id": "ultimo-segundo", "name": "No apagar das luzes", "description": "Pegue uma estrela no último segundo.", "hidden": true }
]
```

```ts
import { unlockAchievement, isAchievementUnlocked } from 'playzin/sdk';

unlockAchievement('primeira-estrela');           // pode chamar sempre que a condição valer
if (isAchievementUnlocked('ultimo-segundo')) { … } // o perfil que está jogando já tem?
```

- `id` no mesmo formato do id do jogo; `name` até 60 caracteres; `description` até 140; até 100
  conquistas. `hidden: true` deixa a conquista **secreta**: nome e descrição só aparecem depois
  de desbloqueada. O `playzin check` confere tudo isso.
- Na primeira vez, o console mostra "Conquista desbloqueada" por cima do jogo, com um som. Chamar de
  novo não repete o aviso; um id que não está no `playzin.json` só gera um aviso no console do
  navegador (para quem está fazendo o jogo).
- O jogo já salvava conquistas por conta própria? Ao abrir, mande as que ele já tem com
  `unlockAchievement(id, { silent: true })`: o console guarda sem aviso nem som (o aviso fica para
  as que forem desbloqueadas jogando).
- Cada perfil tem as suas conquistas (`saves/<perfil>/_achievements.json`). O menu rápido mostra
  "3 de 4 conquistas".
- A tela **Conquistas** (troféu na fileira de ícones da tela inicial) é só delas: o total do perfil
  (quantas, %, jogos completos), as últimas desbloqueadas em qualquer jogo e a lista de jogos com o
  progresso de cada um. A num jogo abre as conquistas dele (↑/↓ percorre, Y filtra entre todas,
  desbloqueadas e bloqueadas).
- Só o jogo do cartucho inserido desbloqueia, e só as conquistas dele. O console guarda a lista de
  cada jogo que já passou por ele (`saves/_achievements.json`), então a tela Conquistas continua
  mostrando as conquistas com o cartucho fora.
- Fora do console, `unlockAchievement()` não faz nada.

### SDK (opcional, recomendado)

```ts
import { PlayerInput, createSaveStore, ready, exitToMenu, isInsidePlayzin, onLauncherMessage } from 'playzin/sdk';

const controls = new PlayerInput({ player: 0 });   // teclado + controle do Jogador 1
const saves = createSaveStore('chapelao');

// no update() da cena:
controls.update();
if (controls.justPressed('confirm')) pular();
const { x } = controls.getMove();                   // -1..1, analógico ou direcional

saves.set('fase', 3);
ready();                                            // terminou de carregar (tira o "Carregando…")
if (isInsidePlayzin()) mostrarOpcao('VOLTAR AO CONSOLE', exitToMenu);

// menu rápido do console aberto/fechado: pare relógios, música, inimigos...
onLauncherMessage((tipo) => (tipo === 'pause' ? pausarJogo() : retomarJogo()));
```

Ações: `up`, `down`, `left`, `right`, `confirm` (A), `back` (B), `action` (X), `special` (Y), `pause` (Menu).
`player` segue a ordem escolhida em Controles → Mudar a ordem dos jogadores (sem ordem, a ordem em
que os controles conectaram). Para ler os controles direto: `getPlayerGamepads()` (`[0]` é o
Jogador 1; quem desligou o controle fica `undefined`, sem empurrar os outros) e `getPlayerGamepad(n)`.
Fora do console, `ready()` e `exitToMenu()` não fazem nada: o jogo continua rodando normalmente no navegador.
Com o menu rápido aberto, o `PlayerInput` não registra nada (e o botão usado para fechar o menu não
vaza para o jogo); `isPausedByLauncher()` diz se o menu está aberto agora.
Conquistas: `unlockAchievement(id)` e `isAchievementUnlocked(id)` (veja [Conquistas](#conquistas)).
O `mozin-e-mozinzin-the-game` é um exemplo completo de jogo integrado.

### Músicas: `playzin/som` e `playzin musicas`

Sintetizar música ao vivo no navegador pesa no Raspberry Pi (o som picota). Por isso as músicas dos jogos são
**escritas como dados** e **tocadas como arquivos**:

1. **A música** é um arquivo `.ts` no jogo (padrão: `src/game/audio/songs/`, uma por arquivo), com acordes e melodia
   por compasso, estilo (`rock`, `waltz`, `swing`, `cyber`…) e instrumento da melodia:

   ```ts
   import type { SongDef } from 'playzin/som';

   export const TEMA: SongDef = {
     id: 'tema', title: 'TEMA', bpm: 120, beats: 4, style: 'rock', lead: 'guitar', intro: 2, loop: true,
     sections: { A: { chords: 'Am F C G', melody: 'A4:1 C5:1 E5:2 | F5:2 E5:2 | G5:4 | E5:4' } },
     form: ['A', 'A'],
     variants: [1.25], // opcional: versões em outro andamento (mesmo tom), para `setTempo`
   };
   ```

   Cada seção pode ter ainda duas linhas opcionais, na mesma escrita da melodia (um compasso por acorde):
   - `riff`: a **guitarra base** nota a nota (escreva entre Mi2 e Mi4). `D3:0.5` = abafada, `D3!:1` = acorde de
     quinta aberto, `D3*:0.5` = nota solta aberta. O baixo dobra o riff uma oitava abaixo e, nesses compassos, os dois
     tomam o lugar da guitarra e do baixo do estilo (bateria, arpejo e "cama" continuam).
   - `counter`: um **contracanto**, tocado pelo instrumento `counter` da música (sem ele, o mesmo da melodia), um
     pouco mais baixo que a melodia. O `stab` (batida curta de sintetizador em oitava) é bom para isso.

2. **O export** — `npx playzin musicas` (no jogo, como script: `"musicas": "playzin musicas"`) — lê todas as músicas
   da pasta, gera cada uma com o sintetizador num Chrome/Edge/Chromium **sem janela** (o mesmo motor de áudio do
   console) e grava `public/musicas/<id>.ogg` (Ogg Opus, mono, 64 kbit/s; variantes em `<id>@1.25.ogg`) e o manifesto
   `public/musicas/musicas.json` (por música: arquivo, bpm, tempos por compasso, introdução, trecho que repete em
   amostras e segundos, taxa, duração, volume, variantes). Só refaz o que mudou: cada música tem uma impressão
   digital, e o manifesto guarda a versão do sintetizador (mexeu num instrumento, refaz tudo). Opções: `--todas`
   (refaz tudo), `--conferir` (só confere; erro se estiver velho), `--pasta <pasta>` (ou
   `"playzin": { "musicas": "<pasta>" }` no `package.json`), `--kbps <n>`, `--navegador <caminho>` (ou
   `PLAYZIN_NAVEGADOR`). Os arquivos gerados vão para o git, junto com o jogo.
   - Os `.ts` das músicas são lidos com o empacotador que o jogo já tem (rolldown no Vite 8, esbuild nos anteriores);
     sem nenhum, o Node 22.6+ lê direto. O `playzin` continua sem dependências.
   - Precisa de um Chrome, Edge ou Chromium instalado só para gerar (no Windows/Mac acha sozinho; no Linux, pelo PATH).
   - Coloque o export no build do jogo (`"build": "playzin musicas && tsc -b && vite build"`): sem mudanças ele só
     confere (meio segundo, sem abrir navegador), e o cartucho nunca sai com música velha.

3. **O tocador** (`playzin/som`): `MusicLibrary.for(ctx)` lê o manifesto e baixa/decodifica cada arquivo quando
   precisa (guarda as 3 últimas músicas; `pin(id)` segura uma, como a do menu); `new FilePlayer(lib, ctx, saída, id,
   bpm)` toca com `start`, `pause`, `resume`, `stop(fade)`, `setTempo(rate)` e o relógio `beat`. A introdução toca uma
   vez e o resto repete sem emenda. `setTempo` troca para a variante daquele andamento no próximo meio tempo (uma
   mistura de 80 ms, mesmo tom); outro andamento acelera o próprio arquivo (o tom muda junto). Se o arquivo ainda não
   chegou no `start`, espera até 3 s para começar do começo (`wait`); a música que não está no manifesto chama
   `onMissing` (o Lutinha de Palito toca ao vivo no `npm run dev` e avisa no console).

**Sem emenda na repetição.** O fim de cada compasso soa por cima do seguinte (o fim das notas, o prato). O export
gera a introdução, a forma e mais um ou dois compassos da forma seguinte já somados, e o trecho que repete começa
depois que o som da introdução sumiu: tocar do começo até o fim do trecho é a música exata, e voltar do fim para o
começo do trecho cai no mesmo som. O ponto exato da emenda é escolhido depois de codificar, onde as duas codificações
mais se parecem (o que sobra é menor que a diferença entre duas amostras vizinhas).

Efeitos sonoros curtos continuam sintetizados na hora: são leves e precisam reagir ao jogo.
O pacote `@playzin/som` (em `packages/som`) também tem o sintetizador ao vivo (`LivePlayer`, `renderBar`, `play`) e as
peças que os efeitos usam (`oscNode`, `filterNode`).

## Controles Bluetooth

O pareamento é feito pela tela do console, sem terminal: **Controles → Adicionar controle**.

1. Coloque o controle em modo de pareamento (a tela mostra como no Xbox, DualSense e DualShock 4).
2. Ele aparece em "Encontrados"; escolha e aperte **A**.
3. O console pareia, marca como confiável e conecta. Daí em diante, basta ligar o controle.

Em Controles também dá para **esquecer** um controle (X duas vezes). Essa tela mostra só controles
de jogo.

**Fones, teclados e mouses:** ficam em **Configurações → Bluetooth**, separados em Áudio, Teclados e
mouses e Outros, como no PS5 e no Switch. **Adicionar aparelho** procura tudo, menos controles, e
pareia do mesmo jeito (A no aparelho, X duas vezes para esquecer). Um aparelho pareado mas desligado
ganha **A = Conectar** (para fones que não reconectam sozinhos).

**Som:** em **Configurações**, as duas primeiras linhas são **Volume** (←/→, de 5 em 5) e **Saída de
som** (←/→ entre TV, saída P2 e os fones Bluetooth conectados). Jogando, o volume também fica no
**menu rápido**. Um fone ou caixa de som Bluetooth vira a saída **sozinho** quando conecta ("Som
saindo por: …"), e quando ele desconecta o som **volta** para onde estava antes, com um aviso na TV.
Com o fone conectado dá para voltar à TV em Saída de som, e depois devolver o som ao fone com
**A = Usar para o som** na tela Bluetooth. No Pi, quem toca o som é o **PipeWire** (instalado pelo
`setup.sh`); o daemon muda volume e saída com `wpctl`.

**Ordem dos jogadores:** em Controles → **Mudar a ordem dos jogadores**, cada pessoa aperta **A**
no próprio controle, na ordem (o primeiro vira o Jogador 1, e assim por diante, até 4). O controle
vibra ao ganhar o número, e a tela fecha sozinha quando todos os controles ligados escolheram
(**Menu ☰** ou Enter concluem antes; **B** cancela). A ordem vale até o console desligar. Se o
controle de um jogador desligar, os outros continuam com o mesmo número. Jogos feitos com o SDK
seguem esta ordem; jogos que leem a Gamepad API direto usam a ordem de conexão.

**Celular como controle:** em Controles → **Usar o celular como controle**, a TV mostra um QR code.
Com o celular no **mesmo Wi-Fi** do console, aponte a câmera, abra o link e deite o celular: ele vira
um controle completo (analógico, direcional, A/B/X/Y, LB/RB, View, Menu e o botão do Playzin, que
abre o menu rápido), sem instalar nada. Até 4 celulares.

- Para o console, o celular é um controle como outro qualquer: vale nos menus, em **todos os jogos**
  (inclusive os que não usam o SDK), na ordem dos jogadores e no remapeamento (como o modelo
  "Playzin Celular"). O celular mostra qual jogador ele é, vibra de leve a cada toque e vibra quando o
  jogo pede (só no Android: o iPhone não deixa páginas vibrarem).
- **Segurança:** os celulares falam com o console por uma porta separada (7779), aberta para a rede de
  casa, que serve **só** a página do controle: nada da API, dos saves ou dos cartuchos. Para entrar, é
  preciso o código do QR, que muda toda vez que a tela abre e para de valer quando ela fecha (ou em 5
  minutos). Quem já entrou continua conectado.
- **Tela apagou?** O celular reconecta sozinho como o mesmo jogador (tem 20 segundos para voltar).
  Desligar o bloqueio automático da tela do celular durante o jogo evita isso.
- Na mesma tela da TV dá para ver os celulares conectados e **desconectar** um (X duas vezes); ele
  precisa do QR de novo para voltar.
- No Wi-Fi de casa, a resposta costuma ficar entre 10 e 30 ms: ótimo para jogos casuais e de festa.

**No computador** também funciona: o celular abre o endereço do PC na rede (o QR já traz). No Windows,
o firewall pode perguntar se o Node pode receber conexões na rede privada: permita. Para desligar a
porta dos celulares: `PLAYZIN_PHONE=0`.

**Remapear botões:** em Controles → **Remapear botões**, escolha a função (A, B, X, Y, LB, RB,
LT, RT, View, Menu, L3, R3 e o direcional), aperte **A** e depois o botão do controle que vai fazer
aquela função: os dois trocam de lugar. Há também **Layout Nintendo** (A↔B e X↔Y) e **Restaurar o
padrão**. O botão Guide e os analógicos não mudam. Esperando o botão, Esc ou Backspace no teclado
cancelam; o teclado funciona sempre, mesmo com os botões trocados.

- **De qual controle:** na linha de cima (← →), **Todos os controles** ou um **modelo** (os ligados
  agora e os que já têm mapeamento próprio). O mapeamento de um modelo vale no lugar do de todos;
  modelos sem o seu seguem o de todos. **Seguir "Todos os controles"** apaga o mapeamento próprio.
- O console reconhece o **modelo** (fabricante + produto que o controle informa), não cada controle:
  dois controles iguais dividem o mesmo mapeamento. O navegador não informa nada que diferencie dois
  controles do mesmo modelo de um jeito que sobreviva a desligar e ligar.
- Escolhendo um modelo, só um controle daquele modelo vale na espera pelo botão.
- Vale para todos os jogos (inclusive os que não usam o SDK e cartuchos antigos) e para os menus do
  console, na hora, e fica guardado no console.

Por baixo: o launcher troca o `navigator.getGamepads()` da própria janela, e o daemon injeta a mesma
troca no começo do HTML de cada jogo, antes de qualquer script dele; para cada controle, o jogo
pergunta ao launcher qual mapeamento vale (pelo `Gamepad.id`).

**Bateria:** a barra de cima mostra a bateria de cada controle Bluetooth ligado, e Controles mostra
a porcentagem de cada um. Com 15% ou menos, o console avisa uma vez (inclusive por cima do jogo).
A carga vem do BlueZ (`org.bluez.Battery1`) ou, quando ele não informa, do kernel
(`/sys/class/power_supply`: DualSense/DualShock, Xbox com o xpadneo, Joy-Con). Controles que não
informam a bateria (vários 8BitDo, por exemplo) aparecem sem ela.

**O primeiro controle:** para navegar até "Adicionar controle" é preciso algum controle. Se o
console ligar sem nenhum controle pareado, ele entra em **pareamento automático** por 5 minutos:
coloque o controle em modo de pareamento e ele é conectado sozinho (o rodapé avisa quando isso
está ativo). Um controle com cabo USB ou um teclado USB também funcionam na hora.

**No computador** não existe o Bluetooth do console (é o BlueZ, do Linux). Para usar e testar
a tela no Mac/Windows há um **Bluetooth simulado**, com controles de mentira (veja "Testando no
PC com Bluetooth e Wi-Fi simulados" abaixo). O 8BitDo simulado falha na primeira tentativa de
propósito, para mostrar a mensagem de erro.

## Wi-Fi

Em **Wi-Fi**, na tela inicial: a rede atual (com o IP) e as redes por perto, com a força do
sinal e um cadeado nas protegidas. Escolha uma rede e aperte **A**; se ela pedir senha, abre o
**teclado virtual**. A rede fica salva, e da próxima vez o console conecta sem pedir senha.
**X** duas vezes esquece uma rede salva e **Y** procura de novo. Senha errada? O console avisa e
abre o teclado de novo.

O teclado virtual funciona com o controle: direcional escolhe a tecla, **A** digita,
**B** apaga (com o campo vazio, cancela), **X** liga as maiúsculas, **Y** mostra/oculta a senha e
**Menu (☰)** confirma. A tecla **?123** troca para números e símbolos. Um teclado de verdade
(USB ou Bluetooth) também funciona: é só digitar.

A rede configurada no Raspberry Pi Imager, na gravação do cartão SD, já aparece como salva.
Os jogos não precisam de internet; ela serve para acertar o relógio (o Pi 4 não guarda a hora
desligado) e para atualizações.

## Desligar e reiniciar

O último ícone da tela inicial, **Desligar**, abre duas opções: **Desligar o console** e
**Reiniciar o console**. A tela mostra "Desligando…" e, um instante depois, o sistema desliga de
verdade: a TV fica sem sinal e aí pode tirar da tomada. Desligar por aqui evita estragar o
cartão de memória. Os saves já estão gravados (o console grava enquanto você joga).

No Pi, o daemon desliga pelo systemd-logind (D-Bus), com a permissão dada pelo polkit em
`scripts/pi/files/50-playzin-power.rules` (instalada pelo `setup.sh`). Se algo der errado
(falta de permissão, sistema sem responder), a tela volta para o menu com o aviso do erro.

**No computador** o desligamento é **simulado**: a tela "apaga" e qualquer botão "liga" de novo
(Reiniciar recarrega o launcher). O daemon só desliga de verdade quando roda como serviço do
systemd (o console) ou com `PLAYZIN_POWER=logind`.

## Testando no PC com Bluetooth e Wi-Fi simulados

No computador, as telas de Controles e Wi-Fi não mexem no Bluetooth nem no Wi-Fi de verdade (e o
som é sempre simulado: o volume da tela não mexe no do PC).
Para usá-las e testá-las, há versões simuladas:

```bash
npm run start:simulado
```

- Bluetooth: na busca de Controles aparecem três controles; na de Configurações → Bluetooth, um
  teclado, um mouse e uma caixa de som. O 8BitDo falha na primeira tentativa. Bateria:
  o Xbox tem 80%, o DualSense começa em 16% e perde 1% a cada 20 s (para ver o aviso de bateria
  fraca), o 8BitDo não informa.
- Som: saídas "TV (HDMI)" (60%) e "Saída de fone (P2)". Parear a caixa JBL cria a saída dela (40%)
  e o som vai para ela; esquecer a JBL faz o som voltar, com o aviso.
- Wi-Fi: começa conectado em "Casa do Diego"; a senha das redes protegidas é `playzin123`
  (qualquer outra dá "senha incorreta"); "Cafeteria Livre" é aberta.

## Perfis: até 4 pessoas por console

Cada pessoa da casa tem o seu perfil, com **nome, ícone e cor**. Os jogos salvos são separados
por perfil; Wi-Fi, controles pareados e a lista de jogos da tela inicial valem para o console todo.

- **Primeira vez:** o console pede para criar um perfil antes de jogar (nome pelo teclado virtual,
  ícone e cor com ← e →).
- **Ao ligar:** com um perfil só, ele entra direto. Com mais de um, aparece **Quem vai jogar?**,
  com o foco em quem jogou por último.
- **Trocar, criar, editar ou excluir:** pelo avatar no topo da tela inicial. Em *Quem vai jogar?*:
  A escolhe, X edita e o último cartão cria um perfil novo (enquanto houver menos de 4).
  Excluir pede confirmação (A duas vezes) e **apaga os jogos salvos daquele perfil**.
- **Quem já usava o console antes dos perfis:** os saves existentes passam para o primeiro perfil
  criado. Os perfis seguintes começam do zero em todos os jogos.

**Tema:** a cor de destaque do menu (foco, barras, botões, teclado virtual) é a cor do perfil
ativo. Em *Quem vai jogar?* o menu já mostra a cor de quem está em foco, e no editor dá para ver a
cor nova antes de salvar.

**Tempo de jogo:** o console conta quanto cada perfil jogou de cada jogo. Aparece ao lado do nome
do jogo na tela inicial, em *Dados salvos*, em *Configurações* (total) e em *Quem vai jogar?*.
A tela **Atividade** lista os jogos do perfil do mais jogado para o menos jogado, com tempo,
quantas vezes abriu e quando jogou por último; A num jogo mostra quanto cada perfil jogou dele
(o direcional rola a tela). As conquistas ficam na tela **Conquistas**.
Só conta o tempo jogando de verdade: para com a janela escondida e depois de 10 minutos sem
ninguém mexer em controle, teclado ou mouse. O launcher envia o tempo a cada 30 s, então desligar
na tomada perde no máximo isso.

Os perfis ficam em `.playzin-data/profiles.json` no computador e em `/var/lib/playzin/profiles.json`
no Pi; os saves, em uma pasta por perfil (`saves/<perfil>/<jogo>.json`, com o tempo de jogo em
`saves/<perfil>/_playtime.json`). Os jogos não precisam
saber de nada: o console entrega a cada um só o progresso do perfil que está jogando.

## Saves: o progresso fica no console

Os jogos continuam usando `localStorage` (ou o `createSaveStore` do SDK) normalmente, sem
mudar nada. Por baixo, o console:

- **guarda o progresso em disco**, um arquivo por jogo em cada perfil: `.playzin-data/saves/<perfil>/<id>.json`
  no computador, `/var/lib/playzin/saves/` no Pi. Gravação atômica, com a versão anterior em `.bak`;
- **isola os jogos:** ao abrir um cartucho, o `localStorage` recebe só os dados daquele jogo,
  e um `localStorage.clear()` dentro do jogo apaga só os dados dele;
- **grava enquanto você joga** (alguns décimos de segundo depois de cada mudança) e mais uma vez
  ao sair do jogo, inclusive quando o cartucho é puxado;
- **aproveita o progresso antigo:** o que já estava no navegador antes desta versão é copiado uma
  vez, e cada jogo leva para o save dele só as chaves que usar (só no primeiro perfil).

Em **Dados salvos**, na tela inicial, dá para ver e apagar o progresso de cada jogo do perfil
ativo (X duas vezes).
Apagar faz o jogo começar do zero na próxima vez.

Só `localStorage` é coberto: dados em IndexedDB ou cookies continuam apenas no navegador.

## Backup no pendrive

Para não perder o progresso se o cartão SD falhar, ou para levar tudo para outro console:
**Configurações → Backup no pendrive** (↓ até a linha, **A**), com um **pendrive comum** (sem jogo)
plugado. Ao plugar um, a TV avisa.

- **Fazer backup agora** copia perfis, saves, tempo de jogo, conquistas e, se quiser (**Incluir as
  capturas**), o álbum. Vai para `PlayzinBackup/<data>/` no pendrive, em arquivos comuns (JSON e
  imagens), que dá para abrir num PC. O backup é gravado numa pasta `.tmp` e só ganha o nome final no
  fim: puxar o pendrive no meio não deixa um backup pela metade (a sobra é apagada no próximo backup).
- **Restaurar** (A duas vezes num backup da lista) troca os dados deste console pelos do backup. Antes,
  o console grava no mesmo pendrive uma **cópia automática** do que tinha (aparece na lista como
  "cópia automática"), então dá para desfazer. A troca é montada ao lado e feita de uma vez; a TV
  recarrega e avisa "Backup restaurado".
- No Pi os pendrives ficam montados **somente leitura** (puxar no meio não estraga nada): o console
  só aceita escrita durante a cópia e volta para somente leitura no fim.
- Um pendrive com jogo (`playzin.json`) é um cartucho e não é usado para backup: o `pack` do comando
  `playzin` limpa o pendrive ao gravar um jogo.
- No computador, qualquer unidade de `PLAYZIN_DRIVE_ROOTS` (no Windows, D: a Z:) sem `playzin.json`
  aparece como pendrive.

## Restaurar padrão de fábrica

Para dar o console a outra pessoa: **Configurações → Restaurar padrão de fábrica**. A tela mostra o
que vai ser apagado e o que continua; para confirmar, é preciso **segurar A por 3 segundos** (o A que
abriu a tela não conta, e um toque rápido não faz nada).

- **Apaga:** perfis, saves, tempo de jogo, conquistas, capturas, artes de fundo, os ajustes da tela
  (lista de jogos, cores, protetor de tela, botões remapeados), volume e saída de som, as redes Wi-Fi
  salvas (com as senhas, inclusive a configurada pelo Raspberry Pi Imager), os aparelhos Bluetooth
  pareados e os registros do sistema.
- **Mantém:** a versão do sistema, os jogos nos pendrives, os backups feitos em pendrive e o acesso de
  administrador (o usuário do Imager e o SSH).
- No console, quem apaga é o `playzin-reset.service` (root), com o script
  `scripts/pi/files/factory-reset.sh` copiado para `/usr/local/lib/playzin` (só o root altera); o
  daemon só pode pedir para ele rodar (polkit). No fim, o Pi reinicia e volta como novo: abertura,
  pareamento automático de controles, criação do primeiro perfil e escolha do Wi-Fi pela TV.
- No PC (`npm start`), apaga os dados de teste do daemon e esquece os aparelhos e redes simulados.

## Atualização do sistema pelo Wi-Fi

Na TV: **Configurações → Atualização do sistema** (↓ até a linha, **A**). A tela mostra a versão
instalada e procura uma nova; havendo, mostra as novidades e o tamanho. **Baixar** traz o pacote em
segundo plano (o console continua usável) e confere tudo; **Instalar e reiniciar** pede **A duas
vezes**. O console reinicia sozinho, em menos de um minuto, e a TV volta já na versão nova, com o
aviso "Playzin atualizado". O console também procura sozinho uma vez por dia e avisa (com uma
bolinha no ícone de Configurações), mas **só instala com a confirmação na TV**.

**Segurança e volta automática**

- Cada versão é assinada (ed25519). O console só aceita um pacote cuja assinatura confere com a
  chave pública que vem nele (`packages/daemon/src/update/public-key.ts`) e cujo sha256 bate com o
  assinado: um pacote adulterado ou corrompido é recusado antes de ser instalado.
- Cada versão fica numa pasta (`/opt/playzin/releases/<versão>`) e `/opt/playzin/current` aponta
  para a que está em uso: instalar é trocar esse link de uma vez só (um corte de energia no meio deixa
  a versão antiga ou a nova, nunca metade). O console guarda a versão atual e a anterior.
- A versão nova fica **em teste** até a tela da TV (da versão nova) abrir e conectar. Não conectou em
  2 minutos: o console volta sozinho para a anterior e avisa na TV. Se o daemon novo nem sobe,
  o `update-guard.sh` (que roda antes de cada início do serviço) volta para a anterior depois de 3
  tentativas.
- Saves, perfis, capturas e configurações ficam em `/var/lib/playzin` e não são tocados.
- **Programas e configurações do sistema também chegam pela atualização** (pacotes do Raspberry Pi
  OS, serviços do systemd, polkit, como o PipeWire do som). Essa parte fica em
  `scripts/pi/system-setup.sh`, o mesmo script que o `setup.sh` usa na instalação. Ao instalar, antes
  de trocar de versão, o daemon pede o **serviço de manutenção** (`playzin-system.service`, que roda
  como root). O serviço confere de novo a assinatura do pacote, com a chave guardada em
  `/etc/playzin` (que o usuário do console não altera), e só então roda o `system-setup.sh` daquela
  versão. Assim, só código assinado roda como root. Se nada mudou na parte de sistema, o passo leva
  um segundo; se há programas novos, a TV mostra "Preparando o sistema…" e a tela reinicia no fim.
  Se falhar (sem internet, por exemplo), nada muda: o console continua na versão atual e mostra o
  erro, e dá para tentar de novo. O que o serviço fez fica em `journalctl -u playzin-system`.
- Consoles instalados antes do serviço de manutenção precisam rodar o `setup.sh` **uma última vez**:
  é ele que instala o serviço. Depois disso, nenhuma atualização pede o setup de novo. O driver
  xpadneo (controles de Xbox) é a exceção: ele é compilado no Pi e continua só no `setup.sh`.

**Publicar uma versão** (GitHub Actions, `.github/workflows/release.yml`):

1. Uma vez: no GitHub, em *Settings → Secrets and variables → Actions*, crie o segredo
   `PLAYZIN_RELEASE_KEY` com o conteúdo da chave privada (`~/.playzin/release-signing-key.pem`, que
   **não** vai para o git; guarde uma cópia em lugar seguro: sem ela não dá para publicar versões que
   os consoles aceitem). Para gerar um par novo: `node scripts/release/keygen.mjs`.
2. Mude `"version"` no `package.json` da raiz (ex.: `0.4.0`) e faça o commit.
3. Crie a tag anotada com as novidades (o texto aparece na TV) e envie:
   `git tag -a v0.4.0 -m "Novidades: ..."` e `git push origin v0.4.0`.

O fluxo confere a tag com o `package.json`, compila, monta o pacote (só o que o console roda: código
compilado e dependências de produção, ~6 MB), assina, confere a assinatura com a chave pública do
console e publica `playzin-<versão>.tar.gz` e `latest.json` no GitHub Releases. Os consoles leem
`https://github.com/timetoplaybr/playzin/releases/latest/download/latest.json`: o repositório precisa
ser **público** (ou aponte `PLAYZIN_UPDATE_URL` para outro lugar com os mesmos dois arquivos). Para
montar o pacote à mão: `npm run release:pack -- --base-url <endereço> --key <chave.pem>`.

## Instalando no Raspberry Pi

Guia completo, passo a passo a partir do Windows: [docs/raspberry-pi.md](docs/raspberry-pi.md).

1. Grave o **Raspberry Pi OS Lite (64-bit)** no cartão SD (Raspberry Pi Imager; já configure
   Wi-Fi, usuário e SSH por lá).
2. Copie este projeto para o Pi (ex.: `scp -r playzin pi@raspberrypi.local:~`) ou clone do git.
3. No Pi:
   ```bash
   cd ~/playzin
   sudo ./scripts/pi/setup.sh
   sudo reboot
   ```

Depois do reboot, o Pi abre direto o menu na TV. Grave um cartucho num pendrive com
`npm run cartucho:pendrive -- /caminho/do/pendrive` (na pasta do jogo) e plugue.

Logs: `journalctl -u playzin-daemon -f` e `journalctl -u playzin-kiosk -f`.

**Controles Bluetooth:** veja a seção "Controles Bluetooth" acima: o pareamento é feito pela
própria tela do console. O `setup.sh` também instala o driver
[xpadneo](https://github.com/atar-axis/xpadneo), que acerta o mapeamento dos botões e a vibração
dos controles de Xbox por Bluetooth (ele não interfere em outros controles). Ele é baixado do
GitHub e compilado no Pi, então a instalação precisa de internet e leva alguns minutos a mais.
Se a compilação falhar, o setup avisa e segue: o controle de Xbox só fica com o driver genérico.
Para pular: `sudo ./scripts/pi/setup.sh --sem-xpadneo`.

**Somente leitura (opcional, no fim):** `sudo raspi-config` → Performance Options →
Overlay File System. Faça isso **depois** de parear os controles: com o overlay ligado,
nada do que muda no sistema sobrevive a um reboot, **e isso inclui os saves dos jogos**
(`/var/lib/playzin`). Por enquanto, prefira não ligar o overlay e desligar o console pelo
ícone **Desligar** da tela inicial. Uma partição separada só para os saves está nos próximos passos.

## Configuração do daemon (variáveis de ambiente)

| Variável | Padrão | Para quê |
|---|---|---|
| `PLAYZIN_PORT` | `7777` | Porta do servidor |
| `PLAYZIN_HOST` | `127.0.0.1` | Interface (só local, de propósito) |
| `PLAYZIN_SOURCE` | `auto` | `dir` (pastas), `udisks` (D-Bus, Pi) ou `auto` |
| `PLAYZIN_SLOT_DIRS` | `dev-slot` (+ `/Volumes` no Mac) | Pastas observadas, separadas por vírgula |
| `PLAYZIN_DRIVE_ROOTS` | no Windows: `D:\` a `Z:\` (menos a do sistema) | Pastas que são, elas mesmas, um cartucho |
| `PLAYZIN_POLL_MS` | `1000` | Intervalo de verificação das pastas |
| `PLAYZIN_BLUETOOTH` | `auto` | `auto` (BlueZ se houver), `bluez`, `mock` (simulado) ou `none`. Também `--bluetooth=mock` |
| `PLAYZIN_BT_AUTOPAIR` | ligado no Pi | Pareamento automático ao ligar sem controle pareado (`0` desliga). Também `--autopair` |
| `PLAYZIN_WIFI` | `auto` | `auto` (NetworkManager se houver), `networkmanager`, `mock` (simulado) ou `none`. Também `--wifi=mock` |
| `PLAYZIN_PHONE` | ligado | Celular como controle (`0` desliga a porta dos celulares). Também `--phone=0` |
| `PLAYZIN_PHONE_PORT` | `7779` | Porta dos celulares (aberta para a rede de casa: só a página do controle) |
| `PLAYZIN_UPDATE` | `auto` | Atualização pelo Wi-Fi: `auto` (só no console instalado pelo `setup.sh`), `off` (desliga) ou `force` (testes) |
| `PLAYZIN_UPDATE_URL` | GitHub Releases do projeto | Onde está o `latest.json` das versões |
| `PLAYZIN_INSTALL_ROOT` | `/opt/playzin` | Pasta com `releases/` e o link `current` |
| `PLAYZIN_AUDIO` | `auto` (Pi: `pipewire`) | Volume e saída de som: `auto` (PipeWire se estiver instalado; senão simulado fora do systemd), `pipewire`, `mock` ou `none`. Também `--audio=mock` |
| `PLAYZIN_DISPLAY` | `auto` | Resolução da TV: `auto` (wlr-randr se estiver instalado; senão uma TV 4K simulada fora do systemd), `wlr-randr`, `mock` ou `none`. Também `--display=mock` |
| `PLAYZIN_DISPLAY_FILE` | `display-mode` ao lado da pasta de saves | Resolução escolhida (o `kiosk.sh` lê no boot; sem o arquivo, a máxima) |
| `PLAYZIN_POWER` | `auto` (Pi: `logind`) | Desligar/reiniciar pela tela: `auto` (logind só rodando como serviço do systemd; senão simulado), `logind`, `mock` ou `none`. Também `--power=mock` |
| `PLAYZIN_SAVES_DIR` | `.playzin-data/saves` (Pi: `/var/lib/playzin/saves`) | Onde ficam os saves dos jogos |
| `PLAYZIN_PROFILES_FILE` | `profiles.json` ao lado da pasta de saves | Lista de perfis do console |
| `PLAYZIN_SCREENSHOTS_DIR` | `screenshots` ao lado da pasta de saves | Álbum de capturas de tela |

## Status

- [x] Daemon: detecção por pastas (dev, Mac `/Volumes`) e por UDisks2 (Pi), validação do manifesto, servidor de arquivos protegido, WebSocket
- [x] Tela inicial estilo console: fileira de jogos com histórico, ícones de sistema, painéis, sons, mouse/teclado/controle
- [x] SDK: input unificado teclado/controle, saves por jogo, `ready()` / `exitToMenu()`
- [x] Menu rápido durante o jogo (continuar, reiniciar, sair), com pausa avisada ao jogo
- [x] Desligar e reiniciar pela tela (logind no Pi, simulado no PC)
- [x] Ordem dos jogadores (cada um aperta A no seu controle) e bateria dos controles, com aviso de bateria fraca
- [x] Conquistas por perfil (`achievements` no playzin.json + `unlockAchievement()` do SDK)
- [x] Protetor de tela (no menu e jogando, com o tempo escolhido em Configurações)
- [x] Resolução da tela escolhida em Configurações (padrão: a máxima da TV; com confirmação e volta automática)
- [ ] Testar a troca de resolução no Raspberry Pi com a TV 4K (wlr-randr + cage)
- [x] Celular como controle (QR code na TV, até 4, em todos os jogos)
- [x] Página de detalhes do jogo (dados do cartucho, números do perfil, conquistas, capturas)
- [x] Atualização do sistema pelo Wi-Fi (GitHub Actions + Releases, assinada, com confirmação na TV e volta automática)
- [ ] Testar a atualização pelo Wi-Fi no Raspberry Pi (systemd, update-guard.sh, troca do link)
- [ ] Testar o celular como controle com celulares de verdade (Android e iPhone) no Raspberry Pi
- [x] Remapear botões (para todos os controles ou por modelo; vale em todos os jogos e nos menus)
- [x] Tela de Conquistas na tela inicial (resumo do perfil, recentes, progresso por jogo, filtro)
- [x] Capturas de tela (View + RB, F8, menu rápido) com álbum na tela inicial
- [ ] Copiar as capturas para um pendrive
- [ ] Testar a bateria de verdade (BlueZ Battery1 e /sys/class/power_supply) no Raspberry Pi
- [ ] Testar o desligar/reiniciar de verdade (logind + polkit) no Raspberry Pi
- [x] Scripts de instalação do Pi (systemd + cage + Chromium + polkit)
- [x] Comando `playzin` (new, init, build, check, insert, eject, pack) e SDK em `playzin/sdk`
- [x] Pareamento Bluetooth pela tela do console (com pareamento automático e Bluetooth simulado)
- [x] Tela Bluetooth em Configurações para fones, teclados e mouses (Controles fica só com controles)
- [x] Volume e saída de som (Configurações e menu rápido), com som pelo Bluetooth (PipeWire)
- [ ] Testar o som de verdade (PipeWire: HDMI, P2 e fones Bluetooth) no Raspberry Pi
- [x] Escolha do Wi-Fi pela tela do console, com teclado virtual
- [ ] Testar o Bluetooth de verdade (BlueZ) no Raspberry Pi
- [ ] Testar o Wi-Fi de verdade (NetworkManager) no Raspberry Pi
- [x] Saves guardados pelo console, isolados por jogo, com a tela Dados salvos
- [x] Perfis (até 4, com nome, ícone e cor), saves separados por perfil
- [x] Tempo de jogo por perfil e por jogo
- [ ] Partição só para os saves no Pi (para poder ligar o sistema somente leitura)
- [x] Backup dos saves num pendrive (e restaurar, com cópia automática antes)
- [x] Arte de fundo do jogo na página do jogo (`background` no playzin.json)
- [ ] Testar o backup no Raspberry Pi (montar o pendrive para escrita pelo UDisks2)
- [ ] Testar a fonte UDisks2 e o kiosk no hardware real
