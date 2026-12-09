/**
 * MODO DESENVOLVEDOR — só liga abrindo o jogo com `?dev` no endereço (ex.: http://localhost:8080/?dev),
 * então quem joga normalmente nunca vê nada disso. Funciona também no build (para testar o cartucho).
 *
 * Com ele ligado (anote aqui cada atalho novo, e no README):
 *   - "DEV" em vermelho no canto da abertura
 *   - `?dev&cena=Play` abre direto na cena (pela chave dela: Play, Options, Achievements...)
 *   - na partida: K termina a partida na hora · J dá +10 estrelas
 *
 * Atalhos de teste ficam SEMPRE atrás de `DEV_MODE` (ou de `import.meta.env.DEV`, para os que só valem no
 * `npm run dev`). Flags extras vão no endereço: ex. `?dev&invencivel` → `params.has('invencivel')`.
 */
export const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();

export const DEV_MODE = params.has('dev');
