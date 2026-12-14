/**
 * Day and time windows for the Jira connector schedule.
 * Run: node scripts/test-connector-windows.js
 */

'use strict';

const assert = require('assert');
const { dueReleases } = require('../lib/connector-jobs');
const {
  intervalMinutes,
  releaseIsDue,
  nextDueAt,
  normalizeWindows,
  matchingWindows,
} = require('../lib/connector-windows');

function atWeekday(weekday, hour, minute) {
  const date = new Date(2026, 0, 4, hour, minute, 0, 0);
  while (date.getDay() !== weekday) date.setDate(date.getDate() + 1);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
}

const weekdayHours = { id: 'hours', days: [1, 2, 3, 4, 5], start: '06:00', end: '18:00', everyMinutes: 5, applyTo: 'all' };
const weekdayNight = { id: 'night', days: [1, 2, 3, 4, 5], start: '18:00', end: '06:00', everyMinutes: 120, applyTo: 'all' };
const weekend = { id: 'weekend', days: [0, 6], start: '00:00', end: '00:00', everyMinutes: 360, applyTo: 'all' };

function connector(extra) {
  return Object.assign({
    scheduleEnabled: true,
    scheduleReleases: ['N2027.R1', 'N2026.R2'],
    intervals: { 'N2027.R1': 15, 'N2026.R2': 1440 },
    scheduleWindows: [weekdayHours, weekdayNight, weekend],
    lastRun: {},
  }, extra || {});
}

const mondayMorning = atWeekday(1, 10, 0);
const mondayEarly = atWeekday(1, 2, 0);
const fridayEvening = atWeekday(5, 19, 0);
const saturdayEarly = fridayEvening + (7 * 60 * 60 * 1000);
const saturdayMorning = atWeekday(6, 7, 0);
assert.strictEqual(new Date(saturdayEarly).getDay(), 6);
assert.strictEqual(new Date(saturdayEarly).getHours(), 2);

assert.strictEqual(intervalMinutes(connector(), 'N2027.R1', new Date(mondayMorning)), 5);
assert.strictEqual(intervalMinutes(connector(), 'N2027.R1', new Date(mondayEarly)), 120, 'Monday before 06:00 uses the weekday night window');
assert.strictEqual(intervalMinutes(connector(), 'N2026.R2', new Date(mondayEarly)), 120);
assert.strictEqual(intervalMinutes(connector(), 'N2027.R1', new Date(fridayEvening)), 120);
assert.strictEqual(intervalMinutes(connector(), 'N2027.R1', new Date(saturdayEarly)), 360, 'Saturday morning stays on the weekend window');
assert.strictEqual(intervalMinutes(connector(), 'N2027.R1', new Date(saturdayMorning)), 360);

const scoped = connector({
  scheduleWindows: [{ id: 'fast', days: [1, 2, 3, 4, 5], start: '06:00', end: '18:00', everyMinutes: 5, applyTo: 'selected', releases: ['N2027.R1'] }],
});
assert.strictEqual(intervalMinutes(scoped, 'N2027.R1', new Date(mondayMorning)), 5);
assert.strictEqual(intervalMinutes(scoped, 'N2026.R2', new Date(mondayMorning)), 1440);

const overlapped = connector({
  scheduleWindows: [weekdayNight, weekend],
});
assert.strictEqual(intervalMinutes(overlapped, 'N2027.R1', new Date(saturdayEarly)), 360);
assert.strictEqual(intervalMinutes(overlapped, 'N2027.R1', new Date(atWeekday(5, 2, 0))), 120);

assert.strictEqual(normalizeWindows([{ days: [], start: '06:00', end: '18:00', everyMinutes: 5 }]).length, 0);
assert.strictEqual(intervalMinutes(connector({ scheduleWindows: [{ days: [1], start: 'bad', end: '18:00', everyMinutes: 5 }] }), 'N2027.R1', new Date(mondayMorning)), 15);

const state = {
  releases: [{ name: 'N2027.R1' }],
  projectSettings: { NFS: { releases: ['N2027.R1'], releaseMode: 'market' } },
  connector: connector({
    scheduleReleases: ['N2027.R1'],
    projects: ['NFS'],
    lastRun: { 'N2027.R1': mondayMorning - 4 * 60 * 1000 },
  }),
};
assert.deepStrictEqual(dueReleases(state, mondayMorning), []);
state.connector.lastRun['N2027.R1'] = mondayMorning - 5 * 60 * 1000;
assert.deepStrictEqual(dueReleases(state, mondayMorning), ['N2027.R1']);
assert.strictEqual(releaseIsDue(state.connector, 'N2027.R1', mondayMorning), true);

const beforeOpen = atWeekday(1, 5, 55);
const opened = atWeekday(1, 6, 0);
const countdown = connector({ lastRun: { 'N2027.R1': atWeekday(1, 5, 50) } });
assert.strictEqual(releaseIsDue(countdown, 'N2027.R1', beforeOpen), false);
assert.strictEqual(nextDueAt(countdown, 'N2027.R1', beforeOpen), opened);

const during = connector({ lastRun: { 'N2027.R1': mondayMorning } });
assert.strictEqual(nextDueAt(during, 'N2027.R1', mondayMorning + 2 * 60 * 1000), mondayMorning + 5 * 60 * 1000);

const hoursOnly = connector({ scheduleWindows: [weekdayHours] });
const mondayEvening = atWeekday(1, 20, 0);
assert.strictEqual(intervalMinutes(hoursOnly, 'N2027.R1', new Date(mondayEvening)), null);
assert.strictEqual(releaseIsDue(hoursOnly, 'N2027.R1', mondayEvening), false);
const tuesdayOpen = new Date(mondayEvening);
tuesdayOpen.setDate(tuesdayOpen.getDate() + 1);
tuesdayOpen.setHours(6, 0, 0, 0);
const gap = connector({
  scheduleWindows: [weekdayHours],
  lastRun: { 'N2027.R1': mondayEvening - 3 * 60 * 60 * 1000 },
});
assert.strictEqual(nextDueAt(gap, 'N2027.R1', mondayEvening), tuesdayOpen.getTime());
const legacy = connector({ scheduleWindows: [] });
assert.strictEqual(intervalMinutes(legacy, 'N2027.R1', new Date(mondayEvening)), 15);

const mondayMidnight = atWeekday(1, 0, 0);
const sundayLate = mondayMidnight - 2 * 60 * 60 * 1000;
assert.strictEqual(new Date(sundayLate).getDay(), 0);
const nightSwitch = connector({ lastRun: { 'N2027.R1': sundayLate } });
assert.strictEqual(nextDueAt(nightSwitch, 'N2027.R1', sundayLate + 30 * 60 * 1000), mondayMidnight);

assert.ok(matchingWindows(connector(), 'N2027.R1', new Date(mondayMorning)).some(window => window.id === 'hours'));
assert.ok(matchingWindows(connector(), 'N2027.R1', new Date(mondayEarly)).some(window => window.id === 'night'));
assert.ok(matchingWindows(connector(), 'N2027.R1', new Date(saturdayEarly)).every(window => window.id !== 'night'));

console.log('connector-windows: ok');
