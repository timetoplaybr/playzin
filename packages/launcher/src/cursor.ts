/**
 * Seta do mouse: num console ela fica escondida e só aparece quando alguém mexe num mouse de
 * verdade (some de novo depois de um tempo parada).
 *
 * "Mexer de verdade" = a posição mudou. O Chromium dispara mousemove sem ninguém tocar no mouse
 * (quando a página muda embaixo da seta parada, quando a janela recebe o ponteiro ao abrir...), e
 * esses eventos repetem a mesma posição: contá-los deixaria a seta aparecendo sozinha na TV.
 *
 * Vale para o launcher e para o jogo (o iframe é outro documento: o CSS e os eventos de lá não
 * passam pelo launcher), com um estado só para os dois.
 */

const HIDE_AFTER_MS = 2500;
const STYLE_ID = 'playzin-cursor-style';
const HIDDEN_CLASS = 'playzin-hide-cursor';
const CSS = `html.${HIDDEN_CLASS}, html.${HIDDEN_CLASS} * { cursor: none !important; }`;

let visible = false;
let hideTimer: number | undefined;
let last: { x: number; y: number } | null = null;
const docs = new Set<Document>();

function apply(): void {
  for (const doc of docs) {
    if (!doc.defaultView || doc.defaultView.closed) {
      docs.delete(doc);
      continue;
    }
    doc.documentElement.classList.toggle(HIDDEN_CLASS, !visible);
  }
}

function onMove(e: MouseEvent): void {
  // screenX/Y: a mesma referência para o launcher e o iframe.
  const pos = { x: e.screenX, y: e.screenY };
  const moved = last !== null && (pos.x !== last.x || pos.y !== last.y);
  last = pos;
  if (!moved) return;
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    visible = false;
    apply();
  }, HIDE_AFTER_MS);
  if (!visible) {
    visible = true;
    apply();
  }
}

/** Passa a cuidar da seta neste documento (o do launcher, ou o do jogo quando o iframe carrega). */
export function watchCursor(win: Window | null): void {
  let doc: Document;
  try {
    doc = win!.document; // iframe de outra origem: não dá para mexer (não acontece com os cartuchos)
  } catch {
    return;
  }
  if (!doc?.documentElement || docs.has(doc)) return;
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
  }
  docs.add(doc);
  doc.documentElement.classList.toggle(HIDDEN_CLASS, !visible);
  win!.addEventListener('mousemove', onMove, { passive: true });
}
