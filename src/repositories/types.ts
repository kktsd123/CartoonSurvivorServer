import type { SaveData } from '../domain/gameRules.js';

export interface UserRecord {
  id: number; openid: string; nickname: string | null; avatarUrl: string | null; createdAt: number; lastLoginAt: number;
}
export interface PlayerStats {
  userId: number; totalKills: number; totalRuns: number; bestClearStage: number; bestClearSeconds: number | null;
}
export interface RunResult {
  finishedAt: number; victory: boolean; elapsedSeconds: number; kills: number;
  collectedGold: number; clearGold: number; totalGold: number; flags: string;
}
export interface RunRecord extends Omit<RunResult, 'finishedAt'> {
  id: string; userId: number; stageIndex: number; startedAt: number;
  finishedAt: number | null; reviveUsed: boolean; doubleClaimed: boolean;
}
export interface AdLogInput {
  userId: number; placement: string; runId: string | null; granted: boolean; reason: string; bonusGold: number; createdAt: number;
}
export interface LeaderboardRow {
  userId: number; nickname: string | null; avatarUrl: string | null;
  unlockedStage: number; totalKills: number; bestClearSeconds: number | null;
}

export interface GameRepository {
  transaction<T>(fn: () => T): T;
  close(): void;
  getUserById(id: number): UserRecord | undefined;
  getUserByOpenid(openid: string): UserRecord | undefined;
  upsertUser(openid: string, nickname: string | null, avatarUrl: string | null, now: number): UserRecord;
  getSave(userId: number): SaveData | undefined;
  insertSave(userId: number, save: SaveData, now: number): void;
  updateSave(userId: number, save: SaveData, expectedVersion: number, now: number): boolean;
  getStats(userId: number): PlayerStats | undefined;
  ensureStats(userId: number, now: number): void;
  updateStats(stats: PlayerStats, now: number): void;
  insertRun(run: { id: string; userId: number; stageIndex: number; startedAt: number }): void;
  getRun(id: string): RunRecord | undefined;
  finishRun(id: string, result: RunResult): boolean;
  markRunReviveUsed(id: string): boolean;
  markRunDoubleClaimed(id: string): boolean;
  insertAdLog(log: AdLogInput): void;
  listLeaderboard(limit: number): LeaderboardRow[];
  getLeaderboardRow(userId: number): LeaderboardRow | undefined;
  getRank(userId: number): number;
}
