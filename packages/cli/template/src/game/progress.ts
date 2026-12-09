import { createStore, isObject } from './save';

/**
 * PROGRESSO do jogo (exemplo: recorde e partidas). Troque pelos dados do seu jogo (fases concluídas, itens...).
 * Para guardar outra coisa, crie outro store com `createStore` (num módulo próprio) e zere ele em `resetProgress`.
 */
interface Progress {
  best: number;
  rounds: number;
}

const store = createStore<Progress>(
  'progress',
  () => ({ best: 0, rounds: 0 }),
  (raw): raw is Progress => isObject(raw) && typeof raw.best === 'number' && typeof raw.rounds === 'number',
);

export const bestScore = () => store.get().best;
export const roundsPlayed = () => store.get().rounds;

/** Fim de uma partida: conta e guarda o recorde. Devolve true se bateu o recorde. */
export function finishRound(score: number) {
  const record = score > store.get().best;
  store.update((p) => {
    p.rounds++;
    if (record) p.best = score;
  });
  return record;
}

/** Apaga o progresso (OPÇÕES → APAGAR PROGRESSO). As conquistas são zeradas junto (veja Options.ts). */
export function resetProgress() {
  store.reset();
}
