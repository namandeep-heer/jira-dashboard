/**
 * Server schedule runs once, even when several dashboards are open.
 * Run: node scripts/test-connector-schedule.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { dueReleases, effectiveJql, listSyncProjects } = require('../lib/connector-jobs');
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
const jql = effectiveJql(state, projects.find(project => project.key === 'NFS'), 'N2026.R2');
assert.ok(jql.includes('fixVersion = N2026.R2'));
assert.ok(!jql.toLowerCase().includes('fixversion is empty'));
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
  jira: async (method, apiPath) => {
    if (method === 'POST' && apiPath === '/rest/api/3/search/jql') {
      searches += 1;
      return {
        ok: true,
        status: 200,
        json: {
          isLast: true,
          issues: [{
            id: '1',
            key: 'NFS-1',
            fields: { summary: 'One', status: { name: 'Closed' } },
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
assert.ok(dashboard.includes('Scheduled sync runs once on this server.'));
assert.ok(!dashboard.includes('function runDueConnectorSchedules'));
assert.ok(!dashboard.includes('setInterval(runDueConnectorSchedules'));
assert.ok(proxy.includes('function backfillSyncLog'));
const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sync-log-store.js'), 'utf8');
assert.match(storeSrc, /const path = require\('path'\)/);
const { createSyncLogStore } = require('../lib/sync-log-store');
const { appendRun } = require('../lib/sync-log');
const logFile = path.join(require('os').tmpdir(), 'sync-log-test.json');
const logStore = createSyncLogStore({ file: logFile });
logStore.save(appendRun({ runs: [] }, {
  at: 1700000000000,
  mode: 'schedule',
  actor: 'System',
  releases: ['N2027.R1'],
  synced: 2,
  issues: 5,
}));
assert.strictEqual(logStore.load().runs[0].issues, 5);
fs.unlinkSync(logFile);
