# Especificações de arte — __GAME_NAME__

Cada arte do `src/game/assets/manifest.ts` tem uma seção aqui: o que é, o tamanho, o que vai em cada linha/quadro.
Enquanto o PNG não existe, o jogo usa o placeholder desenhado em código (`placeholders.ts`), no tamanho exato:
ele serve de molde.

## Regras gerais

| Item | Valor |
|---|---|
| Resolução do jogo | **480 × 270** px (escalado na tela, sem suavização) |
| Formato | PNG com transparência (fundo 100% transparente, sem anti-aliasing nas bordas) |
| Layout da spritesheet | Grade. Quadros lidos **da esquerda p/ direita, de cima p/ baixo**. Índice = `linha × colunas + coluna` |
| Espaçamento | **Zero** margem e zero espaçamento entre quadros |
| Direção | Jogadores olham para a **direita** (o jogo espelha para a esquerda) |
| Âncora | Personagem centralizado; o "pé" na mesma altura em todos os quadros da animação, para não tremer |
| Contorno | Recomendado contorno escuro de 1 px (`#120c24`) para destacar do cenário |
| Onde salvar | `src/game/assets/art/sprites/<nome>.png` e `src/game/assets/art/backgrounds/<nome>.png` |

Com `npm run dev` rodando, basta salvar o PNG na pasta: a página recarrega e a arte substitui o placeholder.
Se o tamanho estiver errado, o console do navegador avisa (`[arte] ... esperado ...`).

### Paleta

| Uso | Cores |
|---|---|
| Fundo / sombras | `#120c24` `#1a1236` `#241848` `#33205a` |
| Ouro (destaques, HUD) | `#f2c14e` `#c9961a` `#ffe39a` |
| Texto | `#f6e7c8` |
| P1 / P2 / P3 / P4 | `#4a86ff` `#ff5fa2` `#5ad06a` `#f2a03a` |

---

## 1. Jogadores — `p1.png`, `p2.png`… (sprites)

Spritesheet **64 × 48** (4 colunas × 2 linhas de quadros **16 × 24**), um arquivo por jogador, na cor dele.

| Linha | Quadros | Animação |
|---|---|---|
| 0 | 0–3 | andar (`<id>_walk`, 8 fps, loop) |
| 1 | 4–5 | parado, respirando (`<id>_idle`, 2 fps, loop) |
| 1 | 6–7 | dano (`<id>_hurt`, 10 fps) |

## 2. Estrela — `star.png` (sprites)

**64 × 16** (4 quadros 16 × 16): a estrela girando (`star_spin`, 8 fps, loop).

## 3. Fumacinha — `poof.png` (sprites)

**192 × 32** (6 quadros 32 × 32): aparece onde algo some (`poof`, 18 fps, uma vez).

## 4. Cenário — `bg_sky.png` e `bg_hills.png` (backgrounds)

**480 × 270** cada. `bg_sky` é fixo; `bg_hills` repete na horizontal (o fim encaixa no começo), com o topo transparente.
