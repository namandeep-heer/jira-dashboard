/**
 * File-backed local store for dashboard accounts, sessions, Jira credentials,
 * and shared workspace state. No extra database process or npm native addon.
 *
 * Data lives in data/store.json next to the app (or the standalone executable).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LAST_SEEN_SAVE_MS = 5 * 60 * 1000;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function emptyStore() {
  return {
    version: 1,
    users: [],
    sessions: [],
    credentials: [],
    masterCredentials: null,
    sharedState: { id: 1, state: {}, updatedAt: null },
  };
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function emailSet(value) {
  const emails = new Set();
  String(value || '').split(/[,;\s]+/).forEach(part => {
    const email = normalizeEmail(part);
    if (email) emails.add(email);
  });
  return emails;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function canonicalRole(value) {
  const role = String(value || '').trim().toLowerCase();
  if (role === 'user' || role === 'viewer') return 'viewer';
  if (role === 'admin' || role === 'superadmin') return role;
  return null;
}

function roleFileLabel(role) {
  return role === 'viewer' ? 'user' : role;
}

function atomicWriteJson(filePath, value, space) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, space), 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}

const DASHBOARD_ROLES = ['viewer', 'admin', 'superadmin'];

function createLocalStore(options) {
  const dataDir = options.dataDir;
  const filePath = options.filePath || path.join(dataDir, 'store.json');
  const encryptionKey = options.encryptionKey || '';
  const superadminEmails = emailSet(options.superadminEmail);
  const adminEmails = emailSet(options.adminEmail);
  const userEmails = emailSet(options.userEmail);
  const usersFile = options.usersFile || '';
  const sessionTtlMs = options.sessionTtlMs || DEFAULT_SESSION_TTL_MS;

  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  let db = load();

  function load() {
    if (!fs.existsSync(filePath)) return emptyStore();
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      const backup = filePath + '.corrupt-' + Date.now();
      try { fs.copyFileSync(filePath, backup); } catch (_) { /* ignore */ }
      throw new Error('Local store is unreadable. A backup was saved as ' + path.basename(backup));
    }
    return {
      version: 1,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [],
      masterCredentials: parsed.masterCredentials && typeof parsed.masterCredentials === 'object'
        ? parsed.masterCredentials
        : null,
      sharedState: parsed.sharedState && typeof parsed.sharedState === 'object'
        ? parsed.sharedState
        : emptyStore().sharedState,
    };
  }

  function save() {
    atomicWriteJson(filePath, db);
  }

  function credentialCipherKey() {
    if (!encryptionKey) throw httpError(503, 'JIRA_CREDENTIAL_ENCRYPTION_KEY is missing');
    return crypto.createHash('sha256').update(encryptionKey).digest();
  }

  function encryptCredential(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', credentialCipherKey(), iv);
    const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
  }

  function decryptCredential(value) {
    const [iv, authTag, encrypted] = String(value || '').split('.').map(part => Buffer.from(part, 'base64url'));
    if (!iv || !authTag || !encrypted) throw httpError(400, 'Invalid encrypted Jira credential');
    const decipher = crypto.createDecipheriv('aes-256-gcm', credentialCipherKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  }

  function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 32, SCRYPT_OPTIONS);
    return 'scrypt$' + salt.toString('base64url') + '$' + hash.toString('base64url');
  }

  function verifyPassword(password, stored) {
    const [scheme, saltB64, hashB64] = String(stored || '').split('$');
    if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const actual = crypto.scryptSync(password, salt, expected.length, SCRYPT_OPTIONS);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }

  function hashToken(token) {
    return crypto.createHash('sha256').update(String(token || '')).digest('hex');
  }

  function pruneSessions() {
    const now = Date.now();
    db.sessions = db.sessions.filter(session => session.expiresAt > now);
  }

  function latestSessionAt(userId) {
    let latest = 0;
    db.sessions.forEach(session => {
      if (session.userId !== userId) return;
      const at = Number(session.createdAt) || 0;
      if (at > latest) latest = at;
    });
    return latest ? new Date(latest).toISOString() : null;
  }

  function lastLoginAtFor(user) {
    if (!user) return null;
    if (typeof user.lastLoginAt === 'string' && user.lastLoginAt) return user.lastLoginAt;
    return latestSessionAt(user.id);
  }

  function lastSeenAtFor(user) {
    if (!user) return null;
    if (typeof user.lastSeenAt === 'string' && user.lastSeenAt) return user.lastSeenAt;
    return lastLoginAtFor(user);
  }

  // Remember activity in memory on every request. Rewrite the store at most
  // every five minutes so a busy dashboard does not rewrite store.json each call.
  function noteLastSeen(user) {
    if (!user) return;
    const now = Date.now();
    const previous = Date.parse(user.lastSeenAt);
    user.lastSeenAt = new Date(now).toISOString();
    if (!Number.isFinite(previous) || now - previous >= LAST_SEEN_SAVE_MS) save();
  }

  function publicUser(user) {
    if (!user) return null;
    return { id: user.id, email: user.email, role: user.role };
  }

  function findUserByEmail(email) {
    const key = normalizeEmail(email);
    return db.users.find(user => user.email === key) || null;
  }

  function findUserById(id) {
    return db.users.find(user => user.id === id) || null;
  }

  function envRole(email) {
    const key = normalizeEmail(email);
    if (superadminEmails.has(key)) return 'superadmin';
    if (adminEmails.has(key)) return 'admin';
    if (userEmails.has(key)) return 'viewer';
    return null;
  }

  function loadRoleRows() {
    if (!usersFile || !fs.existsSync(usersFile)) return { rows: [], error: null };
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    } catch (err) {
      return { rows: [], error: err };
    }
    const rows = parsed && Array.isArray(parsed.users) ? parsed.users : [];
    return { rows, error: null };
  }

  function fileRole(email) {
    const loaded = loadRoleRows();
    if (loaded.error) return null;
    const key = normalizeEmail(email);
    const row = loaded.rows.find(item => item && normalizeEmail(item.email) === key);
    if (!row) return null;
    return canonicalRole(row.role);
  }

  function assignedRole(email) {
    if (usersFile) {
      const fromFile = fileRole(email);
      if (fromFile) return fromFile;
    }
    return envRole(email);
  }

  function saveRoleFile(email, role) {
    if (!usersFile) return;
    const loaded = loadRoleRows();
    if (loaded.error) {
      throw httpError(500, 'config/users.json could not be read. Fix that file before changing roles.');
    }
    const key = normalizeEmail(email);
    const rows = loaded.rows
      .filter(item => item && normalizeEmail(item.email) && normalizeEmail(item.email) !== key)
      .map(item => ({
        email: normalizeEmail(item.email),
        role: roleFileLabel(canonicalRole(item.role) || item.role),
      }));
    rows.push({ email: key, role: roleFileLabel(role) });
    rows.sort((a, b) => a.email.localeCompare(b.email));
    atomicWriteJson(usersFile, { users: rows }, 2);
  }

  function removeRoleFile(email) {
    if (!usersFile) return false;
    const loaded = loadRoleRows();
    if (loaded.error) {
      throw httpError(500, 'config/users.json could not be read. Fix that file before changing roles.');
    }
    const key = normalizeEmail(email);
    let removed = false;
    const rows = [];
    loaded.rows.forEach(item => {
      const itemEmail = item && normalizeEmail(item.email);
      if (!itemEmail) return;
      if (itemEmail === key) {
        removed = true;
        return;
      }
      rows.push({
        email: itemEmail,
        role: roleFileLabel(canonicalRole(item.role) || item.role),
      });
    });
    rows.sort((a, b) => a.email.localeCompare(b.email));
    if (removed) atomicWriteJson(usersFile, { users: rows }, 2);
    return removed;
  }

  function deleteDirectoryUser(actorEmail, email) {
    const normalized = normalizeEmail(email);
    if (!normalized || !isValidEmail(normalized)) {
      throw httpError(400, 'Enter a valid email address.');
    }
    if (actorEmail && normalizeEmail(actorEmail) === normalized) {
      throw httpError(403, 'You cannot delete your own account.');
    }
    if (envRole(normalized)) {
      throw httpError(403, 'This email is set in config/.env. Remove it there before deleting the user.');
    }
    const entries = directoryEntries();
    const current = entries.find(row => row.email === normalized);
    if (!current) throw httpError(404, 'User not found.');
    if (current.role === 'superadmin') {
      const others = entries.some(row => row.email !== normalized && row.role === 'superadmin');
      if (!others) throw httpError(403, 'Keep at least one superadmin.');
    }
    const user = findUserByEmail(normalized);
    removeRoleFile(normalized);
    if (user) {
      db.users = db.users.filter(row => row.id !== user.id);
      db.sessions = db.sessions.filter(row => row.userId !== user.id);
      db.credentials = db.credentials.filter(row => row.userId !== user.id);
      save();
    }
    return { email: normalized, userId: user ? user.id : null };
  }

  function applyEnvRole(user) {
    if (!user) return user;
    let changed = false;
    if (!DASHBOARD_ROLES.includes(user.role)) {
      user.role = 'viewer';
      changed = true;
    }
    const assigned = assignedRole(user.email);
    if (assigned && user.role !== assigned) {
      user.role = assigned;
      changed = true;
    }
    if (changed) save();
    return user;
  }

  function publicAccount(user) {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt || null,
      floor: usersFile && fileRole(user.email) ? null : envRole(user.email),
    };
  }

  function createUser({ email, password }) {
    const normalized = normalizeEmail(email);
    if (!normalized || !isValidEmail(normalized)) {
      throw httpError(400, 'Enter a valid email address.');
    }
    if (!password || String(password).length < 8) {
      throw httpError(400, 'Password must be at least 8 characters.');
    }
    if (findUserByEmail(normalized)) {
      throw httpError(409, 'An account with this email already exists.');
    }
    const alreadyListed = !!(usersFile && fileRole(normalized));
    let role = assignedRole(normalized);
    if (!role && db.users.length === 0) role = 'admin';
    if (!role) role = 'viewer';
    const user = {
      id: crypto.randomUUID(),
      email: normalized,
      passwordHash: hashPassword(password),
      role,
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
    save();
    if (usersFile && !alreadyListed) saveRoleFile(normalized, role);
    return publicUser(user);
  }

  function createSession(user) {
    const full = findUserById(user.id) || user;
    pruneSessions();
    full.lastSeenAt = new Date().toISOString();
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions.push({
      id: crypto.randomUUID(),
      userId: full.id,
      tokenHash: hashToken(token),
      createdAt: Date.now(),
      expiresAt: Date.now() + sessionTtlMs,
    });
    save();
    return { token, expiresAt: Date.now() + sessionTtlMs, user: publicUser(applyEnvRole(full)) };
  }

  function getSession(token) {
    if (!token) return null;
    pruneSessions();
    const tokenHash = hashToken(token);
    const session = db.sessions.find(row => row.tokenHash === tokenHash);
    if (!session) return null;
    const user = applyEnvRole(findUserById(session.userId));
    if (!user) return null;
    noteLastSeen(user);
    return { session, user: publicUser(user) };
  }

  function destroySession(token) {
    if (!token) return;
    const tokenHash = hashToken(token);
    const before = db.sessions.length;
    db.sessions = db.sessions.filter(row => row.tokenHash !== tokenHash);
    if (db.sessions.length !== before) save();
  }

  function login({ email, password }) {
    const user = findUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw httpError(401, 'Invalid email or password.');
    }
    const signedInAt = new Date().toISOString();
    user.lastLoginAt = signedInAt;
    user.lastSeenAt = signedInAt;
    save();
    return createSession(applyEnvRole(user));
  }

  function listUsers() {
    return db.users
      .map(user => publicAccount(applyEnvRole(user)))
      .sort((a, b) => a.email.localeCompare(b.email));
  }

  function directoryEntries() {
    const loaded = loadRoleRows();
    if (loaded.error) {
      throw httpError(500, 'config/users.json could not be read. Fix that file before changing roles.');
    }
    const map = new Map();
    loaded.rows.forEach(item => {
      const email = normalizeEmail(item && item.email);
      const role = canonicalRole(item && item.role);
      if (!email || !role) return;
      map.set(email, { email, role, registered: false, lastLoginAt: null, lastSeenAt: null });
    });
    db.users.forEach(user => {
      applyEnvRole(user);
      const existing = map.get(user.email);
      const lastLoginAt = lastLoginAtFor(user);
      const lastSeenAt = lastSeenAtFor(user);
      if (existing) {
        existing.registered = true;
        existing.lastLoginAt = lastLoginAt;
        existing.lastSeenAt = lastSeenAt;
      } else {
        map.set(user.email, { email: user.email, role: user.role, registered: true, lastLoginAt, lastSeenAt });
      }
    });
    return [...map.values()].sort((a, b) => a.email.localeCompare(b.email));
  }

  function actorMayAssign(actorRole, currentRole, nextRole) {
    if (actorRole !== 'superadmin') return false;
    return nextRole === 'viewer' || nextRole === 'admin' || nextRole === 'superadmin';
  }

  function assignDirectoryRole(actorRole, email, role, actorEmail) {
    const normalized = normalizeEmail(email);
    if (!normalized || !isValidEmail(normalized)) {
      throw httpError(400, 'Enter a valid email address.');
    }
    if (actorEmail && normalizeEmail(actorEmail) === normalized) {
      throw httpError(403, 'You cannot change your own role.');
    }
    const next = canonicalRole(role);
    if (!next) throw httpError(400, 'Choose User, Admin, or Superadmin.');
    if (!usersFile) throw httpError(500, 'User file is not configured.');
    const entries = directoryEntries();
    const current = entries.find(row => row.email === normalized);
    const currentRole = current ? current.role : null;
    if (!actorMayAssign(actorRole, currentRole, next)) {
      throw httpError(403, 'Only a superadmin can change accounts.');
    }
    if (currentRole === 'superadmin' && next !== 'superadmin') {
      const others = entries.some(row => row.email !== normalized && row.role === 'superadmin');
      if (!others) throw httpError(403, 'Keep at least one superadmin.');
    }
    saveRoleFile(normalized, next);
    const user = findUserByEmail(normalized);
    if (user && user.role !== next) {
      user.role = next;
      save();
    }
    return { email: normalized, role: next, registered: !!user };
  }

  function setUserRole(userId, role) {
    const next = String(role || '');
    if (!DASHBOARD_ROLES.includes(next)) {
      throw httpError(400, 'Choose User, Admin, or Superadmin.');
    }
    const user = findUserById(userId);
    if (!user) throw httpError(404, 'Account not found.');
    if (usersFile) {
      saveRoleFile(user.email, next);
    } else {
      const assigned = envRole(user.email);
      if (assigned && next !== assigned) {
        const name = assigned === 'superadmin' ? 'SUPERADMIN_EMAIL' : (assigned === 'admin' ? 'ADMIN_EMAIL' : 'USER_EMAIL');
        throw httpError(403, 'The ' + name + ' account keeps the role from config/.env.');
      }
    }
    if (user.role === 'superadmin' && next !== 'superadmin') {
      const others = db.users.some(row => row.id !== user.id && row.role === 'superadmin');
      if (!others) throw httpError(403, 'Keep at least one superadmin.');
    }
    if (user.role !== next) {
      user.role = next;
      save();
    }
    return publicAccount(user);
  }

  function upsertCredentials(userId, { jiraUrl, jiraEmail, token }) {
    const row = {
      userId,
      jiraUrl: String(jiraUrl || '').replace(/\/+$/, ''),
      jiraEmail: normalizeEmail(jiraEmail),
      jiraTokenCiphertext: encryptCredential(token),
      updatedAt: new Date().toISOString(),
    };
    const idx = db.credentials.findIndex(item => item.userId === userId);
    if (idx >= 0) db.credentials[idx] = row;
    else db.credentials.push(row);
    save();
    return row;
  }

  function importEncryptedCredentials({ jiraUrl, jiraEmail, jiraTokenCiphertext, updatedAt }) {
    const email = normalizeEmail(jiraEmail);
    if (!email || !jiraTokenCiphertext) return null;
    decryptCredential(jiraTokenCiphertext);
    const row = {
      userId: null,
      jiraUrl: String(jiraUrl || '').replace(/\/+$/, ''),
      jiraEmail: email,
      jiraTokenCiphertext,
      updatedAt: updatedAt || new Date().toISOString(),
      imported: true,
    };
    const idx = db.credentials.findIndex(item => item.imported && item.jiraEmail === email);
    if (idx >= 0) db.credentials[idx] = row;
    else db.credentials.push(row);
    save();
    return row;
  }

  function claimCredentialsForUser(userId, email) {
    const key = normalizeEmail(email);
    const idx = db.credentials.findIndex(item => item.imported && item.jiraEmail === key);
    if (idx < 0) return null;
    db.credentials[idx].userId = userId;
    delete db.credentials[idx].imported;
    save();
    return db.credentials[idx];
  }

  function setMasterCredentials({ jiraUrl, jiraEmail, token }) {
    const email = normalizeEmail(jiraEmail);
    if (!isValidEmail(email)) throw httpError(400, 'Enter the Jira email for the master token.');
    if (!String(token || '').trim()) throw httpError(400, 'Jira API token is required.');
    db.masterCredentials = {
      jiraUrl: String(jiraUrl || '').replace(/\/+$/, ''),
      jiraEmail: email,
      jiraTokenCiphertext: encryptCredential(token),
      updatedAt: new Date().toISOString(),
    };
    save();
    return publicMasterCredentials();
  }

  function publicMasterCredentials() {
    const row = db.masterCredentials;
    if (!row || !row.jiraTokenCiphertext) return { configured: false, jiraEmail: '', updatedAt: null };
    return {
      configured: true,
      jiraEmail: row.jiraEmail || '',
      updatedAt: row.updatedAt || null,
    };
  }

  function getMasterCredentials({ decrypt = false } = {}) {
    const row = db.masterCredentials;
    if (!row || !row.jiraTokenCiphertext) return null;
    const result = {
      jiraUrl: row.jiraUrl,
      jiraEmail: row.jiraEmail,
      updatedAt: row.updatedAt,
    };
    if (decrypt) result.token = decryptCredential(row.jiraTokenCiphertext);
    return result;
  }

  function getCredentials(userId, { decrypt = false } = {}) {
    const row = db.credentials.find(item => item.userId === userId) || null;
    if (!row) return null;
    const result = {
      jiraUrl: row.jiraUrl,
      jiraEmail: row.jiraEmail,
      updatedAt: row.updatedAt,
    };
    if (decrypt) result.token = decryptCredential(row.jiraTokenCiphertext);
    else result.jiraTokenCiphertext = row.jiraTokenCiphertext;
    return result;
  }

  function getSharedState() {
    return db.sharedState && typeof db.sharedState.state === 'object' ? db.sharedState.state : {};
  }

  function setSharedState(state) {
    db.sharedState = {
      id: 1,
      state: state && typeof state === 'object' ? state : {},
      updatedAt: new Date().toISOString(),
    };
    save();
    return db.sharedState;
  }

  return {
    filePath,
    encryptCredential,
    decryptCredential,
    createUser,
    login,
    createSession,
    getSession,
    destroySession,
    upsertCredentials,
    importEncryptedCredentials,
    claimCredentialsForUser,
    getCredentials,
    setMasterCredentials,
    getMasterCredentials,
    publicMasterCredentials,
    getSharedState,
    setSharedState,
    findUserByEmail,
    listUsers,
    setUserRole,
    listRoleDirectory: directoryEntries,
    assignDirectoryRole,
    deleteDirectoryUser,
  };
}

module.exports = { createLocalStore };
