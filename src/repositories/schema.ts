import type Database from 'better-sqlite3';

const EXTRA_COLS: readonly [string, string, string][] = [
  ...(['talent_magnet', 'talent_radar', 'talent_dash_mine', 'talent_airdrop'] as const).map(
    (c): [string, string, string] => [c, `INTEGER NOT NULL DEFAULT 0 CHECK (${c} BETWEEN 0 AND 5)`, '0'],
  ),
  ['owned_weapons', "TEXT NOT NULL DEFAULT '[0]'", "'[0]'"],
  ['equipped_weapon', 'INTEGER NOT NULL DEFAULT 0 CHECK (equipped_weapon BETWEEN 0 AND 3)', '0'],
  ['owned_skills', "TEXT NOT NULL DEFAULT '[0]'", "'[0]'"],
  ['equipped_skill', 'INTEGER NOT NULL DEFAULT 0 CHECK (equipped_skill BETWEEN 0 AND 3)', '0'],
  ['skill_levels', "TEXT NOT NULL DEFAULT '[1,0,0,0]'", "'[1,0,0,0]'"],
  ['first_run_trial_done', 'INTEGER NOT NULL DEFAULT 0 CHECK (first_run_trial_done IN (0, 1))', '0'],
];
const BASE_COLS = ['user_id', 'unlocked_stage', 'gold', 'talent_attack', 'talent_max_hp', 'talent_move_speed', 'talent_gold_gain'];

const SAVES_SQL = `
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  unlocked_stage INTEGER NOT NULL DEFAULT 1 CHECK (unlocked_stage BETWEEN 1 AND 5),
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  talent_attack INTEGER NOT NULL DEFAULT 0 CHECK (talent_attack BETWEEN 0 AND 10),
  talent_max_hp INTEGER NOT NULL DEFAULT 0 CHECK (talent_max_hp BETWEEN 0 AND 10),
  talent_move_speed INTEGER NOT NULL DEFAULT 0 CHECK (talent_move_speed BETWEEN 0 AND 5),
  talent_gold_gain INTEGER NOT NULL DEFAULT 0 CHECK (talent_gold_gain BETWEEN 0 AND 5),
  ${EXTRA_COLS.map(([n, def]) => `${n} ${def}`).join(',\n  ')},
  version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL`;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, openid TEXT NOT NULL UNIQUE,
  nickname TEXT, avatar_url TEXT, created_at INTEGER NOT NULL, last_login_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS saves (${SAVES_SQL});
CREATE TABLE IF NOT EXISTS player_stats (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_kills INTEGER NOT NULL DEFAULT 0, total_runs INTEGER NOT NULL DEFAULT 0,
  best_clear_stage INTEGER NOT NULL DEFAULT 0, best_clear_seconds INTEGER, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage_index INTEGER NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
  victory INTEGER NOT NULL DEFAULT 0, elapsed_seconds INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0, collected_gold INTEGER NOT NULL DEFAULT 0, clear_gold INTEGER NOT NULL DEFAULT 0,
  total_gold INTEGER NOT NULL DEFAULT 0, revive_used INTEGER NOT NULL DEFAULT 0, double_claimed INTEGER NOT NULL DEFAULT 0, flags TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, started_at);
CREATE TABLE IF NOT EXISTS ad_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  placement TEXT NOT NULL, run_id TEXT, granted INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', bonus_gold INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ad_logs_time ON ad_logs(created_at, placement);
CREATE INDEX IF NOT EXISTS idx_ad_logs_user ON ad_logs(user_id, created_at);`;

export function migrateSchema(db: Database.Database): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'saves'").get() as { sql: string } | undefined;
  if (!row) return;
  const cols = new Set((db.pragma('table_info(saves)') as Array<{ name: string }>).map((c) => c.name));
  if (/BETWEEN\s+1\s+AND\s+3/i.test(row.sql)) {
    const names = [...BASE_COLS, ...EXTRA_COLS.map(([n]) => n), 'version', 'updated_at'];
    const exprs = [...BASE_COLS, ...EXTRA_COLS.map(([n, , fb]) => (cols.has(n) ? n : fb)), 'version', 'updated_at'];
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`CREATE TABLE saves_migrated (${SAVES_SQL});`);
        db.exec(`INSERT INTO saves_migrated (${names.join(', ')}) SELECT ${exprs.join(', ')} FROM saves;`);
        db.exec('DROP TABLE saves; ALTER TABLE saves_migrated RENAME TO saves;');
      }).immediate();
    } finally {
      db.pragma('foreign_keys = ON');
    }
    return;
  }
  for (const [name, def] of EXTRA_COLS) {
    if (!cols.has(name)) db.exec(`ALTER TABLE saves ADD COLUMN ${name} ${def};`);
  }
}
