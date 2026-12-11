/**
 * Paths a browser sync may call. The signed-in user's Jira token is used.
 * Scheduled sync uses the master token on the server. Writes stay on the user's token.
 */

'use strict';

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function masterSyncTarget(spec) {
  const method = String(spec && spec.method || 'GET').toUpperCase();
  const raw = String(spec && spec.path || '').trim();
  if (!raw || raw.includes('://') || raw.startsWith('//') || raw.includes('..')) {
    throw httpError(400, 'Unknown Jira path.');
  }
  const splitAt = raw.indexOf('?');
  const pathname = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
  const search = splitAt >= 0 ? raw.slice(splitAt) : '';
  if (!pathname.startsWith('/rest/api/3/')) throw httpError(400, 'Unknown Jira path.');
  const searchOk = method === 'POST' && (pathname === '/rest/api/3/search/jql');
  const changelogOk = method === 'POST' && pathname === '/rest/api/3/changelog/bulkfetch';
  const issueLogOk = method === 'GET' && /^\/rest\/api\/3\/issue\/[A-Za-z0-9][A-Za-z0-9._-]*\/changelog$/.test(pathname);
  if (!searchOk && !changelogOk && !issueLogOk) {
    throw httpError(403, 'That Jira call is not part of sync.');
  }
  return {
    method,
    path: pathname + search,
    body: method === 'GET' ? undefined : (spec.body == null ? undefined : spec.body),
  };
}

module.exports = { masterSyncTarget };
