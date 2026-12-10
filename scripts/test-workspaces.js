/**
 * Unit tests for workspaces and workspace search queries.
 * Run: node scripts/test-workspaces.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWorkspaces, MAX_ITEMS } = require('../lib/workspaces');
const { workspaceSearchJql } = require('../lib/workspace-query');

assert.strictEqual(workspaceSearchJql('nfs-12'), 'key = NFS-12');
assert.strictEqual(workspaceSearchJql('NFS-1, gl-2'), 'key in (NFS-1, GL-2)');
assert.strictEqual(workspaceSearchJql('project = NFS AND status = Open'), 'project = NFS AND status = Open');
assert.strictEqual(workspaceSearchJql('project in (NFS, GL)'), 'project in (NFS, GL)');
assert.strictEqual(workspaceSearchJql('closing watch'), 'text ~ "closing watch" ORDER BY updated DESC');
assert.strictEqual(workspaceSearchJql('say "hello"'), 'text ~ "say \\"hello\\"" ORDER BY updated DESC');
assert.throws(() => workspaceSearchJql('   '), /ticket key or a query/);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-ws-'));
const filePath = path.join(tmpDir, 'workspaces.json');
const store = createWorkspaces({ filePath });

assert.deepStrictEqual(store.list('a@example.com'), { version: 1, workspaces: [] });
assert.deepStrictEqual(store.list(), { version: 1, workspaces: [] });
assert.throws(() => store.create({ name: '   ', author: 'a@example.com' }), /Name the workspace/);
assert.throws(() => store.create({ name: 'Watch', author: '' }), /Sign in again/);

const created = store.create({ name: '  Closing watch  ', author: 'a@example.com' });
assert.strictEqual(created.workspaces.length, 1);
assert.strictEqual(created.workspaces[0].name, 'Closing watch');
assert.strictEqual(created.workspaces[0].createdBy, 'a@example.com');
assert.strictEqual(created.workspaces[0].owner, 'a@example.com');
assert.strictEqual(created.workspaces[0].access, 'owner');
assert.deepStrictEqual(created.workspaces[0].shares, []);
assert.strictEqual(created.workspaces[0].items.length, 0);
const id = created.createdId;
assert.ok(/^w[a-z0-9]{8}$/.test(id));

const sameName = store.create({ name: 'Closing watch', author: 'b@example.com' });
assert.strictEqual(sameName.workspaces.length, 1);
assert.notStrictEqual(sameName.workspaces[0].id, id);
assert.throws(() => store.create({ name: 'closing watch', author: 'a@example.com' }), /already have/);
assert.strictEqual(store.list('b@example.com').workspaces.some(row => row.id === id), false);
assert.throws(() => store.rename(id, { name: '' , actor: 'a@example.com' }), /Name the workspace/);
assert.throws(() => store.rename('nope', { name: 'Other', actor: 'a@example.com' }), /Unknown workspace/);
assert.throws(() => store.rename(id, { name: 'Other' }), /Sign in again/);

const renamed = store.rename(id, { name: 'Release watch', actor: 'a@example.com' });
assert.strictEqual(renamed.workspaces[0].name, 'Release watch');
assert.throws(() => store.rename(id, { name: 'Stolen', actor: 'b@example.com' }), /deleted/);

const added = store.addItems(id, {
  keys: ['nfs-1', 'NFS-1', 'GL-9'],
  items: [{ key: 'nfs-1', summary: '  First ticket ', status: 'Open', type: 'Bug', project: 'NFS', priority: 'High', assignee: 'Ada' }],
  author: 'a@example.com',
  actor: 'a@example.com',
});
assert.strictEqual(added.workspaces[0].items.length, 2);
assert.strictEqual(added.workspaces[0].items[0].key, 'NFS-1');
assert.strictEqual(added.workspaces[0].items[0].summary, 'First ticket');
assert.strictEqual(added.workspaces[0].items[0].addedBy, 'a@example.com');
const addedAt = added.workspaces[0].items[0].addedAt;

assert.throws(() => store.addItems(id, {
  keys: ['NFS-1'],
  items: [{ key: 'NFS-1', summary: 'Renamed in Jira' }],
  author: 'b@example.com',
  actor: 'b@example.com',
}), /deleted/);
assert.throws(() => store.setShare(id, { email: 'a@example.com', access: 'view', actor: 'a@example.com' }), /already own/);
assert.throws(() => store.setShare(id, { email: 'not-an-email', access: 'view', actor: 'a@example.com' }), /dashboard account/);
assert.throws(() => store.setShare(id, { email: 'c@example.com', access: 'admin', actor: 'a@example.com' }), /view only or can edit/);

const viewed = store.setShare(id, { email: 'B@Example.com', access: 'view', actor: 'a@example.com' });
const viewRow = viewed.workspaces.find(row => row.id === id);
assert.strictEqual(viewRow.shares.length, 1);
assert.strictEqual(viewRow.shares[0].email, 'b@example.com');
assert.strictEqual(viewRow.shares[0].access, 'view');
const asViewer = store.list('b@example.com').workspaces.find(row => row.id === id);
assert.strictEqual(asViewer.access, 'view');
assert.deepStrictEqual(asViewer.shares, []);
assert.throws(() => store.addItems(id, { keys: ['NFS-2'], author: 'b@example.com', actor: 'b@example.com' }), /view only/);
assert.throws(() => store.rename(id, { name: 'Nope', actor: 'b@example.com' }), /view only/);
assert.throws(() => store.remove(id, 'b@example.com'), /view only/);
assert.throws(() => store.setShare(id, { email: 'c@example.com', access: 'view', actor: 'b@example.com' }), /view only/);

store.setShare(id, { email: 'b@example.com', access: 'edit', actor: 'a@example.com' });
const refreshed = store.addItems(id, {
  keys: ['NFS-1'],
  items: [{ key: 'NFS-1', summary: 'Renamed in Jira', status: 'In Progress' }],
  author: 'b@example.com',
  actor: 'b@example.com',
});
const edited = refreshed.workspaces.find(row => row.id === id);
assert.strictEqual(edited.access, 'edit');
assert.deepStrictEqual(edited.shares, []);
assert.strictEqual(edited.items.length, 2);
assert.strictEqual(edited.items[0].summary, 'Renamed in Jira');
assert.strictEqual(edited.items[0].status, 'In Progress');
assert.strictEqual(edited.items[0].assignee, 'Ada');
assert.strictEqual(edited.items[0].addedAt, addedAt);
assert.strictEqual(edited.items[0].addedBy, 'a@example.com');
assert.throws(() => store.remove(id, 'b@example.com'), /Only the owner/);
assert.throws(() => store.setShare(id, { email: 'c@example.com', access: 'edit', actor: 'b@example.com' }), /Only the owner/);
assert.throws(() => store.clearShare(id, { email: 'b@example.com', actor: 'b@example.com' }), /Only the owner/);
store.rename(id, { name: 'Release watch', actor: 'b@example.com' });

const kept = store.addItems(id, {
  keys: ['NFS-1'],
  items: [{ key: 'NFS-1', summary: '' }],
  author: 'b@example.com',
  actor: 'b@example.com',
});
assert.strictEqual(kept.workspaces.find(row => row.id === id).items[0].summary, 'Renamed in Jira');

assert.throws(() => store.addItems(id, { keys: ['not a key'], actor: 'a@example.com' }), /ticket key/);
assert.throws(() => store.addItems(id, { keys: [], actor: 'a@example.com' }), /at least one ticket/);

const removed = store.removeItems(id, { keys: ['gl-9', 'MISSING-1'], actor: 'a@example.com' });
assert.deepStrictEqual(removed.workspaces.find(row => row.id === id).items.map(item => item.key), ['NFS-1']);
store.clearShare(id, { email: 'b@example.com', actor: 'a@example.com' });
assert.strictEqual(store.list('b@example.com').workspaces.some(row => row.id === id), false);
assert.strictEqual(store.list('a@example.com').workspaces.find(row => row.id === id).shares.length, 0);

const other = store.create({ name: 'Blockers', author: 'a@example.com' });
assert.strictEqual(other.workspaces.length, 2);
const gone = store.remove(other.createdId, 'a@example.com');
assert.strictEqual(gone.workspaces.length, 1);
assert.throws(() => store.remove(other.createdId, 'a@example.com'), /deleted/);

const keys = [];
for (let i = 0; i < MAX_ITEMS; i++) keys.push('NFS-' + (i + 1));
assert.throws(() => store.addItems(id, { keys: keys.slice(0, 201), author: 'a@example.com', actor: 'a@example.com' }), /200/);
store.addItems(id, { keys: keys.slice(1, 201), author: 'a@example.com', actor: 'a@example.com' });
const rest = keys.slice(201);
while (rest.length) {
  store.addItems(id, { keys: rest.splice(0, 200), author: 'a@example.com', actor: 'a@example.com' });
}
assert.strictEqual(store.list('a@example.com').workspaces.find(row => row.id === id).items.length, MAX_ITEMS);
assert.throws(() => store.addItems(id, { keys: ['GL-1'], author: 'a@example.com', actor: 'a@example.com' }), /500/);

const reloaded = createWorkspaces({ filePath });
assert.strictEqual(reloaded.list('a@example.com').workspaces.find(row => row.id === id).name, 'Release watch');
assert.strictEqual(reloaded.list('a@example.com').workspaces.find(row => row.id === id).items.length, MAX_ITEMS);
assert.strictEqual(reloaded.list('b@example.com').workspaces.some(row => row.id === id), false);

const legacyPath = path.join(tmpDir, 'legacy.json');
fs.writeFileSync(legacyPath, JSON.stringify({
  version: 1,
  workspaces: [
    { id: 'wlegacy01', name: 'Old', createdBy: 'A@Example.com', items: [{ key: 'NFS-1' }] },
    { id: 'wnobody01', name: 'Orphan', createdBy: '', items: [] },
  ],
}), 'utf8');
const legacy = createWorkspaces({ filePath: legacyPath });
assert.strictEqual(legacy.list('a@example.com').workspaces.length, 1);
assert.strictEqual(legacy.list('a@example.com').workspaces[0].access, 'owner');
assert.strictEqual(legacy.list('b@example.com').workspaces.length, 0);

const badPath = path.join(tmpDir, 'bad.json');
fs.writeFileSync(badPath, '{', 'utf8');
assert.throws(() => createWorkspaces({ filePath: badPath }), /unreadable/);
assert.ok(fs.readdirSync(tmpDir).some(name => name.startsWith('bad.json.corrupt-')));

const dashboard = fs.readFileSync(path.join(__dirname, '../dashboard.html'), 'utf8');
const writeUi = fs.readFileSync(path.join(__dirname, '../lib/jira-write-ui.js'), 'utf8');
const fnStart = dashboard.indexOf('const WORKSPACE_COLOR');
const fnEnd = dashboard.indexOf('function refreshWorkspaceListing()');
assert.ok(fnStart > 0 && fnEnd > fnStart);
const vm = require('vm');
const live = { key: 'NFS-1', fields: { summary: 'Live summary', status: { name: 'Open' }, issuetype: { name: 'Enhancement' } } };
const sandbox = {
  getAllProjects() {
    return [
      { key: 'NFS', name: 'NetSuite', color: '#111', category: 'Delivery' },
      { key: 'BUGS', name: 'Bugs', color: '#222', category: 'Quality' },
    ];
  },
  filterIssuesToActiveRelease(issues) { return { issues: issues || [] }; },
  S: {
    cache: { NFS: { issues: [live] }, BUGS: { issues: [] } },
    releaseCache: {},
  },
  workspaceById(id) {
    return id === 'w12345678' ? { id, name: 'Watch', items: [{ key: 'NFS-1' }, { key: 'GL-9' }] } : null;
  },
  workspacePageId(id) { return 'ws_' + id; },
  getSelectedReleaseNames() { return ['N2026.R2']; },
  formatSelectedReleasesLabel(names) { return (names || []).join(', '); },
  esc(value) { return String(value == null ? '' : value); },
};
vm.createContext(sandbox);
vm.runInContext(dashboard.slice(fnStart, fnEnd), sandbox);
const listed = sandbox.workspaceListingIssues({ items: [{ key: 'nfs-1' }, { key: 'GL-9' }, { key: 'NFS-1' }] });
assert.strictEqual(listed.issues.length, 2);
assert.strictEqual(listed.issues[0], live);
assert.strictEqual(listed.issues[0].fields.summary, 'Live summary');
assert.strictEqual(listed.issues[1]._workspaceMissing, true);
assert.strictEqual(listed.missing.join(','), 'GL-9');
assert.strictEqual(listed.source['NFS-1'].name, 'NetSuite');
assert.strictEqual(listed.source['NFS-1'].key, 'NFS');
const asProject = sandbox.listingProject('w12345678');
assert.strictEqual(asProject.workspace, true);
assert.strictEqual(asProject.name, 'Watch');
assert.strictEqual(asProject.key, 'w12345678');
assert.strictEqual(sandbox.listingProject('NFS').name, 'NetSuite');
assert.strictEqual(sandbox.dashboardProjectForTicketKey('NFS-1').key, 'NFS');
assert.strictEqual(sandbox.dashboardProjectForTicketKey('BUGS-3').key, 'BUGS');
assert.strictEqual(sandbox.dashboardProjectForTicketKey('GL-9'), null);
assert.ok(dashboard.includes('renderIssueTable(proj, resolved.issues'));
assert.ok(dashboard.includes('function removeSelectedFromWorkspace'));
assert.ok(dashboard.includes('class="btn btn-sm ws-bulk-remove"'));
assert.ok(dashboard.includes('Remove from workspace'));
assert.ok(dashboard.includes('id="ws-share-root"'));
assert.ok(dashboard.includes('id="ws-share-options"'));
assert.ok(dashboard.includes('function submitWorkspaceShare'));
assert.ok(dashboard.includes("authFetch('/api/workspace-users')"));
assert.ok(dashboard.includes('Choose a user from the list.'));
assert.ok(dashboard.includes('function workspaceCanEdit'));
assert.ok(dashboard.includes('Only you can see it until you share it'));
assert.ok(dashboard.includes('workspaceCanEdit(workspaceById(proj.key))'));
assert.ok(!dashboard.includes('Everyone who signs in on this machine can see it'));
const proxy = fs.readFileSync(path.join(__dirname, '../proxy.js'), 'utf8');
assert.ok(proxy.includes("'/api/workspaces/:id/share'"));
assert.ok(proxy.includes("app.get('/api/workspace-users'"));
assert.ok(proxy.includes('store.listUsers().map(row => ({ email: row.email }))'));
assert.ok(proxy.includes('No dashboard account uses that email.'));
assert.ok(dashboard.includes("id: 'sourceProject'"));
assert.ok(!dashboard.includes('refreshWorkspaceFromJira'));
assert.ok(!dashboard.includes('class="issues ws-issue-grid"'));
assert.ok(writeUi.includes('refreshWorkspaceListing'));

console.log('workspaces ok');
