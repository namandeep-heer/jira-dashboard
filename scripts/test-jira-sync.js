/**
 * Allowlist for browser sync calls. Those use the signed-in user's token.
 * Run: node scripts/test-jira-sync.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { masterSyncTarget } = require('../lib/jira-sync');

const search = masterSyncTarget({
  method: 'POST',
  path: '/rest/api/3/search/jql',
  body: { jql: 'project = A' },
});
assert.strictEqual(search.method, 'POST');
assert.strictEqual(search.path, '/rest/api/3/search/jql');
assert.deepStrictEqual(search.body, { jql: 'project = A' });

const changelog = masterSyncTarget({
  method: 'GET',
  path: '/rest/api/3/issue/NFS-1/changelog?startAt=0&maxResults=100',
});
assert.strictEqual(changelog.method, 'GET');
assert.strictEqual(changelog.path, '/rest/api/3/issue/NFS-1/changelog?startAt=0&maxResults=100');
assert.strictEqual(changelog.body, undefined);

const bulk = masterSyncTarget({
  method: 'post',
  path: '/rest/api/3/changelog/bulkfetch',
  body: { issueIdsOrKeys: ['NFS-1'] },
});
assert.strictEqual(bulk.method, 'POST');
assert.deepStrictEqual(bulk.body.issueIdsOrKeys, ['NFS-1']);

assert.throws(
  () => masterSyncTarget({ method: 'POST', path: '/rest/api/3/issue/NFS-1', body: {} }),
  /not part of sync/
);
assert.throws(
  () => masterSyncTarget({ method: 'POST', path: 'https://evil.example/rest/api/3/search/jql' }),
  /Unknown Jira path/
);
assert.throws(
  () => masterSyncTarget({ method: 'GET', path: '/rest/api/3/issue/../../admin' }),
  /Unknown Jira path/
);
assert.throws(
  () => masterSyncTarget({ method: 'PUT', path: '/rest/api/3/search/jql' }),
  /not part of sync/
);

const proxy = fs.readFileSync(path.join(__dirname, '..', 'proxy.js'), 'utf8');
const dashboard = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.ok(proxy.includes("app.post('/api/jira/sync'"));
const syncRoute = proxy.slice(proxy.indexOf("app.post('/api/jira/sync'"), proxy.indexOf('function issueDescriptionText'));
assert.ok(syncRoute.includes('store.getCredentials(user.id, { decrypt: true })'));
assert.ok(!syncRoute.includes('getMasterCredentials'));
assert.ok(proxy.includes("app.put('/api/jira/master'"));
assert.ok(proxy.includes("app.post('/api/jira/master/test'"));
assert.ok(proxy.includes("if (!user || user.role !== 'superadmin') return { configured: status.configured };"));
assert.ok(proxy.includes('token: master && master.token ? master.token :'));
assert.ok(dashboard.includes("token: isSuperAdmin() && master.token ? String(master.token) : ''"));
assert.ok(dashboard.includes('class="master-jira-fields"'));
assert.ok(proxy.includes('requireSuperAdmin(req, res)'));
assert.ok(dashboard.includes("authFetch('/api/jira/sync'"));
assert.ok(dashboard.includes('function saveMasterCredentials'));
assert.ok(dashboard.includes('id="master-jira-card"'));
const connectorPage = dashboard.slice(dashboard.indexOf('id="page-connector"'), dashboard.indexOf('id="page-projects-config"'));
const setupPage = dashboard.slice(dashboard.indexOf('id="page-setup"'), dashboard.indexOf('id="page-connector"'));
assert.ok(connectorPage.includes('id="master-jira-card-connector"'));
assert.ok(setupPage.includes('id="master-jira-card"'));
assert.ok(setupPage.includes('Master Jira token'));
assert.ok(dashboard.includes("jiraSyncRequest('/rest/api/3/search/jql'"));
assert.ok(dashboard.includes("jiraSyncRequest('/rest/api/3/changelog/bulkfetch'"));
const configPages = dashboard.match(/const CONFIG_PAGES = new Set\(\[[^\]]+\]\)/);
assert.ok(configPages);
assert.ok(configPages[0].includes('setup'));
assert.ok(configPages[0].includes('menu'));
assert.ok(configPages[0].includes('resource-time'));
const saveCredentials = dashboard.slice(
  dashboard.indexOf('async function saveCredentials'),
  dashboard.indexOf('async function testConnection')
);
assert.ok(!saveCredentials.includes('isAdmin()'));
assert.ok(!saveCredentials.includes('persistNow()'));
const configNav = dashboard.slice(dashboard.indexOf('id="nav-group-config"'), dashboard.indexOf('id="main"'));
assert.ok(configNav.includes('id="nav-setup"'));
assert.ok(configNav.includes('id="nav-menu"'));
assert.match(configNav, /data-section="planning"[\s\S]*id="nav-resource-time"/);

console.log('jira-sync: ok');
