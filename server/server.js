const express = require('express');
const { createDatabase } = require('./database');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');

const app = express();

// All configuration is supplied by the container environment. No .env file is read.
const { JWT_SECRET } = process.env;
const PORT = process.env.PORT || 5000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const CLIENT_DIST = process.env.CLIENT_DIST || '../dist';

const resolvedUploadDir = path.resolve(UPLOAD_DIR);
const resolvedClientDist = path.resolve(CLIENT_DIST);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.disable('x-powered-by');
if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN }));
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json());
app.use(express.static(path.resolve(CLIENT_DIST)));


const { pool, databaseType, listParameter, usernameMatch, attachmentMatch } = createDatabase(resolvedClientDist);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, resolvedUploadDir),
  filename: (_req, file, callback) => {
    const originalName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueName = `${randomUUID()}-${originalName.slice(-180)}`;
    callback(null, uniqueName);
  },
});
const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
});

const jsonValue = (value) => {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
};

const jsonValueForUpdate = (value) => {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value);
};

const hasOwn = (object, property) => Object.prototype.hasOwnProperty.call(object, property);

const buildUpdates = (body, fieldMap, jsonFields = new Set()) => {
  const updates = [];
  const values = [];

  Object.entries(fieldMap).forEach(([bodyField, column]) => {
    if (!hasOwn(body, bodyField)) return;
    updates.push(`${column} = $${values.length + 1}`);
    values.push(jsonFields.has(bodyField) ? jsonValueForUpdate(body[bodyField]) : body[bodyField]);
  });

  return { updates, values };
};

const normalizeAliases = (body, aliases) => {
  const normalized = { ...body };
  Object.entries(aliases).forEach(([alias, canonical]) => {
    if (!hasOwn(normalized, canonical) && hasOwn(normalized, alias)) {
      normalized[canonical] = normalized[alias];
    }
  });
  return normalized;
};

const mapProject = (project) => ({
  ...project,
  ownerId: project.owner_id,
  boardType: project.board_type,
});

const mapColumn = (column) => ({
  ...column,
  projectId: column.project_id,
  wipLimit: column.wip_limit,
});

const mapTask = (task) => ({
  ...task,
  columnId: task.column_id,
  dueDate: task.due_date,
});

const mapUser = (user) => ({
  id: user.id,
  username: user.username,
  isAdmin: user.is_admin,
});

const mapShare = (share) => ({
  id: share.id,
  userId: share.user_id,
  username: share.username,
  permissions: share.permissions || {
    canEditTasks: false,
    canEditSubtasks: false,
    canComment: false,
  },
});

// Initialize database tables and the default administrator.
const initDb = async () => {
  try {
    await pool.initialize();
    console.log(`${databaseType} tables verified/created`);

    const userCount = await pool.query('SELECT COUNT(*) AS count FROM users');
    if (Number(userCount.rows[0].count) === 0) {
      const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
      if (!validPassword(password)) {
        throw new Error('Set BOOTSTRAP_ADMIN_PASSWORD to a unique password (12–72 UTF-8 bytes) before first startup.');
      }
      const passwordHash = await bcrypt.hash(password, 12);
      await pool.query(
        'INSERT INTO users (id, username, password, is_admin) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        ['user-admin', 'admin', passwordHash, true],
      );
      console.log('Initial admin user created');
    }

    const { rows: seedAdmins } = await pool.query('SELECT password FROM users WHERE id = $1', ['user-admin']);
    if (seedAdmins[0] && await bcrypt.compare('password123', seedAdmins[0].password)) {
      const replacement = process.env.BOOTSTRAP_ADMIN_PASSWORD;
      if (!validPassword(replacement)) {
        throw new Error('Set a new BOOTSTRAP_ADMIN_PASSWORD to replace the legacy default admin password.');
      }
      await pool.query('UPDATE users SET password = $1 WHERE id = $2 AND password = $3',
        [await bcrypt.hash(replacement, 12), 'user-admin', seedAdmins[0].password]);
    }

    // Projects from older installations had no owner. Keep them available to the
    // known seed administrator while leaving explicitly assigned owners unchanged.
    await pool.query(
      'UPDATE projects SET owner_id = $1 WHERE owner_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = $1)',
      ['user-admin'],
    );
  } catch (err) {
    throw new Error('Database initialization failed: ' + err.message, { cause: err });
  }
};

const logActivity = async (dbPool, {
  userId,
  userName,
  projectId,
  action,
  entityType,
  entityId,
  description,
}) => {
  await dbPool.query(
    'INSERT INTO activity_log (id, user_id, user_name, project_id, action, entity_type, entity_id, description) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [
      `log-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      userId,
      userName,
      projectId,
      action,
      entityType,
      entityId,
      description,
    ],
  );
};

const checkProjectPermission = async (dbPool, userId, projectId, requiredPermission) => {
  const project = await dbPool.query('SELECT owner_id FROM projects WHERE id = $1', [projectId]);
  if (project.rows.length === 0) return false;
  if (project.rows[0].owner_id === userId) return true;

  const share = await dbPool.query(
    'SELECT permissions FROM project_shares WHERE project_id = $1 AND user_id = $2',
    [projectId, userId],
  );
  if (share.rows.length === 0) return false;

  const permissions = share.rows[0].permissions || {};
  return permissions[requiredPermission] === true;
};

const canEditProjectContent = async (req, projectId) => (
  req.user.isAdmin
    ? await canManageProject(req, projectId)
    : await checkProjectPermission(pool, req.user.id, projectId, 'canEditTasks')
);

const canManageProject = async (req, projectId) => {
  const { rows } = await pool.query('SELECT owner_id FROM projects WHERE id = $1', [projectId]);
  return rows.length > 0 && (req.user.isAdmin || rows[0].owner_id === req.user.id);
};

const canReadProject = async (req, boardId) => {
  const { rowCount } = await pool.query(
    `SELECT id FROM projects WHERE id = $1
     AND (owner_id = $2 OR EXISTS (SELECT 1 FROM project_shares WHERE project_id = $1 AND user_id = $2))`,
    [boardId, req.user.id],
  );
  return rowCount > 0;
};

const entityOnBoard = async (entityType, entityId, boardId) => {
  if (entityType === 'project') return entityId === boardId;
  const query = {
    column: 'SELECT 1 FROM columns WHERE id = $1 AND project_id = $2',
    task: 'SELECT 1 FROM tasks t JOIN columns c ON c.id = t.column_id WHERE t.id = $1 AND c.project_id = $2',
  }[entityType];
  if (typeof query !== 'string') return false;
  return (await pool.query(query, [entityId, boardId])).rowCount > 0;
};

const validPassword = (password) => typeof password === 'string' &&
  password.length >= 12 && Buffer.byteLength(password) <= 72;

const authMiddleware = async (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '')?.[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof decoded.id !== 'string') throw new Error('Missing user ID');
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  try {
    const { rows } = await pool.query('SELECT id, username, is_admin, password FROM users WHERE id = $1', [decoded.id]);
    if (!rows[0] || decoded.session !== sessionVersion(rows[0])) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
    req.user = mapUser(rows[0]);
    next();
  } catch (err) {
    next(err);
  }
};

const sessionVersion = (user) => createHmac('sha256', JWT_SECRET)
  .update(user.password).digest('hex');

const requireAdmin = (req, res, next) => {
  if (!req.user.isAdmin) return res.status(403).json({ error: 'Administrator access required' });
  next();
};

// Public routes are registered before the authenticated API.
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Try again later.' },
});

app.post('/api/auth/login', loginLimit, async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || Buffer.byteLength(password) > 72) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const result = await pool.query('SELECT id, username, is_admin, password FROM users WHERE username = $1', [username]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    if (!await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const userProfile = { id: user.id, username: user.username, isAdmin: user.is_admin };
    const token = jwt.sign({ id: user.id, session: sessionVersion(user) }, JWT_SECRET, { expiresIn: '7d', algorithm: 'HS256' });
    return res.json({ token, user: userProfile });
  } catch (err) {
    console.error('Login error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('Health check error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const integrationTokenHash = (token) => createHash('sha256').update(token).digest('hex');

const homeAssistantFeed = '/api/integrations/home-assistant/shopping-list';
const readIntegrationToken = (req) => /^Bearer (kando_(?:rw_)?[a-f0-9]{64})$/i
  .exec(req.get('Authorization') || '')?.[1];
const activeShoppingBoard = "p.board_type = 'shopping' AND COALESCE(p.archived, FALSE) = FALSE";

app.get(homeAssistantFeed, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const token = readIntegrationToken(req);
  if (!token) return res.status(401).json({ error: 'Invalid integration token' });

  try {
    const { rows } = await pool.query(
      `SELECT p.id AS board_id, p.name, t.id, t.title, t.quantity, t.checked
       FROM home_assistant_tokens h JOIN projects p ON p.id = h.board_id
       LEFT JOIN columns c ON c.project_id = p.id LEFT JOIN tasks t ON t.column_id = c.id
       WHERE h.token_hash = $1 AND ${activeShoppingBoard}
       ORDER BY t.checked, t.updated_at, t.id`, [integrationTokenHash(token)],
    );
    if (rows.length === 0) return res.status(401).json({ error: 'Shopping list unavailable or invalid token' });
    res.json({
      id: rows[0].board_id,
      name: rows[0].name,
      writable: token.startsWith('kando_rw_'),
      items: rows.filter((row) => row.id !== null).map(({ id, title, quantity, checked }) => ({
        id, title, quantity, checked,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const requireIntegrationWriter = (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const token = readIntegrationToken(req);
  if (!token?.startsWith('kando_rw_')) return res.status(403).json({ error: 'Write access is required' });
  req.integrationHash = integrationTokenHash(token);
  next();
};

const integrationColumns = `SELECT c.id FROM columns c
  JOIN projects p ON p.id = c.project_id JOIN home_assistant_tokens h ON h.board_id = p.id
  WHERE h.token_hash = $1 AND ${activeShoppingBoard}`;

const integrationItemFields = (body) => {
  const fields = {};
  if (hasOwn(body, 'title')) {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.length > 255) return null;
    fields.title = body.title.trim();
  }
  if (hasOwn(body, 'quantity')) {
    if (!Number.isSafeInteger(body.quantity) || body.quantity < 1) return null;
    fields.quantity = String(body.quantity);
  }
  if (hasOwn(body, 'checked')) {
    if (typeof body.checked !== 'boolean') return null;
    fields.checked = body.checked;
  }
  return fields;
};

app.post(`${homeAssistantFeed}/items`, requireIntegrationWriter, async (req, res, next) => {
  const fields = integrationItemFields(req.body || {});
  if (!fields?.title) return res.status(400).json({ error: 'Invalid shopping item' });
  try {
    const result = await pool.query(
      `INSERT INTO tasks (id, column_id, title, quantity, checked, tags, subtasks)
       SELECT $2, target.id, $3, $4, $5, '[]', '[]'
       FROM (${integrationColumns} ORDER BY CASE WHEN c.id = p.id THEN 0 ELSE 1 END, c.id LIMIT 1) target
       RETURNING id`, [req.integrationHash, randomUUID(), fields.title, fields.quantity ?? '1', fields.checked ?? false],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Shopping list unavailable' });
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    next(err);
  }
});

app.patch(`${homeAssistantFeed}/items/:id`, requireIntegrationWriter, async (req, res, next) => {
  const fields = integrationItemFields(req.body || {});
  if (!fields || !Object.keys(fields).length) return res.status(400).json({ error: 'Invalid shopping item' });
  try {
    const assignments = Object.keys(fields).map((key, index) => `${key} = $${index + 3}`);
    const result = await pool.query(
      `UPDATE tasks SET ${assignments.join(', ')}, updated_at = NOW()
       WHERE id = $2 AND column_id IN (${integrationColumns}) RETURNING id`,
      [req.integrationHash, req.params.id, ...Object.values(fields)],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Item unavailable' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

app.delete(`${homeAssistantFeed}/items/:id`, requireIntegrationWriter, async (req, res, next) => {
  try {
    const result = await pool.query(
      `DELETE FROM tasks WHERE id = $2 AND column_id IN (${integrationColumns}) RETURNING id`,
      [req.integrationHash, req.params.id],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Item unavailable' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

app.use('/api', authMiddleware);

const homeAssistantSettings = '/api/projects/:id/home-assistant';

const requireShoppingBoardOwner = async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { rows: [board] } = await pool.query(
      "SELECT owner_id FROM projects WHERE id = $1 AND board_type = 'shopping' AND COALESCE(archived, FALSE) = FALSE",
      [req.params.id],
    );
    if (!board || board.owner_id !== req.user.id) {
      return res.status(404).json({ error: 'Shopping list not found' });
    }
    next();
  } catch (err) {
    next(err);
  }
};

app.get(homeAssistantSettings, requireShoppingBoardOwner, async (req, res, next) => {
  try {
    const result = await pool.query('SELECT 1 FROM home_assistant_tokens WHERE board_id = $1', [req.params.id]);
    res.json({ enabled: result.rowCount > 0 });
  } catch (err) {
    next(err);
  }
});

app.post(homeAssistantSettings, requireShoppingBoardOwner, async (req, res, next) => {
  try {
    const { writable = false } = req.body || {};
    if (typeof writable !== 'boolean') return res.status(400).json({ error: 'Invalid access mode' });
    const token = `kando_${writable ? 'rw_' : ''}${randomBytes(32).toString('hex')}`;
    const result = await pool.query(
      `INSERT INTO home_assistant_tokens (board_id, token_hash)
       SELECT id, $2 FROM projects
       WHERE id = $1 AND owner_id = $3 AND board_type = 'shopping' AND COALESCE(archived, FALSE) = FALSE
       ON CONFLICT (board_id) DO UPDATE SET token_hash = EXCLUDED.token_hash
       RETURNING board_id`, [req.params.id, integrationTokenHash(token), req.user.id],
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Shopping list not found' });
    res.status(201).json({ token });
  } catch (err) {
    next(err);
  }
});

app.delete(homeAssistantSettings, requireShoppingBoardOwner, async (req, res, next) => {
  try {
    await pool.query('DELETE FROM home_assistant_tokens WHERE board_id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});


app.get('/api/auth/me', async (req, res) => {
  try {
    res.json({
      id: req.user.id,
      username: req.user.username,
      isAdmin: req.user.isAdmin,
    });
  } catch (err) {
    console.error('Auth me error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- State ---

// Get the complete application state for projects the current user owns or
// has been given a share. Keep the existing snake_case-to-camelCase mapping.
app.get('/api/state', async (req, res) => {
  try {
    const projectsResult = await pool.query(
      `SELECT * FROM projects WHERE owner_id = $1
       UNION
       SELECT p.* FROM projects p
       JOIN project_shares ps ON ps.project_id = p.id
       WHERE ps.user_id = $1`,
      [req.user.id],
    );
    const projectRows = projectsResult.rows;
    const projectIds = projectRows.map((project) => project.id);

    const columnsResult = projectIds.length > 0
      ? await pool.query(`SELECT * FROM columns WHERE project_id ${listParameter}`, [projectIds])
      : { rows: [] };
    const columnRows = columnsResult.rows;
    const columnIds = columnRows.map((column) => column.id);

    const tasksResult = columnIds.length > 0
      ? await pool.query(`SELECT * FROM tasks WHERE column_id ${listParameter}`, [columnIds])
      : { rows: [] };

    const shares = {};
    projectIds.forEach((projectId) => {
      shares[projectId] = [];
    });
    if (projectIds.length > 0) {
      const sharesResult = await pool.query(
        `SELECT ps.id, ps.project_id, ps.user_id, u.username, ps.permissions
         FROM project_shares ps
         JOIN users u ON u.id = ps.user_id
         WHERE ps.project_id ${listParameter}`,
        [projectIds],
      );
      sharesResult.rows.forEach((share) => {
        shares[share.project_id].push(mapShare(share));
      });
    }

    res.json({
      projects: projectRows.map(mapProject),
      columns: columnRows.map(mapColumn),
      tasks: tasksResult.rows.map(mapTask),
      shares,
    });
  } catch (err) {
    console.error('Error fetching state:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Project CRUD ---

app.post('/api/projects', async (req, res) => {
  try {
    const { id = randomUUID(), name, color, category, archived, tags, boardType = 'kanban' } = req.body || {};
    if (!['kanban', 'shopping'].includes(boardType)) return res.status(400).json({ error: 'Invalid board type' });
    const result = await pool.query(
      `INSERT INTO projects (id, name, color, category, archived, tags, owner_id, board_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [id, name, color, category, archived ?? false, jsonValue(tags ?? []), req.user.id, boardType],
    );
    const project = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: project.id,
      action: 'created_project',
      entityType: 'project',
      entityId: project.id,
      description: `${req.user.username} created project "${project.name}"`,
    });
    res.status(201).json(mapProject(project));
  } catch (err) {
    console.error('Error creating project:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/projects/:id', async (req, res) => {
  try {
    const ownerResult = await pool.query('SELECT owner_id FROM projects WHERE id = $1', [req.params.id]);
    if (ownerResult.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    if (ownerResult.rows[0].owner_id !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Only the project owner can modify this project' });
    }

    const body = req.body || {};
    if (hasOwn(body, 'boardType') && body.boardType !== 'kanban') {
      return res.status(400).json({ error: 'An existing shopping list can be converted to Kanban' });
    }
    const { updates, values } = buildUpdates(
      body,
      { name: 'name', color: 'color', category: 'category', archived: 'archived', tags: 'tags', boardType: 'board_type' },
      new Set(['tags']),
    );
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    values.push(req.params.id);
    const result = await pool.query(
      `UPDATE projects SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const project = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: project.id,
      action: 'updated_project',
      entityType: 'project',
      entityId: project.id,
      description: `${req.user.username} updated project "${project.name}"`,
    });
    res.json(mapProject(project));
  } catch (err) {
    console.error('Error updating project:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  try {
    const ownerResult = await pool.query('SELECT owner_id FROM projects WHERE id = $1', [req.params.id]);
    if (ownerResult.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    if (ownerResult.rows[0].owner_id !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Only the project owner can delete this project' });
    }

    const result = await pool.query(
      'DELETE FROM projects WHERE id = $1 RETURNING id, name',
      [req.params.id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: result.rows[0].id,
      action: 'deleted_project',
      entityType: 'project',
      entityId: result.rows[0].id,
      description: `${req.user.username} deleted project "${result.rows[0].name}"`,
    });
    res.json({ message: 'Project deleted', id: result.rows[0].id });
  } catch (err) {
    console.error('Error deleting project:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Project sharing ---

const requireProjectOwner = async (req, res) => {
  const project = await pool.query('SELECT owner_id FROM projects WHERE id = $1', [req.params.id]);
  if (project.rows.length === 0) {
    res.status(404).json({ error: 'Project not found' });
    return false;
  }
  if (project.rows[0].owner_id !== req.user.id) {
    res.status(403).json({ error: 'Only the project owner can manage shares' });
    return false;
  }
  return true;
};

app.get('/api/projects/:id/shares', async (req, res) => {
  try {
    if (!await requireProjectOwner(req, res)) return;
    const result = await pool.query(
      `SELECT ps.id, ps.project_id, ps.user_id, u.username, ps.permissions
       FROM project_shares ps
       JOIN users u ON u.id = ps.user_id
       WHERE ps.project_id = $1
       ORDER BY ps.created_at ASC`,
      [req.params.id],
    );
    res.json(result.rows.map(mapShare));
  } catch (err) {
    console.error('Error fetching project shares:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/projects/:id/shares', async (req, res) => {
  try {
    if (!await requireProjectOwner(req, res)) return;
    const { userId, permissions } = req.body || {};
    const userResult = await pool.query('SELECT id, username FROM users WHERE id = $1', [userId]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const sharePermissions = {
      canEditTasks: permissions?.canEditTasks === true,
      canEditSubtasks: permissions?.canEditSubtasks === true,
      canComment: permissions?.canComment === true,
    };
    const shareId = `share-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const result = await pool.query(
      `INSERT INTO project_shares (id, project_id, user_id, permissions)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id, user_id)
       DO UPDATE SET permissions = EXCLUDED.permissions
       RETURNING id, project_id, user_id, permissions`,
      [shareId, req.params.id, userId, JSON.stringify(sharePermissions)],
    );
    const share = { ...result.rows[0], username: userResult.rows[0].username };
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: req.params.id,
      action: 'shared_project',
      entityType: 'project',
      entityId: req.params.id,
      description: `${req.user.username} shared project with ${userResult.rows[0].username}`,
    });
    res.status(201).json(mapShare(share));
  } catch (err) {
    console.error('Error sharing project:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/projects/:id/shares/:userId', async (req, res) => {
  try {
    if (!await requireProjectOwner(req, res)) return;
    const userResult = await pool.query('SELECT username FROM users WHERE id = $1', [req.params.userId]);
    const result = await pool.query(
      'DELETE FROM project_shares WHERE project_id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.params.userId],
    );
    if (result.rows.length > 0) {
      await logActivity(pool, {
        userId: req.user.id,
        userName: req.user.username,
        projectId: req.params.id,
        action: 'unshared_project',
        entityType: 'project',
        entityId: req.params.id,
        description: `${req.user.username} unshared project with ${userResult.rows[0]?.username || req.params.userId}`,
      });
    }
    res.status(200).json({ message: 'Project share removed' });
  } catch (err) {
    console.error('Error removing project share:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Column CRUD ---

app.post('/api/columns', async (req, res) => {
  try {
    const body = normalizeAliases(req.body || {}, { projectId: 'project_id', wipLimit: 'wip_limit' });
    const { id, project_id: projectId, title, color, wip_limit: wipLimit } = body;
    const projectExists = await pool.query('SELECT id FROM projects WHERE id = $1', [projectId]);
    if (projectExists.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    if (!await canEditProjectContent(req, projectId)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const result = await pool.query(
      `INSERT INTO columns (id, project_id, title, color, wip_limit)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [id, projectId, title, color, wipLimit ?? 0],
    );
    const column = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId,
      action: 'created_column',
      entityType: 'column',
      entityId: column.id,
      description: `${req.user.username} created column "${column.title}"`,
    });
    res.status(201).json(mapColumn(column));
  } catch (err) {
    console.error('Error creating column:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/columns/:id', async (req, res) => {
  try {
    const existing = await pool.query('SELECT project_id FROM columns WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Column not found' });
    }
    const currentProjectId = existing.rows[0].project_id;
    if (!await canEditProjectContent(req, currentProjectId)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const body = normalizeAliases(req.body || {}, { projectId: 'project_id', wipLimit: 'wip_limit' });
    if (hasOwn(body, 'project_id') && body.project_id !== currentProjectId && !await canEditProjectContent(req, body.project_id)) {
      return res.status(403).json({ error: 'You do not have permission to move this column to that project' });
    }
    const { updates, values } = buildUpdates(
      body,
      { project_id: 'project_id', title: 'title', color: 'color', wip_limit: 'wip_limit' },
    );
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    values.push(req.params.id);
    const result = await pool.query(
      `UPDATE columns SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    const column = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: column.project_id,
      action: 'updated_column',
      entityType: 'column',
      entityId: column.id,
      description: `${req.user.username} updated column "${column.title}"`,
    });
    res.json(mapColumn(column));
  } catch (err) {
    console.error('Error updating column:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/columns/:id', async (req, res) => {
  try {
    const existing = await pool.query('SELECT project_id FROM columns WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Column not found' });
    }
    if (!await canEditProjectContent(req, existing.rows[0].project_id)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const result = await pool.query(
      'DELETE FROM columns WHERE id = $1 RETURNING id, project_id',
      [req.params.id],
    );
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: result.rows[0].project_id,
      action: 'deleted_column',
      entityType: 'column',
      entityId: result.rows[0].id,
      description: `${req.user.username} deleted column`,
    });
    res.json({ message: 'Column deleted', id: result.rows[0].id });
  } catch (err) {
    console.error('Error deleting column:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Task CRUD ---

const taskJsonFields = new Set(['tags', 'assignee', 'subtasks', 'cost', 'time', 'comments', 'attachments']);
const taskFields = {
  column_id: 'column_id',
  title: 'title',
  notes: 'notes',
  tags: 'tags',
  assignee: 'assignee',
  subtasks: 'subtasks',
  cost: 'cost',
  time: 'time',
  comments: 'comments',
  attachments: 'attachments',
  due_date: 'due_date',
  priority: 'priority',
  quantity: 'quantity',
  checked: 'checked',
};

const normalizeListFields = (body) => {
  if (hasOwn(body, 'checked') && typeof body.checked !== 'boolean') return false;
  if (!hasOwn(body, 'quantity') || body.quantity === null) return true;

  const { quantity } = body;
  if (typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity > 0) {
    body.quantity = String(quantity);
    return true;
  }
  // Existing items and API clients can still carry quantities such as "2 bags".
  return typeof quantity === 'string' && [...quantity].length <= 40;
};

app.post('/api/tasks', async (req, res) => {
  try {
    const body = normalizeAliases(req.body || {}, { columnId: 'column_id', dueDate: 'due_date' });
    if (!normalizeListFields(body)) return res.status(400).json({ error: 'Invalid quantity or checked status' });
    const {
      id = randomUUID(),
      column_id: columnId,
      title,
      notes,
      tags,
      assignee,
      subtasks,
      cost,
      time,
      comments,
      attachments,
      due_date: dueDate,
      priority,
      quantity,
      checked,
    } = body;
    const projectResult = await pool.query(
      'SELECT project_id FROM columns WHERE id = $1',
      [columnId],
    );
    if (projectResult.rows.length === 0) {
      return res.status(404).json({ error: 'Column not found' });
    }
    const projectId = projectResult.rows[0].project_id;
    if (!await canEditProjectContent(req, projectId)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const result = await pool.query(
      `INSERT INTO tasks (id, column_id, title, notes, tags, assignee, subtasks, cost, time, comments, attachments, due_date, priority, quantity, checked)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
      [
        id,
        columnId,
        title,
        notes,
        jsonValue(tags ?? []),
        jsonValue(assignee),
        jsonValue(subtasks ?? []),
        jsonValue(cost),
        jsonValue(time),
        jsonValue(comments ?? []),
        jsonValue(attachments ?? []),
        dueDate ?? null,
        priority ?? null,
        quantity ?? null,
        checked ?? false,
      ],
    );
    const task = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId,
      action: 'created_task',
      entityType: 'task',
      entityId: task.id,
      description: `${req.user.username} created task "${task.title}"`,
    });
    res.status(201).json(mapTask(task));
  } catch (err) {
    console.error('Error creating task:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.patch('/api/tasks/:id/quantity', async (req, res) => {
  try {
    const { delta, expectedTitle = null } = req.body || {};
    if (!Number.isSafeInteger(delta) || delta === 0 || delta < -1 || (expectedTitle !== null && typeof expectedTitle !== 'string')) {
      return res.status(400).json({ error: 'Invalid quantity adjustment' });
    }

    const id = req.params.id;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { rows: [task] } = await pool.query(
        `SELECT t.title, t.quantity, t.checked, t.column_id, c.project_id, p.board_type
         FROM tasks t JOIN columns c ON c.id = t.column_id JOIN projects p ON p.id = c.project_id
         WHERE t.id = $1`, [id],
      );
      if (!task) return res.status(404).json({ error: 'Item not found' });
      if (!await canEditProjectContent(req, task.project_id)) {
        return res.status(403).json({ error: 'You do not have permission to edit this project' });
      }
      if (task.board_type !== 'shopping' ||
          (expectedTitle !== null && (task.checked || task.title !== expectedTitle))) {
        return res.status(409).json({ error: 'Item is no longer available for this adjustment' });
      }

      const count = Number(task.quantity ?? 1);
      const next = count + delta;
      if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(next) || next < 1) {
        return res.status(409).json({ error: 'Quantity must be a positive whole number within range' });
      }

      // Compare with the value read above so concurrent increments do not overwrite each other.
      const result = await pool.query(
        `UPDATE tasks SET quantity = $1, updated_at = NOW()
         WHERE id = $2 AND quantity IS NOT DISTINCT FROM $3
           AND column_id = $4 AND (CAST($5 AS TEXT) IS NULL OR (title = $5 AND checked = FALSE))
           AND EXISTS (
             SELECT 1 FROM columns c JOIN projects p ON p.id = c.project_id
             WHERE c.id = tasks.column_id AND p.id = $6 AND p.board_type = 'shopping'
           )
         RETURNING *`, [String(next), id, task.quantity, task.column_id, expectedTitle, task.project_id],
      );
      if (result.rows[0]) return res.json(mapTask(result.rows[0]));
    }
    return res.status(409).json({ error: 'The item changed. Try again.' });
  } catch (err) {
    console.error('Error adjusting item quantity:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tasks/:id', async (req, res) => {
  try {
    const existing = await pool.query(
      `SELECT t.column_id, c.project_id
       FROM tasks t JOIN columns c ON c.id = t.column_id
       WHERE t.id = $1`,
      [req.params.id],
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    const oldColumnId = existing.rows[0].column_id;
    const oldProjectId = existing.rows[0].project_id;
    if (!await canEditProjectContent(req, oldProjectId)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const body = normalizeAliases(req.body || {}, { columnId: 'column_id', dueDate: 'due_date' });
    if (!normalizeListFields(body)) return res.status(400).json({ error: 'Invalid quantity or checked status' });
    const moved = hasOwn(body, 'column_id') && body.column_id !== oldColumnId;
    let activityProjectId = oldProjectId;
    if (moved) {
      const targetColumn = await pool.query('SELECT project_id FROM columns WHERE id = $1', [body.column_id]);
      if (targetColumn.rows.length === 0) {
        return res.status(404).json({ error: 'Target column not found' });
      }
      activityProjectId = targetColumn.rows[0].project_id;
      if (!await canEditProjectContent(req, activityProjectId)) {
        return res.status(403).json({ error: 'You do not have permission to move this task to that project' });
      }
    }

    const { updates, values } = buildUpdates(body, taskFields, taskJsonFields);
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    values.push(req.params.id);
    const result = await pool.query(
      `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    const task = result.rows[0];
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId: activityProjectId,
      action: moved ? 'moved_task' : 'updated_task',
      entityType: 'task',
      entityId: task.id,
      description: moved
        ? `${req.user.username} moved task "${task.title}"`
        : `${req.user.username} updated task "${task.title}"`,
    });
    res.json(mapTask(task));
  } catch (err) {
    console.error('Error updating task:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id', async (req, res) => {
  try {
    const existing = await pool.query(
      `SELECT t.column_id, c.project_id
       FROM tasks t JOIN columns c ON c.id = t.column_id
       WHERE t.id = $1`,
      [req.params.id],
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    const projectId = existing.rows[0].project_id;
    if (!await canEditProjectContent(req, projectId)) {
      return res.status(403).json({ error: 'You do not have permission to edit this project' });
    }

    const result = await pool.query(
      'DELETE FROM tasks WHERE id = $1 RETURNING id, title',
      [req.params.id],
    );
    await logActivity(pool, {
      userId: req.user.id,
      userName: req.user.username,
      projectId,
      action: 'deleted_task',
      entityType: 'task',
      entityId: result.rows[0].id,
      description: `${req.user.username} deleted task "${result.rows[0].title}"`,
    });
    res.json({ message: 'Task deleted', id: result.rows[0].id });
  } catch (err) {
    console.error('Error deleting task:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Users ---

app.get('/api/users', async (_req, res) => {
  try {
    const result = await pool.query('SELECT id, username, is_admin FROM users');
    res.json(result.rows.map(mapUser));
  } catch (err) {
    console.error('Error fetching users:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/users/search', async (req, res) => {
  try {
    const q = String(req.query.q || '');
    const result = await pool.query(
      `SELECT id, username, is_admin FROM users
       WHERE ${usernameMatch} AND id <> $2
       ORDER BY username ASC`,
      [`%${q}%`, req.user.id],
    );
    res.json(result.rows.map(mapUser));
  } catch (err) {
    console.error('Error searching users:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/users', requireAdmin, async (req, res) => {
  try {
    const { username, password, isAdmin } = req.body || {};
    if (!validPassword(password)) return res.status(400).json({ error: 'Use a password of at least 12 characters and at most 72 UTF-8 bytes' });
    const passwordHash = await bcrypt.hash(password, 12);
    const id = `user-${randomUUID()}`;
    const result = await pool.query(
      'INSERT INTO users (id, username, password, is_admin) VALUES ($1, $2, $3, $4) RETURNING id, username, is_admin',
      [id, username, passwordHash, !!isAdmin],
    );
    res.status(201).json(mapUser(result.rows[0]));
  } catch (err) {
    console.error('Error creating user:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const updateUser = async (id, fields) => {
  const updates = [];
  const values = [];

  if (fields.isAdmin !== undefined) {
    updates.push(`is_admin = $${values.length + 1}`);
    values.push(!!fields.isAdmin);
  }
  if (fields.password !== undefined) {
    if (!validPassword(fields.password)) {
      const error = new Error('Use a password of at least 12 characters and at most 72 UTF-8 bytes');
      error.statusCode = 400;
      throw error;
    }
    updates.push(`password = $${values.length + 1}`);
    values.push(await bcrypt.hash(fields.password, 12));
  }

  if (updates.length === 0) {
    const error = new Error('No fields provided to update');
    error.statusCode = 400;
    throw error;
  }

  values.push(id);
  return pool.query(
    `UPDATE users SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING id, username, is_admin`,
    values,
  );
};

app.patch('/api/users/:id', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    const isAdmin = body.isAdmin !== undefined ? body.isAdmin : body.is_admin;
    const result = await updateUser(req.params.id, { isAdmin, password: body.password });
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(mapUser(result.rows[0]));
  } catch (err) {
    console.error('Error updating user:', err.message);
    res.status(err.statusCode || 500).json({ error: err.statusCode === 400 ? err.message : 'Internal server error' });
  }
});

app.patch('/api/users/:id/password', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    if (!hasOwn(body, 'password')) {
      return res.status(400).json({ error: 'Password is required' });
    }
    const result = await updateUser(req.params.id, { password: body.password });
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(mapUser(result.rows[0]));
  } catch (err) {
    console.error('Error resetting password:', err.message);
    res.status(err.statusCode || 500).json({ error: err.statusCode === 400 ? err.message : 'Internal server error' });
  }
});

// --- Activity log ---

app.get('/api/activity', async (req, res) => {
  try {
    const { projectId } = req.query;
    let query;
    let params;
    if (projectId) {
      query = `
        SELECT al.id, al.user_id, al.user_name, al.project_id, al.action,
               al.entity_type, al.entity_id, al.description, al.created_at
        FROM activity_log al
        JOIN projects p ON p.id = al.project_id
        WHERE al.project_id = $1
          AND (p.owner_id = $2 OR EXISTS (
            SELECT 1 FROM project_shares ps
            WHERE ps.project_id = p.id AND ps.user_id = $2
          ))
        ORDER BY al.created_at DESC
        LIMIT 50`;
      params = [projectId, req.user.id];
    } else {
      query = `
        SELECT DISTINCT al.id, al.user_id, al.user_name, al.project_id, al.action,
               al.entity_type, al.entity_id, al.description, al.created_at
        FROM activity_log al
        JOIN projects p ON p.id = al.project_id
        WHERE p.owner_id = $1 OR EXISTS (
          SELECT 1 FROM project_shares ps
          WHERE ps.project_id = p.id AND ps.user_id = $1
        )
        ORDER BY al.created_at DESC
        LIMIT 50`;
      params = [req.user.id];
    }
    const result = await pool.query(query, params);
    res.json(result.rows.map((activity) => ({
      id: activity.id,
      userId: activity.user_id,
      userName: activity.user_name,
      projectId: activity.project_id,
      action: activity.action,
      entityType: activity.entity_type,
      entityId: activity.entity_id,
      description: activity.description,
      createdAt: activity.created_at,
    })));
  } catch (err) {
    console.error('Error fetching activity:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Offline sync ---

app.post('/api/sync/push', async (req, res) => {
  try {
    const { operation, entityType, entityId: queuedId, boardId, data = {}, baseVersion } = req.body || {};
    // Older queues recorded an empty entity ID for collection POSTs.
    const entityId = operation === 'create' && queuedId === '' ? data?.id : queuedId;
    if (!['create', 'update', 'delete'].includes(operation) ||
        !['project', 'column', 'task'].includes(entityType) ||
        typeof boardId !== 'string' || !boardId || typeof entityId !== 'string' || !entityId ||
        !data || typeof data !== 'object' || Array.isArray(data) ||
        (hasOwn(data, 'id') && data.id !== entityId)) {
      return res.status(400).json({ error: 'Invalid sync operation' });
    }

    const denied = () => res.status(403).json({ error: 'Board not found or access denied' });
    if (entityType === 'project') {
      if (hasOwn(data, 'boardType') && !(
        data.boardType === 'kanban' || (operation === 'create' && data.boardType === 'shopping')
      )) return res.status(400).json({ error: 'Invalid board type' });
      if (entityId !== boardId) return denied();
      if (operation !== 'create' && !await canManageProject(req, boardId)) return denied();
    } else if (!await canEditProjectContent(req, boardId)) {
      return denied();
    }

    if (entityType === 'column' && (
      (operation === 'create' && data.project_id !== boardId) ||
      (hasOwn(data, 'project_id') && data.project_id !== boardId)
    )) return denied();

    if (entityType === 'task' && !normalizeListFields(data)) return res.status(400).json({ error: 'Invalid quantity or checked status' });

    if (entityType === 'task' && (operation === 'create' || hasOwn(data, 'column_id'))) {
      const target = await pool.query('SELECT 1 FROM columns WHERE id = $1 AND project_id = $2', [data.column_id, boardId]);
      if (target.rowCount === 0) return denied();
    }

    let isConflict = false;

    if (entityType === 'task') {
      if (operation === 'create') {
        await pool.query(
          `INSERT INTO tasks
             (id, column_id, title, notes, tags, assignee, subtasks, cost, time, comments, attachments, due_date, priority, updated_at, quantity, checked)
           SELECT $1,c.id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),$15,$16
           FROM columns c WHERE c.id = $2 AND c.project_id = $14
           ON CONFLICT (id) DO NOTHING`,
          [
            data.id || entityId, data.column_id, data.title || '', data.notes || null,
            jsonValue(data.tags ?? []), jsonValue(data.assignee ?? null), jsonValue(data.subtasks ?? []),
            jsonValue(data.cost ?? null), jsonValue(data.time ?? null), jsonValue(data.comments ?? []),
            jsonValue(data.attachments ?? []), data.due_date || null, data.priority || null, boardId, data.quantity ?? null, data.checked ?? false,
          ],
        );
      } else if (operation === 'update') {
        let serverData = null;
        if (baseVersion) {
          const existing = await pool.query(
            'SELECT t.* FROM tasks t JOIN columns c ON t.column_id = c.id WHERE t.id = $1 AND c.project_id = $2',
            [entityId, boardId],
          );
          if (existing.rows[0]) {
            const t = existing.rows[0];
            if (t.updated_at && new Date(t.updated_at) > new Date(baseVersion)) {
              isConflict = true;
              serverData = {
                title: t.title, notes: t.notes, column_id: t.column_id,
                due_date: t.due_date, priority: t.priority, tags: t.tags, quantity: t.quantity, checked: t.checked,
                assignee: t.assignee, subtasks: t.subtasks, cost: t.cost,
                time: t.time, comments: t.comments, attachments: t.attachments,
              };
            }
          }
        }
        if (isConflict && serverData) {
          return res.json({ status: 'conflict', serverData });
        }
        const { updates, values } = buildUpdates(data, taskFields, taskJsonFields);
        if (updates.length > 0) {
          updates.push('updated_at = NOW()');
          const idParam = values.push(entityId);
          const boardParam = values.push(boardId);
          const targetCondition = hasOwn(data, 'column_id')
            ? `AND EXISTS (SELECT 1 FROM columns WHERE id = $${values.push(data.column_id)} AND project_id = $${boardParam})`
            : '';
          const result = await pool.query(
            `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${idParam}
             AND column_id IN (SELECT id FROM columns WHERE project_id = $${boardParam}) ${targetCondition}`,
            values,
          );
          if (result.rowCount === 0) return denied();
        }
      } else if (operation === 'delete') {
        await pool.query(
          'DELETE FROM tasks WHERE id = $1 AND column_id IN (SELECT id FROM columns WHERE project_id = $2)',
          [entityId, boardId],
        );
      }
    } else if (entityType === 'column') {
      if (operation === 'create') {
        await pool.query(
          `INSERT INTO columns (id, project_id, title, color, wip_limit, updated_at)
           VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (id) DO NOTHING`,
          [data.id || entityId, data.project_id, data.title || '', data.color || null, data.wip_limit ?? 0],
        );
      } else if (operation === 'update') {
        const colBody = { ...data };
        const { updates, values } = buildUpdates(
          colBody,
          { title: 'title', color: 'color', wip_limit: 'wip_limit' },
        );
        if (updates.length > 0) {
          updates.push('updated_at = NOW()');
          const idParam = values.push(entityId);
          const boardParam = values.push(boardId);
          const result = await pool.query(
            `UPDATE columns SET ${updates.join(', ')} WHERE id = $${idParam} AND project_id = $${boardParam}`, values,
          );
          if (result.rowCount === 0) return denied();
        }
      } else if (operation === 'delete') {
        await pool.query('DELETE FROM columns WHERE id = $1 AND project_id = $2', [entityId, boardId]);
      }
    } else if (entityType === 'project') {
      if (operation === 'create') {
        await pool.query(
          `INSERT INTO projects (id, name, color, category, archived, tags, owner_id, updated_at, board_type)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),$8) ON CONFLICT (id) DO NOTHING`,
          [
            data.id || entityId, data.name, data.color, data.category,
            data.archived ?? false, jsonValue(data.tags ?? []), req.user.id, data.boardType ?? 'kanban',
          ],
        );
      } else if (operation === 'update') {
        const { updates, values } = buildUpdates(
          data,
          { name: 'name', color: 'color', category: 'category', archived: 'archived', tags: 'tags', boardType: 'board_type' },
          new Set(['tags']),
        );
        if (updates.length > 0) {
          updates.push('updated_at = NOW()');
          values.push(entityId);
          await pool.query(`UPDATE projects SET ${updates.join(', ')} WHERE id = $${values.length}`, values);
        }
      } else if (operation === 'delete') {
        await pool.query('DELETE FROM projects WHERE id = $1', [entityId]);
      }
    }

    res.json({ status: isConflict ? 'conflict' : 'ok' });
  } catch (err) {
    console.error('Error in sync push:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/sync/state', async (req, res) => {
  try {
    const { boardId, since } = req.query;
    if (!boardId) return res.status(400).json({ error: 'boardId is required' });

    const access = await pool.query(
      `SELECT id FROM projects WHERE id = $1
       AND (owner_id = $2 OR EXISTS (SELECT 1 FROM project_shares WHERE project_id = $1 AND user_id = $2))`,
      [boardId, req.user.id],
    );
    if (access.rows.length === 0) return res.status(403).json({ error: 'Board not found or access denied' });

    const sinceDate = since ? new Date(since) : null;

    const projectResult = sinceDate
      ? await pool.query('SELECT * FROM projects WHERE id = $1 AND updated_at > $2', [boardId, sinceDate])
      : await pool.query('SELECT * FROM projects WHERE id = $1', [boardId]);

    const columnsResult = sinceDate
      ? await pool.query('SELECT * FROM columns WHERE project_id = $1 AND updated_at > $2', [boardId, sinceDate])
      : await pool.query('SELECT * FROM columns WHERE project_id = $1', [boardId]);

    const colIds = (await pool.query('SELECT id FROM columns WHERE project_id = $1', [boardId])).rows.map(c => c.id);
    let tasks = [];
    if (colIds.length > 0) {
      const ph = colIds.map((_, i) => `$${i + (sinceDate ? 2 : 1)}`).join(',');
      const tasksResult = sinceDate
        ? await pool.query(`SELECT * FROM tasks WHERE column_id IN (${ph}) AND updated_at > $1`, [sinceDate, ...colIds])
        : await pool.query(`SELECT * FROM tasks WHERE column_id IN (${ph})`, colIds);
      tasks = tasksResult.rows.map(mapTask);
    }

    res.json({
      project: projectResult.rows[0] ? mapProject(projectResult.rows[0]) : null,
      columns: columnsResult.rows.map(mapColumn),
      tasks,
      since: since || null,
    });
  } catch (err) {
    console.error('Error fetching sync state:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Conflict voting ---

app.post('/api/conflicts', async (req, res) => {
  try {
    const { boardId, entityType, entityId, entityTitle, fields, deadlineHours = 24 } = req.body || {};
    if (!boardId || !entityType || !entityId || !fields) {
      return res.status(400).json({ error: 'boardId, entityType, entityId, and fields are required' });
    }
    const canEdit = entityType === 'project' ? canManageProject : canEditProjectContent;
    if (!await canEdit(req, boardId) || !await entityOnBoard(entityType, entityId, boardId)) {
      return res.status(403).json({ error: 'Board or entity access denied' });
    }

    const deadline = new Date(Date.now() + Number(deadlineHours) * 60 * 60 * 1000);
    const id = `cv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const result = await pool.query(
      `INSERT INTO conflict_votes (id, board_id, entity_type, entity_id, entity_title, initiator_user_id, initiator_username, fields, votes, deadline, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'[]',$9,'open') RETURNING *`,
      [id, boardId, entityType, entityId, entityTitle, req.user.id, req.user.username, JSON.stringify(fields), deadline],
    );
    const row = result.rows[0];
    res.status(201).json({
      id: row.id, boardId: row.board_id, entityType: row.entity_type,
      entityId: row.entity_id, entityTitle: row.entity_title,
      initiatorUserId: row.initiator_user_id, initiatorUsername: row.initiator_username,
      fields: row.fields, votes: row.votes, deadline: row.deadline,
      status: row.status, resolution: row.resolution, createdAt: row.created_at,
    });
  } catch (err) {
    console.error('Error creating conflict vote:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/conflicts', async (req, res) => {
  try {
    const { boardId } = req.query;
    if (!boardId) return res.status(400).json({ error: 'boardId is required' });

    const access = await pool.query(
      `SELECT id FROM projects WHERE id = $1
       AND (owner_id = $2 OR EXISTS (SELECT 1 FROM project_shares WHERE project_id = $1 AND user_id = $2))`,
      [boardId, req.user.id],
    );
    if (access.rows.length === 0) return res.status(403).json({ error: 'Board not found or access denied' });

    const result = await pool.query(
      `SELECT * FROM conflict_votes WHERE board_id = $1 AND status = 'open' ORDER BY created_at DESC`,
      [boardId],
    );
    res.json(result.rows.map((row) => ({
      id: row.id, boardId: row.board_id, entityType: row.entity_type,
      entityId: row.entity_id, entityTitle: row.entity_title,
      initiatorUserId: row.initiator_user_id, initiatorUsername: row.initiator_username,
      fields: row.fields, votes: row.votes, deadline: row.deadline,
      status: row.status, resolution: row.resolution, createdAt: row.created_at,
    })));
  } catch (err) {
    console.error('Error fetching conflicts:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/conflicts/:id/vote', async (req, res) => {
  try {
    const { choices } = req.body || {};
    if (!choices || typeof choices !== 'object') {
      return res.status(400).json({ error: 'choices object is required' });
    }

    const conflictResult = await pool.query(
      'SELECT * FROM conflict_votes WHERE id = $1 AND status = $2',
      [req.params.id, 'open'],
    );
    if (conflictResult.rows.length === 0) return res.status(404).json({ error: 'Conflict not found or already resolved' });

    const conflict = conflictResult.rows[0];

    // Check board access
    const access = await pool.query(
      `SELECT id FROM projects WHERE id = $1
       AND (owner_id = $2 OR EXISTS (SELECT 1 FROM project_shares WHERE project_id = $1 AND user_id = $2))`,
      [conflict.board_id, req.user.id],
    );
    if (access.rows.length === 0) return res.status(403).json({ error: 'Access denied' });

    const votes = Array.isArray(conflict.votes) ? conflict.votes : [];
    const existingVoteIdx = votes.findIndex((v) => v.userId === req.user.id);
    const newVote = { userId: req.user.id, username: req.user.username, choices, votedAt: new Date().toISOString() };

    if (existingVoteIdx >= 0) {
      votes[existingVoteIdx] = newVote;
    } else {
      votes.push(newVote);
    }

    // Tally votes — majority wins per field; tie goes to initiator's choice (local)
    const fields = Array.isArray(conflict.fields) ? conflict.fields : [];
    const resolution = {};
    for (const field of fields) {
      const fieldName = field.field;
      let localVotes = 0;
      let serverVotes = 0;
      for (const vote of votes) {
        if (vote.choices[fieldName] === 'local') localVotes++;
        else if (vote.choices[fieldName] === 'server') serverVotes++;
      }
      // On tie: initiator's choice wins (local = their offline change)
      resolution[fieldName] = localVotes >= serverVotes ? 'local' : 'server';
    }

    // Determine if deadline passed with no votes (for escalation check)
    const deadlinePassed = new Date() > new Date(conflict.deadline);
    const noVotes = votes.filter((v) => v.userId !== conflict.initiator_user_id).length === 0;

    await pool.query(
      'UPDATE conflict_votes SET votes = $1 WHERE id = $2',
      [JSON.stringify(votes), req.params.id],
    );

    res.json({ id: req.params.id, votes, resolution, deadlinePassed, noVotes });
  } catch (err) {
    console.error('Error recording vote:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const closeConflict = (status) => async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM conflict_votes WHERE id = $1 AND status = 'open'", [req.params.id],
    );
    const conflict = rows[0];
    if (!conflict) return res.status(404).json({ error: 'Open conflict not found' });
    const canManage = await canManageProject(req, conflict.board_id);
    const canEdit = conflict.entity_type !== 'project' && await canEditProjectContent(req, conflict.board_id);
    if (!canManage && !(canEdit && conflict.initiator_user_id === req.user.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const resolution = req.body?.resolution;
    if (status === 'resolved' && !resolution) return res.status(400).json({ error: 'resolution is required' });
    const result = await pool.query(
      "UPDATE conflict_votes SET status = $1, resolution = $2 WHERE id = $3 AND status = 'open' RETURNING id",
      [status, jsonValue(resolution), conflict.id],
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Open conflict not found' });
    res.json({ id: conflict.id, status, resolution });
  } catch (err) {
    console.error('Error closing conflict:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
};

app.post('/api/conflicts/:id/resolve', closeConflict('resolved'));
app.post('/api/conflicts/:id/abort', closeConflict('aborted'));

// --- Offline prefetch ---

app.get('/api/offline/prefetch', async (req, res) => {
  try {
    const { boardId } = req.query;
    if (!boardId) return res.status(400).json({ error: 'boardId is required' });

    const projectResult = await pool.query(
      `SELECT p.*, p.owner_id AS "ownerId", p.updated_at AS "updatedAt"
       FROM projects p
       WHERE p.id = $1
         AND (p.owner_id = $2 OR EXISTS (
           SELECT 1 FROM project_shares ps WHERE ps.project_id = p.id AND ps.user_id = $2
         ))`,
      [boardId, req.user.id],
    );
    if (projectResult.rows.length === 0) return res.status(404).json({ error: 'Board not found' });

    const project = mapProject(projectResult.rows[0]);

    const columnsResult = await pool.query(
      `SELECT id, project_id, title, color, wip_limit, updated_at FROM columns WHERE project_id = $1`,
      [boardId],
    );
    const columns = columnsResult.rows.map((c) => ({
      ...mapColumn(c),
      updatedAt: c.updated_at,
    }));

    const columnIds = columns.map((c) => c.id);
    let tasks = [];
    let files = [];
    let fileCount = 0;
    let totalFileSize = 0;

    if (columnIds.length > 0) {
      const placeholders = columnIds.map((_, i) => `$${i + 1}`).join(', ');
      const tasksResult = await pool.query(
        `SELECT id, column_id, title, notes, tags, assignee, subtasks, cost, time,
                comments, attachments, due_date, priority, quantity, checked, updated_at
         FROM tasks WHERE column_id IN (${placeholders})`,
        columnIds,
      );
      tasks = tasksResult.rows.map((t) => ({ ...mapTask(t), updatedAt: t.updated_at }));

      for (const task of tasks) {
        const attachments = task.attachments || [];
        for (const att of attachments) {
          fileCount += 1;
          totalFileSize += att.fileSize || 0;
          files.push({
            fileUrl: att.fileUrl,
            fileName: att.fileName,
            mimeType: att.mimeType,
            fileSize: att.fileSize || 0,
          });
        }
      }
    }

    res.json({ project, columns, tasks, fileCount, totalFileSize, files });
  } catch (err) {
    console.error('Error building offline prefetch:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- File storage ---

const authorizeUpload = async (req, res, next) => {
  try {
    const boardId = req.query.boardId;
    if (typeof boardId !== 'string' || !await canEditProjectContent(req, boardId)) {
      return res.status(403).json({ error: 'Board upload access denied' });
    }
    next();
  } catch (err) {
    next(err);
  }
};

app.post('/api/upload', authorizeUpload, upload.single('file'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'A file is required' });

  try {
    await pool.query('INSERT INTO stored_uploads (filename, board_id, uploader_id) VALUES ($1, $2, $3)',
      [req.file.filename, req.query.boardId, req.user.id]);
    res.status(201).json({
      fileName: req.file.filename,
      fileUrl: `/uploads/${req.file.filename}`,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    await fs.promises.unlink(req.file.path).catch((cleanupError) => console.error('Upload cleanup failed:', cleanupError.message));
    next(err);
  }
});

app.get('/api/files/:filename', async (req, res, next) => {
  try {
    const { filename } = req.params;
    if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.startsWith('.')) {
      return res.status(404).json({ error: 'File not found' });
    }
    const { rows } = await pool.query(
      `SELECT u.board_id, u.uploader_id, EXISTS (
         SELECT 1 FROM tasks t JOIN columns c ON c.id = t.column_id
         WHERE c.project_id = u.board_id AND ${attachmentMatch}
       ) AS attached FROM stored_uploads u WHERE u.filename = $1`,
      [filename, `/uploads/${filename}`],
    );
    const file = rows[0];
    if (!file || !file.board_id || !(
      (file.attached && await canReadProject(req, file.board_id)) ||
      (file.uploader_id === req.user.id && await canEditProjectContent(req, file.board_id))
    )) return res.status(404).json({ error: 'File not found' });

    res.set('Cache-Control', 'private, no-store');
    res.download(filename, filename, { root: resolvedUploadDir, dotfiles: 'deny' }, (err) => {
      if (!err) return;
      if (err.code === 'ENOENT' && !res.headersSent) return res.status(404).json({ error: 'File not found' });
      next(err);
    });
  } catch (err) {
    next(err);
  }
});

// Any other GET request is an SPA route, but never turn API or upload paths into SPA responses.
app.get('*', (req, res, next) => {
  const isApiPath = req.path === '/api' || req.path.startsWith('/api/');
  const isUploadPath = req.path === '/uploads' || req.path.startsWith('/uploads/');
  if (isApiPath || isUploadPath) return next();

  res.sendFile(path.join(resolvedClientDist, 'index.html'), (err) => {
    if (err) next(err);
  });
});

app.use((req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/') || req.path === '/uploads' || req.path.startsWith('/uploads/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  return next();
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
  }
  console.error('Unhandled server error:', err.message);
  return res.status(500).json({ error: 'Internal server error' });
});

const startServer = async () => {
  if (!JWT_SECRET || Buffer.byteLength(JWT_SECRET) < 32) {
    throw new Error('Set JWT_SECRET to a random secret of at least 32 bytes.');
  }
  pool.validateConfiguration();
  await initDb();
  return app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
};

if (require.main === module) {
  startServer().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = {
  app,
  pool,
  initDb,
  startServer,
  authMiddleware,
  checkProjectPermission,
  logActivity,
};
