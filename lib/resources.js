/**
 * Teams, statutory holidays, and days off.
 * Browser: window.Resources. Node: module.exports.
 *
 * Holidays are app-wide. A holiday can apply to more than one province.
 * Country and province belong to the person, stored once in `people`.
 * A developer or dev manager in Canada sees the holidays for that person's province.
 * Time off (vacation, sick, personal, other) is recorded for team managers and developers.
 * A booking is either whole days or hours on one date. 8 hours is a full day.
 */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Resources = api;
})(function () {
  'use strict';

  const DAY = 86400000;
  const FULL_DAY_HOURS = 8;
  const TIME_TYPES = ['vacation', 'sick', 'personal', 'other'];
  const TYPE_LABELS = {
    holiday: 'Holiday',
    vacation: 'Vacation',
    sick: 'Sick',
    personal: 'Personal',
    other: 'Other',
  };
  const COUNTRIES = [
    'Canada',
    'United States',
    'India',
    'United Kingdom',
    'France',
    'Germany',
    'Poland',
    'Romania',
    'Ukraine',
    'Pakistan',
    'Brazil',
    'Mexico',
  ];
  const CA_PROVINCES = [
    { code: 'AB', name: 'Alberta' },
    { code: 'BC', name: 'British Columbia' },
    { code: 'MB', name: 'Manitoba' },
    { code: 'NB', name: 'New Brunswick' },
    { code: 'NL', name: 'Newfoundland and Labrador' },
    { code: 'NS', name: 'Nova Scotia' },
    { code: 'NT', name: 'Northwest Territories' },
    { code: 'NU', name: 'Nunavut' },
    { code: 'ON', name: 'Ontario' },
    { code: 'PE', name: 'Prince Edward Island' },
    { code: 'QC', name: 'Quebec' },
    { code: 'SK', name: 'Saskatchewan' },
    { code: 'YT', name: 'Yukon' },
  ];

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
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return date.getUTCFullYear() + '-' + month + '-' + day;
  }

  function addDays(date, count) {
    return new Date(date.getTime() + count * DAY);
  }

  function norm(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function cleanName(value, max) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max || 80);
  }

  function cleanDate(value) {
    const text = String(value || '').slice(0, 10);
    return parseISO(text) ? text : '';
  }

  // null means a full day on every date in the range. A number is hours on that one date.
  function cleanHours(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    const stepped = Math.round(n * 2) / 2;
    if (stepped >= FULL_DAY_HOURS) return FULL_DAY_HOURS;
    return Math.max(0.5, stepped);
  }

  function formatAmount(value) {
    const rounded = Math.round(Number(value) * 100) / 100;
    if (!Number.isFinite(rounded)) return '0';
    return String(rounded);
  }

  function dayPhrase(value) {
    const text = formatAmount(value);
    return text === '1' ? '1 day' : text + ' days';
  }

  function hourPhrase(value) {
    const text = formatAmount(value);
    return text === '1' ? '1 hour' : text + ' hours';
  }

  function isCanada(country) {
    return norm(country) === 'canada';
  }

  function provinceCode(value) {
    const text = norm(value);
    if (!text) return '';
    const hit = CA_PROVINCES.find(item => item.code.toLowerCase() === text || item.name.toLowerCase() === text);
    return hit ? hit.code : '';
  }

  function makeId(prefix) {
    return prefix + Math.random().toString(36).slice(2, 10);
  }

  function cleanId(value, prefix, used) {
    let id = String(value || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) id = makeId(prefix);
    while (used.has(id)) id = makeId(prefix);
    used.add(id);
    return id;
  }

  // Project keys a team works on. This is the link between a team and its projects.
  function cleanProjects(value) {
    const keys = [];
    (Array.isArray(value) ? value : []).slice(0, 60).forEach(item => {
      const key = cleanName(item, 40);
      if (key && !keys.some(existing => norm(existing) === norm(key))) keys.push(key);
    });
    return keys;
  }

  function teamsForProject(resources, projectKey) {
    const key = norm(projectKey);
    if (!key) return [];
    return normalizeResources(resources).teams.filter(team => team.projects.some(item => norm(item) === key));
  }

  // Prod leader defaults Assignee: Product. Dev leader defaults Assignee: Development Partner.
  // projectName matches a team that stored the project title instead of its key.
  function actorKeys(actor) {
    const keys = [];
    function add(value) {
      const key = norm(value);
      if (key && keys.indexOf(key) === -1) keys.push(key);
    }
    const person = actor && typeof actor === 'object' ? actor : {};
    add(person.name);
    add(person.email);
    const local = String(person.email || '').split('@')[0];
    add(local);
    add(local.replace(/[._-]+/g, ' '));
    return keys;
  }

  // An admin may edit a team when they are its dev manager or prod manager.
  function teamLedBy(team, actor) {
    if (!team) return false;
    if (actor && actor.role === 'superadmin') return true;
    const keys = actorKeys(actor);
    return [team.devManager, team.prodManager].some(name => keys.indexOf(norm(name)) !== -1);
  }

  // An admin can change teams they lead. They cannot add or remove a team, and other teams stay as they were.
  function retainResourcesForActor(existing, incoming, actor) {
    const prev = normalizeResources(existing);
    const next = normalizeResources(incoming == null ? existing : incoming);
    if (!actor || actor.role === 'superadmin') return next;
    if (actor.role !== 'admin') return prev;
    const kept = prev.teams.map(team => {
      const incomingTeam = next.teams.find(item => item.id === team.id);
      if (!incomingTeam || !teamLedBy(team, actor)) return team;
      return incomingTeam;
    });
    return normalizeResources({
      teams: kept,
      holidays: prev.holidays,
      timeOff: mergeActorTimeOff(prev, next, actor, kept),
      people: mergePeopleForActor(prev, next, actor, kept),
    });
  }

  function mergePeopleForActor(prev, next, actor, keptTeams) {
    if (!actor || actor.role === 'superadmin') return next.people;
    if (actor.role !== 'admin') return prev.people;
    const editable = [];
    function add(name) {
      const cleaned = cleanName(name, 80);
      if (cleaned && !personIsNamed(cleaned, editable)) editable.push(cleaned);
    }
    (keptTeams || []).forEach(team => {
      const prior = (prev.teams || []).find(item => item.id === team.id);
      if (!teamLedBy(team, actor) && !teamLedBy(prior, actor)) return;
      (team.developers || []).forEach(dev => add(dev && dev.name));
      (team.qas || []).forEach(add);
      add(team.devManager);
      add(team.prodManager);
    });
    const map = new Map();
    (prev.people || []).forEach(person => map.set(norm(person.name), person));
    (next.people || []).forEach(person => {
      if (personIsNamed(person.name, editable)) map.set(norm(person.name), person);
    });
    return [...map.values()];
  }

  function teamMemberNames(team) {
    const names = [];
    function add(name) {
      const cleaned = cleanName(name, 80);
      if (!cleaned || names.some(item => norm(item) === norm(cleaned))) return;
      names.push(cleaned);
    }
    add(team.devManager);
    add(team.prodManager);
    (team.developers || []).forEach(dev => add(dev && dev.name));
    (team.qas || []).forEach(add);
    return names;
  }

  function ledPersonNames(teams, actor) {
    const names = [];
    (teams || []).forEach(team => {
      if (!teamLedBy(team, actor)) return;
      teamMemberNames(team).forEach(name => {
        if (!names.some(item => norm(item) === norm(name))) names.push(name);
      });
    });
    return names;
  }

  function personIsNamed(name, names) {
    const key = norm(name);
    return !!key && names.some(item => norm(item) === key);
  }

  // An admin can add, change, or remove days off only for people on teams they lead.
  function mergeActorTimeOff(prev, next, actor, keptTeams) {
    if (!actor || actor.role === 'superadmin') return next.timeOff;
    if (actor.role !== 'admin') return prev.timeOff;
    const allowed = ledPersonNames(prev.teams, actor);
    ledPersonNames(keptTeams, actor).forEach(name => {
      if (!personIsNamed(name, allowed)) allowed.push(name);
    });
    const merged = prev.timeOff.filter(item => !personIsNamed(item.person, allowed));
    next.timeOff.forEach(item => {
      if (!personIsNamed(item.person, allowed)) return;
      const old = prev.timeOff.find(row => row.id === item.id);
      if (old && !personIsNamed(old.person, allowed)) return;
      merged.push(item);
    });
    return merged;
  }

  function leadersForProject(resources, projectKey, projectName) {
    const key = norm(projectKey);
    const name = norm(projectName);
    const team = normalizeResources(resources).teams.find(item => item.projects.some(project => {
      const value = norm(project);
      return value && (value === key || (name && value === name));
    })) || null;
    return {
      product: team && team.prodManager ? team.prodManager : '',
      partner: team && team.devManager ? team.devManager : '',
    };
  }

  function eachDay(startIso, endIso, fn) {
    let cursor = parseISO(startIso);
    const end = parseISO(endIso || startIso);
    if (!cursor || !end) return;
    if (cursor > end) return;
    let guard = 0;
    while (cursor <= end && guard < 800) {
      fn(formatISO(cursor));
      cursor = addDays(cursor, 1);
      guard += 1;
    }
  }

  function readLocation(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const country = cleanName(source.country, 40);
    return {
      country,
      province: isCanada(country) ? provinceCode(source.province) : '',
    };
  }

  function personByName(people, name) {
    const key = norm(name);
    if (!key) return null;
    return (Array.isArray(people) ? people : []).find(item => norm(item && item.name) === key) || null;
  }

  function normalizeResources(input) {
    const src = input && typeof input === 'object' ? input : {};
    const located = new Map();
    function slot(name) {
      const cleaned = cleanName(name, 80);
      if (!cleaned) return null;
      const key = norm(cleaned);
      if (!located.has(key)) located.set(key, { name: cleaned, country: '', province: '', known: false });
      return located.get(key);
    }
    function claim(name, raw) {
      const person = slot(name);
      if (!person || person.known) return;
      const loc = readLocation(raw);
      person.country = loc.country;
      person.province = loc.province;
      person.known = true;
    }
    function fill(name, raw) {
      const person = slot(name);
      if (!person || person.known || person.country) return;
      const loc = readLocation(raw);
      if (!loc.country) return;
      person.country = loc.country;
      person.province = loc.province;
    }
    function forceLegacy(name, raw) {
      const person = slot(name);
      if (!person || person.known) return;
      const loc = readLocation(raw);
      if (!loc.country) return;
      person.country = loc.country;
      person.province = loc.province;
    }
    (Array.isArray(src.people) ? src.people : []).slice(0, 500).forEach(item => {
      const person = item && typeof item === 'object' ? item : {};
      claim(person.name, person);
    });
    const teamIds = new Set();
    const teams = (Array.isArray(src.teams) ? src.teams : []).slice(0, 40).map(raw => {
      const team = raw && typeof raw === 'object' ? raw : {};
      const developers = (Array.isArray(team.developers) ? team.developers : []).slice(0, 60).map(item => {
        const dev = item && typeof item === 'object' ? item : {};
        const name = cleanName(dev.name, 80);
        fill(name, dev);
        return { name };
      });
      const devManager = cleanName(team.devManager, 80);
      fill(devManager, { country: team.devManagerCountry, province: team.devManagerProvince });
      const qas = (Array.isArray(team.qas) ? team.qas : []).slice(0, 40).map(name => cleanName(name, 80));
      return {
        id: cleanId(team.id, 'tm_', teamIds),
        name: cleanName(team.name, 80),
        projects: cleanProjects(team.projects),
        devManager,
        prodManager: cleanName(team.prodManager, 80),
        developers,
        qas,
        _managerLegacy: { country: team.devManagerCountry, province: team.devManagerProvince },
      };
    });
    teams.forEach(team => {
      forceLegacy(team.devManager, team._managerLegacy);
      delete team._managerLegacy;
    });
    const people = [...located.values()]
      .filter(person => person.known || person.country)
      .map(person => ({ name: person.name, country: person.country, province: person.province }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const holidayIds = new Set();
    const holidays = (Array.isArray(src.holidays) ? src.holidays : []).slice(0, 400).map(raw => {
      const item = raw && typeof raw === 'object' ? raw : {};
      const country = cleanName(item.country, 40) || 'Canada';
      let start = cleanDate(item.start || item.date);
      let end = cleanDate(item.end || item.start || item.date);
      if (start && end && end < start) {
        const swap = start;
        start = end;
        end = swap;
      }
      if (start && !end) end = start;
      const provinces = [];
      if (isCanada(country)) {
        (Array.isArray(item.provinces) ? item.provinces : []).forEach(code => {
          const next = provinceCode(code);
          if (next && provinces.indexOf(next) === -1) provinces.push(next);
        });
      }
      return {
        id: cleanId(item.id, 'h_', holidayIds),
        name: cleanName(item.name, 80),
        country,
        start,
        end,
        provinces,
      };
    });
    const offIds = new Set();
    const timeOff = (Array.isArray(src.timeOff) ? src.timeOff : []).slice(0, 2000).map(raw => {
      const item = raw && typeof raw === 'object' ? raw : {};
      let start = cleanDate(item.start);
      let end = cleanDate(item.end || item.start);
      if (start && end && end < start) {
        const swap = start;
        start = end;
        end = swap;
      }
      if (start && !end) end = start;
      const type = TIME_TYPES.indexOf(item.type) === -1 ? 'vacation' : item.type;
      const hours = cleanHours(item.hours);
      if (hours != null) end = start;
      return {
        id: cleanId(item.id, 'off_', offIds),
        person: cleanName(item.person, 80),
        type,
        start,
        end,
        hours,
        note: cleanName(item.note, 200),
      };
    }).filter(item => item.person);
    return { teams, people, holidays, timeOff };
  }

  function personListed(resources, name) {
    const key = norm(name);
    if (!key) return false;
    return normalizeResources(resources).teams.some(team =>
      norm(team.devManager) === key
      || norm(team.prodManager) === key
      || team.developers.some(dev => norm(dev.name) === key)
      || team.qas.some(name => norm(name) === key)
    );
  }

  function storedLocation(data, name) {
    const person = personByName(data && data.people, name);
    return {
      country: person ? person.country : '',
      province: person ? person.province : '',
    };
  }

  function personLocation(resources, name) {
    const loc = storedLocation(normalizeResources(resources), name);
    if (!loc.country) return null;
    return { name: cleanName(name, 80), country: loc.country, province: loc.province };
  }

  function syncPersonLocations(resources, touches) {
    const data = normalizeResources(resources);
    const map = new Map();
    data.people.forEach(person => map.set(norm(person.name), { name: person.name, country: person.country, province: person.province }));
    (Array.isArray(touches) ? touches : []).forEach(touch => {
      const item = touch && typeof touch === 'object' ? touch : {};
      const name = cleanName(item.name, 80);
      if (!name) return;
      const origin = cleanName(item.origin, 80);
      // A different name, including a blank origin, keeps the existing person.
      // The same name always stores the form location, even when it already matches the selects.
      if (norm(origin) !== norm(name)) return;
      const next = readLocation(item);
      map.set(norm(name), { name, country: next.country, province: next.province });
    });
    data.people = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    return data;
  }

  function holidayHits(holiday, dev) {
    if (!holiday || !dev || !holiday.start || !dev.country) return false;
    if (isCanada(holiday.country)) {
      return isCanada(dev.country) && !!dev.province && holiday.provinces.indexOf(dev.province) !== -1;
    }
    return norm(holiday.country) === norm(dev.country);
  }

  function renamePerson(resources, from, to) {
    const data = normalizeResources(resources);
    const nextTo = cleanName(to, 80);
    if (!cleanName(from, 80) || !nextTo || norm(from) === norm(nextTo)) return data;
    data.timeOff.forEach(item => {
      if (norm(item.person) === norm(from)) item.person = nextTo;
    });
    return data;
  }

  function retargetOrphan(resources, oldName, newName) {
    const data = normalizeResources(resources);
    if (!cleanName(oldName, 80) || !cleanName(newName, 80) || norm(oldName) === norm(newName)) return data;
    if (personListed(data, oldName)) return data;
    return renamePerson(data, oldName, newName);
  }

  function closureIndex(resources) {
    const data = normalizeResources(resources);
    const index = {};
    function bucket(name) {
      const key = norm(name);
      if (!key) return null;
      if (!index[key]) index[key] = {};
      return index[key];
    }
    function put(name, iso, kind, label, hours) {
      const bag = bucket(name);
      if (!bag || !iso) return;
      const amount = hours == null ? FULL_DAY_HOURS : Math.min(FULL_DAY_HOURS, Math.max(0, Number(hours) || 0));
      const text = label || TYPE_LABELS[kind] || 'Day off';
      const prev = bag[iso];
      if (!prev) {
        bag[iso] = { kind, label: text, hours: amount };
        return;
      }
      const labels = prev.label.split(' · ').filter(Boolean);
      if (labels.indexOf(text) === -1) labels.push(text);
      const nextKind = prev.kind !== 'holiday' ? prev.kind : (kind !== 'holiday' ? kind : 'holiday');
      bag[iso] = {
        kind: nextKind,
        label: labels.join(' · '),
        hours: Math.min(FULL_DAY_HOURS, prev.hours + amount),
      };
    }
    const names = [];
    function remember(name) {
      if (!cleanName(name, 80)) return;
      if (!names.some(item => norm(item) === norm(name))) names.push(cleanName(name, 80));
    }
    data.teams.forEach(team => {
      remember(team.devManager);
      remember(team.prodManager);
      team.developers.forEach(dev => remember(dev.name));
    });
    data.timeOff.forEach(item => remember(item.person));
    names.forEach(name => {
      const dev = personLocation(data, name);
      if (!dev) return;
      data.holidays.forEach(holiday => {
        if (!holidayHits(holiday, dev)) return;
        eachDay(holiday.start, holiday.end || holiday.start, iso => {
          put(name, iso, 'holiday', holiday.name || 'Holiday', FULL_DAY_HOURS);
        });
      });
    });
    data.timeOff.forEach(item => {
      if (!item.start) return;
      const partial = item.hours != null && item.hours < FULL_DAY_HOURS;
      const label = TYPE_LABELS[item.type] + (item.note ? ' (' + item.note + ')' : '') + (partial ? ' · ' + hourPhrase(item.hours) : '');
      eachDay(item.start, item.end || item.start, iso => {
        put(item.person, iso, item.type, label, item.hours);
      });
    });
    return index;
  }

  function closuresFor(index, name) {
    if (!index || !name) return null;
    return index[norm(name)] || null;
  }

  function teamPeople(team) {
    const people = [];
    function add(name, role) {
      const cleaned = cleanName(name, 80);
      if (!cleaned) return;
      const found = people.find(item => norm(item.name) === norm(cleaned));
      if (found) {
        if (found.roles.indexOf(role) === -1) found.roles.push(role);
        return;
      }
      people.push({ name: cleaned, roles: [role] });
    }
    add(team.devManager, 'Dev manager');
    add(team.prodManager, 'Prod manager');
    (team.developers || []).forEach(dev => add(dev.name, 'Developer'));
    return people;
  }

  function orphanPeople(resources) {
    const data = normalizeResources(resources);
    const names = [];
    data.timeOff.forEach(item => {
      if (!item.person || personListed(data, item.person)) return;
      if (!names.some(name => norm(name) === norm(item.person))) names.push(item.person);
    });
    return names;
  }

  function addTeam(resources) {
    const data = normalizeResources(resources);
    data.teams.push({
      id: makeId('tm_'),
      name: '',
      projects: [],
      devManager: '',
      prodManager: '',
      developers: [],
      qas: [],
    });
    return normalizeResources(data);
  }

  function removeTeam(resources, id) {
    const data = normalizeResources(resources);
    data.teams = data.teams.filter(team => team.id !== id);
    return data;
  }

  function addDeveloper(resources, teamId) {
    const data = normalizeResources(resources);
    const team = data.teams.find(item => item.id === teamId);
    if (!team) return data;
    team.developers.push({ name: '' });
    return data;
  }

  function removeDeveloper(resources, teamId, index) {
    const data = normalizeResources(resources);
    const team = data.teams.find(item => item.id === teamId);
    if (!team || index < 0 || index >= team.developers.length) return data;
    team.developers.splice(index, 1);
    return data;
  }

  function addQa(resources, teamId) {
    const data = normalizeResources(resources);
    const team = data.teams.find(item => item.id === teamId);
    if (!team) return data;
    team.qas.push('');
    return data;
  }

  function removeQa(resources, teamId, index) {
    const data = normalizeResources(resources);
    const team = data.teams.find(item => item.id === teamId);
    if (!team || index < 0 || index >= team.qas.length) return data;
    team.qas.splice(index, 1);
    return data;
  }

  function addHoliday(resources) {
    const data = normalizeResources(resources);
    data.holidays.push({
      id: makeId('h_'),
      name: '',
      country: 'Canada',
      start: '',
      end: '',
      provinces: [],
    });
    return normalizeResources(data);
  }

  function removeHoliday(resources, id) {
    const data = normalizeResources(resources);
    data.holidays = data.holidays.filter(item => item.id !== id);
    return data;
  }

  function toggleProvince(resources, id, code, on) {
    const data = normalizeResources(resources);
    const holiday = data.holidays.find(item => item.id === id);
    const next = provinceCode(code);
    if (!holiday || !next) return data;
    const set = new Set(holiday.provinces);
    if (on) set.add(next);
    else set.delete(next);
    holiday.provinces = CA_PROVINCES.map(item => item.code).filter(item => set.has(item));
    holiday.country = 'Canada';
    return normalizeResources(data);
  }

  function addTimeOff(resources, person) {
    const data = normalizeResources(resources);
    const name = cleanName(person, 80);
    if (!name) return data;
    data.timeOff.push({
      id: makeId('off_'),
      person: name,
      type: 'vacation',
      start: '',
      end: '',
      hours: null,
      note: '',
    });
    return normalizeResources(data);
  }

  function removeTimeOff(resources, id) {
    const data = normalizeResources(resources);
    data.timeOff = data.timeOff.filter(item => item.id !== id);
    return data;
  }

  function countryOptions(selected, allowBlank) {
    const current = cleanName(selected, 40);
    const known = COUNTRIES.slice();
    if (current && known.indexOf(current) === -1) known.push(current);
    const blank = allowBlank ? '<option value="">Country</option>' : '';
    return blank + known.map(name => '<option value="' + esc(name) + '"' + (name === current ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
  }

  function provinceOptions(selected) {
    const code = provinceCode(selected);
    const blank = '<option value="">Province</option>';
    return blank + CA_PROVINCES.map(item => {
      return '<option value="' + item.code + '"' + (item.code === code ? ' selected' : '') + '>' + esc(item.name) + '</option>';
    }).join('');
  }

  function personChoices(names, selected) {
    const list = [];
    const seen = new Set();
    function add(name) {
      const cleaned = cleanName(name, 80);
      if (!cleaned || cleaned.toLowerCase() === 'unassigned') return;
      const key = norm(cleaned);
      if (seen.has(key)) return;
      seen.add(key);
      list.push(cleaned);
    }
    (Array.isArray(names) ? names : []).forEach(add);
    add(selected);
    list.sort((a, b) => a.localeCompare(b));
    const current = norm(selected);
    return '<option value="">Select</option>' + list.map(name => {
      return '<option value="' + esc(name) + '"' + (norm(name) === current ? ' selected' : '') + '>' + esc(name) + '</option>';
    }).join('');
  }

  function removeButton(label, onclick) {
    return '<button type="button" class="btn btn-sm" onclick="' + onclick + '">' + esc(label) + '</button>';
  }

  function provinceName(code) {
    const item = CA_PROVINCES.find(province => province.code === provinceCode(code));
    return item ? item.name : '';
  }

  function dash(value) {
    const text = cleanName(value, 80);
    return text ? esc(text) : '<span class="res-note">—</span>';
  }

  function editButton(label, onclick) {
    return '<button type="button" class="btn btn-sm" onclick="' + onclick + '">' + esc(label) + '</button>';
  }

  function projectLabel(projects, key) {
    const hit = (Array.isArray(projects) ? projects : []).find(item => item && norm(item.key) === norm(key));
    return hit && hit.name ? hit.name : key;
  }

  function normalizeAccess(access) {
    if (!access) return { allTeams: true, ledTeamIds: [], holidays: true, time: true, editPeople: true };
    return {
      allTeams: !!access.allTeams,
      ledTeamIds: Array.isArray(access.ledTeamIds) ? access.ledTeamIds : [],
      holidays: !!access.holidays,
      time: access.time !== false,
      editPeople: !!(access.allTeams || access.editPeople),
    };
  }

  function teamsForAccess(data, access) {
    const gate = access || normalizeAccess(null);
    if (gate.allTeams) return data.teams;
    return data.teams.filter(team => gate.ledTeamIds.indexOf(team.id) !== -1);
  }

  function mayLogPerson(data, name, access) {
    const gate = access || normalizeAccess(null);
    if (!gate.time) return false;
    if (gate.allTeams) return true;
    return teamsForAccess(data, gate).some(team => personIsNamed(name, teamMemberNames(team)));
  }

  function mayEditTeam(team, access) {
    return !!(access && (access.allTeams || access.ledTeamIds.indexOf(team.id) !== -1));
  }

  function mayEditPeople(team, access) {
    const gate = access || normalizeAccess(null);
    if (!team) return false;
    if (gate.allTeams || gate.editPeople) return true;
    return mayEditTeam(team, gate);
  }

  function renderPeople(data, people, projects, access) {
    const lists = people || {};
    const emptyPeople = !(lists.developers && lists.developers.length) && !(lists.product && lists.product.length) && !(lists.qas && lists.qas.length);
    if (!data.teams.length) return '<p class="desc">No teams yet.</p>';
    const hint = emptyPeople
      ? '<p class="desc">Sync a release to fill the name lists. A person already saved on a team stays in that dropdown.</p>'
      : '';
    const body = data.teams.map(team => {
      const developers = team.developers.filter(dev => dev.name).map(dev => {
        const where = locationLabel(storedLocation(data, dev.name));
        return '<div><strong>' + esc(dev.name) + '</strong>' + (where ? '<span>' + esc(where) + '</span>' : '') + '</div>';
      }).join('');
      const qas = team.qas.filter(Boolean).map(name => '<div><strong>' + esc(name) + '</strong></div>').join('');
      const editable = mayEditPeople(team, access || normalizeAccess(null));
      const open = editable ? 'resourceOpenEditor(\'team\',\'' + team.id + '\')' : '';
      const managerWhere = locationLabel(storedLocation(data, team.devManager));
      const manager = team.devManager
        ? '<div class="res-people"><div><strong>' + esc(team.devManager) + '</strong>' + (managerWhere ? '<span>' + esc(managerWhere) + '</span>' : '') + '</div></div>'
        : '<span class="res-note">—</span>';
      const linked = team.projects.map(key => '<div><strong title="' + esc(key) + '">' + esc(projectLabel(projects, key)) + '</strong></div>').join('');
      return '<tr' + (open ? ' class="res-click" onclick="' + open + '"' : '') + '>'
        + '<td class="res-team-name">' + (team.name ? esc(team.name) : '<span class="res-note">Unnamed team</span>') + '</td>'
        + '<td><div class="res-people">' + (linked || '<span class="res-note">Pick a project</span>') + '</div></td>'
        + '<td>' + manager + '</td>'
        + '<td>' + dash(team.prodManager) + '</td>'
        + '<td class="res-devs"><div class="res-people">' + (developers || '<span class="res-note">None</span>') + '</div></td>'
        + '<td><div class="res-people">' + (qas || '<span class="res-note">None</span>') + '</div></td>'
        + '<td class="res-act">' + (editable ? editButton('Edit', open) : '') + '</td>'
        + '</tr>';
    }).join('');
    return hint + '<table class="res-grid res-teams"><thead><tr><th>Team</th><th>Projects</th><th>Dev manager</th><th>Prod manager</th><th>Developers</th><th>Product QAs</th><th></th></tr></thead><tbody>' + body + '</tbody></table>';
  }

  function holidayWhere(holiday) {
    if (!isCanada(holiday.country)) return holiday.country || '';
    const names = holiday.provinces.map(provinceName).filter(Boolean);
    return names.length ? 'Canada · ' + names.join(', ') : 'Canada';
  }

  function renderHolidays(data, access) {
    if (!data.holidays.length) return '<p class="desc">No statutory holidays yet.</p>';
    const canEdit = !access || access.holidays !== false;
    const rows = data.holidays.map(holiday => {
      const open = 'resourceOpenEditor(\'holiday\',\'' + holiday.id + '\')';
      return '<tr' + (canEdit ? ' class="res-click" onclick="' + open + '"' : '') + '>'
        + '<td>' + (holiday.name ? esc(holiday.name) : '<span class="res-note">Untitled</span>') + '</td>'
        + '<td>' + esc(holidayWhere(holiday)) + '</td>'
        + '<td>' + whenCell(holiday.start, holiday.end) + '</td>'
        + '<td class="res-days">' + daysCell(holiday.start, holiday.end) + '</td>'
        + '<td class="res-act">' + (canEdit ? editButton('Edit', open) : '') + '</td>'
        + '</tr>';
    }).join('');
    return '<table class="res-grid"><thead><tr><th>Holiday</th><th>Where</th><th>When</th><th class="res-days">Days</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function dateSpan(start, end) {
    if (!start) return '';
    if (!end || end === start) return start;
    return start + ' – ' + end;
  }

  function inclusiveDays(start, end) {
    const from = parseISO(start);
    const to = parseISO(end || start);
    if (!from || !to || from > to) return 0;
    return Math.round((to.getTime() - from.getTime()) / DAY) + 1;
  }

  function whenCell(start, end) {
    const text = dateSpan(start, end);
    return text ? esc(text) : '<span class="res-note">Add dates</span>';
  }

  function daysCell(start, end) {
    if (!parseISO(start)) return '<span class="res-note">—</span>';
    const count = inclusiveDays(start, end);
    const label = count === 1 ? '1 day' : count + ' days';
    return '<span title="' + esc(label + ', including the start and end dates') + '">' + count + '</span>';
  }

  function locationLabel(dev) {
    if (!dev || !dev.country) return '';
    if (isCanada(dev.country) && dev.province) {
      const item = CA_PROVINCES.find(province => province.code === dev.province);
      return dev.country + ', ' + (item ? item.name : dev.province);
    }
    return dev.country;
  }

  function roster(data) {
    const rows = [];
    function add(team, name, role) {
      const cleaned = cleanName(name, 80);
      if (!cleaned) return;
      const found = rows.find(row => row.teamId === team.id && norm(row.name) === norm(cleaned));
      if (found) {
        if (found.roles.indexOf(role) === -1) found.roles.push(role);
        return;
      }
      rows.push({
        teamId: team.id,
        teamName: team.name || 'Untitled team',
        name: cleaned,
        roles: [role],
      });
    }
    data.teams.forEach(team => {
      add(team, team.devManager, 'Dev manager');
      add(team, team.prodManager, 'Prod manager');
      (team.developers || []).forEach(dev => add(team, dev.name, 'Developer'));
      (team.qas || []).forEach(name => add(team, name, 'Product QA'));
    });
    return rows;
  }

  function teamIdForPerson(data, name) {
    const row = roster(data).find(item => norm(item.name) === norm(name));
    return row ? row.teamId : '';
  }

  function namesOnTeam(data, teamId) {
    const names = [];
    roster(data).forEach(row => {
      if (teamId && row.teamId !== teamId) return;
      if (!names.some(name => norm(name) === norm(row.name))) names.push(row.name);
    });
    if (!teamId) {
      orphanPeople(data).forEach(name => {
        if (!names.some(item => norm(item) === norm(name))) names.push(name);
      });
    }
    return names;
  }

  // Days off for everyone on one team, in the shape a release plan file stores under that team.
  function teamDaysOff(resources, teamId) {
    const data = normalizeResources(resources);
    if (!teamId || !data.teams.some(team => team.id === teamId)) return [];
    const names = namesOnTeam(data, teamId).map(norm);
    return data.timeOff
      .filter(item => item.start && names.indexOf(norm(item.person)) !== -1)
      .map(item => ({ person: item.person, type: item.type, start: item.start, end: item.end, hours: item.hours, note: item.note }))
      .sort((a, b) => a.person.localeCompare(b.person) || a.start.localeCompare(b.start));
  }

  // Replaces the days off of one team's people with the entries from a file.
  // The team is matched by id, then by name. People named in the entries are covered too.
  function replaceTeamDaysOff(resources, teamRef, entries) {
    const data = normalizeResources(resources);
    const ref = teamRef && typeof teamRef === 'object' ? teamRef : {};
    const team = data.teams.find(item => ref.id && item.id === ref.id)
      || data.teams.find(item => norm(ref.name) && norm(item.name) === norm(ref.name));
    const incoming = (Array.isArray(entries) ? entries : []).filter(item => item && cleanName(item.person, 80) && cleanDate(item.start));
    const scope = new Set(team ? namesOnTeam(data, team.id).map(norm) : []);
    incoming.forEach(item => scope.add(norm(item.person)));
    const kept = data.timeOff.filter(item => !scope.has(norm(item.person)));
    const removed = data.timeOff.length - kept.length;
    data.timeOff = kept.concat(incoming.map(item => ({
      person: item.person,
      type: item.type,
      start: item.start,
      end: item.end,
      hours: item.hours,
      note: item.note,
    })));
    return { data: normalizeResources(data), added: incoming.length, removed, matched: !!team };
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function shiftMonth(isoMonth, count) {
    const year = Number(isoMonth.slice(0, 4));
    const month = Number(isoMonth.slice(5, 7)) - 1;
    return formatISO(new Date(Date.UTC(year, month + count, 1))).slice(0, 7);
  }

  function currentMonth(today) {
    const parsed = parseISO(String(today || '').slice(0, 10));
    if (parsed) return formatISO(parsed).slice(0, 7);
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }

  function windowStart(opts) {
    const start = String(opts.start || '');
    const month = Number(start.slice(5, 7));
    if (/^\d{4}-\d{2}$/.test(start) && month >= 1 && month <= 12) return start;
    return currentMonth(opts.today);
  }

  function windowMonths(start) {
    const months = [];
    for (let i = 0; i < 12; i += 1) {
      const key = shiftMonth(start, i);
      const index = Number(key.slice(5, 7)) - 1;
      months.push({ key, short: MONTHS[index], year: key.slice(0, 4) });
    }
    return months;
  }

  function jsArg(value) {
    return encodeURIComponent(String(value || '')).replace(/'/g, '%27');
  }

  function datesInMonth(start, end, month) {
    const dates = [];
    eachDay(start, end || start, iso => {
      if (iso.slice(0, 7) === month) dates.push(iso);
    });
    return dates;
  }

  function personMonthDetails(data, name, month) {
    const items = [];
    const dayHours = {};
    function addHours(iso, hours) {
      const amount = hours == null ? FULL_DAY_HOURS : Math.min(FULL_DAY_HOURS, Math.max(0, Number(hours) || 0));
      dayHours[iso] = Math.min(FULL_DAY_HOURS, (dayHours[iso] || 0) + amount);
    }
    const dev = personLocation(data, name);
    if (dev) {
      data.holidays.forEach(holiday => {
        if (!holidayHits(holiday, dev)) return;
        const dates = datesInMonth(holiday.start, holiday.end, month);
        if (!dates.length) return;
        dates.forEach(iso => addHours(iso, FULL_DAY_HOURS));
        items.push({ kind: 'holiday', label: holiday.name || 'Holiday', dates, note: '', hours: null });
      });
    }
    data.timeOff.forEach(item => {
      if (norm(item.person) !== norm(name)) return;
      const dates = datesInMonth(item.start, item.end, month);
      if (!dates.length) return;
      dates.forEach(iso => addHours(iso, item.hours));
      items.push({
        kind: item.type,
        id: item.id,
        label: TYPE_LABELS[item.type] || item.type,
        dates,
        note: item.note || '',
        hours: item.hours,
      });
    });
    const count = Object.keys(dayHours).reduce((total, iso) => total + dayHours[iso] / FULL_DAY_HOURS, 0);
    return { count: Math.round(count * 100) / 100, items };
  }

  function seesAllPeople(access) {
    const gate = access || normalizeAccess(null);
    return !!(gate.allTeams || gate.time !== false);
  }

  function listedPeople(data, teamId, query, access) {
    const gate = access || normalizeAccess(null);
    const visible = seesAllPeople(gate) ? data.teams : teamsForAccess(data, gate);
    const activeTeam = teamId && visible.some(team => team.id === teamId) ? teamId : '';
    const q = norm(query);
    const people = [];
    roster(data).forEach(row => {
      if (!visible.some(team => team.id === row.teamId)) return;
      if (activeTeam && row.teamId !== activeTeam) return;
      if (q && norm(row.name).indexOf(q) === -1) return;
      let found = people.find(item => norm(item.name) === norm(row.name));
      if (!found) {
        found = { name: row.name, teams: [], roles: [] };
        people.push(found);
      }
      if (found.teams.indexOf(row.teamName) === -1) found.teams.push(row.teamName);
      row.roles.forEach(role => {
        if (found.roles.indexOf(role) === -1) found.roles.push(role);
      });
    });
    if (!activeTeam && seesAllPeople(gate)) {
      orphanPeople(data).forEach(name => {
        if (q && norm(name).indexOf(q) === -1) return;
        if (people.some(item => norm(item.name) === norm(name))) return;
        people.push({ name, teams: [], roles: ['Not on a team'] });
      });
    }
    people.sort((a, b) => a.name.localeCompare(b.name));
    return people;
  }

  function renderTimeFilters(data, teamId, query, months, access) {
    const gate = access || normalizeAccess(null);
    const choices = seesAllPeople(gate) ? data.teams : teamsForAccess(data, gate);
    const teams = '<option value="">All teams</option>' + choices.map(team => {
      return '<option value="' + esc(team.id) + '"' + (team.id === teamId ? ' selected' : '') + '>' + esc(team.name || 'Untitled team') + '</option>';
    }).join('');
    const first = months[0];
    const last = months[months.length - 1];
    const range = first.short + ' ' + first.year + ' – ' + last.short + ' ' + last.year;
    const canLog = gate.time !== false && (gate.allTeams || gate.ledTeamIds.length > 0);
    return '<div class="res-filters">'
      + '<select class="res-field" aria-label="Team" onchange="resourceSelectTeam(this.value)">' + teams + '</select>'
      + '<input id="res-time-search" class="res-field" type="search" placeholder="Search a name" value="' + esc(query) + '" oninput="resourceTimeSearch(this.value)">'
      + '<div class="res-year"><button type="button" class="btn btn-sm" aria-label="Previous months" onclick="resourceShiftYear(-1)">‹</button><strong>' + esc(range) + '</strong><button type="button" class="btn btn-sm" aria-label="Next months" onclick="resourceShiftYear(1)">›</button></div>'
      + (canLog ? '<button type="button" class="btn btn-sm primary" onclick="resourceOpenEditor(\'timeoff\',\'new\')">Add days off</button>' : '')
      + '</div>';
  }

  function offKind(kind) {
    if (kind === 'holiday' || kind === 'vacation' || kind === 'sick' || kind === 'personal' || kind === 'other') return kind;
    return 'other';
  }

  function renderMonthCell(person, month, detail, monthLabel) {
    const count = detail.count;
    if (!count) return '<td></td>';
    const kinds = [];
    detail.items.forEach(item => {
      const kind = offKind(item.kind);
      if (kinds.indexOf(kind) === -1) kinds.push(kind);
    });
    const tone = kinds.length === 1 ? ' is-' + kinds[0] : ' is-mixed';
    const dots = kinds.length > 1
      ? '<span class="res-dots">' + kinds.map(kind => '<i class="is-' + kind + '"></i>').join('') + '</span>'
      : '';
    const open = 'resourceOpenMonth(decodeURIComponent(\'' + jsArg(person) + '\'),\'' + month + '\')';
    const label = person + ' ' + monthLabel + ', ' + dayPhrase(count);
    return '<td><button type="button" class="res-count' + tone + '" aria-label="' + esc(label) + '" onclick="' + open + '">' + formatAmount(count) + dots + '</button></td>';
  }

  function renderTimeCalendar(data, teamId, query, months, access) {
    const people = listedPeople(data, teamId, query, access);
    if (!people.length) return '<p class="desc">No people match.</p>';
    const head = months.map(month => '<th><span>' + month.short + '</span><small>' + month.year + '</small></th>').join('');
    const body = people.map(person => {
      const where = person.teams.concat(person.roles).filter(Boolean).join(' · ');
      const cells = months.map(month => {
        return renderMonthCell(person.name, month.key, personMonthDetails(data, person.name, month.key), month.short + ' ' + month.year);
      }).join('');
      return '<tr><td class="res-who"><strong>' + esc(person.name) + '</strong>' + (where ? '<span>' + esc(where) + '</span>' : '') + '</td>' + cells + '</tr>';
    }).join('');
    return '<div class="res-cal-wrap"><table class="res-grid res-cal"><thead><tr><th>Resource</th>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderTime(data, opts) {
    const months = windowMonths(windowStart(opts));
    const access = opts.access || normalizeAccess(null);
    const visible = seesAllPeople(access) ? data.teams : teamsForAccess(data, access);
    let teamId = opts.teamId || '';
    if (teamId && !visible.some(team => team.id === teamId)) teamId = '';
    const query = opts.query || '';
    if (!data.teams.length && !orphanPeople(data).length) {
      return '<p class="desc">Configure a team first. Days off are recorded for its managers, developers, and product QAs.</p>';
    }
    return renderTimeFilters(data, teamId, query, months, access) + renderOffLegend() + renderTimeCalendar(data, teamId, query, months, access);
  }

  function renderOffLegend() {
    return '<div class="res-legend">' + ['holiday', 'vacation', 'sick', 'personal', 'other'].map(kind => {
      return '<span class="is-' + kind + '">' + TYPE_LABELS[kind] + '</span>';
    }).join('') + '</div>';
  }

  function renderMonthDetails(data, editor, access) {
    const person = cleanName(editor.person, 80);
    const month = /^\d{4}-\d{2}$/.test(String(editor.month || '')) ? editor.month : '';
    const index = month ? Number(month.slice(5, 7)) - 1 : -1;
    const title = (person || 'Days off') + (index >= 0 ? ' · ' + MONTH_NAMES[index] + ' ' + month.slice(0, 4) : '');
    const detail = person && month ? personMonthDetails(data, person, month) : { count: 0, items: [] };
    const items = detail.items.map(item => {
      const kind = offKind(item.kind);
      const when = dateSpan(item.dates[0], item.dates[item.dates.length - 1]);
      const partial = item.hours != null && item.hours < FULL_DAY_HOURS && item.dates.length === 1;
      const count = partial ? hourPhrase(item.hours) : (item.dates.length === 1 ? '1 day' : item.dates.length + ' days');
      const name = item.kind === 'holiday' ? item.label : '';
      const edit = item.id && mayLogPerson(data, person, access) ? '<button type="button" class="btn btn-sm" onclick="resourceOpenEditor(\'timeoff\',\'' + esc(item.id) + '\')">Edit</button>' : '';
      return '<li class="is-' + kind + '"><span class="res-kind">' + esc(item.kind === 'holiday' ? 'Holiday' : item.label) + '</span><div class="res-detail-main">'
        + (name ? '<strong>' + esc(name) + '</strong>' : '')
        + '<span>' + esc(when) + ' · ' + count + '</span>'
        + (item.note ? '<span class="res-note">' + esc(item.note) + '</span>' : '')
        + '</div>' + edit + '</li>';
    }).join('');
    const summary = dayPhrase(detail.count) + ' off this month';
    const fields = '<p class="res-note">' + summary + '</p><ul class="res-detail">' + items + '</ul>';
    return { title, fields };
  }

  function popField(label, control) {
    return '<label class="res-pop-field"><span>' + label + '</span>' + control + '</label>';
  }

  function taken(editor, key, fallback) {
    const draft = editor && editor.draft;
    if (draft && Object.prototype.hasOwnProperty.call(draft, key)) return draft[key];
    return fallback;
  }

  // `taken` holds the projects already linked to another team. Those are left out of the list.
  function renderProjectPicker(projects, selected, error, taken, locked) {
    const picked = cleanProjects(selected);
    const elsewhere = cleanProjects(taken).map(norm);
    const options = [];
    let listed = 0;
    (Array.isArray(projects) ? projects : []).forEach(item => {
      const key = cleanName(item && item.key, 40);
      if (!key || options.some(option => norm(option.key) === norm(key))) return;
      listed += 1;
      if (elsewhere.indexOf(norm(key)) !== -1 && !picked.some(mine => norm(mine) === norm(key))) return;
      options.push({ key, name: cleanName(item.name, 80) || key });
    });
    // A saved project that is no longer listed stays visible, so saving does not drop the link.
    picked.forEach(key => {
      if (!options.some(option => norm(option.key) === norm(key))) options.push({ key, name: key });
    });
    const boxes = options.map(option => {
      const on = picked.some(key => norm(key) === norm(option.key));
      const label = norm(option.name) === norm(option.key) ? option.key : option.name + ' (' + option.key + ')';
      return '<label><input type="checkbox" name="res-edit-project" value="' + esc(option.key) + '"' + (on ? ' checked' : '') + (locked ? ' disabled title="Only a team lead or a superadmin can change this."' : '') + ' onchange="resourceProjectPicked()"> ' + esc(label) + '</label>';
    }).join('');
    const body = options.length
      ? '<div class="res-pop-provinces" role="group" aria-label="Projects">' + boxes + '</div>'
      : '<p class="res-note">' + (listed ? 'Every project is already linked to a team.' : 'No projects are configured yet. Add a project first.') + '</p>';
    const alert = '<p class="res-pop-error" id="res-project-error" role="alert"' + (error ? '' : ' hidden') + '>' + esc(error || '') + '</p>';
    return '<div class="res-pop-field"><span>Projects <em class="res-required">required</em></span>' + body + alert + '</div>';
  }

  function otherTeamProjects(data, teamId) {
    const keys = [];
    data.teams.forEach(team => {
      if (team.id !== teamId) team.projects.forEach(key => keys.push(key));
    });
    return keys;
  }

  function renderEditor(data, editor, people, projects, access) {
    access = access || normalizeAccess(null);
    if (editor && editor.kind === 'team') {
      const team = data.teams.find(item => item.id === editor.id);
      if (editor.id === 'new' && !access.allTeams) return '';
      if (editor.id !== 'new' && (!team || !mayEditPeople(team, access))) return '';
    }
    if (editor && editor.kind === 'holiday' && !access.holidays) return '';
    if (editor && editor.kind === 'timeoff' && !access.time) return '';
    if (editor && editor.kind === 'timeoff' && !access.allTeams) {
      const allowedTeams = teamsForAccess(data, access);
      if (!allowedTeams.length) return '';
      if (editor.id !== 'new') {
        const existing = data.timeOff.find(entry => entry.id === editor.id);
        if (!existing || !mayLogPerson(data, existing.person, access)) return '';
      }
    }
    if (!editor || !editor.kind) return '';
    const lists = people || {};
    let title = 'Edit';
    let fields = '';
    let remove = '';
    if (editor.kind === 'team') {
      const team = editor.id === 'new'
        ? { name: '', projects: [], devManager: '', prodManager: '', developers: [], qas: [] }
        : (data.teams.find(item => item.id === editor.id) || { name: '', projects: [], devManager: '', prodManager: '', developers: [], qas: [] });
      const developers = editor.draft && Array.isArray(editor.draft.developers)
        ? editor.draft.developers
        : (team.developers || []).map(dev => {
          const loc = storedLocation(data, dev.name);
          return { name: dev.name || '', country: loc.country, province: loc.province };
        });
      const qas = editor.draft && Array.isArray(editor.draft.qas)
        ? editor.draft.qas
        : (team.qas || []).map(name => ({ name: name || '' }));
      const full = editor.id === 'new' || mayEditTeam(team, access);
      const lock = full ? '' : ' disabled title="Only a team lead or a superadmin can change this."';
      title = editor.id === 'new' ? 'Add team' : (full ? 'Edit team' : 'Edit people');
      const devRows = developers.map((dev, index) => {
        const province = isCanada(dev.country)
          ? '<select class="res-field res-dev-province res-province" aria-label="Province" onchange="resourceTeamRefresh()">' + provinceOptions(dev.province) + '</select>'
          : '<span></span>';
        return '<div class="res-pop-row res-dev-row">'
          + '<select class="res-field res-dev-name" aria-label="Developer" data-origin="' + esc(dev.name || '') + '" onchange="resourceTeamRefresh()">' + personChoices(lists.developers, dev.name) + '</select>'
          + '<select class="res-field res-dev-country" aria-label="Country" data-country="' + esc(dev.country || '') + '" data-province="' + esc(dev.province || '') + '" onchange="resourceTeamRefresh()">' + countryOptions(dev.country, true) + '</select>'
          + province
          + '<button type="button" class="res-icon" aria-label="Remove developer" onclick="resourceRemoveDevRow(' + index + ')">×</button>'
          + '</div>';
      }).join('');
      const qaRows = qas.map((qa, index) => {
        return '<div class="res-pop-row res-qa-row">'
          + '<select class="res-field res-qa-name" aria-label="Product QA">' + personChoices(lists.qas, qa.name) + '</select>'
          + '<button type="button" class="res-icon" aria-label="Remove product QA" onclick="resourceRemoveQaRow(' + index + ')">×</button>'
          + '</div>';
      }).join('');
      const devHead = developers.length
        ? '<div class="res-pop-cols"><span>Person</span><span>Country</span><span>Province</span><span></span></div>'
        : '';
      const managerName = taken(editor, 'devManager', team.devManager);
      const managerLoc = storedLocation(data, team.devManager);
      const devCountry = taken(editor, 'devManagerCountry', managerLoc.country);
      const devProvinceCode = taken(editor, 'devManagerProvince', managerLoc.province);
      const devProvince = isCanada(devCountry)
        ? popField('Province', '<select id="res-edit-dev-province" class="res-field res-province"' + lock + ' onchange="resourceTeamRefresh()">' + provinceOptions(devProvinceCode) + '</select>')
        : '<span></span>';
      fields = popField('Team name', '<input id="res-edit-name" class="res-field" type="text" value="' + esc(taken(editor, 'name', team.name)) + '"' + lock + '>')
        + renderProjectPicker(projects, taken(editor, 'projects', team.projects), editor.error, otherTeamProjects(data, editor.id), !full)
        + '<div class="res-lead-row">'
        + popField('Dev manager', '<select id="res-edit-dev" class="res-field" data-origin="' + esc(managerName) + '"' + lock + ' onchange="resourceTeamRefresh()">' + personChoices(lists.developers, managerName) + '</select>')
        + popField('Country', '<select id="res-edit-dev-country" class="res-field" data-country="' + esc(devCountry) + '" data-province="' + esc(devProvinceCode) + '"' + lock + ' onchange="resourceTeamRefresh()">' + countryOptions(devCountry, true) + '</select>')
        + devProvince
        + '</div>'
        + popField('Prod manager', '<select id="res-edit-prod" class="res-field"' + lock + '>' + personChoices(lists.product, taken(editor, 'prodManager', team.prodManager)) + '</select>')
        + '<div class="res-pop-people"><div class="res-pop-people-head"><h4>Developers</h4><button type="button" class="btn btn-sm" onclick="resourceAddDevRow()">Add developer</button></div>'
        + devHead + devRows + '</div>'
        + '<div class="res-pop-people"><div class="res-pop-people-head"><h4>Product QAs</h4><button type="button" class="btn btn-sm" onclick="resourceAddQaRow()">Add product QA</button></div>'
        + qaRows + '</div>';
      if (editor.id !== 'new' && access.allTeams) remove = '<button type="button" class="btn btn-sm" onclick="resourceDeleteEditor()">Remove team</button>';
    } else if (editor.kind === 'member') {
      const team = data.teams.find(item => item.id === editor.teamId);
      const role = editor.role;
      const creating = editor.index === 'new' || editor.index == null && role !== 'devManager' && role !== 'prodManager';
      let person = '';
      let country = '';
      let province = '';
      if (team && role === 'devManager') person = team.devManager;
      else if (team && role === 'prodManager') person = team.prodManager;
      else if (team && role === 'developer' && editor.index !== 'new') {
        const dev = team.developers[editor.index] || {};
        person = dev.name || '';
        const loc = storedLocation(data, person);
        country = loc.country;
        province = loc.province;
      } else if (team && role === 'qa' && editor.index !== 'new') person = team.qas[editor.index] || '';
      const labels = { devManager: 'Dev manager', prodManager: 'Prod manager', developer: 'Developer', qa: 'Product QA' };
      title = (creating && role !== 'devManager' && role !== 'prodManager' ? 'Add ' : 'Edit ') + (labels[role] || 'person').toLowerCase();
      if (role === 'devManager' || role === 'prodManager') title = 'Edit ' + labels[role].toLowerCase();
      const names = role === 'prodManager' ? lists.product : (role === 'qa' ? lists.qas : lists.developers);
      fields = popField('Person', '<select id="res-edit-person" class="res-field">' + personChoices(names, taken(editor, 'person', person)) + '</select>');
      if (role === 'developer') {
        const currentCountry = taken(editor, 'country', country);
        fields += popField('Country', '<select id="res-edit-country" class="res-field" onchange="resourceEditCountry(this.value)">' + countryOptions(currentCountry, true) + '</select>');
        if (isCanada(currentCountry)) {
          fields += popField('Province', '<select id="res-edit-province" class="res-field res-province">' + provinceOptions(taken(editor, 'province', province)) + '</select>');
        }
      }
      if (!creating && role !== 'devManager' && role !== 'prodManager') {
        remove = '<button type="button" class="btn btn-sm" onclick="resourceDeleteEditor()">Remove</button>';
      }
    } else if (editor.kind === 'holiday') {
      const holiday = editor.id === 'new'
        ? { name: '', country: 'Canada', start: '', end: '', provinces: [] }
        : (data.holidays.find(item => item.id === editor.id) || { name: '', country: 'Canada', start: '', end: '', provinces: [] });
      title = editor.id === 'new' ? 'Add holiday' : 'Edit holiday';
      const country = taken(editor, 'country', holiday.country || 'Canada');
      const provinces = taken(editor, 'provinces', holiday.provinces || []);
      fields = popField('Holiday', '<input id="res-edit-name" class="res-field" type="text" value="' + esc(taken(editor, 'name', holiday.name)) + '">')
        + popField('Country', '<select id="res-edit-country" class="res-field" onchange="resourceEditCountry(this.value)">' + countryOptions(country, false) + '</select>')
        + popField('From', '<input id="res-edit-start" class="res-field res-date" type="date" value="' + esc(taken(editor, 'start', holiday.start)) + '">')
        + popField('To', '<input id="res-edit-end" class="res-field res-date" type="date" value="' + esc(taken(editor, 'end', holiday.end)) + '">');
      if (isCanada(country)) {
        const boxes = CA_PROVINCES.map(item => {
          const on = provinces.indexOf(item.code) !== -1;
          return '<label><input type="checkbox" name="res-edit-province" value="' + item.code + '"' + (on ? ' checked' : '') + '> ' + esc(item.name) + '</label>';
        }).join('');
        fields += popField('Provinces', '<div class="res-pop-provinces">' + boxes + '</div>');
      } else {
        fields += '<p class="res-note">Everyone in ' + esc(country || 'that country') + '</p>';
      }
      if (editor.id !== 'new') remove = '<button type="button" class="btn btn-sm" onclick="resourceDeleteEditor()">Remove</button>';
    } else if (editor.kind === 'timeoff') {
      const item = editor.id === 'new'
        ? { person: editor.person || '', type: 'vacation', start: '', end: '', hours: null, note: '' }
        : (data.timeOff.find(entry => entry.id === editor.id) || { person: '', type: 'vacation', start: '', end: '', hours: null, note: '' });
      const mode = taken(editor, 'mode', item.hours == null ? 'days' : 'hours') === 'hours' ? 'hours' : 'days';
      title = editor.id === 'new' ? 'Add days off' : 'Edit days off';
      const chosenPerson = taken(editor, 'person', item.person);
      const allowedTeams = teamsForAccess(data, access);
      const requestedTeam = taken(editor, 'teamId', editor.teamId || '');
      const teamId = allowedTeams.some(team => team.id === requestedTeam) ? requestedTeam : '';
      const names = (access.allTeams && !teamId ? namesOnTeam(data, '') : (teamId ? namesOnTeam(data, teamId) : allowedTeams.reduce((list, team) => {
        namesOnTeam(data, team.id).forEach(name => {
          if (!list.some(item => norm(item) === norm(name))) list.push(name);
        });
        return list;
      }, []))).sort((a, b) => a.localeCompare(b));
      const type = taken(editor, 'type', item.type);
      const hoursRaw = taken(editor, 'hours', item.hours == null ? 8 : item.hours);
      const hoursNumber = Number(hoursRaw);
      const hoursValue = Number.isFinite(hoursNumber) && hoursNumber > 0 ? String(Math.round(hoursNumber * 2) / 2) : '8';
      const startValue = taken(editor, 'start', item.start) || '';
      const hasEnd = editor && editor.draft && Object.prototype.hasOwnProperty.call(editor.draft, 'end');
      const endValue = hasEnd ? (editor.draft.end || startValue) : (item.end || startValue);
      const teamOptions = '<option value="">All</option>' + allowedTeams.map(team => {
        return '<option value="' + esc(team.id) + '"' + (team.id === teamId ? ' selected' : '') + '>' + esc(team.name || 'Untitled team') + '</option>';
      }).join('');
      const options = TIME_TYPES.map(value => '<option value="' + value + '"' + (value === type ? ' selected' : '') + '>' + TYPE_LABELS[value] + '</option>').join('');
      const suggestions = names.map(name => {
        return '<li><button type="button" data-name="' + esc(name) + '" onmousedown="event.preventDefault();resourcePickPerson(decodeURIComponent(\'' + jsArg(name) + '\'))">' + esc(name) + '</button></li>';
      }).join('');
      const personField = '<label class="res-pop-field"><span>Name</span><div class="res-combo">'
        + '<input id="res-edit-person" class="res-field" type="text" placeholder="Search or select" autocomplete="off" value="' + esc(chosenPerson) + '" oninput="resourceFilterPerson()" onfocus="resourceFilterPerson(true)" onblur="resourceHidePersonList()">'
        + '<button type="button" class="res-combo-btn" aria-label="Show names" onmousedown="event.preventDefault();resourceTogglePersonList()"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
        + '<ul class="res-person-list" id="res-person-list" hidden>' + suggestions + '<li class="res-combo-empty" hidden>No people match.</li></ul>'
        + '</div></label>';
      const bookMode = '<div class="res-book" role="radiogroup" aria-label="Book">'
        + '<label><input type="radio" name="res-edit-mode" value="days"' + (mode === 'days' ? ' checked' : '') + ' onchange="resourceTimeRefresh()"> Days</label>'
        + '<label><input type="radio" name="res-edit-mode" value="hours"' + (mode === 'hours' ? ' checked' : '') + ' onchange="resourceTimeRefresh()"> Hours</label>'
        + '</div>';
      const when = mode === 'hours'
        ? '<div class="res-pop-pair">'
          + popField('Date', '<input id="res-edit-start" class="res-field res-date" type="date" value="' + esc(startValue) + '">')
          + popField('Hours', '<input id="res-edit-hours" class="res-field" type="number" min="0.5" max="8" step="0.5" inputmode="decimal" aria-label="Hours" value="' + esc(hoursValue) + '">')
          + '</div>'
        : '<div class="res-pop-pair">'
          + popField('From', '<input id="res-edit-start" class="res-field res-date" type="date" value="' + esc(startValue) + '" onchange="resourceSyncOffEnd(this)">')
          + popField('To', '<input id="res-edit-end" class="res-field res-date" type="date"' + (endValue === startValue ? ' data-mirror="' + esc(endValue) + '"' : '') + ' value="' + esc(endValue) + '">')
          + '</div>';
      const bookNote = '8 hours is a full day. Less than that leaves the rest of the day open on the release plan.';
      fields = '<div class="res-pop-pair res-who-row">'
        + popField('Team', '<select id="res-edit-team" class="res-field" title="Optional. Filters the name list." onchange="resourceTimeRefresh()">' + teamOptions + '</select>')
        + personField
        + '</div>'
        + popField('Type', '<div class="res-type is-' + esc(type) + '" id="res-type-wrap"><select id="res-edit-type" class="res-field" onchange="resourcePaintType(this)">' + options + '</select></div>')
        + bookMode
        + when
        + '<p class="res-book-note">' + esc(bookNote) + '</p>'
        + popField('Note', '<input id="res-edit-note" class="res-field" type="text" value="' + esc(taken(editor, 'note', item.note)) + '">')
        + (editor.error ? '<p class="res-pop-error" role="alert">' + esc(editor.error) + '</p>' : '');
      if (editor.id !== 'new') remove = '<button type="button" class="btn btn-sm" onclick="resourceDeleteEditor()">Remove</button>';
    } else if (editor.kind === 'month') {
      const detail = renderMonthDetails(data, editor, access);
      title = detail.title;
      fields = detail.fields;
    }
    const actions = editor.kind === 'month'
      ? '<button type="button" class="btn btn-sm" onclick="resourceCloseEditor()">Close</button>'
      : remove + '<button type="button" class="btn btn-sm" onclick="resourceCloseEditor()">Cancel</button><button type="button" class="btn btn-sm primary" onclick="resourceSaveEditor()">Save</button>';
    return '<div class="res-pop" onclick="if(event.target===this)resourceCloseEditor()">'
      + '<div class="res-pop-card' + (editor.kind === 'team' ? ' is-wide' : (editor.kind === 'timeoff' ? ' is-time' : '')) + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">'
      + '<h3>' + esc(title) + '</h3>'
      + fields
      + '<div class="res-pop-actions">' + actions + '</div>'
      + '</div></div>';
  }

  function pageSection(opts) {
    if (opts.section === 'holidays' || opts.section === 'time' || opts.section === 'teams') return opts.section;
    if (opts.tab === 'time' || opts.tab === 'days') return 'time';
    if (opts.tab === 'holidays') return 'holidays';
    return 'teams';
  }

  function renderPage(resources, options) {
    const data = normalizeResources(resources);
    const opts = options || {};
    const access = normalizeAccess(opts.access);
    opts.access = access;
    const section = pageSection(opts);
    let title = 'Team Management';
    let blurb = access.allTeams
      ? 'Each team is one row. Edit opens the whole team: projects, managers, developers, and product QAs.'
      : 'Each team is one row. You can edit the teams you lead. Only a superadmin can add or remove a team.';
    const addTeam = access.allTeams ? '<button class="btn btn-sm primary" type="button" onclick="resourceOpenEditor(\'team\',\'new\')">Add team</button>' : '';
    let body = '<div class="card"><div class="res-section-head"><h2>Teams</h2>' + addTeam + '</div>' + renderPeople(data, opts.people, opts.projects, access) + '</div>';
    if (section === 'holidays') {
      title = 'Holiday Management';
      blurb = 'A holiday covers the provinces you choose. Outside Canada it covers that whole country.';
      const addHoliday = access.holidays ? '<button class="btn btn-sm primary" type="button" onclick="resourceOpenEditor(\'holiday\',\'new\')">Add holiday</button>' : '';
      body = '<div class="card"><div class="res-section-head"><h2>Statutory holidays</h2>' + addHoliday + '</div>' + renderHolidays(data, access) + '</div>';
    } else if (section === 'time') {
      title = 'Time Management';
      blurb = access.allTeams
        ? 'Each cell is how many days that person is off in that month. 8 hours is a full day, and a shorter booking counts as part of a day. Click a cell for the details.'
        : 'You can see everyone’s days off. You can record days off only for people on teams you lead. Each cell is how many days that person is off in that month.';
      body = '<div class="card">' + renderTime(data, opts) + '</div>';
    }
    return '<div class="res-page">'
      + '<div class="res-top"><div><h2>' + title + '</h2><p>' + blurb + '</p></div><div class="res-top-side"><span id="res-save-msg"></span></div></div>'
      + body
      + renderEditor(data, opts.editor, opts.people, opts.projects, access)
      + '</div>';
  }

  return {
    COUNTRIES,
    CA_PROVINCES,
    TIME_TYPES,
    TYPE_LABELS,
    esc,
    isCanada,
    provinceCode,
    normalizeResources,
    personByName,
    personListed,
    personLocation,
    syncPersonLocations,
    holidayHits,
    renamePerson,
    retargetOrphan,
    closureIndex,
    closuresFor,
    teamPeople,
    teamsForProject,
    leadersForProject,
    teamLedBy,
    retainResourcesForActor,
    teamDaysOff,
    replaceTeamDaysOff,
    orphanPeople,
    addTeam,
    removeTeam,
    addDeveloper,
    removeDeveloper,
    addQa,
    removeQa,
    addHoliday,
    removeHoliday,
    toggleProvince,
    addTimeOff,
    removeTimeOff,
    renderPage,
  };
});
