/**
 * Menu group assignment.
 * Run: node scripts/test-menu.js
 */

'use strict';

const assert = require('assert');
const { normalizeMenuGroups, assignProjects, defaultMenuGroups, layoutInsightPages } = require('../lib/menu');

const projects = [
  { key: 'NFS', id: 'p0', name: 'Lease Accounting', category: 'Core Modules' },
  { key: 'FCO', id: 'p1', name: 'FOS', category: 'Infrastructure' },
  { key: 'BUGS', id: 'p6', name: 'Open Bugs', category: 'Quality' },
  { key: 'PEGL', id: 'p7', name: 'Pre-Go Live', category: 'Quality' },
  { key: 'NEW', id: 'cp_new', name: 'Extra', category: '' },
];

const defaults = normalizeMenuGroups(undefined);
assert.strictEqual(defaults[0].id, 'delivery');
assert.strictEqual(defaults[0].catchAll, true);
assert.strictEqual(defaults[1].label, 'Quality');
assert.deepStrictEqual(defaults[1].categories, ['Quality']);
assert.deepStrictEqual(defaults[0].pages, [
  'phase-timeline', 'log', 'scope-change',
  'analytics', 'release-report',
  'release-plan', 'data-gaps',
  'team', 'velocity',
]);
assert.ok(defaults[0].pages.includes('velocity'));
assert.ok(defaults[1].pages.includes('quality-insights'));
assert.ok(!defaults[0].pages.includes('quality-insights'));

const buckets = assignProjects(defaults, projects);
assert.deepStrictEqual(buckets[0].map(p => p.key), ['NFS', 'FCO', 'NEW']);
assert.deepStrictEqual(buckets[1].map(p => p.key), ['BUGS', 'PEGL']);

const custom = normalizeMenuGroups([
  { id: 'delivery', label: 'Products', catchAll: true, categories: [], pages: ['analytics', 'velocity', 'nope'] },
  { id: 'quality', label: 'Quality', categories: ['Quality'], pages: ['quality-insights'] },
  { label: 'Platform', categories: ['Infrastructure'], pages: [] },
]);
assert.strictEqual(custom[0].label, 'Products');
assert.strictEqual(custom[2].id, 'platform');
assert.deepStrictEqual(custom[0].pages, ['analytics', 'velocity']);
assert.deepStrictEqual(custom[1].pages, ['quality-insights']);
assert.deepStrictEqual(custom[2].pages, []);

const customBuckets = assignProjects(custom, projects);
assert.deepStrictEqual(customBuckets[0].map(p => p.key), ['NFS', 'NEW']);
assert.deepStrictEqual(customBuckets[1].map(p => p.key), ['BUGS', 'PEGL']);
assert.deepStrictEqual(customBuckets[2].map(p => p.key), ['FCO']);

const firstWins = assignProjects([
  { id: 'a', label: 'A', categories: ['Quality'], catchAll: false, pages: ['velocity'] },
  { id: 'b', label: 'B', categories: ['Quality'], catchAll: true, pages: [] },
], projects);
assert.deepStrictEqual(firstWins[0].map(p => p.key), ['BUGS', 'PEGL']);
assert.ok(firstWins[1].every(p => p.category !== 'Quality'));

const laidOut = layoutInsightPages(defaults[0].pages);
assert.deepStrictEqual(laidOut.map(section => section.label), ['Trackers', 'Insights', 'Planning', 'Dev Tools']);
assert.deepStrictEqual(laidOut[0].pages, ['phase-timeline', 'log', 'scope-change']);
assert.deepStrictEqual(laidOut[1].pages, ['analytics', 'release-report']);
assert.deepStrictEqual(laidOut[2].pages, ['release-plan', 'data-gaps']);
assert.deepStrictEqual(laidOut[3].pages, ['team', 'velocity']);
assert.deepStrictEqual(layoutInsightPages(['velocity', 'analytics', 'quality-insights']), [
  { id: 'insights', label: 'Insights', pages: ['analytics'] },
  { id: 'dev-tools', label: 'Dev Tools', pages: ['velocity'] },
  { id: '', label: '', pages: ['quality-insights'] },
]);
assert.deepStrictEqual(layoutInsightPages(defaults[1].pages), [
  { id: '', label: '', pages: ['quality-insights', 'quality-phase', 'quality-progress'] },
]);

assert.strictEqual(normalizeMenuGroups([])[0].id, 'delivery');
assert.strictEqual(defaultMenuGroups()[1].id, 'quality');

const dashboard = require('fs').readFileSync(require('path').join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.match(dashboard, /function renderMenuSection\(groupId, section, label, bodyHtml\)/);
assert.match(dashboard, /function toggleMenuSection\(groupId, section\)/);
assert.match(dashboard, /class="nav-section-toggle"/);
assert.match(dashboard, /renderMenuSection\(group\.id, 'projects', 'Projects', projectHtml\)/);
assert.match(dashboard, /renderMenuSection\(group\.id, 'insights', 'Insights', insightHtml\)/);
assert.match(dashboard, /Menu\.layoutInsightPages\(group\.pages\)/);
assert.match(dashboard, /class="nav-group-mark"/);
assert.match(dashboard, /function openNavFlyout\(group\)/);
assert.match(dashboard, /nav-group\.is-flyout > \.nav-group-body/);
assert.match(dashboard, /closest\('\.nav-section-toggle'\)/);
const configNav = dashboard.slice(dashboard.indexOf('id="nav-group-config"'), dashboard.indexOf('id="main"'));
assert.match(configNav, /data-section="general"[\s\S]*General Settings[\s\S]*id="nav-menu"[\s\S]*id="nav-users-config"[\s\S]*data-section="jira"[\s\S]*Jira Settings[\s\S]*id="nav-setup"[\s\S]*Jira Setup[\s\S]*id="nav-connector"[\s\S]*Jira Connector[\s\S]*id="nav-sync-log"[\s\S]*Jira Sync log[\s\S]*data-section="app"[\s\S]*App Settings[\s\S]*id="nav-fields"[\s\S]*Field Management[\s\S]*id="nav-projects-config"[\s\S]*Project Management[\s\S]*id="nav-milestones-config"[\s\S]*id="nav-releases-config"[\s\S]*data-section="planning"[\s\S]*Resource planning[\s\S]*id="nav-resource-teams"[\s\S]*id="nav-resource-holidays"[\s\S]*id="nav-resource-time"/);
assert.match(dashboard, /const SUPERADMIN_CONFIG_PAGES = new Set\(\[[\s\S]*'users-config'[\s\S]*'fields'[\s\S]*'projects-config'[\s\S]*'milestones-config'[\s\S]*'releases-config'[\s\S]*'sync-log'[\s\S]*\]\)/);
assert.match(dashboard, /if \(SUPERADMIN_CONFIG_PAGES\.has\(id\)\) return false;/);
assert.match(dashboard, /function collapseOtherMenuGroups\(keepId\)/);
assert.match(dashboard, /function collapseMenuSections\(groupId, keepSection\)/);
assert.match(dashboard, /collapseMenuSections\(groupId, section\)/);
assert.match(dashboard, /collapseMenuSections\(id, ''\)/);
assert.match(dashboard, /if \(!Object\.prototype\.hasOwnProperty\.call\(map, key\)\) return false;/);
assert.doesNotMatch(configNav, /Project Configuration/);
assert.doesNotMatch(configNav, /Field Configuration/);

console.log('menu: ok');
