/**
 * Release-plan schedule: working-day bars from dev estimates.
 * Browser: window.ReleasePlan. Node: module.exports.
 *
 * Active work sits across today. Further tickets pack after it until the
 * horizon (feature freeze when that date is still ahead). The rest is
 * unscheduled load ("to distribute"). A pinned start replaces the auto date.
 * A per-developer order packs that person's forward work in that sequence,
 * so the bars move when the list does. The person view lists that order.
 * Project rows regroup those tickets under each Jira project. A collapsed
 * project hides its ticket rows. Scheduling stays with each developer.
 * The grid shows weekdays only. It runs back through the earliest bar and
 * forward through General Availability (else past Feature Freeze), so a bar
 * can move earlier than the first column and work past Feature Freeze stays
 * on the calendar. Holidays and days off stay on that grid and split the
 * bar, so the schedule moves around them.
 */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ReleasePlan = api;
})(function () {
  'use strict';

  const DAY = 86400000;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const PERSON_TINTS = ['#F6D5D8', '#DCEAD4', '#D5E4F7', '#F6E6C4', '#E6DDF8', '#D4EDE6', '#F6DCC8', '#E7E5E0'];
  const COMMITMENT_COLORS = {
    committed: '#185FA5',
    stretch: '#7EAFD4',
    opportunistic: '#C4C1B8',
    'customer committed': '#0F6E56',
  };
  const EXTRA_COLORS = ['#6E4B9E', '#8A5A2A', '#3E6B4F', '#8E3D55', '#3D6E8A', '#A15C38', '#2F6F6A', '#7A4E8A'];
  const LANE_COLORS = {
    active: '#185FA5',
    queue: '#9EC3E6',
    finishing: '#3D7A9A',
    hold: '#C4A46A',
    closed: '#B7B5AE',
  };
  const LANE_LABELS = {
    active: 'In development',
    queue: 'Queued',
    finishing: 'In QA',
    hold: 'On hold',
    closed: 'Closed',
  };
  const SIZE = {
    S: { row: 28, day: 22, week: 14, month: 7 },
    M: { row: 32, day: 28, week: 18, month: 9 },
    L: { row: 38, day: 34, week: 22, month: 11 },
    XL: { row: 46, day: 42, week: 28, month: 14 },
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseISO(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!match) return null;
    const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    if (date.getUTCFullYear() !== +match[1] || date.getUTCMonth() !== +match[2] - 1 || date.getUTCDate() !== +match[3]) return null;
    return date;
  }

  function formatISO(date) {
    if (!date) return '';
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return date.getUTCFullYear() + '-' + month + '-' + day;
  }

  function addDays(date, count) {
    return new Date(date.getTime() + count * DAY);
  }

  function isWeekend(date) {
    const day = date.getUTCDay();
    return day === 0 || day === 6;
  }

  function closedOn(date, blocked) {
    if (!date) return false;
    if (isWeekend(date)) return true;
    if (!blocked) return false;
    return !!blocked[formatISO(date)];
  }

  function snapWeekdayForward(date, blocked) {
    let cursor = date;
    let guard = 0;
    while (cursor && closedOn(cursor, blocked) && guard < 400) {
      cursor = addDays(cursor, 1);
      guard += 1;
    }
    return cursor;
  }

  function snapWeekdayBack(date, blocked) {
    let cursor = date;
    let guard = 0;
    while (cursor && closedOn(cursor, blocked) && guard < 400) {
      cursor = addDays(cursor, -1);
      guard += 1;
    }
    return cursor;
  }

  function countWeekdays(startIso, endIso, blocked) {
    let cursor = parseISO(startIso);
    const end = parseISO(endIso);
    if (!cursor || !end || cursor > end) return 0;
    let count = 0;
    while (cursor <= end) {
      if (!closedOn(cursor, blocked)) count += 1;
      cursor = addDays(cursor, 1);
    }
    return count;
  }

  function formatDays(value) {
    if (!Number.isFinite(value)) return '0';
    const rounded = Math.round(value * 10) / 10;
    return String(rounded);
  }

  function positiveDays(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function shiftISO(iso, calendarDays, blocked) {
    const parsed = parseISO(iso);
    if (!parsed || !calendarDays) return iso || '';
    let cursor = addDays(parsed, calendarDays);
    const dir = calendarDays < 0 ? -1 : 1;
    let guard = 0;
    while (closedOn(cursor, blocked) && guard < 400) {
      cursor = addDays(cursor, dir);
      guard += 1;
    }
    return formatISO(cursor);
  }

  function moveWorkingDays(iso, count, blocked) {
    const parsed = parseISO(iso);
    if (!parsed || !count) return iso || '';
    let cursor = parsed;
    let left = Math.abs(count);
    const dir = count < 0 ? -1 : 1;
    let guard = 0;
    while (left > 0 && guard < 800) {
      cursor = addDays(cursor, dir);
      guard += 1;
      if (!closedOn(cursor, blocked)) left -= 1;
    }
    return formatISO(cursor);
  }

  function spanFrom(startDate, workingDays, blocked) {
    let days = Number(workingDays);
    if (!Number.isFinite(days) || days <= 0) days = 1;
    let cursor = snapWeekdayForward(startDate, blocked);
    const start = cursor;
    let remaining = days;
    let guard = 0;
    while (remaining > 1 && guard < 800) {
      cursor = addDays(cursor, 1);
      guard += 1;
      if (!closedOn(cursor, blocked)) remaining -= 1;
    }
    const fraction = remaining > 1 ? 1 : Math.max(0.35, remaining);
    return { start, end: cursor, endFraction: fraction >= 0.99 ? 1 : fraction };
  }

  function spanEnding(endDate, workingDays, blocked) {
    let days = Number(workingDays);
    if (!Number.isFinite(days) || days <= 0) days = 1;
    let cursor = snapWeekdayBack(endDate, blocked);
    const end = cursor;
    let remaining = days;
    let guard = 0;
    while (remaining > 1 && guard < 800) {
      cursor = addDays(cursor, -1);
      guard += 1;
      if (!closedOn(cursor, blocked)) remaining -= 1;
    }
    return { start: cursor, end, endFraction: 1 };
  }

  function nextStart(endDate, blocked) {
    return snapWeekdayForward(addDays(endDate, 1), blocked);
  }

  function statusLane(status) {
    const name = String(status || '').trim();
    if (/^(closed|done|resolved|cancelled|fixed|all[\s-]*fixed|won't\s*fix)/i.test(name)) return 'closed';
    if (/^(qa|pqa|pending[\s-]*dep|eoa[\s-]*pending|rejected|replied)/i.test(name)) return 'finishing';
    if (/^dev[\s-]*(developing|testing|test|cr|merge|reopened)/i.test(name)) return 'active';
    if (/^(COE\/SEN-Pending|PS-Testing|L2Sup-NeedInfo)$/i.test(name)) return 'active';
    if (/^on[\s-]*hold/i.test(name)) return 'hold';
    return 'queue';
  }

  function planStatusTone(status) {
    const name = String(status || '').trim();
    if (/^(rejected|replied)/i.test(name)) return ' is-bounced';
    if (/^(qa|pqa|pending[\s-]*dep|eoa[\s-]*pending)/i.test(name)) return ' is-qa';
    if (/^(closed|done|resolved|cancelled|fixed|all[\s-]*fixed|won't\s*fix)/i.test(name)) return ' is-closed';
    return '';
  }

  function priorityRank(name) {
    const text = String(name || '').toLowerCase();
    if (/blocker|highest/.test(text)) return 1;
    if (/critical/.test(text)) return 2;
    if (/\bhigh\b|major/.test(text)) return 3;
    if (/medium|normal/.test(text)) return 4;
    if (/\blow\b|minor/.test(text)) return 5;
    if (/lowest|trivial/.test(text)) return 6;
    return 4;
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length || /^unassigned$/i.test(parts[0])) return '';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function tintFor(name) {
    const text = String(name || '');
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return PERSON_TINTS[hash % PERSON_TINTS.length];
  }

  function commitmentColor(label) {
    const key = String(label || '').trim().toLowerCase();
    if (!key) return '#B7B5AE';
    if (COMMITMENT_COLORS[key]) return COMMITMENT_COLORS[key];
    let hash = 2166136261;
    for (let i = 0; i < key.length; i += 1) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
    return EXTRA_COLORS[(hash >>> 0) % EXTRA_COLORS.length];
  }

  function laneColor(lane) {
    return LANE_COLORS[lane] || LANE_COLORS.queue;
  }

  function devWindow(issue) {
    const fields = (issue && issue.fields) || {};
    const rawStatus = fields.status && (fields.status.name || fields.status);
    const status = typeof rawStatus === 'string' ? rawStatus : '';
    const lane = statusLane(status);
    const events = [];
    const histories = (issue && issue.changelog && issue.changelog.histories) || [];
    histories.forEach(history => {
      const day = String((history && history.created) || '').slice(0, 10);
      if (!parseISO(day)) return;
      (history.items || []).forEach(item => {
        if (!item || (item.field !== 'status' && item.fieldId !== 'status')) return;
        events.push({ day, from: item.fromString || '', to: item.toString || '' });
      });
    });
    events.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    let devStarted = '';
    let leftDev = '';
    events.forEach(event => {
      if (statusLane(event.to) === 'active' && !devStarted) devStarted = event.day;
      if (statusLane(event.from) === 'active' && statusLane(event.to) !== 'active') leftDev = event.day;
    });
    if (lane === 'active') leftDev = '';
    return { devStarted, leftDev, lane };
  }

  function resolveHorizon(today, capacityThrough) {
    if (capacityThrough && parseISO(capacityThrough) && capacityThrough >= today) return capacityThrough;
    return formatISO(addDays(parseISO(today), 84));
  }

  function barColor(ticket, colour) {
    if (colour === 'status') return laneColor(ticket.lane);
    return commitmentColor(ticket.commitment);
  }

  let _ticketSearch;
  function ticketSearchApi() {
    if (_ticketSearch !== undefined) return _ticketSearch;
    if (typeof window !== 'undefined' && window.TicketSearch) {
      _ticketSearch = window.TicketSearch;
      return _ticketSearch;
    }
    if (typeof require === 'function') {
      try { _ticketSearch = require('./ticket-search'); } catch (err) { _ticketSearch = null; }
      return _ticketSearch;
    }
    _ticketSearch = null;
    return null;
  }

  function projectKeyOf(ticket) {
    const explicit = String(ticket && (ticket.projectKey || ticket.project) || '').trim().toUpperCase();
    if (explicit) return explicit;
    const match = String(ticket && ticket.key || '').match(/^([A-Z][A-Z0-9]+)-\d+/i);
    return match ? match[1].toUpperCase() : '';
  }

  function scopeLabelOf(ticket) {
    return String(ticket && ticket.commitment || '').trim() || 'No commitment';
  }

  function dayFilterLabel(value, present, empty) {
    const days = Number(value);
    if (present === false || !Number.isFinite(days) || days <= 0) return empty;
    return formatDays(days) + 'd';
  }

  function headerValue(ticket, id) {
    if (!ticket) return '';
    if (id === 'ticket') return String(ticket.key || '');
    if (id === 'type') return String(ticket.type || '').trim() || 'No type';
    if (id === 'prd') return String(ticket.product || '').trim() || 'Unassigned';
    if (id === 'developer') return String(ticket.developer || '').trim() || 'Unassigned';
    if (id === 'qa') {
      const name = String(ticket.assignee || '').trim();
      if (!name || name === String(ticket.developer || '').trim()) return 'None';
      return name;
    }
    if (id === 'scope') return scopeLabelOf(ticket);
    if (id === 'est') return dayFilterLabel(ticket.estimate, ticket.hasEstimate, 'No estimate');
    if (id === 'actual') return dayFilterLabel(ticket.hasActual ? ticket.actual : null, ticket.hasActual, 'No actual');
    if (id === 'status') return String(ticket.status || '').trim() || 'No status';
    return '';
  }

  function headerSelected(filters, id) {
    if (!filters || !Array.isArray(filters[id]) || !filters[id].length) return null;
    return filters[id].map(item => String(item));
  }

  function phaseCardCounts(tickets, opts) {
    const view = opts || {};
    const counts = { QA: 0, 'Rejected / Replied': 0, Closed: 0 };
    (tickets || []).forEach(ticket => {
      const phase = ticket && ticket.phase || 'Other';
      if (!Object.prototype.hasOwnProperty.call(counts, phase)) return;
      if (!matches(ticket, null, view.query, view.projects, view.scopes, view.headerFilters)) return;
      counts[phase] += 1;
    });
    return counts;
  }

  function matches(ticket, phases, query, projects, scopes, filters) {
    if (Array.isArray(phases) && phases.indexOf(ticket.phase || 'Other') === -1) return false;
    if (Array.isArray(projects) && projects.length) {
      const wanted = projects.map(item => String(item || '').trim().toUpperCase());
      if (wanted.indexOf(projectKeyOf(ticket)) === -1) return false;
    }
    if (Array.isArray(scopes) && scopes.length) {
      const wanted = scopes.map(item => String(item || '').trim());
      if (wanted.indexOf(scopeLabelOf(ticket)) === -1) return false;
    }
    const headerIds = ['ticket', 'type', 'prd', 'developer', 'qa', 'scope', 'est', 'actual', 'status'];
    for (let i = 0; i < headerIds.length; i += 1) {
      const selected = headerSelected(filters, headerIds[i]);
      if (selected && selected.indexOf(headerValue(ticket, headerIds[i])) === -1) return false;
    }
    const raw = String(query || '').trim();
    if (!raw) return true;
    const api = ticketSearchApi();
    if (api && api.keyListMatch) {
      const listed = api.keyListMatch(raw, ticket.key);
      if (listed !== null) return listed;
    }
    const needle = api && api.plainSearchText ? api.plainSearchText(raw) : raw.toLowerCase();
    if (!needle) return true;
    const hay = [ticket.key, ticket.summary, ticket.developer, ticket.status].join(' ').toLowerCase();
    return hay.indexOf(needle) !== -1;
  }

  function placeSpan(startDate, workingDays, blocked) {
    const span = spanFrom(startDate, workingDays, blocked);
    return {
      start: formatISO(span.start),
      end: formatISO(span.end),
      endFraction: span.endFraction,
      startDate: span.start,
      endDate: span.end,
    };
  }

  function activeSpan(ticket, todayDate, todayIso, blocked) {
    const estimate = positiveDays(ticket.estimate) || 1;
    const spentFromClock = ticket.devStarted && ticket.devStarted <= todayIso
      ? countWeekdays(ticket.devStarted, todayIso, blocked)
      : 0;
    const spent = Math.max(positiveDays(ticket.actual), spentFromClock);
    const remaining = Math.max(estimate - spent, 0);
    let end = todayDate;
    if (remaining > 0) {
      let left = remaining - 1;
      let guard = 0;
      while (left > 0 && guard < 800) {
        end = addDays(end, 1);
        guard += 1;
        if (!closedOn(end, blocked)) left -= 1;
      }
    }
    const length = remaining > 0 ? estimate : Math.min(Math.max(spent, estimate, 1), estimate + 8);
    const span = spanEnding(end, length, blocked);
    return placeSpan(span.start, length, blocked);
  }

  function movedKeys(keys, fromIndex, insertIndex) {
    if (!Array.isArray(keys) || fromIndex < 0 || fromIndex >= keys.length) return null;
    if (insertIndex === fromIndex || insertIndex === fromIndex + 1) return null;
    if (insertIndex < 0 || insertIndex > keys.length) return null;
    const next = keys.slice();
    const [moved] = next.splice(fromIndex, 1);
    const at = insertIndex > fromIndex ? insertIndex - 1 : insertIndex;
    next.splice(at, 0, moved);
    return next;
  }

  function reorderVisible(previous, visibleBefore, visibleAfter) {
    const before = Array.isArray(visibleBefore) ? visibleBefore : [];
    const after = Array.isArray(visibleAfter) ? visibleAfter : [];
    const moving = new Set(before);
    const prior = Array.isArray(previous) ? previous : [];
    if (!prior.length) return after.slice();
    const queue = after.slice();
    const next = [];
    const seen = new Set();
    prior.forEach(key => {
      const pick = moving.has(key) ? queue.shift() : key;
      if (!pick || seen.has(pick)) return;
      next.push(pick);
      seen.add(pick);
    });
    queue.forEach(key => {
      if (!seen.has(key)) {
        next.push(key);
        seen.add(key);
      }
    });
    return next;
  }

  function planRank(order, key) {
    if (!Array.isArray(order) || !order.length) return 0;
    const index = order.indexOf(key);
    return index === -1 ? 1000000 : index;
  }

  function byBarStart(a, b) {
    const as = a.bar ? a.bar.start : '9999-99-99';
    const bs = b.bar ? b.bar.start : '9999-99-99';
    if (as !== bs) return as < bs ? -1 : 1;
    return String(a.key).localeCompare(String(b.key));
  }

  function sortPlanRows(list, order) {
    const rank = Array.isArray(order) ? order : [];
    if (!rank.length) {
      list.sort(byBarStart);
      return list;
    }
    const index = new Map();
    rank.forEach((key, i) => { if (!index.has(key)) index.set(key, i); });
    const known = [];
    const unknown = [];
    list.forEach(ticket => {
      if (index.has(ticket.key)) known.push(ticket);
      else unknown.push(ticket);
    });
    known.sort((a, b) => index.get(a.key) - index.get(b.key));
    unknown.sort(byBarStart);
    return known.concat(unknown);
  }

  function schedulePerson(tickets, todayIso, horizonIso, overrides, order, blocked) {
    const todayDate = parseISO(todayIso);
    const horizonDate = parseISO(horizonIso);
    const pinned = overrides || {};
    const active = [];
    const finishing = [];
    const queue = [];
    tickets.forEach(ticket => {
      const lane = statusLane(ticket.status);
      const copy = Object.assign({}, ticket, { lane });
      if (lane === 'active') active.push(copy);
      else if (lane === 'finishing') finishing.push(copy);
      else if (lane === 'closed') queue.push(copy);
      else queue.push(copy);
    });
    active.sort((a, b) => {
      const as = a.devStarted || '9999-99-99';
      const bs = b.devStarted || '9999-99-99';
      if (as !== bs) return as < bs ? -1 : 1;
      return String(a.key).localeCompare(String(b.key));
    });
    queue.sort((a, b) => {
      const planned = planRank(order, a.key) - planRank(order, b.key);
      if (planned) return planned;
      const holdA = a.lane === 'hold' ? 1 : 0;
      const holdB = b.lane === 'hold' ? 1 : 0;
      if (holdA !== holdB) return holdA - holdB;
      if (a.lane === 'closed' && b.lane !== 'closed') return 1;
      if (b.lane === 'closed' && a.lane !== 'closed') return -1;
      const rank = priorityRank(a.priority) - priorityRank(b.priority);
      if (rank) return rank;
      return String(a.key).localeCompare(String(b.key));
    });

    const placed = new Map();
    let cursor = todayDate;

    function assign(ticket, span, pinnedStart) {
      placed.set(ticket.key, {
        start: span.start,
        end: span.end,
        endFraction: span.endFraction,
        pinned: !!pinnedStart,
      });
      const after = nextStart(span.endDate, blocked);
      if (after > cursor) cursor = after;
    }

    function placePinned(ticket, length) {
      const pin = pinned[ticket.key];
      if (!pin || !parseISO(pin)) return false;
      assign(ticket, placeSpan(snapWeekdayForward(parseISO(pin), blocked), length, blocked), true);
      return true;
    }

    function placeForward(list) {
      let started = false;
      list.forEach(ticket => {
        const estimate = positiveDays(ticket.estimate);
        const length = estimate || (ticket.lane === 'active' ? 1 : 0);
        if (placePinned(ticket, length || 1)) {
          started = true;
          return;
        }
        if (!started && ticket.lane === 'active') {
          assign(ticket, activeSpan(ticket, todayDate, todayIso, blocked), false);
          started = true;
          return;
        }
        if (!length) return;
        if (formatISO(cursor) > horizonIso) return;
        assign(ticket, placeSpan(cursor, length, blocked), false);
        started = true;
      });
    }

    if (Array.isArray(order) && order.length) {
      const forward = active.concat(queue.filter(ticket => ticket.lane !== 'closed'));
      forward.sort((a, b) => {
        const planned = planRank(order, a.key) - planRank(order, b.key);
        if (planned) return planned;
        const rank = priorityRank(a.priority) - priorityRank(b.priority);
        if (rank) return rank;
        return String(a.key).localeCompare(String(b.key));
      });
      placeForward(forward);
    } else {
      active.forEach((ticket, index) => {
        const length = positiveDays(ticket.estimate) || 1;
        if (placePinned(ticket, length)) return;
        if (index === 0) {
          assign(ticket, activeSpan(ticket, todayDate, todayIso, blocked), false);
          return;
        }
        const start = cursor > horizonDate ? null : cursor;
        if (!start) return;
        assign(ticket, placeSpan(start, length, blocked), false);
      });

      queue.forEach(ticket => {
        if (ticket.lane === 'closed') return;
        const estimate = positiveDays(ticket.estimate);
        if (placePinned(ticket, estimate || 1)) return;
        if (!estimate) return;
        if (formatISO(cursor) > horizonIso) return;
        assign(ticket, placeSpan(cursor, estimate, blocked), false);
      });
    }

    finishing.forEach(ticket => {
      const length = Math.min(positiveDays(ticket.estimate) || positiveDays(ticket.actual) || 3, 15);
      if (placePinned(ticket, length)) return;
      let end = todayDate;
      if (ticket.leftDev && ticket.leftDev <= todayIso && parseISO(ticket.leftDev)) end = parseISO(ticket.leftDev);
      const recent = formatISO(addDays(todayDate, -21));
      if (formatISO(end) < recent) return;
      const span = spanEnding(end, length, blocked);
      placed.set(ticket.key, {
        start: formatISO(span.start),
        end: formatISO(span.end),
        endFraction: 1,
        pinned: false,
      });
    });

    return tickets.map(ticket => {
      const lane = statusLane(ticket.status);
      const bar = placed.get(ticket.key) || null;
      const estimate = positiveDays(ticket.estimate);
      const forward = lane !== 'closed' && lane !== 'finishing';
      const unscheduled = forward && !bar && estimate > 0;
      return Object.assign({}, ticket, {
        lane,
        estimate: estimate || 0,
        hasEstimate: estimate > 0,
        bar,
        forward,
        unscheduled,
      });
    });
  }

  function buildReleasePlan(options) {
    const opts = options || {};
    const today = parseISO(opts.today) ? opts.today : formatISO(new Date());
    const requestedThrough = String(opts.capacityThrough || '');
    const horizonEnd = resolveHorizon(today, requestedThrough);
    const usingReleaseDate = !!(parseISO(requestedThrough) && requestedThrough >= today);
    const horizonLabel = usingReleaseDate
      ? (String(opts.capacityLabel || '').trim() || 'the release date')
      : '84 days ahead, because Feature Freeze and Dev Freeze are missing or already past';
    const zoom = opts.zoom === 'week' || opts.zoom === 'month' ? opts.zoom : 'day';
    const size = SIZE[opts.size] ? opts.size : 'L';
    const colour = opts.colour === 'status' ? 'status' : 'commitment';
    const rows = opts.rows === 'ticket' ? 'ticket' : (opts.rows === 'project' ? 'project' : 'person');
    const phases = Array.isArray(opts.phases) ? opts.phases : null;
    const projects = Array.isArray(opts.projects) ? opts.projects.filter(Boolean) : null;
    const scopes = Array.isArray(opts.scopes) ? opts.scopes.filter(Boolean) : null;
    const query = String(opts.query || '').trim();
    const overrides = opts.overrides && typeof opts.overrides === 'object' ? opts.overrides : {};
    const orderByDeveloper = opts.order && typeof opts.order === 'object' ? opts.order : {};
    const closures = opts.closures && typeof opts.closures === 'object' ? opts.closures : {};
    function blockedFor(name) {
      const raw = String(name || '').trim();
      const key = raw.toLowerCase();
      if (!key || key === 'unassigned') return null;
      if (closures[key]) return closures[key];
      if (closures[raw]) return closures[raw];
      return null;
    }
    const source = Array.isArray(opts.tickets) ? opts.tickets : [];
    const headerFilters = opts.headerFilters && typeof opts.headerFilters === 'object' ? opts.headerFilters : null;
    const visible = source.filter(ticket => matches(ticket, phases, query, projects, scopes, headerFilters));

    const byPerson = new Map();
    visible.forEach(ticket => {
      const name = String(ticket.developer || '').trim() || 'Unassigned';
      if (!byPerson.has(name)) byPerson.set(name, []);
      byPerson.get(name).push(ticket);
    });

    const names = [...byPerson.keys()].sort((a, b) => {
      if (a === 'Unassigned') return 1;
      if (b === 'Unassigned') return -1;
      return a.localeCompare(b);
    });

    const scheduled = [];
    names.forEach(name => {
      const developerOrder = Array.isArray(orderByDeveloper[name]) ? orderByDeveloper[name] : [];
      schedulePerson(byPerson.get(name), today, horizonEnd, overrides, developerOrder, blockedFor(name)).forEach(ticket => {
        scheduled.push(Object.assign({}, ticket, { developer: name }));
      });
    });

    const capacityDays = countWeekdays(today, horizonEnd);
    let rangeStart = addDays(parseISO(today), zoom === 'month' ? -70 : zoom === 'week' ? -35 : -16);
    let rangeEnd = addDays(parseISO(today), zoom === 'month' ? 140 : zoom === 'week' ? 120 : 36);
    function extendEnd(iso, padDays) {
      const date = parseISO(iso);
      if (!date) return;
      const padded = addDays(date, padDays);
      if (padded > rangeEnd) rangeEnd = padded;
    }
    extendEnd(opts.viewThrough, 5);
    extendEnd(horizonEnd, 14);
    scheduled.forEach(ticket => {
      if (!ticket.bar) return;
      const start = parseISO(ticket.bar.start);
      const end = parseISO(ticket.bar.end);
      if (start && addDays(start, -10) < rangeStart) rangeStart = addDays(start, -10);
      if (end && end > rangeEnd) rangeEnd = addDays(end, 2);
    });

    const milestoneByDay = new Map();
    (opts.milestones || []).forEach(item => {
      if (!item || !parseISO(item.date)) return;
      if (!milestoneByDay.has(item.date)) milestoneByDay.set(item.date, item);
    });
    const parked = [];
    milestoneByDay.forEach((mark, iso) => {
      const date = parseISO(iso);
      if (!date || !isWeekend(date)) return;
      const target = formatISO(addDays(date, date.getUTCDay() === 6 ? -1 : 1));
      parked.push([target, mark]);
    });
    parked.forEach(([iso, mark]) => {
      if (!milestoneByDay.has(iso)) milestoneByDay.set(iso, mark);
    });

    const todayDate = parseISO(today);
    const todayMark = todayDate && isWeekend(todayDate) ? formatISO(snapWeekdayForward(todayDate, null)) : today;
    const days = [];
    for (let cursor = rangeStart; cursor <= rangeEnd; cursor = addDays(cursor, 1)) {
      if (isWeekend(cursor)) continue;
      const iso = formatISO(cursor);
      const mark = milestoneByDay.get(iso);
      days.push({
        iso,
        dow: DOW[cursor.getUTCDay()],
        date: cursor.getUTCDate(),
        today: iso === todayMark,
        month: MONTHS[cursor.getUTCMonth()],
        year: cursor.getUTCFullYear(),
        milestone: mark ? { id: mark.id, label: mark.label || mark.id, color: mark.color || '#185FA5' } : null,
      });
    }

    function decorate(ticket) {
      return Object.assign({}, ticket, {
        color: barColor(ticket, colour),
        off: blockedFor(ticket.developer),
      });
    }

    function sum(list, pred) {
      return list.reduce((total, ticket) => total + (pred(ticket) ? ticket.estimate : 0), 0);
    }

    const people = names.map(name => {
      let list = sortPlanRows(
        scheduled.filter(ticket => ticket.developer === name).map(decorate),
        orderByDeveloper[name]
      );
      const load = sum(list, ticket => ticket.forward);
      const unscheduledDays = sum(list, ticket => ticket.unscheduled);
      if (opts.hideUnused) list = list.filter(ticket => ticket.bar);
      return {
        name,
        initials: initials(name),
        tint: tintFor(name),
        load,
        capacity: countWeekdays(today, horizonEnd, blockedFor(name)),
        off: blockedFor(name),
        unscheduledDays,
        tickets: list,
      };
    }).filter(group => group.tickets.length);

    function projectGroups(source) {
      const map = new Map();
      source.forEach(person => {
        person.tickets.forEach(ticket => {
          const key = projectKeyOf(ticket);
          if (!map.has(key)) map.set(key, { projectKey: key, projectName: '', color: '', tickets: [] });
          const group = map.get(key);
          const name = String(ticket.projectName || '').trim();
          if (!group.projectName && name && name.toUpperCase() !== key) group.projectName = name;
          if (!group.color) {
            const color = String(ticket.projectColor || '').trim();
            if (color) group.color = color;
          }
          group.tickets.push(ticket);
        });
      });
      return [...map.values()].sort((a, b) => {
        if (!a.projectKey) return 1;
        if (!b.projectKey) return -1;
        return a.projectKey.localeCompare(b.projectKey);
      }).map(group => {
        group.tickets.sort((a, b) => {
          const aUn = a.developer === 'Unassigned' ? 1 : 0;
          const bUn = b.developer === 'Unassigned' ? 1 : 0;
          if (aUn !== bUn) return aUn - bUn;
          const byDev = String(a.developer).localeCompare(String(b.developer));
          if (byDev) return byDev;
          const byOrder = planRank(orderByDeveloper[a.developer], a.key) - planRank(orderByDeveloper[b.developer], b.key);
          if (byOrder) return byOrder;
          return String(a.key).localeCompare(String(b.key));
        });
        return {
          kind: 'project',
          projectKey: group.projectKey,
          name: group.projectKey ? (group.projectName || group.projectKey) : 'No project',
          color: group.color,
          load: sum(group.tickets, ticket => ticket.forward),
          unscheduledDays: sum(group.tickets, ticket => ticket.unscheduled),
          ticketCount: group.tickets.length,
          tickets: group.tickets,
        };
      });
    }

    let groups;
    if (rows === 'ticket') {
      let flat = people.flatMap(group => group.tickets);
      flat.sort(byBarStart);
      groups = flat.length ? [{
        name: '',
        initials: '',
        tint: '',
        load: sum(flat, ticket => ticket.forward),
        capacity: people.reduce((total, group) => total + group.capacity, 0),
        unscheduledDays: sum(flat, ticket => ticket.unscheduled),
        tickets: flat,
        flat: true,
      }] : [];
    } else if (rows === 'project') {
      groups = projectGroups(people);
    } else {
      groups = people;
    }

    const legendMap = new Map();
    scheduled.forEach(ticket => {
      if (colour === 'status') {
        if (!legendMap.has(ticket.lane)) legendMap.set(ticket.lane, { label: LANE_LABELS[ticket.lane] || ticket.lane, color: laneColor(ticket.lane) });
      } else {
        const label = String(ticket.commitment || '').trim() || 'No commitment';
        if (!legendMap.has(label)) legendMap.set(label, { label, color: commitmentColor(ticket.commitment) });
      }
    });
    const legendOrder = colour === 'status'
      ? ['active', 'queue', 'finishing', 'hold', 'closed']
      : ['Committed', 'Stretch', 'Opportunistic', 'No commitment'];
    const legend = [...legendMap.entries()].sort((a, b) => {
      const ai = legendOrder.indexOf(colour === 'status' ? a[0] : a[1].label);
      const bi = legendOrder.indexOf(colour === 'status' ? b[0] : b[1].label);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      return a[1].label.localeCompare(b[1].label);
    }).map(entry => entry[1]);
    const offLegend = [
      { kind: 'holiday', label: 'Holiday', color: '#C2410C' },
      { kind: 'vacation', label: 'Vacation', color: '#1D4ED8' },
      { kind: 'sick', label: 'Sick', color: '#DC2626' },
      { kind: 'personal', label: 'Personal', color: '#7C3AED' },
      { kind: 'other', label: 'Other', color: '#44403C' },
    ];
    const offUsed = new Set();
    people.forEach(group => {
      if (!group.off) return;
      days.forEach(day => {
        const info = group.off[day.iso];
        if (info) offUsed.add(info.kind);
      });
    });
    offLegend.forEach(item => {
      if (offUsed.has(item.kind)) legend.push({ label: item.label, color: item.color });
    });

    const pxPerDay = SIZE[size][zoom];
    const shown = groups.reduce((total, group) => total + group.tickets.length, 0);
    const sectionLoad = people.reduce((total, group) => total + group.load, 0);
    const sectionCapacity = people.reduce((total, group) => total + group.capacity, 0);
    const sectionOpen = people.reduce((total, group) => total + group.unscheduledDays, 0);

    return {
      today,
      horizonEnd,
      horizonLabel,
      capacityDays,
      zoom,
      size,
      colour,
      rows,
      pxPerDay,
      rowHeight: SIZE[size].row,
      days,
      groups,
      people,
      legend,
      shown,
      total: source.length,
      section: {
        load: sectionLoad,
        capacity: sectionCapacity,
        unscheduledDays: sectionOpen,
      },
    };
  }

  function layoutColumns(columns, freezeThrough) {
    const cols = columns || {};
    const spec = [
      { id: 'name', label: 'Owner / ticket', width: 478 },
      cols.est ? null : { id: 'days', label: 'Days', width: 72 },
      { id: 'prd', label: 'PRD', width: 58, optional: true },
      { id: 'dev', label: 'DEV', width: 58, optional: true },
      { id: 'qa', label: 'QA', width: 44, optional: true, title: 'Assignee when they are not the developer' },
      { id: 'scope', label: 'Scope commitment', lines: ['Scope', 'commitment'], width: 108, optional: true },
      { id: 'est', label: 'Dev estimate', lines: ['Dev', 'estimate'], width: 86, optional: true },
      { id: 'actual', label: 'Dev actual', lines: ['Dev', 'actual'], width: 80, optional: true },
      { id: 'developer', label: 'Developer', width: 108, optional: true },
      { id: 'status', label: 'Status', width: 116, optional: true },
    ].filter(Boolean).filter(col => !col.optional || cols[col.id]);
    const order = spec.map(col => col.id);
    let cut = -1;
    if (freezeThrough === 'all') cut = spec.length - 1;
    else if (freezeThrough && freezeThrough !== 'none') {
      cut = order.indexOf(freezeThrough);
      if (cut < 0) {
        const full = ['name', 'days', 'prd', 'dev', 'qa', 'scope', 'est', 'actual', 'developer', 'status'];
        const wanted = full.indexOf(freezeThrough);
        for (let i = spec.length - 1; i >= 0; i -= 1) {
          if (full.indexOf(spec[i].id) < wanted) { cut = i; break; }
        }
      }
    }
    let left = 0;
    const laid = spec.map((col, index) => {
      const frozen = index <= cut;
      const item = {
        id: col.id,
        label: col.label,
        lines: col.lines || null,
        title: col.title || '',
        width: col.width,
        frozen,
        left,
        lastFrozen: false,
      };
      if (frozen) left += col.width;
      return item;
    });
    const lastFrozen = laid.filter(col => col.frozen).pop();
    if (lastFrozen) lastFrozen.lastFrozen = true;
    const metaWidth = laid.reduce((sum, col) => sum + col.width, 0);
    return { cols: laid, frozenWidth: left, metaWidth };
  }

  function headerBands(days, zoom) {
    const bands = [];
    days.forEach(day => {
      const date = parseISO(day.iso);
      let key;
      let label;
      if (zoom === 'month') {
        key = day.year + '-' + day.month;
        label = day.month + ' ' + day.year;
      } else if (zoom === 'week') {
        const weekday = date.getUTCDay();
        const delta = weekday === 0 ? -6 : 1 - weekday;
        const monday = addDays(date, delta);
        key = formatISO(monday);
        label = MONTHS[monday.getUTCMonth()] + ' ' + monday.getUTCDate();
      } else {
        key = day.year + '-' + day.month;
        label = day.month + ' ' + day.year;
      }
      const last = bands[bands.length - 1];
      if (!last || last.key !== key) bands.push({ key, label, span: 1 });
      else last.span += 1;
    });
    return bands;
  }

  function dayIndex(days, iso) {
    const list = days || [];
    if (!list.length) return 0;
    for (let i = 0; i < list.length; i += 1) {
      const value = typeof list[i] === 'string' ? list[i] : list[i].iso;
      if (value === iso) return i;
    }
    const date = parseISO(iso);
    if (!date) return 0;
    for (let i = 0; i < list.length; i += 1) {
      const value = typeof list[i] === 'string' ? list[i] : list[i].iso;
      const day = parseISO(value);
      if (day && day >= date) return i;
    }
    return list.length - 1;
  }

  function shiftVisibleDay(dayIsos, iso, delta, blocked) {
    const days = [];
    (Array.isArray(dayIsos) ? dayIsos : []).forEach(item => {
      const value = typeof item === 'string' ? item : (item && item.iso);
      if (parseISO(value)) days.push(value);
    });
    if (!days.length || !delta) return iso || '';
    const origin = parseISO(iso) ? iso : '';
    if (!origin) return iso || '';
    if (origin < days[0] || origin > days[days.length - 1]) return moveWorkingDays(origin, delta, blocked);
    const index = days.indexOf(origin);
    if (index < 0) return moveWorkingDays(origin, delta, blocked);
    const next = index + delta;
    if (next < 0) return moveWorkingDays(days[0], next, blocked);
    if (next >= days.length) return moveWorkingDays(days[days.length - 1], next - (days.length - 1), blocked);
    let cursor = parseISO(days[next]);
    const dir = delta < 0 ? -1 : 1;
    let guard = 0;
    while (cursor && closedOn(cursor, blocked) && guard < 400) {
      cursor = addDays(cursor, dir);
      guard += 1;
    }
    return cursor ? formatISO(cursor) : origin;
  }

  function barRuns(days, bar, blocked) {
    const start = parseISO(bar && bar.start);
    const end = parseISO(bar && bar.end);
    if (!start || !end) return [];
    const runs = [];
    let run = null;
    (days || []).forEach((day, index) => {
      const date = parseISO(day.iso);
      if (!date || date < start || date > end || closedOn(date, blocked)) {
        run = null;
        return;
      }
      const fraction = day.iso === bar.end ? (bar.endFraction || 1) : 1;
      if (!run) {
        run = { index, span: 0 };
        runs.push(run);
      }
      run.span += fraction;
    });
    return runs;
  }

  function prettyDay(iso) {
    const date = parseISO(iso);
    if (!date) return iso || '';
    return date.getUTCDate() + ' ' + MONTHS[date.getUTCMonth()] + ' ' + date.getUTCFullYear();
  }

  function capacityHint(plan, scope) {
    const load = formatDays(scope.load);
    const capacity = formatDays(scope.capacity);
    const open = formatDays(scope.unscheduledDays);
    const end = prettyDay(plan.horizonEnd);
    const from = prettyDay(plan.today);
    const why = plan.horizonLabel || 'the release date';
    const lines = [];
    if (scope.name) {
      lines.push(load + ' is ' + scope.name + "'s Dev estimate on tickets that are not closed and not finishing (QA, rejected, or pending deploy).");
      lines.push(capacity + ' is working days from ' + from + ' through ' + end + ' (' + why + '). Weekends, holidays, and booked days off are skipped.');
    } else {
      lines.push(load + ' is the Dev estimate of everyone shown, added together. Closed and finishing tickets (QA, rejected, or pending deploy) are left out.');
      lines.push(capacity + ' is their working days from ' + from + ' through ' + end + ' (' + why + '), added together. Weekends, holidays, and each person\'s days off are skipped.');
    }
    if (scope.load > scope.capacity + 0.01) lines.push('Red means the estimate is higher than those working days.');
    if (scope.unscheduledDays > 0) lines.push(open + ' did not fit on the calendar before ' + end + '.');
    return lines.join('\n');
  }

  function ticketCountHtml(count) {
    const n = Number(count) || 0;
    const label = n === 1 ? '1 ticket' : n + ' tickets';
    return '<span class="plan-ticket-count" title="' + esc(label) + '">' + esc(label) + '</span>';
  }

  function chip(load, capacity, unscheduled, hint) {
    const over = load > capacity + 0.01;
    const title = hint ? ' title="' + esc(hint).replace(/\n/g, '&#10;') + '"' : '';
    const ratio = '<span class="plan-cap' + (over ? ' is-over' : ' is-ok') + '">' + (over ? '▲ ' : '') + esc(formatDays(load)) + '/' + esc(formatDays(capacity)) + 'd</span>';
    let inner = ratio;
    if (unscheduled > 0 && load === unscheduled) {
      inner = '<span class="plan-cap is-open">→ ' + esc(formatDays(unscheduled)) + 'd to distribute</span>';
    } else if (unscheduled > 0) {
      inner += '<span class="plan-cap is-open">→ ' + esc(formatDays(unscheduled)) + 'd</span>';
    }
    return '<span class="plan-caps"' + title + '>' + inner + '</span>';
  }

  function initialsHtml(name) {
    const text = initials(name);
    if (!text) return '';
    return '<span class="plan-init" style="background:' + tintFor(name) + '">' + esc(text) + '</span>';
  }

  function editButton(key, field, label, inner, className, title) {
    const tip = title == null || title === '' ? label : title;
    return '<button type="button" class="plan-edit' + (className ? ' ' + className : '') + '" data-plan-edit="' + esc(field) + '" data-key="' + esc(key) + '" aria-label="' + esc(label) + '" title="' + esc(tip) + '">' + inner + '</button>';
  }

  function daysInput(ticket, field) {
    const actual = field === 'cf_devact';
    const has = actual ? !!ticket.hasActual : !!ticket.hasEstimate;
    const value = actual ? ticket.actual : ticket.estimate;
    const shown = has ? formatDays(value) : '';
    const missing = shown === '' ? ' is-missing' : '';
    const label = (actual ? 'Dev actual' : 'Dev estimate') + ' for ' + ticket.key;
    return '<input class="jw-days plan-days-input' + missing + '" type="number" min="0" max="100000" step="0.5" inputmode="decimal"'
      + ' aria-label="' + esc(label) + '" placeholder="Add" value="' + esc(shown) + '"'
      + ' data-key="' + esc(ticket.key) + '" data-field="' + (actual ? 'cf_devact' : 'cf_devest') + '" data-original="' + esc(shown) + '"'
      + ' onkeydown="JiraWrite.onDaysKey(event)" onblur="JiraWrite.onDaysBlur(event)">';
  }

  function renderReleasePlanBoard(model, view) {
    const plan = model || buildReleasePlan();
    const columns = (view && view.columns) || {};
    const linkBase = String((view && view.linkBase) || '').replace(/\/+$/, '');
    const freezeThrough = (view && view.freezeThrough) || 'all';
    const layout = layoutColumns(columns, freezeThrough);
    const editable = !view || view.editable !== false;
    const px = plan.pxPerDay || 28;
    const rowH = plan.rowHeight || 36;
    const trackW = plan.days.length * px;
    let canvasW = layout.metaWidth + trackW;
    if (!plan.days.length) {
      return '<div class="plan-empty">No release window to draw.</div>';
    }
    if (!plan.shown) {
      const custom = view && view.emptyText ? String(view.emptyText) : '';
      const fallback = plan.total ? 'Nothing matches these filters.' : 'No tickets in this release yet. Sync a market release to fill the plan.';
      return '<div class="plan-empty">' + esc(custom || fallback) + '</div>';
    }

    const bands = headerBands(plan.days, plan.zoom);
    const showDayCells = plan.zoom === 'day';
    const head2 = showDayCells
      ? plan.days.map(day => {
        const cls = 'plan-date' + (day.today ? ' is-today' : '');
        const mark = day.milestone
          ? '<span class="plan-ms" style="color:' + esc(day.milestone.color) + '" title="' + esc(day.milestone.label) + '">' + esc(day.milestone.id) + '</span>'
          : '<span class="plan-ms plan-ms-spacer"></span>';
        return '<div class="' + cls + '" data-iso="' + esc(day.iso) + '" style="width:' + px + 'px">' + mark + '<span class="plan-dow">' + day.dow + '</span><span class="plan-num">' + day.date + '</span></div>';
      }).join('')
      : bands.map(band => {
        return '<div class="plan-band-label" style="width:' + (band.span * px) + 'px">' + esc(band.label) + '</div>';
      }).join('');

    const monthRow = (showDayCells ? bands : headerBands(plan.days, 'month')).map(band => {
      return '<div class="plan-band" style="width:' + (band.span * px) + 'px">' + esc(band.label) + '</div>';
    }).join('');

    const shades = plan.days.map((day, index) => {
      if (!day.today && !day.milestone) return '';
      const cls = 'plan-shade' + (day.today ? ' is-today' : '') + (day.milestone ? ' is-milestone' : '');
      const color = day.milestone ? day.milestone.color : '';
      const style = 'left:' + (index * px) + 'px;width:' + px + 'px' + (color ? ';--plan-mark:' + color : '');
      return '<div class="' + cls + '" style="' + style + '"></div>';
    }).join('');

    const todayIndex = plan.days.findIndex(day => day.today);
    const ignoreW = 32;
    const ignoreLeft = layout.frozenWidth;
    if (layout.frozenWidth > 0) {
      layout.cols.forEach(col => { col.lastFrozen = false; });
      layout.frozenWidth += ignoreW;
    }
    layout.metaWidth += ignoreW;
    canvasW = layout.metaWidth + trackW;
    const todayX = layout.metaWidth + Math.max(todayIndex, 0) * px;

    function ignoreButton(ticket) {
      if (view && view.ignoredOnly) {
        const label = 'Restore ' + ticket.key;
        return '<button type="button" class="plan-ignore" data-plan-restore="1" data-key="' + esc(ticket.key) + '" aria-label="' + esc(label) + '" title="' + esc(label + ' to the plan.') + '">'
          + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
          + '</button>';
      }
      const label = 'Ignore ' + ticket.key;
      return '<button type="button" class="plan-ignore" data-key="' + esc(ticket.key) + '" aria-label="' + esc(label) + '" title="' + esc(label + '. It leaves this plan until you restore it.') + '">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
        + '</button>';
    }

    function ignoreCell(ticket) {
      const frozen = ignoreLeft > 0;
      const cls = 'plan-cell plan-ignore-cell'
        + (ticket ? '' : ' plan-h')
        + (frozen ? ' is-frozen is-frozen-end' : '');
      const left = frozen ? 'left:' + ignoreLeft + 'px;' : '';
      return '<div class="' + cls + '" style="width:' + ignoreW + 'px;' + left + '">' + (ticket ? ignoreButton(ticket) : '') + '</div>';
    }

    function cellOpen(col, head) {
      const cls = 'plan-cell'
        + (head ? ' plan-h' : '')
        + (col.frozen ? ' is-frozen' : '')
        + (col.lastFrozen ? ' is-frozen-end' : '');
      const title = !head && col.title ? '' : (col.title ? ' title="' + esc(col.title) + '"' : '');
      const headTitle = head && col.title ? ' title="' + esc(col.title) + '"' : title;
      return '<div class="' + cls + '" style="width:' + col.width + 'px;' + (col.frozen ? 'left:' + col.left + 'px;' : '') + '"' + (head ? headTitle : '') + '>';
    }

    function ticketCell(ticket, col) {
      const daysLabel = ticket.hasEstimate ? formatDays(ticket.estimate) + 'd' : '–';
      if (col.id === 'name') {
        const href = linkBase ? linkBase + '/browse/' + encodeURIComponent(ticket.key) : '';
        const key = href
          ? '<a class="plan-key" href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(ticket.key) + '</a>'
          : '<span class="plan-key">' + esc(ticket.key) + '</span>';
        const summaryText = ticket.summary || '';
        const summary = editable
          ? editButton(ticket.key, 'summary', 'Edit summary for ' + ticket.key, esc(summaryText || 'Add summary'), 'plan-sum', summaryText)
          : '<span class="plan-sum" title="' + esc(summaryText) + '">' + esc(summaryText) + '</span>';
        const grip = editable
          ? '<button type="button" class="plan-row-grip" draggable="false" data-key="' + esc(ticket.key) + '" aria-label="' + esc('Move ' + ticket.key + ' up or down') + '" title="Drag to move this ticket up or down. Arrow keys move it one row."></button>'
          : '';
        const kind = String(ticket.type || '').toLowerCase();
        const typeIcon = kind === 'epic'
          ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>'
          : (kind === 'enhancement'
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>'
            : '');
        const typeMark = typeIcon
          ? '<span class="plan-type ' + (kind === 'epic' ? 'type-epic' : 'type-enh') + '" title="' + esc(kind === 'epic' ? 'Epic' : 'Enhancement') + '" aria-label="' + esc(kind === 'epic' ? 'Epic' : 'Enhancement') + '">' + typeIcon + '</span>'
          : '';
        const actions = view && typeof view.ticketActions === 'function' ? String(view.ticketActions(ticket) || '') : '';
        return '<div class="plan-name-cell">' + grip + typeMark + actions + key + summary + '</div>';
      }
      if (col.id === 'days') {
        if (editable && !columns.est) return daysInput(ticket);
        return '<span class="plan-days">' + esc(daysLabel) + '</span>';
      }
      if (col.id === 'prd') {
        const inner = initialsHtml(ticket.product) || '<span class="plan-init plan-init-empty">+</span>';
        return editable ? editButton(ticket.key, 'cf_product', 'Edit product for ' + ticket.key, inner, 'plan-who-btn') : inner;
      }
      if (col.id === 'dev') {
        const inner = initialsHtml(ticket.developer) || '<span class="plan-init plan-init-empty">+</span>';
        return editable ? editButton(ticket.key, 'cf_dev', 'Edit developer for ' + ticket.key, inner, 'plan-who-btn') : inner;
      }
      if (col.id === 'qa') {
        const qa = ticket.assignee && ticket.assignee !== ticket.developer ? ticket.assignee : '';
        const inner = initialsHtml(qa) || '<span class="plan-init plan-init-empty">+</span>';
        return editable ? editButton(ticket.key, 'assignee', 'Edit assignee for ' + ticket.key, inner, 'plan-who-btn') : inner;
      }
      if (col.id === 'scope') {
        const label = String(ticket.commitment || '').trim();
        const text = label || '–';
        return editable
          ? editButton(ticket.key, 'cf_scope', 'Edit scope commitment for ' + ticket.key, esc(text), 'plan-field-btn', label)
          : '<span class="plan-scope" title="' + esc(label) + '">' + esc(text) + '</span>';
      }
      if (col.id === 'est') {
        return editable ? daysInput(ticket) : '<span class="plan-est">' + esc(daysLabel) + '</span>';
      }
      if (col.id === 'actual') {
        const shown = ticket.hasActual ? formatDays(ticket.actual) + 'd' : '–';
        return editable ? daysInput(ticket, 'cf_devact') : '<span class="plan-est">' + esc(shown) + '</span>';
      }
      if (col.id === 'developer') {
        const name = ticket.developer || 'Unassigned';
        return editable
          ? editButton(ticket.key, 'cf_dev', 'Edit developer for ' + ticket.key, esc(name), 'plan-field-btn', name)
          : '<span class="plan-dev" title="' + esc(name) + '">' + esc(name) + '</span>';
      }
      if (col.id === 'status') {
        const status = ticket.status || '';
        const text = status || '–';
        const tone = planStatusTone(ticket.status);
        return editable
          ? editButton(ticket.key, 'status', 'Edit status for ' + ticket.key, esc(text), 'plan-field-btn' + tone, status)
          : '<span class="plan-status' + tone + '" title="' + esc(status) + '">' + esc(text) + '</span>';
      }
      return '';
    }

    function cells(ticket) {
      return layout.cols.map(col => cellOpen(col, false) + ticketCell(ticket, col) + '</div>').join('');
    }

    function offHtml(off) {
      if (!off) return '';
      const letters = { holiday: 'H', vacation: 'V', sick: 'S', personal: 'P', other: 'O' };
      let html = '';
      plan.days.forEach((day, index) => {
        const info = off[day.iso];
        if (!info) return;
        const kind = letters[info.kind] ? info.kind : 'other';
        const mark = px >= 16
          ? '<span title="' + esc(info.label || letters[kind]) + '">' + letters[kind] + '</span>'
          : '';
        html += '<div class="plan-off is-' + kind + '" style="left:' + (index * px) + 'px;width:' + px + 'px">' + mark + '</div>';
      });
      return html;
    }

    function barHtml(ticket) {
      if (!ticket.bar) return '';
      const runs = barRuns(plan.days, ticket.bar, ticket.off);
      if (!runs.length) return '';
      const label = ticket.key + ', ' + ticket.bar.start + ' to ' + ticket.bar.end + (ticket.bar.pinned ? ', pinned' : '');
      const tip = esc(label + '. Drag to pin the start. Double-click to reset.');
      const many = runs.length > 1;
      const boxes = runs.map(run => {
        const left = run.index * px;
        const width = Math.max(px * 0.45, run.span * px - 3);
        return { left, width, right: left + width };
      });
      let html = boxes.map((box, index) => {
        const primary = index === 0;
        const edge = !many ? '' : (index === 0 ? ' is-cont-start' : (index === boxes.length - 1 ? ' is-cont-end' : ' is-cont-mid'));
        return '<div class="plan-bar' + (ticket.bar.pinned ? ' is-pin' : '') + edge + '"'
          + (primary ? ' role="slider" tabindex="0" aria-label="' + esc(label) + '" aria-valuetext="' + esc(ticket.bar.start + ' to ' + ticket.bar.end) + '"' : ' aria-hidden="true"')
          + ' data-key="' + esc(ticket.key) + '" data-start="' + esc(ticket.bar.start) + '" data-px="' + px + '" data-lane="' + esc(ticket.lane) + '"'
          + ' style="left:' + box.left + 'px;width:' + box.width + 'px;background:' + esc(ticket.color) + '" title="' + tip + '"></div>';
      }).join('');
      for (let i = 0; i < boxes.length - 1; i += 1) {
        const width = boxes[i + 1].left - boxes[i].right;
        if (width < 4) continue;
        html += '<div class="plan-bar-bridge" aria-hidden="true" data-key="' + esc(ticket.key) + '" style="left:' + boxes[i].right + 'px;width:' + width + 'px;--bridge:' + esc(ticket.color) + '"></div>';
      }
      return html;
    }

    function row(ticket) {
      return '<div class="plan-line' + planStatusTone(ticket.status) + '" data-key="' + esc(ticket.key) + '" data-dev="' + esc(ticket.developer || '') + '" style="height:' + rowH + 'px">'
        + cells(ticket)
        + ignoreCell(ticket)
        + '<div class="plan-track" style="width:' + trackW + 'px">' + offHtml(ticket.off) + barHtml(ticket) + '</div></div>';
    }

    function spanCells(inner) {
      if (layout.frozenWidth > 0) {
        const rest = layout.metaWidth - layout.frozenWidth;
        return '<div class="plan-cell plan-group-cell is-frozen is-frozen-end" style="width:' + layout.frozenWidth + 'px;left:0">' + inner + '</div>'
          + (rest > 0 ? '<div class="plan-cell" style="width:' + rest + 'px"></div>' : '');
      }
      return '<div class="plan-cell plan-group-cell" style="width:' + layout.metaWidth + 'px">' + inner + '</div>';
    }

    function headerFilterButton(filterId, colId, label, chosen) {
      const on = chosen && chosen.length;
      return '<button type="button" class="plan-h-filter' + (on ? ' has-filter' : '') + '" data-plan-filter="' + esc(filterId) + '" data-plan-col="' + esc(colId) + '" aria-label="' + esc('Filter ' + label) + '" title="' + esc('Filter ' + label) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><polygon points="4 5 20 5 14 13 14 19 10 21 10 13 4 5"/></svg></button>';
    }

    const headCells = layout.cols.map(col => {
      const text = '<span class="plan-h-label">' + (Array.isArray(col.lines) ? col.lines.map(esc).join('<br>') : esc(col.label)) + '</span>';
      const filterId = { name: 'ticket', prd: 'prd', dev: 'developer', qa: 'qa', scope: 'scope', est: 'est', days: 'est', actual: 'actual', developer: 'developer', status: 'status' }[col.id];
      const chosenFor = id => (id && view && view.headerFilters && Array.isArray(view.headerFilters[id]) ? view.headerFilters[id] : []);
      const filter = filterId ? headerFilterButton(filterId, col.id, col.label, chosenFor(filterId)) : '';
      const typeFilter = col.id === 'name' ? headerFilterButton('type', 'type', 'issue type', chosenFor('type')) : '';
      const label = '<span class="plan-h-wrap">' + typeFilter + text + filter + '</span>';
      return cellOpen(col, true) + label + '</div>';
    }).join('') + ignoreCell(null);
    const sectionHtml = '<span class="plan-section-label">Development</span>'
      + ticketCountHtml(plan.shown)
      + chip(plan.section.load, plan.section.capacity, plan.section.unscheduledDays, capacityHint(plan, plan.section));
    const collapsed = new Set((Array.isArray(view && view.collapsed) ? view.collapsed : []).map(item => String(item == null ? '' : item).trim()));

    function projectChip(group) {
      const loadText = formatDays(group.load);
      const openText = formatDays(group.unscheduledDays);
      const lines = [loadText + ' is the Dev estimate on this project that is not closed and not finishing (QA, rejected, or pending deploy).'];
      if (group.unscheduledDays > 0) lines.push(openText + ' did not fit on the calendar before ' + prettyDay(plan.horizonEnd) + '.');
      const title = ' title="' + esc(lines.join('\n')).replace(/\n/g, '&#10;') + '"';
      let inner = '<span class="plan-cap is-open">' + esc(loadText) + 'd</span>';
      if (group.unscheduledDays > 0 && group.load === group.unscheduledDays) {
        inner = '<span class="plan-cap is-open">→ ' + esc(openText) + 'd to distribute</span>';
      } else if (group.unscheduledDays > 0) {
        inner += '<span class="plan-cap is-open">→ ' + esc(openText) + 'd</span>';
      }
      return '<span class="plan-caps"' + title + '>' + inner + '</span>';
    }

    function projectHead(group, open) {
      const title = group.projectKey || 'No project';
      const extraName = group.name && group.name !== title ? group.name : '';
      const label = (open ? 'Collapse ' : 'Expand ') + title + (extraName ? ' ' + extraName : '');
      const dot = group.color ? '<span class="plan-project-dot" style="background:' + esc(group.color) + '"></span>' : '';
      const name = extraName ? '<span class="plan-project-name">' + esc(extraName) + '</span>' : '';
      const count = group.ticketCount || group.tickets.length;
      const countLabel = count === 1 ? '1 ticket' : count + ' tickets';
      const button = '<button type="button" class="plan-group-toggle" data-project="' + esc(group.projectKey || '') + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="' + esc(label) + '">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg></button>';
      return '<span class="plan-project-head">' + button + dot + '<span class="plan-person">' + esc(title) + '</span>' + name
        + '<span class="plan-project-count" title="' + esc(countLabel) + '">' + count + '</span>' + projectChip(group) + '</span>';
    }

    let body = '<div class="plan-line plan-section" style="height:' + Math.max(32, rowH - 4) + 'px">'
      + spanCells(sectionHtml)
      + '<div class="plan-track" style="width:' + trackW + 'px"></div></div>';

    plan.groups.forEach(group => {
      if (group.kind === 'project') {
        const open = !collapsed.has(group.projectKey || '');
        body += '<div class="plan-line plan-group plan-project" style="height:' + rowH + 'px">'
          + spanCells(projectHead(group, open))
          + '<div class="plan-track" style="width:' + trackW + 'px"></div></div>';
        if (open) group.tickets.forEach(ticket => { body += row(ticket); });
        return;
      }
      if (!group.flat && group.name) {
        body += '<div class="plan-line plan-group" style="height:' + rowH + 'px">'
          + spanCells('<span class="plan-person">' + esc(group.name) + '</span>' + ticketCountHtml(group.tickets.length) + chip(group.load, group.capacity, group.unscheduledDays, capacityHint(plan, group)))
          + '<div class="plan-track" style="width:' + trackW + 'px">' + offHtml(group.off) + '</div></div>';
      }
      group.tickets.forEach(ticket => { body += row(ticket); });
    });

    return '<div class="plan-canvas" style="width:' + canvasW + 'px" data-today-x="' + todayX + '" data-days="' + esc(plan.days.map(day => day.iso).join(',')) + '">'
      + '<div class="plan-shades" style="left:' + layout.metaWidth + 'px;width:' + trackW + 'px">' + shades + '</div>'
      + '<div class="plan-head">'
      + headCells
      + '<div class="plan-timehead" style="width:' + trackW + 'px"><div class="plan-months">' + monthRow + '</div><div class="plan-dates">' + head2 + '</div></div>'
      + '</div>' + body + '</div>';
  }

  function cleanTicketKey(value) {
    const key = String(value || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key) || key.length > 40) return '';
    return key;
  }

  function cloneBuckets(source) {
    const out = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
    Object.keys(source).forEach(release => {
      const bucket = source[release];
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return;
      const next = {};
      Object.keys(bucket).forEach(key => {
        const value = bucket[key];
        next[key] = Array.isArray(value) ? value.slice() : value;
      });
      out[release] = next;
    });
    return out;
  }

  function bucketFor(map, release) {
    if (!map[release] || typeof map[release] !== 'object' || Array.isArray(map[release])) map[release] = {};
    return map[release];
  }

  function matchingKey(bucket, key) {
    if (Object.prototype.hasOwnProperty.call(bucket, key)) return key;
    const lower = key.toLowerCase();
    return Object.keys(bucket).find(item => String(item).toLowerCase() === lower) || '';
  }

  function mergePinBucket(bucket, patch, stats) {
    Object.keys(patch).forEach(raw => {
      const key = cleanTicketKey(raw);
      if (!key) { stats.skipped += 1; return; }
      const existing = matchingKey(bucket, key);
      const value = patch[raw];
      if (value == null || value === '') {
        if (existing) {
          delete bucket[existing];
          stats.clearedPins += 1;
        }
        return;
      }
      const iso = String(value).trim();
      if (!parseISO(iso)) { stats.skipped += 1; return; }
      if (existing && existing !== key) delete bucket[existing];
      bucket[key] = iso;
      stats.pins += 1;
    });
  }

  function mergeOrderBucket(bucket, patch, stats) {
    Object.keys(patch).forEach(rawName => {
      const name = String(rawName || '').trim();
      if (!name || name.length > 120) { stats.skipped += 1; return; }
      const existing = matchingKey(bucket, name);
      const value = patch[rawName];
      if (value == null || (Array.isArray(value) && !value.length)) {
        if (existing) {
          delete bucket[existing];
          stats.clearedOrders += 1;
        }
        return;
      }
      if (!Array.isArray(value)) { stats.skipped += 1; return; }
      const keys = [];
      value.forEach(item => {
        const key = cleanTicketKey(item);
        if (!key || keys.includes(key) || keys.length >= 500) return;
        keys.push(key);
      });
      if (!keys.length) { stats.skipped += 1; return; }
      if (existing && existing !== name) delete bucket[existing];
      bucket[name] = keys;
      stats.orders += 1;
    });
  }

  function viewPatchFrom(patch, stats) {
    const out = {};
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      stats.skipped += 1;
      return out;
    }
    ['rows', 'zoom', 'size', 'colour', 'freeze', 'hideUnused'].forEach(key => {
      if (!Object.prototype.hasOwnProperty.call(patch, key)) return;
      out[key] = patch[key];
      stats.view.push(key);
    });
    ['phases', 'projects', 'scopes'].forEach(key => {
      if (!Object.prototype.hasOwnProperty.call(patch, key)) return;
      if (!Array.isArray(patch[key])) { stats.skipped += 1; return; }
      out[key] = patch[key].map(item => String(item == null ? '' : item).trim()).filter(Boolean);
      stats.view.push(key);
    });
    if (Object.prototype.hasOwnProperty.call(patch, 'cols')) {
      if (!patch.cols || typeof patch.cols !== 'object' || Array.isArray(patch.cols)) stats.skipped += 1;
      else {
        const cols = {};
        Object.keys(patch.cols).forEach(id => { cols[id] = !!patch.cols[id]; });
        out.cols = cols;
        stats.view.push('cols');
      }
    }
    return out;
  }

  function transferJobs(file, fallbackRelease) {
    const jobs = [];
    if (file.releases && typeof file.releases === 'object' && !Array.isArray(file.releases)) {
      Object.keys(file.releases).forEach(name => {
        const body = file.releases[name];
        const release = String(name || '').trim();
        if (!release || release.length > 200 || !body || typeof body !== 'object' || Array.isArray(body)) return;
        jobs.push({ release, body });
      });
    }
    if (file.pins != null || file.order != null || Object.prototype.hasOwnProperty.call(file, 'ignored')) {
      const named = file.release == null ? '' : String(file.release).trim();
      const release = named || String(fallbackRelease || '').trim();
      jobs.push({ release, body: file });
    }
    return jobs;
  }

  function cloneKeyLists(source) {
    const out = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
    Object.keys(source).forEach(release => {
      if (!Array.isArray(source[release])) return;
      out[release] = source[release].slice();
    });
    return out;
  }

  function cleanKeyList(values) {
    const keys = [];
    (Array.isArray(values) ? values : []).forEach(item => {
      const key = cleanTicketKey(item);
      if (!key || keys.includes(key) || keys.length >= 500) return;
      keys.push(key);
    });
    return keys;
  }

  function mergePlanTransfer(current, file, fallbackRelease) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) {
      return { ok: false, error: 'The file needs to be a JSON object.' };
    }
    if (file.kind != null && file.kind !== '' && file.kind !== 'jira-dashboard.release-plan') {
      return { ok: false, error: 'This file is not a release plan export.' };
    }
    const source = current && typeof current === 'object' ? current : {};
    const pins = cloneBuckets(source.pins);
    const order = cloneBuckets(source.order);
    const stats = { pins: 0, clearedPins: 0, orders: 0, clearedOrders: 0, ignored: 0, clearedIgnored: 0, view: [], skipped: 0 };
    const jobs = transferJobs(file, fallbackRelease);
    const hasView = Object.prototype.hasOwnProperty.call(file, 'view');
    if (!jobs.length && !hasView) {
      return { ok: false, error: 'The file has no pins, ticket order, ignored tickets, or view to merge.' };
    }
    const ignored = cloneKeyLists(source.ignored);
    jobs.forEach(job => {
      if (!job.release) { stats.skipped += 1; return; }
      if (job.body.pins != null) {
        if (typeof job.body.pins !== 'object' || Array.isArray(job.body.pins)) stats.skipped += 1;
        else if (Object.keys(job.body.pins).length) mergePinBucket(bucketFor(pins, job.release), job.body.pins, stats);
      }
      if (job.body.order != null) {
        if (typeof job.body.order !== 'object' || Array.isArray(job.body.order)) stats.skipped += 1;
        else if (Object.keys(job.body.order).length) mergeOrderBucket(bucketFor(order, job.release), job.body.order, stats);
      }
      if (Object.prototype.hasOwnProperty.call(job.body, 'ignored')) {
        const value = job.body.ignored;
        if (value == null) {
          if (ignored[job.release]) {
            delete ignored[job.release];
            stats.clearedIgnored += 1;
          }
        } else if (!Array.isArray(value)) stats.skipped += 1;
        else {
          const keys = cleanKeyList(value);
          if (keys.length) {
            ignored[job.release] = keys;
            stats.ignored += keys.length;
          } else if (ignored[job.release]) {
            delete ignored[job.release];
            stats.clearedIgnored += 1;
          }
        }
      }
    });
    [pins, order].forEach(map => {
      Object.keys(map).forEach(release => {
        if (!map[release] || !Object.keys(map[release]).length) delete map[release];
      });
    });
    const viewPatch = hasView ? viewPatchFrom(file.view, stats) : {};
    return { ok: true, pins, order, ignored, viewPatch, stats };
  }

  return {
    esc,
    parseISO,
    formatISO,
    addDays,
    countWeekdays,
    shiftISO,
    shiftVisibleDay,
    moveWorkingDays,
    statusLane,
    initials,
    commitmentColor,
    headerValue,
    devWindow,
    movedKeys,
    reorderVisible,
    buildReleasePlan,
    renderReleasePlanBoard,
    layoutColumns,
    phaseCardCounts,
    mergePlanTransfer,
    formatDays,
  };
});
