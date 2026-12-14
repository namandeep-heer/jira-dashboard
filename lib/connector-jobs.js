/**
 * Decide which release and project pairs a server-side sync should fetch.
 * The browser uses the same rules when it shows why a pair was skipped.
 */

'use strict';

const DEFAULT_PROJECTS = require('./default-projects');
const { releaseIsDue } = require('./connector-windows');

const BLANK_RELEASE = 'Blank';
const UNPLANNED_RELEASE = 'UnPlanned';
const DEFAULT_RELEASE_MODE = 'market';
const PATCH_SYNC_PREFIX = 'patches:';

function patchSyncKey(releaseName) {
  return PATCH_SYNC_PREFIX + String(releaseName || '').trim();
}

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

function versionSyncMap(state) {
  const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
  const map = connector.versionSync;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  return map;
}

function deriveVersionSync(state) {
  const map = {};
  function add(version, key) {
    const name = String(version || '').trim();
    if (!name || !key) return;
    if (!map[name]) map[name] = [];
    if (map[name].indexOf(key) === -1) map[name].push(key);
  }
  listSyncProjects(state).forEach(project => {
    if (ignoresRelease(project)) return;
    (project.releases || []).forEach(releaseName => {
      if (findMilestoneFreeRelease(state, releaseName)) {
        add(releaseName, project.key);
        return;
      }
      const patches = patchNames(findRelease(state, releaseName));
      const versions = expandFixVersions(releaseName, project.releaseMode, patches);
      if (versions.indexOf(releaseName) !== -1) add(releaseName, project.key);
      if (patches.some(patch => versions.indexOf(patch) !== -1)) add(patchSyncKey(releaseName), project.key);
    });
  });
  return map;
}

function versionCellOn(map, versionName, projectKey) {
  const list = map && map[versionName];
  return Array.isArray(list) && list.indexOf(projectKey) !== -1;
}

function resolveSyncTarget(releaseName, scope) {
  const raw = String(releaseName || '').trim();
  if (raw.indexOf(PATCH_SYNC_PREFIX) === 0) {
    return { key: raw, parent: raw.slice(PATCH_SYNC_PREFIX.length), scope: 'patch' };
  }
  const resolved = scope === 'market' || scope === 'patch' || scope === 'all' ? scope : 'all';
  return { key: raw, parent: raw, scope: resolved };
}

function versionsFor(state, project, releaseName, scope) {
  const target = resolveSyncTarget(releaseName, scope);
  const free = findMilestoneFreeRelease(state, target.parent);
  if (free) {
    if (target.scope === 'patch') return [];
    const sent = releaseSentValue(free);
    return sent ? [sent] : [];
  }
  const release = findRelease(state, target.parent);
  const map = versionSyncMap(state);
  let names;
  if (map) {
    names = [];
    const patches = patchNames(release);
    if (versionCellOn(map, target.parent, project.key)) names.push(target.parent);
    if (versionCellOn(map, patchSyncKey(target.parent), project.key) || patches.some(patch => versionCellOn(map, patch, project.key))) {
      patches.forEach(patch => names.push(patch));
    }
  } else {
    names = expandFixVersions(target.parent, project.releaseMode, patchNames(release));
  }
  if (target.scope === 'market') names = names.filter(name => name === target.parent);
  else if (target.scope === 'patch') names = names.filter(name => name !== target.parent);
  return uniqueNames(names);
}

function enabledForRelease(state, project, releaseName) {
  if (!project) return false;
  if (ignoresRelease(project)) return true;
  if (!releaseName) return false;
  const map = versionSyncMap(state);
  if (!map) return (project.releases || []).includes(releaseName);
  if (versionCellOn(map, releaseName, project.key)) return true;
  if (versionCellOn(map, patchSyncKey(releaseName), project.key)) return true;
  return patchNames(findRelease(state, releaseName)).some(patch => versionCellOn(map, patch, project.key));
}

function skipReason(state, project, releaseName, scope) {
  const target = resolveSyncTarget(releaseName, scope);
  if (!project) return 'unknown-project';
  if (ignoresRelease(project)) return target.scope === 'patch' ? 'not-enabled' : '';
  if (!target.parent) return 'not-enabled';
  if (target.scope === 'market' || target.scope === 'patch') {
    if (findMilestoneFreeRelease(state, target.parent)) {
      if (target.scope === 'patch') return 'not-enabled';
      const map = versionSyncMap(state);
      if (map && !versionCellOn(map, target.parent, project.key)) return 'not-enabled';
      if (!map && !(project.releases || []).includes(target.parent)) return 'not-enabled';
      return '';
    }
    return versionsFor(state, project, target.parent, target.scope).length ? '' : 'not-enabled';
  }
  if (!enabledForRelease(state, project, target.parent)) return 'not-enabled';
  const map = versionSyncMap(state);
  if (findMilestoneFreeRelease(state, target.parent)) {
    if (map && !versionCellOn(map, target.parent, project.key)) return 'not-enabled';
    return '';
  }
  if (!versionsFor(state, project, target.parent, 'all').length) return 'no-versions';
  return '';
}

function virtualClause(state, releaseName) {
  const free = findMilestoneFreeRelease(state, releaseName);
  if (!free) return '';
  const sent = releaseSentValue(free);
  return sent ? buildFixVersionClause([sent]) : 'fixVersion is EMPTY';
}

function effectiveJql(state, project, releaseName, scope) {
  const target = resolveSyncTarget(releaseName, scope);
  const stripped = stripFixVersionFromJql(project.jql);
  if (ignoresRelease(project)) return stripped;
  if (!target.parent || skipReason(state, project, target.parent, target.scope)) return injectJqlClause(stripped, 'key is EMPTY');
  if (findMilestoneFreeRelease(state, target.parent)) return injectJqlClause(stripped, virtualClause(state, target.parent));
  const versions = versionsFor(state, project, target.parent, target.scope);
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

function scheduledProjectKeys(state) {
  const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
  if (versionSyncMap(state)) return listSyncProjects(state).map(project => project.key);
  if (Array.isArray(connector.scheduleProjects)) return connector.scheduleProjects.filter(Boolean);
  if (Array.isArray(connector.projects)) return connector.projects.filter(Boolean);
  return listSyncProjects(state).map(project => project.key);
}

function migratePatchScheduleRows(state) {
  const connector = state && state.connector && typeof state.connector === 'object' ? state.connector : null;
  if (!connector || connector.patchRowsScheduled) return false;
  if (!Array.isArray(connector.scheduleReleases)) connector.scheduleReleases = [];
  const scheduled = connector.scheduleReleases;
  (state.releases || []).forEach(release => {
    if (!release || !release.name || isBuiltInRelease(release) || release.kind === 'none') return;
    if (scheduled.indexOf(release.name) === -1) return;
    const key = patchSyncKey(release.name);
    if (scheduled.indexOf(key) === -1) scheduled.push(key);
    if (connector.intervals && connector.intervals[release.name] != null && connector.intervals[key] == null) {
      connector.intervals[key] = connector.intervals[release.name];
    }
    if (connector.lastRun && connector.lastRun[release.name] && !connector.lastRun[key]) {
      connector.lastRun[key] = connector.lastRun[release.name];
    }
    (connector.scheduleWindows || []).forEach(item => {
      if (!item || !Array.isArray(item.releases)) return;
      const selected = item.applyTo === 'selected' || (item.applyTo !== 'all' && item.releases.length);
      if (!selected) return;
      if (item.releases.indexOf(release.name) !== -1 && item.releases.indexOf(key) === -1) item.releases.push(key);
    });
  });
  connector.patchRowsScheduled = true;
  return true;
}

function dueReleases(state, now) {
  const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
  if (!connector.scheduleEnabled) return [];
  if (!scheduledProjectKeys(state).length) return [];
  const releases = Array.isArray(connector.scheduleReleases) ? connector.scheduleReleases : [];
  const at = Number(now) || Date.now();
  return releases.filter(name => releaseIsDue(connector, name, at));
}

function buildJobs(state, releases, projectKeys) {
  const all = listSyncProjects(state);
  const wanted = Array.isArray(projectKeys) ? new Set(projectKeys) : null;
  const projects = wanted ? all.filter(project => wanted.has(project.key)) : connectorProjects(state);
  const jobs = [];
  uniqueNames(releases).forEach(release => {
    const target = resolveSyncTarget(release, release.indexOf(PATCH_SYNC_PREFIX) === 0 ? 'patch' : 'market');
    const scope = target.scope === 'patch'
      ? 'patch'
      : (findMilestoneFreeRelease(state, target.parent) ? 'all' : 'market');
    projects.forEach(project => {
      const reason = skipReason(state, project, target.parent, scope);
      jobs.push({
        release: target.key,
        cacheRelease: target.parent,
        scope,
        label: scope === 'patch' ? target.parent + ' Patches (All)' : target.parent,
        project: { key: project.key, name: project.name, color: project.color },
        skipReason: reason,
        jql: reason ? '' : effectiveJql(state, project, target.parent, scope),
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
  scheduledProjectKeys,
  dueReleases,
  buildJobs,
  effectiveJql,
  skipReason,
  versionSyncMap,
  versionsFor,
  deriveVersionSync,
  patchSyncKey,
  resolveSyncTarget,
  migratePatchScheduleRows,
};
