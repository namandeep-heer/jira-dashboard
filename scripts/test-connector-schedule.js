/**
 * Server schedule runs once, even when several dashboards are open.
 * Run: node scripts/test-connector-schedule.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildJobs, dueReleases, effectiveJql, listSyncProjects, skipReason } = require('../lib/connector-jobs');
const { createConnectorSchedule } = require('../lib/connector-schedule');

const state = {
  releases: [{ name: 'N2026.R2', patches: ['N2026.R2.P1'] }],
  projectSettings: { NFS: { releases: ['N2026.R2'], releaseMode: 'market' } },
  customProjects: [],
  connector: {
    scheduleEnabled: true,
    scheduleReleases: ['N2026.R2'],
    intervals: { 'N2026.R2': 60 },
    projects: ['NFS'],
    lastRun: {},
  },
  releaseCache: {},
};

const projects = listSyncProjects(state);
assert.ok(projects.some(project => project.key === 'NFS'));
assert.ok(projects.some(project => project.key === 'BUGS' && project.excludeRelease));
const nfs = projects.find(project => project.key === 'NFS');
const jql = effectiveJql(state, nfs, 'N2026.R2');
assert.ok(jql.includes('fixVersion = N2026.R2'));
assert.ok(!jql.toLowerCase().includes('fixversion is empty'));
state.connector.versionSync = { 'patches:N2026.R2': ['NFS'] };
const patchOnly = effectiveJql(state, nfs, 'N2026.R2');
assert.ok(patchOnly.includes('fixVersion = N2026.R2.P1'));
assert.ok(!patchOnly.includes('fixVersion = N2026.R2 ') && !patchOnly.includes('fixVersion in (N2026.R2'));
state.connector.versionSync = { 'N2026.R2.P1': ['NFS'] };
const legacyPatch = effectiveJql(state, nfs, 'N2026.R2');
assert.ok(legacyPatch.includes('fixVersion = N2026.R2.P1'));
state.connector.versionSync = {};
assert.strictEqual(skipReason(state, nfs, 'N2026.R2'), 'not-enabled');
state.connector.versionSync = { 'patches:N2026.R2': ['NFS'] };
const patchMember = Object.assign({}, nfs, { releases: [] });
assert.strictEqual(skipReason(state, patchMember, 'N2026.R2'), '');
assert.ok(effectiveJql(state, patchMember, 'N2026.R2').includes('fixVersion = N2026.R2.P1'));
state.connector.versionSync = { 'N2026.R2': ['NFS'], 'patches:N2026.R2': ['NFS'] };
const scoped = buildJobs(state, ['N2026.R2', 'patches:N2026.R2'], ['NFS']).filter(job => job.project.key === 'NFS');
const marketJob = scoped.find(job => job.release === 'N2026.R2');
const patchJob = scoped.find(job => job.release === 'patches:N2026.R2');
assert.strictEqual(marketJob.scope, 'market');
assert.strictEqual(marketJob.cacheRelease, 'N2026.R2');
assert.ok(marketJob.jql.includes('fixVersion = N2026.R2'));
assert.ok(!marketJob.jql.includes('P1'));
assert.strictEqual(patchJob.scope, 'patch');
assert.strictEqual(patchJob.label, 'N2026.R2 Patches (All)');
assert.ok(patchJob.jql.includes('fixVersion = N2026.R2.P1'));
assert.ok(!patchJob.jql.includes('fixVersion = N2026.R2 ') && !patchJob.jql.includes('fixVersion in (N2026.R2'));
const both = effectiveJql(state, nfs, 'N2026.R2');
assert.ok(both.includes('N2026.R2.P1'));
assert.ok(both.includes('fixVersion in (N2026.R2,'));
delete state.connector.versionSync;
assert.deepStrictEqual(dueReleases(state, Date.now()), ['N2026.R2']);
state.connector.lastRun['N2026.R2'] = Date.now();
assert.deepStrictEqual(dueReleases(state, Date.now()), []);
state.connector.lastRun = {};

let searches = 0;
const schedule = createConnectorSchedule({
  loadState: () => state,
  saveState: (next) => {
    state.connector.lastRun = Object.assign({}, next.connector.lastRun);
    state.connector.lastSync = next.connector.lastSync;
    state.releaseCache = next.releaseCache;
  },
  jira: async (method, apiPath, body) => {
    if (method === 'POST' && apiPath === '/rest/api/3/search/jql') {
      searches += 1;
      const patch = String(body && body.jql || '').includes('P1');
      return {
        ok: true,
        status: 200,
        json: {
          isLast: true,
          issues: [{
            id: patch ? '2' : '1',
            key: patch ? 'NFS-2' : 'NFS-1',
            fields: {
              summary: patch ? 'Patch' : 'One',
              status: { name: 'Closed' },
              fixVersions: [{ name: patch ? 'N2026.R2.P1' : 'N2026.R2' }],
            },
          }],
        },
      };
    }
    if (method === 'POST' && apiPath === '/rest/api/3/changelog/bulkfetch') {
      return {
        ok: true,
        status: 200,
        json: {
          issueChangeLogs: [{
            issueId: '1',
            changeHistories: [{
              created: '2026-12-01T00:00:00.000Z',
              items: [{ field: 'status', fieldId: 'status', fromString: 'Open', toString: 'Closed' }],
            }],
          }],
        },
      };
    }
    return { ok: false, status: 404, json: { error: 'unexpected' } };
  },
});

async function main() {
  await schedule.tick();
  assert.strictEqual(searches, 1);
  assert.strictEqual(state.releaseCache['N2026.R2'].NFS.issues[0].key, 'NFS-1');
  assert.ok(state.connector.lastRun['N2026.R2'] > 0);
  await schedule.tick();
  await schedule.tick();
  assert.strictEqual(searches, 1, 'a later tick must not sync again before the interval');

  state.connector.lastRun = {};
  schedule.hold();
  await schedule.tick();
  assert.strictEqual(searches, 1, 'a browser hold must not start another server sync');
  schedule.release();

  state.connector.versionSync = { 'N2026.R2': ['NFS'], 'patches:N2026.R2': ['NFS'] };
  state.connector.patchRowsScheduled = true;
  state.connector.lastRun = {};
  state.releaseCache = {};
  await schedule.run({ mode: 'schedule', releases: ['N2026.R2'], projects: ['NFS'] });
  await schedule.run({ mode: 'schedule', releases: ['patches:N2026.R2'], projects: ['NFS'] });
  const cached = state.releaseCache['N2026.R2'].NFS.issues.map(issue => issue.key).sort();
  assert.deepStrictEqual(cached, ['NFS-1', 'NFS-2']);
  assert.ok(!state.releaseCache['patches:N2026.R2']);
  console.log('connector-schedule: ok');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

const proxy = fs.readFileSync(path.join(__dirname, '..', 'proxy.js'), 'utf8');
const dashboard = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.ok(proxy.includes("app.get('/api/connector/schedule'"));
assert.ok(proxy.includes('connectorSchedule.start()'));
assert.ok(dashboard.includes('function pullConnectorSchedule'));
assert.ok(dashboard.includes('/lib/connector-windows.js'));
assert.ok(proxy.includes("/lib/connector-windows.js"));
assert.ok(dashboard.includes('id="sync-grid"'));
assert.ok(dashboard.includes('id="schedule-popup"'));
assert.ok(dashboard.includes('function openSchedulePopup'));
assert.ok(dashboard.includes('function projectsForScheduleRow'));
assert.ok(dashboard.includes('N2026.R2 Patches (All)') === false);
assert.ok(dashboard.includes("release.name + ' Patches (All)'"));
assert.ok(dashboard.includes('Scheduled sync runs once on this server.'));
assert.ok(!dashboard.includes('function runDueConnectorSchedules'));
assert.ok(!dashboard.includes('setInterval(runDueConnectorSchedules'));
assert.ok(proxy.includes('function backfillSyncLog'));
const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sync-log-store.js'), 'utf8');
assert.match(storeSrc, /const path = require\('path'\)/);
const { createSyncLogStore } = require('../lib/sync-log-store');
const { appendRun } = require('../lib/sync-log');
const logRoot = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sync-log-'));
const logFile = path.join(logRoot, 'sync-log.json');
fs.writeFileSync(logFile, JSON.stringify({
  runs: [{
    id: 'legacy-1',
    at: 1700000000000,
    mode: 'schedule',
    actor: 'System',
    releases: ['N2027.R1'],
    issues: 5,
    items: [{ key: 'NFS-2', release: 'N2027.R1', status: 'pending' }],
    jobs: [{
      release: 'N2027.R1',
      project: 'NFS',
      projectName: 'Lease',
      status: 'ok',
      issues: 5,
      addedKnown: true,
      added: [{ key: 'NFS-9', summary: 'New' }],
    }],
  }],
}));
const logStore = createSyncLogStore({ file: logFile });
const listed = logStore.list();
assert.strictEqual(listed.runs[0].issues, 5);
assert.strictEqual(listed.runs[0].jobCount, 1);
assert.strictEqual(listed.runs[0].scope.pending, 1);
assert.ok(!listed.runs[0].items);
assert.ok(!fs.existsSync(logFile));
assert.ok(fs.existsSync(path.join(logRoot, 'sync-log', 'index.json')));
const indexText = fs.readFileSync(path.join(logRoot, 'sync-log', 'index.json'), 'utf8');
assert.ok(!indexText.includes('NFS-9'));
assert.strictEqual(logStore.read('legacy-1').jobs[0].added[0].key, 'NFS-9');
logStore.append({
  at: 1700000000001,
  mode: 'manual',
  actor: 'ada@example.com',
  issues: 1,
  releases: ['N2027.R1'],
});
assert.strictEqual(logStore.list().runs[0].actor, 'ada@example.com');
assert.strictEqual(logStore.updateItem('N2027.R1\nNFS-2', { status: 'kept', detail: 'Left on the release.' }), true);
assert.strictEqual(logStore.read('legacy-1').items[0].status, 'kept');
assert.strictEqual(logStore.list().runs.find(run => run.id === 'legacy-1').scope.kept, 1);
logStore.save(appendRun({ runs: [] }, {
  at: 1700000000002,
  mode: 'schedule',
  actor: 'System',
  releases: ['N2027.R1'],
  synced: 2,
  issues: 4,
}));
assert.strictEqual(logStore.load().runs[0].issues, 4);
assert.strictEqual(fs.readdirSync(path.join(logRoot, 'sync-log', 'runs')).length, 1);
fs.rmSync(logRoot, { recursive: true, force: true });
