/**
 * Teams, holidays, and days off.
 * Run: node scripts/test-resources.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const resources = require('../lib/resources');

const stored = {
  teams: [{
    id: 'tm_core',
    name: 'Core',
    devManager: 'Ada Lowe',
    prodManager: 'Rae Dawn',
    developers: [
      { name: 'Ada Lowe', country: 'Canada', province: 'QC' },
      { name: 'Ben Cho', country: 'Canada', province: 'Ontario' },
      { name: 'Sam Patel', country: 'India', province: 'QC' },
    ],
    qas: ['Uma Shah'],
  }],
  holidays: [
    { id: 'h1', name: 'Civic day', start: '2026-08-03', end: '2026-08-03', country: 'Canada', provinces: ['QC', 'ON'] },
    { id: 'h2', name: 'Quebec holiday', start: '2026-06-24', provinces: ['QC'] },
    { id: 'h3', name: 'Republic Day', start: '2026-01-26', country: 'India', provinces: [] },
  ],
  timeOff: [
    { id: 'o1', person: 'Ada Lowe', type: 'vacation', start: '2026-12-14', end: '2026-12-16' },
    { id: 'o2', person: 'Rae Dawn', type: 'sick', start: '2026-12-01', end: '2026-12-01' },
    { id: 'o3', person: 'Ben Cho', type: 'personal', start: '2026-12-18', end: '2026-12-21', note: 'Family' },
    { id: 'o4', person: 'Sam Patel', type: 'other', start: '2026-03-02', end: '2026-03-02' },
  ],
};

const data = resources.normalizeResources(stored);
assert.strictEqual(resources.personByName(data.people, 'Ben Cho').province, 'ON');
assert.strictEqual(resources.personByName(data.people, 'Sam Patel').province, '');
assert.strictEqual(resources.personByName(data.people, 'Ada Lowe').province, 'QC');
assert.strictEqual(data.teams[0].developers[1].country, undefined);
assert.strictEqual(data.people.filter(person => person.name === 'Ada Lowe').length, 1);
assert.deepStrictEqual(data.holidays[0].provinces, ['QC', 'ON']);
assert.strictEqual(data.holidays[1].country, 'Canada');

const index = resources.closureIndex(data);
assert.strictEqual(index['ada lowe']['2026-08-03'].kind, 'holiday');
assert.strictEqual(index['ada lowe']['2026-06-24'].label, 'Quebec holiday');
assert.ok(!index['ben cho']['2026-06-24']);
assert.strictEqual(index['ben cho']['2026-08-03'].kind, 'holiday');
assert.strictEqual(index['sam patel']['2026-01-26'].kind, 'holiday');
assert.ok(!index['sam patel']['2026-08-03']);
assert.strictEqual(index['ada lowe']['2026-12-14'].kind, 'vacation');
assert.strictEqual(index['ada lowe']['2026-12-14'].hours, 8);
assert.strictEqual(index['ada lowe']['2026-08-03'].hours, 8);
assert.strictEqual(index['ada lowe']['2026-12-16'].kind, 'vacation');
assert.ok(!index['ada lowe']['2026-12-13']);
assert.strictEqual(index['rae dawn']['2026-12-01'].kind, 'sick');
assert.ok(!index['rae dawn']['2026-08-03']);
assert.ok(!index['uma shah']);
assert.strictEqual(index['ben cho']['2026-12-19'].kind, 'personal');
assert.ok(index['ben cho']['2026-12-18'].label.indexOf('Family') !== -1);
assert.strictEqual(index['sam patel']['2026-03-02'].kind, 'other');
assert.strictEqual(resources.closuresFor(index, 'Ada Lowe')['2026-12-15'].kind, 'vacation');

const managerOnly = resources.normalizeResources({
  teams: [{ id: 'tm_lead', name: 'Lead', devManager: 'Nia Cole', devManagerCountry: 'Canada', devManagerProvince: 'Ontario', developers: [] }],
  holidays: [{ id: 'h9', name: 'Civic day', start: '2026-08-03', country: 'Canada', provinces: ['ON'] }],
  timeOff: [],
});
assert.strictEqual(resources.personLocation(managerOnly, 'Nia Cole').province, 'ON');
assert.strictEqual(managerOnly.teams[0].devManagerCountry, undefined);
const leadEdit = resources.renderPage(managerOnly, { section: 'teams', editor: { kind: 'team', id: 'tm_lead' }, people: { developers: ['Nia Cole'] } });
assert.match(leadEdit, /id="res-edit-dev-country"/);
assert.match(leadEdit, /id="res-edit-dev-province"[^>]*onchange="resourceTeamRefresh\(\)"/);
assert.match(leadEdit, /value="ON"/);
assert.match(leadEdit, /Ontario/);
assert.strictEqual(resources.closureIndex(managerOnly)['nia cole']['2026-08-03'].kind, 'holiday');
const indiaLead = resources.normalizeResources({
  teams: [{ id: 'tm_in', devManager: 'Sam', devManagerCountry: 'India', devManagerProvince: 'ON', developers: [] }],
});
assert.strictEqual(resources.personLocation(indiaLead, 'Sam').country, 'India');
assert.strictEqual(resources.personLocation(indiaLead, 'Sam').province, '');
const indiaLeadEdit = resources.renderPage(indiaLead, { section: 'teams', editor: { kind: 'team', id: 'tm_in' }, people: { developers: ['Sam'] } });
assert.match(indiaLeadEdit, /id="res-edit-dev-country"/);
assert.doesNotMatch(indiaLeadEdit, /id="res-edit-dev-province"/);
const leadWins = resources.normalizeResources({
  teams: [{
    id: 'tm_core',
    devManager: 'Ada Lowe',
    devManagerCountry: 'India',
    developers: [{ name: 'Ada Lowe', country: 'Canada', province: 'QC' }],
  }],
  holidays: stored.holidays,
});
const leadIndex = resources.closureIndex(leadWins);
assert.strictEqual(leadIndex['ada lowe']['2026-01-26'].kind, 'holiday');
assert.ok(!leadIndex['ada lowe']['2026-06-24']);

const shared = resources.normalizeResources({
  teams: [
    { id: 'a', name: 'A', devManager: 'Ada Lowe', developers: [{ name: 'Ben Cho', country: 'Canada', province: 'ON' }] },
    { id: 'b', name: 'B', devManager: 'Ben Cho', developers: [{ name: 'Ada Lowe', country: 'Canada', province: 'QC' }] },
  ],
});
assert.strictEqual(resources.personLocation(shared, 'Ada Lowe').province, 'QC');
assert.strictEqual(resources.personLocation(shared, 'Ben Cho').province, 'ON');
assert.strictEqual(shared.people.filter(person => person.name === 'Ben Cho').length, 1);
const changed = resources.syncPersonLocations(shared, [{
  name: 'Ada Lowe',
  origin: 'Ada Lowe',
  country: 'India',
  province: 'QC',
  shownCountry: 'Canada',
  shownProvince: 'QC',
}]);
assert.strictEqual(resources.personLocation(changed, 'Ada Lowe').country, 'India');
assert.strictEqual(changed.people.filter(person => person.name === 'Ada Lowe').length, 1);
assert.strictEqual(resources.personLocation(changed, 'Ben Cho').province, 'ON');
const swapped = resources.syncPersonLocations(shared, [{
  name: 'Ben Cho',
  origin: 'Ada Lowe',
  country: 'Canada',
  province: 'QC',
  shownCountry: 'Canada',
  shownProvince: 'QC',
}]);
assert.strictEqual(resources.personLocation(swapped, 'Ben Cho').province, 'ON');
assert.strictEqual(resources.personLocation(swapped, 'Ada Lowe').province, 'QC');
const savedKaveh = resources.syncPersonLocations({
  teams: [{ id: 'gl', name: 'GL', devManager: 'Kaveh Vakili', developers: [{ name: 'Mohamad Naji', country: 'Canada', province: 'QC' }] }],
}, [
  { name: 'Mohamad Naji', origin: 'Mohamad Naji', country: 'Canada', province: 'QC', shownCountry: 'Canada', shownProvince: 'QC' },
  { name: 'Kaveh Vakili', origin: 'Kaveh Vakili', country: 'Canada', province: 'QC', shownCountry: 'Canada', shownProvince: 'QC' },
]);
assert.strictEqual(resources.personLocation(savedKaveh, 'Kaveh Vakili').country, 'Canada');
assert.strictEqual(resources.personLocation(savedKaveh, 'Kaveh Vakili').province, 'QC');
assert.strictEqual(resources.personLocation(savedKaveh, 'Mohamad Naji').province, 'QC');
assert.strictEqual(savedKaveh.teams[0].devManagerCountry, undefined);
assert.strictEqual(savedKaveh.teams[0].developers[0].country, undefined);
const pinned = resources.normalizeResources({
  people: [{ name: 'Ada Lowe', country: 'Canada', province: 'QC' }],
  teams: [{ id: 'a', devManager: 'Ada Lowe', devManagerCountry: 'India', developers: [{ name: 'Ada Lowe', country: 'India', province: '' }] }],
});
assert.strictEqual(resources.personLocation(pinned, 'Ada Lowe').province, 'QC');

const renamed = resources.renamePerson(data, 'Ada Lowe', 'Ada Chen');
assert.strictEqual(renamed.timeOff.find(item => item.id === 'o1').person, 'Ada Chen');
assert.strictEqual(data.timeOff.find(item => item.id === 'o1').person, 'Ada Lowe');

// A team is linked to the projects picked for it.
assert.deepStrictEqual(data.teams[0].projects, []);
const linked = resources.normalizeResources({
  teams: [
    { id: 'tm_a', name: 'A', projects: ['GL', ' gl ', 'SPB', '', null] },
    { id: 'tm_b', name: 'B', projects: ['SPB'] },
    { id: 'tm_c', name: 'C' },
  ],
});
assert.deepStrictEqual(linked.teams[0].projects, ['GL', 'SPB']);
assert.deepStrictEqual(linked.teams[2].projects, []);
assert.deepStrictEqual(resources.teamsForProject(linked, 'spb').map(team => team.id), ['tm_a', 'tm_b']);
assert.deepStrictEqual(resources.teamsForProject(linked, 'NOPE'), []);
const led = resources.normalizeResources({
  teams: [
    { id: 'tm_n', name: 'NLA', projects: ['NFS'], devManager: 'Habib Faid', prodManager: 'Ryan Donaldson' },
    { id: 'tm_o', name: 'Other', projects: ['GL'], devManager: 'Kaveh Vakili', prodManager: 'Bhavin Topiwala' },
  ],
});
assert.deepStrictEqual(resources.leadersForProject(led, 'nfs'), { product: 'Ryan Donaldson', partner: 'Habib Faid' });
assert.deepStrictEqual(resources.leadersForProject(led, 'NOPE'), { product: '', partner: '' });
const namedProject = resources.normalizeResources({
  teams: [{ id: 'tm_a', name: 'AA', projects: ['Fixed Asset Accounting'], devManager: 'Kaveh Vakili', prodManager: 'Bhavin Topiwala' }],
});
assert.deepStrictEqual(resources.leadersForProject(namedProject, 'FAA', 'Fixed Asset Accounting'), {
  product: 'Bhavin Topiwala',
  partner: 'Kaveh Vakili',
});
assert.deepStrictEqual(resources.addTeam(linked).teams[3].projects, []);
const projectList = [{ key: 'GL', name: 'General Ledger' }, { key: 'AP', name: 'Payables' }];
const linkedList = resources.renderPage(linked, { section: 'teams', projects: projectList });
assert.match(linkedList, /<strong title="GL">General Ledger<\/strong>/);
assert.match(linkedList, /<strong title="SPB">SPB<\/strong>/);
assert.match(linkedList, /Pick a project/);
const linkedEdit = resources.renderPage(linked, { section: 'teams', projects: projectList, editor: { kind: 'team', id: 'tm_a' } });
assert.match(linkedEdit, /name="res-edit-project" value="GL" checked[^>]*> General Ledger \(GL\)/);
assert.match(linkedEdit, /name="res-edit-project" value="AP" onchange/);
assert.match(linkedEdit, /name="res-edit-project" value="SPB" checked/);
assert.match(linkedEdit, /id="res-project-error" role="alert" hidden/);
// A project linked to one team is not offered to another team.
const newTeamEdit = resources.renderPage(linked, { section: 'teams', projects: projectList, editor: { kind: 'team', id: 'new' } });
assert.doesNotMatch(newTeamEdit, /name="res-edit-project" value="GL"/);
assert.match(newTeamEdit, /name="res-edit-project" value="AP"/);
const otherTeamEdit = resources.renderPage(linked, { section: 'teams', projects: projectList, editor: { kind: 'team', id: 'tm_b' } });
assert.doesNotMatch(otherTeamEdit, /name="res-edit-project" value="GL"/);
assert.match(otherTeamEdit, /name="res-edit-project" value="SPB" checked/);
const allTaken = resources.renderPage(linked, { section: 'teams', projects: [{ key: 'GL', name: 'General Ledger' }], editor: { kind: 'team', id: 'tm_c' } });
assert.match(allTaken, /Every project is already linked to a team./);

const linkedError = resources.renderPage(linked, {
  section: 'teams',
  projects: projectList,
  editor: { kind: 'team', id: 'new', error: 'Pick at least one project for this team.', draft: { projects: [] } },
});
assert.match(linkedError, /id="res-project-error" role="alert">Pick at least one project for this team\./);
assert.doesNotMatch(linkedError, /name="res-edit-project"[^>]* checked/);

// Days off travel with the team in a release plan file.
assert.deepStrictEqual(resources.teamDaysOff(data, 'tm_core').map(item => item.person + ' ' + item.start), [
  'Ada Lowe 2026-12-14', 'Ben Cho 2026-12-18', 'Rae Dawn 2026-12-01', 'Sam Patel 2026-03-02',
]);
assert.deepStrictEqual(Object.keys(resources.teamDaysOff(data, 'tm_core')[0]), ['person', 'type', 'start', 'end', 'hours', 'note']);
assert.deepStrictEqual(resources.teamDaysOff(data, ''), []);
assert.deepStrictEqual(resources.teamDaysOff(data, 'tm_missing'), []);
const withOutsider = resources.normalizeResources(Object.assign({}, data, {
  timeOff: data.timeOff.concat([{ id: 'o9', person: 'Zed Other', type: 'vacation', start: '2026-12-02', end: '2026-12-02' }]),
}));
const swappedOff = resources.replaceTeamDaysOff(withOutsider, { id: 'tm_core' }, [
  { person: 'Ada Lowe', type: 'sick', start: '2027-01-05', end: '2027-01-05', hours: 4, note: '' },
  { person: '', start: '2027-01-06' },
]);
assert.strictEqual(swappedOff.matched, true);
assert.strictEqual(swappedOff.added, 1);
assert.strictEqual(swappedOff.removed, 4);
assert.deepStrictEqual(swappedOff.data.timeOff.map(item => item.person + ' ' + item.start + ' ' + item.hours), ['Zed Other 2026-12-02 null', 'Ada Lowe 2027-01-05 4']);
assert.strictEqual(withOutsider.timeOff.length, 5);
const byName = resources.replaceTeamDaysOff(withOutsider, { id: 'tm_elsewhere', name: 'core' }, []);
assert.strictEqual(byName.matched, true);
assert.deepStrictEqual(byName.data.timeOff.map(item => item.person), ['Zed Other']);
const unknownTeam = resources.replaceTeamDaysOff(withOutsider, { id: 'tm_elsewhere', name: 'Nope' }, [
  { person: 'Zed Other', type: 'vacation', start: '2027-02-01', end: '2027-02-02' },
]);
assert.strictEqual(unknownTeam.matched, false);
assert.strictEqual(unknownTeam.data.timeOff.length, 5);
assert.strictEqual(unknownTeam.data.timeOff.filter(item => item.person === 'Zed Other')[0].start, '2027-02-01');

const teamsHtml = resources.renderPage(data, {
  section: 'teams',
  people: {
    developers: ['Ada Lowe', 'Ben Cho', 'Sam Patel'],
    product: ['Rae Dawn'],
    qas: ['Uma Shah'],
  },
});
assert.match(teamsHtml, /Team Management/);
assert.match(teamsHtml, /Dev manager/);
assert.match(teamsHtml, /Prod manager/);
assert.match(teamsHtml, /Product QA/);
assert.match(teamsHtml, /class="res-grid/);
assert.match(teamsHtml, /class="res-devs"/);
assert.match(teamsHtml, /<th>Team<\/th><th>Projects<\/th><th>Dev manager<\/th><th>Prod manager<\/th><th>Developers<\/th><th>Product QAs<\/th>/);
assert.match(teamsHtml, /resourceOpenEditor\('team','tm_core'\)/);
assert.match(teamsHtml, /Ada Lowe/);
assert.match(teamsHtml, /Rae Dawn/);
assert.match(teamsHtml, /Uma Shah/);
assert.match(teamsHtml, /Quebec/);
assert.match(teamsHtml, /resourceOpenEditor\('team','new'\)/);
assert.doesNotMatch(teamsHtml, /res-tabs/);
assert.doesNotMatch(teamsHtml, /Statutory holidays/);
assert.doesNotMatch(teamsHtml, /Civic day/);
assert.doesNotMatch(teamsHtml, /resourceOpenEditor\('holiday','new'\)/);
assert.doesNotMatch(teamsHtml, /role="dialog"/);
assert.doesNotMatch(teamsHtml, /resourceSetTimeOff/);
assert.doesNotMatch(teamsHtml, /placeholder="Name on the Jira Developer field"/);

const holidaysHtml = resources.renderPage(data, { section: 'holidays' });
assert.match(holidaysHtml, /Holiday Management/);
assert.match(holidaysHtml, /Statutory holidays/);
assert.match(holidaysHtml, /Civic day/);
assert.match(holidaysHtml, /Canada · Quebec, Ontario/);
assert.match(holidaysHtml, /resourceOpenEditor\('holiday','new'\)/);
assert.match(holidaysHtml, /<th class="res-days">Days<\/th>/);
assert.match(holidaysHtml, /1 day, including the start and end dates/);
const rangedHolidays = resources.renderPage(resources.normalizeResources({
  teams: [],
  holidays: [
    { id: 'hx', name: 'Nakisa Holidays', start: '2026-12-28', end: '2026-12-31', country: 'Canada', provinces: ['ON'] },
    { id: 'hy', name: 'Untitled', start: '', end: '', country: 'Canada', provinces: [] },
  ],
  timeOff: [],
}), { section: 'holidays' });
assert.match(rangedHolidays, /2026-12-28 – 2026-12-31/);
assert.match(rangedHolidays, /4 days, including the start and end dates/);
assert.match(rangedHolidays, /<td class="res-days"><span title="4 days, including the start and end dates">4<\/span><\/td>/);
assert.doesNotMatch(holidaysHtml, /Add team/);
assert.doesNotMatch(holidaysHtml, /role="dialog"/);

const devEdit = resources.renderPage(data, {
  section: 'teams',
  editor: { kind: 'team', id: 'tm_core' },
  people: { developers: ['Ada Lowe', 'Ben Cho', 'Sam Patel'], product: ['Rae Dawn'], qas: ['Uma Shah'] },
});
assert.match(devEdit, /role="dialog"/);
assert.match(devEdit, /Edit team/);
assert.match(devEdit, /res-province/);
assert.match(devEdit, /value="QC"/);
assert.match(devEdit, /<option value="Ada Lowe" selected>Ada Lowe<\/option>/);
assert.match(devEdit, /<option value="Rae Dawn" selected>Rae Dawn<\/option>/);
assert.match(devEdit, /<option value="Uma Shah" selected>Uma Shah<\/option>/);
assert.match(devEdit, /id="res-edit-dev-country"/);
assert.match(devEdit, /resourceAddDevRow/);
assert.match(devEdit, /resourceAddQaRow/);

const indiaEdit = resources.renderPage(data, { section: 'holidays', editor: { kind: 'holiday', id: 'h3' } });
assert.match(indiaEdit, /Everyone in India/);
const canadaEdit = resources.renderPage(data, { section: 'holidays', editor: { kind: 'holiday', id: 'h1' } });
assert.match(canadaEdit, /Alberta/);
assert.match(canadaEdit, /checkbox/);
assert.match(canadaEdit, /value="QC" checked/);

const timeHtml = resources.renderPage(data, { section: 'time', today: '2026-12-02' });
assert.match(timeHtml, /Time Management/);
assert.match(timeHtml, /Add days off/);
assert.match(timeHtml, /All teams/);
assert.match(timeHtml, /Search a name/);
assert.match(timeHtml, /Dec 2026 – Nov 2027/);
assert.match(timeHtml, /resourceShiftYear\(-1\)/);
assert.match(timeHtml, /<th><span>Dec<\/span><small>2026<\/small><\/th><th><span>Jan<\/span><small>2027<\/small><\/th>/);
assert.doesNotMatch(timeHtml, /<th><span>Jan<\/span><small>2026<\/small><\/th>/);
assert.match(timeHtml, /Uma Shah/);
assert.match(timeHtml, /Product QA/);
assert.match(timeHtml, /resourceOpenMonth\(decodeURIComponent\('Ada%20Lowe'\),'2026-12'\)">3</);
assert.match(timeHtml, /class="res-count is-vacation" aria-label="Ada Lowe Dec 2026, 3 days"/);
assert.match(timeHtml, /class="res-count is-personal" aria-label="Ben Cho Dec 2026, 4 days"/);
assert.match(timeHtml, /class="res-count is-sick" aria-label="Rae Dawn Dec 2026, 1 day"/);
assert.match(timeHtml, /class="res-legend"/);
assert.match(timeHtml, /resourceOpenMonth\(decodeURIComponent\('Ben%20Cho'\),'2026-12'\)">4</);
assert.match(timeHtml, /resourceOpenMonth\(decodeURIComponent\('Rae%20Dawn'\),'2026-12'\)">1</);
assert.doesNotMatch(timeHtml, /2026-08/);
assert.doesNotMatch(timeHtml, /2026-06/);
assert.doesNotMatch(timeHtml, /Uma%20Shah'/);
assert.doesNotMatch(timeHtml, /resourceSetTimeView/);
assert.doesNotMatch(timeHtml, /Add province/);
const fullYear = resources.renderPage(data, { section: 'time', start: '2026-01' });
assert.match(fullYear, /<th><span>Jan<\/span><small>2026<\/small><\/th><th><span>Feb<\/span><small>2026<\/small><\/th>/);
assert.match(fullYear, /class="res-count is-holiday" aria-label="Ada Lowe Aug 2026, 1 day"/);
assert.match(fullYear, /class="res-count is-other" aria-label="Sam Patel Mar 2026, 1 day"/);
assert.match(fullYear, /resourceOpenMonth\(decodeURIComponent\('Ada%20Lowe'\),'2026-08'\)">1</);
assert.match(fullYear, /resourceOpenMonth\(decodeURIComponent\('Ada%20Lowe'\),'2026-06'\)">1</);
assert.match(fullYear, /resourceOpenMonth\(decodeURIComponent\('Ben%20Cho'\),'2026-08'\)">1</);
assert.doesNotMatch(fullYear, /Ben%20Cho'\),'2026-06'/);
assert.match(fullYear, /resourceOpenMonth\(decodeURIComponent\('Sam%20Patel'\),'2026-01'\)">1</);
assert.match(fullYear, /resourceOpenMonth\(decodeURIComponent\('Sam%20Patel'\),'2026-03'\)">1</);
const filtered = resources.renderPage(data, { section: 'time', today: '2026-12-02', query: 'Uma' });
assert.match(filtered, /Uma Shah/);
assert.doesNotMatch(filtered, /Ada Lowe/);
const quietYear = resources.renderPage(data, { section: 'time', start: '2025-01' });
assert.match(quietYear, /Jan 2025 – Dec 2025/);
assert.doesNotMatch(quietYear, /resourceOpenMonth/);
const adaDec = resources.renderPage(data, { section: 'time', today: '2026-12-02', editor: { kind: 'month', person: 'Ada Lowe', month: '2026-12' } });
assert.match(adaDec, /role="dialog"/);
assert.match(adaDec, /Ada Lowe · December 2026/);
assert.match(adaDec, /<li class="is-vacation">/);
assert.match(adaDec, /Vacation/);
assert.match(adaDec, /2026-12-14 – 2026-12-16/);
assert.match(adaDec, /3 days/);
assert.match(adaDec, /3 days off this month/);
assert.doesNotMatch(adaDec, /Civic day/);
assert.doesNotMatch(adaDec, /resourceSaveEditor/);
const adaAug = resources.renderPage(data, { section: 'time', today: '2026-12-02', editor: { kind: 'month', person: 'Ada Lowe', month: '2026-08' } });
assert.match(adaAug, /<li class="is-holiday">/);
assert.match(adaAug, /Holiday/);
assert.match(adaAug, /Civic day/);
assert.match(adaAug, /2026-08-03/);
const benDec = resources.renderPage(data, { section: 'time', today: '2026-12-02', editor: { kind: 'month', person: 'Ben Cho', month: '2026-12' } });
assert.match(benDec, /<li class="is-personal">/);
assert.match(benDec, /Personal/);
assert.match(benDec, /Family/);
assert.match(benDec, /4 days/);
const overlap = resources.normalizeResources({
  teams: data.teams,
  holidays: data.holidays.concat([{ id: 'hx', name: 'Extra', start: '2026-12-14', end: '2026-12-14', country: 'Canada', provinces: ['QC'] }]),
  timeOff: data.timeOff,
});
const overlapHtml = resources.renderPage(overlap, { section: 'time', today: '2026-12-02' });
assert.match(overlapHtml, /Ada%20Lowe'\),'2026-12'\)">3</);
const addHtml = resources.renderPage(data, { section: 'time', editor: { kind: 'timeoff', id: 'new', teamId: 'tm_core' } });
assert.match(addHtml, /class="res-pop-pair res-who-row"/);
assert.match(addHtml, /id="res-edit-team"/);
assert.match(addHtml, />Team</);
assert.match(addHtml, /title="Optional\. Filters the name list\."/);
assert.match(addHtml, /<option value="">All<\/option>/);
assert.match(addHtml, /<option value="tm_core" selected>Core<\/option>/);
assert.match(addHtml, /id="res-edit-person"/);
assert.match(addHtml, /placeholder="Search or select"/);
assert.match(addHtml, /aria-label="Show names"/);
assert.match(addHtml, /class="res-combo-btn"[^>]*>\s*<svg/);
assert.match(addHtml, /data-name="Uma Shah"/);
assert.match(addHtml, /id="res-edit-end"[^>]*data-mirror=""/);
assert.doesNotMatch(addHtml, /<select id="res-edit-person"/);
assert.match(addHtml, /role="dialog"/);
const openAdd = resources.renderPage(data, { section: 'time', today: '2026-12-02', editor: { kind: 'timeoff', id: 'new' } });
assert.match(openAdd, /<option value="">All<\/option>/);
assert.doesNotMatch(openAdd, /option value="tm_core" selected/);
assert.match(openAdd, /data-name="Ada Lowe"/);
const timeFromTab = resources.renderPage(data, { tab: 'time', teamId: 'tm_core' });
assert.match(timeFromTab, /Time Management/);

const added = resources.addTeam(data);
assert.strictEqual(added.teams.length, 2);
const withDev = resources.addDeveloper(added, added.teams[1].id);
assert.strictEqual(withDev.teams[1].developers.length, 1);
const withHoliday = resources.addHoliday(data);
assert.strictEqual(withHoliday.holidays.length, data.holidays.length + 1);
const toggled = resources.toggleProvince(withHoliday, withHoliday.holidays[withHoliday.holidays.length - 1].id, 'BC', true);
assert.ok(toggled.holidays.some(item => item.provinces.indexOf('BC') !== -1));

const dashboard = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.match(dashboard, /Resource planning/);
const configBody = dashboard.slice(dashboard.indexOf('id="nav-group-config"'), dashboard.indexOf('id="main"'));
assert.match(configBody, /id="nav-setup"/);
assert.match(configBody, /data-section="planning"[\s\S]*id="nav-resource-teams"[\s\S]*Team Management[\s\S]*id="nav-resource-holidays"[\s\S]*id="nav-resource-time"/);
assert.match(configBody, /id="nav-menu"/);
assert.match(dashboard, /id="nav-resource-teams"/);
assert.match(dashboard, /id="nav-resource-holidays"/);
assert.match(dashboard, /id="nav-resource-time"/);
assert.match(dashboard, /id="page-resource-teams"/);
assert.match(dashboard, /id="page-resource-holidays"/);
assert.match(dashboard, /id="page-resource-time"/);
assert.doesNotMatch(dashboard, /id="page-resources-config"/);
assert.match(dashboard, /\/lib\/resources\.js/);
assert.match(dashboard, /resources-config/);
assert.match(dashboard, /function renderResourcesConfig/);
assert.match(dashboard, /function resourceSection/);
assert.match(dashboard, /function resourceShiftYear/);
assert.match(dashboard, /function resourceOpenMonth/);
assert.match(dashboard, /function resourceTimeSearch/);
assert.match(dashboard, /function resourceFilterPerson/);
assert.match(dashboard, /function resourceTogglePersonList/);
assert.match(dashboard, /function resourceSyncOffEnd/);
assert.match(dashboard, /function resourceResolvePerson/);
assert.match(dashboard, /closures: planClosures\(\)/);
assert.match(dashboard, /draft\.mode === 'hours'/);
assert.match(dashboard, /item\.hours/);

const partial = resources.normalizeResources({
  teams: [],
  timeOff: [{ id: 'hx', person: 'Ada Lowe', type: 'vacation', start: '2026-12-02', end: '2026-12-05', hours: 4 }],
});
assert.strictEqual(partial.timeOff[0].hours, 4);
assert.strictEqual(partial.timeOff[0].start, '2026-12-02');
assert.strictEqual(partial.timeOff[0].end, '2026-12-02');
assert.strictEqual(resources.normalizeResources({
  timeOff: [{ id: 'o1', person: 'Ada Lowe', type: 'vacation', start: '2026-12-14', end: '2026-12-16' }],
}).timeOff[0].hours, null);
assert.strictEqual(resources.normalizeResources({
  timeOff: [{ id: 'h8', person: 'Ada Lowe', type: 'sick', start: '2026-12-02', end: '2026-12-04', hours: 8 }],
}).timeOff[0].end, '2026-12-02');
const stacked = resources.closureIndex(resources.normalizeResources({
  timeOff: [
    { person: 'Ada Lowe', type: 'vacation', start: '2026-12-02', end: '2026-12-02', hours: 4 },
    { person: 'Ada Lowe', type: 'personal', start: '2026-12-02', end: '2026-12-02', hours: 5 },
  ],
}));
assert.strictEqual(stacked['ada lowe']['2026-12-02'].hours, 8);
assert.strictEqual(resources.closureIndex(partial)['ada lowe']['2026-12-02'].hours, 4);
assert.ok(resources.closureIndex(partial)['ada lowe']['2026-12-02'].label.indexOf('4 hours') !== -1);
assert.ok(!resources.closureIndex(partial)['ada lowe']['2026-12-03']);

const hourData = resources.normalizeResources({
  teams: stored.teams,
  holidays: [],
  timeOff: [{ id: 'hx', person: 'Ada Lowe', type: 'vacation', start: '2026-12-02', end: '2026-12-02', hours: 4 }],
});
const hourHtml = resources.renderPage(hourData, { section: 'time', today: '2026-12-02' });
assert.match(hourHtml, /8 hours is a full day/);
assert.match(hourHtml, /aria-label="Ada Lowe Dec 2026, 0\.5 days"/);
assert.match(hourHtml, /resourceOpenMonth\(decodeURIComponent\('Ada%20Lowe'\),'2026-12'\)">0\.5</);
const hourMonth = resources.renderPage(hourData, {
  section: 'time',
  today: '2026-12-02',
  editor: { kind: 'month', person: 'Ada Lowe', month: '2026-12' },
});
assert.match(hourMonth, /4 hours/);
assert.match(hourMonth, /0\.5 days off this month/);
const hourEditor = resources.renderPage(data, {
  section: 'time',
  editor: { kind: 'timeoff', id: 'new', draft: { mode: 'hours', hours: '4', start: '2026-12-02' } },
});
assert.match(hourEditor, /<h3>Add days off<\/h3>/);
assert.match(hourEditor, /class="res-book-note"/);
assert.match(hourEditor, /name="res-edit-mode"/);
assert.match(hourEditor, /value="hours" checked/);
assert.match(hourEditor, /id="res-edit-hours"[^>]*value="4"/);
const defaultHours = resources.renderPage(data, {
  section: 'time',
  editor: { kind: 'timeoff', id: 'new', draft: { mode: 'hours' } },
});
assert.match(defaultHours, /id="res-edit-hours"[^>]*value="8"/);
const sameEnd = resources.renderPage(data, {
  section: 'time',
  editor: { kind: 'timeoff', id: 'new', draft: { start: '2026-12-03' } },
});
assert.match(sameEnd, /id="res-edit-end"[^>]*data-mirror="2026-12-03"[^>]*value="2026-12-03"/);
const keptEnd = resources.renderPage(data, {
  section: 'time',
  editor: { kind: 'timeoff', id: 'o1' },
});
assert.match(keptEnd, /id="res-edit-end"[^>]*value="2026-12-16"/);
assert.doesNotMatch(keptEnd, /data-mirror="2026-12-16"/);
assert.match(hourEditor, /8 hours is a full day/);
assert.doesNotMatch(hourEditor, /id="res-edit-end"/);
const dayEditor = resources.renderPage(data, { section: 'time', editor: { kind: 'timeoff', id: 'new' } });
assert.match(dayEditor, /<h3>Add days off<\/h3>/);
assert.match(dayEditor, /class="res-book-note"/);
assert.match(dayEditor, /value="days" checked/);
assert.match(dayEditor, /id="res-edit-end"/);
assert.doesNotMatch(dayEditor, /id="res-edit-hours"/);

const leaderStore = resources.normalizeResources({
  teams: [
    { id: 'tm_core', name: 'Core', devManager: 'Ada Lowe', prodManager: 'Uma Shah', developers: [], qas: [], projects: [] },
    { id: 'tm_other', name: 'Other', devManager: 'Sam Lee', prodManager: '', developers: [], qas: [], projects: [] },
  ],
  holidays: [{ id: 'h1', name: 'New Year', country: 'Canada', provinces: ['ON'], start: '2026-01-01', end: '2026-01-01' }],
  timeOff: [],
});
const edited = resources.normalizeResources(JSON.parse(JSON.stringify(leaderStore)));
edited.teams[0].name = 'Core renamed';
edited.teams[1].name = 'Other renamed';
edited.holidays = [];
edited.timeOff = [{ id: 'o9', person: 'Ada Lowe', type: 'vacation', start: '2026-12-02', end: '2026-12-02', hours: null }];
const adminKept = resources.retainResourcesForActor(leaderStore, edited, { role: 'admin', email: 'ada.lowe@example.com' });
assert.strictEqual(adminKept.teams.find(team => team.id === 'tm_core').name, 'Core renamed');
assert.strictEqual(adminKept.teams.find(team => team.id === 'tm_other').name, 'Other');
assert.strictEqual(adminKept.holidays.length, 1);
assert.strictEqual(adminKept.timeOff.length, 1);
assert.strictEqual(resources.teamLedBy(leaderStore.teams[0], { role: 'admin', email: 'ada.lowe@example.com' }), true);
assert.strictEqual(resources.teamLedBy(leaderStore.teams[1], { role: 'admin', email: 'ada.lowe@example.com' }), false);
const adminView = resources.renderPage(leaderStore, {
  access: { allTeams: false, ledTeamIds: ['tm_core'], holidays: false, time: true },
});
assert.match(adminView, /Core/);
assert.doesNotMatch(adminView, /Add team/);
const userTime = resources.renderPage(leaderStore, { section: 'time', access: { allTeams: false, ledTeamIds: [], holidays: false, time: false } });
assert.doesNotMatch(userTime, /Add days off/);
const booked = resources.normalizeResources({
  teams: leaderStore.teams,
  timeOff: [
    { id: 'o_ada', person: 'Ada Lowe', type: 'vacation', start: '2026-12-02', end: '2026-12-02' },
    { id: 'o_sam', person: 'Sam Lee', type: 'sick', start: '2026-12-03', end: '2026-12-03' },
  ],
});
const changedOff = JSON.parse(JSON.stringify(booked));
changedOff.timeOff = [
  { id: 'o_ada', person: 'Ada Lowe', type: 'personal', start: '2026-12-04', end: '2026-12-04' },
  { id: 'o_sam', person: 'Sam Lee', type: 'vacation', start: '2026-12-09', end: '2026-12-09' },
];
const mixedOff = resources.retainResourcesForActor(booked, changedOff, { role: 'admin', email: 'ada.lowe@example.com' });
assert.strictEqual(mixedOff.timeOff.find(item => item.person === 'Ada Lowe').type, 'personal');
assert.strictEqual(mixedOff.timeOff.find(item => item.person === 'Sam Lee').type, 'sick');
const wipedOff = JSON.parse(JSON.stringify(booked));
wipedOff.timeOff = [];
const keptOtherOff = resources.retainResourcesForActor(booked, wipedOff, { role: 'admin', email: 'ada.lowe@example.com' });
assert.deepStrictEqual(keptOtherOff.timeOff.map(item => item.person), ['Sam Lee']);
const leadAccess = { allTeams: false, ledTeamIds: ['tm_core'], holidays: false, time: true };
const leadTime = resources.renderPage(leaderStore, { section: 'time', today: '2026-12-02', access: leadAccess });
assert.match(leadTime, /Ada Lowe/);
assert.match(leadTime, /Uma Shah/);
assert.match(leadTime, /Sam Lee/);
assert.match(leadTime, /value="tm_other"/);
assert.match(leadTime, /teams you lead/);
const leadAdd = resources.renderPage(leaderStore, { section: 'time', access: leadAccess, editor: { kind: 'timeoff', id: 'new' } });
const leadAddPopup = leadAdd.slice(leadAdd.indexOf('id="res-edit-team"'));
assert.match(leadAddPopup, /data-name="Ada Lowe"/);
assert.match(leadAddPopup, /data-name="Uma Shah"/);
assert.doesNotMatch(leadAddPopup, /Sam Lee/);
assert.doesNotMatch(leadAddPopup, /value="tm_other"/);
const noTeamTime = resources.renderPage(leaderStore, { section: 'time', access: { allTeams: false, ledTeamIds: [], holidays: false, time: true } });
assert.match(noTeamTime, /Sam Lee/);
assert.match(noTeamTime, /Ada Lowe/);
assert.match(noTeamTime, /teams you lead/);
assert.doesNotMatch(noTeamTime, /Add days off/);
const otherMonth = resources.renderPage(booked, {
  section: 'time',
  access: leadAccess,
  editor: { kind: 'month', person: 'Sam Lee', month: '2026-12' },
});
assert.match(otherMonth, /Sam Lee/);
assert.doesNotMatch(otherMonth, /resourceOpenEditor\('timeoff','o_sam'\)/);
const ownMonth = resources.renderPage(booked, {
  section: 'time',
  access: leadAccess,
  editor: { kind: 'month', person: 'Ada Lowe', month: '2026-12' },
});
assert.match(ownMonth, /resourceOpenEditor\('timeoff','o_ada'\)/);
const droppedTeam = JSON.parse(JSON.stringify(leaderStore));
droppedTeam.teams = droppedTeam.teams.filter(team => team.id !== 'tm_core');
droppedTeam.teams[0].name = 'Other renamed';
droppedTeam.teams[0].developers = [{ name: 'Kai Moss' }];
const keptTeam = resources.retainResourcesForActor(leaderStore, droppedTeam, { role: 'admin', email: 'ada.lowe@example.com' });
assert.ok(keptTeam.teams.some(team => team.id === 'tm_core' && team.name === 'Core'));
assert.strictEqual(keptTeam.teams.find(team => team.id === 'tm_other').name, 'Other');
assert.deepStrictEqual(keptTeam.teams.find(team => team.id === 'tm_other').developers, []);
const contentEdit = JSON.parse(JSON.stringify(leaderStore));
contentEdit.teams[0].name = 'Core plus';
contentEdit.teams[0].developers = [{ name: 'Nia Cole' }];
contentEdit.teams[0].qas = ['Quinn Adey'];
contentEdit.teams.push({ id: 'tm_new', name: 'Extra', devManager: 'Ada Lowe', prodManager: '', developers: [], qas: [], projects: [] });
contentEdit.people = [{ name: 'Nia Cole', country: 'Canada', province: 'QC' }, { name: 'Sam Lee', country: 'Canada', province: 'BC' }];
const contentKept = resources.retainResourcesForActor(leaderStore, contentEdit, { role: 'admin', email: 'ada.lowe@example.com' });
assert.strictEqual(contentKept.teams.find(team => team.id === 'tm_core').name, 'Core plus');
assert.deepStrictEqual(contentKept.teams.find(team => team.id === 'tm_core').developers, [{ name: 'Nia Cole' }]);
assert.deepStrictEqual(contentKept.teams.find(team => team.id === 'tm_core').qas, ['Quinn Adey']);
assert.ok(!contentKept.teams.some(team => team.id === 'tm_new'));
assert.strictEqual(contentKept.people.find(person => person.name === 'Nia Cole').province, 'QC');
assert.ok(!contentKept.people.some(person => person.name === 'Sam Lee'));
const leadEditor = resources.renderPage(leaderStore, {
  access: { allTeams: false, ledTeamIds: ['tm_core'], holidays: false, time: true },
  editor: { kind: 'team', id: 'tm_core' },
  projects: [{ key: 'CORE', name: 'Core' }],
});
assert.match(leadEditor, /<h3>Edit team<\/h3>/);
assert.match(leadEditor, /Add developer/);
assert.match(leadEditor, /Add product QA/);
assert.doesNotMatch(leadEditor, /Remove team/);
assert.doesNotMatch(leadEditor, /id="res-edit-name"[^>]*disabled/);
assert.match(leadEditor, /Only a superadmin can add or remove a team/);
const otherEditor = resources.renderPage(leaderStore, {
  access: { allTeams: false, ledTeamIds: ['tm_core'], holidays: false, time: true },
  editor: { kind: 'team', id: 'tm_other' },
});
assert.doesNotMatch(otherEditor, /<h3>Edit team<\/h3>/);
const superEditor = resources.renderPage(leaderStore, { editor: { kind: 'team', id: 'tm_core' } });
assert.match(superEditor, /Remove team/);
assert.match(superEditor, /Add team/);
assert.match(dashboard, /if \(!resourceAccess\(\)\.allTeams\) return/);
assert.match(dashboard, /section\.hidden = !isAdmin\(\)/);
assert.match(dashboard, /function resourceMayLogPerson/);
assert.match(dashboard, /\.btn:disabled/);
assert.match(dashboard, /is-locked/);
assert.match(dashboard, /Only a superadmin can add, change, or delete a user/);
const planningBody = dashboard.slice(dashboard.indexOf('data-section="planning"'), dashboard.indexOf('id="main"'));
assert.match(planningBody, /id="nav-resource-holidays"[\s\S]*id="nav-resource-time"/);

console.log('resources: ok');
