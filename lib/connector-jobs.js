/**
 * Decide which release and project pairs a server-side sync should fetch.
 * The browser uses the same rules when it shows why a pair was skipped.
 */

'use strict';

const DEFAULT_PROJECTS = require('./default-projects');

const BLANK_RELEASE = 'Blank';
const UNPLANNED_RELEASE = 'UnPlanned';
const DEFAULT_RELEASE_MODE = 'market';

function uniqueNames(names) {
  const seen = new Set();
  const out = [];
  (names || []).forEach(name => {
    const value = String(name || '').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    out.push(value);
  });
  return out;
}

function normalizeReleaseMode(mode) {
  if (mode === 'patch' || mode === 'market+patch' || mode === 'market') return mode;
  return DEFAULT_RELEASE_MODE;
}

function isVirtualRelease(name) {
  return name === BLANK_RELEASE || name === UNPLANNED_RELEASE;
}

function isBuiltInRelease(release) {
  if (!release) return false;
  return release.kind === 'blank' || release.kind === 'unplanned' || isVirtualRelease(release.name);
}

function marketReleaseNames(state) {
  return (state.releases || [])
    .filter(release => release && release.name && !isBuiltInRelease(release))
    .map(release => release.name);
}

function findRelease(state, name) {
  return (state.releases || []).find(release => release && release.name === name) || null;
}

function releaseSentValue(release) {
  if (!release) return '';
  if (release.kind === 'blank' || release.name === BLANK_RELEASE) return '';
  if (release.kind === 'unplanned' || release.name === UNPLANNED_RELEASE) return UNPLANNED_RELEASE;
  return '';
}

function findMilestoneFreeRelease(state, name) {
  const release = findRelease(state, name);
  if (release && (release.kind === 'blank' || release.kind === 'unplanned' || isVirtualRelease(release.name))) return release;
  if (name === BLANK_RELEASE) return { name: BLANK_RELEASE, kind: 'blank' };
  if (name === UNPLANNED_RELEASE) return { name: UNPLANNED_RELEASE, kind: 'unplanned' };
  return null;
}

function formatFixVersionValue(name) {
  if (/[\s(),]/.test(name)) return '"' + String(name).replace(/"/g, '\\"') + '"';
  return name;
}

function buildFixVersionClause(names) {
  const list = uniqueNames(names);
  if (!list.length) return '';
  const formatted = list.map(formatFixVersionValue);
  if (list.length === 1) return 'fixVersion = ' + formatted[0];
  return 'fixVersion in (' + formatted.join(', ') + ')';
}

function injectJqlClause(jql, clause) {
  if (!clause) return jql;
  const orderByMatch = String(jql || '').match(/\s+ORDER\s+BY\s+/i);
  if (orderByMatch) {
    const insertPos = orderByMatch.index;
    return jql.substring(0, insertPos) + ' AND ' + clause + jql.substring(insertPos);
  }
  return (jql || '') + ' AND ' + clause;
}

function stripFixVersionFromJql(jql) {
  let out = String(jql || '');
  [
    /\s+AND\s+\(\s*fixVersion\s+not\s+in\s*\([^)]*\)\s+AND\s+fixVersion\s+is\s+not\s+EMPTY\s*\)/gi,
    /\s+AND\s+fixVersion\s+is\s+not\s+EMPTY/gi,
    /\s+AND\s+fixVersion\s+is\s+EMPTY/gi,
    /\s+AND\s+fixVersion\s+not\s+in\s*\([^)]*\)/gi,
    /\s+AND\s+fixVersion\s+in\s*\([^)]*\)/gi,
    /\s+AND\s+fixVersion\s*=\s*(?:"[^"]*"|[^\s]+)/gi,
    /^\s*\(\s*fixVersion\s+not\s+in\s*\([^)]*\)\s+AND\s+fixVersion\s+is\s+not\s+EMPTY\s*\)\s*(?:AND\s+)?/gi,
    /^\s*fixVersion\s+is\s+not\s+EMPTY\s*(?:AND\s+)?/gi,
    /^\s*fixVersion\s+is\s+EMPTY\s*(?:AND\s+)?/gi,
    /^\s*fixVersion\s+not\s+in\s*\([^)]*\)\s*(?:AND\s+)?/gi,
    /^\s*fixVersion\s+in\s*\([^)]*\)\s*(?:AND\s+)?/gi,
    /^\s*fixVersion\s*=\s*(?:"[^"]*"|[^\s]+)\s*(?:AND\s+)?/gi,
  ].forEach(re => { out = out.replace(re, ' '); });
  return out.replace(/\s+/g, ' ').trim();
}

function patchNames(release) {
  if (!release) return [];
  const patches = Array.isArray(release.patches) ? release.patches : [];
  return uniqueNames(patches.map(patch => typeof patch === 'string' ? patch : (patch && patch.name) || ''));
}

function expandFixVersions(marketReleaseName, mode, patches) {
  const name = String(marketReleaseName || '').trim();
  if (!name) return [];
  const resolved = normalizeReleaseMode(mode);
  if (resolved === 'patch') return uniqueNames(patches);
  if (resolved === 'market+patch') return uniqueNames([name].concat(patches || []));
  return [name];
}

function settingsFor(state, key) {
  const all = state.projectSettings || {};
  return all[key] && typeof all[key] === 'object' ? all[key] : {};
}

function listSyncProjects(state) {
  const markets = marketReleaseNames(state);
  const builtinKeys = new Set(DEFAULT_PROJECTS.map(project => project.key));
  const projects = DEFAULT_PROJECTS.map(project => {
    const settings = settingsFor(state, project.key);
    const releases = settings.releases && settings.releases.length
      ? uniqueNames(settings.releases)
      : (project.excludeRelease ? [] : markets.slice());
    return {
      key: project.key,
      name: project.name,
      color: project.color,
      category: project.category,
      excludeRelease: !!project.excludeRelease,
      jql: settings.jql || project.jql,
      releaseMode: normalizeReleaseMode(settings.releaseMode || project.releaseMode),
      releases,
      removed: !!settings.removed,
      enabled: settings.enabled !== false,
    };
  }).filter(project => !project.removed && project.enabled);

  (state.customProjects || []).forEach(project => {
    if (!project || !project.key || builtinKeys.has(project.key)) return;
    const settings = settingsFor(state, project.key);
    if (settings.removed || settings.enabled === false) return;
    projects.push({
      key: project.key,
      name: project.name || project.key,
      color: project.color || '#888888',
      category: project.category || '',
      excludeRelease: !!project.excludeRelease,
      jql: settings.jql || project.jql || '',
      releaseMode: normalizeReleaseMode(settings.releaseMode || project.releaseMode),
      releases: uniqueNames(
        (settings.releases && settings.releases.length && settings.releases)
        || project.releases
        || []
      ),
      removed: false,
      enabled: true,
    });
  });
  return projects;
}

function ignoresRelease(project) {
  return !!(project && project.excludeRelease && (!project.releases || !project.releases.length));
}

function versionsFor(state, project, releaseName) {
  const free = findMilestoneFreeRelease(state, releaseName);
  if (free) {
    const sent = releaseSentValue(free);
    return sent ? [sent] : [];
  }
  const release = findRelease(state, releaseName);
  return expandFixVersions(releaseName, project.releaseMode, patchNames(release));
}

function enabledForRelease(project, releaseName) {
  if (!project) return false;
  if (ignoresRelease(project)) return true;
  if (!releaseName) return false;
  return (project.releases || []).includes(releaseName);
}

function skipReason(state, project, releaseName) {
  if (!project) return 'unknown-project';
  if (ignoresRelease(project)) return '';
  if (!releaseName || !enabledForRelease(project, releaseName)) return 'not-enabled';
  if (findMilestoneFreeRelease(state, releaseName)) return '';
  if (!versionsFor(state, project, releaseName).length) return 'no-versions';
  return '';
}

function virtualClause(state, releaseName) {
  const free = findMilestoneFreeRelease(state, releaseName);
  if (!free) return '';
  const sent = releaseSentValue(free);
  return sent ? buildFixVersionClause([sent]) : 'fixVersion is EMPTY';
}

function effectiveJql(state, project, releaseName) {
  const stripped = stripFixVersionFromJql(project.jql);
  if (ignoresRelease(project)) return stripped;
  if (!releaseName || !enabledForRelease(project, releaseName)) return injectJqlClause(stripped, 'key is EMPTY');
  if (findMilestoneFreeRelease(state, releaseName)) return injectJqlClause(stripped, virtualClause(state, releaseName));
  const versions = versionsFor(state, project, releaseName);
  if (!versions.length) return injectJqlClause(stripped, 'key is EMPTY');
  if (stripped.toLowerCase().includes('fixversion')) return stripped;
  return injectJqlClause(stripped, buildFixVersionClause(versions));
}

function connectorProjects(state) {
  const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
  const all = listSyncProjects(state);
  if (!Array.isArray(connector.projects)) return all;
  const wanted = new Set(connector.projects);
  return all.filter(project => wanted.has(project.key));
}

function dueReleases(state, now) {
  const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
  if (!connector.scheduleEnabled) return [];
  const projects = connectorProjects(state);
  if (!projects.length) return [];
  const releases = Array.isArray(connector.scheduleReleases) ? connector.scheduleReleases : [];
  const intervals = connector.intervals || {};
  const lastRun = connector.lastRun || {};
  const at = Number(now) || Date.now();
  return releases.filter(name => {
    const minutes = Number(intervals[name]) || 60;
    return at - (Number(lastRun[name]) || 0) >= minutes * 60 * 1000;
  });
}

function buildJobs(state, releases, projectKeys) {
  const all = listSyncProjects(state);
  const wanted = Array.isArray(projectKeys) ? new Set(projectKeys) : null;
  const projects = wanted ? all.filter(project => wanted.has(project.key)) : connectorProjects(state);
  const jobs = [];
  uniqueNames(releases).forEach(release => {
    projects.forEach(project => {
      const reason = skipReason(state, project, release);
      jobs.push({
        release,
        project: { key: project.key, name: project.name, color: project.color },
        skipReason: reason,
        jql: reason ? '' : effectiveJql(state, project, release),
      });
    });
  });
  return jobs;
}

module.exports = {
  BLANK_RELEASE,
  UNPLANNED_RELEASE,
  listSyncProjects,
  connectorProjects,
  dueReleases,
  buildJobs,
  effectiveJql,
  skipReason,
};
