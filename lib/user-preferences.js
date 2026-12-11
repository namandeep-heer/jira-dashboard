/**
 * Per-user dashboard preferences, stored outside the shared dashboard state.
 * Project sorts are nested column orders for the project issue table.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeMenuGroups } = require('./menu');

const MAX_SORT_LEVELS = 8;
const MAX_ORDER_VALUES = 24;
const MAX_ORDER_VALUE_LENGTH = 120;
const MIN_COLUMN_WIDTH = 64;
const MAX_COLUMN_WIDTH = 720;
const MAX_COLUMN_WIDTHS = 40;
const MAX_COLUMN_VIEWS = 12;
const MAX_SORT_CONFIGS = 12;
const MAX_HIDDEN_PHASES = 40;
const BOUNCED_PHASE = 'Rejected / Replied';
const MAX_VIEW_NAME = 40;
const MAX_VIEW_COLUMNS = 40;
const VIEW_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PROJECT_KEY_RE = /^[^\u0000-\u001f\\/]{1,80}$/;
const CATEGORY_RE = /^[^\u0000-\u001f\\/]{1,40}$/;
const COLUMN_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const GRAPH_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const GRAPH_STATE_KEYS = [
  'analyticsViews',
  'analyticsCardCols',
  'breakdownAxis',
  'breakdownCustomer',
  'analyticsProjects',
  'clarityScopes',
  'qiClarityScopes',
  'scopeChartOptions',
  'scopeChartFilters',
  'scopeProjects',
  'phaseSelectedMilestones',
  'phaseTrendVisible',
  'qiPhaseTrendVisible',
  'phaseDrillByProject',
  'phaseProjectVisible',
  'phaseDetailsView',
  'logDetailsView',
  'qiHistoryPeriod',
  'qiHistoryVisible',
  'qiHistorySeries',
];
const GRAPH_CONTROL_VALUES = {
  phasePeriod: ['day', 'week', 'month'],
  phaseRange: ['milestones', '30', '60', '90', '180', '365'],
  qiPhasePeriod: ['day', 'week', 'month'],
  qiPhaseRange: ['milestones', '30', '60', '90', '180', '365'],
  logPeriod: ['day', 'week'],
  logRange: ['30', '60', '90'],
  qiLogPeriod: ['day', 'week'],
  qiLogRange: ['30', '60', '90'],
  scopePeriod: ['day', 'week', 'month'],
  scopeRange: ['30', '90', '180', '365'],
  scopeMeasure: ['count', 'effort'],
  scopeBreakdown: ['custcom', 'scope', 'priority', 'project'],
};
const SCOPE_CHART_OPTIONS = {
  value: ['added', 'removed', 'net', 'both'],
  layout: ['stacked', 'bar100', 'grouped'],
  axis: ['x', 'y'],
  along: ['span', 'group'],
  type: ['bar', 'line', 'doughnut', 'pie'],
  top: ['5', '8', '12', 'all'],
  sort: ['size', 'name'],
  table: ['list', 'matrix'],
  other: true,
  legend: true,
  values: true,
};

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function emptyFile() {
  return { version: 1, users: {} };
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

function normalizeUserId(userId) {
  const id = String(userId || '').trim();
  if (!id || id.length > 80) throw httpError(400, 'Unknown user.');
  return id;
}

function normalizeProjectKey(projectKey) {
  const key = String(projectKey || '').trim();
  if (!PROJECT_KEY_RE.test(key) || key === '.' || key === '..') {
    throw httpError(400, 'Unknown project.');
  }
  return key;
}

const MAX_HIDDEN_PROJECTS = 200;

function cleanMenu(menu) {
  if (menu == null) return null;
  if (!Array.isArray(menu)) throw httpError(400, 'Menu must be a list of items.');
  return normalizeMenuGroups(menu);
}

function cleanHiddenProjects(keys) {
  if (keys == null) return [];
  if (!Array.isArray(keys)) throw httpError(400, 'Hidden projects must be a list.');
  if (keys.length > MAX_HIDDEN_PROJECTS) throw httpError(400, 'You can hide at most ' + MAX_HIDDEN_PROJECTS + ' projects.');
  const seen = new Set();
  const next = [];
  keys.forEach(value => {
    const key = String(value || '').trim();
    if (!PROJECT_KEY_RE.test(key) || key === '.' || key === '..') return;
    if (seen.has(key)) return;
    seen.add(key);
    next.push(key);
  });
  return next;
}

function normalizeDir(value) {
  if (value === 1 || value === '1' || value === 'asc' || value === 'ascending') return 1;
  if (value === -1 || value === '-1' || value === 'desc' || value === 'descending') return -1;
  throw httpError(400, 'Sort direction must be ascending or descending.');
}

function normalizeOrder(order, index) {
  if (order == null) return undefined;
  if (!Array.isArray(order)) throw httpError(400, 'Sort order for level ' + (index + 1) + ' must be a list of values.');
  if (order.length > MAX_ORDER_VALUES) {
    throw httpError(400, 'A value order can have at most ' + MAX_ORDER_VALUES + ' values.');
  }
  const seen = new Set();
  const next = [];
  order.forEach(value => {
    const text = String(value == null ? '' : value).trim();
    if (!text) return;
    if (text.length > MAX_ORDER_VALUE_LENGTH) throw httpError(400, 'A sort value is too long.');
    if (seen.has(text)) return;
    seen.add(text);
    next.push(text);
  });
  return next.length ? next : undefined;
}

function normalizeSortLevels(levels) {
  if (levels == null) return [];
  if (!Array.isArray(levels)) throw httpError(400, 'Sort levels must be a list.');
  if (levels.length > MAX_SORT_LEVELS) {
    throw httpError(400, 'A sort can have at most ' + MAX_SORT_LEVELS + ' levels.');
  }
  const seen = new Set();
  return levels.map((level, index) => {
    if (!level || typeof level !== 'object' || Array.isArray(level)) {
      throw httpError(400, 'Sort level ' + (index + 1) + ' is invalid.');
    }
    const col = String(level.col || level.field || '').trim();
    if (!COLUMN_RE.test(col)) throw httpError(400, 'Choose a column for sort level ' + (index + 1) + '.');
    if (seen.has(col)) throw httpError(400, 'Each column can only be used once.');
    seen.add(col);
    const next = { col, dir: normalizeDir(level.dir) };
    const order = normalizeOrder(level.order, index);
    if (order) next.order = order;
    return next;
  });
}

function normalizeCategory(value) {
  const name = String(value || '').replace(/\s+/g, ' ').trim();
  if (!CATEGORY_RE.test(name)) throw httpError(400, 'Unknown category.');
  return name;
}

function normalizeSortConfigs(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw httpError(400, 'Saved sorts must be a list.');
  if (list.length > MAX_SORT_CONFIGS) throw httpError(400, 'Save up to ' + MAX_SORT_CONFIGS + ' sorts for a category.');
  const ids = new Set();
  const names = new Set();
  const next = [];
  list.forEach(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw httpError(400, 'Each saved sort needs a name.');
    const id = String(item.id == null ? '' : item.id).trim().toLowerCase();
    if (!VIEW_ID_RE.test(id)) throw httpError(400, 'Choose a saved sort.');
    if (ids.has(id)) return;
    const name = String(item.name == null ? '' : item.name).replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_VIEW_NAME) throw httpError(400, 'Name the sort in ' + MAX_VIEW_NAME + ' characters or less.');
    const nameKey = name.toLowerCase();
    if (names.has(nameKey)) throw httpError(400, 'A saved sort already uses that name.');
    const levels = normalizeSortLevels(item.levels);
    if (!levels.length) throw httpError(400, 'A saved sort needs at least one level.');
    ids.add(id);
    names.add(nameKey);
    const record = { id, name, levels };
    if (item.default === true) {
      if (next.some(row => row.default)) throw httpError(400, 'Only one saved sort can be the default.');
      record.default = true;
    }
    next.push(record);
  });
  return next;
}

function publicSortConfigs(row) {
  const source = row && row.sortConfigs && typeof row.sortConfigs === 'object' ? row.sortConfigs : {};
  const sortConfigs = {};
  Object.keys(source).sort().forEach(key => {
    try {
      const category = normalizeCategory(key);
      const configs = normalizeSortConfigs(source[key]);
      if (configs.length) sortConfigs[category] = configs;
    } catch (err) {
      /* drop unreadable saved sorts instead of failing the whole file */
    }
  });
  return sortConfigs;
}

function publicSorts(row) {
  const source = row && row.projectSorts && typeof row.projectSorts === 'object' ? row.projectSorts : {};
  const projectSorts = {};
  Object.keys(source).sort().forEach(key => {
    try {
      if (!Array.isArray(source[key])) return;
      const levels = normalizeSortLevels(source[key]);
      projectSorts[normalizeProjectKey(key)] = levels;
    } catch (err) {
      /* drop unreadable saved sorts instead of failing the whole file */
    }
  });
  return projectSorts;
}

function publicGroupByEpic(row) {
  return !row || row.groupByEpic !== false;
}

function publicTicketViewer(row) {
  return !row || row.ticketViewer !== false;
}

function graphKey(value) {
  const key = String(value || '').trim();
  return GRAPH_KEY_RE.test(key) ? key : '';
}

function graphText(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > 80 || /[\u0000-\u001f]/.test(text)) return '';
  return text;
}

function graphList(value) {
  if (!Array.isArray(value)) return null;
  const next = [];
  const seen = new Set();
  value.slice(0, 40).forEach(item => {
    const text = graphText(item);
    if (!text || seen.has(text)) return;
    seen.add(text);
    next.push(text);
  });
  return next;
}

function graphEnumMap(value, allowed, limit, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const next = {};
  Object.keys(value).slice(0, limit || 20).forEach(key => {
    const name = graphKey(key);
    if (!name || (keys && !keys.includes(name)) || !allowed.includes(value[key])) return;
    next[name] = value[key];
  });
  return Object.keys(next).length ? next : null;
}

function graphBoolMap(value, limit) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const next = {};
  Object.keys(value).slice(0, limit || 40).forEach(key => {
    const name = graphKey(key);
    if (!name || typeof value[key] !== 'boolean') return;
    next[name] = value[key];
  });
  return Object.keys(next).length ? next : null;
}

function graphListMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const next = {};
  Object.keys(value).slice(0, 20).forEach(key => {
    const name = graphKey(key);
    const list = graphList(value[key]);
    if (!name || !list) return;
    next[name] = list;
  });
  return Object.keys(next).length ? next : null;
}

function cleanGraphs(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const next = {};
  const views = graphEnumMap(src.analyticsViews, ['table', 'bar', 'bar100', 'grouped', 'doughnut', 'pie', 'polarArea', 'numbers'], 12, ['phase', 'dev', 'priority', 'type', 'clarity', 'custcom', 'custint', 'qi_custcom']);
  if (views) next.analyticsViews = views;
  const cardCols = Number(src.analyticsCardCols);
  if (cardCols === 2 || cardCols === 3) next.analyticsCardCols = cardCols;
  const axis = graphEnumMap(src.breakdownAxis, ['x', 'y'], 20);
  if (axis) next.breakdownAxis = axis;
  const customers = graphListMap(src.breakdownCustomer);
  if (customers) next.breakdownCustomer = customers;
  const projects = graphListMap(src.analyticsProjects);
  if (projects) next.analyticsProjects = projects;
  const scopes = graphList(src.clarityScopes);
  if (scopes) next.clarityScopes = scopes;
  const qiScopes = graphList(src.qiClarityScopes);
  if (qiScopes) next.qiClarityScopes = qiScopes;
  if (src.scopeChartOptions && typeof src.scopeChartOptions === 'object' && !Array.isArray(src.scopeChartOptions)) {
    const options = {};
    Object.keys(SCOPE_CHART_OPTIONS).forEach(key => {
      const allowed = SCOPE_CHART_OPTIONS[key];
      if (allowed === true) {
        if (typeof src.scopeChartOptions[key] === 'boolean') options[key] = src.scopeChartOptions[key];
        return;
      }
      if (allowed.includes(src.scopeChartOptions[key])) options[key] = src.scopeChartOptions[key];
    });
    if (Object.keys(options).length) next.scopeChartOptions = options;
  }
  if (src.scopeChartFilters && typeof src.scopeChartFilters === 'object' && !Array.isArray(src.scopeChartFilters)) {
    const filters = {};
    if (['custcom', 'scope', 'priority', 'project'].includes(src.scopeChartFilters.breakdown)) {
      filters.breakdown = src.scopeChartFilters.breakdown;
    }
    ['spans', 'groups'].forEach(key => {
      if (src.scopeChartFilters[key] === null) filters[key] = null;
      else {
        const list = graphList(src.scopeChartFilters[key]);
        if (list) filters[key] = list;
      }
    });
    if (Object.keys(filters).length) next.scopeChartFilters = filters;
  }
  if (src.scopeProjects === null) next.scopeProjects = null;
  else {
    const scopeProjects = graphList(src.scopeProjects);
    if (scopeProjects) next.scopeProjects = scopeProjects;
  }
  if (src.phaseSelectedMilestones === null) next.phaseSelectedMilestones = null;
  else {
    const milestones = graphList(src.phaseSelectedMilestones);
    if (milestones && milestones.length) next.phaseSelectedMilestones = milestones;
  }
  const trend = graphBoolMap(src.phaseTrendVisible, 24);
  if (trend) next.phaseTrendVisible = trend;
  const qiTrend = graphBoolMap(src.qiPhaseTrendVisible, 24);
  if (qiTrend) next.qiPhaseTrendVisible = qiTrend;
  if (typeof src.phaseDrillByProject === 'boolean') next.phaseDrillByProject = src.phaseDrillByProject;
  const lines = graphBoolMap(src.phaseProjectVisible, 80);
  if (lines) next.phaseProjectVisible = lines;
  if (src.phaseDetailsView === 'phase' || src.phaseDetailsView === 'project') next.phaseDetailsView = src.phaseDetailsView;
  if (src.logDetailsView === 'direction' || src.logDetailsView === 'project') next.logDetailsView = src.logDetailsView;
  if (src.qiHistoryPeriod === 'week' || src.qiHistoryPeriod === 'month') next.qiHistoryPeriod = src.qiHistoryPeriod;
  const history = graphBoolMap(src.qiHistoryVisible, 12);
  if (history) next.qiHistoryVisible = history;
  if (src.qiHistorySeries && typeof src.qiHistorySeries === 'object' && !Array.isArray(src.qiHistorySeries)) {
    const series = {};
    Object.keys(src.qiHistorySeries).slice(0, 12).forEach(chart => {
      const name = graphKey(chart);
      const map = graphBoolMap(src.qiHistorySeries[chart], 24);
      if (name && map) series[name] = map;
    });
    if (Object.keys(series).length) next.qiHistorySeries = series;
  }
  if (typeof src.qiShowPriority === 'boolean') next.qiShowPriority = src.qiShowPriority;
  if (src.graphControls && typeof src.graphControls === 'object' && !Array.isArray(src.graphControls)) {
    const controls = {};
    Object.keys(GRAPH_CONTROL_VALUES).forEach(key => {
      if (GRAPH_CONTROL_VALUES[key].includes(src.graphControls[key])) controls[key] = src.graphControls[key];
    });
    if (Object.keys(controls).length) next.graphControls = controls;
  }
  return next;
}

function omitGraphState(state) {
  if (!state || typeof state !== 'object') return state;
  GRAPH_STATE_KEYS.forEach(key => { delete state[key]; });
  return state;
}

function normalizePhaseLabel(label) {
  const text = String(label == null ? '' : label).trim();
  if (!text || text.length > 80 || /[\u0000-\u001f]/.test(text) || text === 'Total') {
    throw httpError(400, 'Choose a status card.');
  }
  return text;
}

function storedHiddenPhases(row) {
  const source = row && Array.isArray(row.hiddenPhases) ? row.hiddenPhases : [];
  const next = [];
  const seen = new Set();
  source.forEach(item => {
    try {
      const label = normalizePhaseLabel(item);
      if (seen.has(label)) return;
      seen.add(label);
      next.push(label);
    } catch (err) {
      /* drop a label the current rules no longer accept */
    }
  });
  if (row && row.showBounced === false && !seen.has(BOUNCED_PHASE)) next.push(BOUNCED_PHASE);
  return next.slice(0, MAX_HIDDEN_PHASES);
}

function publicShowBounced(row) {
  return !storedHiddenPhases(row).includes(BOUNCED_PHASE);
}

function normalizeColumnWidths(widths) {
  if (widths == null) return {};
  if (typeof widths !== 'object' || Array.isArray(widths)) throw httpError(400, 'Column widths must be an object.');
  const next = {};
  Object.keys(widths).slice(0, MAX_COLUMN_WIDTHS).forEach(key => {
    const col = String(key || '').trim();
    if (!COLUMN_RE.test(col)) return;
    const n = Number(widths[key]);
    if (!Number.isFinite(n)) throw httpError(400, 'Column width must be a number.');
    const rounded = Math.round(n);
    if (rounded < MIN_COLUMN_WIDTH || rounded > MAX_COLUMN_WIDTH) {
      throw httpError(400, 'Column width must be between ' + MIN_COLUMN_WIDTH + ' and ' + MAX_COLUMN_WIDTH + '.');
    }
    next[col] = rounded;
  });
  return next;
}

function publicColumnWidths(row) {
  const source = row && row.columnWidths && typeof row.columnWidths === 'object' ? row.columnWidths : {};
  const columnWidths = {};
  Object.keys(source).sort().forEach(key => {
    try {
      const widths = normalizeColumnWidths(source[key]);
      const projectKey = normalizeProjectKey(key);
      if (Object.keys(widths).length) columnWidths[projectKey] = widths;
    } catch (err) {
      /* drop unreadable saved widths instead of failing the whole file */
    }
  });
  return columnWidths;
}

function normalizeFreezeRange(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'string') {
    const column = value.trim();
    if (!column || column === 'notes') return '';
    if (column === 'none') return 'none';
    if (!COLUMN_RE.test(column)) throw httpError(400, 'Choose a column to freeze.');
    return column;
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw httpError(400, 'Choose a column to freeze.');
  const start = value.start == null ? '' : String(value.start).trim();
  const end = value.end == null ? '' : String(value.end).trim();
  if (start === 'none' || end === 'none') return 'none';
  if (!start && !end) return '';
  if (!COLUMN_RE.test(start) || !COLUMN_RE.test(end)) throw httpError(400, 'Choose a column to freeze.');
  if (start === 'notes' && end === 'notes') return '';
  return { start, end };
}

function normalizeViewColumns(columns) {
  if (!Array.isArray(columns)) throw httpError(400, 'Choose the columns for this view.');
  const seen = new Set();
  const next = [];
  columns.forEach(value => {
    const id = String(value == null ? '' : value).trim();
    if (!id || id === 'notes' || seen.has(id)) return;
    if (!COLUMN_RE.test(id)) throw httpError(400, 'Choose a column to show.');
    seen.add(id);
    next.push(id);
  });
  if (next.length > MAX_VIEW_COLUMNS) throw httpError(400, 'A view can include ' + MAX_VIEW_COLUMNS + ' columns.');
  return next;
}

function freezeForStorage(value) {
  if (value == null || value === '') return undefined;
  const next = normalizeFreezeRange(value);
  if (!next) return undefined;
  return typeof next === 'string' ? next : { start: next.start, end: next.end };
}

function normalizeColumnViews(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw httpError(400, 'Column views must be an object.');
  const order = normalizeViewColumns(Array.isArray(value.order) ? value.order : []);
  const source = Array.isArray(value.views) ? value.views : [];
  if (source.length > MAX_COLUMN_VIEWS) throw httpError(400, 'Save up to ' + MAX_COLUMN_VIEWS + ' views.');
  const views = [];
  const ids = new Set();
  const names = new Set();
  source.forEach(view => {
    if (!view || typeof view !== 'object' || Array.isArray(view)) throw httpError(400, 'Each view needs a name.');
    const id = String(view.id == null ? '' : view.id).trim().toLowerCase();
    if (!VIEW_ID_RE.test(id) || id === 'default') throw httpError(400, 'Choose a view.');
    if (ids.has(id)) return;
    const name = String(view.name == null ? '' : view.name).replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_VIEW_NAME) throw httpError(400, 'Name the view in ' + MAX_VIEW_NAME + ' characters or less.');
    const nameKey = name.toLowerCase();
    if (names.has(nameKey)) throw httpError(400, 'A view already uses that name.');
    const columns = normalizeViewColumns(view.columns);
    if (!columns.length) throw httpError(400, 'A view needs at least one column.');
    ids.add(id);
    names.add(nameKey);
    const record = { id, name, columns };
    if (Object.prototype.hasOwnProperty.call(view, 'freeze')) {
      const freeze = freezeForStorage(view.freeze);
      if (freeze) record.freeze = freeze;
    }
    views.push(record);
  });
  let active = String(value.active == null ? 'default' : value.active).trim().toLowerCase();
  if (!active) active = 'default';
  if (active !== 'default' && !views.some(view => view.id === active)) active = 'default';
  let freeze;
  if (Object.prototype.hasOwnProperty.call(value, 'freeze')) freeze = freezeForStorage(value.freeze);
  if (!order.length && !views.length && !freeze) return null;
  const result = { active, order, views };
  if (freeze) result.freeze = freeze;
  return result;
}

function publicFreeze(value) {
  if (!value) return undefined;
  return typeof value === 'string' ? value : { start: value.start, end: value.end };
}

function publicColumnViewEntry(entry) {
  const out = {
    active: entry.active,
    order: entry.order.slice(),
    views: entry.views.map(view => {
      const next = { id: view.id, name: view.name, columns: view.columns.slice() };
      const freeze = publicFreeze(view.freeze);
      if (freeze) next.freeze = freeze;
      return next;
    }),
  };
  const freeze = publicFreeze(entry.freeze);
  if (freeze) out.freeze = freeze;
  return out;
}

function publicColumnViews(row) {
  const source = row && row.columnViews && typeof row.columnViews === 'object' ? row.columnViews : {};
  const columnViews = {};
  Object.keys(source).sort().forEach(key => {
    try {
      const views = normalizeColumnViews(source[key]);
      const projectKey = normalizeProjectKey(key);
      if (views) columnViews[projectKey] = publicColumnViewEntry(views);
    } catch (err) {
      /* drop unreadable saved views instead of failing the whole file */
    }
  });
  return columnViews;
}

function publicColumnFreeze(row) {
  const source = row && row.columnFreeze && typeof row.columnFreeze === 'object' ? row.columnFreeze : {};
  const columnFreeze = {};
  Object.keys(source).sort().forEach(key => {
    try {
      const column = normalizeFreezeRange(source[key]);
      const projectKey = normalizeProjectKey(key);
      if (!column) return;
      columnFreeze[projectKey] = typeof column === 'string' ? column : { start: column.start, end: column.end };
    } catch (err) {
      /* drop unreadable saved freeze choices instead of failing the whole file */
    }
  });
  return columnFreeze;
}

function createUserPreferences(options) {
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
      throw new Error('User preferences file is unreadable. A backup was saved as ' + path.basename(backup));
    }
    const users = parsed && parsed.users && typeof parsed.users === 'object' && !Array.isArray(parsed.users)
      ? parsed.users
      : {};
    return { version: 1, users };
  }

  function save() {
    atomicWriteJson(filePath, db);
  }

  function ensure(userId) {
    if (!db.users[userId] || typeof db.users[userId] !== 'object' || Array.isArray(db.users[userId])) {
      db.users[userId] = { projectSorts: {} };
    }
    if (!db.users[userId].projectSorts || typeof db.users[userId].projectSorts !== 'object') {
      db.users[userId].projectSorts = {};
    }
    if (!db.users[userId].columnWidths || typeof db.users[userId].columnWidths !== 'object') {
      db.users[userId].columnWidths = {};
    }
    if (!db.users[userId].columnFreeze || typeof db.users[userId].columnFreeze !== 'object') {
      db.users[userId].columnFreeze = {};
    }
    if (!db.users[userId].columnViews || typeof db.users[userId].columnViews !== 'object') {
      db.users[userId].columnViews = {};
    }
    if (!db.users[userId].sortConfigs || typeof db.users[userId].sortConfigs !== 'object') {
      db.users[userId].sortConfigs = {};
    }
    return db.users[userId];
  }

  function prune(userId) {
    const row = db.users[userId];
    if (!row) return;
    const hasSorts = row.projectSorts && Object.keys(row.projectSorts).length;
    const hasWidths = row.columnWidths && Object.keys(row.columnWidths).length;
    const hasFreeze = row.columnFreeze && Object.keys(row.columnFreeze).length;
    const hasViews = row.columnViews && Object.keys(row.columnViews).length;
    const hasSortConfigs = row.sortConfigs && Object.keys(row.sortConfigs).length;
    const hasHidden = Array.isArray(row.hiddenPhases) && row.hiddenPhases.length;
    const hasGraphs = row.graphs && typeof row.graphs === 'object' && Object.keys(row.graphs).length;
    const hasHiddenProjects = Array.isArray(row.hiddenProjects) && row.hiddenProjects.length;
    const hasMenu = Array.isArray(row.menu) && row.menu.length;
    if (!hasSorts && !hasWidths && !hasFreeze && !hasViews && !hasSortConfigs && !hasHidden && !hasGraphs && !hasHiddenProjects && !hasMenu && row.groupByEpic !== false && row.showBounced !== false && row.ticketViewer !== false) delete db.users[userId];
  }

  return {
    filePath,
    get(userId) {
      const id = normalizeUserId(userId);
      const row = db.users[id];
      return {
        version: 1,
        projectSorts: publicSorts(row),
        groupByEpic: publicGroupByEpic(row),
        ticketViewer: publicTicketViewer(row),
        showBounced: publicShowBounced(row),
        hiddenPhases: storedHiddenPhases(row),
        columnWidths: publicColumnWidths(row),
        columnFreeze: publicColumnFreeze(row),
        columnViews: publicColumnViews(row),
        sortConfigs: publicSortConfigs(row),
        graphs: cleanGraphs(row && row.graphs),
        hiddenProjects: cleanHiddenProjects(row && row.hiddenProjects),
        menu: cleanMenu(row && row.menu),
      };
    },
    setMenu(userId, menu) {
      const id = normalizeUserId(userId);
      const next = cleanMenu(menu);
      const row = ensure(id);
      if (next) row.menu = next;
      else delete row.menu;
      prune(id);
      save();
      return { version: 1, menu: next };
    },
    setHiddenProjects(userId, keys) {
      const id = normalizeUserId(userId);
      const next = cleanHiddenProjects(keys);
      const row = ensure(id);
      if (next.length) row.hiddenProjects = next;
      else delete row.hiddenProjects;
      prune(id);
      save();
      return { version: 1, keys: next };
    },
    setGraphs(userId, graphs) {
      const id = normalizeUserId(userId);
      const next = cleanGraphs(graphs);
      const row = ensure(id);
      if (Object.keys(next).length) row.graphs = next;
      else delete row.graphs;
      prune(id);
      save();
      return { version: 1, graphs: next };
    },
    setSortConfigs(userId, category, configs) {
      const id = normalizeUserId(userId);
      const key = normalizeCategory(category);
      const next = normalizeSortConfigs(configs);
      const row = ensure(id);
      if (next.length) row.sortConfigs[key] = next;
      else delete row.sortConfigs[key];
      prune(id);
      save();
      return { version: 1, category: key, configs: next };
    },
    setProjectSort(userId, projectKey, levels, options) {
      const id = normalizeUserId(userId);
      const key = normalizeProjectKey(projectKey);
      const opts = options && typeof options === 'object' ? options : {};
      const next = normalizeSortLevels(levels);
      const row = ensure(id);
      if (opts.inherit || (!opts.none && !next.length)) delete row.projectSorts[key];
      else row.projectSorts[key] = next;
      prune(id);
      save();
      const stored = row.projectSorts && row.projectSorts[key];
      return {
        version: 1,
        projectKey: key,
        levels: Array.isArray(stored) ? stored : [],
        inherit: !Array.isArray(stored),
      };
    },
    setColumnWidths(userId, projectKey, widths) {
      const id = normalizeUserId(userId);
      const key = normalizeProjectKey(projectKey);
      const next = normalizeColumnWidths(widths);
      const row = ensure(id);
      if (Object.keys(next).length) row.columnWidths[key] = next;
      else delete row.columnWidths[key];
      prune(id);
      save();
      return { version: 1, projectKey: key, widths: next };
    },
    setColumnFreeze(userId, projectKey, column) {
      const id = normalizeUserId(userId);
      const key = normalizeProjectKey(projectKey);
      const next = normalizeFreezeRange(column);
      const row = ensure(id);
      if (next && typeof next === 'object') row.columnFreeze[key] = { start: next.start, end: next.end };
      else if (next) row.columnFreeze[key] = next;
      else delete row.columnFreeze[key];
      prune(id);
      save();
      const freeze = !next ? 'notes' : (typeof next === 'string' ? next : { start: next.start, end: next.end });
      return { version: 1, projectKey: key, freeze };
    },
    setColumnViews(userId, projectKey, spec) {
      const id = normalizeUserId(userId);
      const key = normalizeProjectKey(projectKey);
      const next = normalizeColumnViews(spec);
      const row = ensure(id);
      if (next) row.columnViews[key] = publicColumnViewEntry(next);
      else delete row.columnViews[key];
      prune(id);
      save();
      return { version: 1, projectKey: key, columnViews: next ? publicColumnViewEntry(next) : { active: 'default', order: [], views: [] } };
    },
    setGroupByEpic(userId, enabled) {
      const id = normalizeUserId(userId);
      if (typeof enabled !== 'boolean') throw httpError(400, 'Group by epic must be on or off.');
      const row = ensure(id);
      row.groupByEpic = enabled;
      prune(id);
      save();
      return { version: 1, groupByEpic: enabled };
    },
    setTicketViewer(userId, enabled) {
      const id = normalizeUserId(userId);
      if (typeof enabled !== 'boolean') throw httpError(400, 'Ticket viewer must be on or off.');
      const row = ensure(id);
      row.ticketViewer = enabled;
      prune(id);
      save();
      return { version: 1, ticketViewer: enabled };
    },
    setPhaseVisibility(userId, label, enabled) {
      const id = normalizeUserId(userId);
      const name = normalizePhaseLabel(label);
      if (typeof enabled !== 'boolean') throw httpError(400, 'Show or hide must be on or off.');
      const row = ensure(id);
      const hidden = storedHiddenPhases(row).filter(item => item !== name);
      if (!enabled) hidden.push(name);
      if (hidden.length) row.hiddenPhases = hidden;
      else delete row.hiddenPhases;
      if (name === BOUNCED_PHASE || row.showBounced === false) row.showBounced = !hidden.includes(BOUNCED_PHASE);
      prune(id);
      save();
      const stored = storedHiddenPhases(db.users[id]);
      return {
        version: 1,
        label: name,
        enabled: !stored.includes(name),
        hiddenPhases: stored,
        showBounced: !stored.includes(BOUNCED_PHASE),
      };
    },
    setShowBounced(userId, enabled) {
      if (typeof enabled !== 'boolean') throw httpError(400, 'Show Rejected / Replied must be on or off.');
      const result = this.setPhaseVisibility(userId, BOUNCED_PHASE, enabled);
      return { version: 1, showBounced: result.showBounced };
    },
    forget(userId) {
      const id = String(userId || '').trim();
      if (!id || !db.users[id]) return false;
      delete db.users[id];
      save();
      return true;
    },
  };
}

module.exports = {
  MAX_SORT_LEVELS,
  GRAPH_STATE_KEYS,
  createUserPreferences,
  normalizeSortLevels,
  normalizeColumnWidths,
  cleanGraphs,
  omitGraphState,
  cleanHiddenProjects,
  cleanMenu,
};
