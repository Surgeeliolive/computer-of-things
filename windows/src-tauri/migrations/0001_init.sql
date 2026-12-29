-- Computer of Things: initial schema (migration 0001)
--
-- This file runs in two places, so keep it portable SQLite:
--   * Desktop app: tauri-plugin-sql (sqlx + SQLite), registered in src-tauri/src/lib.rs
--   * Browser preview: sql.js, loaded by src/lib/db/browserDriver.ts
--
-- Conventions
--   * `day` columns hold the learner's LOCAL calendar date as 'YYYY-MM-DD'
--     (the daily-moves reset and streaks follow the learner's midnight, not UTC).
--   * Timestamps are UTC text from datetime('now').
--   * Booleans are INTEGER 0/1.

CREATE TABLE IF NOT EXISTS users (
  id                  INTEGER PRIMARY KEY,
  display_name        TEXT    NOT NULL DEFAULT 'Student',
  active_track        TEXT    CHECK (active_track IN ('cce', 'cs', 'it')),
  pace                TEXT    NOT NULL DEFAULT 'standard' CHECK (pace IN ('fast', 'standard', 'relaxed')),
  tier                TEXT    NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'pro')),
  license_key         TEXT,
  license_holder      TEXT,
  license_expires_at  TEXT,
  total_xp            INTEGER NOT NULL DEFAULT 0,
  onboarded           INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Seeded from the curriculum JSON (src/data/curriculum/*.json) on startup.
CREATE TABLE IF NOT EXISTS rooms (
  id           TEXT    PRIMARY KEY,
  track        TEXT    NOT NULL CHECK (track IN ('cce', 'cs', 'it', 'common')),
  phase        INTEGER NOT NULL,
  module_id    TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  difficulty   TEXT    NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard', 'Insane')),
  kind         TEXT    NOT NULL DEFAULT 'walkthrough' CHECK (kind IN ('walkthrough', 'challenge', 'capstone')),
  est_minutes  INTEGER NOT NULL,
  xp_reward    INTEGER NOT NULL,
  tier         TEXT    NOT NULL DEFAULT 'pro' CHECK (tier IN ('free', 'pro')),
  playable     INTEGER NOT NULL DEFAULT 0,
  sort_order   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_track ON rooms (track, sort_order);

CREATE TABLE IF NOT EXISTS room_progress (
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  room_id       TEXT    NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  started_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  completed_at  TEXT,
  PRIMARY KEY (user_id, room_id)
);

-- Tasks unlock automatically when the previous task is finished ('auto');
-- skipping ahead spends a move ('move').
CREATE TABLE IF NOT EXISTS task_unlocks (
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  room_id      TEXT    NOT NULL,
  task_id      TEXT    NOT NULL,
  method       TEXT    NOT NULL DEFAULT 'auto' CHECK (method IN ('auto', 'move')),
  unlocked_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, room_id, task_id)
);

-- Question-level progress: one row per question the learner has touched.
CREATE TABLE IF NOT EXISTS progress (
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  room_id      TEXT    NOT NULL,
  task_id      TEXT    NOT NULL,
  question_id  TEXT    NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  hints_used   INTEGER NOT NULL DEFAULT 0,
  solved       INTEGER NOT NULL DEFAULT 0,
  xp_awarded   INTEGER NOT NULL DEFAULT 0,
  answer       TEXT,                          -- the learner's own accepted answer, for review
  solved_at    TEXT,
  PRIMARY KEY (user_id, room_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_room ON progress (user_id, room_id);

-- Daily energy ("5 Moves"): one counter row per learner per local day.
-- A new day simply has no row yet, which is the automatic midnight reset.
CREATE TABLE IF NOT EXISTS daily_moves (
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  moves_used  INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, day)
);

-- Ledger of move-costing actions. Also makes "once per room per day" actions idempotent.
CREATE TABLE IF NOT EXISTS move_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  action      TEXT    NOT NULL CHECK (action IN ('submit_answer', 'unlock_task', 'launch_lab')),
  ref         TEXT    NOT NULL,
  cost        INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_move_events_day ON move_events (user_id, day, action, ref);

CREATE TABLE IF NOT EXISTS streaks (
  user_id          INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  current_streak   INTEGER NOT NULL DEFAULT 0,
  longest_streak   INTEGER NOT NULL DEFAULT 0,
  last_active_day  TEXT
);

-- Powers the streak calendar on the dashboard.
CREATE TABLE IF NOT EXISTS activity_days (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  xp_earned  INTEGER NOT NULL DEFAULT 0,
  actions    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS matcher_results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recommended   TEXT    NOT NULL CHECK (recommended IN ('cce', 'cs', 'it')),
  scores_json   TEXT    NOT NULL,
  answers_json  TEXT    NOT NULL,
  taken_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Free tier gets a few LLM tutor messages per day; Pro is unlimited.
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day       TEXT    NOT NULL,
  messages  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- Key/value app settings (AI provider config, curriculum seed version, ...).
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The app is single-learner and local; user 1 always exists.
INSERT OR IGNORE INTO users (id, display_name) VALUES (1, 'Student');
INSERT OR IGNORE INTO streaks (user_id) VALUES (1);
