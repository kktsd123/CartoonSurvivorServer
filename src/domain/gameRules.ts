export interface SaveData {
  unlockedStage: number; gold: number; talentLevels: number[];
  ownedWeapons: number[]; equippedWeapon: number;
  ownedSkills: number[]; equippedSkill: number; skillLevels: number[];
  firstRunTrialDone: boolean; version: number;
}

export const TALENTS = [
  { index: 0, key: 'Attack', name: '改装扳手', maxLevel: 10, baseCost: 50, costStep: 45 },
  { index: 1, key: 'MaxHp', name: '加厚卫衣', maxLevel: 10, baseCost: 50, costStep: 45 },
  { index: 2, key: 'MoveSpeed', name: '潮牌跑鞋', maxLevel: 5, baseCost: 70, costStep: 60 },
  { index: 3, key: 'GoldGain', name: '加班补贴', maxLevel: 5, baseCost: 70, costStep: 60 },
  { index: 4, key: 'Magnet', name: '超级磁铁', maxLevel: 5, baseCost: 80, costStep: 70 },
  { index: 5, key: 'Radar', name: '盲盒雷达', maxLevel: 5, baseCost: 80, costStep: 70 },
  { index: 6, key: 'DashMine', name: '闪避反击', maxLevel: 5, baseCost: 90, costStep: 80 },
  { index: 7, key: 'Airdrop', name: '开局空投', maxLevel: 5, baseCost: 100, costStep: 90 },
] as const;

export const WEAPONS = [
  { id: 0, key: 'Pistol', name: '战术手枪', price: 0 },
  { id: 1, key: 'AssaultRifle', name: '突击步枪', price: 1800 },
  { id: 2, key: 'Minigun', name: '暴走机枪', price: 5500 },
  { id: 3, key: 'Barrett', name: '巴雷特重狙', price: 12000 },
] as const;

export const TACTICAL_SKILLS = [
  { id: 0, key: 'Medkit', name: '急救医疗包', price: 0, upgradeCosts: [300, 500, 750, 1100] },
  { id: 1, key: 'EmpBlast', name: '电磁震撼弹', price: 1200, upgradeCosts: [450, 700, 1000, 1400] },
  { id: 2, key: 'Adrenaline', name: '狂暴肾上腺素', price: 2400, upgradeCosts: [600, 900, 1300, 1800] },
  { id: 3, key: 'RiotShield', name: '防爆力场盾', price: 3800, upgradeCosts: [750, 1100, 1550, 2100] },
] as const;

export const STAGES = [
  { stageIndex: 1, name: '深夜便利店夜市街', clearGoldReward: 110, targetSeconds: 150, goldPerSecondCap: 1.8 },
  { stageIndex: 2, name: '早高峰CBD商业广场', clearGoldReward: 170, targetSeconds: 160, goldPerSecondCap: 2.3 },
  { stageIndex: 3, name: '霓虹天台电音节', clearGoldReward: 240, targetSeconds: 170, goldPerSecondCap: 2.8 },
  { stageIndex: 4, name: '赛博地铁换乘站', clearGoldReward: 330, targetSeconds: 185, goldPerSecondCap: 3.4 },
  { stageIndex: 5, name: '云端摩天大厦顶层', clearGoldReward: 450, targetSeconds: 200, goldPerSecondCap: 4.0 },
] as const;

export const MAX_STAGE = STAGES.length;
export const TALENT_COUNT = TALENTS.length;
export const WEAPON_COUNT = WEAPONS.length;
export const TACTICAL_SKILL_COUNT = TACTICAL_SKILLS.length;
export const TACTICAL_SKILL_MAX_LEVEL = 5;
export const GOLD_GAIN_TALENT_INDEX = 3;
export const MAX_GOLD = 2_147_483_647;
export const RUN_RULES = { timeToleranceSeconds: 15, maxRunSeconds: 7200, minVictorySeconds: 18, maxKillsPerSecond: 25, goldCapFlatBonus: 20 } as const;
export const AD_PLACEMENTS = ['levelup_refresh', 'levelup_take_all', 'ad_revive', 'ad_double_gold', 'talent_reset', 'weapon_trial'] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

export const defaultSave = (): SaveData => ({
  unlockedStage: 1, gold: 0, talentLevels: Array<number>(TALENT_COUNT).fill(0),
  ownedWeapons: [0], equippedWeapon: 0, ownedSkills: [0], equippedSkill: 0,
  skillLevels: [1, 0, 0, 0], firstRunTrialDone: false, version: 1,
});

export const getWeapon = (id: number) => WEAPONS[id];
export const getTacticalSkill = (id: number) => TACTICAL_SKILLS[id];
export const getStage = (stageIndex: number) => STAGES[stageIndex - 1];
export const isAdPlacement = (v: string): v is AdPlacement => (AD_PLACEMENTS as readonly string[]).includes(v);
export const goldGainMultiplier = (lv: number) => 1 + lv * 0.1;

const sumOwned = (ids: readonly number[], table: readonly { price: number }[]) =>
  [...new Set(ids)].reduce((sum, id) => sum + (table[id]?.price ?? 0), 0);
const sumLevels = (count: number, start: number, levels: readonly number[], maxLv: number, costFn: (i: number, l: number) => number) => {
  let total = 0;
  for (let i = 0; i < count; i++) {
    for (let l = start; l < Math.min(maxLv, Math.max(0, levels[i] ?? 0)); l++) total += costFn(i, l);
  }
  return total;
};

export const weaponTotalSpent = (owned: readonly number[]) => sumOwned(owned, WEAPONS);
export const skillTotalSpent = (owned: readonly number[]) => sumOwned(owned, TACTICAL_SKILLS);
export const talentUpgradeCost = (i: number, lv: number) => (!TALENTS[i] || lv >= TALENTS[i].maxLevel ? 0 : TALENTS[i].baseCost + lv * TALENTS[i].costStep);
export const talentTotalSpent = (levels: readonly number[]) => sumLevels(TALENT_COUNT, 0, levels, 10, talentUpgradeCost);
export const skillUpgradeCost = (id: number, lv: number) => (!TACTICAL_SKILLS[id] || lv < 1 || lv >= TACTICAL_SKILL_MAX_LEVEL ? 0 : (TACTICAL_SKILLS[id].upgradeCosts[lv - 1] ?? 0));
export const skillUpgradeTotalSpent = (levels: readonly number[]) => sumLevels(TACTICAL_SKILL_COUNT, 1, levels, TACTICAL_SKILL_MAX_LEVEL, skillUpgradeCost);

export function normalizeSkillLevels(ownedSkills: readonly number[], raw?: readonly number[]): number[] {
  const owned = new Set(ownedSkills);
  return Array.from({ length: TACTICAL_SKILL_COUNT }, (_, id) =>
    !owned.has(id) ? 0 : Number.isInteger(raw?.[id]) ? Math.min(TACTICAL_SKILL_MAX_LEVEL, Math.max(1, raw![id])) : 1);
}
