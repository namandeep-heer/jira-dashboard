/**
 * History of Jira sync runs and the locked-scope outcome of each run.
 * Browser: not used. Node: module.exports.
 */

'use strict';

const MAX_RUNS = 80;
const MAX_ITEMS = 80;
const MAX_JOBS = 40;
const MAX_ADDED = 150;

function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanBlock(value, max) {
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').trim().slice(0, max);
}

function cleanList(value) {
  return (Array.isArray(value) ? value : []).map(item => cleanText(item, 80)).filter(Boolean).slice(0, 40);
}

function cleanItem(item) {
  if (!item || typeof item !== 'object') return null;
  const key = cleanText(item.key, 40).toUpperCase();
  const release = cleanText(item.release, 80);
  if (!key || !release) return null;
  const status = ['pending', 'removed', 'kept', 'failed'].includes(item.status) ? item.status : 'pending';
  return {
    id: release + '\n' + key,
    key,
    release,
    type: cleanText(item.type, 40),
    summary: cleanText(item.summary, 240),
    addedBy: cleanText(item.addedBy, 120),
    accountId: cleanText(item.accountId, 128),
    parentKey: cleanText(item.parentKey, 40).toUpperCase(),
    clearParent: !!item.clearParent,
    scopeClose: cleanText(item.scopeClose, 10),
    addedAt: cleanText(item.addedAt, 40),
    status,
    detail: cleanBlock(item.detail, 400),
  };
}

function cleanAdded(item) {
  if (!item || typeof item !== 'object') return null;
  const key = cleanText(item.key, 40).toUpperCase();
  if (!key) return null;
  return {
    key,
    type: cleanText(item.type, 40),
    summary: cleanText(item.summary, 240),
    addedAt: cleanText(item.addedAt, 40),
  };
}

function fixVersionAddedAt(issue, releaseName) {
  const want = String(releaseName || '').trim().toLowerCase();
  if (!want || !issue) return '';
  let best = '';
  const histories = (issue.changelog && issue.changelog.histories) || [];
  histories.forEach(history => {
    (history.items || []).forEach(item => {
      const field = String(item.fieldId || item.field || '');
      if (field !== 'fixVersions' && !/fix\s*version/i.test(field)) return;
      const from = String(item.fromString || '').toLowerCase().split(',').map(part => part.trim());
      const to = String(item.toString || '').toLowerCase().split(',').map(part => part.trim());
      if (!to.includes(want) || from.includes(want)) return;
      const created = String(history.created || '');
      if (created >= best) best = created;
    });
  });
  return best;
}

function cleanJob(job) {
  if (!job || typeof job !== 'object') return null;
  const release = cleanText(job.release, 80);
  if (!release) return null;
  const status = ['ok', 'failed', 'skipped'].includes(job.status) ? job.status : 'ok';
  const added = [];
  (Array.isArray(job.added) ? job.added : []).forEach(item => {
    const next = cleanAdded(item);
    if (!next || added.length >= MAX_ADDED) return;
    added.push(next);
  });
  return {
    release,
    project: cleanText(job.project, 40).toUpperCase(),
    projectName: cleanText(job.projectName, 80),
    status,
    detail: cleanText(job.detail, 200),
    issues: Math.max(0, Number(job.issues) || 0),
    addedKnown: !!job.addedKnown,
    added,
  };
}

function issueTypeName(issue) {
  const type = issue && issue.fields && issue.fields.issuetype;
  if (!type) return '';
  if (typeof type === 'string') return type;
  return type.name || '';
}

function addedTickets(previous, next, releaseName) {
  const seen = new Set();
  (Array.isArray(previous) ? previous : []).forEach(issue => {
    const key = cleanText(issue && issue.key, 40).toUpperCase();
    if (key) seen.add(key);
  });
  const added = [];
  (Array.isArray(next) ? next : []).forEach(issue => {
    const key = cleanText(issue && issue.key, 40).toUpperCase();
    if (!key || seen.has(key) || added.length >= MAX_ADDED) return;
    seen.add(key);
    added.push({
      key,
      type: cleanText(issueTypeName(issue), 40),
      summary: cleanText(issue && issue.fields && issue.fields.summary, 240),
      addedAt: cleanText(fixVersionAddedAt(issue, releaseName), 40),
    });
  });
  return added;
}

function cleanRun(run) {
  const src = run && typeof run === 'object' ? run : {};
  const at = Number(src.at);
  const items = [];
  const seen = new Set();
  (Array.isArray(src.items) ? src.items : []).forEach(item => {
    const next = cleanItem(item);
    if (!next || seen.has(next.id) || items.length >= MAX_ITEMS) return;
    seen.add(next.id);
    items.push(next);
  });
  const late = new Set(items.map(item => item.release + '\n' + item.key));
  const jobs = [];
  (Array.isArray(src.jobs) ? src.jobs : []).forEach(job => {
    const next = cleanJob(job);
    if (!next || jobs.length >= MAX_JOBS) return;
    next.added = next.added.filter(ticket => !late.has(next.release + '\n' + ticket.key));
    jobs.push(next);
  });
  return {
    id: cleanText(src.id, 40) || '',
    at: Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now(),
    mode: src.mode === 'schedule' ? 'schedule' : 'manual',
    actor: cleanText(src.actor, 200) || (src.mode === 'schedule' ? 'System' : 'Someone'),
    releases: cleanList(src.releases),
    projects: cleanList(src.projects),
    synced: Math.max(0, Number(src.synced) || 0),
    skipped: Math.max(0, Number(src.skipped) || 0),
    failed: Math.max(0, Number(src.failed) || 0),
    issues: Math.max(0, Number(src.issues) || 0),
    cancelled: !!src.cancelled,
    scopeMode: src.scopeMode === 'auto' ? 'auto' : 'manual',
    scopeError: cleanText(src.scopeError, 300),
    items,
    jobs,
  };
}

function scopeCounts(items) {
  const scope = { pending: 0, removed: 0, kept: 0, failed: 0 };
  (Array.isArray(items) ? items : []).forEach(item => {
    if (Object.prototype.hasOwnProperty.call(scope, item && item.status)) scope[item.status] += 1;
  });
  return scope;
}

function needsAddedAt(run) {
  if ((run.items || []).some(item => !item.addedAt)) return true;
  return (run.jobs || []).some(job => (job.added || []).some(ticket => !ticket.addedAt));
}

// Fields the sync list can render without opening a run file.
function summarize(run) {
  const next = cleanRun(run);
  return {
    id: next.id,
    at: next.at,
    mode: next.mode,
    actor: next.actor,
    releases: next.releases,
    projects: next.projects,
    synced: next.synced,
    skipped: next.skipped,
    failed: next.failed,
    issues: next.issues,
    cancelled: next.cancelled,
    scopeMode: next.scopeMode,
    scopeError: next.scopeError,
    jobCount: next.jobs.length,
    needsAddedAt: needsAddedAt(next),
    scope: scopeCounts(next.items),
  };
}

function normalize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const runs = [];
  (Array.isArray(src.runs) ? src.runs : []).forEach(run => {
    if (runs.length >= MAX_RUNS) return;
    const next = cleanRun(run);
    if (!next.id) next.id = String(next.at);
    runs.push(next);
  });
  return { runs };
}

function appendRun(raw, run) {
  const data = normalize(raw);
  const next = cleanRun(run);
  if (!next.id) next.id = String(next.at) + '-' + Math.random().toString(36).slice(2, 8);
  data.runs = [next].concat(data.runs.filter(item => item.id !== next.id)).slice(0, MAX_RUNS);
  return data;
}

function updateItem(raw, id, patch) {
  const data = normalize(raw);
  const wanted = String(id || '');
  const src = patch && typeof patch === 'object' ? patch : {};
  data.runs.forEach(run => {
    run.items.forEach(item => {
      if (item.id !== wanted) return;
      if (src.status) item.status = cleanItem(Object.assign({}, item, { status: src.status })).status;
      if (Object.prototype.hasOwnProperty.call(src, 'detail')) item.detail = cleanBlock(src.detail, 400);
    });
  });
  return data;
}

module.exports = {
  MAX_RUNS,
  MAX_ITEMS,
  MAX_JOBS,
  normalize,
  appendRun,
  updateItem,
  cleanRun,
  summarize,
  addedTickets,
  fixVersionAddedAt,
};
