const fs = require('node:fs');
const path = require('node:path');

const jsonColumns = new Set([
  'tags', 'assignee', 'subtasks', 'cost', 'time', 'comments', 'attachments',
  'permissions', 'fields', 'votes', 'resolution',
]);
const booleanColumns = new Set(['archived', 'is_admin', 'attached', 'checked']);

function sqliteRow(row) {
  return Object.fromEntries(Object.entries(row).map(([name, value]) => {
    if (value === null) return [name, null];
    if (jsonColumns.has(name)) return [name, JSON.parse(value)];
    if (booleanColumns.has(name)) return [name, Boolean(value)];
    return [name, value];
  }));
}

function sqliteParameter(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return JSON.stringify(value);
  return value;
}

function sqlitePool(clientDirectory) {
  const filename = path.resolve(process.env.SQLITE_PATH || './data/kan-do.sqlite');
  let connection;

  function open() {
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const canonicalFile = path.join(fs.realpathSync(path.dirname(filename)), path.basename(filename));
    const canonicalClient = fs.existsSync(clientDirectory) ? fs.realpathSync(clientDirectory) : clientDirectory;
    const relative = path.relative(canonicalClient, canonicalFile);
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw new Error('SQLITE_PATH must be outside the frontend directory.');
    }
    // Create new databases with restricted permissions and refuse symlinks.
    fs.closeSync(fs.openSync(canonicalFile, fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_NOFOLLOW, 0o600));
    const db = new DatabaseSync(canonicalFile, { enableForeignKeyConstraints: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
      db.function('now', () => new Date().toISOString());
      db.function('lower', { deterministic: true }, (value) => value === null ? null : value.toLowerCase());
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  return {
    validateConfiguration() {},
    async initialize() {
      connection ??= open();
      connection.exec('BEGIN IMMEDIATE');
      try {
        connection.exec(fs.readFileSync(path.join(__dirname, 'sqlite.sql'), 'utf8'));
        const migrations = [
          ['projects', 'board_type', "TEXT NOT NULL DEFAULT 'kanban' CHECK (board_type IN ('kanban', 'shopping'))"],
          ['tasks', 'quantity', 'TEXT CHECK (length(quantity) <= 40)'],
          ['tasks', 'checked', 'INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1))'],
        ];
        for (const [table, column, definition] of migrations) {
          const columns = connection.prepare(`PRAGMA table_info(${table})`).all();
          if (!columns.some(({ name }) => name === column)) {
            connection.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
          }
        }
        connection.exec(`
          CREATE TRIGGER IF NOT EXISTS kan_do_shopping_column AFTER INSERT ON projects
          WHEN NEW.board_type = 'shopping' BEGIN
            INSERT INTO columns (id, project_id, title) VALUES (NEW.id, NEW.id, 'Items');
          END;
        `);
        connection.exec('COMMIT');
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
    async query(sql, parameters = []) {
      const statement = connection.prepare(sql);
      const bindings = Object.fromEntries(parameters.map((value, index) => [`$${index + 1}`, sqliteParameter(value)]));
      if (statement.columns().length > 0) {
        const rows = statement.all(bindings).map(sqliteRow);
        return { rows, rowCount: rows.length };
      }
      const { changes } = statement.run(bindings);
      return { rows: [], rowCount: changes };
    },
    async end() {
      connection?.close();
      connection = undefined;
    },
  };
}

function createDatabase(clientDirectory) {
  const databaseType = process.env.DB_TYPE ?? 'postgres';
  if (databaseType === 'sqlite') {
    return {
      databaseType,
      pool: sqlitePool(clientDirectory),
      listParameter: 'IN (SELECT value FROM json_each($1))',
      usernameMatch: 'LOWER(username) LIKE LOWER($1)',
      attachmentMatch: `EXISTS (
        SELECT 1 FROM json_each(t.attachments) AS attachment
        WHERE attachment.type = 'object' AND (t.attachments -> attachment.fullkey ->> 'fileUrl') = $2
      )`,
    };
  }
  if (databaseType !== 'postgres') throw new Error('DB_TYPE must be postgres or sqlite.');

  const { Pool } = require('pg');
  const { DATABASE_URL, DB_USER, DB_PASSWORD, DB_HOST, DB_NAME, DB_PORT } = process.env;
  const pool = new Pool(DATABASE_URL ? { connectionString: DATABASE_URL } : {
    user: DB_USER, password: DB_PASSWORD, host: DB_HOST, database: DB_NAME, port: Number(DB_PORT || 5432),
  });
  pool.validateConfiguration = () => {
    if (!DATABASE_URL && !(DB_USER && DB_PASSWORD && DB_HOST && DB_NAME)) {
      throw new Error('Set DATABASE_URL or all of DB_USER, DB_PASSWORD, DB_HOST and DB_NAME.');
    }
  };
  pool.initialize = async () => {
    await pool.query(fs.readFileSync(path.join(__dirname, 'postgres.sql'), 'utf8'));
  };

  return {
    databaseType,
    pool,
    listParameter: '= ANY($1::varchar[])',
    usernameMatch: 'username ILIKE $1',
    attachmentMatch: "t.attachments @> jsonb_build_array(jsonb_build_object('fileUrl', $2::text))",
  };
}

module.exports = { createDatabase };
