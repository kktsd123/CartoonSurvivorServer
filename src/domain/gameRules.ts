/**
 * 游戏规则常量。必须与 Unity 客户端保持一致：
 * - 天赋：CartoonSurvivor/Assets/_Game/Scripts/Platform/IPlatformServices.cs (SaveData)
 * - 金币加成：GameManager.AddGold => 1 + GoldGain * 0.10
 * - 关卡：StageConfig.clearGoldReward
 */

export const MAX_STAGE = 5;
export const TALENT_COUNT = 8;
export const WEAPON_COUNT = 4;
export const TACTICAL_SKILL_COUNT = 4;
export const TACTICAL_SKILL_MAX_LEVEL = 5;
/** 客户端 gold 为 C# int，防止溢出 */
export const MAX_GOLD = 2_147_483_647;

export interface SaveData {
  unlockedStage: number;
  gold: number;
  talentLevels: number[];
  ownedWeapons: number[];
  equippedWeapon: number;
  ownedSkills: number[];
  equippedSkill: number;
  skillLevels: number[];
  firstRunTrialDone: boolean;
  version: number;
}

export function defaultSave(): SaveData {
  return {
    unlockedStage: 1,
    gold: 0,
    talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
    ownedWeapons: [0],
    equippedWeapon: 0,
    ownedSkills: [0],
    equippedSkill: 0,
    skillLevels: [1, 0, 0, 0],
    firstRunTrialDone: false,
    version: 1,
  };
}

export interface TalentRule {
  index: number;
  key: 'Attack' | 'MaxHp' | 'MoveSpeed' | 'GoldGain' | 'Magnet' | 'Radar' | 'DashMine' | 'Airdrop';
  name: string;
  maxLevel: number;
  baseCost: number;
  costStep: number;
}

export const TALENTS: readonly TalentRule[] = [
  { index: 0, key: 'Attack', name: '改装扳手', maxLevel: 10, baseCost: 50, costStep: 45 },
  { index: 1, key: 'MaxHp', name: '加厚卫衣', maxLevel: 10, baseCost: 50, costStep: 45 },
  { index: 2, key: 'MoveSpeed', name: '潮牌跑鞋', maxLevel: 5, baseCost: 70, costStep: 60 },
  { index: 3, key: 'GoldGain', name: '加班补贴', maxLevel: 5, baseCost: 70, costStep: 60 },
  { index: 4, key: 'Magnet', name: '超级磁铁', maxLevel: 5, baseCost: 80, costStep: 70 },
  { index: 5, key: 'Radar', name: '盲盒雷达', maxLevel: 5, baseCost: 80, costStep: 70 },
  { index: 6, key: 'DashMine', name: '闪避反击', maxLevel: 5, baseCost: 90, costStep: 80 },
  { index: 7, key: 'Airdrop', name: '开局空投', maxLevel: 5, baseCost: 100, costStep: 90 },
];

export const GOLD_GAIN_TALENT_INDEX = 3;

export interface WeaponRule {
  id: number;
  key: 'Pistol' | 'AssaultRifle' | 'Minigun' | 'Barrett';
  name: string;
  price: number;
}

export const WEAPONS: readonly WeaponRule[] = [
  { id: 0, key: 'Pistol', name: '战术手枪', price: 0 },
  { id: 1, key: 'AssaultRifle', name: '突击步枪', price: 1800 },
  { id: 2, key: 'Minigun', name: '暴走机枪', price: 5500 },
  { id: 3, key: 'Barrett', name: '巴雷特重狙', price: 12000 },
];

export function getWeapon(weaponId: number): WeaponRule | undefined {
  return WEAPONS.find((w) => w.id === weaponId);
}

/** 已拥有武器的总购入费用，用于存档同步时估算"总财富" */
export function weaponTotalSpent(ownedWeapons: readonly number[]): number {
  let total = 0;
  for (const id of new Set(ownedWeapons)) {
    const weapon = getWeapon(id);
    if (weapon) total += weapon.price;
  }
  return total;
}

export interface TacticalSkillRule {
  id: number;
  key: 'Medkit' | 'EmpBlast' | 'Adrenaline' | 'RiotShield';
  name: string;
  price: number;
  /** Lv 1->2, 2->3, 3->4, 4->5 升级费用 */
  upgradeCosts: readonly [number, number, number, number];
}

export const TACTICAL_SKILLS: readonly TacticalSkillRule[] = [
  { id: 0, key: 'Medkit', name: '急救医疗包', price: 0, upgradeCosts: [300, 500, 750, 1100] },
  { id: 1, key: 'EmpBlast', name: '电磁震撼弹', price: 1200, upgradeCosts: [450, 700, 1000, 1400] },
  { id: 2, key: 'Adrenaline', name: '狂暴肾上腺素', price: 2400, upgradeCosts: [600, 900, 1300, 1800] },
  { id: 3, key: 'RiotShield', name: '防爆力场盾', price: 3800, upgradeCosts: [750, 1100, 1550, 2100] },
];

export function getTacticalSkill(skillId: number): TacticalSkillRule | undefined {
  return TACTICAL_SKILLS.find((s) => s.id === skillId);
}

/** 已拥有局外战术技能的总购入费用，用于存档同步时估算"总财富" */
export function skillTotalSpent(ownedSkills: readonly number[]): number {
  let total = 0;
  for (const id of new Set(ownedSkills)) {
    const skill = getTacticalSkill(id);
    if (skill) total += skill.price;
  }
  return total;
}

/** 局外战术技能从 currentLevel 升 1 级的费用；未拥有(<1)或已满级(>=5)返回 0 */
export function skillUpgradeCost(skillId: number, currentLevel: number): number {
  const skill = getTacticalSkill(skillId);
  if (!skill || currentLevel < 1 || currentLevel >= TACTICAL_SKILL_MAX_LEVEL) return 0;
  return skill.upgradeCosts[currentLevel - 1] ?? 0;
}

/** 局外战术技能升级累计花费的金币，用于存档同步时估算"总财富" */
export function skillUpgradeTotalSpent(skillLevels: readonly number[]): number {
  let total = 0;
  for (let id = 0; id < TACTICAL_SKILL_COUNT; id++) {
    const lv = Math.min(TACTICAL_SKILL_MAX_LEVEL, Math.max(0, skillLevels[id] ?? 0));
    for (let l = 1; l < lv; l++) total += skillUpgradeCost(id, l);
  }
  return total;
}

/** 规范化 skillLevels：长度固定为 4，已拥有技能保底 Lv.1（上限 5），未拥有技能为 0 */
export function normalizeSkillLevels(ownedSkills: readonly number[], raw?: readonly number[]): number[] {
  const owned = new Set(ownedSkills);
  const out: number[] = [];
  for (let id = 0; id < TACTICAL_SKILL_COUNT; id++) {
    if (!owned.has(id)) {
      out.push(0);
    } else {
      const lv = raw?.[id];
      const clamped = Number.isInteger(lv) ? Math.min(TACTICAL_SKILL_MAX_LEVEL, Math.max(1, lv as number)) : 1;
      out.push(clamped);
    }
  }
  return out;
}

/** 当前等级升 1 级的费用；已满级返回 0（与客户端 GetTalentUpgradeCost 一致） */
export function talentUpgradeCost(index: number, level: number): number {
  const rule = TALENTS[index];
  if (!rule || level >= rule.maxLevel) return 0;
  return rule.baseCost + level * rule.costStep;
}

/** 把天赋等级折算成已花费的金币，用于存档同步时估算"总财富"是否异常增长 */
export function talentTotalSpent(levels: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < TALENT_COUNT; i++) {
    const lv = levels[i] ?? 0;
    for (let l = 0; l < lv; l++) total += talentUpgradeCost(i, l);
  }
  return total;
}

export function goldGainMultiplier(goldGainLevel: number): number {
  return 1 + goldGainLevel * 0.1;
}

export interface StageRule {
  stageIndex: number;
  name: string;
  clearGoldReward: number;
  targetSeconds: number;
  /** 局内拾取金币每秒上限（未乘天赋加成），用于反作弊封顶 */
  goldPerSecondCap: number;
}

export const STAGES: readonly StageRule[] = [
  { stageIndex: 1, name: '深夜便利店夜市街', clearGoldReward: 110, targetSeconds: 150, goldPerSecondCap: 1.8 },
  { stageIndex: 2, name: '早高峰CBD商业广场', clearGoldReward: 170, targetSeconds: 160, goldPerSecondCap: 2.3 },
  { stageIndex: 3, name: '霓虹天台电音节', clearGoldReward: 240, targetSeconds: 170, goldPerSecondCap: 2.8 },
  { stageIndex: 4, name: '赛博地铁换乘站', clearGoldReward: 330, targetSeconds: 185, goldPerSecondCap: 3.4 },
  { stageIndex: 5, name: '云端摩天大厦顶层', clearGoldReward: 450, targetSeconds: 200, goldPerSecondCap: 4.0 },
];

export function getStage(stageIndex: number): StageRule | undefined {
  return STAGES.find((s) => s.stageIndex === stageIndex);
}

export const RUN_RULES = {
  /** 客户端上报耗时允许比服务端时间差多出的秒数（网络/暂停误差） */
  timeToleranceSeconds: 15,
  /** 开局后超过该时长仍未结算视为过期 */
  maxRunSeconds: 2 * 60 * 60,
  /** 波次制通关所需最短耗时（秒），允许高练度速通同时拦截秒杀外挂 */
  minVictorySeconds: 18,
  /** 每秒击杀上限 */
  maxKillsPerSecond: 25,
  /** 金币上限的固定宽容值 */
  goldCapFlatBonus: 20,
} as const;

export const AD_PLACEMENTS = [
  'levelup_refresh',
  'levelup_take_all',
  'ad_revive',
  'ad_double_gold',
  'talent_reset',
  'weapon_trial',
] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

export function isAdPlacement(value: string): value is AdPlacement {
  return (AD_PLACEMENTS as readonly string[]).includes(value);
}
