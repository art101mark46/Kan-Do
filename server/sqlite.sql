CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  is_admin INTEGER DEFAULT FALSE CHECK (is_admin IN (0, 1))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  category TEXT,
  archived INTEGER DEFAULT FALSE CHECK (archived IN (0, 1)),
  tags TEXT,
  owner_id TEXT REFERENCES users(id),
  updated_at TEXT DEFAULT (now())
);

CREATE TABLE IF NOT EXISTS columns (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  color TEXT,
  wip_limit INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (now())
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY NOT NULL,
  column_id TEXT REFERENCES columns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  tags TEXT,
  assignee TEXT,
  subtasks TEXT,
  cost TEXT,
  time TEXT,
  comments TEXT,
  attachments TEXT,
  due_date TEXT,
  priority TEXT,
  updated_at TEXT DEFAULT (now())
);

CREATE TABLE IF NOT EXISTS home_assistant_tokens (
  board_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS conflict_votes (
  id TEXT PRIMARY KEY NOT NULL,
  board_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  entity_title TEXT,
  initiator_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  initiator_username TEXT,
  fields TEXT NOT NULL DEFAULT '[]',
  votes TEXT NOT NULL DEFAULT '[]',
  deadline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  resolution TEXT,
  created_at TEXT DEFAULT (now())
);

CREATE TABLE IF NOT EXISTS project_shares (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  permissions TEXT DEFAULT '{"canEditTasks": false, "canEditSubtasks": false, "canComment": false}',
  created_at TEXT DEFAULT (now()),
  UNIQUE(project_id, user_id)
);

CREATE TABLE IF NOT EXISTS stored_uploads (
  filename TEXT PRIMARY KEY NOT NULL,
  board_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT,
  user_name TEXT,
  project_id TEXT,
  action TEXT,
  entity_type TEXT,
  entity_id TEXT,
  description TEXT,
  created_at TEXT DEFAULT (now())
);

CREATE INDEX IF NOT EXISTS columns_by_project ON columns(project_id);
CREATE INDEX IF NOT EXISTS tasks_by_column ON tasks(column_id);
CREATE INDEX IF NOT EXISTS shares_by_user ON project_shares(user_id);
CREATE INDEX IF NOT EXISTS conflicts_by_board ON conflict_votes(board_id, status);
CREATE INDEX IF NOT EXISTS activity_by_project ON activity_log(project_id, created_at);
