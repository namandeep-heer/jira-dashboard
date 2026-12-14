/**
 * Shrink dashboard state before it is POSTed or written to data/store.json.
 * Config-page keys are then split into config/*.json by lib/page-config.js.
 * Synced Jira issues include descriptions, avatars, and full changelogs that
 * quickly exceed Express's JSON body limit and bloat the local store.
 */

'use strict';

const { isKeptChangelogItem, slimChangelogItem, changelogAuthorName, changelogAuthorEmail, changelogAuthorAccountId } = require('./scope-change');

const DROP_FIELD_KEYS = new Set([
  'description',
  'comment',
  'comments',
  'attachment',
  'worklog',
  'environment',
  'thumbnail',
  'watches',
  'votes',
  'issuerestriction',
  'timetracking',
  'aggregatetimeoriginalestimate',
  'aggregatetimeestimate',
  'aggregatetimespent',
  'timeoriginalestimate',
  'timeestimate',
  'timespent',
  'progress',
  'aggregateprogress',
  'workratio',
  'lastviewed',
  'security',
]);

const DROP_OBJECT_KEYS = new Set(['avatarUrls', 'self', 'iconUrl', 'iconUrls']);

function slimValue(value, depth = 0) {
  if (value == null || typeof value !== 'object' || depth > 8) return value;
  if (Array.isArray(value)) return value.map(v => slimValue(v, depth + 1));
  const out = {};
  Object.entries(value).forEach(([key, nested]) => {
    if (DROP_OBJECT_KEYS.has(key)) return;
    out[key] = slimValue(nested, depth + 1);
  });
  return out;
}

function slimChangelog(changelog) {
  if (!changelog || typeof changelog !== 'object') return changelog;
  const histories = (changelog.histories || [])
    .map(history => {
      const items = (history.items || [])
        .filter(item => isKeptChangelogItem(item))
        .map(item => slimChangelogItem(item));
      if (!items.length) return null;
      const author = changelogAuthorName(history);
      const row = { created: history.created, items };
      if (author) row.author = author;
      const email = changelogAuthorEmail(history);
      const accountId = changelogAuthorAccountId(history);
      if (email) row.authorEmail = email;
      if (accountId) row.authorAccountId = accountId;
      return row;
    })
    .filter(Boolean);
  const slimmed = {
    startAt: 0,
    maxResults: histories.length,
    total: histories.length,
    histories,
  };
  if (changelog._source) slimmed._source = changelog._source;
  if (changelog._includesFixVersions) slimmed._includesFixVersions = true;
  return slimmed;
}

function changelogHistorySig(history) {
  const items = (history && history.items || []).map(item => [
    item.fieldId || '',
    item.fromString || '',
    item.toString || '',
  ].join('\u0001')).sort();
  return String(history && history.created || '') + '\u0002' + items.join('\u0003');
}

function authorIndex(releaseCache) {
  const byKey = new Map();
  Object.values(releaseCache || {}).forEach(bucket => {
    Object.values(bucket || {}).forEach(project => {
      (project && project.issues || []).forEach(issue => {
        if (!issue || !issue.key) return;
        let sigs = byKey.get(issue.key);
        (issue.changelog && issue.changelog.histories || []).forEach(history => {
          const author = changelogAuthorName(history);
          if (!author) return;
          if (!sigs) {
            sigs = new Map();
            byKey.set(issue.key, sigs);
          }
          if (!sigs.has(changelogHistorySig(history))) sigs.set(changelogHistorySig(history), author);
        });
      });
    });
  });
  return byKey;
}

function preserveChangelogAuthors(nextState, previousState) {
  const known = authorIndex(previousState && previousState.releaseCache);
  if (!known.size || !nextState || !nextState.releaseCache) return nextState;
  Object.values(nextState.releaseCache).forEach(bucket => {
    Object.values(bucket || {}).forEach(project => {
      (project && project.issues || []).forEach(issue => {
        const sigs = issue && known.get(issue.key);
        if (!sigs) return;
        (issue.changelog && issue.changelog.histories || []).forEach(history => {
          if (changelogAuthorName(history)) return;
          const author = sigs.get(changelogHistorySig(history));
          if (author) history.author = author;
        });
      });
    });
  });
  return nextState;
}

function slimIssue(issue) {
  if (!issue || typeof issue !== 'object') return issue;
  const src = issue.fields || {};
  const fields = {};
  Object.entries(src).forEach(([key, value]) => {
    if (value == null) return;
    if (DROP_FIELD_KEYS.has(String(key).toLowerCase())) return;
    fields[key] = slimValue(value);
  });
  const out = { key: issue.key, fields };
  if (issue.id != null) out.id = issue.id;
  if (issue.changelog) out.changelog = slimChangelog(issue.changelog);
  return out;
}

function slimProjectCache(data) {
  if (!data || typeof data !== 'object') return data;
  if (data.err && !Array.isArray(data.issues)) return { err: data.err };
  const issues = Array.isArray(data.issues) ? data.issues.map(slimIssue) : [];
  const slimmed = { issues };
  if (data.total != null) slimmed.total = data.total;
  else slimmed.total = issues.length;
  if (data.maxResults != null) slimmed.maxResults = data.maxResults;
  if (data.startAt != null) slimmed.startAt = data.startAt;
  if (data.partial) slimmed.partial = true;
  if (data.err) slimmed.err = data.err;
  return slimmed;
}

function slimReleaseCache(releaseCache) {
  if (!releaseCache || typeof releaseCache !== 'object') return {};
  const out = {};
  Object.entries(releaseCache).forEach(([release, projects]) => {
    if (!projects || typeof projects !== 'object') {
      out[release] = projects;
      return;
    }
    out[release] = {};
    Object.entries(projects).forEach(([projectKey, data]) => {
      out[release][projectKey] = slimProjectCache(data);
    });
  });
  return out;
}

function slimDashboardState(state) {
  if (!state || typeof state !== 'object') return {};
  const releaseCache = state.releaseCache && typeof state.releaseCache === 'object'
    ? { ...state.releaseCache }
    : {};
  const selectedReleases = Array.isArray(state.activeReleases) ? state.activeReleases.filter(Boolean) : [];
  const mergedView = selectedReleases.length > 1;
  if (!mergedView && state.cache && typeof state.cache === 'object' && Object.keys(state.cache).length) {
    const releaseName = state.activeRelease || '';
    const existing = releaseCache[releaseName] && typeof releaseCache[releaseName] === 'object'
      ? releaseCache[releaseName]
      : {};
    releaseCache[releaseName] = { ...existing, ...state.cache };
  }
  const slimmed = { ...state };
  delete slimmed.charts;
  delete slimmed.cache;
  Object.keys(slimmed).forEach(key => {
    if (key.charAt(0) === '_') delete slimmed[key];
  });
  slimmed.releaseCache = slimReleaseCache(releaseCache);
  if (slimmed.creds && typeof slimmed.creds === 'object') {
    slimmed.creds = { ...slimmed.creds };
    delete slimmed.creds.token;
  }
  return slimmed;
}

function dashboardStateForClient(state) {
  const slimmed = slimDashboardState(state);
  const active = slimmed.activeRelease || '';
  const selected = Array.isArray(slimmed.activeReleases) ? slimmed.activeReleases.filter(Boolean) : [];
  if (selected.length > 1 && slimmed.releaseCache) {
    const merged = {};
    selected.forEach(name => {
      const bucket = slimmed.releaseCache[name];
      if (!bucket || typeof bucket !== 'object') return;
      Object.keys(bucket).forEach(projKey => {
        const src = bucket[projKey];
        if (!src) return;
        if (!merged[projKey]) {
          merged[projKey] = { ...src, issues: [...(src.issues || [])] };
          return;
        }
        const seen = new Set((merged[projKey].issues || []).map(issue => issue && issue.key));
        (src.issues || []).forEach(issue => {
          if (!issue || !issue.key || seen.has(issue.key)) return;
          seen.add(issue.key);
          merged[projKey].issues.push(issue);
        });
        merged[projKey].total = (merged[projKey].issues || []).length;
      });
    });
    slimmed.cache = merged;
  } else {
    slimmed.cache = (slimmed.releaseCache && slimmed.releaseCache[active]) || {};
  }
  return slimmed;
}

module.exports = {
  slimIssue,
  slimChangelog,
  preserveChangelogAuthors,
  slimProjectCache,
  slimReleaseCache,
  slimDashboardState,
  dashboardStateForClient,
};
