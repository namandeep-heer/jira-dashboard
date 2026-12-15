/**
 * Jira Dashboard — Local Proxy Server
 * Runs on http://localhost:3131
 * Forwards /jira-api/* → your Jira instance, adding CORS headers so the browser is happy.
 *
 * Usage:  node proxy.js
 * Then open http://localhost:3131 in your browser.
 */

const express = require('express');
const fetch   = require('node-fetch');
const path    = require('path');
const http    = require('http');
const fs      = require('fs');

const app  = express();
const PORT = Number(process.env.PORT) || 3131;

// When packaged with pkg, static files live next to the executable.
const ROOT = typeof process.pkg !== 'undefined'
  ? path.dirname(process.execPath)
  : __dirname;

// Config directory for storing JSON files
const CONFIG_DIR = path.join(ROOT, 'config');
const { analyzeCache } = require('./lib/data-gaps');
const { analyzeRelease, mergeAiInsights, AI_RESPONSE_SCHEMA, adfToText } = require('./lib/release-report');
const { buildReleaseReportPptx, sanitizeFilename } = require('./lib/release-report-pptx');
const { buildReleaseReportHtml, buildTicketListHtml, htmlFilename, ticketListFilename, normalizeTicketGroupBy } = require('./lib/release-report-html');
const { createLocalStore } = require('./lib/local-store');
const { createTicketNotes } = require('./lib/ticket-notes');
const { createReleasePlanStore } = require('./lib/release-plan-store');
const { createWorkspaces } = require('./lib/workspaces');
const { createUserPreferences, GRAPH_STATE_KEYS, cleanGraphs, omitGraphState } = require('./lib/user-preferences');
const { slimDashboardState, dashboardStateForClient, preserveChangelogAuthors } = require('./lib/slim-cache');
const { createPageConfig, stripProjectEnabledFlags, retainAdminConfig } = require('./lib/page-config');
const { createConnectorLastRun } = require('./lib/connector-last-run');
const { ensureStatusPipelineFile, loadStatusPipeline } = require('./lib/status-pipeline');
const { createJiraWriteApi } = require('./lib/jira-write');
const { masterSyncTarget } = require('./lib/jira-sync');
const { createConnectorSchedule } = require('./lib/connector-schedule');
const { createScopeLockStore } = require('./lib/scope-lock-store');
const { createSyncLogStore } = require('./lib/sync-log-store');
const { fixVersionAddedAt } = require('./lib/sync-log');
const defaultProjects = require('./lib/default-projects');
const {
  describe: describeScopeLock,
  stampLockedAsOf,
  setSettings: setScopeLockSettings,
  unlockRelease,
  lockRelease,
  allowTicket,
  takePending,
  dismissPending,
  pushLog: pushScopeLog,
  messageFor: scopeLockMessage,
  cleanKey: cleanScopeKey,
} = require('./lib/scope-lock');
const { enforceScopeLock, removeLockedIssue } = require('./lib/scope-lock-run');
if (!fs.existsSync(CONFIG_DIR)) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  return fs.readFileSync(filePath, 'utf8').split(/\r?\n/).reduce((env, line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    return env;
  }, {});
}

const localEnv = loadEnvFile(path.join(CONFIG_DIR, '.env'));
const credentialEncryptionKey = process.env.JIRA_CREDENTIAL_ENCRYPTION_KEY || localEnv.JIRA_CREDENTIAL_ENCRYPTION_KEY || '';
const xaiApiKey = process.env.XAI_API_KEY || localEnv.XAI_API_KEY || '';
const adminEmail = process.env.ADMIN_EMAIL || localEnv.ADMIN_EMAIL || '';
const superadminEmail = process.env.SUPERADMIN_EMAIL || localEnv.SUPERADMIN_EMAIL || '';
const userEmail = process.env.USER_EMAIL || localEnv.USER_EMAIL || '';
const jiraBaseUrl = String(process.env.JIRA_URL || localEnv.JIRA_URL || '').replace(/\/+$/, '');
const DATA_DIR = path.join(ROOT, 'data');
const store = createLocalStore({
  dataDir: DATA_DIR,
  encryptionKey: credentialEncryptionKey,
  adminEmail,
  superadminEmail,
  userEmail,
  usersFile: path.join(CONFIG_DIR, 'users.json'),
});
const ticketNotes = createTicketNotes({ filePath: path.join(DATA_DIR, 'ticket-notes.json') });
const releasePlanStore = createReleasePlanStore({ filePath: path.join(DATA_DIR, 'release-plan.json') });
const workspaces = createWorkspaces({ filePath: path.join(DATA_DIR, 'workspaces.json') });
const userPreferences = createUserPreferences({ filePath: path.join(DATA_DIR, 'user-preferences.json') });
const pageConfig = createPageConfig({ configDir: CONFIG_DIR });
const connectorLastRun = createConnectorLastRun({
  filePath: path.join(DATA_DIR, 'connector-last-run.json'),
});
try {
  connectorLastRun.migrateFromConnectorFile(path.join(CONFIG_DIR, 'connector.json'));
} catch (err) {
  console.warn('[connector] Could not move lastRun out of connector.json:', err.message);
}
try { ensureStatusPipelineFile(CONFIG_DIR); } catch (err) {
  console.warn('[status-pipeline] Could not create config/status-pipeline.json:', err.message);
}

function persistDashboardState(state, opts) {
  const slimmed = slimDashboardState(state);
  omitGraphState(slimmed);
  preserveChangelogAuthors(slimmed, store.getSharedState());
  connectorLastRun.rememberFromState(slimmed);
  if (!opts || opts.pages !== false) pageConfig.writeFromState(slimmed);
  store.setSharedState(pageConfig.stripFromState(slimmed));
}

function loadDashboardState() {
  const merged = connectorLastRun.attach(pageConfig.mergeIntoState(store.getSharedState()));
  if (Array.isArray(merged._pageConfigErrors) && merged._pageConfigErrors.length) {
    merged._pageConfigErrors.forEach(message => console.warn('[page-config]', message));
  }
  return merged;
}

function compactStoredDashboardState() {
  const current = loadDashboardState();
  if (!current || typeof current !== 'object') return;
  const hasCache = current.cache && typeof current.cache === 'object' && Object.keys(current.cache).length;
  const hasReleaseCache = current.releaseCache && typeof current.releaseCache === 'object'
    && Object.keys(current.releaseCache).length;
  if (!hasCache && !hasReleaseCache) return;
  persistDashboardState(current, { pages: false });
}

function migrateSharedGraphSettings() {
  const state = store.getSharedState();
  if (!state || typeof state !== 'object') return;
  const snap = {};
  GRAPH_STATE_KEYS.forEach(key => {
    if (Object.prototype.hasOwnProperty.call(state, key)) snap[key] = state[key];
  });
  const graphs = cleanGraphs(snap);
  if (Object.keys(graphs).length) {
    store.listUsers().forEach(user => {
      const current = userPreferences.get(user.id);
      if (current.graphs && Object.keys(current.graphs).length) return;
      userPreferences.setGraphs(user.id, graphs);
    });
  }
  if (!GRAPH_STATE_KEYS.some(key => Object.prototype.hasOwnProperty.call(state, key))) return;
  GRAPH_STATE_KEYS.forEach(key => { delete state[key]; });
  store.setSharedState(state);
}

function migratePageConfigFromStore() {
  const stored = store.getSharedState();
  const merged = pageConfig.migrateFromStore(stored);
  if (pageConfig.hasPageKeys(stored)) {
    store.setSharedState(pageConfig.stripFromState(slimDashboardState(merged)));
  }
}

try {
  migrateSharedGraphSettings();
  const before = fs.existsSync(store.filePath) ? fs.statSync(store.filePath).size : 0;
  compactStoredDashboardState();
  migratePageConfigFromStore();
  const after = fs.existsSync(store.filePath) ? fs.statSync(store.filePath).size : 0;
  if (before && after && after < before) {
    console.log('[store] Compacted cached Jira data: '
      + Math.round(before / 1024 / 1024) + 'MB → '
      + Math.round(after / 1024 / 1024) + 'MB');
  }
} catch (err) {
  console.warn('[store] Could not compact cached Jira data:', err.message);
}

function accessTokenFrom(req) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
}

function requireUser(req, res) {
  const session = store.getSession(accessTokenFrom(req));
  if (!session) {
    res.status(401).json({ error: 'Sign in again.' });
    return null;
  }
  return session.user;
}

function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== 'admin' && user.role !== 'superadmin') {
    res.status(403).json({ error: 'Only dashboard admins can change configuration.' });
    return null;
  }
  return user;
}

function requireSuperAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== 'superadmin') {
    res.status(403).json({ error: 'Only a superadmin can change accounts.' });
    return null;
  }
  return user;
}

function sendStoreError(res, err) {
  res.status(err.status || 500).json({ error: err.message || 'Request failed' });
}

async function verifyJiraAccess(url, email, token) {
  const auth = Buffer.from(`${email}:${token}`).toString('base64');
  const upstream = await fetch(String(url || '').replace(/\/+$/, '') + '/rest/api/3/myself', {
    headers: { Accept: 'application/json', Authorization: 'Basic ' + auth },
  });
  const responseBody = await upstream.json().catch(() => ({}));
  const detail = responseBody.errorMessages?.join(' ') || responseBody.message || '';
  return {
    ok: upstream.ok,
    status: upstream.status,
    displayName: responseBody.displayName || '',
    emailAddress: responseBody.emailAddress || '',
    error: detail || (upstream.ok ? undefined : 'Jira rejected the credential check'),
  };
}

const JSON_BODY_LIMIT = '100mb';
app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

// ── CORS headers on every response ──────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  if (req.method === 'OPTIONS') { res.sendStatus(200); return; }
  next();
});

// ── Serve the dashboard HTML ─────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(ROOT, 'dashboard.html'));
});

app.get('/lib/release-milestones.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'release-milestones.js'));
});

app.get('/lib/quality-history.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'quality-history.js'));
});

app.get('/lib/scope-change.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'scope-change.js'));
});

app.get('/lib/epic-groups.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'epic-groups.js'));
});

app.get('/lib/release-plan.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'release-plan.js'));
});

app.get('/lib/resources.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'resources.js'));
});

app.get('/lib/jira-write-ui.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'jira-write-ui.js'));
});

app.get('/lib/menu.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'menu.js'));
});

app.get('/lib/clarity-dashboard.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'clarity-dashboard.js'));
});

app.get('/lib/workspace-query.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'workspace-query.js'));
});

app.get('/lib/ticket-search.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'ticket-search.js'));
});

app.get('/lib/jira-search.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'jira-search.js'));
});

app.get('/lib/default-projects.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'default-projects.js'));
});

app.get('/lib/connector-windows.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'lib', 'connector-windows.js'));
});

// ── Health check endpoint ─────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', message: 'Proxy is running' });
});

app.get('/config/app', (req, res) => {
  if (!jiraBaseUrl) {
    res.status(503).json({ error: 'JIRA_URL is not configured in config/.env' });
    return;
  }
  res.json({ jiraUrl: jiraBaseUrl });
});

app.get('/config/status-pipeline', (req, res) => {
  const loaded = loadStatusPipeline(CONFIG_DIR);
  if (loaded.error) console.warn('[status-pipeline]', loaded.error);
  res.setHeader('Cache-Control', 'no-store');
  res.json(loaded.public);
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const jiraToken = String(req.body?.jiraToken || '').trim();
    if (!jiraBaseUrl) { res.status(503).json({ error: 'JIRA_URL is not configured' }); return; }
    if (!credentialEncryptionKey) { res.status(503).json({ error: 'JIRA_CREDENTIAL_ENCRYPTION_KEY is missing' }); return; }
    if (!jiraToken) { res.status(400).json({ error: 'Jira API token is required' }); return; }
    const check = await verifyJiraAccess(jiraBaseUrl, email, jiraToken);
    if (!check.ok) {
      res.status(400).json({ error: 'Jira access could not be verified. Check the URL, email, and API token.' });
      return;
    }
    const user = store.createUser({ email, password });
    store.claimCredentialsForUser(user.id, email);
    store.upsertCredentials(user.id, { jiraUrl: jiraBaseUrl, jiraEmail: email, token: jiraToken });
    res.json(store.createSession(user));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    res.json(store.login({ email, password }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/auth/logout', (req, res) => {
  store.destroySession(accessTokenFrom(req));
  res.json({ ok: true });
});

app.get('/api/auth/session', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json({ user });
});

app.get('/api/users', (req, res) => {
  const user = requireAdmin(req, res);
  if (!user) return;
  try {
    res.json({ users: store.listRoleDirectory() });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/workspace-users', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json({ users: store.listUsers().map(row => ({ email: row.email })) });
});

app.post('/api/users', (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  try {
    res.json({ user: store.assignDirectoryRole(user.role, req.body?.email, req.body?.role, user.email) });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.delete('/api/users', (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  try {
    const removed = store.deleteDirectoryUser(user.email, req.body && req.body.email);
    if (removed.userId) userPreferences.forget(removed.userId);
    res.json({ ok: true, email: removed.email });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/users/:id/role', (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  try {
    const target = store.listUsers().find(row => row.id === req.params.id);
    if (target && target.email === user.email) {
      res.status(403).json({ error: 'You cannot change your own role.' });
      return;
    }
    res.json({ user: store.setUserRole(req.params.id, req.body?.role) });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/dashboard', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    const credentials = store.getCredentials(user.id, { decrypt: true });
    if (credentials) {
      const check = await verifyJiraAccess(credentials.jiraUrl || jiraBaseUrl, credentials.jiraEmail, credentials.token);
      if (!check.ok) {
        store.destroySession(accessTokenFrom(req));
        res.status(401).json({
          error: check.error
            ? `Jira rejected the saved credentials (${check.status}): ${check.error}`
            : 'Your Jira access is no longer valid. Update your Jira credentials before signing in.',
          status: check.status,
          code: 'JIRA_CREDENTIALS_INVALID',
        });
        return;
      }
    }
    res.json({
      user,
      jiraUrl: jiraBaseUrl,
      credentials: credentials ? {
        jiraUrl: credentials.jiraUrl || jiraBaseUrl,
        jiraEmail: credentials.jiraEmail,
        token: credentials.token,
      } : null,
      state: dashboardStateForClient(loadDashboardState()),
      masterJira: masterJiraForClient(user),
    });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/dashboard/state', (req, res) => {
  const user = requireAdmin(req, res);
  if (!user) return;
  if (!req.body?.state || typeof req.body.state !== 'object') {
    res.status(400).json({ error: 'Missing state object' });
    return;
  }
  try {
    const state = req.body.state;
    if (!req.body.includeCache) {
      const current = store.getSharedState();
      if (current && current.releaseCache && typeof current.releaseCache === 'object') {
        state.releaseCache = current.releaseCache;
      }
    }
    if (user.role !== 'superadmin') stripProjectEnabledFlags(retainAdminConfig(loadDashboardState(), state, user));
    persistDashboardState(state);
    res.json({ ok: true });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/ticket-notes', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.list());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/ticket-notes/:key', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.get(req.params.key));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/ticket-notes/:key/note', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.setNote(req.params.key, {
      note: req.body?.note,
      author: user.email,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/ticket-notes/:key/comments', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.addComment(req.params.key, {
      body: req.body?.body,
      author: user.email,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/ticket-notes/:key/comments/:commentId', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.updateComment(req.params.key, req.params.commentId, {
      body: req.body?.body,
      author: user.email,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.delete('/api/ticket-notes/:key/comments/:commentId', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(ticketNotes.deleteComment(req.params.key, req.params.commentId, {
      author: user.email,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/workspaces', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.list(user.email));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/workspaces', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.create({ name: req.body?.name, author: user.email }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/workspaces/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.rename(req.params.id, { name: req.body?.name, actor: user.email }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.delete('/api/workspaces/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.remove(req.params.id, user.email));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/workspaces/:id/share', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!store.findUserByEmail(email)) {
    res.status(400).json({ error: 'No dashboard account uses that email.' });
    return;
  }
  try {
    res.json(workspaces.setShare(req.params.id, { email, access: req.body?.access, actor: user.email }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/workspaces/:id/share/remove', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.clearShare(req.params.id, { email: req.body?.email, actor: user.email }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/workspaces/:id/items', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.addItems(req.params.id, {
      keys: req.body?.keys,
      items: req.body?.items,
      author: user.email,
      actor: user.email,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/workspaces/:id/items/remove', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(workspaces.removeItems(req.params.id, { keys: req.body?.keys, actor: user.email }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/release-plan', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(releasePlanStore.list());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/release-plan', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(releasePlanStore.saveRelease(req.body?.release, req.body || {}));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/user-preferences', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.get(user.id));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/project-sorts/:projectKey', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json(userPreferences.setProjectSort(user.id, req.params.projectKey, body.levels, {
      inherit: body.inherit === true,
      none: body.none === true,
    }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/sort-configs/:category', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setSortConfigs(user.id, req.params.category, req.body?.configs));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/column-widths/:projectKey', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setColumnWidths(user.id, req.params.projectKey, req.body?.widths));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/column-freeze/:projectKey', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const value = Object.prototype.hasOwnProperty.call(body, 'freeze') ? body.freeze : body.column;
    res.json(userPreferences.setColumnFreeze(user.id, req.params.projectKey, value));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/column-views/:projectKey', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setColumnViews(user.id, req.params.projectKey, req.body?.columnViews));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/group-by-epic', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setGroupByEpic(user.id, req.body?.enabled));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/ticket-viewer', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setTicketViewer(user.id, req.body?.enabled));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/show-bounced', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setShowBounced(user.id, req.body?.enabled));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/graphs', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setGraphs(user.id, req.body?.graphs));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/hidden-projects', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setHiddenProjects(user.id, req.body?.keys));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/menu', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setMenu(user.id, req.body?.menu));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.put('/api/user-preferences/phase-visibility', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    res.json(userPreferences.setPhaseVisibility(user.id, req.body?.label, req.body?.enabled));
  } catch (err) {
    sendStoreError(res, err);
  }
});

async function jiraFetchForUser(creds, method, apiPath, body) {
  if (!jiraBaseUrl) {
    const err = new Error('JIRA_URL is not configured');
    err.status = 503;
    throw err;
  }
  let upstream;
  try {
    upstream = await fetch(jiraBaseUrl + apiPath, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${creds.jiraEmail}:${creds.token}`).toString('base64'),
      },
      body: body == null ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    const wrapped = new Error('Could not reach Jira. ' + (err.message || ''));
    wrapped.status = 502;
    throw wrapped;
  }
  const text = await upstream.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { json = null; }
  }
  return { ok: upstream.ok, status: upstream.status, json, text };
}

const scopeLockStore = createScopeLockStore({
  file: path.join(CONFIG_DIR, 'scope-lock.json'),
  secretFile: path.join(ROOT, 'data', 'scope-lock-mail.json'),
});
const syncLogStore = createSyncLogStore({
  file: path.join(ROOT, 'data', 'sync-log.json'),
});

function recordSyncRun(run) {
  return syncLogStore.append(run);
}

function jobsFromSyncPairs(pairs) {
  return (Array.isArray(pairs) ? pairs : []).map(line => {
    const parts = String(line || '').split(' · ');
    const release = (parts[0] || '').trim();
    const projectName = (parts[1] || '').trim();
    const issues = parseInt(parts[2], 10) || 0;
    const project = defaultProjects.find(item => item.name === projectName);
    if (!release || !projectName) return null;
    return {
      release,
      project: project ? project.key : '',
      projectName,
      status: 'ok',
      issues,
      addedKnown: false,
      added: [],
    };
  }).filter(Boolean);
}

// The log started after syncs were already running. Keep the latest saved sync
// when the log file was never written, including tickets still waiting.
// A saved run with no jobs gets the project list from that same sync.
function backfillSyncLog() {
  let stored = null;
  try {
    stored = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'connector-last-run.json'), 'utf8'));
  } catch (err) {
    return;
  }
  const summary = stored && stored.summary;
  if (!summary || !(Number(summary.at) > 0)) return;
  const current = syncLogStore.list();
  const jobs = jobsFromSyncPairs(summary.pairs);
  const existing = current.runs[0];
  if (existing && Number(existing.at) === Number(summary.at)) {
    if (existing.jobCount) return;
    const full = syncLogStore.read(existing.id);
    if (!full) return;
    full.jobs = jobs;
    syncLogStore.saveRun(full);
    return;
  }
  if (current.runs.length) return;
  const config = scopeLockStore.load();
  const mode = summary.mode === 'schedule' ? 'schedule' : 'manual';
  syncLogStore.append({
    at: summary.at,
    mode,
    actor: mode === 'schedule' ? 'System' : 'Someone',
    releases: summary.releases,
    projects: summary.projects,
    synced: summary.synced,
    skipped: summary.skipped,
    failed: summary.failed,
    issues: summary.issues,
    cancelled: !!summary.cancelled,
    scopeMode: config.mode,
    items: (config.pending || []).map(item => Object.assign({ status: 'pending' }, item)),
    jobs,
  });
}

function fillSyncLogAddedAt() {
  if (!syncLogStore.hasPendingAddedAt()) return;
  const state = loadDashboardState();
  const cache = state && state.releaseCache;
  if (!cache || typeof cache !== 'object') return;
  const byKey = new Map();
  Object.keys(cache).forEach(release => {
    const bucket = cache[release];
    Object.keys(bucket || {}).forEach(projectKey => {
      const project = bucket[projectKey];
      (project && project.issues || []).forEach(issue => {
        const key = String(issue && issue.key || '').toUpperCase();
        if (key) byKey.set(release + '\n' + key, issue);
      });
    });
  });
  syncLogStore.withPendingAddedAt(run => {
    let changed = false;
    (run.items || []).forEach(item => {
      if (item.addedAt) return;
      const at = fixVersionAddedAt(byKey.get(item.release + '\n' + item.key), item.release);
      if (!at) return;
      item.addedAt = at;
      changed = true;
    });
    (run.jobs || []).forEach(job => {
      (job.added || []).forEach(ticket => {
        if (ticket.addedAt) return;
        const at = fixVersionAddedAt(byKey.get(job.release + '\n' + ticket.key), job.release);
        if (!at) return;
        ticket.addedAt = at;
        changed = true;
      });
    });
    return changed;
  });
}

try {
  backfillSyncLog();
  fillSyncLogAddedAt();
} catch (err) {
  console.warn('[sync-log]', err.message || err);
}

function scopeLockJira(method, apiPath, body) {
  const master = store.getMasterCredentials({ decrypt: true });
  if (!master || !master.token || !master.jiraEmail) {
    const err = new Error('A superadmin must save the master Jira token before scope lock can update Jira.');
    err.status = 400;
    throw err;
  }
  return jiraFetchForUser(master, method, apiPath, body);
}

function writeReleaseLockDates(state) {
  const filePath = path.join(CONFIG_DIR, 'releases.json');
  let current;
  try {
    current = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.warn('[scope-lock] Could not store locked as of dates:', err.message || err);
    return;
  }
  if (!current || typeof current !== 'object' || !Array.isArray(state && state.releases)) return;
  current.releases = state.releases;
  const next = JSON.stringify(current, null, 2) + '\n';
  const tmp = filePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, next);
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}

function rememberLockedAsOf(state) {
  if (!stampLockedAsOf(state && state.releases, new Date())) return state;
  try { writeReleaseLockDates(state); } catch (err) {
    console.warn('[scope-lock] Could not store locked as of dates:', err.message || err);
  }
  return state;
}

function scopeLockOptions() {
  return {
    loadConfig: () => scopeLockStore.load(),
    saveConfig: config => scopeLockStore.save(config),
    loadPass: () => scopeLockStore.loadPass(),
    loadState: loadDashboardState,
    saveState: state => persistDashboardState(state, { pages: false }),
    saveReleases: writeReleaseLockDates,
    jira: scopeLockJira,
  };
}

function allowLockedNames(issueKey, names) {
  const key = cleanScopeKey(issueKey);
  if (!key) return;
  const view = describeScopeLock(loadDashboardState() || {}, scopeLockStore.load(), new Date());
  const project = String(key.split('-')[0] || '');
  (names || []).forEach(name => {
    const release = String(name || '').trim();
    const row = (view.releases || []).find(item => item && item.name === release);
    if (!row) return;
    const known = (row.projects || []).find(item => item && item.key === project);
    const status = known ? known.status : row.status;
    if (status !== 'locked') return;
    scopeLockStore.save(allowTicket(scopeLockStore.load(), release, key));
  });
}

let connectorSchedule = createConnectorSchedule({
  loadState: loadDashboardState,
  saveState: state => persistDashboardState(state, { pages: false }),
  enforceScopeLock: state => enforceScopeLock(Object.assign({ state, now: new Date() }, scopeLockOptions())),
  recordSync: recordSyncRun,
  jira: (method, apiPath, body) => {
    const master = store.getMasterCredentials({ decrypt: true });
    if (!master || !master.token || !master.jiraEmail) {
      const err = new Error('A superadmin must save the master Jira token before syncing.');
      err.status = 400;
      throw err;
    }
    return jiraFetchForUser(master, method, apiPath, body);
  },
});

function configuredCreateFields() {
  const empty = { scopeFieldId: '', peopleFieldIds: { product: '', development: '', partner: '' } };
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'fields.json'), 'utf8'));
    const ids = raw && raw.customIds ? raw.customIds : {};
    function one(key) {
      const id = ids[key];
      return typeof id === 'string' && /^customfield_\d+$/.test(id) ? id : '';
    }
    return {
      scopeFieldId: one('cf_scope'),
      peopleFieldIds: {
        product: one('cf_product'),
        development: one('cf_dev'),
        partner: one('cf_devpart'),
      },
    };
  } catch (err) {
    return empty;
  }
}

const configuredCreate = configuredCreateFields();
const jiraWrite = createJiraWriteApi({
  jiraFetch: jiraFetchForUser,
  loadState: loadDashboardState,
  saveState: state => persistDashboardState(state, { pages: false }),
  scopeFieldId: configuredCreate.scopeFieldId,
  peopleFieldIds: configuredCreate.peopleFieldIds,
});

function credentialsForWrite(user, res) {
  const credentials = store.getCredentials(user.id, { decrypt: true });
  if (!credentials || !credentials.token || !credentials.jiraEmail) {
    res.status(400).json({ error: 'Save a Jira API token before editing tickets.' });
    return null;
  }
  return credentials;
}

async function handleJiraWrite(req, res, fn) {
  const user = requireUser(req, res);
  if (!user) return;
  const credentials = credentialsForWrite(user, res);
  if (!credentials) return;
  try {
    res.json(await fn(credentials));
  } catch (err) {
    const status = err.status || 502;
    res.status(status).json({
      error: err.message || 'Jira request failed',
      updated: err.updated,
      live: err.live,
      wrote: !!err.wrote,
    });
  }
}

app.get('/api/jira/issue/:key', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.issueBrief(creds, req.params.key, req.query.field));
});

app.get('/api/jira/issue/:key/transitions', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.transitions(creds, req.params.key));
});

app.get('/api/jira/issue/:key/meta', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.fieldMeta(creds, req.params.key, req.query.field));
});

app.get('/api/jira/issue/:key/versions', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.versions(creds, req.params.key));
});

app.get('/api/jira/versions', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.versionCatalog(creds, req.query.projects));
});

app.get('/api/jira/users', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.users(creds, {
    query: req.query.query,
    issueKey: req.query.issueKey,
    fieldId: req.query.fieldId,
  }));
});

app.get('/api/jira/create-meta', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.createMeta(creds, req.query.projectKey, req.query.issueTypeId));
});

app.post('/api/jira/issues', (req, res) => {
  handleJiraWrite(req, res, async creds => {
    const result = await jiraWrite.createIssue(creds, req.body);
    const session = store.getSession(accessTokenFrom(req));
    if (session && session.user && session.user.role === 'superadmin' && result && result.issue) {
      allowLockedNames(result.issue.key, (req.body && req.body.places || []).map(place => place && place.release));
    }
    return result;
  });
});

app.post('/api/jira/issue/:key', (req, res) => {
  handleJiraWrite(req, res, async creds => {
    const result = await jiraWrite.applyChange(creds, req.params.key, req.body);
    const session = store.getSession(accessTokenFrom(req));
    if (session && session.user && session.user.role === 'superadmin' && req.body && req.body.type === 'versions') {
      allowLockedNames(req.params.key, (req.body.versions || []).map(version => version && version.name));
    }
    return result;
  });
});

app.post('/api/jira/issue/:key/comment', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.addComment(creds, req.params.key, req.body?.body).then(comment => ({ comment })));
});

app.delete('/api/jira/issue/:key', (req, res) => {
  handleJiraWrite(req, res, creds => jiraWrite.deleteIssue(creds, req.params.key));
});

app.put('/api/credentials', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const email = String(req.body?.email || '').trim();
  const token = String(req.body?.token || '').trim();
  if (!email || !token) {
    res.status(400).json({ error: 'Jira email and API token are required' });
    return;
  }
  try {
    const check = await verifyJiraAccess(jiraBaseUrl, email, token);
    if (!check.ok) {
      res.status(400).json({ error: 'Jira rejected that email and API token.' });
      return;
    }
    store.upsertCredentials(user.id, {
      jiraUrl: jiraBaseUrl,
      jiraEmail: email,
      token,
    });
    res.json({ ok: true, jiraEmail: email });
  } catch (err) {
    sendStoreError(res, err);
  }
});

function masterJiraForClient(user) {
  const status = store.publicMasterCredentials();
  if (!user || user.role !== 'superadmin') return { configured: status.configured };
  const master = store.getMasterCredentials({ decrypt: true });
  return {
    configured: status.configured,
    jiraEmail: status.jiraEmail,
    updatedAt: status.updatedAt,
    token: master && master.token ? master.token : '',
  };
}

app.get('/api/jira/master', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json(masterJiraForClient(user));
});

app.put('/api/jira/master', async (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  const email = String(req.body?.email || '').trim();
  const token = String(req.body?.token || '').trim();
  if (!email || !token) {
    res.status(400).json({ error: 'Jira email and API token are required' });
    return;
  }
  try {
    const check = await verifyJiraAccess(jiraBaseUrl, email, token);
    if (!check.ok) {
      res.status(400).json({ error: 'Jira rejected that email and API token.' });
      return;
    }
    res.json(store.setMasterCredentials({ jiraUrl: jiraBaseUrl, jiraEmail: email, token }));
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/jira/master/test', async (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  const typedEmail = String(req.body?.email || '').trim();
  const typedToken = String(req.body?.token || '').trim();
  let email = typedEmail;
  let token = typedToken;
  if (!token) {
    const master = store.getMasterCredentials({ decrypt: true });
    if (!master || !master.token || !master.jiraEmail) {
      res.status(400).json({ error: 'Save a master Jira token before testing it.' });
      return;
    }
    email = master.jiraEmail;
    token = master.token;
  }
  if (!email) {
    res.status(400).json({ error: 'Jira email and API token are required' });
    return;
  }
  try {
    const check = await verifyJiraAccess(jiraBaseUrl, email, token);
    if (!check.ok) {
      res.status(400).json({ error: 'Jira rejected that email and API token.' });
      return;
    }
    res.json({
      ok: true,
      displayName: check.displayName || '',
      emailAddress: check.emailAddress || email,
    });
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/connector/schedule', (req, res) => {
  const user = requireUser(req, res);
  if (!user || !connectorSchedule) return;
  res.json(connectorSchedule.status());
});

app.get('/api/connector/schedule/cache', (req, res) => {
  const user = requireUser(req, res);
  if (!user || !connectorSchedule) return;
  const status = connectorSchedule.status();
  res.json({ generation: status.generation, releaseCache: connectorSchedule.cache() });
});

app.post('/api/connector/schedule/hold', (req, res) => {
  const user = requireUser(req, res);
  if (!user || !connectorSchedule) return;
  res.json(connectorSchedule.hold());
});

app.delete('/api/connector/schedule/hold', (req, res) => {
  const user = requireUser(req, res);
  if (!user || !connectorSchedule) return;
  res.json(connectorSchedule.release());
});

app.post('/api/connector/schedule/cancel', (req, res) => {
  const user = requireUser(req, res);
  if (!user || !connectorSchedule) return;
  res.json(connectorSchedule.cancel());
});

function scopeLockResponse() {
  const state = rememberLockedAsOf(loadDashboardState() || {});
  const view = describeScopeLock(state, scopeLockStore.load(), new Date());
  view.mail.passSet = !!scopeLockStore.loadPass();
  return view;
}

app.get('/api/scope-lock', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(scopeLockResponse());
});

app.put('/api/scope-lock', (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    scopeLockStore.save(setScopeLockSettings(scopeLockStore.load(), req.body || {}));
    const pass = req.body && req.body.mail && req.body.mail.pass;
    if (pass) scopeLockStore.savePass(String(pass));
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/scope-lock/unlock', (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    scopeLockStore.save(unlockRelease(scopeLockStore.load(), req.body && req.body.release, req.body && req.body.project));
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/scope-lock/lock', (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    scopeLockStore.save(lockRelease(scopeLockStore.load(), req.body && req.body.release, req.body && req.body.project));
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/scope-lock/allow', (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    scopeLockStore.save(allowTicket(scopeLockStore.load(), req.body && req.body.release, req.body && req.body.key));
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/scope-lock/dismiss', (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    const id = req.body && req.body.id;
    scopeLockStore.save(dismissPending(scopeLockStore.load(), id));
    syncLogStore.updateItem(id, { status: 'kept', detail: 'Left on the release.' });
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.post('/api/scope-lock/approve', async (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    const taken = takePending(scopeLockStore.load(), req.body && req.body.id);
    scopeLockStore.save(taken.config);
    try {
      const detail = await removeLockedIssue(scopeLockOptions(), taken.item);
      scopeLockStore.save(pushScopeLog(scopeLockStore.load(), taken.item, 'removed', detail));
      syncLogStore.updateItem(taken.item.id, { status: 'removed', detail });
    } catch (err) {
      const restored = scopeLockStore.load();
      restored.pending = restored.pending.concat(taken.item);
      const detail = err.message || 'Jira update failed.';
      scopeLockStore.save(pushScopeLog(restored, taken.item, 'failed', detail));
      syncLogStore.updateItem(taken.item.id, { status: 'failed', detail });
      throw err;
    }
    res.json(scopeLockResponse());
  } catch (err) {
    sendStoreError(res, err);
  }
});

app.get('/api/sync-log', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = syncLogStore.list();
  res.json({
    runs: data.runs.map(run => {
      const next = Object.assign({}, run);
      delete next.needsAddedAt;
      return next;
    }),
  });
});

app.get('/api/sync-log/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const run = syncLogStore.read(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'That sync was not found.' });
    return;
  }
  res.json({ run });
});

app.post('/api/sync-log', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const body = req.body || {};
  let scope = { mode: 'manual', items: [] };
  let scopeError = '';
  try {
    scope = await enforceScopeLock(Object.assign({ state: loadDashboardState() || {}, now: new Date() }, scopeLockOptions())) || scope;
  } catch (err) {
    scopeError = err.message || 'Scope check failed.';
  }
  let run = null;
  try {
    run = recordSyncRun({
      at: body.at,
      mode: 'manual',
      actor: user.email || 'Someone',
      releases: body.releases,
      projects: body.projects,
      synced: body.synced,
      skipped: body.skipped,
      failed: body.failed,
      issues: body.issues,
      cancelled: body.cancelled,
      scopeMode: scope.mode,
      scopeError,
      items: scope.items || [],
      jobs: body.jobs,
    });
  } catch (err) {
    console.warn('[sync-log] Could not record manual sync:', err.message || err);
    sendStoreError(res, err);
    return;
  }
  console.log('[sync-log] Manual sync recorded for ' + (user.email || 'someone')
    + ': ' + (Number(body.synced) || 0) + ' synced, ' + (Number(body.failed) || 0) + ' failed, '
    + (Number(body.issues) || 0) + ' issues');
  res.json({ run, scopeError });
});

app.post('/api/jira/sync', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  let target;
  try {
    target = masterSyncTarget(req.body || {});
  } catch (err) {
    sendStoreError(res, err);
    return;
  }
  const credentials = store.getCredentials(user.id, { decrypt: true });
  if (!credentials || !credentials.token || !credentials.jiraEmail) {
    res.status(400).json({ error: 'Save your Jira API token before syncing.' });
    return;
  }
  try {
    const upstream = await jiraFetchForUser(credentials, target.method, target.path, target.body);
    const payload = upstream.json != null ? JSON.stringify(upstream.json) : (upstream.text || '');
    res.status(upstream.status).type('application/json').send(payload);
  } catch (err) {
    sendStoreError(res, err);
  }
});

function issueDescriptionText(issue) {
  const raw = issue?.fields?.description;
  if (raw == null || raw === '') return '';
  if (typeof raw === 'string') return raw;
  return adfToText(raw);
}

function compactTicketsForAi(projects, max = 80) {
  const rows = [];
  (projects || []).forEach(p => {
    (p.issues || []).forEach(issue => {
      const f = issue.fields || {};
      const desc = issueDescriptionText(issue).replace(/\s+/g, ' ').trim().slice(0, 700);
      rows.push({
        project: p.project?.key || p.project?.name || '',
        key: issue.key,
        summary: f.summary || '',
        type: f.issuetype?.name || f.issuetype?.value || '',
        priority: f.priority?.name || '',
        status: f.status?.name || '',
        description: desc,
      });
    });
  });
  rows.sort((a, b) => Number(!!b.description) - Number(!!a.description));
  return rows.slice(0, max);
}

async function enrichReleaseReportWithAi(report, body) {
  if (!xaiApiKey) {
    return { report, ai: { used: false, reason: 'XAI_API_KEY is not configured on the proxy' } };
  }
  const tickets = compactTicketsForAi(body.projects);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const payload = {
      model: 'grok-4.6',
      messages: [
        {
          role: 'system',
          content: (() => {
            const quality = (report.projects || []).some(p => p.insightKind === 'quality');
            const delivery = (report.projects || []).some(p => p.insightKind !== 'quality');
            if (quality && !delivery) {
              return 'You write internal quality briefings for market releases and their patches. These projects are bugs and support tickets, not feature deliverables. Focus on severity, aging, unassigned work, customer-impacting defects, and what must be fixed before a patch ships. Never invent tickets, dates, or metrics. Do not describe bugs as high-value features. If a ticket description is thin, say so rather than guessing.';
            }
            if (quality && delivery) {
              return 'You write internal company all-hands briefings for software releases. Be specific and factual. Use business language, not Jira jargon. Never invent tickets, dates, or metrics. High-value work is customer impact, contractual commitments, large capabilities, compliance/security, or work that unblocks other teams — not ticket volume. Some projects are Quality (bugs and support tickets for patches): for those, write about defects, aging, and must-fix items — not feature value. If a ticket description is thin, say so rather than guessing.';
            }
            return 'You write internal company all-hands briefings for software releases. Be specific and factual. Use business language, not Jira jargon. Never invent tickets, dates, or metrics. High-value work is customer impact, contractual commitments, large capabilities, compliance/security, or work that unblocks other teams — not ticket volume. If a ticket description is thin, say so rather than guessing.';
          })(),
        },
        {
          role: 'user',
          content: JSON.stringify({
            releaseName: report.releaseName,
            reportKind: report.reportKind,
            portfolio: report.portfolio,
            projectSummaries: (report.projects || []).map(p => ({
              name: p.projectName,
              insightKind: p.insightKind || 'delivery',
              progress: p.progress,
              quality: p.quality,
              heuristicThemes: p.delivered?.themes,
              heuristicHighValue: p.highValue,
              heuristicMustFix: p.mustFix,
              heuristicRisks: p.risks,
              narrative: p.narrative,
            })),
            tickets,
          }),
        },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'release_report_insights',
          schema: AI_RESPONSE_SCHEMA,
          strict: true,
        },
      },
    };
    const upstream = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + xaiApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const json = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = json.error?.message || json.error || `HTTP ${upstream.status}`;
      return { report, ai: { used: false, reason: 'SpaceXAI request failed: ' + String(detail).slice(0, 240) } };
    }
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      return { report, ai: { used: false, reason: 'SpaceXAI returned an empty response' } };
    }
    const insights = typeof content === 'string' ? JSON.parse(content) : content;
    return { report: mergeAiInsights(report, insights), ai: { used: true } };
  } catch (err) {
    const reason = err.name === 'AbortError' ? 'SpaceXAI request timed out' : (err.message || 'SpaceXAI request failed');
    return { report, ai: { used: false, reason } };
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/release-report/status', (req, res) => {
  res.json({ aiAvailable: !!xaiApiKey });
});

app.post('/api/release-report', async (req, res) => {
  try {
    const body = req.body || {};
    if (!Array.isArray(body.projects) || !body.projects.length) {
      res.status(400).json({ error: 'Select at least one project with synced issues' });
      return;
    }
    let report = analyzeRelease(body);
    if (body.useAi) {
      const enriched = await enrichReleaseReportWithAi(report, body);
      report = enriched.report;
      report.ai = enriched.ai;
    } else {
      report.ai = { used: false };
    }
    res.json(report);
  } catch (err) {
    console.error('[release-report]', err.message);
    res.status(500).json({ error: err.message || 'Could not build release report' });
  }
});

app.post('/api/release-report/pptx', async (req, res) => {
  try {
    const report = req.body?.report;
    if (!report || !Array.isArray(report.projects) || !report.projects.length) {
      res.status(400).json({ error: 'Missing generated report' });
      return;
    }
    const buf = await buildReleaseReportPptx(report, req.body?.options, req.body?.qualityReport, req.body?.scopeChange);
    const name = sanitizeFilename(report.releaseName) + '-release-report.pptx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(buf);
  } catch (err) {
    console.error('[release-report-pptx]', err.message);
    const missing = /cannot find module ['"]pptxgenjs['"]/i.test(String(err.message || ''));
    res.status(500).json({
      error: missing
        ? "Cannot find module 'pptxgenjs'. From the Jira Dashboard folder run `npm install`, then restart the app."
        : (err.message || 'Could not build PowerPoint'),
    });
  }
});

app.post('/api/export/html', (req, res) => {
  try {
    const tickets = req.body?.tickets;
    if (!Array.isArray(tickets)) {
      res.status(400).json({ error: 'Missing tickets' });
      return;
    }
    const title = String(req.body.title || 'Tickets').slice(0, 120);
    const html = buildTicketListHtml({
      title,
      kicker: String(req.body.kicker || 'Filtered ticket list').slice(0, 160),
      tickets,
      groupBy: normalizeTicketGroupBy(req.body.groupBy || 'project-status'),
      jiraBaseUrl: String(req.body.jiraBaseUrl || '').replace(/\/+$/, ''),
      toolbarMeta: String(req.body.toolbarMeta || ''),
    });
    const name = ticketListFilename(title);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(html);
  } catch (err) {
    console.error('[export-html]', err.message);
    res.status(500).json({ error: err.message || 'Could not build ticket HTML' });
  }
});

app.post('/api/release-report/html', (req, res) => {
  try {
    const report = req.body?.report;
    if (!report || !Array.isArray(report.projects) || !report.projects.length) {
      res.status(400).json({ error: 'Missing generated report' });
      return;
    }
    const groupBy = normalizeTicketGroupBy(req.body.groupBy || report.ticketGroupBy);
    const html = buildReleaseReportHtml(report, {
      groupBy,
      jiraBaseUrl: String(req.body.jiraBaseUrl || '').replace(/\/+$/, ''),
    });
    const name = htmlFilename(report);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(html);
  } catch (err) {
    console.error('[release-report-html]', err.message);
    res.status(500).json({ error: err.message || 'Could not build ticket HTML' });
  }
});

// Analyze cached dashboard data (POST { cache: S.cache })
app.post('/api/analyze-data-gaps', (req, res) => {
  try {
    const cache = req.body?.cache;
    if (!cache || typeof cache !== 'object') {
      res.status(400).json({ error: 'Missing cache object in request body' });
      return;
    }
    const report = analyzeCache(cache, req.body?.fieldEst, req.body?.fieldAct);
    console.log('[data-gaps]', JSON.stringify(report, null, 2));
    res.json(report);
  } catch (err) {
    console.error('[analyze-data-gaps]', err.message);
    res.status(500).json({ error: err.message });
  }
});



// ── Proxy route: /jira-api/<encoded-jira-base-url>/<rest-of-path> ────────────
//
// The dashboard calls:
//   GET /jira-api?target=https://xxx.atlassian.net/rest/api/3/search?jql=...
//
// The proxy strips /jira-api, forwards to the real Jira URL, and returns the result.

app.all('/jira-api', async (req, res) => {
  const target = req.query.target;
  if (!target) { res.status(400).json({ error: 'Missing ?target= param' }); return; }

  // Authorization header forwarded from dashboard
  const auth = req.headers['authorization'] || req.headers['Authorization'];

  const headers = {
    'Accept':        'application/json',
    'Content-Type':  'application/json',
  };
  if (auth) headers['Authorization'] = auth;

  try {
    const method = req.method === 'OPTIONS' ? 'GET' : req.method;
    const upstream = await fetch(target, {
      method,
      headers,
      body: ['POST','PUT','PATCH'].includes(method) ? JSON.stringify(req.body) : undefined,
    });

    const contentType = upstream.headers.get('content-type') || '';
    const body = await upstream.text();

    res.status(upstream.status)
       .set('Content-Type', contentType || 'application/json')
       .send(body);
  } catch (err) {
    console.error('[proxy error]', err.message);
    res.status(502).json({ error: 'Proxy fetch failed: ' + err.message });
  }
});

// ── SPA fallback — deep-linked client routes serve dashboard.html ─────────────
app.get('*', (req, res, next) => {
  const p = req.path || '';
  if (p.startsWith('/jira-api') || p.startsWith('/config') || p.startsWith('/api/') || p.startsWith('/lib/') || p === '/health') {
    return next();
  }
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(ROOT, 'dashboard.html'));
});

app.use((err, req, res, next) => {
  if (!err) { next(); return; }
  const tooLarge = err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413;
  if (tooLarge) {
    console.warn('[proxy] Request too large:', req.method, req.originalUrl || req.url);
    if (!res.headersSent) {
      res.status(413).json({ error: 'Request is too large. Refresh the dashboard and try again.' });
    }
    return;
  }
  console.error('[proxy]', err);
  if (!res.headersSent) {
    res.status(err.status || 500).json({ error: err.message || 'Request failed' });
  }
});

// ── Start ────────────────────────────────────────────────────────────────────
const server = http.createServer(app);
function onListen() {
  if (connectorSchedule) connectorSchedule.start();
  console.log('');
  console.log('  ✓  Jira Dashboard proxy running');
  console.log('  →  Open http://localhost:' + PORT + ' in your browser');
  console.log('');
  console.log('  Local data: ' + DATA_DIR);
  console.log('  Keep this terminal open while using the dashboard.');
  console.log('  Press Ctrl+C to stop.');
  console.log('');

  if (process.env.JIRA_DASHBOARD_NO_OPEN === '1') return;
  try {
    const open = require('open');
    Promise.resolve(open('http://localhost:' + PORT)).catch(() => {});
  } catch (e) {}
}
if (process.env.HOST) server.listen(PORT, process.env.HOST, onListen);
else server.listen(PORT, onListen);

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error('  ✗  Port ' + PORT + ' is already in use. Stop the other process or change PORT in proxy.js.');
  } else {
    console.error('  ✗  Server error:', err.message);
  }
  process.exit(1);
});
