import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { TACTICAL_SKILL_COUNT, WEAPON_COUNT, normalizeSkillLevels, type SaveData } from '../domain/gameRules.js';
import { SCHEMA_SQL, migrateSchema } from './schema.js';
import type { AdLogInput, GameRepository, LeaderboardRow, PlayerStats, RunRecord, RunResult, UserRecord } from './types.js';

const NO_CLEAR = 2_147_483_647;
const TALENT_COLS = ['talent_attack', 'talent_max_hp', 'talent_move_speed', 'talent_gold_gain', 'talent_magnet', 'talent_radar', 'talent_dash_mine', 'talent_airdrop'] as const;
const SAVE_FIELDS: readonly [string, string][] = [
  ['unlocked_stage', 'unlockedStage'], ['gold', 'gold'],
  ...TALENT_COLS.map((c, i): [string, string] => [c, `t${i}`]),
  ['owned_weapons', 'ownedWeapons'], ['equipped_weapon', 'equippedWeapon'],
  ['owned_skills', 'ownedSkills'], ['equipped_skill', 'equippedSkill'],
  ['skill_levels', 'skillLevels'], ['first_run_trial_done', 'firstRunTrialDone'], ['version', 'version'],
];
const USER_COLS = 'id, openid, nickname, avatar_url AS avatarUrl, created_at AS createdAt, last_login_at AS lastLoginAt';
const LB_SELECT = `SELECT u.id AS userId, u.nickname, u.avatar_url AS avatarUrl, s.unlocked_stage AS unlockedStage,
  st.total_kills AS totalKills, st.best_clear_seconds AS bestClearSeconds
  FROM users u JOIN saves s ON s.user_id = u.id JOIN player_stats st ON st.user_id = u.id`;

type RawSave = {
  unlockedStage: number; gold: number; ownedWeapons: string; equippedWeapon: number;
  ownedSkills: string; equippedSkill: number; skillLevels: string; firstRunTrialDone: number; version: number;
  [k: `t${number}`]: number;
};
type RawRun = Omit<RunRecord, 'victory' | 'reviveUsed' | 'doubleClaimed'> & { victory: number; reviveUsed: number; doubleClaimed: number };

const parseJson = (raw?: string | null) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
function parseOwned(raw: string | null | undefined, maxCount: number): number[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return [0];
  const valid = [...new Set(parsed.filter((v): v is number => Number.isInteger(v) && v >= 0 && v < maxCount))].sort((a, b) => a - b);
  return valid.includes(0) ? valid : [0, ...valid];
}

const saveParams = (userId: number, save: SaveData, now: number) => ({
  userId, unlockedStage: save.unlockedStage, gold: save.gold,
  ...Object.fromEntries(TALENT_COLS.map((_, i) => [`t${i}`, save.talentLevels[i] ?? 0])),
  ownedWeapons: JSON.stringify(save.ownedWeapons), equippedWeapon: save.equippedWeapon,
  ownedSkills: JSON.stringify(save.ownedSkills), equippedSkill: save.equippedSkill,
  skillLevels: JSON.stringify(normalizeSkillLevels(save.ownedSkills, save.skillLevels)),
  firstRunTrialDone: save.firstRunTrialDone ? 1 : 0, version: save.version, now,
});

export class SqliteRepository implements GameRepository {
  private readonly db: Database.Database;
  private readonly stmt;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    this.db = new Database(dbPath);
    for (const p of ['journal_mode = WAL', 'synchronous = NORMAL', 'foreign_keys = ON', 'busy_timeout = 5000']) this.db.pragma(p);
    this.db.exec(SCHEMA_SQL);
    migrateSchema(this.db);

    const db = this.db;
    const cols = SAVE_FIELDS.map(([c]) => c).join(', ');
    const selects = SAVE_FIELDS.map(([c, p]) => (c === p ? c : `${c} AS ${p}`)).join(', ');
    const params = SAVE_FIELDS.map(([, p]) => `@${p}`).join(', ');
    const updates = SAVE_FIELDS.map(([c, p]) => `${c} = @${p}`).join(', ');

    this.stmt = {
      userById: db.prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?`),
      userByOpenid: db.prepare(`SELECT ${USER_COLS} FROM users WHERE openid = ?`),
      upsertUser: db.prepare(`INSERT INTO users (openid, nickname, avatar_url, created_at, last_login_at) VALUES (@openid, @nickname, @avatarUrl, @now, @now)
        ON CONFLICT(openid) DO UPDATE SET nickname = COALESCE(excluded.nickname, users.nickname), avatar_url = COALESCE(excluded.avatar_url, users.avatar_url), last_login_at = excluded.last_login_at
        RETURNING ${USER_COLS}`),
      getSave: db.prepare(`SELECT ${selects} FROM saves WHERE user_id = ?`),
      insertSave: db.prepare(`INSERT OR IGNORE INTO saves (user_id, ${cols}, updated_at) VALUES (@userId, ${params}, @now)`),
      updateSave: db.prepare(`UPDATE saves SET ${updates}, updated_at = @now WHERE user_id = @userId AND version = @expectedVersion`),
      getStats: db.prepare('SELECT user_id AS userId, total_kills AS totalKills, total_runs AS totalRuns, best_clear_stage AS bestClearStage, best_clear_seconds AS bestClearSeconds FROM player_stats WHERE user_id = ?'),
      ensureStats: db.prepare('INSERT OR IGNORE INTO player_stats (user_id, updated_at) VALUES (?, ?)'),
      updateStats: db.prepare('UPDATE player_stats SET total_kills = @totalKills, total_runs = @totalRuns, best_clear_stage = @bestClearStage, best_clear_seconds = @bestClearSeconds, updated_at = @now WHERE user_id = @userId'),
      insertRun: db.prepare('INSERT INTO runs (id, user_id, stage_index, started_at) VALUES (@id, @userId, @stageIndex, @startedAt)'),
      getRun: db.prepare(`SELECT id, user_id AS userId, stage_index AS stageIndex, started_at AS startedAt, finished_at AS finishedAt,
        victory, elapsed_seconds AS elapsedSeconds, kills, collected_gold AS collectedGold, clear_gold AS clearGold,
        total_gold AS totalGold, revive_used AS reviveUsed, double_claimed AS doubleClaimed, flags FROM runs WHERE id = ?`),
      finishRun: db.prepare(`UPDATE runs SET finished_at = @finishedAt, victory = @victory, elapsed_seconds = @elapsedSeconds,
        kills = @kills, collected_gold = @collectedGold, clear_gold = @clearGold, total_gold = @totalGold, flags = @flags
        WHERE id = @id AND finished_at IS NULL`),
      markRevive: db.prepare('UPDATE runs SET revive_used = 1 WHERE id = ? AND revive_used = 0'),
      markDouble: db.prepare('UPDATE runs SET double_claimed = 1 WHERE id = ? AND double_claimed = 0 AND finished_at IS NOT NULL'),
      insertAdLog: db.prepare('INSERT INTO ad_logs (user_id, placement, run_id, granted, reason, bonus_gold, created_at) VALUES (@userId, @placement, @runId, @granted, @reason, @bonusGold, @createdAt)'),
      leaderboard: db.prepare(`${LB_SELECT} ORDER BY s.unlocked_stage DESC, st.total_kills DESC, COALESCE(st.best_clear_seconds, ${NO_CLEAR}) ASC, u.id ASC LIMIT ?`),
      leaderboardRow: db.prepare(`${LB_SELECT} WHERE u.id = ?`),
      rank: db.prepare(`SELECT COUNT(*) AS ahead FROM users u JOIN saves s ON s.user_id = u.id JOIN player_stats st ON st.user_id = u.id
        CROSS JOIN (SELECT s2.unlocked_stage AS us, st2.total_kills AS tk, COALESCE(st2.best_clear_seconds, ${NO_CLEAR}) AS bc FROM saves s2 JOIN player_stats st2 ON st2.user_id = s2.user_id WHERE s2.user_id = @uid) me
        WHERE (s.unlocked_stage, st.total_kills, -COALESCE(st.best_clear_seconds, ${NO_CLEAR}), -u.id) > (me.us, me.tk, -me.bc, -@uid)`),
    };
  }

  transaction<T>(fn: () => T): T { return this.db.transaction(fn).immediate(); }
  close(): void { if (this.db.open) this.db.close(); }
  getUserById = (id: number) => this.stmt.userById.get(id) as UserRecord | undefined;
  getUserByOpenid = (openid: string) => this.stmt.userByOpenid.get(openid) as UserRecord | undefined;
  upsertUser = (openid: string, nickname: string | null, avatarUrl: string | null, now: number) =>
    this.stmt.upsertUser.get({ openid, nickname, avatarUrl, now }) as UserRecord;

  getSave(userId: number): SaveData | undefined {
    const r = this.stmt.getSave.get(userId) as RawSave | undefined;
    if (!r) return undefined;
    const ownedWeapons = parseOwned(r.ownedWeapons, WEAPON_COUNT);
    const ownedSkills = parseOwned(r.ownedSkills, TACTICAL_SKILL_COUNT);
    const levels = parseJson(r.skillLevels);
    return {
      unlockedStage: r.unlockedStage, gold: r.gold, talentLevels: TALENT_COLS.map((_, i) => r[`t${i}`]),
      ownedWeapons, equippedWeapon: ownedWeapons.includes(r.equippedWeapon) ? r.equippedWeapon : 0,
      ownedSkills, equippedSkill: ownedSkills.includes(r.equippedSkill) ? r.equippedSkill : 0,
      skillLevels: normalizeSkillLevels(ownedSkills, Array.isArray(levels) ? levels : undefined),
      firstRunTrialDone: r.firstRunTrialDone === 1, version: r.version,
    };
  }

  insertSave = (userId: number, save: SaveData, now: number) => { this.stmt.insertSave.run(saveParams(userId, save, now)); };
  updateSave = (userId: number, save: SaveData, expectedVersion: number, now: number) => this.stmt.updateSave.run({ ...saveParams(userId, save, now), expectedVersion }).changes === 1;
  getStats = (userId: number) => this.stmt.getStats.get(userId) as PlayerStats | undefined;
  ensureStats = (userId: number, now: number) => { this.stmt.ensureStats.run(userId, now); };
  updateStats = (stats: PlayerStats, now: number) => { this.stmt.updateStats.run({ ...stats, now }); };
  insertRun = (run: { id: string; userId: number; stageIndex: number; startedAt: number }) => { this.stmt.insertRun.run(run); };

  getRun(id: string): RunRecord | undefined {
    const r = this.stmt.getRun.get(id) as RawRun | undefined;
    return r ? { ...r, victory: r.victory === 1, reviveUsed: r.reviveUsed === 1, doubleClaimed: r.doubleClaimed === 1 } : undefined;
  }

  finishRun = (id: string, r: RunResult) => this.stmt.finishRun.run({ ...r, id, victory: r.victory ? 1 : 0 }).changes === 1;
  markRunReviveUsed = (id: string) => this.stmt.markRevive.run(id).changes === 1;
  markRunDoubleClaimed = (id: string) => this.stmt.markDouble.run(id).changes === 1;
  insertAdLog = (log: AdLogInput) => { this.stmt.insertAdLog.run({ ...log, granted: log.granted ? 1 : 0 }); };
  listLeaderboard = (limit: number) => this.stmt.leaderboard.all(limit) as LeaderboardRow[];
  getLeaderboardRow = (userId: number) => this.stmt.leaderboardRow.get(userId) as LeaderboardRow | undefined;
  getRank = (userId: number) => (this.stmt.rank.get({ uid: userId }) as { ahead: number }).ahead + 1;
}
