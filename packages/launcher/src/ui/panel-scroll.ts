/**
 * Rolagem dos painéis pelo controle: o console precisa ser todo usável sem mouse.
 *
 * revealSelection: a tela acompanha o item selecionado, com folga. Perto das pontas ela vai até o
 * fim: no primeiro item aparece o título; no último, o texto que vem depois da lista (avisos,
 * informações), que de outro jeito só dava para ver rolando com o mouse.
 */
export function revealSelection(box: HTMLElement, selector = '.selected'): void {
  const sel = box.querySelector<HTMLElement>(selector);
  if (!sel || box.scrollHeight <= box.clientHeight + 1) return;
  // O palco é escalado para caber na TV: as medidas da tela vêm em pixels escalados.
  const scale = box.getBoundingClientRect().height / box.offsetHeight || 1;
  const r = sel.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const top = (r.top - b.top) / scale + box.scrollTop;
  const bottom = top + r.height / scale;
  const view = box.clientHeight;
  const max = box.scrollHeight - view;
  const pad = 24;

  let target = box.scrollTop;
  if (top - pad < target) target = top - pad;
  if (bottom + pad > target + view) target = bottom + pad - view;
  if (bottom + pad <= view) target = 0;
  else if (top - pad >= max) target = max;
  target = Math.max(0, Math.min(max, Math.round(target)));
  if (Math.abs(target - box.scrollTop) > 1) box.scrollTo({ top: target, behavior: 'smooth' });
}

/** O painel tem mais conteúdo do que cabe (para mostrar a dica "↕ Rolar"). */
export function canScroll(box: HTMLElement): boolean {
  return box.scrollHeight > box.clientHeight + 1;
}

/** ↑/↓ rolam o painel (telas sem lista para selecionar, como a de atualização). */
export function scrollStep(box: HTMLElement, direction: -1 | 1): void {
  box.scrollBy({ top: direction * Math.max(60, Math.round(box.clientHeight * 0.5)), behavior: 'smooth' });
}
