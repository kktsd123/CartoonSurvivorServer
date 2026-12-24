import type { SaveData } from '../domain/gameRules.js';

export interface UserRecord {
  id: number;
  openid: string;
  nickname: string | null;
  avatarUrl: string | null;
  createdAt: number;
  lastLoginAt: number;
}

export interface PlayerStats {
  userId: number;
  totalKills: number;
  totalRuns: number;
  /** 已通关的最高关卡，0 表示从未通关 */
  bestClearStage: number;
  /** 最高通关关卡的最快通关秒数 */
  bestClearSeconds: number | null;
}

export interface RunRecord {
  id: string;
  userId: number;
  stageIndex: number;
  startedAt: number;
  finishedAt: number | null;
  victory: boolean;
  elapsedSeconds: number;
  kills: number;
  collectedGold: number;
  clearGold: number;
  totalGold: number;
  reviveUsed: boolean;
  doubleClaimed: boolean;
  flags: string;
}

export interface RunResult {
  finishedAt: number;
  victory: boolean;
  elapsedSeconds: number;
  kills: number;
  collectedGold: number;
  clearGold: number;
  totalGold: number;
  flags: string;
}

export interface AdLogInput {
  userId: number;
  placement: string;
  runId: string | null;
  granted: boolean;
  reason: string;
  bonusGold: number;
  createdAt: number;
}

export interface LeaderboardRow {
  userId: number;
  nickname: string | null;
  avatarUrl: string | null;
  unlockedStage: number;
  totalKills: number;
  bestClearSeconds: number | null;
}

/**
 * 数据访问抽象。当前实现为 SQLite（同步 API）。
 * 切换 PostgreSQL / MySQL 时实现同名接口即可；若驱动为异步，需要把接口与 Service 一起改为 Promise。
 */
export interface GameRepository {
  /** 在一个事务内执行 fn，抛错即回滚 */
  transaction<T>(fn: () => T): T;
  close(): void;

  getUserById(id: number): UserRecord | undefined;
  getUserByOpenid(openid: string): UserRecord | undefined;
  upsertUser(openid: string, nickname: string | null, avatarUrl: string | null, now: number): UserRecord;

  getSave(userId: number): SaveData | undefined;
  insertSave(userId: number, save: SaveData, now: number): void;
  /** 乐观锁更新：仅当数据库中 version === expectedVersion 时写入 */
  updateSave(userId: number, save: SaveData, expectedVersion: number, now: number): boolean;

  getStats(userId: number): PlayerStats | undefined;
  ensureStats(userId: number, now: number): void;
  updateStats(stats: PlayerStats, now: number): void;

  insertRun(run: { id: string; userId: number; stageIndex: number; startedAt: number }): void;
  getRun(id: string): RunRecord | undefined;
  /** 仅当未结算时写入结算结果 */
  finishRun(id: string, result: RunResult): boolean;
  markRunReviveUsed(id: string): boolean;
  markRunDoubleClaimed(id: string): boolean;

  insertAdLog(log: AdLogInput): void;

  listLeaderboard(limit: number): LeaderboardRow[];
  getLeaderboardRow(userId: number): LeaderboardRow | undefined;
  getRank(userId: number): number;
}
