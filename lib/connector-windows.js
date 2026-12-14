/**
 * Day and time windows for scheduled Jira sync.
 * A matching window replaces the per-release interval. Overlaps use the shorter one.
 * An end time earlier than the start covers the morning and the evening of each checked day.
 * It does not spill onto the next calendar day. The same start and end means the whole day.
 * Times are the local clock of the machine evaluating them.
 *
 * Browser: window.ConnectorWindows. Node: module.exports.
 */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ConnectorWindows = api;
})(function () {
  'use strict';

  const MINUTE_MS = 60 * 1000;
  const DAY_MS = 24 * 60 * MINUTE_MS;
  const MIN_EVERY = 1;
  const MAX_EVERY = 7 * 24 * 60;
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function uniqueDays(days) {
    const seen = {};
    const out = [];
    (Array.isArray(days) ? days : []).forEach(day => {
      const value = Number(day);
      if (!Number.isInteger(value) || value < 0 || value > 6 || seen[value]) return;
      seen[value] = true;
      out.push(value);
    });
    out.sort((a, b) => a - b);
    return out;
  }

  function uniqueNames(names) {
    const seen = {};
    const out = [];
    (Array.isArray(names) ? names : []).forEach(name => {
      const value = String(name || '').trim();
      if (!value || seen[value]) return;
      seen[value] = true;
      out.push(value);
    });
    return out;
  }

  function parseClock(value) {
    const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value || '').trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (minute < 0 || minute > 59) return null;
    if (hour === 24 && minute === 0) return 24 * 60;
    if (hour < 0 || hour > 23) return null;
    return hour * 60 + minute;
  }

  function clockText(minutes) {
    if (minutes === 24 * 60) return '24:00';
    const hour = Math.floor(minutes / 60);
    const minute = minutes % 60;
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }

  function applyMode(window) {
    if (window.applyTo === 'selected') return 'selected';
    if (window.applyTo === 'all') return 'all';
    return window.releases.length ? 'selected' : 'all';
  }

  function normalizeWindow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const days = uniqueDays(raw.days);
    if (!days.length) return null;
    const start = parseClock(raw.start);
    const end = parseClock(raw.end);
    if (start == null || end == null || start === 24 * 60) return null;
    const every = Math.round(Number(raw.everyMinutes));
    if (!Number.isFinite(every) || every < MIN_EVERY || every > MAX_EVERY) return null;
    const releases = uniqueNames(raw.releases);
    const applyTo = raw.applyTo === 'selected' || (raw.applyTo !== 'all' && releases.length) ? 'selected' : 'all';
    return {
      id: String(raw.id || ''),
      days,
      start,
      end,
      startText: clockText(start),
      endText: clockText(end),
      everyMinutes: every,
      applyTo,
      releases,
    };
  }

  function normalizeWindows(list) {
    if (!Array.isArray(list)) return [];
    return list.map(normalizeWindow).filter(Boolean);
  }

  function applies(window, releaseName) {
    if (applyMode(window) !== 'selected') return true;
    return window.releases.indexOf(releaseName) !== -1;
  }

  function matches(window, date) {
    const day = date.getDay();
    const minute = date.getHours() * 60 + date.getMinutes();
    if (window.days.indexOf(day) === -1) return false;
    if (window.end === window.start) return true;
    if (window.end > window.start) return minute >= window.start && minute < window.end;
    return minute >= window.start || minute < window.end;
  }

  function matchingWindows(connector, releaseName, date) {
    const source = connector && typeof connector === 'object' ? connector : {};
    return normalizeWindows(source.scheduleWindows).filter(window => applies(window, releaseName) && matches(window, date));
  }

  function fallbackMinutes(connector, releaseName) {
    const intervals = connector && connector.intervals;
    const raw = intervals ? Number(intervals[releaseName]) : NaN;
    if (Number.isFinite(raw) && raw > 0) return raw;
    return 60;
  }

  function applicableWindows(connector, releaseName) {
    const source = connector && typeof connector === 'object' ? connector : {};
    return normalizeWindows(source.scheduleWindows).filter(window => applies(window, releaseName));
  }

  function intervalMinutes(connector, releaseName, date) {
    const applicable = applicableWindows(connector, releaseName);
    const found = applicable.filter(window => matches(window, date));
    if (found.length) return Math.min.apply(null, found.map(window => window.everyMinutes));
    if (applicable.length) return null;
    return fallbackMinutes(connector, releaseName);
  }

  function lastRunAt(connector, releaseName) {
    const lastRun = connector && connector.lastRun;
    const last = lastRun ? Number(lastRun[releaseName]) : 0;
    return Number.isFinite(last) && last > 0 ? last : 0;
  }

  function releaseIsDue(connector, releaseName, nowMs) {
    const now = Number(nowMs);
    const minutes = intervalMinutes(connector, releaseName, new Date(now));
    if (minutes == null) return false;
    return now - lastRunAt(connector, releaseName) >= minutes * MINUTE_MS;
  }

  function atClock(year, month, day, minutes) {
    return new Date(year, month, day, Math.floor(minutes / 60), minutes % 60, 0, 0).getTime();
  }

  function boundaryTimes(connector, releaseName, fromMs, toMs) {
    const source = connector && typeof connector === 'object' ? connector : {};
    const windows = normalizeWindows(source.scheduleWindows).filter(window => applies(window, releaseName));
    const points = [];
    const start = new Date(fromMs);
    let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const endDay = new Date(toMs);
    const last = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() + 1);
    while (cursor.getTime() <= last.getTime()) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth();
      const dayOfMonth = cursor.getDate();
      const day = cursor.getDay();
      const midnight = cursor.getTime();
      if (midnight > fromMs && midnight <= toMs) points.push(midnight);
      windows.forEach(window => {
        if (window.days.indexOf(day) === -1 || window.end === window.start) return;
        points.push(atClock(year, month, dayOfMonth, window.start));
        points.push(atClock(year, month, dayOfMonth, window.end));
      });
      cursor = new Date(year, month, dayOfMonth + 1);
    }
    return points.filter(time => time > fromMs && time <= toMs);
  }

  function nextDueAt(connector, releaseName, nowMs) {
    const now = Number(nowMs);
    const last = lastRunAt(connector, releaseName);
    const current = intervalMinutes(connector, releaseName, new Date(now));
    if (current != null && now - last >= current * MINUTE_MS) return now;
    const horizon = now + 8 * DAY_MS;
    const points = boundaryTimes(connector, releaseName, now, horizon);
    points.push(now, horizon);
    points.sort((a, b) => a - b);
    const unique = [];
    points.forEach(time => {
      if (!unique.length || unique[unique.length - 1] !== time) unique.push(time);
    });
    for (let i = 0; i < unique.length - 1; i += 1) {
      const start = unique[i];
      const end = unique[i + 1];
      if (end <= now) continue;
      const segStart = Math.max(start, now);
      const minutes = intervalMinutes(connector, releaseName, new Date(segStart));
      if (minutes == null) continue;
      const due = last + minutes * MINUTE_MS;
      if (due <= segStart) return segStart;
      if (due < end) return due;
    }
    const tail = intervalMinutes(connector, releaseName, new Date(horizon));
    return tail == null ? null : last + tail * MINUTE_MS;
  }

  function formatEvery(minutes) {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value <= 0) return 'off';
    if (value % 1440 === 0) {
      const days = value / 1440;
      return days === 1 ? 'every day' : 'every ' + days + ' days';
    }
    if (value % 60 === 0) {
      const hours = value / 60;
      return hours === 1 ? 'every hour' : 'every ' + hours + ' hours';
    }
    return value === 1 ? 'every minute' : 'every ' + value + ' minutes';
  }

  function windowLabel(window) {
    const normalized = window && window.startText ? window : normalizeWindow(window);
    if (!normalized) return 'Invalid window';
    const key = normalized.days.join(',');
    const dayLabel = key === '1,2,3,4,5'
      ? 'Weekdays'
      : key === '0,6'
        ? 'Weekends'
        : key === '0,1,2,3,4,5,6'
          ? 'Every day'
          : normalized.days.map(day => DAY_NAMES[day]).join(' ');
    const time = normalized.start === normalized.end
      ? 'all day'
      : normalized.startText + '–' + normalized.endText;
    if (applyMode(normalized) === 'selected') {
      const who = normalized.releases.length ? normalized.releases.join(', ') : 'no releases';
      return dayLabel + ' ' + time + ' · ' + who;
    }
    return dayLabel + ' ' + time;
  }

  return {
    MIN_EVERY,
    MAX_EVERY,
    normalizeWindow,
    normalizeWindows,
    matchingWindows,
    intervalMinutes,
    releaseIsDue,
    nextDueAt,
    formatEvery,
    windowLabel,
    clockText,
  };
});
