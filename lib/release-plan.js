/**
 * Release-plan schedule: working-day bars from dev estimates.
 * Browser: window.ReleasePlan. Node: module.exports.
 *
 * Active work sits across today. Further tickets pack after it until the
 * horizon (feature freeze when that date is still ahead). The rest is
 * unscheduled load ("to distribute"). A pinned start replaces the auto date.
 * Every status gets a bar when it has effort. Dev-CR / Merge and every later
 * stage use Dev actual when that value is set. Earlier stages use Dev estimate.
 * Closed and finishing work keeps its own dates and does not push the queue.
 * A per-developer order packs that person's forward work in that sequence,
 * so the bars move when the list does. The person view lists that order.
 * Project rows regroup those tickets under each Jira project. A collapsed
 * project hides its ticket rows. Scheduling stays with each developer.
 * The grid shows weekdays only. It runs back through the earliest bar and
 * forward through General Availability (else past Feature Freeze), so a bar
 * can move earlier than the first column and work past Feature Freeze stays
 * on the calendar. Holidays and full days off stay on that grid and split the
 * bar. A booking under 8 hours leaves the rest of that day open and the bar
 * grows by the missing fraction. 8 hours is a full day.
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

  const FULL_DAY_HOURS = 8;

  function offHours(date, blocked) {
    if (!date || !blocked) return 0;
    const info = blocked[formatISO(date)];
    if (!info) return 0;
    const hours = Number(info.hours);
    if (!Number.isFinite(hours) || hours >= FULL_DAY_HOURS) return FULL_DAY_HOURS;
    if (hours <= 0) return 0;
    return hours;
  }

  // Share of a weekday still open. A missing hours value is a full day off.
  function dayCredit(date, blocked) {
    if (!date || isWeekend(date)) return 0;
    return (FULL_DAY_HOURS - offHours(date, blocked)) / FULL_DAY_HOURS;
  }

  function closedOn(date, blocked) {
    if (!date) return false;
    if (isWeekend(date)) return true;
    return offHours(date, blocked) >= FULL_DAY_HOURS - 1e-9;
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
      count += dayCredit(cursor, blocked);
      cursor = addDays(cursor, 1);
    }
    return Math.round(count * 10000) / 10000;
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
    let fraction = 1;
    while (cursor && guard < 800) {
      const credit = dayCredit(cursor, blocked);
      if (credit <= 0) {
        cursor = addDays(cursor, 1);
        guard += 1;
        continue;
      }
      if (remaining <= credit + 1e-9) {
        if (credit >= 0.99) fraction = remaining >= 0.99 ? 1 : Math.max(0.35, remaining);
        else fraction = Math.max(0.12, Math.min(credit, remaining));
        break;
      }
      remaining -= credit;
      cursor = addDays(cursor, 1);
      guard += 1;
    }
    return { start, end: cursor, endFraction: fraction >= 0.99 ? 1 : fraction };
  }

  function spanEnding(endDate, workingDays, blocked) {
    let days = Number(workingDays);
    if (!Number.isFinite(days) || days <= 0) days = 1;
    let cursor = snapWeekdayBack(endDate, blocked);
    const end = cursor;
    let remaining = days;
    const endCredit = dayCredit(end, blocked);
    remaining -= endCredit > 0 ? endCredit : 1;
    let guard = 0;
    while (remaining > 1e-9 && guard < 800) {
      cursor = addDays(cursor, -1);
      guard += 1;
      const credit = dayCredit(cursor, blocked);
      if (credit <= 0) continue;
      if (remaining <= credit + 1e-9) break;
      remaining -= credit;
    }
    return { start: cursor, end, endFraction: 1 };
  }

  function nextStart(endDate, blocked) {
    return snapWeekdayForward(addDays(endDate, 1), blocked);
  }

  // Dev-CR / Merge and everything after it. Earlier dev work, and Creating
  // (including PQA/EOA-Creating), stays on the dev estimate.
  function usesActualEffort(status) {
    const name = String(status || '').trim();
    if (!name || /creating/i.test(name)) return false;
    if (/^dev[\s-]*(cr|merge)/i.test(name)) return true;
    if (/deploy/i.test(name)) return true;
    if (/^(pqa|qa)([\s-]|$)/i.test(name)) return true;
    if (/^(rejected|replied)/i.test(name)) return true;
    if (/^(closed|done|resolved|cancelled|fixed|all[\s-]*fixed|won't\s*fix)/i.test(name)) return true;
    if (/^(eoa[\s-]*pending|pending[\s-]*dep)/i.test(name)) return true;
    return false;
  }

  function timelineOf(ticket) {
    const estimate = positiveDays(ticket && ticket.estimate);
    const actualNumber = Number(ticket && ticket.actual);
    const actualSet = !!(ticket && (
      ticket.hasActual
      || (ticket.actual != null && ticket.actual !== '' && Number.isFinite(actualNumber))
    ));
    if (usesActualEffort(ticket && ticket.status) && actualSet && Number.isFinite(actualNumber) && actualNumber >= 0) {
      return { days: actualNumber > 0 ? actualNumber : 0, source: 'actual' };
    }
    return { days: estimate, source: 'estimate' };
  }

  function recordedDays(ticket, field, presentFlag) {
    if (!ticket) return null;
    if (presentFlag && ticket[presentFlag] === false) return null;
    const raw = ticket[field];
    if (raw == null || raw === '') return null;
    const number = Number(raw);
    if (!Number.isFinite(number) || number < 0) return null;
    return number;
  }

  // Not yet Dev-CR / Merge, and the estimate window already ended.
  // The window starts at the earlier of when dev started and a pinned start.
  function isBehindSchedule(ticket, todayIso, blocked, pin) {
    if (!ticket || usesActualEffort(ticket.status)) return false;
    const estimate = positiveDays(ticket.estimate);
    const today = String(todayIso || '');
    if (!estimate || !parseISO(today)) return false;
    const anchors = [];
    const started = String(ticket.devStarted || '');
    if (started && started <= today && parseISO(started)) anchors.push(started);
    const pinned = String(pin || '');
    if (pinned && pinned <= today && parseISO(pinned)) anchors.push(pinned);
    if (!anchors.length) return false;
    anchors.sort();
    const span = spanFrom(parseISO(anchors[0]), estimate, blocked);
    return formatISO(span.end) < today;
  }

  // Dev-CR / Merge or later, and dev actual is higher than the estimate.
  function isOverEstimate(ticket) {
    if (!ticket || !usesActualEffort(ticket.status)) return false;
    const actual = recordedDays(ticket, 'actual', 'hasActual');
    const estimate = recordedDays(ticket, 'estimate', 'hasEstimate');
    if (actual == null || estimate == null) return false;
    return actual > estimate;
  }

  function matchesWatch(ticket, watch, todayIso, blocked, pin) {
    const mode = watch && typeof watch === 'object' ? watch : {};
    const behind = !!mode.behind;
    const over = !!mode.over;
    if (!behind && !over) return true;
    if (behind && isBehindSchedule(ticket, todayIso, blocked, pin)) return true;
    if (over && isOverEstimate(ticket)) return true;
    return false;
  }

  function workingStart(iso, blocked) {
    const parsed = parseISO(iso);
    if (!parsed) return '';
    return formatISO(snapWeekdayForward(parsed, blocked));
  }

  function workingEnd(iso, blocked) {
    const parsed = parseISO(iso);
    if (!parsed) return '';
    return formatISO(snapWeekdayBack(parsed, blocked));
  }

  function startForEnd(endIso, workingDays, blocked) {
    const end = parseISO(workingEnd(endIso, blocked));
    if (!end) return '';
    const days = positiveDays(workingDays) || 1;
    return formatISO(spanEnding(end, days, blocked).start);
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
    const estimate = positiveDays(ticket.timelineDays) || positiveDays(ticket.estimate) || 1;
    const spentFromClock = ticket.devStarted && ticket.devStarted <= todayIso
      ? countWeekdays(ticket.devStarted, todayIso, blocked)
      : 0;
    const spent = Math.max(positiveDays(ticket.actual), spentFromClock);
    const remaining = Math.max(estimate - spent, 0);
    let end = todayDate;
    if (remaining > 0) {
      const todayCredit = dayCredit(todayDate, blocked);
      let left = remaining - (todayCredit > 0 ? todayCredit : 1);
      let guard = 0;
      while (left > 1e-9 && guard < 800) {
        end = addDays(end, 1);
        guard += 1;
        const credit = dayCredit(end, blocked);
        if (credit <= 0) continue;
        if (left <= credit + 1e-9) break;
        left -= credit;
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

  function barRank(ticket, field) {
    return ticket && ticket.bar && ticket.bar[field] ? ticket.bar[field] : '9999-99-99';
  }

  function compareDates(a, b) {
    const as = barRank(a, 'start');
    const bs = barRank(b, 'start');
    if (as !== bs) return as < bs ? -1 : 1;
    const ae = barRank(a, 'end');
    const be = barRank(b, 'end');
    if (ae !== be) return ae < be ? -1 : 1;
    return 0;
  }

  function missingEffortFeedback(ticket) {
    const status = String(ticket && ticket.status || '');
    const phase = String(ticket && ticket.phase || '');
    const feedback = /^(rejected|replied)/i.test(status) || phase === 'Rejected / Replied';
    if (!feedback) return false;
    return !(Number(ticket && ticket.timelineDays) > 0);
  }

  function compareFeedbackFirst(a, b) {
    const aTop = missingEffortFeedback(a) ? 0 : 1;
    const bTop = missingEffortFeedback(b) ? 0 : 1;
    if (aTop !== bTop) return aTop - bTop;
    return 0;
  }

  function byBarStart(a, b) {
    const feedback = compareFeedbackFirst(a, b);
    if (feedback) return feedback;
    const dated = compareDates(a, b);
    if (dated) return dated;
    return String(a.key).localeCompare(String(b.key));
  }

  function sortPlanRows(list, order) {
    const rank = Array.isArray(order) ? order : [];
    list.sort((a, b) => {
      const feedback = compareFeedbackFirst(a, b);
      if (feedback) return feedback;
      const dated = compareDates(a, b);
      if (dated) return dated;
      const planned = planRank(rank, a.key) - planRank(rank, b.key);
      if (planned) return planned;
      return String(a.key).localeCompare(String(b.key));
    });
    return list;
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
      const timeline = timelineOf(ticket);
      const copy = Object.assign({}, ticket, {
        lane,
        timelineDays: timeline.days,
        timelineSource: timeline.source,
      });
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

    function remember(ticket, span, pinnedStart) {
      placed.set(ticket.key, {
        start: span.start,
        end: span.end,
        endFraction: span.endFraction,
        pinned: !!pinnedStart,
      });
    }

    function assign(ticket, span, pinnedStart) {
      remember(ticket, span, pinnedStart);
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
        const effort = positiveDays(ticket.timelineDays);
        const length = effort || (ticket.lane === 'active' ? 1 : 0);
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

    function placeSettled(ticket) {
      const length = positiveDays(ticket.timelineDays);
      if (placePinned(ticket, length || 1)) return;
      if (!length) return;
      const earliest = formatISO(addDays(todayDate, -120));
      const recent = iso => !!(iso && iso >= earliest && iso <= todayIso && parseISO(iso));
      if (!ticket.leftDev && recent(ticket.devStarted)) {
        remember(ticket, placeSpan(parseISO(ticket.devStarted), length, blocked), false);
        return;
      }
      let end = todayDate;
      if (recent(ticket.leftDev)) end = parseISO(ticket.leftDev);
      const span = spanEnding(end, length, blocked);
      remember(ticket, placeSpan(span.start, length, blocked), false);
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
        const length = positiveDays(ticket.timelineDays) || 1;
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
        const effort = positiveDays(ticket.timelineDays);
        if (placePinned(ticket, effort || 1)) return;
        if (!effort) return;
        if (formatISO(cursor) > horizonIso) return;
        assign(ticket, placeSpan(cursor, effort, blocked), false);
      });
    }

    finishing.forEach(placeSettled);
    queue.forEach(ticket => {
      if (ticket.lane === 'closed') placeSettled(ticket);
    });

    return tickets.map(ticket => {
      const lane = statusLane(ticket.status);
      const timeline = timelineOf(ticket);
      const bar = placed.get(ticket.key) || null;
      const estimate = positiveDays(ticket.estimate);
      const forward = lane !== 'closed' && lane !== 'finishing';
      const unscheduled = forward && !bar && timeline.days > 0;
      return Object.assign({}, ticket, {
        lane,
        estimate: estimate || 0,
        hasEstimate: estimate > 0,
        timelineDays: timeline.days,
        timelineSource: timeline.source,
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
    const watch = opts.watch && typeof opts.watch === 'object'
      ? { behind: !!opts.watch.behind, over: !!opts.watch.over }
      : { behind: false, over: false };
    const watchOn = watch.behind || watch.over;
    let behindCount = 0;
    let overCount = 0;
    const visible = source.filter(ticket => {
      const name = String(ticket.developer || '').trim() || 'Unassigned';
      const blocked = blockedFor(name);
      const rawPin = overrides[ticket.key];
      const pin = typeof rawPin === 'string' ? rawPin : '';
      const inView = matches(ticket, null, query, projects, scopes, headerFilters);
      if (inView && isBehindSchedule(ticket, today, blocked, pin)) behindCount += 1;
      if (inView && isOverEstimate(ticket)) overCount += 1;
      if (!matches(ticket, watchOn ? null : phases, query, projects, scopes, headerFilters)) return false;
      return matchesWatch(ticket, watch, today, blocked, pin);
    });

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
      return list.reduce((total, ticket) => total + (pred(ticket) ? (Number(ticket.timelineDays) || 0) : 0), 0);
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
        group.tickets.sort(byBarStart);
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
      { kind: 'holiday', label: 'Holiday', color: '#F5C400' },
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
      behindCount,
      overCount,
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
      { id: 'start', label: 'Start', width: 124, optional: true, title: 'Start date from the bar. Change it to move the bar.' },
      { id: 'est', label: 'Dev estimate', lines: ['Dev', 'estimate'], width: 64, optional: true },
      { id: 'actual', label: 'Dev actual', lines: ['Dev', 'actual'], width: 64, optional: true },
      { id: 'end', label: 'End', width: 124, optional: true, title: 'End date from the bar. It follows the start and the effort.' },
      { id: 'developer', label: 'Developer', width: 108, optional: true },
      { id: 'status', label: 'Status', width: 116, optional: true },
    ].filter(Boolean).filter(col => !col.optional || cols[col.id]);
    const order = spec.map(col => col.id);
    let cut = -1;
    if (freezeThrough === 'all') cut = spec.length - 1;
    else if (freezeThrough && freezeThrough !== 'none') {
      cut = order.indexOf(freezeThrough);
      if (cut < 0) {
        const full = ['name', 'days', 'prd', 'dev', 'qa', 'scope', 'start', 'est', 'actual', 'end', 'developer', 'status'];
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
      const credit = date ? dayCredit(date, blocked) : 0;
      if (!date || date < start || date > end || credit <= 0) {
        run = null;
        return;
      }
      let fraction = credit;
      if (day.iso === bar.end) fraction = Math.min(credit, bar.endFraction == null ? 1 : bar.endFraction);
      if (credit < 0.99) {
        run = null;
        runs.push({ index, span: fraction, partial: true });
        return;
      }
      if (!run) {
        run = { index, span: 0, partial: false };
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
      lines.push(load + ' is ' + scope.name + "'s Dev estimate on tickets that are not closed and not finishing (QA, rejected, or pending deploy). Dev-CR / Merge and later stages use Dev actual when that value is set.");
      lines.push(capacity + ' is working days from ' + from + ' through ' + end + ' (' + why + '). Weekends, holidays, and full days off are skipped. 8 hours off is a full day, and fewer hours leave the rest of that day open.');
    } else {
      lines.push(load + ' is the Dev estimate of everyone shown, added together. Closed and finishing tickets (QA, rejected, or pending deploy) are left out. Dev-CR / Merge and later stages use Dev actual when that value is set.');
      lines.push(capacity + ' is their working days from ' + from + ' through ' + end + ' (' + why + '), added together. Weekends, holidays, and full days off are skipped. 8 hours off is a full day, and fewer hours leave the rest of that day open.');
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
        + (col.width <= 72 ? ' is-narrow' : '')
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
      if (col.id === 'start') {
        const planned = ticket.bar && ticket.bar.start ? ticket.bar.start : '';
        const pinned = !!(ticket.bar && ticket.bar.pinned);
        const tip = pinned
          ? 'Start date for ' + ticket.key + '. Change it to move the bar. Clear it to let the plan place the bar.'
          : (planned
            ? 'Start date for ' + ticket.key + '. Change it to move the bar.'
            : 'Start date for ' + ticket.key + '. Set a date to place the bar.');
        return '<input class="plan-start' + (pinned ? ' is-set' : '') + '" type="date" value="' + esc(planned) + '"'
          + ' data-edge="start" aria-label="' + esc('Start date for ' + ticket.key) + '" title="' + esc(tip) + '"'
          + ' data-key="' + esc(ticket.key) + '" data-planned="' + esc(planned) + '">';
      }
      if (col.id === 'end') {
        const planned = ticket.bar && ticket.bar.end ? ticket.bar.end : '';
        const tip = planned
          ? 'End date for ' + ticket.key + '. It follows the start and the effort.'
          : 'End date for ' + ticket.key + '. It appears once the bar has a start and an effort.';
        return '<input class="plan-end-date" type="date" value="' + esc(planned) + '" readonly tabindex="-1"'
          + ' aria-readonly="true" aria-label="' + esc('End date for ' + ticket.key) + '" title="' + esc(tip) + '">';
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
        const hours = Number(info.hours);
        const partial = Number.isFinite(hours) && hours > 0 && hours < 8;
        const width = partial ? Math.max(4, px * (hours / 8)) : px;
        const mark = px >= 16
          ? '<span title="' + esc(info.label || letters[kind]) + '">' + letters[kind] + '</span>'
          : '';
        html += '<div class="plan-off is-' + kind + (partial ? ' is-partial' : '') + '" style="left:' + (index * px) + 'px;width:' + width + 'px">' + mark + '</div>';
      });
      return html;
    }

    function barHtml(ticket) {
      if (!ticket.bar) return '';
      const runs = barRuns(plan.days, ticket.bar, ticket.off);
      if (!runs.length) return '';
      const effortLabel = Number(ticket.timelineDays) > 0
        ? formatDays(ticket.timelineDays) + 'd ' + (ticket.timelineSource === 'actual' ? 'actual' : 'estimate') + ', '
        : '';
      const label = ticket.key + ', ' + effortLabel + ticket.bar.start + ' to ' + ticket.bar.end + (ticket.bar.pinned ? ', pinned' : '');
      const tip = esc(label + '. Drag to pin the start. Double-click to reset.');
      const many = runs.length > 1;
      const boxes = runs.map(run => {
        const left = run.index * px;
        const width = run.partial
          ? Math.max(4, run.span * px)
          : Math.max(px * 0.45, run.span * px - 3);
        return { left, width, right: left + width, index: run.index, span: run.span, partial: !!run.partial };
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
        const covered = boxes[i].index + Math.ceil(boxes[i].span - 1e-6) - 1;
        const next = boxes[i + 1];
        if (next.index <= covered) continue;
        if (boxes[i].partial && next.index === covered + 1) continue;
        const width = next.left - boxes[i].right;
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
      const lines = [loadText + ' is the Dev estimate on this project that is not closed and not finishing (QA, rejected, or pending deploy). Dev-CR / Merge and later stages use Dev actual when that value is set.'];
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

  const NO_TEAM_KEY = 'no-team';

  function ticketProjectKey(value) {
    const key = cleanTicketKey(value);
    if (!key) return '';
    return key.split('-')[0];
  }

  function planFilePart(value) {
    return String(value || '').trim().replace(/[^\w. -]+/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  }

  function planFileName(projectName, username, when) {
    const label = planFilePart(projectName) || 'plan';
    const who = planFilePart(username) || 'user';
    const date = when instanceof Date ? when : new Date(when || Date.now());
    const pad = number => String(number).padStart(2, '0');
    const stamp = date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
    return label + '-' + who + '-' + stamp + '.json';
  }

  function catalogProject(catalog, key) {
    const cleaned = cleanTicketKey(key);
    if (!cleaned) return '';
    if (catalog && catalog[cleaned]) return String(catalog[cleaned]);
    return ticketProjectKey(cleaned);
  }

  function emptyProjectBlock(release, key, name) {
    return {
      release: String(release || ''),
      key: String(key || ''),
      name: String(name || key || ''),
      keys: [],
      pins: {},
      order: {},
      ignored: [],
      dates: {},
      authoritative: false,
    };
  }

  function rememberKey(block, key) {
    if (key && block.keys.indexOf(key) === -1 && block.keys.length < 500) block.keys.push(key);
  }

  function blocksFromProjects(source, release) {
    return Object.keys(source).map(raw => {
      const body = source[raw];
      if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
      const key = String(body.key || raw || '').trim();
      if (!key || key.length > 40) return null;
      const block = emptyProjectBlock(release, key, body.name || key);
      block.authoritative = Array.isArray(body.keys);
      cleanKeyList(body.keys).forEach(ticket => rememberKey(block, ticket));
      if (body.pins && typeof body.pins === 'object' && !Array.isArray(body.pins)) block.pins = body.pins;
      if (body.order && typeof body.order === 'object' && !Array.isArray(body.order)) block.order = body.order;
      block.dates = cleanPlanDates(body.dates);
      block.ignored = cleanKeyList(body.ignored);
      Object.keys(block.pins).forEach(ticket => rememberKey(block, cleanTicketKey(ticket)));
      Object.keys(block.order).forEach(name => {
        (Array.isArray(block.order[name]) ? block.order[name] : []).forEach(ticket => rememberKey(block, cleanTicketKey(ticket)));
      });
      block.ignored.forEach(ticket => rememberKey(block, ticket));
      return block;
    }).filter(Boolean);
  }

  function blocksFromLegacy(file, fallbackRelease) {
    const grouped = new Map();
    transferJobs(file, fallbackRelease).forEach(job => {
      const pins = job.body.pins && typeof job.body.pins === 'object' && !Array.isArray(job.body.pins) ? job.body.pins : {};
      const order = job.body.order && typeof job.body.order === 'object' && !Array.isArray(job.body.order) ? job.body.order : {};
      const ignored = Array.isArray(job.body.ignored) ? job.body.ignored : [];
      const blockFor = project => {
        const id = job.release + '\t' + project;
        if (!grouped.has(id)) grouped.set(id, emptyProjectBlock(job.release, project, project));
        return grouped.get(id);
      };
      Object.keys(pins).forEach(raw => {
        const ticket = cleanTicketKey(raw);
        const project = ticketProjectKey(ticket);
        if (!project) return;
        blockFor(project).pins[ticket] = pins[raw];
      });
      Object.keys(order).forEach(name => {
        (Array.isArray(order[name]) ? order[name] : []).forEach(raw => {
          const ticket = cleanTicketKey(raw);
          const project = ticketProjectKey(ticket);
          if (!project) return;
          const block = blockFor(project);
          if (!block.order[name]) block.order[name] = [];
          if (block.order[name].indexOf(ticket) === -1) block.order[name].push(ticket);
        });
      });
      ignored.forEach(raw => {
        const ticket = cleanTicketKey(raw);
        const project = ticketProjectKey(ticket);
        if (!project) return;
        const block = blockFor(project);
        if (block.ignored.indexOf(ticket) === -1) block.ignored.push(ticket);
      });
    });
    return [...grouped.values()];
  }

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function cleanPlanDates(dates) {
    const next = {};
    if (!isPlainObject(dates)) return next;
    Object.keys(dates).forEach(raw => {
      const key = cleanTicketKey(raw);
      const body = dates[raw];
      if (!key || !isPlainObject(body) || Object.keys(next).length >= 2000) return;
      const start = String(body.start || '').slice(0, 10);
      const end = String(body.end || '').slice(0, 10);
      if (!parseISO(start) || !parseISO(end)) return;
      next[key] = { start, end };
    });
    return next;
  }

  // Version 3 files group everything by team: teams -> { projects, daysOff }.
  function planFileTeamEntries(file) {
    if (!isPlainObject(file) || !isPlainObject(file.teams)) return [];
    return Object.keys(file.teams).map(raw => {
      const body = file.teams[raw];
      const key = String(raw || '').trim();
      if (!key || key.length > 60 || !isPlainObject(body)) return null;
      return {
        key,
        id: body.id == null ? '' : String(body.id).trim().slice(0, 60),
        name: String(body.name || body.id || key).trim().slice(0, 80),
        projects: isPlainObject(body.projects) ? body.projects : {},
        daysOff: Array.isArray(body.daysOff) ? body.daysOff : null,
      };
    }).filter(Boolean);
  }

  function cleanDaysOff(values) {
    const out = [];
    (Array.isArray(values) ? values : []).forEach(raw => {
      if (!isPlainObject(raw) || out.length >= 2000) return;
      const person = String(raw.person || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const start = String(raw.start || '').slice(0, 10);
      if (!person || !parseISO(start)) return;
      let end = String(raw.end || '').slice(0, 10);
      if (!parseISO(end) || end < start) end = start;
      const hours = raw.hours == null || raw.hours === '' ? null : Number(raw.hours);
      out.push({
        person,
        type: String(raw.type || 'vacation').trim().slice(0, 20),
        start,
        end,
        hours: Number.isFinite(hours) && hours > 0 ? hours : null,
        note: String(raw.note || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      });
    });
    return out;
  }

  function planFileBlocks(file, fallbackRelease) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) return [];
    const release = file.release == null ? '' : String(file.release).trim();
    const teams = planFileTeamEntries(file);
    if (teams.length) {
      const blocks = [];
      teams.forEach(team => {
        blocksFromProjects(team.projects, release).forEach(block => {
          block.team = team.key;
          blocks.push(block);
        });
      });
      return blocks;
    }
    if (file.projects && typeof file.projects === 'object' && !Array.isArray(file.projects) && Object.keys(file.projects).length) {
      return blocksFromProjects(file.projects, release);
    }
    return blocksFromLegacy(file, fallbackRelease);
  }

  function describeBlock(block) {
    return {
      release: block.release,
      key: block.key,
      name: block.name,
      tickets: block.authoritative ? block.keys.length : 0,
      pins: Object.keys(block.pins).filter(key => cleanTicketKey(key) && block.pins[key]).length,
      developers: Object.keys(block.order).length,
      ignored: block.ignored.length,
      explicit: block.authoritative,
    };
  }

  // Describes a team file for the import dialog. `teams` is empty for older, project-only files.
  function planFileTeams(file, fallbackRelease) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) {
      return { ok: false, error: 'The file needs to be a JSON object.' };
    }
    if (file.kind != null && file.kind !== '' && file.kind !== 'jira-dashboard.release-plan') {
      return { ok: false, error: 'This file is not a release plan export.' };
    }
    const blocks = planFileBlocks(file, fallbackRelease);
    const teams = planFileTeamEntries(file).map(team => {
      const daysOff = cleanDaysOff(team.daysOff);
      const people = [];
      daysOff.forEach(item => {
        if (!people.some(name => name.toLowerCase() === item.person.toLowerCase())) people.push(item.person);
      });
      return {
        key: team.key,
        id: team.id,
        name: team.name,
        projects: blocks.filter(block => block.team === team.key).map(describeBlock),
        hasDaysOff: team.daysOff !== null,
        daysOff: daysOff.length,
        people: people.length,
      };
    });
    return {
      ok: true,
      release: file.release == null ? String(fallbackRelease || '') : String(file.release),
      exportedBy: file.exportedBy == null ? '' : String(file.exportedBy),
      exportedAt: file.exportedAt == null ? '' : String(file.exportedAt),
      teams,
    };
  }

  // The days off stored under one team. null means the file does not carry days off for it.
  function planFileDaysOff(file, teamKey) {
    const team = planFileTeamEntries(file).find(item => item.key === String(teamKey || ''));
    if (!team || team.daysOff === null) return null;
    return { id: team.id, name: team.name, daysOff: cleanDaysOff(team.daysOff) };
  }

  function planFileProjects(file, fallbackRelease) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) {
      return { ok: false, error: 'The file needs to be a JSON object.' };
    }
    if (file.kind != null && file.kind !== '' && file.kind !== 'jira-dashboard.release-plan') {
      return { ok: false, error: 'This file is not a release plan export.' };
    }
    const projects = planFileBlocks(file, fallbackRelease).map(describeBlock);
    if (!projects.length) return { ok: false, error: 'The file has no projects to import.' };
    return {
      ok: true,
      release: file.release == null ? String(fallbackRelease || '') : String(file.release),
      exportedBy: file.exportedBy == null ? '' : String(file.exportedBy),
      exportedAt: file.exportedAt == null ? '' : String(file.exportedAt),
      explicit: !!(file.projects && typeof file.projects === 'object' && !Array.isArray(file.projects)),
      projects,
    };
  }

  function buildPlanProjectFile(input) {
    const source = input && typeof input === 'object' ? input : {};
    const release = String(source.release || '').trim();
    const wanted = (Array.isArray(source.projects) ? source.projects : []).map(item => String(item || '').trim()).filter(Boolean);
    if (!release) return { ok: false, error: 'Choose a release before exporting.' };
    if (!wanted.length) return { ok: false, error: 'Choose at least one project.' };
    const catalog = {};
    (Array.isArray(source.tickets) ? source.tickets : []).forEach(ticket => {
      const key = cleanTicketKey(ticket && ticket.key);
      const project = String(ticket && ticket.projectKey || '').trim();
      if (key && project) catalog[key] = project;
    });
    const names = {};
    (Array.isArray(source.tickets) ? source.tickets : []).forEach(ticket => {
      const project = String(ticket && ticket.projectKey || '').trim();
      if (project && ticket.projectName) names[project] = String(ticket.projectName);
    });
    const pins = source.pins && typeof source.pins === 'object' && !Array.isArray(source.pins) ? source.pins : {};
    const dates = cleanPlanDates(source.dates);
    const order = source.order && typeof source.order === 'object' && !Array.isArray(source.order) ? source.order : {};
    const ignored = cleanKeyList(source.ignored);
    const projects = {};
    wanted.forEach(project => {
      const block = emptyProjectBlock(release, project, names[project] || project);
      block.authoritative = true;
      (Array.isArray(source.tickets) ? source.tickets : []).forEach(ticket => {
        const key = cleanTicketKey(ticket && ticket.key);
        if (key && String(ticket.projectKey || '') === project) rememberKey(block, key);
      });
      Object.keys(pins).forEach(raw => {
        const key = cleanTicketKey(raw);
        if (key && catalogProject(catalog, key) === project) rememberKey(block, key);
      });
      Object.keys(order).forEach(name => {
        (Array.isArray(order[name]) ? order[name] : []).forEach(raw => {
          const key = cleanTicketKey(raw);
          if (key && catalogProject(catalog, key) === project) rememberKey(block, key);
        });
      });
      ignored.forEach(key => {
        if (catalogProject(catalog, key) === project) rememberKey(block, key);
      });
      const owned = new Set(block.keys);
      Object.keys(pins).forEach(raw => {
        const key = cleanTicketKey(raw);
        if (!key || !owned.has(key)) return;
        const value = pins[raw];
        if (value == null || value === '') return;
        block.pins[key] = String(value);
      });
      Object.keys(order).forEach(name => {
        const list = [];
        (Array.isArray(order[name]) ? order[name] : []).forEach(raw => {
          const key = cleanTicketKey(raw);
          if (!key || !owned.has(key) || list.indexOf(key) !== -1) return;
          list.push(key);
        });
        if (list.length) block.order[name] = list;
      });
      block.ignored = ignored.filter(key => owned.has(key));
      Object.keys(dates).forEach(key => {
        if (owned.has(key)) block.dates[key] = dates[key];
      });
      projects[project] = {
        key: project,
        name: block.name,
        keys: block.keys,
        pins: block.pins,
        dates: block.dates,
        order: block.order,
        ignored: block.ignored,
      };
    });
    return {
      ok: true,
      file: {
        kind: 'jira-dashboard.release-plan',
        version: 2,
        release,
        exportedBy: source.exportedBy == null ? '' : String(source.exportedBy),
        exportedAt: source.exportedAt == null ? '' : String(source.exportedAt),
        projects,
      },
    };
  }

  // One team per file: the team, its projects, and the days off of its people.
  function buildPlanTeamFile(input) {
    const source = input && typeof input === 'object' ? input : {};
    const team = isPlainObject(source.team) ? source.team : {};
    const id = String(team.id || '').trim();
    const name = String(team.name || '').trim() || (id ? 'Untitled team' : 'No team');
    const wanted = (Array.isArray(source.projects) ? source.projects : []).map(item => String(item || '').trim()).filter(Boolean);
    let projects = {};
    if (wanted.length) {
      const built = buildPlanProjectFile(source);
      if (!built.ok) return built;
      projects = built.file.projects;
    } else if (!String(source.release || '').trim()) {
      return { ok: false, error: 'Choose a release before exporting.' };
    }
    const teams = {};
    teams[id || NO_TEAM_KEY] = { id, name, projects, daysOff: cleanDaysOff(source.daysOff) };
    return {
      ok: true,
      file: {
        kind: 'jira-dashboard.release-plan',
        version: 3,
        release: String(source.release || '').trim(),
        exportedBy: source.exportedBy == null ? '' : String(source.exportedBy),
        exportedAt: source.exportedAt == null ? '' : String(source.exportedAt),
        teams,
      },
    };
  }

  function belongsToBlock(block, key) {
    const cleaned = cleanTicketKey(key);
    if (!cleaned) return false;
    if (ticketProjectKey(cleaned) === block.key) return true;
    return block.keys.indexOf(cleaned) !== -1;
  }

  function applyProjectOrder(localKeys, belongs, incoming) {
    const base = [];
    const slots = [];
    localKeys.forEach(key => {
      if (belongs(key)) {
        slots.push(base.length);
        base.push(null);
      } else base.push(key);
    });
    const wanted = [];
    (incoming || []).forEach(raw => {
      const key = cleanTicketKey(raw);
      if (!key || wanted.indexOf(key) !== -1 || !belongs(key)) return;
      wanted.push(key);
    });
    const count = Math.min(slots.length, wanted.length);
    for (let index = 0; index < count; index += 1) base[slots[index]] = wanted[index];
    if (wanted.length > slots.length) {
      const at = slots.length ? slots[slots.length - 1] + 1 : base.length;
      base.splice(at, 0, ...wanted.slice(slots.length));
    }
    return base.filter(Boolean);
  }

  function developerNames(bucket, patch) {
    const names = [];
    const add = name => {
      const cleaned = String(name || '').trim();
      if (!cleaned || cleaned.length > 120 || names.some(item => item.toLowerCase() === cleaned.toLowerCase())) return;
      names.push(cleaned);
    };
    Object.keys(bucket || {}).forEach(add);
    Object.keys(patch || {}).forEach(add);
    return names;
  }

  function localDeveloperName(bucket, name) {
    if (Object.prototype.hasOwnProperty.call(bucket, name)) return name;
    const lower = name.toLowerCase();
    return Object.keys(bucket).find(item => item.toLowerCase() === lower) || name;
  }

  function mergeProjectBlock(pins, order, ignored, block, stats) {
    const release = block.release;
    if (!release) { stats.skipped += 1; return; }
    const pinBucket = bucketFor(pins, release);
    const belongs = key => belongsToBlock(block, key);
    const removedPins = Object.keys(pinBucket).filter(belongs);
    removedPins.forEach(key => { delete pinBucket[key]; });
    Object.keys(block.pins || {}).forEach(raw => {
      const key = cleanTicketKey(raw);
      if (!key || !belongs(key)) { stats.skipped += 1; return; }
      const value = block.pins[raw];
      if (value == null || value === '') return;
      const iso = String(value).trim();
      if (!parseISO(iso)) { stats.skipped += 1; return; }
      pinBucket[key] = iso;
      stats.pins += 1;
    });
    Object.keys(block.dates || {}).forEach(raw => {
      const key = cleanTicketKey(raw);
      if (!key || !belongs(key) || Object.prototype.hasOwnProperty.call(pinBucket, key)) return;
      const start = block.dates[raw] && block.dates[raw].start;
      if (!parseISO(start)) return;
      pinBucket[key] = start;
      stats.pins += 1;
    });
    stats.clearedPins += removedPins.filter(key => !Object.prototype.hasOwnProperty.call(pinBucket, key)).length;

    const ignoredList = Array.isArray(ignored[release]) ? ignored[release] : [];
    const keptIgnored = ignoredList.filter(key => !belongs(key));
    const nextIgnored = keptIgnored.slice();
    const hadIgnored = ignoredList.some(belongs);
    block.ignored.forEach(key => {
      if (!belongs(key) || nextIgnored.indexOf(key) !== -1) return;
      nextIgnored.push(key);
    });
    if (nextIgnored.length) ignored[release] = nextIgnored;
    else delete ignored[release];
    stats.ignored += nextIgnored.length - keptIgnored.length;
    if (hadIgnored && nextIgnored.length === keptIgnored.length) stats.clearedIgnored += 1;

    const orderBucket = bucketFor(order, release);
    developerNames(orderBucket, block.order).forEach(name => {
      const storedName = localDeveloperName(orderBucket, name);
      const local = Array.isArray(orderBucket[storedName]) ? orderBucket[storedName].slice() : [];
      const patchName = localDeveloperName(block.order || {}, name);
      const incoming = block.order && Object.prototype.hasOwnProperty.call(block.order, patchName) && Array.isArray(block.order[patchName])
        ? block.order[patchName]
        : [];
      const next = applyProjectOrder(local, belongs, incoming);
      if (!next.length) {
        if (orderBucket[storedName]) {
          delete orderBucket[storedName];
          stats.clearedOrders += 1;
        }
        return;
      }
      if (next.join('|') !== local.join('|')) stats.orders += 1;
      if (storedName !== name && orderBucket[storedName]) delete orderBucket[storedName];
      orderBucket[name] = next;
    });
  }

  function mergePlanProjects(current, file, options) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) {
      return { ok: false, error: 'The file needs to be a JSON object.' };
    }
    if (file.kind != null && file.kind !== '' && file.kind !== 'jira-dashboard.release-plan') {
      return { ok: false, error: 'This file is not a release plan export.' };
    }
    const opts = options && typeof options === 'object' ? options : {};
    const selected = (Array.isArray(opts.projects) ? opts.projects : []).map(item => String(item || '').trim()).filter(Boolean);
    if (!selected.length) return { ok: false, error: 'Choose at least one project.' };
    const team = opts.team == null ? '' : String(opts.team);
    const blocks = planFileBlocks(file, opts.release).filter(block => {
      if (team && block.team !== team) return false;
      if (selected.indexOf(block.key) === -1) return false;
      if (opts.release && block.release && block.release !== opts.release) return false;
      return true;
    });
    if (!blocks.length) return { ok: false, error: 'None of the selected projects are in this file.' };
    const source = current && typeof current === 'object' ? current : {};
    const pins = cloneBuckets(source.pins);
    const order = cloneBuckets(source.order);
    const ignored = cloneKeyLists(source.ignored);
    const stats = { pins: 0, clearedPins: 0, orders: 0, clearedOrders: 0, ignored: 0, clearedIgnored: 0, view: [], skipped: 0, projects: blocks.map(block => block.name || block.key) };
    blocks.forEach(block => mergeProjectBlock(pins, order, ignored, block, stats));
    [pins, order].forEach(map => {
      Object.keys(map).forEach(release => {
        if (!map[release] || !Object.keys(map[release]).length) delete map[release];
      });
    });
    return { ok: true, pins, order, ignored, stats };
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
    usesActualEffort,
    timelineOf,
    isBehindSchedule,
    isOverEstimate,
    workingStart,
    workingEnd,
    startForEnd,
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
    ticketProjectKey,
    planFileName,
    planFileProjects,
    buildPlanProjectFile,
    buildPlanTeamFile,
    planFileTeams,
    planFileDaysOff,
    NO_TEAM_KEY,
    mergePlanProjects,
    formatDays,
  };
});
