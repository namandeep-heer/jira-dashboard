/**
 * Release plan scheduling.
 * Run: node scripts/test-release-plan.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const plan = require('../lib/release-plan');

const today = '2026-10-29';
const horizon = '2026-11-06';

function ticket(partial) {
  return Object.assign({
    key: 'NFS-1',
    summary: 'Work',
    status: 'Dev-Pending',
    phase: 'Developer Pending',
    estimate: 2,
    actual: null,
    developer: 'Armaan Gill',
    product: 'Rae Dawn',
    assignee: 'Uma Shah',
    commitment: 'Committed',
    priority: 'Medium',
    devStarted: '',
    leftDev: '',
  }, partial);
}

assert.strictEqual(plan.statusLane('Dev-CR / Merge'), 'active');
assert.strictEqual(plan.statusLane('Dev-ReOpened'), 'active');
assert.strictEqual(plan.statusLane('Dev-Grooming'), 'queue');
assert.strictEqual(plan.statusLane('Prod-Groomed'), 'queue');
assert.strictEqual(plan.statusLane('EOA-Pending Deployment'), 'finishing');
assert.strictEqual(plan.statusLane('PQA-Pending'), 'finishing');
assert.strictEqual(plan.statusLane('Closed'), 'closed');
assert.strictEqual(plan.statusLane('On Hold'), 'hold');
assert.strictEqual(plan.usesActualEffort('Dev-Developing'), false);
assert.strictEqual(plan.usesActualEffort('Dev-Testing'), false);
assert.strictEqual(plan.usesActualEffort('Dev-ReOpened'), false);
assert.strictEqual(plan.usesActualEffort('Dev-CR / Merge'), true);
assert.strictEqual(plan.usesActualEffort('Dev-Merged To Target Branch'), true);
assert.strictEqual(plan.usesActualEffort('PQA-Creating'), false);
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'Dev-CR / Merge', estimate: 5, actual: 9, hasActual: true })), { days: 9, source: 'actual' });
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'Dev-CR / Merge', estimate: 5, actual: null })), { days: 5, source: 'estimate' });
assert.strictEqual(plan.usesActualEffort('EOA-Pending Deployment'), true);
assert.strictEqual(plan.usesActualEffort('Dev-Pending Deployment'), true);
assert.strictEqual(plan.usesActualEffort('PQA-Pending'), true);
assert.strictEqual(plan.usesActualEffort('QA-Pending'), true);
assert.strictEqual(plan.usesActualEffort('Replied'), true);
assert.strictEqual(plan.usesActualEffort('Closed'), true);
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'Dev-Developing', estimate: 5, actual: 9, hasActual: true })), { days: 5, source: 'estimate' });
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'PQA-Pending', estimate: 8, actual: 2, hasActual: true })), { days: 2, source: 'actual' });
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'PQA-Pending', estimate: 8, actual: null })), { days: 8, source: 'estimate' });
assert.deepStrictEqual(plan.timelineOf(ticket({ status: 'Closed', estimate: 8, actual: 0, hasActual: true })), { days: 0, source: 'actual' });
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Developing', estimate: 2, devStarted: '2026-10-01' }), today), true);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Developing', estimate: 5, devStarted: today }), today), false);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-CR / Merge', estimate: 1, devStarted: '2026-10-01' }), today), false);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Pending', estimate: 1, devStarted: '' }), today), false);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Pending', estimate: 1, devStarted: '' }), today, null, '2026-10-01'), true);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Pending', estimate: 5, devStarted: '' }), today, null, today), false);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'Dev-Developing', estimate: null, devStarted: '2026-10-01' }), today), false);
assert.strictEqual(plan.isBehindSchedule(ticket({ status: 'On Hold', estimate: 1, devStarted: '2026-10-27' }), today), true);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'Dev-CR / Merge', estimate: 5, actual: 9, hasActual: true })), true);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'Dev-Merged To Target Branch', estimate: 4, actual: 4, hasActual: true })), false);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'Closed', estimate: 2, actual: 6, hasActual: true })), true);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'Dev-Developing', estimate: 2, actual: 9, hasActual: true })), false);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'QA-Pending', estimate: 3, actual: null })), false);
assert.strictEqual(plan.isOverEstimate(ticket({ status: 'PQA-Pending', actual: 4, hasActual: true, estimate: null })), false);
assert.strictEqual(plan.workingStart('2026-10-31'), '2026-11-02');
assert.strictEqual(plan.workingEnd('2026-11-01'), '2026-10-30');
assert.strictEqual(plan.startForEnd('2026-11-03', 2), '2026-11-02');

assert.strictEqual(plan.initials('Armaan Gill'), 'AG');
assert.strictEqual(plan.initials('Unassigned'), '');
assert.strictEqual(plan.commitmentColor('Committed'), '#185FA5');
assert.strictEqual(plan.commitmentColor('Stretch'), '#7EAFD4');
assert.notStrictEqual(plan.commitmentColor('Commit CarryOver'), plan.commitmentColor('Request To Commit'));

assert.strictEqual(plan.countWeekdays(today, horizon), 7);
assert.strictEqual(plan.shiftISO('2026-11-02', 5), '2026-11-09');
assert.strictEqual(plan.shiftISO('2026-10-29', 1), '2026-10-30');
assert.strictEqual(plan.shiftISO('2026-10-30', 1), '2026-11-02');
assert.strictEqual(plan.moveWorkingDays('2026-10-29', 1), '2026-10-30');
assert.strictEqual(plan.moveWorkingDays('2026-10-30', 1), '2026-11-02');
assert.strictEqual(plan.shiftVisibleDay(['2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03'], '2026-10-30', 1), '2026-11-02');
assert.strictEqual(plan.shiftVisibleDay(
  ['2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03'],
  '2026-10-29',
  1,
  { '2026-10-30': { kind: 'holiday', label: 'Holiday' } }
), '2026-11-02');
assert.strictEqual(plan.shiftVisibleDay(
  ['2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03'],
  '2026-10-29',
  -1
), '2026-10-28');
assert.strictEqual(plan.shiftVisibleDay(
  ['2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03'],
  '2026-11-03',
  1
), '2026-11-04');
assert.strictEqual(plan.shiftVisibleDay(
  ['2026-11-02', '2026-11-03', '2026-11-04'],
  '2026-10-20',
  -2
), '2026-10-16');

const windowed = plan.devWindow({
  fields: { status: { name: 'Dev-Developing' } },
  changelog: {
    histories: [
      { created: '2026-10-27T15:00:00.000+0000', items: [{ field: 'status', fromString: 'Dev-Pending', toString: 'Dev-Developing' }] },
    ],
  },
});
assert.strictEqual(windowed.devStarted, '2026-10-27');
assert.strictEqual(windowed.leftDev, '');

const built = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  colour: 'commitment',
  rows: 'person',
  tickets: [
    ticket({ key: 'NFS-A', status: 'Dev-Developing', phase: 'Developing', estimate: 5, devStarted: '2026-10-27', developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-B', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe', priority: 'High' }),
    ticket({ key: 'NFS-C', status: 'Dev-Pending', estimate: 20, developer: 'Ada Lowe', priority: 'Low' }),
    ticket({ key: 'NFS-D', status: 'Closed', estimate: 10, developer: 'Ada Lowe', phase: 'Closed' }),
    ticket({ key: 'NFS-E', status: 'Prod-Groomed', estimate: 4, developer: 'Ben Cho', phase: 'Product' }),
  ],
});

assert.ok(built.days.length);
assert.ok(built.days.every(day => day.dow !== 'S'));
assert.ok(!built.days.some(day => day.iso === '2026-10-31' || day.iso === '2026-11-01'));
assert.ok(built.days.some(day => day.iso === '2026-10-30'));
assert.strictEqual(built.capacityDays, 7);
assert.strictEqual(built.horizonEnd, horizon);
const ada = built.people.find(group => group.name === 'Ada Lowe');
const bar = key => ada.tickets.find(item => item.key === key);
assert.strictEqual(bar('NFS-A').bar.start, '2026-10-26');
assert.strictEqual(bar('NFS-A').bar.end, '2026-10-30');
assert.strictEqual(bar('NFS-B').bar.start, '2026-11-02');
assert.strictEqual(bar('NFS-B').bar.end, '2026-11-03');
assert.ok(bar('NFS-C').bar, 'a ticket that starts before the horizon stays on the calendar');
assert.strictEqual(bar('NFS-C').bar.start, '2026-11-04');
assert.strictEqual(bar('NFS-D').timelineSource, 'estimate');
assert.strictEqual(bar('NFS-D').timelineDays, 10);
assert.strictEqual(bar('NFS-D').bar.start, '2026-10-16');
assert.strictEqual(bar('NFS-D').bar.end, '2026-10-29');
assert.strictEqual(bar('NFS-D').forward, false);
assert.strictEqual(bar('NFS-A').timelineSource, 'estimate');
const watchTickets = [
  ticket({ key: 'GL-1', status: 'Dev-Developing', phase: 'Developing', estimate: 2, devStarted: '2026-10-01', developer: 'Ada Lowe' }),
  ticket({ key: 'GL-2', status: 'Dev-Developing', phase: 'Developing', estimate: 5, devStarted: today, developer: 'Ada Lowe' }),
  ticket({ key: 'GL-3', status: 'Dev-CR / Merge', phase: 'Developing', estimate: 3, actual: 8, hasActual: true, developer: 'Ada Lowe' }),
  ticket({ key: 'GL-4', status: 'Closed', phase: 'Closed', estimate: 2, actual: 2, hasActual: true, developer: 'Ada Lowe' }),
  ticket({ key: 'GL-5', status: 'Closed', phase: 'Closed', estimate: 2, actual: 6, hasActual: true, developer: 'Ada Lowe' }),
  ticket({ key: 'GL-6', status: 'Dev-Pending', phase: 'Developer Pending', estimate: 1, developer: 'Ada Lowe' }),
];
const behindPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  phases: ['Developing', 'Developer Pending'],
  watch: { behind: true },
  overrides: { 'GL-6': '2026-10-01' },
  tickets: watchTickets,
});
assert.deepStrictEqual(behindPlan.people[0].tickets.map(item => item.key).sort(), ['GL-1', 'GL-6']);
assert.strictEqual(behindPlan.behindCount, 2);
assert.strictEqual(behindPlan.overCount, 2);
const overPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  phases: ['Developing'],
  watch: { over: true },
  tickets: watchTickets,
});
assert.deepStrictEqual(overPlan.people[0].tickets.map(item => item.key).sort(), ['GL-3', 'GL-5']);
const bothPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  watch: { behind: true, over: true },
  tickets: watchTickets,
});
assert.deepStrictEqual(bothPlan.people[0].tickets.map(item => item.key).sort(), ['GL-1', 'GL-3', 'GL-5']);
assert.strictEqual(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  phases: ['Developing'],
  tickets: watchTickets,
}).shown, 3);
assert.ok(ada.load >= 27);
assert.ok(ada.unscheduledDays === 0 || ada.unscheduledDays === 20);
assert.deepStrictEqual(ada.tickets.map(item => item.key).filter(key => key === 'NFS-B' || key === 'NFS-C'), ['NFS-B', 'NFS-C']);

const ordered = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  order: { 'Ada Lowe': ['NFS-A', 'NFS-C', 'NFS-B'] },
  tickets: [
    ticket({ key: 'NFS-A', status: 'Dev-Developing', phase: 'Developing', estimate: 5, devStarted: '2026-10-27', developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-B', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe', priority: 'High' }),
    ticket({ key: 'NFS-C', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe', priority: 'Low' }),
  ],
});
const orderedAda = ordered.people[0];
const orderedBar = key => orderedAda.tickets.find(item => item.key === key);
assert.deepStrictEqual(orderedAda.tickets.map(item => item.key), ['NFS-A', 'NFS-C', 'NFS-B']);
assert.strictEqual(orderedBar('NFS-C').bar.start, '2026-11-02');
assert.strictEqual(orderedBar('NFS-B').bar.start, '2026-11-04');

const reflowed = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  order: { 'Ada Lowe': ['NFS-C', 'NFS-A', 'NFS-B'] },
  tickets: [
    ticket({ key: 'NFS-A', status: 'Dev-Developing', phase: 'Developing', estimate: 5, devStarted: '2026-10-27', developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-B', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe', priority: 'High' }),
    ticket({ key: 'NFS-C', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe', priority: 'Low' }),
  ],
});
const reflowBar = key => reflowed.people[0].tickets.find(item => item.key === key);
assert.deepStrictEqual(reflowed.people[0].tickets.map(item => item.key), ['NFS-C', 'NFS-A', 'NFS-B']);
assert.strictEqual(reflowBar('NFS-C').bar.start, '2026-10-29');
assert.strictEqual(reflowBar('NFS-C').bar.end, '2026-10-30');
assert.strictEqual(reflowBar('NFS-A').bar.start, '2026-11-02');
assert.strictEqual(reflowBar('NFS-A').bar.end, '2026-11-06');
assert.strictEqual(reflowBar('NFS-B').bar, null);
assert.deepStrictEqual(plan.movedKeys(['NFS-A', 'NFS-B', 'NFS-C'], 2, 1), ['NFS-A', 'NFS-C', 'NFS-B']);
assert.strictEqual(plan.movedKeys(['NFS-A', 'NFS-B'], 0, 1), null);
assert.deepStrictEqual(
  plan.reorderVisible(['NFS-A', 'NFS-H', 'NFS-B'], ['NFS-A', 'NFS-B'], ['NFS-B', 'NFS-A']),
  ['NFS-B', 'NFS-H', 'NFS-A']
);

const pinned = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  overrides: { 'NFS-E': '2026-11-01' },
  tickets: [ticket({ key: 'NFS-E', status: 'Prod-Groomed', estimate: 4, developer: 'Ben Cho' })],
});
const ben = pinned.people[0].tickets[0];
assert.strictEqual(ben.bar.start, '2026-11-02');
assert.strictEqual(ben.bar.pinned, true);

const effortPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [
    ticket({ key: 'NFS-P', status: 'PQA-Pending', phase: 'QA', estimate: 8, actual: 2, hasActual: true, developer: 'Ada Lowe', leftDev: '2026-10-28' }),
    ticket({ key: 'NFS-Q', status: 'QA-Pending', phase: 'QA', estimate: 3, actual: null, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-C0', status: 'Closed', phase: 'Closed', estimate: 8, actual: 0, hasActual: true, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-DEP', status: 'Dev-Pending Deployment', estimate: 10, actual: 4, hasActual: true, developer: 'Ben Cho' }),
    ticket({ key: 'NFS-OLD', status: 'Closed', phase: 'Closed', estimate: 2, developer: 'Ada Lowe', leftDev: '2024-01-05' }),
  ],
  overrides: { 'NFS-OLD': '2026-11-03' },
});
const effortAda = key => effortPlan.people.find(group => group.name === 'Ada Lowe').tickets.find(item => item.key === key);
const effortBen = effortPlan.people.find(group => group.name === 'Ben Cho').tickets[0];
assert.strictEqual(effortAda('NFS-P').timelineSource, 'actual');
assert.strictEqual(effortAda('NFS-P').bar.start, '2026-10-27');
assert.strictEqual(effortAda('NFS-P').bar.end, '2026-10-28');
assert.strictEqual(effortAda('NFS-Q').timelineSource, 'estimate');
assert.strictEqual(effortAda('NFS-Q').bar.start, '2026-10-27');
assert.strictEqual(effortAda('NFS-Q').bar.end, '2026-10-29');
assert.strictEqual(effortAda('NFS-C0').bar, null);
assert.strictEqual(effortAda('NFS-OLD').bar.start, '2026-11-03');
assert.strictEqual(effortAda('NFS-OLD').bar.pinned, true);
assert.strictEqual(effortBen.timelineDays, 4);
assert.strictEqual(effortBen.bar.start, '2026-10-29');
assert.strictEqual(effortBen.bar.end, '2026-11-03');
const startBoard = plan.renderReleasePlanBoard(effortPlan, { columns: { start: true, end: true, est: true, actual: true } });
assert.match(startBoard, /class="plan-start" type="date" value="2026-10-27"/);
assert.match(startBoard, /class="plan-end-date" type="date" value="2026-10-28" readonly/);
assert.match(startBoard, /class="plan-start is-set" type="date" value="2026-11-03"/);
assert.doesNotMatch(startBoard, /plan-end-date is-set/);
assert.match(startBoard, /aria-readonly="true"/);
assert.match(startBoard, /data-planned="2026-10-27"/);
assert.ok(startBoard.indexOf('>Start<') < startBoard.indexOf('Dev<br>estimate'));
assert.ok(startBoard.indexOf('Dev<br>estimate') < startBoard.indexOf('Dev<br>actual'));
assert.ok(startBoard.indexOf('Dev<br>actual') < startBoard.indexOf('>End<'));
assert.match(startBoard, /aria-label="Start date for NFS-P"/);
assert.match(startBoard, /aria-label="End date for NFS-P"/);
const datedOrder = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  order: { 'Ada Lowe': ['NFS-A', 'NFS-B'] },
  overrides: { 'NFS-B': '2026-10-20' },
  tickets: [
    ticket({ key: 'NFS-A', status: 'Dev-Pending', estimate: 1, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-B', status: 'Dev-Pending', estimate: 1, developer: 'Ada Lowe' }),
  ],
});
assert.deepStrictEqual(datedOrder.people[0].tickets.map(item => item.key), ['NFS-B', 'NFS-A']);
const feedbackTop = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [
    ticket({ key: 'NFS-A', status: 'Dev-Pending', estimate: 1, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-R', status: 'Replied', phase: 'Rejected / Replied', estimate: null, actual: null, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-J', status: 'Rejected', phase: 'Rejected / Replied', estimate: 2, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-Z', status: 'Rejected', phase: 'Rejected / Replied', estimate: 4, actual: 0, hasActual: true, developer: 'Ada Lowe' }),
  ],
});
assert.deepStrictEqual(feedbackTop.people[0].tickets.map(item => item.key), ['NFS-R', 'NFS-Z', 'NFS-J', 'NFS-A']);
assert.strictEqual(feedbackTop.people[0].tickets[0].bar, null);
assert.ok(feedbackTop.people[0].tickets.find(item => item.key === 'NFS-J').bar);
assert.match(startBoard, /2d actual/);

const pastFreeze = plan.buildReleasePlan({
  today: '2026-12-02',
  capacityThrough: '2027-02-04',
  viewThrough: '2027-04-15',
  zoom: 'day',
  overrides: { 'NFS-G': '2026-10-15' },
  milestones: [
    { id: 'SC', date: '2026-11-05', label: 'SC', color: '#185FA5' },
    { id: 'FF', date: '2027-02-04', label: 'FF', color: '#185FA5' },
    { id: 'GA', date: '2027-04-15', label: 'GA', color: '#185FA5' },
  ],
  tickets: [ticket({ key: 'NFS-G', status: 'Prod-Groomed', estimate: 8, developer: 'Ben Cho', commitment: 'Opportunistic' })],
});
assert.ok(pastFreeze.days[0].iso <= '2026-10-15', 'the grid keeps room before a bar dragged earlier than the default window');
assert.ok(pastFreeze.days.some(day => day.iso === '2027-02-04' && day.milestone && day.milestone.id === 'FF'));
assert.ok(pastFreeze.days[pastFreeze.days.length - 1].iso >= '2027-04-15', 'day zoom runs through General Availability, past Feature Freeze');
assert.strictEqual(pastFreeze.people[0].tickets[0].bar.start, '2026-10-15');
const longBar = plan.buildReleasePlan({
  today: '2026-12-02',
  capacityThrough: '2027-02-04',
  viewThrough: '2027-04-15',
  zoom: 'day',
  tickets: [ticket({ key: 'NFS-LONG', status: 'Dev-Pending', estimate: 80, developer: 'Ben Cho' })],
});
assert.ok(longBar.people[0].tickets[0].bar.end > '2027-02-04', 'a bar that starts before Feature Freeze continues past it');
assert.ok(longBar.days.some(day => day.iso === longBar.people[0].tickets[0].bar.end));

const hidden = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  hideUnused: true,
  tickets: [
    ticket({ key: 'NFS-Q', status: 'Dev-Developing', phase: 'Developing', estimate: 30, developer: 'Ben Cho', devStarted: today }),
    ticket({ key: 'NFS-R', status: 'Dev-Pending', phase: 'Developer Pending', estimate: 4, developer: 'Ben Cho' }),
    ticket({ key: 'NFS-Z', status: 'Closed', phase: 'Closed', estimate: 3, developer: 'Ben Cho' }),
  ],
});
assert.strictEqual(hidden.shown, 2);
assert.strictEqual(hidden.total, 3);
assert.ok(hidden.people[0].unscheduledDays >= 4);

const html = plan.renderReleasePlanBoard(built, {
  columns: { prd: true, dev: true, qa: false, est: true, developer: true, status: true },
  linkBase: 'https://jira.example',
});
assert.match(html, /plan-bar/);
assert.match(html, /plan-row-grip/);
assert.match(html, /class="plan-ignore"/);
assert.match(html, /data-dev="Ada Lowe"/);
assert.ok(html.indexOf('NFS-B') < html.indexOf('NFS-C'));
assert.match(html, /data-plan-edit="summary"/);
assert.match(html, /data-plan-edit="status"/);
assert.match(html, /data-field="cf_devest"/);
assert.doesNotMatch(html, /class="plan-days"/);
assert.doesNotMatch(html, />Days</);
assert.match(html, /is-frozen/);
assert.match(html, /NFS-A/);
const nameOnly = plan.layoutColumns({ prd: true, est: true, developer: true, status: true }, 'name');
assert.strictEqual(nameOnly.cols[0].id, 'name');
assert.strictEqual(nameOnly.cols[0].frozen, true);
assert.strictEqual(nameOnly.cols[1].frozen, false);
assert.strictEqual(nameOnly.frozenWidth, 478);
assert.ok(!nameOnly.cols.some(col => col.id === 'days'));
const throughHidden = plan.layoutColumns({ est: true }, 'prd');
assert.strictEqual(throughHidden.cols.filter(col => col.frozen).pop().id, 'name');
const daysShown = plan.layoutColumns({ est: false }, 'prd');
assert.strictEqual(daysShown.cols.filter(col => col.frozen).pop().id, 'days');
const daysEdit = plan.renderReleasePlanBoard(built, {
  columns: { prd: true, dev: true, qa: true, est: false, developer: true, status: true },
  freezeThrough: 'none',
  linkBase: 'https://jira.example',
});
assert.match(daysEdit, /data-field="cf_devest"/);
assert.match(daysEdit, /data-plan-edit="cf_product"/);
assert.match(daysEdit, /data-plan-edit="cf_dev"/);
assert.match(daysEdit, /data-plan-edit="assignee"/);
assert.doesNotMatch(daysEdit, /is-frozen/);
const estCount = (daysEdit.match(/data-field="cf_devest"/g) || []).length;
const ticketCount = (daysEdit.match(/class="plan-key"/g) || []).length;
assert.strictEqual(estCount, ticketCount);
assert.match(html, /https:\/\/jira\.example\/browse\/NFS-A/);
assert.match(html, /is-today/);
assert.match(html, /Development/);
assert.match(html, /plan-ticket-count" title="5 tickets">5 tickets</);
assert.match(html, /plan-person">Ada Lowe<\/span><span class="plan-ticket-count" title="4 tickets">4 tickets</);
assert.match(html, /plan-person">Ben Cho<\/span><span class="plan-ticket-count" title="1 ticket">1 ticket</);
assert.match(html, /class="plan-caps"/);
assert.match(html, /Dev estimate/);
assert.match(html, /working days/);
assert.match(html, /Ada Lowe's Dev estimate/);
assert.doesNotMatch(html, /<script/i);

const root = path.join(__dirname, '..');
const dashboard = fs.readFileSync(path.join(root, 'dashboard.html'), 'utf8');
const proxy = fs.readFileSync(path.join(root, 'proxy.js'), 'utf8');
const writeUi = fs.readFileSync(path.join(root, 'lib', 'jira-write-ui.js'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'lib', 'menu.js'), 'utf8');
assert.match(dashboard, /\/lib\/release-plan\.js/);
assert.match(dashboard, /id="nav-\$\{esc\(page\.id\)\}"/);
assert.match(menu, /id: 'release-plan'/);
assert.match(dashboard, /id="page-release-plan"/);
assert.match(dashboard, /'release-plan'/);
assert.match(proxy, /\/lib\/release-plan\.js/);
assert.match(dashboard, /plan-freeze-btn/);
assert.match(dashboard, /plan-row-grip/);
assert.match(dashboard, /jira-dashboard.release-plan-order/);
assert.match(dashboard, /planResetOrder/);
assert.match(dashboard, /ReleasePlan\.movedKeys/);
assert.match(dashboard, /planClearPinsFor/);
assert.match(dashboard, /planSetFreeze/);
assert.match(dashboard, /ticketActions: function \(ticket\) \{ return ticketRowTools\(ticket\.key, ticket\.summary\); \}/);
const planSrc = fs.readFileSync(path.join(root, 'lib', 'release-plan.js'), 'utf8');
assert.match(planSrc, /view\.ticketActions/);
assert.match(planSrc, /plan-line' \+ planStatusTone/);
assert.match(writeUi, /S\.page === 'release-plan'/);
assert.match(writeUi, /is-bounced/);
assert.match(dashboard, /function isBouncedStatus/);
assert.match(dashboard, /\.b-bounced/);
assert.match(dashboard, /--bounced-row: #fef7f7/);
assert.match(dashboard, /background: var\(--bounced-row\)/);
const bouncedBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  colour: 'commitment',
  rows: 'person',
  tickets: [ticket({ key: 'NFS-R', status: 'Replied', phase: 'Rejected / Replied', estimate: 1 })],
}), { columns: { status: true }, linkBase: 'https://jira.example' });
assert.match(bouncedBoard, /plan-line is-bounced/);
assert.match(bouncedBoard, /plan-field-btn is-bounced/);
const qaBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  colour: 'commitment',
  rows: 'person',
  tickets: [ticket({ key: 'NFS-Q', status: 'QA-Pending', phase: 'QA', estimate: 1 })],
}), { columns: { status: true }, linkBase: 'https://jira.example' });
assert.match(qaBoard, /plan-line is-qa/);
assert.match(qaBoard, /plan-field-btn is-qa/);
assert.match(dashboard, /function isQaStatus/);
assert.match(dashboard, /\.b-qa/);
assert.match(dashboard, /--qa-row: #f7fbf4/);
assert.match(dashboard, /background: var\(--qa-row\)/);
assert.match(writeUi, /is-qa/);
const closedBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  colour: 'commitment',
  rows: 'person',
  tickets: [ticket({ key: 'NFS-C2', status: 'Closed', phase: 'Closed', estimate: 1 })],
}), { columns: { status: true }, linkBase: 'https://jira.example' });
assert.match(closedBoard, /plan-line is-closed/);
assert.match(closedBoard, /plan-field-btn is-closed/);
assert.match(dashboard, /function isClosedStatus/);
assert.match(dashboard, /\.b-closed/);
assert.match(dashboard, /--closed-row: #e4f1d8/);
assert.match(dashboard, /background: var\(--closed-row\)/);
assert.match(writeUi, /is-closed/);

const blocked = {
  '2026-10-30': { kind: 'holiday', label: 'Holiday' },
  '2026-11-02': { kind: 'vacation', label: 'Vacation' },
};
assert.strictEqual(plan.countWeekdays(today, horizon, blocked), 5);
assert.strictEqual(plan.moveWorkingDays('2026-10-29', 1, blocked), '2026-11-03');
const offPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  closures: { 'ada lowe': blocked },
  tickets: [ticket({ key: 'NFS-OFF', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe' })],
});
const offAda = offPlan.people[0];
assert.strictEqual(offAda.capacity, 5);
assert.strictEqual(offAda.tickets[0].bar.start, '2026-10-29');
assert.strictEqual(offAda.tickets[0].bar.end, '2026-11-03');
assert.ok(offPlan.legend.some(item => item.label === 'Holiday'));
assert.ok(offPlan.legend.some(item => item.label === 'Vacation'));
const offBoard = plan.renderReleasePlanBoard(offPlan, { columns: { est: true } });
assert.match(offBoard, /plan-off is-holiday/);
assert.match(offBoard, /plan-off is-vacation/);
assert.match(offBoard, /title="Holiday"/);
assert.match(offBoard, /title="Vacation"/);
assert.doesNotMatch(offBoard, /is-weekend/);
assert.doesNotMatch(offBoard, /plan-dow">S</);
assert.strictEqual((offBoard.match(/class="plan-bar /g) || []).length, 2);
assert.match(offBoard, /plan-bar-bridge/);
assert.match(offBoard, /is-cont-start/);
assert.match(offBoard, /is-cont-end/);
const partialBlocked = { '2026-10-30': { kind: 'vacation', label: 'Vacation · 4 hours', hours: 4 } };
assert.strictEqual(plan.countWeekdays(today, horizon, partialBlocked), 6.5);
const partialPlan = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  size: 'L',
  closures: { 'ada lowe': partialBlocked },
  tickets: [ticket({ key: 'NFS-HRS', status: 'Dev-Pending', estimate: 2, developer: 'Ada Lowe' })],
});
const partialAda = partialPlan.people[0];
assert.strictEqual(partialAda.capacity, 6.5);
assert.strictEqual(partialAda.tickets[0].bar.start, '2026-10-29');
assert.strictEqual(partialAda.tickets[0].bar.end, '2026-11-02');
assert.ok(partialAda.tickets[0].bar.endFraction < 1);
const partialBoard = plan.renderReleasePlanBoard(partialPlan, { columns: { est: true } });
assert.match(partialBoard, /plan-off is-vacation is-partial/);
assert.match(partialBoard, /title="Vacation · 4 hours"/);
assert.doesNotMatch(partialBoard, /plan-bar-bridge/);
const weekendBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  zoom: 'day',
  milestones: [{ id: 'FF', date: '2026-10-31', label: 'Feature Freeze', color: '#185FA5' }],
  tickets: [ticket({ key: 'NFS-WK', status: 'Dev-Pending', estimate: 3, developer: 'Ada Lowe' })],
}), { columns: { est: true } });
assert.match(weekendBoard, /data-iso="2026-10-30"/);
assert.match(weekendBoard, /plan-ms[^>]*>FF</);
assert.doesNotMatch(weekendBoard, /data-iso="2026-10-31"/);
assert.doesNotMatch(weekendBoard, /data-iso="2026-11-01"/);
assert.strictEqual((weekendBoard.match(/class="plan-bar[^"]*"[^>]*data-key="NFS-WK"/g) || []).length, 1);
assert.doesNotMatch(weekendBoard, /plan-bar-bridge/);
assert.match(dashboard, /plan-bar-bridge/);

const byProject = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  projects: ['GL'],
  tickets: [
    ticket({ key: 'GL-1', projectKey: 'GL', estimate: 2, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-9', projectKey: 'NFS', estimate: 2, developer: 'Ada Lowe' }),
  ],
});
assert.strictEqual(byProject.shown, 1);
assert.strictEqual(byProject.total, 2);
assert.strictEqual(byProject.people[0].tickets[0].key, 'GL-1');

const everyProject = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  projects: [],
  tickets: [
    ticket({ key: 'GL-1', projectKey: 'GL', estimate: 1, developer: 'Ada Lowe' }),
    ticket({ key: 'NFS-9', projectKey: 'NFS', estimate: 1, developer: 'Ben Cho' }),
  ],
});
assert.strictEqual(everyProject.shown, 2);

const fromTicketKey = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  projects: ['FAA'],
  tickets: [ticket({ key: 'FAA-4', estimate: 1, developer: 'Ada Lowe' })],
});
assert.strictEqual(fromTicketKey.shown, 1);

assert.match(dashboard, /id="plan-project-filter-btn"/);
assert.match(dashboard, /id="plan-project-filter-options"/);
assert.match(dashboard, /function planToggleProject/);
assert.match(dashboard, /function selectAllPlanProjects/);
assert.match(dashboard, /function clearPlanProjects/);
assert.match(dashboard, /projects: state\.projects\.length \? state\.projects : null/);
assert.match(planSrc, /opts\.projects/);
assert.match(planSrc, /projectKeyOf/);

const byScope = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  scopes: ['Committed'],
  tickets: [
    ticket({ key: 'GL-1', commitment: 'Committed', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-2', commitment: 'Stretch', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-3', commitment: '', developer: 'Ben Cho', estimate: 1 }),
  ],
});
assert.strictEqual(byScope.shown, 1);
assert.strictEqual(byScope.people[0].tickets[0].key, 'GL-1');

const byDeveloper = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  query: 'lowe',
  tickets: [
    ticket({ key: 'GL-1', developer: 'Ada Lowe', summary: 'Period balances', estimate: 1 }),
    ticket({ key: 'NFS-2', developer: 'Ben Cho', summary: 'Other work', estimate: 1 }),
  ],
});
assert.strictEqual(byDeveloper.shown, 1);
assert.strictEqual(byDeveloper.people[0].name, 'Ada Lowe');

const byTicket = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  query: 'GL-1',
  tickets: [
    ticket({ key: 'GL-1', developer: 'Ada Lowe', summary: 'Period balances', estimate: 1 }),
    ticket({ key: 'NFS-2', developer: 'Ada Lowe', summary: 'Other work', estimate: 1 }),
  ],
});
assert.strictEqual(byTicket.shown, 1);
assert.strictEqual(byTicket.people[0].tickets[0].key, 'GL-1');

const bySummary = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  query: 'balances',
  tickets: [
    ticket({ key: 'GL-1', developer: 'Ada Lowe', summary: 'Period balances', estimate: 1 }),
    ticket({ key: 'NFS-2', developer: 'Ada Lowe', summary: 'Other work', estimate: 1 }),
  ],
});
assert.strictEqual(bySummary.shown, 1);
assert.strictEqual(bySummary.people[0].tickets[0].key, 'GL-1');

assert.match(dashboard, /id="plan-scope-filter-btn"/);
assert.match(dashboard, /function planToggleScope/);
assert.match(dashboard, /function clearPlanScopes/);
assert.match(dashboard, /Ticket or developer/);
assert.match(dashboard, /scopes: state\.scopes\.length \? state\.scopes : null/);
assert.match(planSrc, /scopeLabelOf/);
assert.match(planSrc, /ticket\.developer/);

const grid = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [ticket({ key: 'GL-9', commitment: 'Committed', estimate: 3, actual: 1, hasActual: true, developer: 'Ada Lowe' })],
}), {
  columns: { scope: true, est: true, actual: true },
  linkBase: 'https://jira.example',
});
assert.match(grid, /Scope<br>commitment/);
assert.match(grid, /Dev<br>estimate/);
assert.match(grid, /Dev<br>actual/);
assert.match(grid, /data-plan-edit="cf_scope"/);
assert.match(grid, />Committed</);
assert.match(grid, /data-field="cf_devest"/);
assert.match(grid, /data-field="cf_devact"/);
assert.deepStrictEqual(
  plan.layoutColumns({ scope: true, est: true, actual: true }, 'all').cols.map(col => col.id),
  ['name', 'scope', 'est', 'actual']
);
assert.deepStrictEqual(
  plan.layoutColumns({ scope: true, start: true, est: true, actual: true, end: true }, 'all').cols.map(col => col.id),
  ['name', 'scope', 'start', 'est', 'actual', 'end']
);
const visible = plan.layoutColumns({ scope: true, est: true, actual: true, developer: true, status: true }, 'all');
assert.strictEqual(visible.metaWidth, 938);
assert.strictEqual(visible.cols.find(col => col.id === 'est').width, 64);
assert.strictEqual(visible.cols.find(col => col.id === 'actual').width, 64);
assert.strictEqual(visible.cols.find(col => col.id === 'name').width, 478);
assert.strictEqual(visible.cols.find(col => col.id === 'scope').width, 108);
assert.strictEqual(plan.headerValue(ticket({ key: 'GL-9', product: '', developer: '', assignee: 'Ada Lowe', estimate: null, actual: null, status: '' }), 'ticket'), 'GL-9');
assert.strictEqual(plan.headerValue(ticket({ type: 'Epic' }), 'type'), 'Epic');
assert.strictEqual(plan.headerValue(ticket({ type: '' }), 'type'), 'No type');
assert.strictEqual(plan.headerValue(ticket({ product: '' }), 'prd'), 'Unassigned');
assert.strictEqual(plan.headerValue(ticket({ developer: 'Ada Lowe', assignee: 'Ada Lowe' }), 'qa'), 'None');
assert.strictEqual(plan.headerValue(ticket({ developer: 'Ada Lowe', assignee: 'Uma Shah' }), 'qa'), 'Uma Shah');
assert.strictEqual(plan.headerValue(ticket({ estimate: 3 }), 'est'), '3d');
assert.strictEqual(plan.headerValue(ticket({ estimate: null }), 'est'), 'No estimate');
assert.strictEqual(plan.headerValue(ticket({ actual: 1.5, hasActual: true }), 'actual'), '1.5d');
assert.strictEqual(plan.headerValue(ticket({ actual: null }), 'actual'), 'No actual');
const headerFiltered = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  headerFilters: { developer: ['Ben Cho'], est: ['1d'] },
  tickets: [
    ticket({ key: 'GL-1', developer: 'Ben Cho', estimate: 1, status: 'Dev-Pending', commitment: 'Stretch' }),
    ticket({ key: 'GL-2', developer: 'Ben Cho', estimate: 3, status: 'Dev-Pending', commitment: 'Stretch' }),
    ticket({ key: 'GL-3', developer: 'Ada Lowe', estimate: 1, status: 'Dev-Pending', commitment: 'Committed' }),
  ],
});
assert.strictEqual(headerFiltered.shown, 1);
assert.strictEqual(headerFiltered.people[0].tickets[0].key, 'GL-1');
const headerScope = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  scopes: ['Stretch'],
  headerFilters: { status: ['Dev-Pending'] },
  tickets: [
    ticket({ key: 'GL-1', developer: 'Ada Lowe', estimate: 1, status: 'Dev-Pending', commitment: 'Stretch' }),
    ticket({ key: 'GL-2', developer: 'Ada Lowe', estimate: 1, status: 'Closed', commitment: 'Stretch', phase: 'Closed' }),
    ticket({ key: 'GL-3', developer: 'Ada Lowe', estimate: 1, status: 'Dev-Pending', commitment: 'Committed' }),
  ],
});
assert.strictEqual(headerScope.shown, 1);
assert.strictEqual(headerScope.people[0].tickets[0].key, 'GL-1');
const headerBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [ticket({ key: 'GL-9', commitment: 'Committed', estimate: 3, actual: 1, hasActual: true, developer: 'Ada Lowe' })],
}), {
  columns: { prd: true, dev: true, scope: true, est: true, actual: true, developer: true, status: true },
  headerFilters: { developer: ['Ada Lowe'], scope: ['Committed'] },
});
assert.match(headerBoard, /class="plan-h-filter" data-plan-filter="type" data-plan-col="type"/);
assert.match(headerBoard, /Filter issue type/);
assert.match(headerBoard, /class="plan-h-filter" data-plan-filter="ticket" data-plan-col="name"/);
const typeFiltered = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  headerFilters: { type: ['Epic'] },
  tickets: [
    ticket({ key: 'GL-1', type: 'Epic', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-2', type: 'Enhancement', developer: 'Ada Lowe', estimate: 1 }),
  ],
});
assert.strictEqual(typeFiltered.shown, 1);
assert.strictEqual(typeFiltered.people[0].tickets[0].key, 'GL-1');
assert.match(headerBoard, /class="plan-h-filter has-filter" data-plan-filter="developer" data-plan-col="dev"/);
assert.match(headerBoard, /class="plan-h-filter has-filter" data-plan-filter="developer" data-plan-col="developer"/);
assert.match(headerBoard, /class="plan-h-filter has-filter" data-plan-filter="scope" data-plan-col="scope"/);
assert.match(headerBoard, /data-plan-filter="prd"/);
assert.match(headerBoard, /data-plan-filter="est"/);
assert.match(headerBoard, /data-plan-filter="actual"/);
assert.match(headerBoard, /data-plan-filter="status"/);
assert.match(dashboard, /id="plan-col-filter-pop"/);
assert.match(dashboard, /function planOpenColFilter/);
assert.match(dashboard, /function planHeaderState/);
const headerCounts = plan.phaseCardCounts([
  ticket({ key: 'GL-1', phase: 'QA', developer: 'Ben Cho' }),
  ticket({ key: 'GL-2', phase: 'QA', developer: 'Ada Lowe' }),
], { headerFilters: { developer: ['Ben Cho'] } });
assert.strictEqual(headerCounts.QA, 1);
assert.match(grid, /title="Work"/);
assert.match(grid, /title="Committed"/);
const phaseCounts = plan.phaseCardCounts([
  ticket({ key: 'GL-1', phase: 'QA', projectKey: 'GL', summary: 'Ledger close' }),
  ticket({ key: 'GL-2', phase: 'Closed', projectKey: 'GL' }),
  ticket({ key: 'NFS-3', phase: 'Rejected / Replied', projectKey: 'NFS' }),
  ticket({ key: 'GL-4', phase: 'Developing', projectKey: 'GL' }),
  ticket({ key: 'GL-5', phase: 'QA', projectKey: 'GL', summary: 'Other' }),
], { projects: ['GL'], query: 'ledger' });
assert.strictEqual(phaseCounts.QA, 1);
assert.strictEqual(phaseCounts.Closed, 0);
assert.strictEqual(phaseCounts['Rejected / Replied'], 0);
assert.match(dashboard, /id="plan-phase-cards"/);
assert.match(dashboard, /id="plan-watch-behind"/);
assert.match(dashboard, /id="plan-watch-over"/);
assert.match(dashboard, /function planSetWatch/);
assert.match(dashboard, /watch: \{ behind: !!state\.watchBehind, over: !!state\.watchOver \}/);
assert.match(planSrc, /function isBehindSchedule/);
assert.match(planSrc, /function isOverEstimate/);
assert.match(dashboard, /stat-card is-mini/);
assert.match(dashboard, /planTogglePhase\(this\.value, this\.checked, true\)/);
assert.match(dashboard, /data-col="scope"/);
assert.match(dashboard, /data-col="actual"/);
assert.match(dashboard, /data-col="start"/);
assert.match(dashboard, /data-col="end" checked/);
assert.doesNotMatch(dashboard, /data-col="prd" checked/);
assert.doesNotMatch(dashboard, /data-col="dev" checked/);
assert.match(dashboard, /prd: false, dev: false, qa: false/);
assert.match(dashboard, /scope,start,est,actual,end,developer,status/);
assert.ok(dashboard.indexOf('data-col="start"') < dashboard.indexOf('data-col="est"'));
assert.ok(dashboard.indexOf("id: 'start', label: 'Through start'") < dashboard.indexOf("id: 'est', label: 'Through dev estimate'"));
assert.match(dashboard, /\.plan-end \{ display: flex/);
assert.match(planSrc, /plan-end-date/);
assert.match(dashboard, /function planStartChanged/);
assert.match(dashboard, /Through scope commitment/);
assert.match(dashboard, /onclick="planExport\(\)"/);
assert.match(dashboard, /id="plan-ignored"/);
assert.match(dashboard, /function planIgnoreTicket/);
assert.match(dashboard, /function planSetIgnoredOnly/);
assert.match(dashboard, /Show only ignored/);
assert.match(dashboard, /Back to the plan/);
const ignoredOnlyBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [ticket({ key: 'NFS-19853', estimate: 1, developer: 'Ada Lowe' })],
}), { columns: { est: true }, ignoredOnly: true });
assert.match(ignoredOnlyBoard, /data-plan-restore="1"/);
assert.match(ignoredOnlyBoard, /Restore NFS-19853/);
assert.doesNotMatch(ignoredOnlyBoard, /Ignore NFS-19853/);
const ignoredEmpty = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [],
}), { emptyText: 'None of the ignored tickets are on this release.' });
assert.match(ignoredEmpty, /None of the ignored tickets are on this release/);
assert.match(dashboard, /function planRestoreTicket/);
assert.doesNotMatch(dashboard, /if \(\/\^epic\$\/i\.test\(type\)\) return/);
const epicBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [ticket({ key: 'NFS-EP', type: 'Epic', summary: 'Roadmap folder', estimate: 3, developer: 'Ada Lowe' })],
}), { columns: { est: true } });
assert.match(epicBoard, /plan-type type-epic" title="Epic"/);
assert.ok(epicBoard.indexOf('type-epic') < epicBoard.indexOf('plan-key'));
assert.doesNotMatch(epicBoard, />Epic</);
const enhBoard = plan.renderReleasePlanBoard(plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  tickets: [ticket({ key: 'NFS-EN', type: 'Enhancement', summary: 'A change', estimate: 1, developer: 'Ada Lowe' })],
}), { columns: { est: true } });
assert.match(enhBoard, /plan-type type-enh" title="Enhancement"/);
assert.doesNotMatch(enhBoard, />Enhancement</);
assert.ok(enhBoard.indexOf('type-enh') < enhBoard.indexOf('plan-key'));
assert.match(epicBoard, /class="plan-ignore"[^>]*data-key="NFS-EP"/);
assert.match(epicBoard, /plan-ignore-cell/);
assert.doesNotMatch(epicBoard, />Ignore</);
assert.match(epicBoard, /Roadmap folder/);
const keptIgnore = plan.mergePlanTransfer(
  { ignored: { 'N2027.R1': ['GL-1'] } },
  { release: 'N2027.R1', pins: {} },
  'N2027.R1'
);
assert.deepStrictEqual(keptIgnore.ignored['N2027.R1'], ['GL-1']);
const replacedIgnore = plan.mergePlanTransfer(
  { ignored: { 'N2027.R1': ['GL-1'], 'N2026.R2': ['NFS-9'] } },
  { release: 'N2027.R1', ignored: ['NFS-19853', 'nope'] },
  'N2027.R1'
);
assert.deepStrictEqual(replacedIgnore.ignored['N2027.R1'], ['NFS-19853']);
assert.deepStrictEqual(replacedIgnore.ignored['N2026.R2'], ['NFS-9']);
assert.strictEqual(replacedIgnore.stats.ignored, 1);
const clearedIgnore = plan.mergePlanTransfer(
  { ignored: { 'N2027.R1': ['GL-1'] } },
  { release: 'N2027.R1', ignored: [] },
  'N2027.R1'
);
assert.strictEqual(clearedIgnore.ignored['N2027.R1'], undefined);
assert.strictEqual(clearedIgnore.stats.clearedIgnored, 1);
assert.match(dashboard, /id="plan-import-file"/);
assert.match(dashboard, /id="plan-transfer"/);
assert.match(dashboard, /function planImportText/);
assert.match(dashboard, /function planTransferConfirm/);
assert.strictEqual(plan.planFileName('General Ledger', 'namandeep.heer', new Date(2026, 11, 3, 16, 30, 45)), 'General-Ledger-namandeep.heer-20261203-163045.json');
assert.strictEqual(plan.planFileName('NetSuite', 'namandeep.heer', new Date(2026, 11, 3, 16, 30, 45)), 'NetSuite-namandeep.heer-20261203-163045.json');
assert.match(dashboard, /ReleasePlan\.buildPlanTeamFile\(/);
assert.match(dashboard, /Each checked team is saved as its own file/);

const stored = {
  pins: { 'N2027.R1': { 'GL-1': '2026-12-01', 'GL-2': '2026-12-02' }, 'N2026.R2': { 'NFS-9': '2026-11-01' } },
  order: { 'N2027.R1': { 'Ada Lowe': ['GL-1', 'GL-2'], 'Bea Kim': ['GL-8'] } },
};
const merged = plan.mergePlanTransfer(stored, {
  kind: 'jira-dashboard.release-plan',
  release: 'N2027.R1',
  pins: { 'GL-2': '2026-12-09', 'GL-3': null, 'nope': '2026-12-01', 'GL-4': '2026-13-40' },
  order: { 'Ada Lowe': ['GL-4', 'GL-1'], 'Bea Kim': [] },
  view: { zoom: 'week', cols: { qa: true }, phases: ['QA', 'Closed', ''] },
}, 'N2027.R1');
assert.strictEqual(merged.ok, true);
assert.strictEqual(merged.pins['N2027.R1']['GL-1'], '2026-12-01');
assert.strictEqual(merged.pins['N2027.R1']['GL-2'], '2026-12-09');
assert.strictEqual(merged.pins['N2027.R1']['GL-3'], undefined);
assert.strictEqual(merged.pins['N2026.R2']['NFS-9'], '2026-11-01');
assert.deepStrictEqual(merged.order['N2027.R1']['Ada Lowe'], ['GL-4', 'GL-1']);
assert.strictEqual(merged.order['N2027.R1']['Bea Kim'], undefined);
assert.strictEqual(stored.pins['N2027.R1']['GL-2'], '2026-12-02');
assert.strictEqual(merged.viewPatch.zoom, 'week');
assert.deepStrictEqual(merged.viewPatch.cols, { qa: true });
assert.deepStrictEqual(merged.viewPatch.phases, ['QA', 'Closed']);
assert.strictEqual(merged.stats.skipped, 2);
const untouched = plan.mergePlanTransfer(stored, { release: 'N2027.R1', pins: {}, order: {} }, 'N2027.R1');
assert.strictEqual(untouched.ok, true);
assert.strictEqual(untouched.stats.pins, 0);
assert.strictEqual(untouched.stats.clearedPins, 0);
assert.strictEqual(untouched.pins['N2027.R1']['GL-1'], '2026-12-01');
assert.strictEqual(untouched.pins['N2027.R1']['GL-2'], '2026-12-02');
const otherRelease = plan.mergePlanTransfer(stored, {
  releases: { 'N2026.R2': { pins: { 'NFS-1': '2026-11-02' } } },
}, 'N2027.R1');
assert.strictEqual(otherRelease.pins['N2026.R2']['NFS-9'], '2026-11-01');
assert.strictEqual(otherRelease.pins['N2026.R2']['NFS-1'], '2026-11-02');
assert.strictEqual(otherRelease.pins['N2027.R1']['GL-1'], '2026-12-01');
assert.deepStrictEqual(otherRelease.viewPatch, {});
const rejected = plan.mergePlanTransfer(stored, { kind: 'other' }, 'N2027.R1');
assert.strictEqual(rejected.ok, false);
const fallback = plan.mergePlanTransfer(stored, { pins: { 'GL-7': '2026-12-03' } }, 'N2027.R1');
assert.strictEqual(fallback.pins['N2027.R1']['GL-7'], '2026-12-03');
assert.strictEqual(fallback.pins['N2027.R1']['GL-1'], '2026-12-01');

const projectFile = plan.buildPlanProjectFile({
  release: 'R',
  projects: ['NFS'],
  tickets: [
    { key: 'NFS-1', projectKey: 'NFS', projectName: 'NetSuite' },
    { key: 'NFS-2', projectKey: 'NFS', projectName: 'NetSuite' },
    { key: 'GL-1', projectKey: 'GL', projectName: 'Ledger' },
  ],
  pins: { 'NFS-1': '2026-12-05', 'GL-1': '2026-12-08' },
  order: { 'Ada Lowe': ['NFS-2', 'GL-1', 'NFS-1'] },
  ignored: ['NFS-3', 'GL-9'],
  exportedBy: 'namandeep.heer',
  exportedAt: '2026-12-03T21:30:45.000Z',
});
assert.strictEqual(projectFile.ok, true);
assert.strictEqual(projectFile.file.projects.GL, undefined);
assert.strictEqual(projectFile.file.projects.NFS.name, 'NetSuite');
assert.strictEqual(projectFile.file.projects.NFS.pins['NFS-1'], '2026-12-05');
assert.strictEqual(projectFile.file.projects.NFS.pins['GL-1'], undefined);
assert.deepStrictEqual(projectFile.file.projects.NFS.order['Ada Lowe'], ['NFS-2', 'NFS-1']);
assert.deepStrictEqual(projectFile.file.projects.NFS.ignored, ['NFS-3']);
const described = plan.planFileProjects(projectFile.file, 'R');
assert.strictEqual(described.ok, true);
assert.strictEqual(described.explicit, true);
assert.deepStrictEqual(described.projects.map(item => item.key), ['NFS']);
const sideBySide = {
  pins: { R: { 'NFS-1': '2026-12-01', 'GL-1': '2026-12-02' } },
  order: { R: { 'Ada Lowe': ['NFS-1', 'GL-1', 'NFS-2'] } },
  ignored: { R: ['NFS-9', 'GL-9'] },
};
const importedNfs = plan.mergePlanProjects(sideBySide, projectFile.file, { release: 'R', projects: ['NFS'] });
assert.strictEqual(importedNfs.ok, true);
assert.strictEqual(importedNfs.pins.R['NFS-1'], '2026-12-05');
assert.strictEqual(importedNfs.pins.R['GL-1'], '2026-12-02');
assert.deepStrictEqual(importedNfs.order.R['Ada Lowe'], ['NFS-2', 'GL-1', 'NFS-1']);
assert.deepStrictEqual(importedNfs.ignored.R, ['GL-9', 'NFS-3']);
assert.strictEqual(sideBySide.pins.R['NFS-1'], '2026-12-01');
const ledgerFile = plan.buildPlanProjectFile({
  release: 'R',
  projects: ['GL'],
  tickets: [{ key: 'GL-1', projectKey: 'GL', projectName: 'Ledger' }],
  pins: { 'GL-1': '2026-12-20' },
  order: { 'Ada Lowe': ['GL-1'] },
  ignored: [],
  exportedBy: 'other.person',
});
const importedBoth = plan.mergePlanProjects(importedNfs, ledgerFile.file, { release: 'R', projects: ['GL'] });
assert.strictEqual(importedBoth.pins.R['NFS-1'], '2026-12-05');
assert.strictEqual(importedBoth.pins.R['GL-1'], '2026-12-20');
assert.deepStrictEqual(importedBoth.order.R['Ada Lowe'], ['NFS-2', 'GL-1', 'NFS-1']);
assert.deepStrictEqual(importedBoth.ignored.R, ['NFS-3']);
const legacyBoth = plan.mergePlanProjects(sideBySide, {
  kind: 'jira-dashboard.release-plan',
  release: 'R',
  pins: { 'NFS-1': '2026-12-11', 'GL-1': '2026-12-12' },
  order: { 'Ada Lowe': ['GL-1', 'NFS-1', 'NFS-2'] },
  ignored: ['NFS-8', 'GL-8'],
}, { release: 'R', projects: ['NFS'] });
assert.strictEqual(legacyBoth.ok, true);
assert.strictEqual(legacyBoth.pins.R['NFS-1'], '2026-12-11');
assert.strictEqual(legacyBoth.pins.R['GL-1'], '2026-12-02');
assert.deepStrictEqual(legacyBoth.order.R['Ada Lowe'], ['NFS-1', 'GL-1', 'NFS-2']);
assert.ok(legacyBoth.ignored.R.indexOf('GL-9') !== -1);
assert.ok(legacyBoth.ignored.R.indexOf('NFS-8') !== -1);
assert.ok(legacyBoth.ignored.R.indexOf('NFS-9') === -1);
const skippedProject = plan.mergePlanProjects(sideBySide, projectFile.file, { release: 'R', projects: [] });
assert.strictEqual(skippedProject.ok, false);

// A file is one team, with its projects and days off under it.
const teamFile = plan.buildPlanTeamFile({
  release: 'R',
  team: { id: 'tm_fin', name: 'Finance' },
  projects: ['NFS', 'GL'],
  daysOff: [
    { person: 'Ada Lowe', type: 'vacation', start: '2026-12-14', end: '2026-12-16', hours: null, note: 'Trip' },
    { person: 'Ben Cho', type: 'sick', start: '2026-12-01', end: '2026-11-01', hours: 4 },
    { person: '', start: '2026-12-01' },
    { person: 'Bad Date', start: 'soon' },
  ],
  tickets: [
    { key: 'NFS-1', projectKey: 'NFS', projectName: 'NetSuite' },
    { key: 'GL-1', projectKey: 'GL', projectName: 'Ledger' },
    { key: 'AP-1', projectKey: 'AP', projectName: 'Payables' },
  ],
  pins: { 'NFS-1': '2026-12-05', 'GL-1': '2026-12-08', 'AP-1': '2026-12-09' },
  dates: {
    'NFS-1': { start: '2026-12-01', end: '2026-12-04' },
    'GL-1': { start: '2026-12-08', end: '2026-12-10' },
    'AP-1': { start: 'nope', end: '2026-12-09' },
  },
  order: { 'Ada Lowe': ['GL-1', 'AP-1', 'NFS-1'] },
  ignored: ['GL-9', 'AP-9'],
  exportedBy: 'someone',
});
assert.strictEqual(teamFile.ok, true);
assert.strictEqual(teamFile.file.version, 3);
assert.strictEqual(teamFile.file.projects, undefined);
assert.deepStrictEqual(Object.keys(teamFile.file.teams), ['tm_fin']);
const finance = teamFile.file.teams.tm_fin;
assert.deepStrictEqual(Object.keys(finance), ['id', 'name', 'projects', 'daysOff']);
assert.strictEqual(finance.name, 'Finance');
assert.deepStrictEqual(Object.keys(finance.projects), ['NFS', 'GL']);
assert.strictEqual(finance.projects.GL.pins['GL-1'], '2026-12-08');
assert.deepStrictEqual(finance.projects.NFS.dates['NFS-1'], { start: '2026-12-01', end: '2026-12-04' });
assert.deepStrictEqual(finance.projects.GL.dates['GL-1'], { start: '2026-12-08', end: '2026-12-10' });
assert.strictEqual(finance.projects.GL.dates['AP-1'], undefined);
assert.strictEqual(finance.projects.GL.pins['AP-1'], undefined);
assert.deepStrictEqual(finance.projects.GL.ignored, ['GL-9']);
assert.deepStrictEqual(finance.daysOff, [
  { person: 'Ada Lowe', type: 'vacation', start: '2026-12-14', end: '2026-12-16', hours: null, note: 'Trip' },
  { person: 'Ben Cho', type: 'sick', start: '2026-12-01', end: '2026-12-01', hours: 4, note: '' },
]);
const looseFile = plan.buildPlanTeamFile({ release: 'R', projects: ['AP'], tickets: [{ key: 'AP-1', projectKey: 'AP' }] });
assert.deepStrictEqual(Object.keys(looseFile.file.teams), [plan.NO_TEAM_KEY]);
assert.strictEqual(looseFile.file.teams[plan.NO_TEAM_KEY].name, 'No team');
assert.deepStrictEqual(looseFile.file.teams[plan.NO_TEAM_KEY].daysOff, []);
const offOnly = plan.buildPlanTeamFile({ release: 'R', team: { id: 'tm_x', name: 'X' }, projects: [], daysOff: [{ person: 'Ada Lowe', start: '2026-12-14' }] });
assert.strictEqual(offOnly.ok, true);
assert.deepStrictEqual(offOnly.file.teams.tm_x.projects, {});
assert.strictEqual(plan.buildPlanTeamFile({ team: { id: 'tm_x' }, projects: [] }).ok, false);
const teamDescribed = plan.planFileTeams(teamFile.file, 'R');
assert.strictEqual(teamDescribed.ok, true);
assert.strictEqual(teamDescribed.teams.length, 1);
assert.strictEqual(teamDescribed.teams[0].key, 'tm_fin');
assert.deepStrictEqual(teamDescribed.teams[0].projects.map(item => item.key), ['NFS', 'GL']);
assert.strictEqual(teamDescribed.teams[0].daysOff, 2);
assert.strictEqual(teamDescribed.teams[0].people, 2);
assert.deepStrictEqual(plan.planFileTeams(projectFile.file, 'R').teams, []);
assert.strictEqual(plan.planFileTeams({ kind: 'other' }, 'R').ok, false);
assert.strictEqual(plan.planFileDaysOff(teamFile.file, 'tm_fin').daysOff.length, 2);
const datedImport = plan.mergePlanProjects({ pins: { R: { 'NFS-1': '2026-11-01' } }, order: {}, ignored: {} }, teamFile.file, { release: 'R', projects: ['NFS', 'GL'] });
assert.strictEqual(datedImport.pins.R['NFS-1'], '2026-12-05');
assert.strictEqual(datedImport.pins.R['GL-1'], '2026-12-08');
const datesOnly = plan.mergePlanProjects({ pins: {}, order: {}, ignored: {} }, {
  kind: 'jira-dashboard.release-plan',
  version: 3,
  release: 'R',
  teams: { tm: { id: 'tm', name: 'T', projects: { NFS: { key: 'NFS', name: 'NFS', keys: ['NFS-4'], pins: {}, dates: { 'NFS-4': { start: '2026-12-02', end: '2026-12-06' } }, order: {}, ignored: [] } }, daysOff: [] } },
}, { release: 'R', projects: ['NFS'] });
assert.strictEqual(datesOnly.pins.R['NFS-4'], '2026-12-02');
assert.match(dashboard, /function planExportDates/);
assert.match(dashboard, /dates: planExportDates\(draft\.tickets\)/);
assert.strictEqual(plan.planFileDaysOff(teamFile.file, 'tm_other'), null);
assert.strictEqual(plan.planFileDaysOff(projectFile.file, 'tm_fin'), null);
assert.deepStrictEqual(plan.planFileProjects(teamFile.file, 'R').projects.map(item => item.key), ['NFS', 'GL']);
const teamLocal = {
  pins: { R: { 'NFS-1': '2026-12-01', 'GL-1': '2026-12-02', 'AP-1': '2026-12-03' } },
  order: { R: { 'Ada Lowe': ['NFS-1', 'GL-1', 'AP-1'] } },
  ignored: { R: ['AP-9'] },
};
const teamImported = plan.mergePlanProjects(teamLocal, teamFile.file, { release: 'R', team: 'tm_fin', projects: ['NFS', 'GL'] });
assert.strictEqual(teamImported.ok, true);
assert.strictEqual(teamImported.pins.R['NFS-1'], '2026-12-05');
assert.strictEqual(teamImported.pins.R['GL-1'], '2026-12-08');
assert.strictEqual(teamImported.pins.R['AP-1'], '2026-12-03');
assert.deepStrictEqual(teamImported.ignored.R, ['AP-9', 'GL-9']);
assert.strictEqual(plan.mergePlanProjects(teamLocal, teamFile.file, { release: 'R', team: 'tm_other', projects: ['NFS'] }).ok, false);

const projectRows = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  rows: 'project',
  tickets: [
    ticket({ key: 'NFS-1', projectKey: 'NFS', projectName: 'NetSuite', projectColor: '#3D6E8A', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-3', projectKey: 'GL', projectName: 'General Ledger', projectColor: '#185FA5', developer: 'Ben Cho', estimate: 1 }),
    ticket({ key: 'GL-1', projectKey: 'GL', projectName: 'General Ledger', projectColor: '#185FA5', developer: 'Ada Lowe', estimate: 2 }),
  ],
});
assert.strictEqual(projectRows.rows, 'project');
assert.strictEqual(projectRows.shown, 3);
assert.deepStrictEqual(projectRows.groups.map(group => group.projectKey), ['GL', 'NFS']);
assert.deepStrictEqual(projectRows.groups[0].tickets.map(item => item.key), ['GL-3', 'GL-1']);
assert.strictEqual(projectRows.groups[0].name, 'General Ledger');
assert.strictEqual(projectRows.groups[0].ticketCount, 2);
assert.strictEqual(projectRows.groups[0].load, 3);
assert.deepStrictEqual(projectRows.people.map(group => group.name), ['Ada Lowe', 'Ben Cho']);

const projectOrder = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  rows: 'project',
  order: { 'Ada Lowe': ['GL-3', 'GL-1'] },
  tickets: [
    ticket({ key: 'GL-1', projectKey: 'GL', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-3', projectKey: 'GL', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-9', projectKey: 'GL', developer: '', estimate: 1 }),
  ],
});
assert.deepStrictEqual(projectOrder.groups[0].tickets.map(item => item.key), ['GL-3', 'GL-9', 'GL-1']);

const noProject = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  rows: 'project',
  tickets: [
    ticket({ key: 'loose', projectKey: '', developer: 'Ada Lowe', estimate: 1 }),
    ticket({ key: 'GL-1', projectKey: 'GL', projectName: 'General Ledger', developer: 'Ada Lowe', estimate: 1 }),
  ],
});
assert.deepStrictEqual(noProject.groups.map(group => group.projectKey), ['GL', '']);
assert.strictEqual(noProject.groups[1].name, 'No project');

const projectBoard = plan.renderReleasePlanBoard(projectRows, { collapsed: ['GL'], columns: { est: true } });
const glHeader = projectBoard.slice(projectBoard.indexOf('data-project="GL"'), projectBoard.indexOf('data-project="NFS"'));
assert.match(glHeader, /aria-expanded="false"/);
assert.match(glHeader, /General Ledger/);
assert.match(glHeader, /plan-project-count" title="2 tickets"/);
assert.doesNotMatch(glHeader, /data-key="GL-1"/);
assert.doesNotMatch(glHeader, /plan-off/);
assert.doesNotMatch(glHeader, /\d+\/\d+d/);
assert.match(projectBoard, /data-project="NFS" aria-expanded="true"/);
assert.match(projectBoard, /data-key="NFS-1"/);
assert.strictEqual(projectRows.shown, 3);
const noneBoard = plan.renderReleasePlanBoard(noProject, { collapsed: [''] });
assert.match(noneBoard, /data-project="" aria-expanded="false"/);
assert.match(noneBoard, /No project/);
assert.doesNotMatch(noneBoard, /data-key="loose"/);
assert.match(noneBoard, /data-key="GL-1"/);
assert.doesNotMatch(grid, /plan-group-toggle/);
assert.match(dashboard, /id="plan-rows-project"/);
assert.match(dashboard, /planSet\('rows','project'\)/);
assert.match(dashboard, /function planToggleProjectGroup/);
assert.match(dashboard, /function planGroupToggleClick/);
assert.match(dashboard, /jira-dashboard.release-plan-collapsed/);
assert.match(dashboard, /rows: \['person', 'ticket', 'project'\]/);
assert.match(dashboard, /rows === 'project'/);
assert.match(planSrc, /kind: 'project'/);

const openProject = plan.buildReleasePlan({
  today,
  capacityThrough: horizon,
  rows: 'project',
  order: { 'Ada Lowe': ['NFS-1', 'GL-1'] },
  tickets: [
    ticket({ key: 'NFS-1', projectKey: 'NFS', projectName: 'NetSuite', estimate: 20, developer: 'Ada Lowe' }),
    ticket({ key: 'GL-1', projectKey: 'GL', projectName: 'General Ledger', estimate: 4, developer: 'Ada Lowe' }),
  ],
});
const glGroup = openProject.groups.find(group => group.projectKey === 'GL');
assert.strictEqual(glGroup.load, 4);
assert.strictEqual(glGroup.unscheduledDays, 4);
const openBoard = plan.renderReleasePlanBoard(openProject, { columns: { est: true } });
const glMarkup = openBoard.slice(openBoard.indexOf('data-project="GL"'), openBoard.indexOf('data-project="NFS"'));
assert.match(glMarkup, /to distribute/);
assert.match(glMarkup, /aria-expanded="true"/);
assert.doesNotMatch(glMarkup, /\d+\/\d+d/);

const vm = require('vm');
const collapseSrc = dashboard.slice(dashboard.indexOf('function planCollapseMap'), dashboard.indexOf('function planTransferMessage'));
const clickSrc = dashboard.slice(dashboard.indexOf('function planGroupToggleClick'), dashboard.indexOf('function planEditClick'));
assert.match(collapseSrc, /function planToggleProjectGroup/);
assert.match(clickSrc, /plan-group-toggle/);
const storage = {};
const calls = [];
const focused = [];
const sandbox = {
  localStorage: {
    getItem(key) { return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null; },
    setItem(key, value) { storage[key] = String(value); },
  },
  document: {
    querySelector(selector) {
      return { focus() { focused.push(selector); } };
    },
  },
  window: { CSS: { escape: value => value } },
  planOverrideBucket: () => 'N2027.R1',
  renderReleasePlan(opts) { calls.push(opts); },
};
vm.createContext(sandbox);
vm.runInContext('const PLAN_COLLAPSE_KEY = "jira-dashboard.release-plan-collapsed";\n' + collapseSrc + '\n' + clickSrc + '\nthis.api = { planToggleProjectGroup, planCollapsed, planGroupToggleClick };', sandbox);
sandbox.api.planToggleProjectGroup('GL');
assert.deepStrictEqual(JSON.parse(storage['jira-dashboard.release-plan-collapsed']), { 'N2027.R1': ['GL'] });
assert.strictEqual(JSON.stringify(calls), JSON.stringify([{ keepScroll: true }]));
assert.deepStrictEqual(focused, ['#plan-board .plan-group-toggle[data-project="GL"]']);
sandbox.api.planToggleProjectGroup('');
assert.deepStrictEqual(JSON.parse(storage['jira-dashboard.release-plan-collapsed'])['N2027.R1'], ['GL', '']);
sandbox.api.planGroupToggleClick({
  target: { closest: (selector) => (selector === '.plan-group-toggle' ? { getAttribute: () => 'GL' } : null) },
  preventDefault() { this.prevented = true; },
});
assert.deepStrictEqual(JSON.parse(storage['jira-dashboard.release-plan-collapsed'])['N2027.R1'], ['']);
assert.strictEqual(calls.length, 3);
sandbox.api.planToggleProjectGroup('');
assert.deepStrictEqual(JSON.parse(storage['jira-dashboard.release-plan-collapsed']), {});

assert.match(dashboard, /function planLoadFile/);
assert.match(dashboard, /function planPersistIfChanged/);
assert.match(dashboard, /\/api\/release-plan/);
assert.match(proxy, /\/api\/release-plan/);
assert.match(proxy, /release-plan-store/);

const os = require('os');
const storeApi = require('../lib/release-plan-store');
const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-store-'));
const store = storeApi.createReleasePlanStore({ filePath: path.join(storeDir, 'release-plan.json') });
assert.deepStrictEqual(store.list(), { version: 1, releases: {} });
const saved = store.saveRelease('N2027.R1', {
  pins: { 'nfs-1': '2026-12-09', bad: 'tomorrow' },
  order: { 'Ada Lowe': ['NFS-1', 'nope'] },
  ignored: ['NFS-2'],
  collapsed: ['GL'],
  view: { rows: 'person', cols: { prd: false, end: true, qa: false }, phases: ['QA'] },
});
assert.strictEqual(saved.plan.pins['NFS-1'], '2026-12-09');
assert.strictEqual(saved.plan.pins.bad, undefined);
assert.deepStrictEqual(saved.plan.order['Ada Lowe'], ['NFS-1']);
assert.deepStrictEqual(saved.plan.ignored, ['NFS-2']);
assert.strictEqual(saved.plan.view.cols.prd, false);
assert.strictEqual(saved.plan.view.cols.end, true);
const again = storeApi.createReleasePlanStore({ filePath: path.join(storeDir, 'release-plan.json') });
assert.strictEqual(again.list().releases['N2027.R1'].pins['NFS-1'], '2026-12-09');
fs.rmSync(storeDir, { recursive: true, force: true });

console.log('release-plan: ok');
