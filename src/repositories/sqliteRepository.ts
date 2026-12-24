import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { TACTICAL_SKILL_COUNT, WEAPON_COUNT, normalizeSkillLevels, type SaveData } from '../domain/gameRules.js';
import { SCHEMA_SQL, migrateSchema } from './schema.js';
import type {
  AdLogInput,
  GameRepository,
  LeaderboardRow,
  PlayerStats,
  RunRecord,
  RunResult,
  UserRecord,
} from './types.js';

interface UserRow {
  id: number;
  openid: string;
  nickname: string | null;
  avatar_url: string | null;
  created_at: number;
  last_login_at: number;
}

interface SaveRow {
  unlocked_stage: number;
  gold: number;
  talent_attack: number;
  talent_max_hp: number;
  talent_move_speed: number;
  talent_gold_gain: number;
  talent_magnet: number;
  talent_radar: number;
  talent_dash_mine: number;
  talent_airdrop: number;
  owned_weapons: string;
  equipped_weapon: number;
  owned_skills: string;
  equipped_skill: number;
  skill_levels: string;
  first_run_trial_done: number;
  version: number;
}

interface StatsRow {
  user_id: number;
  total_kills: number;
  total_runs: number;
  best_clear_stage: number;
  best_clear_seconds: number | null;
}

interface RunRow {
  id: string;
  user_id: number;
  stage_index: number;
  started_at: number;
  finished_at: number | null;
  victory: number;
  elapsed_seconds: number;
  kills: number;
  collected_gold: number;
  clear_gold: number;
  total_gold: number;
  revive_used: number;
  double_claimed: number;
  flags: string;
}

/** 无 best_clear_seconds 时用于排序的哨兵值 */
const NO_CLEAR = 2147483647;

const LEADERBOARD_SELECT = `
  SELECT u.id AS userId, u.nickname AS nickname, u.avatar_url AS avatarUrl,
         s.unlocked_stage AS unlockedStage, st.total_kills AS totalKills,
         st.best_clear_seconds AS bestClearSeconds
  FROM users u
  JOIN saves s ON s.user_id = u.id
  JOIN player_stats st ON st.user_id = u.id`;

const mapUser = (r: UserRow): UserRecord => ({
  id: r.id,
  openid: r.openid,
  nickname: r.nickname,
  avatarUrl: r.avatar_url,
  createdAt: r.created_at,
  lastLoginAt: r.last_login_at,
});

const mapRun = (r: RunRow): RunRecord => ({
  id: r.id,
  userId: r.user_id,
  stageIndex: r.stage_index,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  victory: r.victory === 1,
  elapsedSeconds: r.elapsed_seconds,
  kills: r.kills,
  collectedGold: r.collected_gold,
  clearGold: r.clear_gold,
  totalGold: r.total_gold,
  reviveUsed: r.revive_used === 1,
  doubleClaimed: r.double_claimed === 1,
  flags: r.flags,
});

function parseOwnedIds(raw: string | null | undefined, maxCount: number): number[] {
  if (!raw) return [0];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = Array.from(
        new Set(parsed.filter((v): v is number => Number.isInteger(v) && v >= 0 && v < maxCount)),
      ).sort((a, b) => a - b);
      if (!valid.includes(0)) valid.unshift(0);
      return valid;
    }
  } catch {
    // 损坏 JSON 回退默认项
  }
  return [0];
}

function parseSkillLevels(raw: string | null | undefined, ownedSkills: readonly number[]): number[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeSkillLevels(ownedSkills, parsed);
    } catch {
      // 损坏 JSON 回退规范默认值
    }
  }
  return normalizeSkillLevels(ownedSkills);
}

const saveParams = (userId: number, save: SaveData, now: number) => ({
  userId,
  unlockedStage: save.unlockedStage,
  gold: save.gold,
  t0: save.talentLevels[0] ?? 0,
  t1: save.talentLevels[1] ?? 0,
  t2: save.talentLevels[2] ?? 0,
  t3: save.talentLevels[3] ?? 0,
  t4: save.talentLevels[4] ?? 0,
  t5: save.talentLevels[5] ?? 0,
  t6: save.talentLevels[6] ?? 0,
  t7: save.talentLevels[7] ?? 0,
  ownedWeapons: JSON.stringify(save.ownedWeapons),
  equippedWeapon: save.equippedWeapon,
  ownedSkills: JSON.stringify(save.ownedSkills),
  equippedSkill: save.equippedSkill,
  skillLevels: JSON.stringify(normalizeSkillLevels(save.ownedSkills, save.skillLevels)),
  firstRunTrialDone: save.firstRunTrialDone ? 1 : 0,
  version: save.version,
  now,
});

export class SqliteRepository implements GameRepository {
  private readonly db: Database.Database;
  private readonly stmt;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA_SQL);
    migrateSchema(this.db);

    const db = this.db;
    this.stmt = {
      userById: db.prepare('SELECT * FROM users WHERE id = ?'),
      userByOpenid: db.prepare('SELECT * FROM users WHERE openid = ?'),
      upsertUser: db.prepare(`
        INSERT INTO users (openid, nickname, avatar_url, created_at, last_login_at)
        VALUES (@openid, @nickname, @avatarUrl, @now, @now)
        ON CONFLICT(openid) DO UPDATE SET
          nickname = COALESCE(excluded.nickname, users.nickname),
          avatar_url = COALESCE(excluded.avatar_url, users.avatar_url),
          last_login_at = excluded.last_login_at
        RETURNING *`),
      getSave: db.prepare(`
        SELECT unlocked_stage, gold,
          talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain,
          talent_magnet, talent_radar, talent_dash_mine, talent_airdrop,
          owned_weapons, equipped_weapon, owned_skills, equipped_skill, skill_levels, first_run_trial_done, version
        FROM saves WHERE user_id = ?`),
      insertSave: db.prepare(`
        INSERT OR IGNORE INTO saves
          (user_id, unlocked_stage, gold,
           talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain,
           talent_magnet, talent_radar, talent_dash_mine, talent_airdrop,
           owned_weapons, equipped_weapon, owned_skills, equipped_skill, skill_levels, first_run_trial_done, version, updated_at)
        VALUES (@userId, @unlockedStage, @gold, @t0, @t1, @t2, @t3, @t4, @t5, @t6, @t7,
                @ownedWeapons, @equippedWeapon, @ownedSkills, @equippedSkill, @skillLevels, @firstRunTrialDone, @version, @now)`),
      updateSave: db.prepare(`
        UPDATE saves SET unlocked_stage = @unlockedStage, gold = @gold,
          talent_attack = @t0, talent_max_hp = @t1, talent_move_speed = @t2, talent_gold_gain = @t3,
          talent_magnet = @t4, talent_radar = @t5, talent_dash_mine = @t6, talent_airdrop = @t7,
          owned_weapons = @ownedWeapons, equipped_weapon = @equippedWeapon,
          owned_skills = @ownedSkills, equipped_skill = @equippedSkill, skill_levels = @skillLevels,
          first_run_trial_done = @firstRunTrialDone,
          version = @version, updated_at = @now
        WHERE user_id = @userId AND version = @expectedVersion`),
      getStats: db.prepare(`
        SELECT user_id, total_kills, total_runs, best_clear_stage, best_clear_seconds
        FROM player_stats WHERE user_id = ?`),
      ensureStats: db.prepare('INSERT OR IGNORE INTO player_stats (user_id, updated_at) VALUES (?, ?)'),
      updateStats: db.prepare(`
        UPDATE player_stats SET total_kills = @totalKills, total_runs = @totalRuns,
          best_clear_stage = @bestClearStage, best_clear_seconds = @bestClearSeconds, updated_at = @now
        WHERE user_id = @userId`),
      insertRun: db.prepare(`
        INSERT INTO runs (id, user_id, stage_index, started_at)
        VALUES (@id, @userId, @stageIndex, @startedAt)`),
      getRun: db.prepare('SELECT * FROM runs WHERE id = ?'),
      finishRun: db.prepare(`
        UPDATE runs SET finished_at = @finishedAt, victory = @victory, elapsed_seconds = @elapsedSeconds,
          kills = @kills, collected_gold = @collectedGold, clear_gold = @clearGold,
          total_gold = @totalGold, flags = @flags
        WHERE id = @id AND finished_at IS NULL`),
      markRevive: db.prepare('UPDATE runs SET revive_used = 1 WHERE id = ? AND revive_used = 0'),
      markDouble: db.prepare(
        'UPDATE runs SET double_claimed = 1 WHERE id = ? AND double_claimed = 0 AND finished_at IS NOT NULL',
      ),
      insertAdLog: db.prepare(`
        INSERT INTO ad_logs (user_id, placement, run_id, granted, reason, bonus_gold, created_at)
        VALUES (@userId, @placement, @runId, @granted, @reason, @bonusGold, @createdAt)`),
      leaderboard: db.prepare(`${LEADERBOARD_SELECT}
        ORDER BY s.unlocked_stage DESC, st.total_kills DESC,
                 COALESCE(st.best_clear_seconds, ${NO_CLEAR}) ASC, u.id ASC
        LIMIT ?`),
      leaderboardRow: db.prepare(`${LEADERBOARD_SELECT} WHERE u.id = ?`),
      rank: db.prepare(`
        SELECT COUNT(*) AS ahead
        FROM users u
        JOIN saves s ON s.user_id = u.id
        JOIN player_stats st ON st.user_id = u.id
        CROSS JOIN (
          SELECT s2.unlocked_stage AS us, st2.total_kills AS tk,
                 COALESCE(st2.best_clear_seconds, ${NO_CLEAR}) AS bc
          FROM saves s2 JOIN player_stats st2 ON st2.user_id = s2.user_id
          WHERE s2.user_id = @uid
        ) me
        WHERE s.unlocked_stage > me.us
           OR (s.unlocked_stage = me.us AND st.total_kills > me.tk)
           OR (s.unlocked_stage = me.us AND st.total_kills = me.tk
               AND COALESCE(st.best_clear_seconds, ${NO_CLEAR}) < me.bc)
           OR (s.unlocked_stage = me.us AND st.total_kills = me.tk
               AND COALESCE(st.best_clear_seconds, ${NO_CLEAR}) = me.bc AND u.id < @uid)`),
    };
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  close(): void {
    if (this.db.open) this.db.close();
  }

  getUserById(id: number): UserRecord | undefined {
    const row = this.stmt.userById.get(id) as UserRow | undefined;
    return row ? mapUser(row) : undefined;
  }

  getUserByOpenid(openid: string): UserRecord | undefined {
    const row = this.stmt.userByOpenid.get(openid) as UserRow | undefined;
    return row ? mapUser(row) : undefined;
  }

  upsertUser(openid: string, nickname: string | null, avatarUrl: string | null, now: number): UserRecord {
    const row = this.stmt.upsertUser.get({ openid, nickname, avatarUrl, now }) as UserRow;
    return mapUser(row);
  }

  getSave(userId: number): SaveData | undefined {
    const r = this.stmt.getSave.get(userId) as SaveRow | undefined;
    if (!r) return undefined;
    const ownedWeapons = parseOwnedIds(r.owned_weapons, WEAPON_COUNT);
    const ownedSkills = parseOwnedIds(r.owned_skills, TACTICAL_SKILL_COUNT);
    return {
      unlockedStage: r.unlocked_stage,
      gold: r.gold,
      talentLevels: [
        r.talent_attack,
        r.talent_max_hp,
        r.talent_move_speed,
        r.talent_gold_gain,
        r.talent_magnet,
        r.talent_radar,
        r.talent_dash_mine,
        r.talent_airdrop,
      ],
      ownedWeapons,
      equippedWeapon: ownedWeapons.includes(r.equipped_weapon) ? r.equipped_weapon : 0,
      ownedSkills,
      equippedSkill: ownedSkills.includes(r.equipped_skill) ? r.equipped_skill : 0,
      skillLevels: parseSkillLevels(r.skill_levels, ownedSkills),
      firstRunTrialDone: r.first_run_trial_done === 1,
      version: r.version,
    };
  }

  insertSave(userId: number, save: SaveData, now: number): void {
    this.stmt.insertSave.run(saveParams(userId, save, now));
  }

  updateSave(userId: number, save: SaveData, expectedVersion: number, now: number): boolean {
    const info = this.stmt.updateSave.run({ ...saveParams(userId, save, now), expectedVersion });
    return info.changes === 1;
  }

  getStats(userId: number): PlayerStats | undefined {
    const r = this.stmt.getStats.get(userId) as StatsRow | undefined;
    if (!r) return undefined;
    return {
      userId: r.user_id,
      totalKills: r.total_kills,
      totalRuns: r.total_runs,
      bestClearStage: r.best_clear_stage,
      bestClearSeconds: r.best_clear_seconds,
    };
  }

  ensureStats(userId: number, now: number): void {
    this.stmt.ensureStats.run(userId, now);
  }

  updateStats(stats: PlayerStats, now: number): void {
    this.stmt.updateStats.run({
      userId: stats.userId,
      totalKills: stats.totalKills,
      totalRuns: stats.totalRuns,
      bestClearStage: stats.bestClearStage,
      bestClearSeconds: stats.bestClearSeconds,
      now,
    });
  }

  insertRun(run: { id: string; userId: number; stageIndex: number; startedAt: number }): void {
    this.stmt.insertRun.run(run);
  }

  getRun(id: string): RunRecord | undefined {
    const row = this.stmt.getRun.get(id) as RunRow | undefined;
    return row ? mapRun(row) : undefined;
  }

  finishRun(id: string, r: RunResult): boolean {
    const info = this.stmt.finishRun.run({
      id,
      finishedAt: r.finishedAt,
      victory: r.victory ? 1 : 0,
      elapsedSeconds: r.elapsedSeconds,
      kills: r.kills,
      collectedGold: r.collectedGold,
      clearGold: r.clearGold,
      totalGold: r.totalGold,
      flags: r.flags,
    });
    return info.changes === 1;
  }

  markRunReviveUsed(id: string): boolean {
    return this.stmt.markRevive.run(id).changes === 1;
  }

  markRunDoubleClaimed(id: string): boolean {
    return this.stmt.markDouble.run(id).changes === 1;
  }

  insertAdLog(log: AdLogInput): void {
    this.stmt.insertAdLog.run({
      userId: log.userId,
      placement: log.placement,
      runId: log.runId,
      granted: log.granted ? 1 : 0,
      reason: log.reason,
      bonusGold: log.bonusGold,
      createdAt: log.createdAt,
    });
  }

  listLeaderboard(limit: number): LeaderboardRow[] {
    return this.stmt.leaderboard.all(limit) as LeaderboardRow[];
  }

  getLeaderboardRow(userId: number): LeaderboardRow | undefined {
    return this.stmt.leaderboardRow.get(userId) as LeaderboardRow | undefined;
  }

  getRank(userId: number): number {
    const r = this.stmt.rank.get({ uid: userId }) as { ahead: number };
    return r.ahead + 1;
  }
}
