/**
 * A LISTA DAS CONQUISTAS (só dados, sem Phaser): o jogo usa aqui e o vite.config.ts copia para o
 * "achievements" do public/playzin.json, para o console Playzin conhecer as mesmas conquistas.
 *
 * Regras do console: id em minúsculas/números/"."/"-"/"_"; nome até 60 letras; descrição até 140; até 100 conquistas.
 * Os ids NÃO mudam depois de lançado (é por eles que o save e o console guardam o progresso).
 */
export interface AchievementDef {
  id: string;
  name: string;
  /** o que fazer (aparece na tela de conquistas e no console) */
  desc: string;
  /** conquistas de contagem: quantas vezes (use addProgress) */
  goal?: number;
  /** secreta: no console, nome e descrição só aparecem depois de desbloqueada */
  hidden?: boolean;
  /** categoria (só para organizar a tela) */
  group: 'jornada' | 'habilidade' | 'segredo';
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_star', group: 'jornada', name: 'PRIMEIRA ESTRELA', desc: 'Peguem a primeira estrela.' },
  { id: 'stars100', group: 'jornada', name: 'CHUVA DE ESTRELAS', desc: 'Peguem 100 estrelas no total.', goal: 100 },
  { id: 'record', group: 'habilidade', name: 'SUPERAÇÃO', desc: 'Batam o próprio recorde.' },
  { id: 'last_second', group: 'segredo', name: 'NO APAGAR DAS LUZES', desc: 'Peguem uma estrela no último segundo.', hidden: true },
];

/** Como cada conquista aparece no playzin.json (o formato do console Playzin). */
export function playzinAchievements() {
  return ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, description: a.desc, ...(a.hidden ? { hidden: true } : {}) }));
}
