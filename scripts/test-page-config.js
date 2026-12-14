/**
 * Unit tests for per-page config JSON files under config/.
 * Run: node scripts/test-page-config.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPageConfig, PAGE_CONFIGS, stripProjectEnabledFlags, retainAdminConfig } = require('../lib/page-config');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-'));
const pageConfig = createPageConfig({ configDir: tmpDir });

assert.deepStrictEqual(
  PAGE_CONFIGS.map(page => page.file),
  ['connector.json', 'projects.json', 'releases.json', 'fields.json', 'menu.json', 'resources.json']
);

const state = {
  page: 'projects-config',
  creds: { url: 'https://example.atlassian.net', email: 'admin@example.com', token: 'secret-token' },
  customProjects: [{ key: 'NEW', jql: 'project = NEW' }],
  projectSettings: { NFS: { jql: 'project = NFS AND issuetype = Bug' } },
  releases: [{ name: 'N2026.R1', patches: ['N2026.R1.P1'] }],
  milestones: [{ id: 'sc', label: 'Scope Complete' }],
  enabled: ['key', 'summary'],
  customIds: { cf_devest: 'customfield_10204' },
  connector: { releases: ['N2026.R1'], scheduleEnabled: true, intervals: { 'N2026.R1': 60 }, lastRun: { 'N2026.R1': 123 }, lastSync: { at: 123, pairs: ['N2026.R1 · NFS'] }, lastManualAt: 456 },
  menuGroups: [
    { id: 'delivery', label: 'Products', categories: [], catchAll: true, pages: ['velocity', 'analytics'] },
    { id: 'quality', label: 'Quality', categories: ['Quality'], catchAll: false, pages: ['quality-insights'] },
  ],
  cache: { NFS: { issues: [] } },
  activeRelease: 'N2026.R1',
};

pageConfig.writeFromState(state);

const projectsPath = path.join(tmpDir, 'projects.json');
const projectsRaw = fs.readFileSync(projectsPath, 'utf8');
assert.ok(projectsRaw.startsWith('{\n'));
assert.ok(projectsRaw.endsWith('\n'));
const projects = JSON.parse(projectsRaw);
assert.strictEqual(projects.customProjects[0].key, 'NEW');
assert.strictEqual(projects.projectSettings.NFS.jql, 'project = NFS AND issuetype = Bug');

assert.ok(!fs.existsSync(path.join(tmpDir, 'setup.json')));
assert.ok(!JSON.stringify(projects).includes('secret-token'));

const fields = JSON.parse(fs.readFileSync(path.join(tmpDir, 'fields.json'), 'utf8'));
assert.deepStrictEqual(fields.enabled, ['key', 'summary']);
assert.strictEqual(fields.customIds.cf_devest, 'customfield_10204');

const connector = JSON.parse(fs.readFileSync(path.join(tmpDir, 'connector.json'), 'utf8'));
assert.strictEqual(connector.scheduleEnabled, true);
assert.deepStrictEqual(connector.releases, ['N2026.R1']);
assert.ok(!('lastRun' in connector));
assert.ok(!('lastSync' in connector));
assert.ok(!('lastManualAt' in connector));
assert.ok(!('connector' in connector));

const stripped = pageConfig.stripFromState(state);
assert.ok(!stripped.customProjects);
assert.ok(!stripped.projectSettings);
assert.ok(!stripped.releases);
assert.ok(!stripped.milestones);
assert.ok(!stripped.enabled);
assert.ok(!stripped.customIds);
assert.ok(!stripped.connector);
assert.ok(!stripped.menuGroups);
assert.strictEqual(stripped.activeRelease, 'N2026.R1');
assert.ok(stripped.cache);
assert.strictEqual(stripped.creds.token, 'secret-token');

const merged = pageConfig.mergeIntoState(stripped);
assert.strictEqual(merged.projectSettings.NFS.jql, 'project = NFS AND issuetype = Bug');
assert.strictEqual(merged.releases[0].name, 'N2026.R1');
assert.strictEqual(merged.connector.scheduleEnabled, true);
assert.ok(!merged.connector.lastRun);
assert.ok(!merged.connector.lastSync);
assert.ok(!merged.connector.lastManualAt);
assert.strictEqual(merged.menuGroups[0].label, 'Products');
assert.deepStrictEqual(merged.menuGroups[1].pages, ['quality-insights']);
assert.strictEqual(merged.creds.email, 'admin@example.com');
assert.strictEqual(merged.creds.token, 'secret-token');

const beforeMtime = fs.statSync(projectsPath).mtimeMs;
pageConfig.writeFromState(state);
assert.strictEqual(fs.statSync(projectsPath).mtimeMs, beforeMtime);

const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-migrate-'));
const migrator = createPageConfig({ configDir: otherDir });
const existing = path.join(otherDir, 'projects.json');
fs.writeFileSync(existing, JSON.stringify({
  customProjects: [{ key: 'FROMFILE' }],
  projectSettings: { FCO: { jql: 'project = FCO' } },
}, null, 2) + '\n');
migrator.migrateFromStore({
  customProjects: [{ key: 'FROMSTORE' }],
  projectSettings: { NFS: { jql: 'from-store' } },
  releases: [{ name: 'N2026.R2' }],
});
assert.strictEqual(JSON.parse(fs.readFileSync(existing, 'utf8')).customProjects[0].key, 'FROMFILE');
assert.strictEqual(
  JSON.parse(fs.readFileSync(path.join(otherDir, 'releases.json'), 'utf8')).releases[0].name,
  'N2026.R2'
);
assert.ok(!fs.existsSync(path.join(otherDir, 'fields.json')));

const mergedAfterMigrate = migrator.mergeIntoState({
  customProjects: [{ key: 'FROMSTORE' }],
  projectSettings: { NFS: { jql: 'from-store' } },
});
assert.strictEqual(mergedAfterMigrate.customProjects[0].key, 'FROMFILE');
assert.strictEqual(mergedAfterMigrate.projectSettings.FCO.jql, 'project = FCO');
assert.ok(!mergedAfterMigrate.projectSettings.NFS);

const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-corrupt-'));
const corruptor = createPageConfig({ configDir: corruptDir });
const corruptFields = path.join(corruptDir, 'fields.json');
const corruptProjects = path.join(corruptDir, 'projects.json');
fs.writeFileSync(corruptFields, '{ not json', 'utf8');
fs.writeFileSync(corruptProjects, JSON.stringify({
  customProjects: [],
  projectSettings: {
    PEGL: { jql: 'project in (NFS) AND issuetype = "R&D Pre-GoLive Bug"' },
  },
}).replace('\\"', '"'), 'utf8');
const recovered = corruptor.mergeIntoState({ enabled: ['summary'] });
assert.deepStrictEqual(recovered.enabled, ['summary']);
assert.ok(recovered._pageConfigErrors.some(msg => msg.includes('fields.json')));
assert.ok(recovered._pageConfigErrors.some(msg => msg.includes('projects.json')));
assert.ok(fs.readdirSync(corruptDir).some(name => name.startsWith('fields.json.corrupt-')));
assert.ok(fs.readdirSync(corruptDir).some(name => name.startsWith('projects.json.corrupt-')));
const written = corruptor.writeFromState({
  enabled: ['other'],
  customIds: {},
  customProjects: [],
  projectSettings: {},
});
assert.ok(!written.includes('fields.json'));
assert.ok(!written.includes('projects.json'));
assert.strictEqual(fs.readFileSync(corruptFields, 'utf8'), '{ not json');
assert.ok(fs.readFileSync(corruptProjects, 'utf8').includes('R&D Pre-GoLive Bug'));
corruptor.mergeIntoState({});
assert.strictEqual(
  fs.readdirSync(corruptDir).filter(name => name.startsWith('fields.json.corrupt-')).length,
  1
);

const keepDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-keep-'));
const keeper = createPageConfig({ configDir: keepDir });
const keepProjects = path.join(keepDir, 'projects.json');
fs.writeFileSync(keepProjects, JSON.stringify({
  customProjects: [],
  projectSettings: { NFS: { jql: 'project = NFS' } },
}, null, 2) + '\n');
assert.ok(!keeper.writeFromState({
  customProjects: [],
  projectSettings: {},
}).includes('projects.json'));
assert.strictEqual(JSON.parse(fs.readFileSync(keepProjects, 'utf8')).projectSettings.NFS.jql, 'project = NFS');

keeper.writeFromState({
  customProjects: [],
  projectSettings: {
    NFS: { releaseMode: 'market', releases: [] },
    PEGL: { releaseMode: 'market', releases: [] },
  },
});
const kept = JSON.parse(fs.readFileSync(keepProjects, 'utf8'));
assert.strictEqual(kept.projectSettings.NFS.jql, 'project = NFS');
assert.strictEqual(kept.projectSettings.NFS.releaseMode, undefined);
assert.deepStrictEqual(kept.projectSettings.PEGL, { releaseMode: 'market', releases: [] });

const enabledDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-enabled-'));
const enabledPages = createPageConfig({ configDir: enabledDir });
enabledPages.writeFromState({
  customProjects: [],
  projectSettings: { NFS: { jql: 'project = NFS', enabled: true } },
});
const disableAttempt = {
  customProjects: [],
  projectSettings: { NFS: { jql: 'project = NFS AND type = Bug', enabled: false } },
};
stripProjectEnabledFlags(disableAttempt);
assert.strictEqual(disableAttempt.projectSettings.NFS.enabled, undefined);
enabledPages.writeFromState(disableAttempt);
const keptFlag = JSON.parse(fs.readFileSync(path.join(enabledDir, 'projects.json'), 'utf8'));
assert.strictEqual(keptFlag.projectSettings.NFS.enabled, true);
assert.strictEqual(keptFlag.projectSettings.NFS.jql, 'project = NFS AND type = Bug');
enabledPages.writeFromState({
  customProjects: [],
  projectSettings: { NFS: { enabled: false } },
});
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(enabledDir, 'projects.json'), 'utf8')).projectSettings.NFS.enabled, false);

const resourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-dashboard-page-config-resources-'));
const resourcePages = createPageConfig({ configDir: resourceDir });
const resourceFile = path.join(resourceDir, 'resources.json');
fs.writeFileSync(resourceFile, JSON.stringify({
  teams: [{ id: 'tm_a', name: 'Core', devManager: 'Ada', prodManager: '', developers: [{ name: 'Ada', country: 'Canada', province: 'Ontario' }], qas: ['Uma'] }],
  holidays: [{ id: 'h1', name: 'Day', start: '2026-07-01', provinces: ['ON', 'QC'] }],
  timeOff: [{ id: 'o1', person: 'Ada', type: 'personal', start: '2026-07-02', end: '2026-07-02' }],
}, null, 2) + '\n');
const loadedResources = resourcePages.mergeIntoState({});
assert.strictEqual(loadedResources.resources.people.find(person => person.name === 'Ada').province, 'ON');
assert.strictEqual(loadedResources.resources.teams[0].developers[0].country, undefined);
assert.strictEqual(loadedResources.resources.holidays[0].provinces.length, 2);
assert.ok(!resourcePages.writeFromState({ page: 'setup' }).includes('resources.json'));
assert.strictEqual(JSON.parse(fs.readFileSync(resourceFile, 'utf8')).teams[0].name, 'Core');
assert.ok(resourcePages.writeFromState({
  resources: {
    teams: [{ id: 'tm_a', name: 'Core', devManager: 'Kaveh Vakili', developers: [{ name: 'Ada' }] }],
    people: [{ name: 'Kaveh Vakili', country: 'Canada', province: 'QC' }, { name: 'Ada', country: 'Canada', province: 'ON' }],
    holidays: [],
    timeOff: [],
  },
}).includes('resources.json'));
const savedManager = resourcePages.mergeIntoState({});
assert.strictEqual(savedManager.resources.people.find(person => person.name === 'Kaveh Vakili').province, 'QC');
assert.strictEqual(savedManager.resources.teams[0].devManagerCountry, undefined);
assert.ok(resourcePages.writeFromState({ resources: { teams: [], holidays: [], timeOff: [] } }).includes('resources.json'));
assert.deepStrictEqual(JSON.parse(fs.readFileSync(resourceFile, 'utf8')).teams, []);

const existingConfig = {
  connector: { releases: ['A'], projects: ['P'], scheduleReleases: ['A'], scheduleEnabled: true, intervals: { A: 60 }, scheduleWindows: [{ id: 'w1', days: [1, 2, 3, 4, 5], start: '06:00', end: '18:00', everyMinutes: 5, applyTo: 'all', releases: [] }], scheduleProjects: ['P'] },
  customProjects: [{ key: 'X' }],
  projectSettings: { X: { jql: 'project = X', enabled: true } },
  releases: [{ name: 'A' }],
  milestones: [{ id: 'm1' }],
  enabled: ['summary'],
  customIds: { summary: 'customfield_1' },
};
const incomingConfig = JSON.parse(JSON.stringify(existingConfig));
incomingConfig.connector.releases = ['B'];
incomingConfig.connector.scheduleEnabled = false;
existingConfig.connector.versionSync = { A: ['P'] };
incomingConfig.connector.versionSync = { B: ['Q'] };
incomingConfig.projectSettings.X.jql = 'changed';
incomingConfig.releases = [];
incomingConfig.milestones = [];
incomingConfig.enabled = [];
incomingConfig.customIds = {};
const keptConfig = retainAdminConfig(existingConfig, incomingConfig, { role: 'admin', email: 'admin@example.com' });
assert.deepStrictEqual(keptConfig.connector.releases, ['A']);
assert.strictEqual(keptConfig.connector.scheduleEnabled, true);
assert.strictEqual(keptConfig.connector.scheduleWindows[0].id, 'w1');
assert.deepStrictEqual(keptConfig.connector.scheduleProjects, ['P']);
assert.deepStrictEqual(keptConfig.connector.versionSync, { A: ['P'] });
assert.strictEqual(keptConfig.projectSettings.X.jql, 'project = X');
assert.strictEqual(keptConfig.releases[0].name, 'A');
assert.strictEqual(keptConfig.milestones[0].id, 'm1');
assert.deepStrictEqual(keptConfig.enabled, ['summary']);
assert.strictEqual(keptConfig.customIds.summary, 'customfield_1');

fs.rmSync(tmpDir, { recursive: true, force: true });
fs.rmSync(otherDir, { recursive: true, force: true });
fs.rmSync(corruptDir, { recursive: true, force: true });
fs.rmSync(keepDir, { recursive: true, force: true });
fs.rmSync(resourceDir, { recursive: true, force: true });
console.log('page-config: ok');
