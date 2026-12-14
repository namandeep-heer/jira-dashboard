/**
 * Persists the Jira sync log at data/sync-log.json.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { normalize } = require('./sync-log');

function createSyncLogStore(options) {
  const file = options.file;

  function load() {
    try {
      return normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      return { runs: [] };
    }
  }

  function save(data) {
    const next = normalize(data);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(next, null, 2));
    fs.renameSync(temp, file);
    return next;
  }

  return { load, save };
}

module.exports = { createSyncLogStore };
