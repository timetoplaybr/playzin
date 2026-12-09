import { GAME_ID } from './constants';

/**
 * SAVES — tudo o que o jogo guarda fica no localStorage, em chaves com o prefixo do jogo ("<id>-<nome>").
 * No console Playzin isso já é o save do perfil que está jogando: o console grava em disco, separa por perfil
 * e isola cada jogo, sem o jogo precisar saber. Fora dele, fica no navegador.
 *
 * Cada assunto tem o seu "store" (progress.ts, conquistas, volume...), num módulo próprio com `reset()`.
 * Regras:
 *  - nunca mude o formato de uma chave já lançada sem migrar (ou troque o nome da chave);
 *  - sempre valide o que veio do disco (`valid`): dado estragado vira o padrão, o jogo não quebra;
 *  - sem localStorage (aba anônima, cota cheia), o jogo continua: o save vale até fechar a página.
 */

/** A chave de verdade no localStorage. */
export const storageKey = (name: string) => `${GAME_ID}-${name}`;

export interface Store<T> {
  /** o valor atual (lido do disco na primeira vez) */
  get(): T;
  /** troca o valor e grava */
  set(value: T): void;
  /** muda e grava: `store.update((s) => { s.best = 10; })` */
  update(fn: (value: T) => void): void;
  /** volta ao padrão e grava */
  reset(): void;
}

export function createStore<T>(name: string, defaults: () => T, valid: (raw: unknown) => raw is T): Store<T> {
  const key = storageKey(name);
  let cache: T | undefined;

  const load = (): T => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
      if (raw !== null && valid(raw)) return raw;
    } catch {
      /* sem localStorage ou dado estragado: começa do zero */
    }
    return defaults();
  };
  const write = () => {
    try {
      localStorage.setItem(key, JSON.stringify(cache));
    } catch {
      /* sem localStorage: vale até fechar a página */
    }
  };

  const store: Store<T> = {
    get: () => (cache ??= load()),
    set(value) {
      cache = value;
      write();
    },
    update(fn) {
      fn(store.get());
      write();
    },
    reset() {
      cache = defaults();
      write();
    },
  };
  return store;
}

/** Ajuda para os `valid`: é um objeto (não nulo, não lista)? */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
