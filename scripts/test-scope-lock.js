const assert = require('assert');
const {
  plan, describe, messageFor, commentDocument, unlockRelease, lockRelease, allowTicket, dismissPending, setSettings,
} = require('../lib/scope-lock');
const { appendRun, updateItem, addedTickets } = require('../lib/sync-log');

function issue(key, type, versions, extra) {
  return {
    key,
    fields: Object.assign({
      summary: key + ' summary',
      issuetype: { name: type },
      fixVersions: versions.map(name => ({ name })),
    }, extra || {}),
    changelog: extra && extra.changelog,
  };
}

function withHistory(key, type, versions, created, to, from, author) {
  const row = issue(key, type, versions);
  row.changelog = {
    histories: [{
      created,
      author: author || 'Ada',
      authorEmail: 'ada@example.com',
      items: [{ fieldId: 'fixVersions', fromString: from || '', toString: to }],
    }],
  };
  return row;
}

const releases = [
  { name: 'N2027.R1', milestones: { SC: '2026-11-05' } },
  { name: 'Blank', kind: 'blank', milestones: {} },
];

const state = {
  releases,
  releaseCache: {
    'N2027.R1': {
      NFS: {
        issues: [
          withHistory('NFS-1', 'Epic', ['N2027.R1'], '2026-10-01T12:00:00.000-0400', 'N2027.R1', ''),
          withHistory('NFS-2', 'Enhancement', ['N2027.R1'], '2026-11-06T12:00:00.000-0400', 'N2027.R1', '', 'Sam'),
          issue('NFS-3', 'Bug', ['N2027.R1']),
        ],
      },
    },
  },
};
state.releaseCache['N2027.R1'].NFS.issues[1].fields.parent = {
  key: 'NFS-1',
  fields: { issuetype: { name: 'Epic' }, fixVersions: [{ name: 'N2027.R1' }] },
};

const first = plan(state, { mode: 'manual' }, new Date('2026-11-06T15:00:00'));
assert.strictEqual(first.releases.find(row => row.name === 'N2027.R1').status, 'locked');
assert.strictEqual(releases[0].lockedAsOf, '2026-11-05');
assert.strictEqual(first.releases[0].lockedAsOf, '2026-11-05');
assert.strictEqual(first.queued[0].scopeClose, '2026-11-05');
assert.strictEqual(first.queued.length, 1);
assert.strictEqual(first.queued[0].key, 'NFS-2');
assert.strictEqual(first.queued[0].clearParent, true);
assert.strictEqual(first.queued[0].parentKey, 'NFS-1');
assert.strictEqual(first.actions.length, 0);
assert.ok(first.config.releases['N2027.R1'].baseline.includes('NFS-1'));
assert.ok(!first.config.releases['N2027.R1'].baseline.includes('NFS-2'));
assert.strictEqual(first.config.pending.length, 1);

const again = plan(state, first.config, new Date('2026-11-07T15:00:00'));
assert.strictEqual(again.queued.length, 1);
assert.strictEqual(again.config.pending.length, 1);

const auto = plan(state, setSettings(first.config, { mode: 'auto' }), new Date('2026-11-07T15:00:00'));
assert.strictEqual(auto.actions.length, 1);
assert.strictEqual(auto.queued.length, 0);
assert.strictEqual(auto.config.pending.length, 0);

const bornLate = issue('FAA-162', 'Epic', ['N2027.R1'], { created: '2026-12-14T12:11:50.527-0500' });
const bornState = {
  releases: [{ name: 'N2027.R1', milestones: { SC: '2026-11-05' }, lockedAsOf: '2026-11-30' }],
  releaseCache: { 'N2027.R1': { FAA: { issues: [bornLate] } } },
};
const bornConfig = { mode: 'auto', releases: { 'N2027.R1': { seeded: true, baseline: ['FAA-162'], allow: [] } } };
const born = plan(bornState, bornConfig, new Date('2026-12-14T17:14:00Z'));
assert.strictEqual(born.actions.length, 1);
assert.strictEqual(born.actions[0].key, 'FAA-162');
assert.ok(!born.config.releases['N2027.R1'].baseline.includes('FAA-162'));
const bornAllowed = plan(bornState, { mode: 'auto', releases: { 'N2027.R1': { seeded: true, baseline: ['FAA-162'], allow: ['FAA-162'] } } }, new Date('2026-12-14T17:14:00Z'));
assert.strictEqual(bornAllowed.actions.length, 0);

const before = plan(state, {}, new Date('2026-11-01T12:00:00'));
assert.strictEqual(before.releases.find(row => row.name === 'N2027.R1').status, 'open');
assert.strictEqual(before.queued.length, 0);
assert.ok(!before.config.releases['N2027.R1'] || !before.config.releases['N2027.R1'].seeded);

const unlocked = unlockRelease(first.config, 'N2027.R1');
const held = plan(state, unlocked, new Date('2026-11-08T12:00:00'));
assert.strictEqual(held.releases[0].status, 'unlocked');
assert.strictEqual(held.queued.length, 0);

const relocked = lockRelease(unlocked, 'N2027.R1');
assert.strictEqual(relocked.releases['N2027.R1'].snapshot, true);
const snapped = plan(state, relocked, new Date('2026-11-08T12:00:00'));
assert.ok(snapped.config.releases['N2027.R1'].baseline.includes('NFS-2'));
assert.strictEqual(snapped.queued.length, 0);

const allowed = allowTicket(first.config, 'N2027.R1', 'nfs-9');
assert.ok(allowed.releases['N2027.R1'].allow.includes('NFS-9'));
const kept = dismissPending(first.config, 'N2027.R1\nNFS-2');
assert.ok(kept.releases['N2027.R1'].allow.includes('NFS-2'));
assert.strictEqual(kept.pending.length, 0);

const note = messageFor(setSettings({}, {}), {
  key: 'NFS-2',
  summary: 'Add a field',
  release: 'N2027.R1',
  scopeClose: '2026-11-05',
  addedBy: 'Sam',
  type: 'Enhancement',
});
assert.match(note.subject, /N2027\.R1/);
assert.match(note.body, /scope close milestone/);
assert.doesNotMatch(note.body, /Dev Director/);
assert.match(note.body, /parent link was removed/);
assert.match(note.body, /please contact the person who posted this comment/);

const earlyRelease = { name: 'N2027.R1', milestones: { SC: '2026-11-05' } };
plan({ releases: [earlyRelease], releaseCache: {} }, {}, new Date('2026-11-01T12:00:00'));
assert.strictEqual(earlyRelease.lockedAsOf, undefined);

const customRelease = { name: 'N2027.R1', milestones: { SC: '2026-11-05' }, lockedAsOf: '2026-11-20' };
const moved = plan({ releases: [customRelease], releaseCache: state.releaseCache }, { mode: 'manual' }, new Date('2026-11-10T12:00:00'));
assert.strictEqual(customRelease.lockedAsOf, '2026-11-20');
assert.strictEqual(moved.queued.length, 0);
const onCutoff = plan(
  { releases: [{ name: 'N2027.R1', milestones: { SC: '2026-11-05' }, lockedAsOf: '2026-11-06' }], releaseCache: state.releaseCache },
  { mode: 'manual' },
  new Date('2026-11-10T12:00:00')
);
assert.strictEqual(onCutoff.queued.length, 1);
assert.strictEqual(onCutoff.queued[0].key, 'NFS-2');
assert.strictEqual(onCutoff.queued[0].scopeClose, '2026-11-06');

const splitCache = {
  'N2027.R1': {
    NFS: { issues: [withHistory('NFS-2', 'Enhancement', ['N2027.R1'], '2026-11-06T12:00:00.000-0400', 'N2027.R1', '')] },
    GL: { issues: [withHistory('GL-2', 'Epic', ['N2027.R1'], '2026-11-06T12:00:00.000-0400', 'N2027.R1', '')] },
  },
};
const splitRelease = {
  name: 'N2027.R1',
  milestones: { SC: '2026-11-05' },
  projectLocks: { GL: { lockedAsOf: '2026-11-20' } },
};
const split = plan(
  { releases: [splitRelease], releaseCache: splitCache },
  { mode: 'manual' },
  new Date('2026-11-10T12:00:00')
);
assert.strictEqual(split.queued.length, 1);
assert.strictEqual(split.queued[0].key, 'NFS-2');
assert.strictEqual(split.queued[0].scopeClose, '2026-11-05');
const splitProjects = split.releases[0].projects;
assert.strictEqual(splitProjects.find(project => project.key === 'NFS').status, 'locked');
assert.strictEqual(splitProjects.find(project => project.key === 'NFS').effective, '2026-11-05');
assert.strictEqual(splitProjects.find(project => project.key === 'GL').status, 'open');
assert.strictEqual(splitProjects.find(project => project.key === 'GL').effective, '2026-11-20');
const unlockNfs = unlockRelease(split.config, 'N2027.R1', 'NFS');
assert.strictEqual(unlockNfs.releases['N2027.R1'].projects.NFS.unlocked, true);
const heldNfs = plan(
  { releases: [splitRelease], releaseCache: splitCache },
  unlockNfs,
  new Date('2026-11-10T12:00:00')
);
assert.strictEqual(heldNfs.queued.length, 0);
assert.strictEqual(heldNfs.releases[0].projects.find(project => project.key === 'NFS').status, 'unlocked');
assert.strictEqual(heldNfs.releases[0].projects.find(project => project.key === 'GL').status, 'open');
const relockNfs = lockRelease(unlockNfs, 'N2027.R1', 'NFS');
assert.strictEqual(relockNfs.releases['N2027.R1'].projects.NFS.snapshot, true);
const snappedNfs = plan(
  { releases: [splitRelease], releaseCache: splitCache },
  relockNfs,
  new Date('2026-11-10T12:00:00')
);
assert.ok(snappedNfs.config.releases['N2027.R1'].baseline.includes('NFS-2'));
assert.strictEqual(snappedNfs.queued.length, 0);

const view = describe(state, first.config, new Date('2026-11-06T15:00:00'));
assert.strictEqual(view.releases[0].status, 'locked');
assert.strictEqual(view.releases[0].lockedAsOf, '2026-11-05');
assert.strictEqual(view.pending.length, 1);
assert.strictEqual(JSON.stringify(first.config), JSON.stringify(first.config));

const doc = commentDocument(setSettings({}, {}), {
  key: 'NFS-2',
  summary: 'Add a field',
  release: 'N2027.R1',
  scopeClose: '2026-11-05',
  addedBy: 'Sam',
  accountId: 'acc-sam',
  commentBy: 'Ada Admin',
  commentByAccountId: 'acc-ada',
  type: 'Enhancement',
});
const mentions = doc.content[0].content.filter(node => node.type === 'mention');
assert.strictEqual(mentions[0].attrs.id, 'acc-sam');
assert.strictEqual(mentions[1].attrs.id, 'acc-ada');
assert.strictEqual(mentions[1].attrs.text, '@Ada Admin');
assert.match(JSON.stringify(doc), /please contact/);

const logged = appendRun({ runs: [] }, {
  at: 1700000000000,
  mode: 'manual',
  actor: 'ada@example.com',
  releases: ['N2027.R1'],
  issues: 3,
  scopeMode: 'manual',
  items: [{ key: 'NFS-2', release: 'N2027.R1', type: 'Enhancement', status: 'pending', addedBy: 'Sam' }],
});
assert.strictEqual(logged.runs.length, 1);
assert.strictEqual(logged.runs[0].actor, 'ada@example.com');
const keptLog = updateItem(logged, 'N2027.R1\nNFS-2', { status: 'kept', detail: 'Left on the release.' });
assert.strictEqual(keptLog.runs[0].items[0].status, 'kept');

const fresh = addedTickets(
  [{ key: 'NFS-1' }],
  [
    { key: 'NFS-1', fields: { summary: 'Old', issuetype: { name: 'Epic' } } },
    {
      key: 'NFS-9',
      fields: { summary: 'New field', issuetype: { name: 'Enhancement' } },
      changelog: { histories: [{ created: '2026-11-06T15:04:00.000+0000', items: [{ fieldId: 'fixVersions', fromString: '', toString: 'N2027.R1' }] }] },
    },
  ],
  'N2027.R1'
);
assert.strictEqual(fresh.length, 1);
assert.strictEqual(fresh[0].key, 'NFS-9');
assert.strictEqual(fresh[0].type, 'Enhancement');
assert.strictEqual(fresh[0].addedAt, '2026-11-06T15:04:00.000+0000');
const withJobs = appendRun({ runs: [] }, {
  at: 1700000000001,
  mode: 'schedule',
  actor: 'System',
  releases: ['N2027.R1'],
  jobs: [{
    release: 'N2027.R1',
    project: 'NFS',
    projectName: 'Lease Accounting 6.x',
    status: 'ok',
    issues: 2,
    addedKnown: true,
    added: [{ key: 'NFS-2', type: 'Enhancement', summary: 'Late' }, { key: 'NFS-9', type: 'Enhancement', summary: 'New field' }],
  }],
  items: [{ key: 'NFS-2', release: 'N2027.R1', type: 'Enhancement', status: 'pending' }],
});
assert.strictEqual(withJobs.runs[0].jobs[0].added.length, 1);
assert.strictEqual(withJobs.runs[0].jobs[0].added[0].key, 'NFS-9');

const dashboard = require('fs').readFileSync(require('path').join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.match(dashboard, /id="nav-sync-log"/);
assert.match(dashboard, /id="page-sync-log"/);
assert.match(dashboard, /function renderSyncLogPage\(\)/);
assert.match(dashboard, /Each row is one sync/);
assert.match(dashboard, /onclick="closeSyncLogDialog\(\)">Back/);
assert.doesNotMatch(dashboard, /sync-log-dialog-backdrop/);
assert.match(dashboard, /function openSyncLogDialog\(id\)/);
assert.match(dashboard, /\/api\/sync-log\/' \+ encodeURIComponent\(id\)/);
assert.match(dashboard, /function scopeLockBulkAction\(action\)/);
assert.match(dashboard, /id="sync-log-bulk-bar"/);
assert.match(dashboard, /paintSyncBulkProgress/);
assert.match(dashboard, /Remove selected/);
assert.match(dashboard, /Keep selected/);
assert.match(dashboard, /After scope close/);
assert.match(dashboard, /Added to release/);
assert.match(dashboard, /function syncLogTicketLink\(key\)/);
assert.match(dashboard, /data-issue-key="\$\{esc\(row\.key\)\}"/);
assert.match(dashboard, /function sortSyncLog\(key\)/);
assert.match(dashboard, /id="sync-log-query"/);
assert.doesNotMatch(dashboard, /function toggleSyncJob\(button\)/);
assert.match(dashboard, /Comment template/);
assert.doesNotMatch(dashboard, /id="nav-scope-lock"/);
assert.match(dashboard, /<th>Scope<\/th>/);
assert.match(dashboard, /class="release-scope-grid"/);
assert.match(dashboard, /Locked as of for/);
assert.match(dashboard, /function scopeLockProjectsFor\(release\)/);
assert.match(dashboard, /data-project=/);
assert.match(dashboard, /function scopeLockAsOfChange\(input\)/);
assert.match(dashboard, /function syncLogLateItems\(run\)/);
assert.doesNotMatch(dashboard, /function syncLogIsAfterClose/);
assert.doesNotMatch(dashboard, /function syncLogLockDate/);
assert.match(dashboard, /syncLogScopeLabel\(syncLogLateItems\(run\)\)/);
assert.match(dashboard, /function scopeLockGridAction\(button\)/);
assert.doesNotMatch(dashboard, /scope-lock-director/);
assert.doesNotMatch(dashboard, /\{\{devDirector\}\}/);

async function checkCommenter() {
  const { removeLockedIssue } = require('../lib/scope-lock-run');
  const calls = [];
  const jira = async (method, apiPath, body) => {
    calls.push({ method, apiPath, body });
    if (String(apiPath).includes('/myself')) {
      return { ok: true, json: { displayName: 'Ada Admin', accountId: 'acc-ada' } };
    }
    return { ok: true, json: {} };
  };
  await removeLockedIssue({
    jira,
    loadConfig: () => ({}),
  }, {
    key: 'NFS-2',
    release: 'N2027.R1',
    id: 'N2027.R1\nNFS-2',
    summary: 'Add a field',
    type: 'Enhancement',
    addedBy: 'Sam',
    accountId: 'acc-sam',
    scopeClose: '2026-11-05',
  });
  const comment = calls.find(call => call.method === 'POST' && String(call.apiPath).includes('/comment'));
  assert.ok(comment, 'posts a comment');
  const mentions = comment.body.body.content[0].content.filter(node => node.type === 'mention');
  assert.strictEqual(mentions[1].attrs.id, 'acc-ada');
  assert.strictEqual(mentions[1].attrs.text, '@Ada Admin');
}

checkCommenter().then(() => {
  console.log('scope lock tests passed');
}).catch(err => {
  console.error(err);
  process.exit(1);
});
