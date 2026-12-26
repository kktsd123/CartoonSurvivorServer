import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { AppConfig } from '../config.js';
import {
  AD_PLACEMENTS, GOLD_GAIN_TALENT_INDEX, MAX_GOLD, MAX_STAGE, RUN_RULES,
  TACTICAL_SKILL_COUNT, TACTICAL_SKILL_MAX_LEVEL, TALENTS, TALENT_COUNT,
  defaultSave, getStage, getTacticalSkill, getWeapon, goldGainMultiplier, isAdPlacement,
  normalizeSkillLevels, skillTotalSpent, skillUpgradeCost, skillUpgradeTotalSpent,
  talentTotalSpent, talentUpgradeCost, weaponTotalSpent, type SaveData,
} from '../domain/gameRules.js';
import { AppError, ErrorCodes } from '../errors.js';
import type { RunFinishSchema, SaveSyncSchema } from '../http/schemas.js';
import type { GameRepository, LeaderboardRow } from '../repositories/types.js';

export type Clock = () => number;
export type SaveSyncInput = z.output<typeof SaveSyncSchema>;
export type FinishRunInput = z.output<typeof RunFinishSchema>;

function assert(cond: unknown, code: number, msg: string, status = 400, data: unknown = null): asserts cond {
  if (!cond) throw new AppError(code, msg, status, data);
}

export function maskNickname(nickname: string | null, userId: number): string {
  const chars = Array.from((nickname ?? '').trim());
  if (!chars.length) return `玩家${String(userId).padStart(4, '0').slice(-4)}`;
  return chars.length <= 2 ? `${chars[0]}*` : `${chars[0]}${'*'.repeat(Math.min(chars.length - 2, 3))}${chars[chars.length - 1]}`;
}

const cloneSave = (s: SaveData): SaveData => ({
  ...s, talentLevels: [...s.talentLevels], ownedWeapons: [...s.ownedWeapons], ownedSkills: [...s.ownedSkills], skillLevels: [...s.skillLevels],
});
const totalWealth = (s: SaveData) =>
  s.gold + talentTotalSpent(s.talentLevels) + weaponTotalSpent(s.ownedWeapons) + skillTotalSpent(s.ownedSkills) + skillUpgradeTotalSpent(s.skillLevels);

function resolveOwned(incOwned: number[] | undefined, srvOwned: number[], incEq: number | undefined, srvEq: number, noun: string): [number[], number] {
  const owned = incOwned !== undefined ? [...new Set(incOwned)].sort((a, b) => a - b) : [...srvOwned];
  assert(owned.includes(0), ErrorCodes.SAVE_INVALID, `owned ${noun} must include 0`);
  const eq = incEq ?? srvEq;
  assert(owned.includes(eq), ErrorCodes.SAVE_INVALID, `equipped ${noun} must be owned`);
  return [owned, eq];
}

const CATALOG = {
  weapon: { get: getWeapon, owned: 'ownedWeapons' as const, eq: 'equippedWeapon' as const, dup: ErrorCodes.WEAPON_ALREADY_OWNED, miss: ErrorCodes.WEAPON_NOT_OWNED },
  skill: { get: getTacticalSkill, owned: 'ownedSkills' as const, eq: 'equippedSkill' as const, dup: ErrorCodes.SKILL_ALREADY_OWNED, miss: ErrorCodes.SKILL_NOT_OWNED },
};

export class GameService {
  constructor(private readonly repo: GameRepository, private readonly config: AppConfig, private readonly clock: Clock) {}

  nowSeconds = () => Math.floor(this.clock() / 1000);
  userExists = (userId: number) => this.repo.getUserById(userId) !== undefined;
  getSave = (userId: number) => this.repo.transaction(() => this.ensurePlayer(userId, this.clock()));

  login(openid: string, nickname?: string, avatarUrl?: string) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const existing = this.repo.getUserByOpenid(openid);
      const user = this.repo.upsertUser(openid, nickname ?? null, avatarUrl ?? null, now);
      return { userId: user.id, isNewUser: !existing, save: this.ensurePlayer(user.id, now) };
    });
  }

  syncSave = (userId: number, incoming: SaveSyncInput) => this.mutateSave(userId, (server, next) => {
    assert(incoming.version === server.version, ErrorCodes.SAVE_VERSION_CONFLICT, 'save version conflict', 409, { save: server });
    for (const t of TALENTS) assert(incoming.talentLevels[t.index] <= t.maxLevel, ErrorCodes.SAVE_INVALID, `talentLevels[${t.index}] exceeds max`);
    assert(incoming.unlockedStage <= server.unlockedStage + 1, ErrorCodes.SAVE_INVALID, 'unlockedStage jump too large');
    const [ownedWeapons, equippedWeapon] = resolveOwned(incoming.ownedWeapons, server.ownedWeapons, incoming.equippedWeapon, server.equippedWeapon, 'weapon');
    const [ownedSkills, equippedSkill] = resolveOwned(incoming.ownedSkills, server.ownedSkills, incoming.equippedSkill, server.equippedSkill, 'skill');
    if (incoming.skillLevels !== undefined) {
      for (let id = 0; id < TACTICAL_SKILL_COUNT; id++) {
        const lv = incoming.skillLevels[id] ?? 0;
        assert(lv <= TACTICAL_SKILL_MAX_LEVEL && (ownedSkills.includes(id) || lv === 0), ErrorCodes.SAVE_INVALID, `invalid skillLevels[${id}]`);
      }
    }
    Object.assign(next, {
      unlockedStage: incoming.unlockedStage, gold: incoming.gold, talentLevels: [...incoming.talentLevels],
      ownedWeapons, equippedWeapon, ownedSkills, equippedSkill,
      skillLevels: normalizeSkillLevels(ownedSkills, incoming.skillLevels ?? server.skillLevels),
      firstRunTrialDone: incoming.firstRunTrialDone ?? server.firstRunTrialDone,
    });
    assert(totalWealth(next) - totalWealth(server) <= this.config.syncMaxGoldGain, ErrorCodes.SAVE_INVALID, 'gold gain exceeds offline sync limit');
    return { save: next };
  });

  buyWeapon = (uid: number, weaponId: number) => ({ ...this.buyItem(uid, 'weapon', weaponId), weaponId });
  equipWeapon = (uid: number, weaponId: number) => ({ save: this.equipItem(uid, 'weapon', weaponId), weaponId });
  buySkill = (uid: number, skillId: number) => ({ ...this.buyItem(uid, 'skill', skillId, (n) => { n.skillLevels[skillId] = Math.max(1, n.skillLevels[skillId] ?? 0); }), skillId });
  equipSkill = (uid: number, skillId: number) => ({ save: this.equipItem(uid, 'skill', skillId), skillId });

  upgradeSkill = (uid: number, skillId: number) => ({
    ...this.upgradeTrack(uid, 'skillLevels', skillId, TACTICAL_SKILL_MAX_LEVEL, 1, skillUpgradeCost, ErrorCodes.SKILL_MAX_LEVEL, (s) => {
      assert(getTacticalSkill(skillId), ErrorCodes.VALIDATION_ERROR, 'invalid skillId');
      assert(s.ownedSkills.includes(skillId), ErrorCodes.SKILL_NOT_OWNED, 'skill not owned', 409, { save: s });
    }),
    skillId,
  });

  upgradeTalent = (uid: number, talentIndex: number) => ({
    ...this.upgradeTrack(uid, 'talentLevels', talentIndex, TALENTS[talentIndex]?.maxLevel ?? 0, 0, talentUpgradeCost, ErrorCodes.TALENT_MAX_LEVEL, () => {
      assert(TALENTS[talentIndex], ErrorCodes.VALIDATION_ERROR, 'invalid talentIndex');
    }),
    talentIndex,
  });

  startRun(userId: number, stageIndex: number) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      assert(getStage(stageIndex), ErrorCodes.VALIDATION_ERROR, 'invalid stageIndex');
      assert(stageIndex <= save.unlockedStage, ErrorCodes.STAGE_LOCKED, 'stage is locked', 403);
      const runId = randomUUID();
      this.repo.insertRun({ id: runId, userId, stageIndex, startedAt: now });
      return { runId, serverTime: Math.floor(now / 1000) };
    });
  }

  finishRun(userId: number, input: FinishRunInput) {
    const now = this.clock();
    return this.repo.transaction(() => {
      const run = this.repo.getRun(input.runId);
      assert(run && run.userId === userId, ErrorCodes.RUN_NOT_FOUND, 'run not found', 404);
      assert(run.finishedAt === null, ErrorCodes.RUN_ALREADY_FINISHED, 'run already finished', 409);
      const stage = run.stageIndex === input.stageIndex ? getStage(run.stageIndex) : undefined;
      assert(stage, ErrorCodes.RUN_STAGE_MISMATCH, 'stageIndex does not match run');

      const serverElapsed = (now - run.startedAt) / 1000;
      assert(serverElapsed <= RUN_RULES.maxRunSeconds, ErrorCodes.RUN_EXPIRED, 'run expired', 409);
      const elapsed = Math.floor(input.elapsedSeconds);
      assert(elapsed <= serverElapsed + RUN_RULES.timeToleranceSeconds, ErrorCodes.RUN_TIME_INVALID, 'elapsedSeconds exceeds server duration');
      assert(!input.victory || elapsed >= RUN_RULES.minVictorySeconds, ErrorCodes.RUN_TIME_INVALID, `victory requires at least ${RUN_RULES.minVictorySeconds}s`);

      const save = this.ensurePlayer(userId, now);
      const gainMult = goldGainMultiplier(save.talentLevels[GOLD_GAIN_TALENT_INDEX]);
      const collectedGold = Math.min(input.collectedGold, Math.ceil(elapsed * stage.goldPerSecondCap * gainMult) + RUN_RULES.goldCapFlatBonus);
      const goldCapped = collectedGold < input.collectedGold;
      const kills = Math.min(input.kills, Math.ceil(elapsed * RUN_RULES.maxKillsPerSecond));
      const flags = [goldCapped && 'gold_capped', kills < input.kills && 'kills_capped', input.usedRevive && !run.reviveUsed && 'revive_without_ad'].filter(Boolean).join(',');
      const clearGold = input.victory ? Math.max(1, Math.round(stage.clearGoldReward * gainMult)) : 0;
      const totalGold = collectedGold + clearGold;
      const unlockedStage = input.victory ? Math.max(save.unlockedStage, Math.min(MAX_STAGE, stage.stageIndex + 1)) : save.unlockedStage;
      const next = this.commitPatch(userId, save, now, (n) => Object.assign(n, { gold: Math.min(MAX_GOLD, save.gold + totalGold), unlockedStage, firstRunTrialDone: true }));

      const stats = this.repo.getStats(userId);
      if (stats) {
        stats.totalKills += kills;
        stats.totalRuns += 1;
        if (input.victory && (stage.stageIndex > stats.bestClearStage ||
          (stage.stageIndex === stats.bestClearStage && (stats.bestClearSeconds === null || elapsed < stats.bestClearSeconds)))) {
          stats.bestClearStage = stage.stageIndex;
          stats.bestClearSeconds = elapsed;
        }
        this.repo.updateStats(stats, now);
      }

      assert(this.repo.finishRun(run.id, { finishedAt: now, victory: input.victory, elapsedSeconds: elapsed, kills, collectedGold, clearGold, totalGold, flags }),
        ErrorCodes.RUN_ALREADY_FINISHED, 'run already finished', 409);
      return {
        reward: {
          runId: run.id, stageIndex: run.stageIndex, victory: input.victory, elapsedSeconds: elapsed, kills,
          collectedGold, clearGold, totalGold, goldCapped,
          newlyUnlockedStage: unlockedStage > save.unlockedStage ? unlockedStage : 0, doubleGoldAvailable: totalGold > 0,
        },
        save: next,
      };
    });
  }

  adReward(userId: number, placement: string, runId?: string) {
    const now = this.clock();
    try {
      return this.repo.transaction(() => {
        const res = this.applyAdReward(userId, placement, runId, now);
        this.repo.insertAdLog({ userId, placement, runId: runId ?? null, granted: true, reason: '', bonusGold: res.bonusGold, createdAt: now });
        return res;
      });
    } catch (err) {
      if (err instanceof AppError) this.repo.insertAdLog({ userId, placement, runId: runId ?? null, granted: false, reason: String(err.code), bonusGold: 0, createdAt: now });
      throw err;
    }
  }

  private applyAdReward(userId: number, placement: string, runId: string | undefined, now: number) {
    assert(isAdPlacement(placement), ErrorCodes.AD_PLACEMENT_INVALID, 'invalid ad placement');
    const save = this.ensurePlayer(userId, now);
    if (placement === 'ad_double_gold' || placement === 'ad_revive') {
      assert(runId, ErrorCodes.AD_RUN_REQUIRED, 'runId is required');
      const run = this.repo.getRun(runId);
      assert(run && run.userId === userId, ErrorCodes.RUN_NOT_FOUND, 'run not found', 404);
      if (placement === 'ad_double_gold') {
        assert(run.finishedAt !== null, ErrorCodes.AD_RUN_NOT_FINISHED, 'run not finished', 409);
        assert(!run.doubleClaimed && this.repo.markRunDoubleClaimed(run.id), ErrorCodes.AD_ALREADY_CLAIMED, 'already claimed', 409);
        return { placement, granted: true, bonusGold: run.totalGold, save: this.commitPatch(userId, save, now, (n) => { n.gold = Math.min(MAX_GOLD, save.gold + run.totalGold); }) };
      }
      assert(run.finishedAt === null, ErrorCodes.AD_RUN_ALREADY_FINISHED, 'run already finished', 409);
      assert(!run.reviveUsed && this.repo.markRunReviveUsed(run.id), ErrorCodes.AD_ALREADY_CLAIMED, 'revive already used', 409);
      return { placement, granted: true, bonusGold: 0, save };
    }
    if (placement === 'talent_reset') {
      const bonusGold = talentTotalSpent(save.talentLevels);
      return { placement, granted: true, bonusGold, save: this.commitPatch(userId, save, now, (n) => { n.gold = Math.min(MAX_GOLD, save.gold + bonusGold); n.talentLevels = Array<number>(TALENT_COUNT).fill(0); }) };
    }
    return { placement, granted: true, bonusGold: 0, save };
  }

  leaderboard(userId: number, limit: number) {
    this.repo.transaction(() => this.ensurePlayer(userId, this.clock()));
    const toEntry = (r: LeaderboardRow, rank: number) => ({
      rank, nickname: maskNickname(r.nickname, r.userId), avatarUrl: r.avatarUrl ?? '',
      unlockedStage: r.unlockedStage, totalKills: r.totalKills, bestClearSeconds: r.bestClearSeconds ?? 0, isMe: r.userId === userId,
    });
    const entries = this.repo.listLeaderboard(limit).map((r, i) => toEntry(r, i + 1));
    const myRank = this.repo.getRank(userId);
    const meRow = this.repo.getLeaderboardRow(userId);
    const me = meRow ? toEntry(meRow, myRank) : { rank: myRank, nickname: maskNickname(null, userId), avatarUrl: '', unlockedStage: 1, totalKills: 0, bestClearSeconds: 0, isMe: true };
    return { entries, myRank, me };
  }

  remoteConfig = () => ({
    minClientVersion: this.config.minClientVersion, adsEnabled: this.config.adsEnabled,
    adUnits: AD_PLACEMENTS.map((placement) => ({ placement, adUnitId: this.config.adUnits[placement] })), notice: this.config.notice,
  });

  private buyItem(uid: number, kind: keyof typeof CATALOG, id: number, extra?: (next: SaveData) => void) {
    const c = CATALOG[kind];
    return this.mutateSave(uid, (save, next) => {
      const item = c.get(id);
      assert(item, ErrorCodes.VALIDATION_ERROR, `invalid ${kind}Id`);
      assert(!save[c.owned].includes(id), c.dup, `${kind} already owned`, 409, { save });
      assert(save.gold >= item.price, ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      next.gold -= item.price;
      next[c.owned] = [...new Set([...save[c.owned], id])].sort((a, b) => a - b);
      next[c.eq] = id;
      extra?.(next);
      return { save: next, cost: item.price };
    });
  }

  private equipItem(uid: number, kind: keyof typeof CATALOG, id: number) {
    const c = CATALOG[kind];
    return this.mutateSave(uid, (save, next) => {
      assert(c.get(id), ErrorCodes.VALIDATION_ERROR, `invalid ${kind}Id`);
      assert(save[c.owned].includes(id), c.miss, `${kind} not owned`, 409, { save });
      next[c.eq] = id;
      return next;
    });
  }

  private upgradeTrack(
    uid: number, field: 'talentLevels' | 'skillLevels', idx: number, maxLv: number, minLv: number,
    costFn: (i: number, lv: number) => number, maxCode: number, check: (s: SaveData) => void,
  ) {
    return this.mutateSave(uid, (save, next) => {
      check(save);
      const lv = Math.max(minLv, save[field][idx] ?? minLv);
      assert(lv < maxLv, maxCode, 'already at max level', 409, { save });
      const cost = costFn(idx, lv);
      assert(save.gold >= cost, ErrorCodes.GOLD_NOT_ENOUGH, 'not enough gold', 409, { save });
      next.gold -= cost;
      next[field][idx] = lv + 1;
      return { save: next, newLevel: lv + 1, cost, nextCost: costFn(idx, lv + 1) };
    });
  }

  private mutateSave<T>(userId: number, fn: (save: SaveData, next: SaveData) => T): T {
    const now = this.clock();
    return this.repo.transaction(() => {
      const save = this.ensurePlayer(userId, now);
      let result!: T;
      this.commitPatch(userId, save, now, (next) => { result = fn(save, next); });
      return result;
    });
  }

  private commitPatch(userId: number, save: SaveData, now: number, patch: (next: SaveData) => void): SaveData {
    const next = cloneSave(save);
    patch(next);
    next.version = save.version + 1;
    assert(this.repo.updateSave(userId, next, save.version, now), ErrorCodes.SAVE_VERSION_CONFLICT, 'save version conflict', 409, { save: this.repo.getSave(userId) });
    return next;
  }

  private ensurePlayer(userId: number, now: number): SaveData {
    let save = this.repo.getSave(userId);
    if (!save) { save = defaultSave(); this.repo.insertSave(userId, save, now); }
    this.repo.ensureStats(userId, now);
    return save;
  }
}
