/**
 * Per-machine connector schedule timestamps.
 * Kept out of config/connector.json so they are not committed.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function normalizeLastRun(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  Object.keys(value).forEach(key => {
    const name = String(key || '').trim();
    const at = Number(value[key]);
    if (!name || !Number.isFinite(at) || at < 0) return;
    out[name] = at;
  });
  return out;
}

function cleanNames(value, max) {
  if (!Array.isArray(value)) return [];
  return value.map(item => String(item || '').trim()).filter(Boolean).slice(0, max);
}

function normalizeSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const at = Number(value.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  const count = key => Math.max(0, Math.round(Number(value[key]) || 0));
  return {
    at,
    mode: value.mode === 'schedule' ? 'schedule' : 'manual',
    releases: cleanNames(value.releases, 20),
    projects: cleanNames(value.projects, 40),
    pairs: cleanNames(value.pairs, 40),
    synced: count('synced'),
    skipped: count('skipped'),
    failed: count('failed'),
    issues: count('issues'),
    cancelled: !!value.cancelled,
  };
}

function normalizeManualAt(value) {
  const at = Number(value);
  if (!Number.isFinite(at) || at <= 0) return 0;
  return at;
}

function isSummaryEnvelope(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  if (!parsed.lastRun || typeof parsed.lastRun !== 'object' || Array.isArray(parsed.lastRun)) return false;
  return Object.keys(parsed).every(key => key === 'lastRun' || key === 'summary' || key === 'lastManualAt');
}

function atomicWritePrettyJson(filePath, value) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.' + process.pid + '.tmp';
  const text = JSON.stringify(value, null, 2) + '\n';
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}

function createConnectorLastRun(options) {
  const filePath = options.filePath;

  function readStore() {
    if (!fs.existsSync(filePath)) return { lastRun: {}, summary: null, lastManualAt: 0 };
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (isSummaryEnvelope(parsed)) {
        return {
          lastRun: normalizeLastRun(parsed.lastRun),
          summary: normalizeSummary(parsed.summary),
          lastManualAt: normalizeManualAt(parsed.lastManualAt),
        };
      }
      return { lastRun: normalizeLastRun(parsed), summary: null, lastManualAt: 0 };
    } catch (err) {
      return { lastRun: {}, summary: null, lastManualAt: 0 };
    }
  }

  function writeStore(lastRun, summary, lastManualAt) {
    const manual = normalizeManualAt(lastManualAt);
    const body = {
      lastRun: normalizeLastRun(lastRun),
      summary: normalizeSummary(summary),
    };
    if (manual) body.lastManualAt = manual;
    atomicWritePrettyJson(filePath, body);
  }

  function load() {
    return readStore().lastRun;
  }

  function loadSummary() {
    return readStore().summary;
  }

  function save(lastRun) {
    const current = readStore();
    writeStore(lastRun, current.summary, current.lastManualAt);
    return load();
  }

  function rememberFromState(state) {
    const connector = state && state.connector;
    if (!connector || typeof connector !== 'object' || Array.isArray(connector)) return;
    const hasRun = Object.prototype.hasOwnProperty.call(connector, 'lastRun');
    const hasSync = Object.prototype.hasOwnProperty.call(connector, 'lastSync');
    const hasManual = Object.prototype.hasOwnProperty.call(connector, 'lastManualAt');
    if (!hasRun && !hasSync && !hasManual) return;
    const current = readStore();
    writeStore(
      hasRun ? connector.lastRun : current.lastRun,
      hasSync ? connector.lastSync : current.summary,
      hasManual ? connector.lastManualAt : current.lastManualAt
    );
  }

  function attach(state) {
    if (!state || !state.connector || typeof state.connector !== 'object' || Array.isArray(state.connector)) {
      return state;
    }
    const stored = readStore();
    state.connector.lastRun = stored.lastRun;
    if (stored.summary) state.connector.lastSync = stored.summary;
    else delete state.connector.lastSync;
    if (stored.lastManualAt) state.connector.lastManualAt = stored.lastManualAt;
    else delete state.connector.lastManualAt;
    return state;
  }

  function migrateFromConnectorFile(connectorPath) {
    if (!connectorPath || !fs.existsSync(connectorPath)) return load();
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(connectorPath, 'utf8'));
    } catch (err) {
      return load();
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return load();
    const hadLastRun = Object.prototype.hasOwnProperty.call(parsed, 'lastRun');
    const hadManual = Object.prototype.hasOwnProperty.call(parsed, 'lastManualAt');
    if (!hadLastRun && !hadManual) return load();
    const current = readStore();
    let lastRun = current.lastRun;
    if (hadLastRun) {
      const incoming = normalizeLastRun(parsed.lastRun);
      lastRun = { ...current.lastRun };
      Object.keys(incoming).forEach(key => {
        lastRun[key] = Math.max(Number(current.lastRun[key]) || 0, incoming[key]);
      });
    }
    const lastManualAt = Math.max(current.lastManualAt, hadManual ? normalizeManualAt(parsed.lastManualAt) : 0);
    writeStore(lastRun, current.summary, lastManualAt);
    if (hadLastRun) delete parsed.lastRun;
    if (hadManual) delete parsed.lastManualAt;
    atomicWritePrettyJson(connectorPath, parsed);
    return load();
  }

  return { filePath, load, loadSummary, save, rememberFromState, attach, migrateFromConnectorFile };
}

module.exports = { createConnectorLastRun, normalizeLastRun, normalizeSummary };
