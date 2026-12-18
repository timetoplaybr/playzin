/**
 * @playzin/som — o sintetizador de músicas dos jogos Playzin.
 *
 * - O FORMATO: músicas escritas como dados (`SongDef`: acordes + melodia por compasso, estilo, instrumento).
 * - O SINTETIZADOR: estilos de acompanhamento e instrumentos em Web Audio (`play`, `renderBar`, `LivePlayer`).
 * - O EXPORT: `renderSong` gera a música inteira pronta para repetir sem emenda (o `playzin musicas` codifica e
 *   grava em `public/musicas/`).
 * - O TOCADOR: `MusicLibrary` + `FilePlayer` tocam os arquivos exportados (leve para o Raspberry Pi).
 *
 * Nos jogos, importe de 'playzin/som' (o mesmo pacote, empacotado junto com o comando `playzin`).
 */
export * from './song.js';
export * from './styles.js';
export * from './instruments.js';
export * from './bars.js';
export * from './live.js';
export * from './render.js';
export * from './manifest.js';
export * from './player.js';
