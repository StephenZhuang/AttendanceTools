import initSqlJs, { type Database } from 'sql.js'

// 表结构事实源：docs/data-model.md（schema v1）
const SCHEMA = `
CREATE TABLE IF NOT EXISTS alliance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS season (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alliance_id INTEGER NOT NULL REFERENCES alliance(id),
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES season(id),
  name TEXT NOT NULL,
  time TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alliance_id INTEGER NOT NULL REFERENCES alliance(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  merged_into_id INTEGER REFERENCES member(id),
  created_at TEXT NOT NULL,
  UNIQUE(alliance_id, name)
);
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES season(id),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  ignored TEXT NOT NULL DEFAULT '[]',
  deleted INTEGER NOT NULL DEFAULT 0,
  merge_group_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS upload (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id),
  filename TEXT NOT NULL,
  file_time TEXT NOT NULL,
  raw_csv TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  upload_id INTEGER NOT NULL REFERENCES upload(id),
  member_id INTEGER NOT NULL REFERENCES member(id),
  name TEXT NOT NULL,
  alliance_rank INTEGER NOT NULL,
  server_rank INTEGER NOT NULL,
  contribution_week INTEGER NOT NULL,
  merit_week INTEGER NOT NULL,
  assist_week INTEGER NOT NULL,
  donation_week INTEGER NOT NULL,
  contribution_total INTEGER NOT NULL,
  merit_total INTEGER NOT NULL,
  assist_total INTEGER NOT NULL,
  donation_total INTEGER NOT NULL,
  power INTEGER NOT NULL,
  region TEXT NOT NULL,
  faction TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

export async function openDb(wasmBinary: Uint8Array, existing?: Uint8Array): Promise<Database> {
  const SQL = await initSqlJs({ wasmBinary: wasmBinary as unknown as ArrayBuffer })
  const db = existing ? new SQL.Database(existing) : new SQL.Database()
  db.run(SCHEMA)
  // 既有库迁移：旧版 attendance 缺 deleted（软删除标记）/ merge_group_id（考勤合并组），启动时补齐
  const cols = db.exec('PRAGMA table_info(attendance)')
  const hasColumn = (name: string): boolean => cols[0]?.values.some(r => r[1] === name) ?? false
  if (!hasColumn('deleted')) db.run('ALTER TABLE attendance ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
  if (!hasColumn('merge_group_id')) db.run('ALTER TABLE attendance ADD COLUMN merge_group_id INTEGER')
  // sql.js 默认关闭外键约束，须每次连接（含加载既有库）后开启
  db.run('PRAGMA foreign_keys = ON')
  return db
}