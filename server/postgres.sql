CREATE TABLE IF NOT EXISTS projects (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  color VARCHAR(50),
  category VARCHAR(50),
  archived BOOLEAN DEFAULT FALSE,
  tags JSONB
);

CREATE TABLE IF NOT EXISTS columns (
  id VARCHAR(50) PRIMARY KEY,
  project_id VARCHAR(50) REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  color VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS tasks (
  id VARCHAR(50) PRIMARY KEY,
  column_id VARCHAR(50) REFERENCES columns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  tags JSONB,
  assignee JSONB,
  subtasks JSONB,
  cost JSONB,
  time JSONB,
  comments JSONB,
  attachments JSONB
);

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(50) PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  is_admin BOOLEAN DEFAULT FALSE
);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id VARCHAR(50) REFERENCES users(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_date TIMESTAMP;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(10);
ALTER TABLE columns ADD COLUMN IF NOT EXISTS wip_limit INTEGER DEFAULT 0;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW();
ALTER TABLE columns ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW();
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW();

ALTER TABLE projects ADD COLUMN IF NOT EXISTS board_type TEXT NOT NULL DEFAULT 'kanban'
  CHECK (board_type IN ('kanban', 'shopping'));
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS quantity TEXT CHECK (length(quantity) <= 40);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS checked BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION kan_do_create_shopping_column() RETURNS trigger AS $$
BEGIN
  INSERT INTO columns (id, project_id, title) VALUES (NEW.id, NEW.id, 'Items');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS kan_do_shopping_column ON projects;
CREATE TRIGGER kan_do_shopping_column AFTER INSERT ON projects
  FOR EACH ROW WHEN (NEW.board_type = 'shopping') EXECUTE FUNCTION kan_do_create_shopping_column();

CREATE TABLE IF NOT EXISTS home_assistant_tokens (
  board_id VARCHAR(50) PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS conflict_votes (
  id VARCHAR(50) PRIMARY KEY,
  board_id VARCHAR(50) REFERENCES projects(id) ON DELETE CASCADE,
  entity_type VARCHAR(20) NOT NULL,
  entity_id VARCHAR(50) NOT NULL,
  entity_title TEXT,
  initiator_user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
  initiator_username VARCHAR(100),
  fields JSONB NOT NULL DEFAULT '[]',
  votes JSONB NOT NULL DEFAULT '[]',
  deadline TIMESTAMP NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  resolution JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_shares (
  id VARCHAR(50) PRIMARY KEY,
  project_id VARCHAR(50) REFERENCES projects(id) ON DELETE CASCADE,
  user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
  permissions JSONB DEFAULT '{"canEditTasks": false, "canEditSubtasks": false, "canComment": false}',
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(project_id, user_id)
);

CREATE TABLE IF NOT EXISTS stored_uploads (
  filename TEXT PRIMARY KEY,
  board_id VARCHAR(50) REFERENCES projects(id) ON DELETE SET NULL,
  uploader_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY);

-- Register legacy files once from their existing task references.
-- Ambiguous filenames are left inaccessible until reviewed by an operator.
WITH migration AS (
  INSERT INTO app_migrations (name) VALUES ('register_legacy_uploads')
  ON CONFLICT DO NOTHING RETURNING name
), legacy_uploads AS (
  SELECT substring(attachment->>'fileUrl' FROM 10) AS filename,
         min(c.project_id) AS board_id
  FROM migration CROSS JOIN tasks t JOIN columns c ON c.id = t.column_id
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(t.attachments) = 'array' THEN t.attachments ELSE '[]'::jsonb END
  ) AS attachment
  WHERE attachment->>'fileUrl' ~ '^/uploads/[A-Za-z0-9._-]+$'
  GROUP BY 1 HAVING count(DISTINCT c.project_id) = 1
)
INSERT INTO stored_uploads (filename, board_id)
  SELECT filename, board_id FROM legacy_uploads ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS activity_log (
  id VARCHAR(50) PRIMARY KEY,
  user_id VARCHAR(50),
  user_name VARCHAR(100),
  project_id VARCHAR(50),
  action VARCHAR(100),
  entity_type VARCHAR(50),
  entity_id VARCHAR(50),
  description TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);
