/**
 * Applies a scope-lock plan: queue in manual mode, or clear Jira in auto mode.
 */

'use strict';

const { plan, commentDocument, pushLog, normalize, stampLockedAsOf } = require('./scope-lock');

function dropIssue(state, releaseName, issueKey) {
  const bucket = state && state.releaseCache && state.releaseCache[releaseName];
  if (!bucket) return;
  Object.keys(bucket).forEach(projectKey => {
    const project = bucket[projectKey];
    if (!project || !Array.isArray(project.issues)) return;
    const next = project.issues.filter(issue => String(issue && issue.key || '').toUpperCase() !== issueKey);
    if (next.length !== project.issues.length) {
      project.issues = next;
      project.total = next.length;
    }
  });
}

async function clearInJira(jira, item) {
  const fields = { fixVersions: [] };
  if (item.clearParent) fields.parent = null;
  const response = await jira('PUT', '/rest/api/3/issue/' + encodeURIComponent(item.key), { fields });
  if (response && response.ok) return { parentCleared: !!item.clearParent };
  if (item.clearParent) {
    const retry = await jira('PUT', '/rest/api/3/issue/' + encodeURIComponent(item.key), {
      fields: { fixVersions: [] },
    });
    if (retry && retry.ok) {
      return { parentCleared: false, parentError: jiraError(response) };
    }
    throw new Error(jiraError(retry || response));
  }
  throw new Error(jiraError(response));
}

function jiraError(response) {
  const json = response && response.json;
  if (json && Array.isArray(json.errorMessages) && json.errorMessages.length) return json.errorMessages.join(' ');
  if (json && json.errors) return JSON.stringify(json.errors);
  return 'HTTP ' + ((response && response.status) || 502);
}

function reportItem(item, status, detail) {
  return {
    id: item.id,
    key: item.key,
    release: item.release,
    type: item.type,
    summary: item.summary,
    addedBy: item.addedBy,
    accountId: item.accountId,
    parentKey: item.parentKey,
    clearParent: !!item.clearParent,
    scopeClose: item.scopeClose,
    addedAt: item.addedAt || '',
    status,
    detail: detail || '',
  };
}

async function commenterFor(jira) {
  try {
    const response = await jira('GET', '/rest/api/3/myself');
    const json = response && response.ok ? response.json : null;
    if (!json) return { commentBy: '', commentByAccountId: '' };
    return {
      commentBy: String(json.displayName || json.emailAddress || '').trim(),
      commentByAccountId: String(json.accountId || '').trim(),
    };
  } catch (err) {
    return { commentBy: '', commentByAccountId: '' };
  }
}

async function commentOnIssue(jira, item) {
  const commenter = item.commentByAccountId ? {
    commentBy: item.commentBy || '',
    commentByAccountId: item.commentByAccountId,
  } : await commenterFor(jira);
  const doc = commentDocument(item.config || {}, Object.assign({}, item, commenter));
  const response = await jira('POST', '/rest/api/3/issue/' + encodeURIComponent(item.key) + '/comment', { body: doc });
  if (response && response.ok) {
    return item.accountId
      ? 'Comment added, mentioning ' + (item.addedBy || 'the person who added it') + '.'
      : 'Comment added.';
  }
  return 'Comment failed: ' + jiraError(response) + '.';
}

async function removeLockedIssue(options, item) {
  const cleared = await clearInJira(options.jira, item);
  if (typeof options.loadState === 'function' && typeof options.saveState === 'function') {
    const state = options.loadState() || {};
    dropIssue(state, item.release, item.key);
    options.saveState(state);
  } else if (options.state) {
    dropIssue(options.state, item.release, item.key);
  }
  let detail = 'Fix version cleared.';
  if (item.clearParent && cleared.parentCleared) detail += ' Parent link removed.';
  if (item.clearParent && !cleared.parentCleared) detail += ' Parent link could not be removed.';
  try {
    const noted = await commentOnIssue(options.jira, Object.assign({ config: options.loadConfig() }, item));
    detail += ' ' + noted;
  } catch (err) {
    detail += ' Comment failed: ' + (err.message || 'send failed') + '.';
  }
  return detail;
}

async function enforceScopeLock(options) {
  const state = options.state || {};
  try {
    if (stampLockedAsOf(state.releases, options.now || new Date()) && typeof options.saveReleases === 'function') {
      options.saveReleases(state);
    }
  } catch (err) { /* a missed date must not stop the sync */ }
  const loaded = options.loadConfig();
  const planned = plan(state, loaded, options.now || new Date());
  let config = planned.config;
  options.saveConfig(config);
  const waiting = (planned.mode === 'auto' ? planned.actions : planned.queued).map(item => reportItem(item, 'pending', ''));
  if (planned.mode !== 'auto' || !planned.actions.length) {
    return { mode: planned.mode, queued: planned.queued.length, removed: 0, failed: 0, items: waiting };
  }
  let removed = 0;
  let failed = 0;
  const items = [];
  for (let index = 0; index < planned.actions.length; index += 1) {
    const item = planned.actions[index];
    try {
      const detail = await removeLockedIssue(Object.assign({}, options, { state }), item);
      config = pushLog(options.loadConfig(), item, 'removed', detail);
      options.saveConfig(config);
      items.push(reportItem(item, 'removed', detail));
      removed += 1;
    } catch (err) {
      failed += 1;
      const detail = err.message || 'Jira update failed.';
      config = pushLog(options.loadConfig(), item, 'failed', detail);
      config.pending = normalize(config).pending.concat(item).slice(-400);
      options.saveConfig(config);
      items.push(reportItem(item, 'failed', detail));
    }
  }
  return { mode: 'auto', queued: 0, removed, failed, items };
}

module.exports = { enforceScopeLock, removeLockedIssue, clearInJira, dropIssue, reportItem };
