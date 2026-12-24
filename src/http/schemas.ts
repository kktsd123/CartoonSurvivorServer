import { z } from 'zod';
import {
  MAX_GOLD,
  MAX_STAGE,
  TACTICAL_SKILL_COUNT,
  TACTICAL_SKILL_MAX_LEVEL,
  TALENT_COUNT,
  WEAPON_COUNT,
} from '../domain/gameRules.js';
import { AppError, ErrorCodes } from '../errors.js';

// Unity JsonUtility 会把 null 字符串序列化为 ""，这里统一视为未传
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => {
      const t = (v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      return t === '' ? undefined : t;
    });

const int = () => z.number().int();

export const WxLoginSchema = z.object({
  code: z.string().trim().min(1).max(128),
  nickname: optionalText(32),
  avatarUrl: optionalText(512).transform((v) => (v && /^https:\/\/\S+$/.test(v) ? v : undefined)),
});

export const SaveSyncSchema = z.object({
  unlockedStage: int().min(1).max(MAX_STAGE),
  gold: int().min(0).max(MAX_GOLD),
  talentLevels: z
    .array(int().min(0).max(10))
    .min(4)
    .max(TALENT_COUNT)
    .transform((arr) =>
      arr.length === TALENT_COUNT ? arr : [...arr, ...Array<number>(TALENT_COUNT - arr.length).fill(0)],
    ),
  ownedWeapons: z.array(int().min(0).max(WEAPON_COUNT - 1)).min(1).max(WEAPON_COUNT).optional(),
  equippedWeapon: int().min(0).max(WEAPON_COUNT - 1).optional(),
  ownedSkills: z.array(int().min(0).max(TACTICAL_SKILL_COUNT - 1)).min(1).max(TACTICAL_SKILL_COUNT).optional(),
  equippedSkill: int().min(0).max(TACTICAL_SKILL_COUNT - 1).optional(),
  skillLevels: z.array(int().min(0).max(TACTICAL_SKILL_MAX_LEVEL)).length(TACTICAL_SKILL_COUNT).optional(),
  firstRunTrialDone: z.boolean().optional(),
  version: int().min(1),
});

export const TalentUpgradeSchema = z.object({
  talentIndex: int().min(0).max(TALENT_COUNT - 1),
});

export const WeaponActionSchema = z.object({
  weaponId: int().min(0).max(WEAPON_COUNT - 1),
});

export const SkillActionSchema = z.object({
  skillId: int().min(0).max(TACTICAL_SKILL_COUNT - 1),
});

export const RunStartSchema = z.object({
  stageIndex: int().min(1).max(MAX_STAGE),
});

export const RunFinishSchema = z.object({
  runId: z.string().min(1).max(64),
  stageIndex: int().min(1).max(MAX_STAGE),
  victory: z.boolean(),
  elapsedSeconds: z.number().min(0).max(86_400),
  kills: int().min(0).max(1_000_000),
  collectedGold: int().min(0).max(10_000_000),
  usedRevive: z.boolean().default(false),
  clearedWaves: int().min(0).max(100).optional(),
});

export const AdRewardSchema = z.object({
  placement: z.string().min(1).max(64),
  runId: optionalText(64),
});

export const LeaderboardQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export function parseInput<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.') || 'body';
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `invalid ${field}: ${issue?.message ?? 'bad input'}`, 400);
  }
  return result.data;
}
