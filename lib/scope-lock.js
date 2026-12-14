/**
 * Scope lock for a market release.
 * After the Scope Close date, an Epic or Enhancement that was not already
 * on the release is out of scope. Manual mode queues it. Auto mode removes it.
 *
 * Browser: not used. Node: module.exports.
 */

'use strict';

const KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/i;
const DAY_RE = /^(\d{4}-\d{2}-\d{2})/;
const MAX_KEYS = 5000;
const MAX_PENDING = 400;
const MAX_LOG = 200;

const DEFAULT_SUBJECT = '{{release}} scope is locked — {{key}} was removed';
const DEFAULT_BODY = [
  '{{addedBy}} {{key}} ({{summary}}) was added to {{release}} after the scope close milestone on {{scopeClose}}.',
  'The ticket was removed from the release and its fix version was cleared.',
  'If this enhancement was linked to an epic already on the release, that parent link was removed so the ticket does not inherit the release again.',
  'If you still want this work done in the release, please contact {{commentBy}}.',
].join('\n');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanBlock(value, max) {
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').trim().slice(0, max);
}

function cleanKey(value) {
  const key = String(value || '').trim().toUpperCase();
  return KEY_RE.test(key) ? key : '';
}

function cleanKeys(list) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach(item => {
    const key = cleanKey(item);
    if (!key || seen.has(key) || out.length >= MAX_KEYS) return;
    seen.add(key);
    out.push(key);
  });
  return out;
}

function dayOf(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return value.getFullYear() + '-' + month + '-' + day;
  }
  const match = String(value || '').match(DAY_RE);
  return match ? match[1] : '';
}

function todayOf(now) {
  const date = now instanceof Date ? now : new Date(now || Date.now());
  return dayOf(date) || dayOf(new Date());
}

function defaultConfig() {
  return {
    mode: 'manual',
    mail: { host: '', port: 587, secure: false, user: '', from: '' },
    template: { subject: DEFAULT_SUBJECT, body: DEFAULT_BODY },
    releases: {},
    pending: [],
    log: [],
  };
}

function cleanMail(mail) {
  const src = mail && typeof mail === 'object' ? mail : {};
  const port = Number(src.port);
  return {
    host: cleanText(src.host, 200),
    port: Number.isFinite(port) && port > 0 && port <= 65535 ? Math.round(port) : 587,
    secure: !!src.secure,
    user: cleanText(src.user, 200),
    from: cleanText(src.from, 200),
  };
}

function cleanReleaseRecord(record) {
  const src = record && typeof record === 'object' ? record : {};
  return {
    unlocked: !!src.unlocked,
    snapshot: !!src.snapshot,
    seeded: !!src.seeded,
    baseline: cleanKeys(src.baseline),
    allow: cleanKeys(src.allow),
  };
}

function cleanPending(item) {
  if (!item || typeof item !== 'object') return null;
  const key = cleanKey(item.key);
  const release = cleanText(item.release, 80);
  if (!key || !release) return null;
  return {
    id: release + '\n' + key,
    release,
    key,
    type: cleanText(item.type, 40) || 'Issue',
    summary: cleanText(item.summary, 240),
    addedBy: cleanText(item.addedBy, 120),
    email: cleanText(item.email, 200),
    accountId: cleanText(item.accountId, 128),
    parentKey: cleanKey(item.parentKey),
    clearParent: !!item.clearParent,
    scopeClose: dayOf(item.scopeClose),
    detectedAt: cleanText(item.detectedAt, 40),
    addedAt: cleanText(item.addedAt, 40),
  };
}

function normalize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = src.mode === 'auto' ? 'auto' : 'manual';
  const releases = {};
  Object.keys(src.releases && typeof src.releases === 'object' ? src.releases : {}).slice(0, 100).forEach(name => {
    const cleanName = cleanText(name, 80);
    if (!cleanName) return;
    releases[cleanName] = cleanReleaseRecord(src.releases[name]);
  });
  const pending = [];
  const seen = new Set();
  (Array.isArray(src.pending) ? src.pending : []).forEach(item => {
    const next = cleanPending(item);
    if (!next || seen.has(next.id) || pending.length >= MAX_PENDING) return;
    seen.add(next.id);
    pending.push(next);
  });
  const log = (Array.isArray(src.log) ? src.log : []).slice(-MAX_LOG).map(entry => ({
    at: cleanText(entry && entry.at, 40),
    release: cleanText(entry && entry.release, 80),
    key: cleanKey(entry && entry.key),
    action: cleanText(entry && entry.action, 40),
    detail: cleanText(entry && entry.detail, 300),
  })).filter(entry => entry.action);
  return {
    mode,
    mail: cleanMail(src.mail),
    template: {
      subject: cleanText(src.template && src.template.subject, 200) || DEFAULT_SUBJECT,
      body: cleanBlock(src.template && src.template.body, 4000) || DEFAULT_BODY,
    },
    releases,
    pending,
    log,
  };
}

function isMarketRelease(release) {
  if (!release || !cleanText(release.name, 80)) return false;
  const kind = String(release.kind || '');
  return kind !== 'blank' && kind !== 'unplanned' && kind !== 'none';
}

function scopeCloseOf(release) {
  const dates = release && release.milestones;
  return dayOf(dates && dates.SC);
}

function lockDateOf(release) {
  return dayOf(release && release.lockedAsOf) || scopeCloseOf(release);
}

function stampLockedAsOf(releases, now) {
  const today = todayOf(now);
  let changed = false;
  (Array.isArray(releases) ? releases : []).forEach(release => {
    if (!isMarketRelease(release)) return;
    const scopeClose = scopeCloseOf(release);
    if (!scopeClose || today < scopeClose || dayOf(release.lockedAsOf)) return;
    release.lockedAsOf = scopeClose;
    changed = true;
  });
  return changed;
}

function recordFor(config, name) {
  return cleanReleaseRecord(config.releases && config.releases[name]);
}

function statusOf(release, record, today) {
  if (!isMarketRelease(release)) return 'na';
  const scopeClose = scopeCloseOf(release);
  if (!scopeClose || today < scopeClose) return 'open';
  if (record && record.unlocked) return 'unlocked';
  return 'locked';
}

function issueTypeName(issue) {
  const type = issue && issue.fields && issue.fields.issuetype;
  return String(type && type.name || '').trim();
}

function isScopeType(issue) {
  const name = issueTypeName(issue).toLowerCase();
  return name === 'epic' || name === 'enhancement';
}

function versionNames(issue) {
  const versions = issue && issue.fields && issue.fields.fixVersions;
  if (!Array.isArray(versions)) return [];
  return versions.map(version => {
    if (typeof version === 'string') return version.trim();
    return String(version && version.name || '').trim();
  }).filter(Boolean);
}

function onRelease(issue, releaseName) {
  const want = String(releaseName || '').trim().toLowerCase();
  if (!want) return false;
  return versionNames(issue).some(name => name.toLowerCase() === want);
}

function addedChange(issue, releaseName) {
  const want = String(releaseName || '').trim().toLowerCase();
  let best = null;
  const histories = (issue && issue.changelog && issue.changelog.histories) || [];
  histories.forEach(history => {
    (history.items || []).forEach(item => {
      const field = String(item.fieldId || item.field || '');
      if (field !== 'fixVersions' && !/fix\s*version/i.test(field)) return;
      const from = String(item.fromString || '').toLowerCase();
      const to = String(item.toString || '').toLowerCase();
      const gained = to.split(',').map(part => part.trim()).includes(want)
        && !from.split(',').map(part => part.trim()).includes(want);
      if (!gained) return;
      const day = dayOf(history.created);
      if (!best || String(history.created) >= String(best.created)) {
        const author = history.author;
        best = {
          created: history.created || '',
          day,
          addedBy: typeof author === 'string'
            ? author
            : String(author && (author.displayName || author.name) || '').trim(),
          email: String(history.authorEmail || (author && author.emailAddress) || '').trim(),
          accountId: String(history.authorAccountId || (author && author.accountId) || '').trim(),
        };
      }
    });
  });
  return best;
}

function issuesFor(releaseCache, releaseName) {
  const bucket = releaseCache && releaseCache[releaseName];
  const byKey = new Map();
  Object.keys(bucket || {}).forEach(projectKey => {
    const project = bucket[projectKey];
    (project && project.issues || []).forEach(issue => {
      const key = cleanKey(issue && issue.key);
      if (!key || !onRelease(issue, releaseName)) return;
      byKey.set(key, issue);
    });
  });
  return byKey;
}

function renderTemplate(template, values) {
  return String(template || '').replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) return match;
    return String(values[name] == null ? '' : values[name]);
  });
}

function messageValues(config, item) {
  return {
    key: item.key,
    summary: item.summary || '',
    release: item.release,
    scopeClose: item.scopeClose || '',
    addedBy: item.addedBy || 'someone',
    commentBy: item.commentBy || 'the person who posted this comment',
    type: item.type || '',
  };
}

function messageFor(config, item) {
  const values = messageValues(config, item);
  return {
    subject: renderTemplate(config.template.subject, values),
    body: renderTemplate(config.template.body, values),
  };
}

function pushCommentText(content, text) {
  String(text || '').split('\n').forEach((line, index) => {
    if (index) content.push({ type: 'hardBreak' });
    if (line) content.push({ type: 'text', text: line });
  });
}

function mentionNode(accountId, name) {
  const label = name || 'someone';
  if (accountId) return { type: 'mention', attrs: { id: accountId, text: '@' + label, accessLevel: '' } };
  return { type: 'text', text: '@' + label };
}

function commentDocument(rawConfig, item) {
  const config = normalize(rawConfig);
  let template = config.template.body || DEFAULT_BODY;
  const values = messageValues(config, item || {});
  if (!/\{\{\s*addedBy\s*\}\}/.test(template)) template = '{{addedBy}} ' + template;
  const mentions = {
    addedBy: { name: values.addedBy, accountId: String(item && item.accountId || '').trim() },
    commentBy: { name: values.commentBy, accountId: String(item && item.commentByAccountId || '').trim() },
  };
  const content = [];
  const pattern = /\{\{\s*(addedBy|commentBy)\s*\}\}/g;
  let last = 0;
  let match = pattern.exec(template);
  while (match) {
    pushCommentText(content, renderTemplate(template.slice(last, match.index), values));
    const who = mentions[match[1]];
    content.push(mentionNode(who.accountId, who.name));
    last = match.index + match[0].length;
    match = pattern.exec(template);
  }
  pushCommentText(content, renderTemplate(template.slice(last), values));
  if (!content.length) content.push({ type: 'text', text: '' });
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content }] };
}

function plan(state, rawConfig, now) {
  const config = normalize(rawConfig);
  const today = todayOf(now);
  const detectedAt = (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
  const releases = Array.isArray(state && state.releases) ? state.releases : [];
  const releaseCache = state && state.releaseCache;
  const rows = [];
  const actions = [];
  let pending = config.pending.slice();

  releases.forEach(release => {
    if (!isMarketRelease(release)) return;
    const name = cleanText(release.name, 80);
    const record = recordFor(config, name);
    stampLockedAsOf([release], now);
    const status = statusOf(release, record, today);
    const scopeClose = scopeCloseOf(release);
    const lockDate = lockDateOf(release);
    rows.push({
      name,
      scopeClose,
      lockedAsOf: dayOf(release.lockedAsOf),
      status,
      baseline: record.baseline.length,
      unlocked: record.unlocked,
    });
    if (status !== 'locked') return;

    const present = issuesFor(releaseCache, name);
    if (!present.size) return;
    const scopeIssues = [];
    present.forEach(issue => {
      if (isScopeType(issue)) scopeIssues.push(issue);
    });
    const epicKeys = new Set();
    scopeIssues.forEach(issue => {
      if (issueTypeName(issue).toLowerCase() === 'epic') epicKeys.add(cleanKey(issue.key));
    });

    const next = cleanReleaseRecord(record);
    const keep = [];
    const late = [];
    if (record.snapshot) {
      next.baseline = cleanKeys(scopeIssues.map(issue => issue.key).concat(record.allow));
      next.snapshot = false;
      next.seeded = true;
      config.releases[name] = next;
      rows[rows.length - 1].baseline = next.baseline.length;
      return;
    }
    scopeIssues.forEach(issue => {
      const key = cleanKey(issue.key);
      const change = addedChange(issue, name);
      const known = record.baseline.includes(key) || record.allow.includes(key);
      if (known || !change || !change.day || change.day < lockDate) keep.push(issue);
      else late.push({ issue, change });
    });
    next.baseline = cleanKeys(keep.map(issue => issue.key).concat(record.baseline, record.allow));
    next.seeded = true;
    config.releases[name] = next;
    rows[rows.length - 1].baseline = next.baseline.length;
    late.forEach(item => queue(item.issue, item.change));

    function queue(issue, change) {
      const key = cleanKey(issue.key);
      const parent = issue.fields && issue.fields.parent;
      const parentKey = cleanKey(parent && parent.key);
      const parentType = String(parent && parent.fields && parent.fields.issuetype && parent.fields.issuetype.name || '').toLowerCase();
      const parentOnRelease = !!(parentKey && (epicKeys.has(parentKey) || record.baseline.includes(parentKey) || parentType === 'epic' && onRelease(parent, name)));
      const item = cleanPending({
        release: name,
        key,
        type: issueTypeName(issue),
        summary: issue.fields && issue.fields.summary,
        addedBy: change && change.addedBy,
        email: change && change.email,
        accountId: change && change.accountId,
        parentKey: parentOnRelease ? parentKey : '',
        clearParent: issueTypeName(issue).toLowerCase() === 'enhancement' && parentOnRelease,
        scopeClose: lockDate,
        detectedAt,
        addedAt: change && change.created,
      });
      if (!item) return;
      actions.push(item);
    }
  });

  const actionIds = new Set(actions.map(item => item.id));
  const lockedNames = new Set(rows.filter(row => row.status === 'locked').map(row => row.name));
  pending = pending.filter(item => {
    if (!lockedNames.has(item.release)) return false;
    if (actionIds.has(item.id)) return true;
    const record = recordFor(config, item.release);
    return !record.baseline.includes(item.key) && !record.allow.includes(item.key);
  });
  actions.forEach(item => {
    if (pending.some(existing => existing.id === item.id)) return;
    if (pending.length < MAX_PENDING) pending.push(item);
  });

  if (config.mode === 'auto') {
    config.pending = pending.filter(item => !actionIds.has(item.id));
  } else {
    config.pending = pending;
  }

  return {
    config,
    today,
    mode: config.mode,
    releases: rows,
    actions: config.mode === 'auto' ? actions : [],
    queued: config.mode === 'manual' ? actions : [],
  };
}

function describe(state, rawConfig, now) {
  const config = normalize(rawConfig);
  const today = todayOf(now);
  const rows = [];
  (Array.isArray(state && state.releases) ? state.releases : []).forEach(release => {
    if (!isMarketRelease(release)) return;
    const name = cleanText(release.name, 80);
    const record = recordFor(config, name);
    rows.push({
      name,
      scopeClose: scopeCloseOf(release),
      lockedAsOf: dayOf(release.lockedAsOf),
      status: statusOf(release, record, today),
      baseline: record.baseline.length,
      unlocked: record.unlocked,
    });
  });
  return {
    mode: config.mode,
    mail: Object.assign({ passSet: false }, config.mail),
    template: config.template,
    releases: rows,
    pending: config.pending,
    log: config.log.slice().reverse(),
    today,
  };
}

function setSettings(rawConfig, patch) {
  const config = normalize(rawConfig);
  const src = patch && typeof patch === 'object' ? patch : {};
  if (src.mode === 'auto' || src.mode === 'manual') config.mode = src.mode;
  if (src.mail && typeof src.mail === 'object') config.mail = cleanMail(Object.assign({}, config.mail, src.mail));
  if (src.template && typeof src.template === 'object') {
    config.template = {
      subject: cleanText(src.template.subject, 200) || DEFAULT_SUBJECT,
      body: cleanBlock(src.template.body, 4000) || DEFAULT_BODY,
    };
  }
  return config;
}

function mutateRelease(rawConfig, releaseName, change) {
  const config = normalize(rawConfig);
  const name = cleanText(releaseName, 80);
  if (!name) {
    const err = new Error('Choose a release.');
    err.status = 400;
    throw err;
  }
  const record = recordFor(config, name);
  change(record);
  config.releases[name] = cleanReleaseRecord(record);
  return config;
}

function unlockRelease(rawConfig, releaseName) {
  return mutateRelease(rawConfig, releaseName, record => {
    record.unlocked = true;
  });
}

function lockRelease(rawConfig, releaseName) {
  return mutateRelease(rawConfig, releaseName, record => {
    record.unlocked = false;
    record.snapshot = true;
  });
}

function allowTicket(rawConfig, releaseName, issueKey) {
  const key = cleanKey(issueKey);
  if (!key) {
    const err = new Error('Enter a ticket key.');
    err.status = 400;
    throw err;
  }
  return mutateRelease(rawConfig, releaseName, record => {
    record.allow = cleanKeys(record.allow.concat(key));
    record.baseline = cleanKeys(record.baseline.concat(key));
  });
}

function takePending(rawConfig, id) {
  const config = normalize(rawConfig);
  const pendingId = String(id || '');
  const index = config.pending.findIndex(item => item.id === pendingId);
  if (index < 0) {
    const err = new Error('That ticket is no longer waiting.');
    err.status = 404;
    throw err;
  }
  const item = config.pending[index];
  config.pending.splice(index, 1);
  return { config, item };
}

function dismissPending(rawConfig, id) {
  const taken = takePending(rawConfig, id);
  taken.config = allowTicket(taken.config, taken.item.release, taken.item.key);
  taken.config.log = taken.config.log.concat({
    at: new Date().toISOString(),
    release: taken.item.release,
    key: taken.item.key,
    action: 'kept',
    detail: 'Left on the release.',
  }).slice(-MAX_LOG);
  return taken.config;
}

function pushLog(config, item, action, detail) {
  config.log = config.log.concat({
    at: new Date().toISOString(),
    release: item.release,
    key: item.key,
    action,
    detail: cleanText(detail, 300),
  }).slice(-MAX_LOG);
  return config;
}

module.exports = {
  DEFAULT_SUBJECT,
  DEFAULT_BODY,
  normalize,
  plan,
  describe,
  statusOf,
  scopeCloseOf,
  lockDateOf,
  stampLockedAsOf,
  messageFor,
  commentDocument,
  setSettings,
  unlockRelease,
  lockRelease,
  allowTicket,
  takePending,
  dismissPending,
  pushLog,
  cleanKey,
  dayOf,
};
