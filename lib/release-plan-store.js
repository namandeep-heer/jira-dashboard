/**
 * Release-plan pins, order, ignored tickets, collapsed projects, and view.
 * Stored in data/release-plan.json, separate from Jira and data/store.json.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const RELEASE_RE = /^[^\\/\u0000-\u001f]{1,120}$/;
const MAX_PINS = 2000;
const MAX_PEOPLE = 100;
const MAX_KEYS = 500;
const MAX_IGNORED = 500;
const MAX_COLLAPSED = 200;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function emptyFile() {
  return { version: 1, releases: {} };
}

function atomicWriteJson(filePath, value) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}

function cleanKey(value) {
  const key = String(value || '').trim().toUpperCase();
  return KEY_RE.test(key) && key.length <= 40 ? key : '';
}

function cleanKeyList(list, limit) {
  const next = [];
  (Array.isArray(list) ? list : []).forEach(item => {
    const key = cleanKey(item);
    if (!key || next.includes(key) || next.length >= limit) return;
    next.push(key);
  });
  return next;
}

function cleanPins(pins) {
  const next = {};
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) return next;
  Object.keys(pins).forEach(raw => {
    if (Object.keys(next).length >= MAX_PINS) return;
    const key = cleanKey(raw);
    const iso = String(pins[raw] || '').slice(0, 10);
    if (!key || !ISO_RE.test(iso)) return;
    next[key] = iso;
  });
  return next;
}

function cleanOrder(order) {
  const next = {};
  if (!order || typeof order !== 'object' || Array.isArray(order)) return next;
  Object.keys(order).forEach(name => {
    if (Object.keys(next).length >= MAX_PEOPLE) return;
    const person = String(name || '').trim();
    if (!person || person.length > 120) return;
    const keys = cleanKeyList(order[name], MAX_KEYS);
    if (keys.length) next[person] = keys;
  });
  return next;
}

function cleanTextList(list, limit, maxLen) {
  const next = [];
  (Array.isArray(list) ? list : []).forEach(item => {
    const text = String(item == null ? '' : item).trim();
    if (!text || text.length > maxLen || next.includes(text) || next.length >= limit) return;
    next.push(text);
  });
  return next;
}

function cleanView(view) {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return {};
  const next = {};
  const rows = String(view.rows || '');
  const zoom = String(view.zoom || '');
  const size = String(view.size || '');
  const colour = String(view.colour || '');
  const freeze = String(view.freeze || '');
  if (['person', 'ticket', 'project'].includes(rows)) next.rows = rows;
  if (['day', 'week', 'month'].includes(zoom)) next.zoom = zoom;
  if (['S', 'M', 'L', 'XL'].includes(size)) next.size = size;
  if (['commitment', 'status'].includes(colour)) next.colour = colour;
  if (['none', 'name', 'days', 'prd', 'dev', 'qa', 'scope', 'est', 'actual', 'start', 'end', 'developer', 'status', 'all'].includes(freeze)) next.freeze = freeze;
  if (typeof view.hideUnused === 'boolean') next.hideUnused = view.hideUnused;
  const phases = cleanTextList(view.phases, 20, 40);
  if (phases.length) next.phases = phases;
  if (view.cols && typeof view.cols === 'object' && !Array.isArray(view.cols)) {
    const cols = {};
    Object.keys(view.cols).forEach(id => {
      if (!/^[a-z]{1,20}$/.test(id) || Object.keys(cols).length >= 20) return;
      cols[id] = !!view.cols[id];
    });
    if (Object.keys(cols).length) next.cols = cols;
  }
  const projects = cleanTextList(view.projects, 80, 40);
  const scopes = cleanTextList(view.scopes, 40, 80);
  if (projects.length) next.projects = projects;
  if (scopes.length) next.scopes = scopes;
  if (view.header && typeof view.header === 'object' && !Array.isArray(view.header)) {
    const header = {};
    Object.keys(view.header).forEach(id => {
      if (!/^[a-z]{1,20}$/.test(id) || Object.keys(header).length >= 12) return;
      const values = cleanTextList(view.header[id], 100, 120);
      if (values.length) header[id] = values;
    });
    if (Object.keys(header).length) next.header = header;
  }
  return next;
}

function cleanRelease(body) {
  const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return {
    pins: cleanPins(source.pins),
    order: cleanOrder(source.order),
    ignored: cleanKeyList(source.ignored, MAX_IGNORED),
    collapsed: cleanTextList(source.collapsed, MAX_COLLAPSED, 40),
    view: cleanView(source.view),
  };
}

function cleanReleaseName(name) {
  const text = String(name || '').trim();
  if (!RELEASE_RE.test(text)) throw httpError(400, 'Unknown release.');
  return text;
}

function createReleasePlanStore(options) {
  const filePath = options.filePath;
  let db = load();

  function load() {
    if (!fs.existsSync(filePath)) return emptyFile();
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      const backup = filePath + '.corrupt-' + Date.now();
      try { fs.copyFileSync(filePath, backup); } catch (_) { /* ignore */ }
      throw new Error('Release plan file is unreadable. A backup was saved as ' + path.basename(backup));
    }
    const releases = {};
    const source = parsed && parsed.releases && typeof parsed.releases === 'object' && !Array.isArray(parsed.releases)
      ? parsed.releases
      : {};
    Object.keys(source).forEach(name => {
      if (!RELEASE_RE.test(name) || Object.keys(releases).length >= 40) return;
      releases[name] = cleanRelease(source[name]);
    });
    return { version: 1, releases };
  }

  function save() {
    atomicWriteJson(filePath, db);
  }

  function list() {
    return { version: 1, releases: db.releases };
  }

  function saveRelease(name, body) {
    const release = cleanReleaseName(name);
    if (Object.keys(db.releases).length >= 40 && !db.releases[release]) {
      throw httpError(400, 'Too many releases in the plan file.');
    }
    db.releases[release] = cleanRelease(body);
    save();
    return { release, plan: db.releases[release] };
  }

  return { list, saveRelease, filePath };
}

module.exports = { createReleasePlanStore };
