/**
 * Unit tests for the local JSON store (auth, sessions, credentials, shared state).
 * Run: node scripts/test-local-store.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLocalStore } = require('../lib/local-store');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-store-'));
const encryptionKey = 'test-encryption-key-' + Date.now();

function store(extra = {}) {
  return createLocalStore({
    dataDir: tmpDir,
    filePath: path.join(tmpDir, extra.fileName || 'store.json'),
    encryptionKey,
    adminEmail: Object.prototype.hasOwnProperty.call(extra, 'adminEmail') ? extra.adminEmail : 'admin@example.com',
    superadminEmail: extra.superadminEmail || '',
    userEmail: extra.userEmail || '',
    usersFile: extra.usersFile || '',
    sessionTtlMs: extra.sessionTtlMs,
  });
}

const db = store();

const admin = db.createUser({ email: 'Admin@example.com', password: 'secret123' });
assert.strictEqual(admin.email, 'admin@example.com');
assert.strictEqual(admin.role, 'admin');
assert.ok(admin.id);

const viewer = db.createUser({ email: 'viewer@example.com', password: 'viewerpass' });
assert.strictEqual(viewer.role, 'viewer');

assert.throws(
  () => db.createUser({ email: 'admin@example.com', password: 'another12' }),
  /already exists/
);
assert.throws(
  () => db.createUser({ email: 'bad', password: 'secret123' }),
  /valid email/
);
assert.throws(
  () => db.createUser({ email: 'short@example.com', password: '123' }),
  /at least 8/
);

const beforeLogin = Date.now();
const login = db.login({ email: 'admin@example.com', password: 'secret123' });
assert.ok(login.token);
assert.strictEqual(login.user.role, 'admin');
const signedIn = db.listRoleDirectory().find(row => row.email === 'admin@example.com');
assert.ok(signedIn.lastLoginAt);
assert.ok(Date.parse(signedIn.lastLoginAt) >= beforeLogin);
assert.strictEqual(
  db.listRoleDirectory().find(row => row.email === 'viewer@example.com').lastLoginAt,
  null
);
assert.strictEqual(
  db.listRoleDirectory().find(row => row.email === 'viewer@example.com').lastSeenAt,
  null
);
assert.ok(Date.parse(signedIn.lastSeenAt) >= Date.parse(signedIn.lastLoginAt));
assert.throws(
  () => db.login({ email: 'admin@example.com', password: 'wrong-password' }),
  /Invalid email or password/
);
assert.strictEqual(
  db.listRoleDirectory().find(row => row.email === 'admin@example.com').lastLoginAt,
  signedIn.lastLoginAt
);

const fallbackFile = path.join(tmpDir, 'fallback-login.json');
const fallback = store({ fileName: 'fallback-login.json' });
fallback.createUser({ email: 'old@example.com', password: 'secret123' });
fallback.login({ email: 'old@example.com', password: 'secret123' });
const rawFallback = JSON.parse(fs.readFileSync(fallbackFile, 'utf8'));
const sessionAt = rawFallback.sessions[0].createdAt;
delete rawFallback.users[0].lastLoginAt;
fs.writeFileSync(fallbackFile, JSON.stringify(rawFallback));
const reopenedFallback = store({ fileName: 'fallback-login.json' });
assert.strictEqual(
  reopenedFallback.listRoleDirectory().find(row => row.email === 'old@example.com').lastLoginAt,
  new Date(sessionAt).toISOString()
);

const seenFile = path.join(tmpDir, 'seen.json');
const seenStore = store({ fileName: 'seen.json' });
seenStore.createUser({ email: 'active@example.com', password: 'secret123' });
const seenLogin = seenStore.login({ email: 'active@example.com', password: 'secret123' });
const rawSeen = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
rawSeen.users[0].lastSeenAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
fs.writeFileSync(seenFile, JSON.stringify(rawSeen));
const reopenedSeen = store({ fileName: 'seen.json' });
const beforeSeen = Date.now();
assert.ok(reopenedSeen.getSession(seenLogin.token));
const active = reopenedSeen.listRoleDirectory().find(row => row.email === 'active@example.com');
assert.ok(Date.parse(active.lastSeenAt) >= beforeSeen);
assert.ok(Date.parse(active.lastSeenAt) > Date.parse(active.lastLoginAt));

const session = db.getSession(login.token);
assert.strictEqual(session.user.email, 'admin@example.com');
assert.strictEqual(session.user.role, 'admin');
assert.strictEqual(db.getSession('missing'), null);

db.destroySession(login.token);
assert.strictEqual(db.getSession(login.token), null);

const expired = store({ fileName: 'expired.json', sessionTtlMs: 1 });
expired.createUser({ email: 'admin@example.com', password: 'secret123' });
const shortLived = expired.login({ email: 'admin@example.com', password: 'secret123' });
const wait = Date.now() + 20;
while (Date.now() < wait) { /* expire the 1ms session */ }
assert.strictEqual(expired.getSession(shortLived.token), null);

db.upsertCredentials(admin.id, {
  jiraUrl: 'https://example.atlassian.net/',
  jiraEmail: 'Admin@example.com',
  token: 'jira-api-token',
});
const creds = db.getCredentials(admin.id, { decrypt: true });
assert.strictEqual(creds.jiraUrl, 'https://example.atlassian.net');
assert.strictEqual(creds.jiraEmail, 'admin@example.com');
assert.strictEqual(creds.token, 'jira-api-token');
assert.ok(!('jiraTokenCiphertext' in creds));

const encrypted = db.getCredentials(admin.id);
assert.ok(encrypted.jiraTokenCiphertext);
assert.ok(!encrypted.token);
assert.strictEqual(db.decryptCredential(encrypted.jiraTokenCiphertext), 'jira-api-token');

const imported = db.importEncryptedCredentials({
  jiraUrl: 'https://example.atlassian.net/',
  jiraEmail: 'viewer@example.com',
  jiraTokenCiphertext: db.encryptCredential('imported-token'),
});
assert.strictEqual(imported.imported, true);
assert.strictEqual(db.claimCredentialsForUser(viewer.id, 'viewer@example.com').userId, viewer.id);
assert.strictEqual(db.getCredentials(viewer.id, { decrypt: true }).token, 'imported-token');

db.setSharedState({ page: 'setup', enabled: ['key'] });
assert.deepStrictEqual(db.getSharedState(), { page: 'setup', enabled: ['key'] });

const reopened = store();
assert.strictEqual(reopened.findUserByEmail('admin@example.com').role, 'admin');
assert.deepStrictEqual(reopened.getSharedState(), { page: 'setup', enabled: ['key'] });
assert.strictEqual(reopened.getCredentials(admin.id, { decrypt: true }).token, 'jira-api-token');

const master = db.setMasterCredentials({
  jiraUrl: 'https://example.atlassian.net/',
  jiraEmail: 'Sync@example.com',
  token: 'master-token',
});
assert.strictEqual(master.configured, true);
assert.strictEqual(master.jiraEmail, 'sync@example.com');
assert.ok(!('token' in master));
assert.ok(!('jiraTokenCiphertext' in master));
const hiddenMaster = db.getMasterCredentials();
assert.strictEqual(hiddenMaster.jiraEmail, 'sync@example.com');
assert.ok(!('token' in hiddenMaster));
assert.strictEqual(db.getMasterCredentials({ decrypt: true }).token, 'master-token');
assert.strictEqual(store().getMasterCredentials({ decrypt: true }).token, 'master-token');
assert.deepStrictEqual(db.publicMasterCredentials(), {
  configured: true,
  jiraEmail: 'sync@example.com',
  updatedAt: master.updatedAt,
});
assert.throws(
  () => db.setMasterCredentials({ jiraUrl: 'https://example.atlassian.net', jiraEmail: 'not-an-email', token: 'abc' }),
  /email/
);

const promoted = store({ fileName: 'promote.json', adminEmail: 'later-admin@example.com' });
const later = promoted.createUser({ email: 'later-admin@example.com', password: 'secret123' });
assert.strictEqual(later.role, 'admin');
const other = store({ fileName: 'promote.json', adminEmail: 'new-admin@example.com' });
other.createUser({ email: 'new-admin@example.com', password: 'secret123' });
const newAdminLogin = other.login({ email: 'new-admin@example.com', password: 'secret123' });
assert.strictEqual(newAdminLogin.user.role, 'admin');

const superStore = store({
  fileName: 'super.json',
  adminEmail: 'admin@example.com',
  superadminEmail: 'root@example.com',
});
const root = superStore.createUser({ email: 'root@example.com', password: 'secret123' });
assert.strictEqual(root.role, 'superadmin');
const stillAdmin = superStore.createUser({ email: 'admin@example.com', password: 'secret123' });
assert.strictEqual(stillAdmin.role, 'admin');
const person = superStore.createUser({ email: 'person@example.com', password: 'viewerpass' });
assert.strictEqual(person.role, 'viewer');
assert.strictEqual(superStore.setUserRole(person.id, 'admin').role, 'admin');
assert.throws(() => superStore.setUserRole(stillAdmin.id, 'superadmin'), /ADMIN_EMAIL/);
assert.throws(() => superStore.setUserRole(root.id, 'admin'), /SUPERADMIN_EMAIL/);
assert.throws(() => superStore.setUserRole(stillAdmin.id, 'viewer'), /ADMIN_EMAIL/);
assert.throws(() => superStore.setUserRole('missing', 'admin'), /not found/);
assert.throws(() => superStore.setUserRole(person.id, 'owner'), /Choose/);
const listed = superStore.listUsers();
assert.deepStrictEqual(listed.map(row => row.email), [
  'admin@example.com',
  'person@example.com',
  'root@example.com',
]);
assert.ok(listed.every(row => !('passwordHash' in row)));
assert.strictEqual(listed.find(row => row.email === 'root@example.com').floor, 'superadmin');
assert.strictEqual(listed.find(row => row.email === 'admin@example.com').floor, 'admin');

const sameEmail = store({
  fileName: 'same-email.json',
  adminEmail: 'root@example.com',
  superadminEmail: 'root@example.com',
});
assert.strictEqual(
  sameEmail.createUser({ email: 'root@example.com', password: 'secret123' }).role,
  'superadmin'
);

const promotedSuper = store({
  fileName: 'super.json',
  adminEmail: 'admin@example.com',
  superadminEmail: 'person@example.com',
});
assert.strictEqual(
  promotedSuper.login({ email: 'person@example.com', password: 'viewerpass' }).user.role,
  'superadmin'
);

const pinned = store({
  fileName: 'pinned.json',
  adminEmail: '',
  superadminEmail: 'boss@example.com',
});
const boss = pinned.createUser({ email: 'boss@example.com', password: 'secret123' });
assert.strictEqual(boss.role, 'superadmin');
const asAdmin = store({
  fileName: 'pinned.json',
  adminEmail: 'boss@example.com',
  superadminEmail: '',
});
assert.strictEqual(
  asAdmin.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'admin'
);
const asUser = store({
  fileName: 'pinned.json',
  adminEmail: 'other@example.com',
  superadminEmail: '',
  userEmail: 'boss@example.com',
});
assert.strictEqual(
  asUser.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'viewer'
);
assert.strictEqual(asUser.listUsers().find(row => row.email === 'boss@example.com').floor, 'viewer');
assert.throws(() => asUser.setUserRole(boss.id, 'admin'), /USER_EMAIL/);
const both = store({
  fileName: 'pinned.json',
  adminEmail: 'boss@example.com',
  superadminEmail: '',
  userEmail: 'boss@example.com',
});
assert.strictEqual(
  both.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'admin'
);

const roleFile = path.join(tmpDir, 'users.json');
fs.writeFileSync(roleFile, JSON.stringify({
  users: [{ email: 'boss@example.com', role: 'user' }],
}));
const fromFile = store({
  fileName: 'from-file.json',
  adminEmail: '',
  superadminEmail: 'boss@example.com',
  usersFile: roleFile,
});
const filed = fromFile.createUser({ email: 'boss@example.com', password: 'secret123' });
assert.strictEqual(filed.role, 'viewer');
fs.writeFileSync(roleFile, JSON.stringify({
  users: [{ email: 'Boss@example.com', role: 'admin' }],
}));
assert.strictEqual(
  fromFile.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'admin'
);
fs.writeFileSync(roleFile, JSON.stringify({ users: [{ email: 'boss@example.com', role: 'owner' }] }));
assert.strictEqual(
  fromFile.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'superadmin'
);
fs.writeFileSync(roleFile, JSON.stringify({
  users: [{ email: 'boss@example.com', role: 'user' }],
}));
assert.strictEqual(
  fromFile.login({ email: 'boss@example.com', password: 'secret123' }).user.role,
  'viewer'
);
assert.strictEqual(fromFile.listUsers().find(row => row.email === 'boss@example.com').floor, null);
const extra = fromFile.createUser({ email: 'other@example.com', password: 'secret123' });
assert.strictEqual(fromFile.setUserRole(extra.id, 'admin').role, 'admin');
const written = JSON.parse(fs.readFileSync(roleFile, 'utf8'));
assert.deepStrictEqual(written.users, [
  { email: 'boss@example.com', role: 'user' },
  { email: 'other@example.com', role: 'admin' },
]);
assert.strictEqual(
  fromFile.login({ email: 'other@example.com', password: 'secret123' }).user.role,
  'admin'
);

const signupFile = path.join(tmpDir, 'signup-users.json');
fs.writeFileSync(signupFile, JSON.stringify({ users: [] }));
const signup = store({
  fileName: 'signup.json',
  adminEmail: '',
  superadminEmail: '',
  usersFile: signupFile,
});
const first = signup.createUser({ email: 'first@example.com', password: 'secret123' });
assert.strictEqual(first.role, 'admin');
const second = signup.createUser({ email: 'second@example.com', password: 'secret123' });
assert.strictEqual(second.role, 'viewer');
assert.deepStrictEqual(JSON.parse(fs.readFileSync(signupFile, 'utf8')).users, [
  { email: 'first@example.com', role: 'admin' },
  { email: 'second@example.com', role: 'user' },
]);
assert.throws(() => signup.assignDirectoryRole('admin', 'second@example.com', 'admin'), /Only a superadmin can change accounts/);
assert.throws(() => signup.assignDirectoryRole('admin', 'new@example.com', 'superadmin'), /Only a superadmin can change accounts/);
assert.strictEqual(signup.assignDirectoryRole('superadmin', 'lead@example.com', 'superadmin', 'other@example.com').role, 'superadmin');
assert.throws(() => signup.assignDirectoryRole('superadmin', 'lead@example.com', 'admin', 'lead@example.com'), /own role/);
assert.throws(() => signup.assignDirectoryRole('admin', 'lead@example.com', 'admin'), /Only a superadmin can change accounts/);
assert.strictEqual(signup.assignDirectoryRole('superadmin', 'invite@example.com', 'user').registered, false);
assert.deepStrictEqual(
  signup.listRoleDirectory().map(row => row.email),
  ['first@example.com', 'invite@example.com', 'lead@example.com', 'second@example.com']
);
assert.throws(() => signup.deleteDirectoryUser('first@example.com', 'first@example.com'), /own account/);
assert.throws(() => signup.deleteDirectoryUser('first@example.com', 'missing@example.com'), /not found/);
assert.throws(() => signup.deleteDirectoryUser('first@example.com', 'lead@example.com'), /at least one superadmin/);
assert.deepStrictEqual(signup.deleteDirectoryUser('first@example.com', 'invite@example.com'), {
  email: 'invite@example.com',
  userId: null,
});
signup.assignDirectoryRole('superadmin', 'other-lead@example.com', 'superadmin', 'first@example.com');
assert.strictEqual(signup.deleteDirectoryUser('first@example.com', 'lead@example.com').email, 'lead@example.com');
signup.upsertCredentials(second.id, {
  jiraUrl: 'https://example.atlassian.net',
  jiraEmail: second.email,
  token: 'jira-token',
});
const secondSession = signup.login({ email: 'second@example.com', password: 'secret123' });
const removedSecond = signup.deleteDirectoryUser('first@example.com', 'second@example.com');
assert.strictEqual(removedSecond.userId, second.id);
assert.strictEqual(signup.findUserByEmail('second@example.com'), null);
assert.strictEqual(signup.getSession(secondSession.token), null);
assert.strictEqual(signup.getCredentials(second.id), null);
assert.ok(!signup.listRoleDirectory().some(row => row.email === 'second@example.com'));
assert.throws(
  () => signup.login({ email: 'second@example.com', password: 'secret123' }),
  /Invalid email or password/
);
const pinFile = path.join(tmpDir, 'pin-users.json');
fs.writeFileSync(pinFile, JSON.stringify({ users: [{ email: 'kept@example.com', role: 'user' }] }));
const envPinned = store({
  fileName: 'pinned-store.json',
  adminEmail: 'kept@example.com',
  superadminEmail: '',
  usersFile: pinFile,
});
envPinned.createUser({ email: 'keeper@example.com', password: 'secret123' });
assert.throws(
  () => envPinned.deleteDirectoryUser('keeper@example.com', 'kept@example.com'),
  /config\/\.env/
);

const proxySource = fs.readFileSync(path.join(__dirname, '..', 'proxy.js'), 'utf8');
const dashboardSource = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.ok(proxySource.includes('superadminEmail'));
assert.ok(proxySource.includes('userEmail'));
assert.ok(proxySource.includes("usersFile: path.join(CONFIG_DIR, 'users.json')"));
assert.ok(proxySource.includes("app.get('/api/users'"));
assert.ok(proxySource.includes("app.post('/api/users'"));
assert.ok(proxySource.includes("app.put('/api/users/:id/role'"));
assert.ok(proxySource.includes("app.delete('/api/users'"));
assert.ok(proxySource.includes('userPreferences.forget(removed.userId)'));
assert.ok(dashboardSource.includes('function deleteDirectoryUser(email)'));
assert.ok(dashboardSource.includes('function formatLastLogin(iso)'));
assert.ok(dashboardSource.includes('Last signed in'));
assert.ok(dashboardSource.includes('Last used'));
assert.ok(dashboardSource.includes('user.lastLoginAt'));
assert.ok(dashboardSource.includes('user.lastSeenAt'));
assert.ok(dashboardSource.includes('class="users-login"'));
assert.ok(dashboardSource.includes('Only a superadmin can add, change, or delete a user.'));
const usersPost = proxySource.slice(proxySource.indexOf("app.post('/api/users'"), proxySource.indexOf("app.delete('/api/users'"));
assert.ok(usersPost.includes('requireSuperAdmin'));
assert.ok(!usersPost.includes('requireAdmin'));
assert.ok(proxySource.includes("user.role !== 'admin' && user.role !== 'superadmin'"));
assert.ok(dashboardSource.includes('function isSuperAdmin()'));
assert.ok(dashboardSource.includes('id="page-users-config"'));
assert.ok(dashboardSource.includes('id="nav-users-config"'));
assert.ok(dashboardSource.includes('function normalizeDashboardRole(role)'));
assert.ok(dashboardSource.includes('id="menu-config" hidden'));
assert.ok(dashboardSource.includes('section.hidden = !_dashboardUser'));
assert.ok(dashboardSource.includes("id === 'menu'"));
assert.ok(dashboardSource.includes('id = configPageForRole(id)'));

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('local-store: ok');
