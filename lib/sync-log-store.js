/**
 * Persists the Jira sync log as a folder:
 *   data/sync-log/index.json       list rows only
 *   data/sync-log/runs/<id>.json   one sync, with tickets and jobs
 *
 * An older data/sync-log.json that holds every run is split into that
 * folder on first use, then removed.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MAX_RUNS, MAX_ITEMS, MAX_JOBS, cleanRun, summarize, updateItem } = require('./sync-log');

function createSyncLogStore(options) {
  const legacyFile = options.file;
  const dir = options.dir || path.join(path.dirname(legacyFile), path.basename(legacyFile, '.json'));
  const indexFile = path.join(dir, 'index.json');
  const runsDir = path.join(dir, 'runs');
  let ready = false;

  function fileName(id) {
    const raw = String(id);
    const base = raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 48) || 'run';
    const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 10);
    return base + '-' + hash + '.json';
  }

  function runPath(id) {
    return path.join(runsDir, fileName(id));
  }

  function atomicWrite(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    try {
      fs.renameSync(tmp, filePath);
    } catch (err) {
      fs.copyFileSync(tmp, filePath);
      try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    }
  }

  function count(value) {
    const n = Math.max(0, Number(value) || 0);
    return Math.min(MAX_ITEMS, n);
  }

  function cleanSummary(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const base = cleanRun(Object.assign({}, src, { items: [], jobs: [] }));
    if (!base.id) return null;
    const scope = src.scope && typeof src.scope === 'object' ? src.scope : {};
    return {
      id: base.id,
      at: base.at,
      mode: base.mode,
      actor: base.actor,
      releases: base.releases,
      projects: base.projects,
      synced: base.synced,
      skipped: base.skipped,
      failed: base.failed,
      issues: base.issues,
      cancelled: base.cancelled,
      scopeMode: base.scopeMode,
      scopeError: base.scopeError,
      jobCount: Math.max(0, Math.min(MAX_JOBS, Number(src.jobCount) || 0)),
      needsAddedAt: !!src.needsAddedAt,
      scope: {
        pending: count(scope.pending),
        removed: count(scope.removed),
        kept: count(scope.kept),
        failed: count(scope.failed),
      },
    };
  }

  function readIndex() {
    try {
      const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      const runs = [];
      (Array.isArray(raw.runs) ? raw.runs : []).forEach(run => {
        if (runs.length >= MAX_RUNS) return;
        const next = cleanSummary(run);
        if (!next || runs.some(item => item.id === next.id)) return;
        runs.push(next);
      });
      return { runs };
    } catch (err) {
      return { runs: [] };
    }
  }

  function writeIndex(runs) {
    atomicWrite(indexFile, { runs: runs.slice(0, MAX_RUNS) });
  }

  function readRun(id) {
    try {
      const run = cleanRun(JSON.parse(fs.readFileSync(runPath(id), 'utf8')));
      if (!run.id) run.id = String(id);
      return run;
    } catch (err) {
      return null;
    }
  }

  function writeRun(run) {
    const next = cleanRun(run);
    if (!next.id) next.id = String(next.at);
    atomicWrite(runPath(next.id), next);
    return next;
  }

  function prune(ids) {
    const keep = new Set(ids.map(fileName));
    let names = [];
    try { names = fs.readdirSync(runsDir); } catch (err) { return; }
    names.forEach(name => {
      if (!name.endsWith('.json') || keep.has(name)) return;
      try { fs.unlinkSync(path.join(runsDir, name)); } catch (err) { /* ignore */ }
    });
  }

  function publish(runs) {
    const kept = runs.slice(0, MAX_RUNS);
    prune(kept.map(run => run.id));
    writeIndex(kept);
    return kept;
  }

  function migrate() {
    if (!fs.existsSync(legacyFile)) return;
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
    } catch (err) {
      console.warn('[sync-log] Could not split the existing log file:', err.message || err);
      return;
    }
    const legacyRuns = raw && Array.isArray(raw.runs) ? raw.runs : null;
    if (!legacyRuns) return;
    const detailed = legacyRuns.some(run => run && (Array.isArray(run.items) || Array.isArray(run.jobs)));
    if (!detailed && fs.existsSync(indexFile)) {
      try { fs.unlinkSync(legacyFile); } catch (err) { /* next start retries */ }
      return;
    }
    const fromLegacy = new Map();
    legacyRuns.forEach(run => {
      if (fromLegacy.size >= MAX_RUNS) return;
      const next = cleanRun(run);
      if (!next.id) next.id = String(next.at);
      if (fromLegacy.has(next.id)) return;
      fromLegacy.set(next.id, summarize(writeRun(next)));
    });
    const existing = fs.existsSync(indexFile) ? readIndex().runs : [];
    const seen = new Set();
    const summaries = [];
    const push = summary => {
      if (!summary || seen.has(summary.id) || summaries.length >= MAX_RUNS) return;
      seen.add(summary.id);
      summaries.push(fromLegacy.get(summary.id) || summary);
    };
    if (!existing.length) {
      fromLegacy.forEach(summary => push(summary));
    } else {
      fromLegacy.forEach(summary => {
        if (!existing.some(item => item.id === summary.id)) push(summary);
      });
      existing.forEach(push);
    }
    publish(summaries);
    fs.unlinkSync(legacyFile);
  }

  function ensure() {
    if (ready) return;
    migrate();
    ready = true;
  }

  function list() {
    ensure();
    return readIndex();
  }

  function read(id) {
    ensure();
    const wanted = String(id || '');
    if (!wanted) return null;
    const known = readIndex().runs.some(run => run.id === wanted);
    if (!known) return null;
    return readRun(wanted);
  }

  function load() {
    ensure();
    const runs = [];
    readIndex().runs.forEach(summary => {
      const run = readRun(summary.id);
      if (run) runs.push(run);
    });
    return { runs };
  }

  function remember(run) {
    ensure();
    const next = writeRun(run);
    const index = readIndex();
    const runs = [summarize(next)].concat(index.runs.filter(item => item.id !== next.id));
    publish(runs);
    return next;
  }

  function append(run) {
    const next = cleanRun(run);
    if (!next.id) next.id = String(next.at) + '-' + Math.random().toString(36).slice(2, 8);
    return remember(next);
  }

  function save(data) {
    ensure();
    const runs = [];
    const seen = new Set();
    (data && Array.isArray(data.runs) ? data.runs : []).forEach(run => {
      if (runs.length >= MAX_RUNS) return;
      const next = cleanRun(run);
      if (!next.id) next.id = String(next.at);
      if (seen.has(next.id)) return;
      seen.add(next.id);
      runs.push(writeRun(next));
    });
    publish(runs.map(summarize));
    return { runs };
  }

  function patchItem(id, patch) {
    ensure();
    const wanted = String(id || '');
    if (!wanted) return false;
    let changed = false;
    const runs = readIndex().runs.map(summary => {
      const run = readRun(summary.id);
      if (!run || !(run.items || []).some(item => item.id === wanted)) return summary;
      const next = updateItem({ runs: [run] }, wanted, patch).runs[0];
      changed = true;
      return summarize(writeRun(next));
    });
    if (changed) writeIndex(runs);
    return changed;
  }

  function hasPendingAddedAt() {
    ensure();
    return readIndex().runs.some(run => run.needsAddedAt);
  }

  function withPendingAddedAt(visitor) {
    ensure();
    let changed = false;
    const runs = readIndex().runs.map(summary => {
      if (!summary.needsAddedAt) return summary;
      const run = readRun(summary.id);
      if (!run || !visitor(run)) return summary;
      changed = true;
      return summarize(writeRun(run));
    });
    if (changed) writeIndex(runs);
    return changed;
  }

  return {
    list,
    read,
    load,
    append,
    save,
    saveRun: remember,
    updateItem: patchItem,
    hasPendingAddedAt,
    withPendingAddedAt,
  };
}

module.exports = { createSyncLogStore };
