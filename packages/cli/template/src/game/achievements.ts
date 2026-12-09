import Phaser from 'phaser';
import { isInsidePlayzin, unlockAchievement } from 'playzin/sdk';
import { COLORS, GAME_H, GAME_W } from './constants';
import { sfx } from './audio/sfx';
import { pixelText } from './scenes/ui';
import { createStore, isObject } from './save';
import { ACHIEVEMENTS, type AchievementDef } from './achievements-list';

/**
 * CONQUISTAS — o jogo guarda as próprias (save "<id>-achievements") e, no console Playzin, cada desbloqueio vai
 * também para o perfil de quem está jogando (SDK). Dentro do console o aviso é o dele; fora, o aviso é o do jogo.
 *
 * Para criar uma nova: acrescente em ACHIEVEMENTS (achievements-list.ts) e chame `unlock(cena, 'id')` (ou
 * `addProgress(cena, 'id')` nas de contagem) onde ela acontece. Pode chamar sempre que a condição valer.
 * A tela fica em scenes/Achievements.ts.
 */
export { ACHIEVEMENTS, type AchievementDef };

interface Saved {
  done: Record<string, number>; // id → quando (ms desde 1970)
  counts: Record<string, number>;
}

const store = createStore<Saved>(
  'achievements',
  () => ({ done: {}, counts: {} }),
  (raw): raw is Saved => isObject(raw) && isObject(raw.done) && isObject(raw.counts),
);

export const isUnlocked = (id: string) => !!store.get().done[id];
export const countOf = (id: string) => store.get().counts[id] ?? 0;
export const unlockedCount = () => ACHIEVEMENTS.filter((a) => isUnlocked(a.id)).length;

/** Libera a conquista (se ainda não tinha) e mostra o aviso na cena. Devolve true se acabou de liberar. */
export function unlock(scene: Phaser.Scene | undefined, id: string) {
  const def = ACHIEVEMENTS.find((a) => a.id === id);
  if (!def || isUnlocked(id)) return false;
  store.update((s) => (s.done[id] = Date.now()));
  unlockAchievement(id); // no Playzin: guarda no perfil e mostra o aviso do console
  if (scene && !isInsidePlayzin()) toast(scene, def);
  return true;
}

/** Conquista de contagem: soma e libera ao chegar no objetivo. */
export function addProgress(scene: Phaser.Scene | undefined, id: string, n = 1) {
  const def = ACHIEVEMENTS.find((a) => a.id === id);
  if (!def || isUnlocked(id)) return;
  store.update((s) => (s.counts[id] = countOf(id) + n));
  if (def.goal && countOf(id) >= def.goal) unlock(scene, id);
}

/**
 * Leva ao console Playzin as conquistas que este save já tinha (liberadas fora do console), sem aviso.
 * O Boot chama uma vez, quando o jogo termina de carregar.
 */
export function syncToPlayzin() {
  for (const a of ACHIEVEMENTS) if (isUnlocked(a.id)) unlockAchievement(a.id, { silent: true });
}

/** Apaga todas (OPÇÕES → APAGAR PROGRESSO). No console, as do perfil continuam (o console é quem apaga as dele). */
export function resetAchievements() {
  store.reset();
}

// ------------------------------------------------------------------ aviso na tela (fora do console)

const queues = new WeakMap<Phaser.Scene, AchievementDef[]>();
/** avisos que não deram tempo de aparecer (a cena acabou): aparecem na próxima tela */
let pending: AchievementDef[] = [];

function toast(scene: Phaser.Scene, def: AchievementDef) {
  let q = queues.get(scene);
  if (!q) {
    q = [];
    queues.set(scene, q);
    const list = q;
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      pending.push(...list.splice(0));
      queues.delete(scene);
    });
  }
  q.push(def);
  if (q.length === 1) showNext(scene);
}

/** Mostra os avisos que ficaram para trás (chame no create das telas). */
export function showPendingToasts(scene: Phaser.Scene) {
  const list = pending;
  pending = [];
  list.forEach((d, i) => scene.time.delayedCall(400 + i * 50, () => toast(scene, d)));
}

function showNext(scene: Phaser.Scene) {
  const q = queues.get(scene);
  const def = q?.[0];
  if (!def || !scene.sys.isActive()) return;
  const W = 230;
  // aparece embaixo (sobe da borda) para não cobrir o HUD do alto da tela
  const c = scene.add.container(GAME_W / 2, GAME_H + 30).setScrollFactor(0).setDepth(500);
  c.add(scene.add.rectangle(0, 0, W, 30, COLORS.panel, 0.95).setStrokeStyle(2, COLORS.gold));
  c.add(trophy(scene, -W / 2 + 16, 0));
  c.add(pixelText(scene, -W / 2 + 32, -6, 'CONQUISTA!', 8, COLORS.gold, 0));
  c.add(pixelText(scene, -W / 2 + 32, 6, def.name, 8, 0xfff4dc, 0));
  sfx(scene, 'chime');
  scene.tweens.add({ targets: c, y: GAME_H - 24, duration: 350, ease: 'Back.Out' });
  scene.time.delayedCall(q!.length > 1 ? 1700 : 2800, () => {
    scene.tweens.add({
      targets: c,
      y: GAME_H + 30,
      duration: 300,
      onComplete: () => {
        c.destroy();
        q!.shift();
        showNext(scene);
      },
    });
  });
}

/** Tacinha dourada desenhada (troféu). `on = false`: apagada (bloqueada). */
export function trophy(scene: Phaser.Scene, x: number, y: number, on = true) {
  const g = scene.add.graphics().setScrollFactor(0);
  const gold = on ? 0xf2c14e : 0x4a3e6a;
  const lite = on ? 0xfff1a0 : 0x5a4e7a;
  g.fillStyle(gold);
  g.fillRect(x - 6, y - 8, 12, 7); // copa
  g.fillRect(x - 4, y - 1, 8, 2);
  g.fillRect(x - 1, y + 1, 2, 4); // haste
  g.fillRect(x - 5, y + 5, 10, 3); // base
  g.fillRect(x - 9, y - 7, 3, 4); // alças
  g.fillRect(x + 6, y - 7, 3, 4);
  g.fillStyle(lite).fillRect(x - 4, y - 7, 2, 4);
  return g;
}
