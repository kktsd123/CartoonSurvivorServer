import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config.js';
import {
  AD_PLACEMENTS,
  GOLD_GAIN_TALENT_INDEX,
  MAX_GOLD,
  MAX_STAGE,
  RUN_RULES,
  TACTICAL_SKILL_COUNT,
  TACTICAL_SKILL_MAX_LEVEL,
  TALENTS,
  TALENT_COUNT,
  defaultSave,
  getStage,
  getTacticalSkill,
  getWeapon,
  goldGainMultiplier,
  isAdPlacement,
  normalizeSkillLevels,
  skillTotalSpent,
  skillUpgradeCost,
  skillUpgradeTotalSpent,
  talentTotalSpent,
  talentUpgradeCost,
  weaponTotalSpent,
  type SaveData,
} from '../domain/gameRules.js';
import { AppError, ErrorCodes } from '../errors.js';
import type { GameRepository, LeaderboardRow } from '../repositories/types.js';

export type Clock = () => number;

export interface SaveSyncInput {
  unlockedStage: number;
  gold: number;
  talentLevels: number[];
  ownedWeapons?: number[];
  equippedWeapon?: number;
  ownedSkills?: number[];
  equippedSkill?: number;
  skillLevels?: number[];
  firstRunTrialDone?: boolean;
  version: number;
}

export interface FinishRunInput {
  runId: string;
  stageIndex: number;
  victory: boolean;
  elapsedSeconds: number;
  kills: number;
  collectedGold: number;
  usedRevive: boolean;
  clearedWaves?: number;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  avatarUrl: string;
  unlockedStage: number;
  totalKills: number;
  /** 0 表示未通关过 */
  bestClearSeconds: number;
  isMe: boolean;
}

/** 昵称脱敏：张三丰 -> 张*丰，Tom -> T*m，阿 -> 阿* */
export function maskNickname(nickname: string | null, userId: number): string {
  const chars = Array.from((nickname ?? '').trim());
  if (chars.length === 0) return `玩家${String(userId).padStart(4, '0').slice(-4)}`;
  if (chars.length === 1) return `${chars[0]}*`;
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(Math.min(chars.length - 2, 3))}${chars[chars.length - 1]}`;
}

const cloneSave = (s: SaveData): SaveData => ({
  ...s,
  talentLevels: [...s.talentLevels],
  ownedWeapons: [...s.ownedWeapons],
  ownedSkills: [...s.ownedSkills],
  skillLevels: [...s.skillLevels],
});

export class GameService {
  constructor(
    private readonly repo: GameRepository,
    private readonly config: AppConfig,
    private readonly clock: Clock,
  ) {}

  nowSeconds(): number {
    return Math.floor(this.clock() / 1000);
  }

  userExists(userId: number): boolean {
    return this.repo.getUserById(userId) !== undefined;
  }

  login(openid: string, nickname?: string, avatarUrl?: string) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const existing = this.repo.getUserByOpenid(openid);
      const user = this.repo.upsertUser(openid, nickname ?? null, avatarUrl ?? null, now);
      const save = this.ensurePlayer(user.id, now);
      return { userId: user.id, isNewUser: !existing, save };
    });
  }

  getSave(userId: number): SaveData {
    return this.repo.transaction(() => this.ensurePlayer(userId, this.clock()));
  }

  syncSave(userId: number, incoming: SaveSyncInput): { save: SaveData } {
    const now = this.clock();
    return this.repo.transaction(() => {
      const server = this.ensurePlayer(userId, now);
      if (incoming.version !== server.version) {
        throw new AppError(ErrorCodes.SAVE_VERSION_CONFLICT, 'save version conflict', 409, { save: server });
      }
      for (const t of TALENTS) {
        if (incoming.talentLevels[t.index] > t.maxLevel) {
          throw new AppError(ErrorCodes.SAVE_INVALID, `talentLevels[${t.index}] exceeds max level ${t.maxLevel}`, 400);
        }
      }
      if (incoming.unlockedStage > server.unlockedStage + 1) {
        throw new AppError(ErrorCodes.SAVE_INVALID, 'unlockedStage can only advance one stage per sync', 400);
      }

      let ownedWeapons: number[];
      if (incoming.ownedWeapons !== undefined) {
        if (!incoming.ownedWeapons.includes(0)) {
          throw new AppError(ErrorCodes.SAVE_INVALID, 'ownedWeapons must include weapon 0', 400);
        }
        ownedWeapons = Array.from(new Set(incoming.ownedWeapons)).sort((a, b) => a - b);
      } else {
        ownedWeapons = [...server.ownedWeapons];
      }

      const equippedWeapon = incoming.equippedWeapon ?? server.equippedWeapon;
      if (!ownedWeapons.includes(equippedWeapon)) {
        throw new AppError(ErrorCodes.SAVE_INVALID, 'equippedWeapon must be in ownedWeapons', 400);
      }

      let ownedSkills: number[];
      if (incoming.ownedSkills !== undefined) {
        if (!incoming.ownedSkills.includes(0)) {
          throw new AppError(ErrorCodes.SAVE_INVALID, 'ownedSkills must include skill 0', 400);
        }
        ownedSkills = Array.from(new Set(incoming.ownedSkills)).sort((a, b) => a - b);
      } else {
        ownedSkills = [...server.ownedSkills];
      }

      const equippedSkill = incoming.equippedSkill ?? server.equippedSkill;
      if (!ownedSkills.includes(equippedSkill)) {
        throw new AppError(ErrorCodes.SAVE_INVALID, 'equippedSkill must be in ownedSkills', 400);
      }

      if (incoming.skillLevels !== undefined) {
        for (let id = 0; id < TACTICAL_SKILL_COUNT; id++) {
          const lv = incoming.skillLevels[id] ?? 0;
          if (lv > TACTICAL_SKILL_MAX_LEVEL) {
            throw new AppError(ErrorCodes.SAVE_INVALID, `skillLevels[${id}] exceeds max level ${TACTICAL_SKILL_MAX_LEVEL}`, 400);
          }
          if (!ownedSkills.includes(id) && lv > 0) {
            throw new AppError(ErrorCodes.SAVE_INVALID, `skillLevels[${id}] must be 0 when skill is unowned`, 400);
          }
        }
      }
      const skillLevels = normalizeSkillLevels(ownedSkills, incoming.skillLevels ?? server.skillLevels);

      const firstRunTrialDone = incoming.firstRunTrialDone ?? server.firstRunTrialDone;

      const incomingWealth =
        incoming.gold +
        talentTotalSpent(incoming.talentLevels) +
        weaponTotalSpent(ownedWeapons) +
        skillTotalSpent(ownedSkills) +
        skillUpgradeTotalSpent(skillLevels);
      const serverWealth =
        server.gold +
        talentTotalSpent(server.talentLevels) +
        weaponTotalSpent(server.ownedWeapons) +
        skillTotalSpent(server.ownedSkills) +
        skillUpgradeTotalSpent(server.skillLevels);
      if (incomingWealth - serverWealth > this.config.syncMaxGoldGain) {
        throw new AppError(ErrorCodes.SAVE_INVALID, 'gold gain exceeds offline sync limit', 400);
      }
      const next: SaveData = {
        unlockedStage: incoming.unlockedStage,
        gold: incoming.gold,
        talentLevels: [...incoming.talentLevels],
        ownedWeapons,
        equippedWeapon,
        ownedSkills,
        equippedSkill,
        skillLevels,
        firstRunTrialDone,
        version: server.version + 1,
      };
      this.commitSave(userId, next, server.version, now);
      return { save: next };
    });
  }

  buyWeapon(userId: number, weaponId: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      const weapon = getWeapon(weaponId);
      if (!weapon) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid weaponId', 400);
      if (save.ownedWeapons.includes(weaponId)) {
        throw new AppError(ErrorCodes.WEAPON_ALREADY_OWNED, 'weapon already owned', 409, { save });
      }
      if (save.gold < weapon.price) {
        throw new AppError(ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      }
      const next = cloneSave(save);
      next.gold -= weapon.price;
      next.ownedWeapons = Array.from(new Set([...save.ownedWeapons, weaponId])).sort((a, b) => a - b);
      next.equippedWeapon = weaponId;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return { save: next, weaponId, cost: weapon.price };
    });
  }

  equipWeapon(userId: number, weaponId: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      if (!getWeapon(weaponId)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid weaponId', 400);
      if (!save.ownedWeapons.includes(weaponId)) {
        throw new AppError(ErrorCodes.WEAPON_NOT_OWNED, 'weapon not owned', 409, { save });
      }
      const next = cloneSave(save);
      next.equippedWeapon = weaponId;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return { save: next, weaponId };
    });
  }

  buySkill(userId: number, skillId: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      const skill = getTacticalSkill(skillId);
      if (!skill) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid skillId', 400);
      if (save.ownedSkills.includes(skillId)) {
        throw new AppError(ErrorCodes.SKILL_ALREADY_OWNED, 'skill already owned', 409, { save });
      }
      if (save.gold < skill.price) {
        throw new AppError(ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      }
      const next = cloneSave(save);
      next.gold -= skill.price;
      next.ownedSkills = Array.from(new Set([...save.ownedSkills, skillId])).sort((a, b) => a - b);
      next.equippedSkill = skillId;
      next.skillLevels[skillId] = Math.max(1, next.skillLevels[skillId] ?? 0);
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return { save: next, skillId, cost: skill.price };
    });
  }

  equipSkill(userId: number, skillId: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      if (!getTacticalSkill(skillId)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid skillId', 400);
      if (!save.ownedSkills.includes(skillId)) {
        throw new AppError(ErrorCodes.SKILL_NOT_OWNED, 'skill not owned', 409, { save });
      }
      const next = cloneSave(save);
      next.equippedSkill = skillId;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return { save: next, skillId };
    });
  }

  upgradeSkill(userId: number, skillId: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      if (!getTacticalSkill(skillId)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid skillId', 400);
      if (!save.ownedSkills.includes(skillId)) {
        throw new AppError(ErrorCodes.SKILL_NOT_OWNED, 'skill not owned', 409, { save });
      }
      const level = Math.max(1, save.skillLevels[skillId] ?? 1);
      if (level >= TACTICAL_SKILL_MAX_LEVEL) {
        throw new AppError(ErrorCodes.SKILL_MAX_LEVEL, 'skill already at max level', 409, { save });
      }
      const cost = skillUpgradeCost(skillId, level);
      if (save.gold < cost) {
        throw new AppError(ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      }
      const next = cloneSave(save);
      next.gold -= cost;
      next.skillLevels[skillId] = level + 1;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return {
        save: next,
        skillId,
        newLevel: level + 1,
        cost,
        nextCost: skillUpgradeCost(skillId, level + 1),
      };
    });
  }

  upgradeTalent(userId: number, talentIndex: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      const rule = TALENTS[talentIndex];
      if (!rule) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid talentIndex', 400);
      const level = save.talentLevels[talentIndex];
      if (level >= rule.maxLevel) {
        throw new AppError(ErrorCodes.TALENT_MAX_LEVEL, 'talent already at max level', 409, { save });
      }
      const cost = talentUpgradeCost(talentIndex, level);
      if (save.gold < cost) {
        throw new AppError(ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      }
      const next = cloneSave(save);
      next.gold -= cost;
      next.talentLevels[talentIndex] = level + 1;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return {
        save: next,
        talentIndex,
        newLevel: level + 1,
        cost,
        nextCost: talentUpgradeCost(talentIndex, level + 1),
      };
    });
  }

  startRun(userId: number, stageIndex: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      if (!getStage(stageIndex)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'invalid stageIndex', 400);
      if (stageIndex > save.unlockedStage) {
        throw new AppError(ErrorCodes.STAGE_LOCKED, 'stage is locked', 403);
      }
      const runId = randomUUID();
      this.repo.insertRun({ id: runId, userId, stageIndex, startedAt: now });
      return { runId, serverTime: Math.floor(now / 1000) };
    });
  }

  finishRun(userId: number, input: FinishRunInput) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const run = this.repo.getRun(input.runId);
      if (!run || run.userId !== userId) throw new AppError(ErrorCodes.RUN_NOT_FOUND, 'run not found', 404);
      if (run.finishedAt !== null) {
        throw new AppError(ErrorCodes.RUN_ALREADY_FINISHED, 'run already finished', 409);
      }
      if (run.stageIndex !== input.stageIndex) {
        throw new AppError(ErrorCodes.RUN_STAGE_MISMATCH, 'stageIndex does not match run', 400);
      }
      const stage = getStage(run.stageIndex);
      if (!stage) throw new AppError(ErrorCodes.RUN_STAGE_MISMATCH, 'unknown stage', 400);

      const serverElapsed = (now - run.startedAt) / 1000;
      if (serverElapsed > RUN_RULES.maxRunSeconds) {
        throw new AppError(ErrorCodes.RUN_EXPIRED, 'run expired', 409);
      }
      const elapsed = Math.floor(input.elapsedSeconds);
      if (elapsed > serverElapsed + RUN_RULES.timeToleranceSeconds) {
        throw new AppError(ErrorCodes.RUN_TIME_INVALID, 'elapsedSeconds exceeds server-side duration', 400);
      }
      const minVictorySeconds = RUN_RULES.minVictorySeconds;
      if (input.victory && elapsed < minVictorySeconds) {
        throw new AppError(ErrorCodes.RUN_TIME_INVALID, `victory requires at least ${minVictorySeconds}s`, 400);
      }

      const save = this.ensurePlayer(userId, now);
      const gainMult = goldGainMultiplier(save.talentLevels[GOLD_GAIN_TALENT_INDEX]);
      const flags: string[] = [];

      const goldCap = Math.ceil(elapsed * stage.goldPerSecondCap * gainMult) + RUN_RULES.goldCapFlatBonus;
      const collectedGold = Math.min(input.collectedGold, goldCap);
      const goldCapped = collectedGold < input.collectedGold;
      if (goldCapped) flags.push('gold_capped');

      const killCap = Math.ceil(elapsed * RUN_RULES.maxKillsPerSecond);
      const kills = Math.min(input.kills, killCap);
      if (kills < input.kills) flags.push('kills_capped');
      if (input.usedRevive && !run.reviveUsed) flags.push('revive_without_ad');

      // 客户端通关奖励同样经过 AddGold 的 GoldGain 加成
      const clearGold = input.victory ? Math.max(1, Math.round(stage.clearGoldReward * gainMult)) : 0;
      const totalGold = collectedGold + clearGold;

      const prevUnlocked = save.unlockedStage;
      const unlockedStage = input.victory
        ? Math.max(prevUnlocked, Math.min(MAX_STAGE, stage.stageIndex + 1))
        : prevUnlocked;

      const next = cloneSave(save);
      next.gold = Math.min(MAX_GOLD, save.gold + totalGold);
      next.unlockedStage = unlockedStage;
      next.firstRunTrialDone = true;
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);

      const stats = this.repo.getStats(userId);
      if (stats) {
        stats.totalKills += kills;
        stats.totalRuns += 1;
        if (input.victory) {
          if (stage.stageIndex > stats.bestClearStage) {
            stats.bestClearStage = stage.stageIndex;
            stats.bestClearSeconds = elapsed;
          } else if (
            stage.stageIndex === stats.bestClearStage &&
            (stats.bestClearSeconds === null || elapsed < stats.bestClearSeconds)
          ) {
            stats.bestClearSeconds = elapsed;
          }
        }
        this.repo.updateStats(stats, now);
      }

      const finished = this.repo.finishRun(run.id, {
        finishedAt: now,
        victory: input.victory,
        elapsedSeconds: elapsed,
        kills,
        collectedGold,
        clearGold,
        totalGold,
        flags: flags.join(','),
      });
      if (!finished) throw new AppError(ErrorCodes.RUN_ALREADY_FINISHED, 'run already finished', 409);

      return {
        reward: {
          runId: run.id,
          stageIndex: run.stageIndex,
          victory: input.victory,
          elapsedSeconds: elapsed,
          kills,
          collectedGold,
          clearGold,
          totalGold,
          goldCapped,
          newlyUnlockedStage: unlockedStage > prevUnlocked ? unlockedStage : 0,
          doubleGoldAvailable: totalGold > 0,
        },
        save: next,
      };
    });
  }

  adReward(userId: number, placement: string, runId?: string) {
    const now = this.clock();
    try {
      return this.repo.transaction(() => {
        const result = this.applyAdReward(userId, placement, runId, now);
        this.repo.insertAdLog({
          userId,
          placement,
          runId: runId ?? null,
          granted: true,
          reason: '',
          bonusGold: result.bonusGold,
          createdAt: now,
        });
        return result;
      });
    } catch (err) {
      if (err instanceof AppError) {
        this.repo.insertAdLog({
          userId,
          placement,
          runId: runId ?? null,
          granted: false,
          reason: String(err.code),
          bonusGold: 0,
          createdAt: now,
        });
      }
      throw err;
    }
  }

  private applyAdReward(userId: number, placement: string, runId: string | undefined, now: number) {
    if (!isAdPlacement(placement)) {
      throw new AppError(ErrorCodes.AD_PLACEMENT_INVALID, 'invalid ad placement', 400);
    }
    const save = this.ensurePlayer(userId, now);

    if (placement === 'ad_double_gold' || placement === 'ad_revive') {
      if (!runId) throw new AppError(ErrorCodes.AD_RUN_REQUIRED, 'runId is required for this placement', 400);
      const run = this.repo.getRun(runId);
      if (!run || run.userId !== userId) throw new AppError(ErrorCodes.RUN_NOT_FOUND, 'run not found', 404);

      if (placement === 'ad_double_gold') {
        if (run.finishedAt === null) {
          throw new AppError(ErrorCodes.AD_RUN_NOT_FINISHED, 'run is not finished yet', 409);
        }
        if (run.doubleClaimed || !this.repo.markRunDoubleClaimed(run.id)) {
          throw new AppError(ErrorCodes.AD_ALREADY_CLAIMED, 'double gold already claimed for this run', 409);
        }
        const bonusGold = run.totalGold;
        const next = cloneSave(save);
        next.gold = Math.min(MAX_GOLD, save.gold + bonusGold);
        next.version = save.version + 1;
        this.commitSave(userId, next, save.version, now);
        return { placement, granted: true, bonusGold, save: next };
      }

      if (run.finishedAt !== null) {
        throw new AppError(ErrorCodes.AD_RUN_ALREADY_FINISHED, 'run already finished', 409);
      }
      if (run.reviveUsed || !this.repo.markRunReviveUsed(run.id)) {
        throw new AppError(ErrorCodes.AD_ALREADY_CLAIMED, 'revive already used for this run', 409);
      }
      return { placement, granted: true, bonusGold: 0, save };
    }

    if (placement === 'talent_reset') {
      const refundedGold = talentTotalSpent(save.talentLevels);
      const next = cloneSave(save);
      next.gold = Math.min(MAX_GOLD, save.gold + refundedGold);
      next.talentLevels = Array<number>(TALENT_COUNT).fill(0);
      next.version = save.version + 1;
      this.commitSave(userId, next, save.version, now);
      return { placement, granted: true, bonusGold: refundedGold, save: next };
    }

    // levelup_refresh / levelup_take_all / weapon_trial：仅记录，奖励在客户端局内生效
    return { placement, granted: true, bonusGold: 0, save };
  }

  leaderboard(userId: number, limit: number) {
    const now = this.clock();
    this.repo.transaction(() => this.ensurePlayer(userId, now));
    const toEntry = (r: LeaderboardRow, rank: number): LeaderboardEntry => ({
      rank,
      nickname: maskNickname(r.nickname, r.userId),
      avatarUrl: r.avatarUrl ?? '',
      unlockedStage: r.unlockedStage,
      totalKills: r.totalKills,
      bestClearSeconds: r.bestClearSeconds ?? 0,
      isMe: r.userId === userId,
    });
    const entries = this.repo.listLeaderboard(limit).map((r, i) => toEntry(r, i + 1));
    const myRank = this.repo.getRank(userId);
    const meRow = this.repo.getLeaderboardRow(userId);
    const me = meRow
      ? toEntry(meRow, myRank)
      : { rank: myRank, nickname: maskNickname(null, userId), avatarUrl: '', unlockedStage: 1, totalKills: 0, bestClearSeconds: 0, isMe: true };
    return { entries, myRank, me };
  }

  remoteConfig() {
    return {
      minClientVersion: this.config.minClientVersion,
      adsEnabled: this.config.adsEnabled,
      adUnits: AD_PLACEMENTS.map((placement) => ({ placement, adUnitId: this.config.adUnits[placement] })),
      notice: this.config.notice,
    };
  }

  private ensurePlayer(userId: number, now: number): SaveData {
    let save = this.repo.getSave(userId);
    if (!save) {
      save = defaultSave();
      this.repo.insertSave(userId, save, now);
    }
    this.repo.ensureStats(userId, now);
    return save;
  }

  private commitSave(userId: number, next: SaveData, expectedVersion: number, now: number): void {
    if (!this.repo.updateSave(userId, next, expectedVersion, now)) {
      throw new AppError(ErrorCodes.SAVE_VERSION_CONFLICT, 'save version conflict', 409, {
        save: this.repo.getSave(userId),
      });
    }
  }
}
