/**
 * One scheduled Jira sync for the whole server.
 * Open dashboards watch this status. They do not start their own schedule.
 */

'use strict';

const { dueReleases, buildJobs, scheduledProjectKeys, migratePatchScheduleRows } = require('./connector-jobs');
const { slimIssue } = require('./slim-cache');
const { addedTickets } = require('./sync-log');
const { isKeptChangelogItem, slimChangelogItem } = require('./scope-change');

const TICK_MS = 30000;
const HOLD_MS = 30 * 60 * 1000;
const PAGE_CAP = 500;

function emptyProgress() {
  return { done: 0, total: 0, synced: 0, skipped: 0, failed: 0, issues: 0, label: '' };
}

function jiraError(response) {
  const json = response && response.json;
  if (json && Array.isArray(json.errorMessages) && json.errorMessages.length) return json.errorMessages.join(' ');
  if (json && json.error) return String(json.error);
  if (json && json.message) return String(json.message);
  return 'HTTP ' + ((response && response.status) || 502);
}

function parseJiraDate(value) {
  if (value == null || value === '') return new Date(NaN);
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  const text = String(value);
  if (/^\d+$/.test(text)) {
    const number = Number(text);
    return new Date(number < 1e12 ? number * 1000 : number);
  }
  return new Date(text);
}

function issueFixNames(issue) {
  const versions = issue && issue.fields && issue.fields.fixVersions;
  if (!Array.isArray(versions)) return [];
  return versions.map(version => (typeof version === 'string' ? version : (version && version.name) || '')).filter(Boolean);
}

function issueInSyncScope(issue, parent, scope, patchNames) {
  const names = issueFixNames(issue);
  if (scope === 'patch') return names.some(name => patchNames.indexOf(name) !== -1);
  if (scope === 'market') return names.some(name => name === parent);
  return true;
}

function mergeScopedIssues(previousIssues, incoming, parent, scope, patchNames) {
  const next = scope === 'market' || scope === 'patch'
    ? (previousIssues || []).filter(issue => issue && !issueInSyncScope(issue, parent, scope, patchNames))
    : [];
  const seen = new Set(next.map(issue => issue && issue.key).filter(Boolean));
  (incoming || []).forEach(issue => {
    if (!issue || !issue.key || seen.has(issue.key)) return;
    seen.add(issue.key);
    next.push(issue);
  });
  return next;
}

function releasePatchNames(state, parent) {
  const release = (state.releases || []).find(item => item && item.name === parent);
  const patches = release && Array.isArray(release.patches) ? release.patches : [];
  return patches.map(patch => (typeof patch === 'string' ? patch : (patch && patch.name) || '')).filter(Boolean);
}

function latestStatus(issue) {
  let best = null;
  let bestTs = -Infinity;
  ((issue.changelog && issue.changelog.histories) || []).forEach(history => {
    const ts = parseJiraDate(history.created).getTime();
    if (Number.isNaN(ts)) return;
    (history.items || []).forEach(item => {
      if ((item.field === 'status' || item.fieldId === 'status') && item.toString && ts >= bestTs) {
        bestTs = ts;
        best = String(item.toString).trim();
      }
    });
  });
  return best;
}

function createConnectorSchedule(options) {
  const loadState = options.loadState;
  const saveState = options.saveState;
  const jira = options.jira;
  const tickMs = options.tickMs || TICK_MS;
  let timer = null;
  let running = false;
  let cancelRequested = false;
  let holdUntil = 0;
  let generation = 0;
  let buckets = {};
  let summary = null;
  let progress = emptyProgress();
  let rows = [];
  let mode = '';
  let error = '';
  let unsavedLastRun = null;

  function stateNow() {
    const state = loadState() || {};
    if (!unsavedLastRun) return state;
    state.connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
    state.connector.lastRun = Object.assign({}, state.connector.lastRun, unsavedLastRun);
    return state;
  }

  function held() {
    return Date.now() < holdUntil;
  }

  function publicStatus() {
    const state = stateNow();
    const connector = state.connector && typeof state.connector === 'object' ? state.connector : {};
    return {
      running,
      mode,
      generation,
      error,
      held: held(),
      progress: Object.assign({}, progress),
      rows: rows.slice(0, 80),
      summary,
      lastRun: connector.lastRun || {},
      nextReleases: running ? [] : dueReleases(state, Date.now()),
    };
  }

  function hold() {
    holdUntil = Date.now() + HOLD_MS;
    return publicStatus();
  }

  function release() {
    holdUntil = 0;
    return publicStatus();
  }

  function cancel() {
    if (running) cancelRequested = true;
    return publicStatus();
  }

  async function searchAll(jql) {
    const issues = [];
    let nextPageToken = null;
    let pages = 0;
    let isLast = false;
    while (!isLast && pages < PAGE_CAP) {
      const body = {
        jql,
        fields: ['*navigable'],
        expand: 'changelog',
        maxResults: 100,
      };
      if (nextPageToken) body.nextPageToken = nextPageToken;
      const response = await jira('POST', '/rest/api/3/search/jql', body);
      if (!response.ok) throw new Error(jiraError(response));
      const json = response.json || {};
      issues.push.apply(issues, json.issues || []);
      isLast = json.isLast !== false;
      nextPageToken = json.nextPageToken || null;
      pages += 1;
      if (!nextPageToken) break;
    }
    return issues;
  }

  async function bulkChangelogs(keys, fieldIds) {
    const byIssueId = new Map();
    let nextPageToken = null;
    let pages = 0;
    do {
      const body = { issueIdsOrKeys: keys, maxResults: 10000 };
      if (fieldIds && fieldIds.length) body.fieldIds = fieldIds;
      if (nextPageToken) body.nextPageToken = nextPageToken;
      const response = await jira('POST', '/rest/api/3/changelog/bulkfetch', body);
      if (!response.ok) throw new Error(jiraError(response));
      const json = response.json || {};
      (json.issueChangeLogs || []).forEach(block => {
        const id = String(block.issueId);
        if (!byIssueId.has(id)) byIssueId.set(id, []);
        let histories = (block.changeHistories || []).map(history => {
          const created = parseJiraDate(history.created);
          return Object.assign({}, history, {
            created: Number.isNaN(created.getTime()) ? history.created : created.toISOString(),
          });
        });
        if (!fieldIds || !fieldIds.length) {
          histories = histories
            .map(history => Object.assign({}, history, {
              items: (history.items || []).filter(isKeptChangelogItem).map(slimChangelogItem),
            }))
            .filter(history => history.items && history.items.length);
        }
        byIssueId.get(id).push.apply(byIssueId.get(id), histories);
      });
      nextPageToken = json.nextPageToken || null;
      pages += 1;
    } while (nextPageToken && pages < PAGE_CAP);
    return byIssueId;
  }

  async function issueChangelog(key) {
    const histories = [];
    let startAt = 0;
    let total = Infinity;
    while (startAt < total) {
      const response = await jira(
        'GET',
        '/rest/api/3/issue/' + encodeURIComponent(key) + '/changelog?startAt=' + startAt + '&maxResults=100'
      );
      if (!response.ok) return null;
      const json = response.json || {};
      const page = json.values || [];
      histories.push.apply(histories, page);
      total = typeof json.total === 'number' ? json.total : histories.length;
      if (json.isLast === true || !page.length || page.length < 100) break;
      startAt += page.length;
    }
    return histories;
  }

  async function hydrate(issues) {
    const byKey = new Map();
    issues.forEach(issue => { if (issue && issue.key) byKey.set(issue.key, issue); });
    const keys = [...byKey.keys()];
    for (let index = 0; index < keys.length; index += 100) {
      const batch = keys.slice(index, index + 100);
      let byId = await bulkChangelogs(batch, ['status', 'fixVersions']);
      if (!byId.size) byId = await bulkChangelogs(batch, null);
      batch.forEach(key => {
        const issue = byKey.get(key);
        const histories = issue && byId.get(String(issue.id));
        if (!histories || !histories.length) return;
        histories.sort((a, b) => parseJiraDate(a.created) - parseJiraDate(b.created));
        issue.changelog = {
          startAt: 0,
          maxResults: histories.length,
          total: histories.length,
          histories,
          _source: 'bulkfetch',
          _includesFixVersions: true,
        };
      });
    }
    const fallback = issues.filter(issue => {
      const current = String(issue.fields && issue.fields.status && issue.fields.status.name || '').trim();
      const latest = latestStatus(issue);
      return current && latest !== current;
    });
    for (let index = 0; index < fallback.length; index += 1) {
      if (cancelRequested) return;
      const issue = fallback[index];
      const histories = await issueChangelog(issue.key);
      if (!histories) continue;
      const kept = histories
        .map(history => Object.assign({}, history, {
          items: (history.items || []).filter(isKeptChangelogItem).map(slimChangelogItem),
        }))
        .filter(history => history.items.length);
      issue.changelog = {
        startAt: 0,
        maxResults: kept.length,
        total: kept.length,
        histories: kept,
        _source: 'issue-changelog',
        _includesFixVersions: true,
      };
    }
  }

  async function execute(spec) {
    const state = stateNow();
    const jobs = buildJobs(state, spec.releases, spec.projects);
    rows = jobs.map(job => ({
      label: (job.label || job.release) + ' · ' + (job.project.name || job.project.key),
      status: job.skipReason ? 'skipped' : 'pending',
      detail: job.skipReason || '',
    }));
    progress = {
      done: jobs.filter(job => job.skipReason).length,
      total: jobs.length,
      synced: 0,
      skipped: jobs.filter(job => job.skipReason).length,
      failed: 0,
      issues: 0,
      label: '',
    };
    buckets = {};
    const jobLog = [];
    const stamped = Object.assign({}, (state.connector && state.connector.lastRun) || {});
    const now = Date.now();
    spec.releases.forEach(name => { stamped[name] = now; });
    if (state.connector) state.connector.lastRun = stamped;
    const fetchJobs = jobs.filter(job => !job.skipReason);
    const kind = spec.mode === 'schedule' ? 'Scheduled' : 'Manual';
    console.log('[connector] ' + kind + ' sync starting: ' + spec.releases.join(', ') + ' (' + fetchJobs.length + ' to fetch)');
    if (fetchJobs.length) {
      try {
        saveState(state);
        unsavedLastRun = null;
      } catch (err) {
        unsavedLastRun = Object.assign({}, unsavedLastRun, stamped);
        console.warn('[connector] Could not store the sync start time:', err.message || err);
      }
    }

    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index];
      if (job.skipReason) continue;
      if (cancelRequested) break;
      const cacheRelease = job.cacheRelease || job.release;
      const scope = job.scope || 'all';
      progress.label = (job.label || job.release) + ' · ' + (job.project.name || job.project.key);
      rows[index].status = 'loading';
      try {
        const issues = await searchAll(job.jql);
        await hydrate(issues);
        const slimmed = issues.map(slimIssue);
        const patchNames = releasePatchNames(state, cacheRelease);
        const live = buckets[cacheRelease] && buckets[cacheRelease][job.project.key];
        const stored = state.releaseCache && state.releaseCache[cacheRelease] && state.releaseCache[cacheRelease][job.project.key];
        const previous = live || stored;
        const merged = mergeScopedIssues(previous && previous.issues, slimmed, cacheRelease, scope, patchNames);
        const added = addedTickets(previous && previous.issues, slimmed, cacheRelease);
        if (!buckets[cacheRelease]) buckets[cacheRelease] = {};
        buckets[cacheRelease][job.project.key] = {
          issues: merged,
          total: merged.length,
          maxResults: 100,
          startAt: 0,
        };
        progress.synced += 1;
        progress.issues += slimmed.length;
        rows[index].status = 'ok';
        rows[index].detail = slimmed.length + ' issues';
        jobLog.push({
          release: job.release,
          project: job.project.key,
          projectName: job.project.name,
          status: 'ok',
          issues: slimmed.length,
          addedKnown: true,
          added,
        });
      } catch (err) {
        progress.failed += 1;
        rows[index].status = 'failed';
        rows[index].detail = err.message || 'Failed';
        jobLog.push({
          release: job.release,
          project: job.project.key,
          projectName: job.project.name,
          status: 'failed',
          detail: err.message || 'Failed',
          issues: 0,
          addedKnown: true,
          added: [],
        });
      }
      progress.done += 1;
    }

    const fresh = stateNow();
    fresh.releaseCache = fresh.releaseCache && typeof fresh.releaseCache === 'object' ? fresh.releaseCache : {};
    Object.keys(buckets).forEach(release => {
      fresh.releaseCache[release] = Object.assign({}, fresh.releaseCache[release], buckets[release]);
    });
    fresh.connector = fresh.connector && typeof fresh.connector === 'object' ? fresh.connector : {};
    fresh.connector.lastRun = Object.assign({}, fresh.connector.lastRun, stamped);
    summary = {
      at: Date.now(),
      mode: spec.mode === 'schedule' ? 'schedule' : 'manual',
      releases: spec.releases.slice(),
      projects: [],
      pairs: rows.filter(row => row.status === 'ok').slice(0, 40).map(row => row.detail ? row.label + ' · ' + row.detail : row.label),
      synced: progress.synced,
      skipped: progress.skipped,
      failed: progress.failed,
      issues: progress.issues,
      cancelled: cancelRequested,
    };
    fresh.connector.lastSync = summary;
    let saveError = '';
    try {
      saveState(fresh);
      unsavedLastRun = null;
    } catch (err) {
      unsavedLastRun = Object.assign({}, unsavedLastRun, stamped);
      saveError = err.message || 'Could not save synced tickets.';
      console.warn('[connector] Could not save synced tickets:', saveError);
    }
    let scopeLock = null;
    let scopeError = '';
    if (typeof options.enforceScopeLock === 'function') {
      try {
        scopeLock = await options.enforceScopeLock(fresh);
        if (scopeLock && (scopeLock.removed || scopeLock.queued)) {
          const note = scopeLock.removed
            ? scopeLock.removed + ' removed from locked scope'
            : scopeLock.queued + ' waiting for scope approval';
          console.log('[scope-lock] ' + note);
        }
      } catch (err) {
        scopeError = err.message || 'Scope check failed.';
        console.warn('[scope-lock]', scopeError);
      }
    }
    if (typeof options.recordSync === 'function') {
      try {
        options.recordSync({
          at: summary.at,
          mode: summary.mode,
          actor: spec.actor || 'System',
          releases: summary.releases,
          projects: summary.projects,
          synced: summary.synced,
          skipped: summary.skipped,
          failed: summary.failed,
          issues: summary.issues,
          cancelled: summary.cancelled,
          scopeMode: scopeLock && scopeLock.mode,
          scopeError,
          items: scopeLock && scopeLock.items || [],
          jobs: jobLog,
        });
      } catch (err) {
        console.warn('[sync-log] Could not record this sync:', err.message || err);
      }
    }
    const outcome = progress.synced + ' synced, ' + progress.failed + ' failed, ' + progress.issues + ' issues';
    if (saveError) console.warn('[connector] ' + kind + ' sync finished without saving tickets: ' + outcome);
    else console.log('[connector] ' + kind + ' sync finished: ' + outcome);
    progress.label = '';
  }

  async function run(spec) {
    if (running) {
      const err = new Error('A sync is already running.');
      err.status = 409;
      throw err;
    }
    const releases = Array.isArray(spec && spec.releases) ? spec.releases.filter(Boolean) : [];
    const projects = Array.isArray(spec && spec.projects) ? spec.projects.filter(Boolean) : [];
    if (!releases.length || !projects.length) {
      const err = new Error('Select at least one release and project.');
      err.status = 400;
      throw err;
    }
    running = true;
    cancelRequested = false;
    mode = spec.mode === 'schedule' ? 'schedule' : 'manual';
    error = '';
    generation += 1;
    try {
      await execute({ mode, releases, projects });
    } catch (err) {
      error = err.message || 'Sync failed.';
      throw err;
    } finally {
      running = false;
      cancelRequested = false;
      mode = '';
    }
    return publicStatus();
  }

  async function tick() {
    let state;
    try {
      state = stateNow();
    } catch (err) {
      error = err.message || 'Could not read the dashboard.';
      console.warn('[connector] Could not read the dashboard:', error);
      return;
    }
    migratePatchScheduleRows(state);
    const releases = dueReleases(state, Date.now());
    if (!releases.length) return;
    if (running || held()) {
      console.log('[connector] Scheduled sync due, skipped: ' + (running ? 'a sync is already running' : 'a manual sync is using the schedule'));
      return;
    }
    const projectKeys = scheduledProjectKeys(state);
    try {
      await run({ mode: 'schedule', releases, projects: projectKeys });
    } catch (err) {
      if (err.status === 409) return;
      error = err.message || 'Scheduled sync failed.';
      console.warn('[connector] Scheduled sync failed:', error);
    }
  }

  function start() {
    if (timer) return;
    const zone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
    console.log('[connector] Scheduler started. Clock: ' + zone + '. Checking every ' + Math.round(tickMs / 1000) + 's.');
    timer = setInterval(() => { tick().catch(err => console.warn('[connector]', err.message)); }, tickMs);
    tick().catch(err => console.warn('[connector]', err.message));
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    start,
    stop,
    tick,
    run,
    hold,
    release,
    cancel,
    status: publicStatus,
    cache() { return buckets; },
  };
}

module.exports = { createConnectorSchedule };
