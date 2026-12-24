import type Database from 'better-sqlite3';

const SAVES_COLUMNS_SQL = `
  user_id              INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  unlocked_stage       INTEGER NOT NULL DEFAULT 1 CHECK (unlocked_stage BETWEEN 1 AND 5),
  gold                 INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  talent_attack        INTEGER NOT NULL DEFAULT 0 CHECK (talent_attack BETWEEN 0 AND 10),
  talent_max_hp        INTEGER NOT NULL DEFAULT 0 CHECK (talent_max_hp BETWEEN 0 AND 10),
  talent_move_speed    INTEGER NOT NULL DEFAULT 0 CHECK (talent_move_speed BETWEEN 0 AND 5),
  talent_gold_gain     INTEGER NOT NULL DEFAULT 0 CHECK (talent_gold_gain BETWEEN 0 AND 5),
  talent_magnet        INTEGER NOT NULL DEFAULT 0 CHECK (talent_magnet BETWEEN 0 AND 5),
  talent_radar         INTEGER NOT NULL DEFAULT 0 CHECK (talent_radar BETWEEN 0 AND 5),
  talent_dash_mine     INTEGER NOT NULL DEFAULT 0 CHECK (talent_dash_mine BETWEEN 0 AND 5),
  talent_airdrop       INTEGER NOT NULL DEFAULT 0 CHECK (talent_airdrop BETWEEN 0 AND 5),
  owned_weapons        TEXT    NOT NULL DEFAULT '[0]',
  equipped_weapon      INTEGER NOT NULL DEFAULT 0 CHECK (equipped_weapon BETWEEN 0 AND 3),
  owned_skills         TEXT    NOT NULL DEFAULT '[0]',
  equipped_skill       INTEGER NOT NULL DEFAULT 0 CHECK (equipped_skill BETWEEN 0 AND 3),
  skill_levels         TEXT    NOT NULL DEFAULT '[1,0,0,0]',
  first_run_trial_done INTEGER NOT NULL DEFAULT 0 CHECK (first_run_trial_done IN (0, 1)),
  version              INTEGER NOT NULL DEFAULT 1,
  updated_at           INTEGER NOT NULL
`;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  openid        TEXT    NOT NULL UNIQUE,
  nickname      TEXT,
  avatar_url    TEXT,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saves (${SAVES_COLUMNS_SQL});

CREATE TABLE IF NOT EXISTS player_stats (
  user_id            INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_kills        INTEGER NOT NULL DEFAULT 0,
  total_runs         INTEGER NOT NULL DEFAULT 0,
  best_clear_stage   INTEGER NOT NULL DEFAULT 0,
  best_clear_seconds INTEGER,
  updated_at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id              TEXT    PRIMARY KEY,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage_index     INTEGER NOT NULL,
  started_at      INTEGER NOT NULL,
  finished_at     INTEGER,
  victory         INTEGER NOT NULL DEFAULT 0,
  elapsed_seconds INTEGER NOT NULL DEFAULT 0,
  kills           INTEGER NOT NULL DEFAULT 0,
  collected_gold  INTEGER NOT NULL DEFAULT 0,
  clear_gold      INTEGER NOT NULL DEFAULT 0,
  total_gold      INTEGER NOT NULL DEFAULT 0,
  revive_used     INTEGER NOT NULL DEFAULT 0,
  double_claimed  INTEGER NOT NULL DEFAULT 0,
  flags           TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, started_at);

CREATE TABLE IF NOT EXISTS ad_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  placement  TEXT    NOT NULL,
  run_id     TEXT,
  granted    INTEGER NOT NULL,
  reason     TEXT    NOT NULL DEFAULT '',
  bonus_gold INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ad_logs_time ON ad_logs(created_at, placement);
CREATE INDEX IF NOT EXISTS idx_ad_logs_user ON ad_logs(user_id, created_at);
`;

const EXTRA_SAVE_COLUMNS = [
  { name: 'talent_magnet', def: 'talent_magnet INTEGER NOT NULL DEFAULT 0 CHECK (talent_magnet BETWEEN 0 AND 5)', fallback: '0' },
  { name: 'talent_radar', def: 'talent_radar INTEGER NOT NULL DEFAULT 0 CHECK (talent_radar BETWEEN 0 AND 5)', fallback: '0' },
  { name: 'talent_dash_mine', def: 'talent_dash_mine INTEGER NOT NULL DEFAULT 0 CHECK (talent_dash_mine BETWEEN 0 AND 5)', fallback: '0' },
  { name: 'talent_airdrop', def: 'talent_airdrop INTEGER NOT NULL DEFAULT 0 CHECK (talent_airdrop BETWEEN 0 AND 5)', fallback: '0' },
  { name: 'owned_weapons', def: "owned_weapons TEXT NOT NULL DEFAULT '[0]'", fallback: "'[0]'" },
  { name: 'equipped_weapon', def: 'equipped_weapon INTEGER NOT NULL DEFAULT 0 CHECK (equipped_weapon BETWEEN 0 AND 3)', fallback: '0' },
  { name: 'owned_skills', def: "owned_skills TEXT NOT NULL DEFAULT '[0]'", fallback: "'[0]'" },
  { name: 'equipped_skill', def: 'equipped_skill INTEGER NOT NULL DEFAULT 0 CHECK (equipped_skill BETWEEN 0 AND 3)', fallback: '0' },
  { name: 'skill_levels', def: "skill_levels TEXT NOT NULL DEFAULT '[1,0,0,0]'", fallback: "'[1,0,0,0]'" },
  { name: 'first_run_trial_done', def: 'first_run_trial_done INTEGER NOT NULL DEFAULT 0 CHECK (first_run_trial_done IN (0, 1))', fallback: '0' },
] as const;

/** 安全迁移旧版 saves 表：补齐 8 天赋/4 武器字段，并放开 unlocked_stage 1..5 约束 */
export function migrateSchema(db: Database.Database): void {
  const tableRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'saves'").get() as
    | { sql: string }
    | undefined;
  if (!tableRow) return;

  const cols = new Set((db.pragma('table_info(saves)') as Array<{ name: string }>).map((c) => c.name));
  const needsRebuild = /BETWEEN\s+1\s+AND\s+3/i.test(tableRow.sql);

  if (needsRebuild) {
    const colExpr = (name: string, fallback: string) => (cols.has(name) ? name : fallback);
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`CREATE TABLE saves_migrated (${SAVES_COLUMNS_SQL});`);
        db.exec(`
          INSERT INTO saves_migrated (
            user_id, unlocked_stage, gold,
            talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain,
            talent_magnet, talent_radar, talent_dash_mine, talent_airdrop,
            owned_weapons, equipped_weapon, owned_skills, equipped_skill, skill_levels, first_run_trial_done,
            version, updated_at
          )
          SELECT
            user_id, unlocked_stage, gold,
            talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain,
            ${colExpr('talent_magnet', '0')},
            ${colExpr('talent_radar', '0')},
            ${colExpr('talent_dash_mine', '0')},
            ${colExpr('talent_airdrop', '0')},
            ${colExpr('owned_weapons', "'[0]'")},
            ${colExpr('equipped_weapon', '0')},
            ${colExpr('owned_skills', "'[0]'")},
            ${colExpr('equipped_skill', '0')},
            ${colExpr('skill_levels', "'[1,0,0,0]'")},
            ${colExpr('first_run_trial_done', '0')},
            version, updated_at
          FROM saves;
        `);
        db.exec('DROP TABLE saves;');
        db.exec('ALTER TABLE saves_migrated RENAME TO saves;');
      }).immediate();
    } finally {
      db.pragma('foreign_keys = ON');
    }
    return;
  }

  for (const col of EXTRA_SAVE_COLUMNS) {
    if (!cols.has(col.name)) {
      db.exec(`ALTER TABLE saves ADD COLUMN ${col.def};`);
    }
  }
}
