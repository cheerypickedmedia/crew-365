CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, tz TEXT NOT NULL DEFAULT 'UTC',
  -- Hevy is optional. hevy_id stays after disconnecting, so the same person can connect again.
  hevy_id TEXT UNIQUE, connected INTEGER NOT NULL DEFAULT 0, link_hash TEXT UNIQUE,
  nudges_on INTEGER NOT NULL DEFAULT 1, remind_on INTEGER NOT NULL DEFAULT 1, picture_on INTEGER NOT NULL DEFAULT 0,
  cursor TEXT, dirty INTEGER NOT NULL DEFAULT 0, tick_day TEXT, tried INTEGER NOT NULL DEFAULT 0,
  reminded TEXT, pictured TEXT, routine_id TEXT, routine_hash TEXT, problem TEXT
);
CREATE TABLE tokens (
  user_id TEXT PRIMARY KEY, access TEXT NOT NULL, refresh TEXT NOT NULL, expires INTEGER NOT NULL, lock_until INTEGER NOT NULL DEFAULT 0
);
-- home recognises the copy of a sign-in that goes with the app onto a phone's Home Screen.
CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL, home TEXT UNIQUE);
CREATE TABLE challenges (
  user_id TEXT PRIMARY KEY, start TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'easy'
);
-- What someone does each day, from that date on. A change adds a row, so earlier days keep what applied then.
CREATE TABLE plans (
  user_id TEXT NOT NULL, date TEXT NOT NULL, push INTEGER NOT NULL, squat INTEGER NOT NULL, mode TEXT NOT NULL, per_day INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);
CREATE TABLE groups (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, start TEXT NOT NULL, owner TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'easy');
CREATE TABLE members (user_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, joined TEXT NOT NULL, share INTEGER NOT NULL DEFAULT 1,
  -- An administrator may change the challenge and the group's name, like the starter (groups.owner).
  admin INTEGER NOT NULL DEFAULT 0);
CREATE INDEX members_group ON members (group_id);
-- Reps logged here (here = 1) and in Hevy (here = 0). Only the counts are kept from a Hevy workout.
-- For reps logged here: send = 1 while a copy still has to reach Hevy, and hevy_id is that copy.
CREATE TABLE workouts (
  user_id TEXT NOT NULL, id TEXT NOT NULL, date TEXT NOT NULL, logged TEXT NOT NULL, ended TEXT NOT NULL,
  push INTEGER NOT NULL, squat INTEGER NOT NULL, here INTEGER NOT NULL DEFAULT 0, began TEXT, hevy_id TEXT,
  send INTEGER NOT NULL DEFAULT 0, private INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, lease INTEGER NOT NULL DEFAULT 0,
  -- Set when someone unticks an exercise whose reps are in Hevy. The reps are kept but don't count.
  no_push INTEGER NOT NULL DEFAULT 0, no_squat INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
-- The timer looks for unsent copies every 15 minutes, without reading everyone's whole year.
CREATE INDEX workouts_unsent ON workouts (user_id) WHERE send = 1;
CREATE TABLE nudges (from_id TEXT NOT NULL, to_id TEXT NOT NULL, date TEXT NOT NULL, PRIMARY KEY (from_id, to_id, date));
CREATE TABLE subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL);
CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
