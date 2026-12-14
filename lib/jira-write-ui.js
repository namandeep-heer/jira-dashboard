/**
 * Editors for Jira writeback. The server writes with the signed-in user's token.
 */
(function () {
  const EDITABLE = {
    status: { kind: 'transition', label: 'Status', note: 'This moves the ticket in Jira.' },
    cf_devest: { kind: 'number', label: 'Dev Estimate (Days)' },
    cf_devact: { kind: 'number', label: 'Dev Actual (Days)' },
    cf_scope: { kind: 'option', label: 'Scope Commitment', note: 'This changes the scope used in the release score.' },
    cf_scopesc: { kind: 'option', label: 'Scope Commitment At SC', note: 'This is the scope recorded at scope commitment. Changing it changes the release score.' },
    cf_clarity: { kind: 'option', label: 'A + Clarity' },
    cf_custcom: { kind: 'option', label: 'Customer Commitment', multiple: true },
    cf_custint: { kind: 'option', label: 'Customer Interest', multiple: true },
    assignee: { kind: 'user', label: 'Assignee' },
    cf_devpart: { kind: 'user', label: 'Development Partner' },
    cf_dev: { kind: 'user', label: 'Development' },
    cf_product: { kind: 'user', label: 'Product' },
    fixVersions: { kind: 'versions', label: 'Fix Versions', note: 'This changes which release the ticket belongs to.' },
    parent: { kind: 'parent', label: 'Parent' },
    priority: { kind: 'priority', label: 'Priority' },
    summary: { kind: 'summary', label: 'Summary' },
  };

  let root = null;
  let lastFocus = null;
  let session = 0;
  let busy = false;
  let onKey = null;

  function canEdit(id) {
    return !!EDITABLE[id];
  }

  function fieldDef(logicalId) {
    return (typeof ALL_FIELDS !== 'undefined' && ALL_FIELDS.find(function (field) { return field.id === logicalId; })) || null;
  }

  function jiraFieldId(logicalId) {
    const field = fieldDef(logicalId);
    if (!field) return logicalId;
    return typeof jiraId === 'function' ? jiraId(field) : field.jira;
  }

  function findIssue(key) {
    let found = null;
    function walk(projects) {
      if (found || !projects || typeof projects !== 'object') return;
      Object.keys(projects).forEach(function (name) {
        const bucket = projects[name];
        const issues = bucket && bucket.issues;
        if (!Array.isArray(issues)) return;
        issues.forEach(function (issue) {
          if (!found && issue && issue.key === key) found = issue;
        });
      });
    }
    if (typeof S !== 'undefined') {
      const open = S._ticketIssue;
      if (open && String(open.key || '').toUpperCase() === String(key || '').toUpperCase()) return open;
      walk(S.cache);
      if (S.releaseCache) Object.keys(S.releaseCache).forEach(function (name) { walk(S.releaseCache[name]); });
    }
    return found;
  }

  function rawField(issue, logicalId) {
    const field = fieldDef(logicalId);
    if (!field || !issue || !issue.fields) return null;
    return issue.fields[jiraFieldId(logicalId)];
  }

  function ensureRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'jira-write-root';
    root.hidden = true;
    root.innerHTML = ''
      + '<div class="jw-backdrop" data-jw-close="1"></div>'
      + '<div class="jw-panel" role="dialog" aria-modal="true" aria-labelledby="jw-title" tabindex="-1">'
      + '  <header class="jw-head"><div><p class="jw-key" id="jw-key"></p><h2 id="jw-title"></h2></div>'
      + '    <button type="button" class="btn btn-sm" data-jw-close="1">Close</button></header>'
      + '  <p class="jw-note" id="jw-note" hidden></p>'
      + '  <div class="jw-body" id="jw-body"></div>'
      + '  <p class="jw-error" id="jw-error" role="alert" hidden></p>'
      + '  <footer class="jw-foot"><span class="jw-foot-note">Saves with your Jira account.</span>'
      + '    <button type="button" class="btn btn-sm" data-jw-close="1">Cancel</button>'
      + '    <button type="button" class="btn btn-sm primary" id="jw-save">Save to Jira</button></footer>'
      + '</div>';
    document.body.appendChild(root);
    root.addEventListener('click', function (event) {
      if (event.target && event.target.closest && event.target.closest('[data-jw-close]')) close();
    });
    document.addEventListener('mousedown', function (event) {
      if (!root || root.hidden || !root.classList.contains('is-inline')) return;
      if (root.contains(event.target)) return;
      close();
    });
    document.addEventListener('scroll', function (event) {
      if (!root || root.hidden || !root.classList.contains('is-inline')) return;
      if (event.target && root.contains(event.target)) return;
      close();
    }, true);
    document.getElementById('jw-save').addEventListener('click', saveCurrent);
    return root;
  }

  function close() {
    if (busy) return;
    const prev = current;
    session += 1;
    current = null;
    let restoredInline = false;
    if (prev && prev.inline && prev.cell && prev.cell.isConnected && !prev.committed) {
      prev.cell.classList.remove('is-editing');
      prev.cell.innerHTML = prev.restore;
      const button = prev.cell.querySelector('.jw-inline');
      if (button) {
        button.focus();
        restoredInline = true;
      }
    }
    const dialogBody = document.getElementById('jw-body');
    if (dialogBody) dialogBody.innerHTML = '';
    if (root) {
      root.hidden = true;
      root.classList.remove('is-inline');
      const panel = root.querySelector('.jw-panel');
      if (panel) {
        panel.classList.remove('is-create');
        panel.classList.remove('is-inline');
        panel.style.left = '';
        panel.style.top = '';
        panel.style.width = '';
        panel.style.transform = '';
      }
    }
    if (onKey) {
      document.removeEventListener('keydown', onKey);
      onKey = null;
    }
    if (!restoredInline && lastFocus && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  }

  function showError(message) {
    let el = current && current.inline && current.host
      ? current.host.querySelector('.jw-inline-error')
      : document.getElementById('jw-error');
    if (!el && current && current.inline && current.host) {
      el = document.createElement('p');
      el.className = 'jw-inline-error';
      el.setAttribute('role', 'alert');
      current.host.appendChild(el);
    }
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
  }

  function bodyEl() {
    if (current && current.inline && current.host) return current.host;
    return document.getElementById('jw-body');
  }

  function anchorPanel(target) {
    const panel = root && root.querySelector('.jw-panel');
    if (!panel) return;
    if (!target || typeof target.getBoundingClientRect !== 'function' || !target.isConnected) {
      root.classList.remove('is-inline');
      panel.classList.remove('is-inline');
      panel.style.left = '';
      panel.style.top = '';
      panel.style.width = '';
      panel.style.transform = '';
      return;
    }
    root.classList.add('is-inline');
    panel.classList.add('is-inline');
    const rect = target.getBoundingClientRect();
    const margin = 8;
    const width = Math.min(380, window.innerWidth - margin * 2);
    let left = rect.left;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
    if (left < margin) left = margin;
    let top = rect.bottom + 6;
    panel.style.width = width + 'px';
    panel.style.transform = 'none';
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    const height = panel.offsetHeight || 280;
    if (top + height > window.innerHeight - margin) {
      panel.style.top = Math.max(margin, rect.top - height - 6) + 'px';
    }
  }

  function saveLabel() {
    if (current && current.mode === 'create') return busy ? 'Creating…' : 'Create in Jira';
    return busy ? 'Saving…' : 'Save to Jira';
  }

  function setBusy(next) {
    busy = next;
    const save = document.getElementById('jw-save');
    if (save) {
      save.disabled = next;
      save.textContent = saveLabel();
    }
    if (root) root.querySelectorAll('input, select, textarea, button').forEach(function (el) {
      if (el.id === 'jw-save') return;
      if (next) el.setAttribute('disabled', 'disabled');
      else el.removeAttribute('disabled');
    });
    if (current && current.host) {
      current.host.querySelectorAll('input, select, textarea, button').forEach(function (el) {
        el.disabled = next;
      });
    }
  }

  function bindKeys() {
    if (onKey) document.removeEventListener('keydown', onKey);
    onKey = function (event) {
      if (root.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        saveCurrent();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(root.querySelectorAll('button, input, select, textarea')).filter(function (el) {
        return !el.disabled && !el.hidden;
      });
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
  }

  function focusFirst() {
    if (current && current.anchor) anchorPanel(current.anchor);
    const item = current && current.inline && current.host
      ? current.host.querySelector('input, select, textarea')
      : (root && root.querySelector('#jw-body input, #jw-body select, #jw-body textarea, #jw-body button'));
    if (!item) return;
    item.focus();
    if (current && current.inline && item.select && item.tagName !== 'SELECT') {
      try { item.select(); } catch (err) { /* number inputs can reject select */ }
    }
  }

  let current = null;

  function open(event, key, logicalId) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const spec = EDITABLE[logicalId];
    if (!spec) return;
    const anchor = event && event.currentTarget && event.currentTarget.isConnected ? event.currentTarget : null;
    const returnFocus = anchor || document.activeElement;
    if (current && current.inline) {
      if (busy) return;
      close();
    }
    const issue = findIssue(key);
    lastFocus = returnFocus;
    ensureRoot();
    const panel = root.querySelector('.jw-panel');
    if (panel) panel.classList.remove('is-create');
    const foot = root.querySelector('.jw-foot-note');
    if (foot) foot.textContent = 'Saves with your Jira account.';
    current = { key: key, logicalId: logicalId, spec: spec, issue: issue, token: ++session, anchor: anchor };
    busy = false;
    const saveBtn = document.getElementById('jw-save');
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save to Jira';
    document.getElementById('jw-key').textContent = key;
    document.getElementById('jw-title').textContent = spec.label;
    const note = document.getElementById('jw-note');
    note.hidden = !spec.note;
    note.textContent = spec.note || '';
    showError('');
    root.hidden = false;
    anchorPanel(anchor);
    bindKeys();
    if (panel && !anchor) panel.focus();
    const body = bodyEl();
    if (!issue) {
      body.innerHTML = '<p class="jw-empty-copy">This ticket is not in the synced cache.</p>';
      document.getElementById('jw-save').disabled = true;
      return;
    }
    if (!issue.fields || !issue.fields.updated) {
      body.innerHTML = '<p class="jw-empty-copy">Refresh this release before editing. The cached ticket has no updated time.</p>';
      document.getElementById('jw-save').disabled = true;
      return;
    }
    body.innerHTML = '<p class="jw-empty-copy">Loading choices from Jira…</p>';
    loadForm(current).catch(function (err) {
      if (current.token !== session) return;
      body.innerHTML = '';
      showError(err.message || 'Could not load this field from Jira.');
      document.getElementById('jw-save').disabled = true;
    });
  }

  async function loadForm(state) {
    const token = state.token;
    if (state.spec.kind === 'transition') {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(state.key) + '/transitions');
      const json = await res.json().catch(function () { return {}; });
      if (token !== session) return;
      if (!res.ok) throw new Error(json.error || 'Could not load transitions.');
      state.transitions = json.transitions || [];
      renderTransition(state);
      return;
    }
    if (state.spec.kind === 'versions') {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(state.key) + '/versions');
      const json = await res.json().catch(function () { return {}; });
      if (token !== session) return;
      if (!res.ok) throw new Error(json.error || 'Could not load fix versions.');
      state.versions = json.versions || [];
      renderVersions(state);
      return;
    }
    if (state.spec.kind === 'summary') {
      await renderSummary(state);
      return;
    }
    if (state.logicalId === 'assignee') {
      state.fieldId = 'assignee';
      if (token !== session) return;
      renderUser(state);
      return;
    }
    if (state.spec.kind === 'parent') {
      if (token !== session) return;
      renderParent(state);
      return;
    }
    const fieldId = jiraFieldId(state.logicalId);
    state.fieldId = fieldId;
    const res = await authFetch('/api/jira/issue/' + encodeURIComponent(state.key) + '/meta?field=' + encodeURIComponent(fieldId));
    const json = await res.json().catch(function () { return {}; });
    if (token !== session) return;
    if (!res.ok) throw new Error(json.error || 'You cannot edit this field on this ticket.');
    state.meta = json;
    renderMeta(state);
  }

  function sameText(a, b) {
    return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
  }

  async function renderSummary(state) {
    const cached = (state.issue.fields && state.issue.fields.summary) || '';
    state.summaryBaseline = cached;
    let value = cached;
    let note = '';
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(state.key));
      const json = await res.json().catch(function () { return {}; });
      if (state.token !== session) return;
      if (res.ok && typeof json.summary === 'string') {
        value = json.summary;
        state.summaryBaseline = json.summary;
        if (json.updated) state.issue.fields.updated = json.updated;
        if (!sameText(value, cached)) note = 'Loaded the current summary from Jira.';
      } else if (!res.ok) {
        note = json.error || 'Showing the synced summary. Jira could not be reloaded.';
      }
    } catch (err) {
      if (state.token !== session) return;
      note = 'Showing the synced summary. Jira could not be reloaded.';
    }
    if (state.token !== session) return;
    const summaryField = '<textarea id="jw-summary" class="' + (state.inline ? 'jw-inline-input' : 'jw-input jw-summary') + '" maxlength="255" rows="' + (state.inline ? '3' : '4') + '" aria-label="Summary">' + esc(value) + '</textarea>';
    bodyEl().innerHTML = (state.inline ? '' : '<label class="jw-label" for="jw-summary">Summary</label>')
      + summaryField
      + (note ? '<p class="jw-hint">' + esc(note) + '</p>' : '');
    captureBaseline(state);
    focusFirst();
  }

  function renderParent(state) {
    const parent = state.issue.fields && state.issue.fields.parent;
    const key = parent && parent.key || '';
    const parentHint = esc(parent && parent.fields && parent.fields.summary || '');
    bodyEl().innerHTML = (state.inline ? '' : '<label class="jw-label" for="jw-parent">Parent key</label>')
      + '<input id="jw-parent" class="' + (state.inline ? 'jw-inline-input' : 'jw-input') + '" type="text" autocomplete="off" spellcheck="false" placeholder="' + (state.inline ? 'Parent key' : 'Leave blank to clear') + '" aria-label="Parent" value="' + esc(key) + '">'
      + '<p class="jw-hint" id="jw-parent-hint">' + parentHint + '</p>';
    captureBaseline(state);
    const input = document.getElementById('jw-parent');
    let timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      const token = state.token;
      timer = setTimeout(function () { previewParent(input.value, token); }, 250);
    });
    focusFirst();
  }

  async function previewParent(value, token) {
    const hint = document.getElementById('jw-parent-hint');
    const key = String(value || '').trim().toUpperCase();
    if (!hint || token !== session) return;
    if (!key) { hint.textContent = 'The parent will be cleared.'; return; }
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) { hint.textContent = 'Enter a ticket key.'; return; }
    hint.textContent = 'Looking up ' + key + '…';
    const res = await authFetch('/api/jira/issue/' + encodeURIComponent(key));
    const json = await res.json().catch(function () { return {}; });
    if (token !== session) return;
    if (!res.ok) { hint.textContent = json.error || 'No ticket with that key.'; return; }
    hint.textContent = json.key + (json.type ? ' · ' + json.type : '') + (json.summary ? ' — ' + json.summary : '');
  }

  function optionLabel(value) {
    return value.value || value.name || value.id || '';
  }

  function renderMeta(state) {
    const meta = state.meta || {};
    const allowed = meta.allowedValues || [];
    if (state.spec.kind === 'priority' || allowed.length) {
      renderChoice(state, allowed, state.spec.kind === 'priority');
      return;
    }
    if (meta.schemaType === 'number' || state.spec.kind === 'number') {
      renderNumber(state);
      return;
    }
    if (meta.schemaType === 'user' || state.spec.kind === 'user') {
      renderUser(state);
      return;
    }
    if (meta.schemaType === 'string') {
      const raw = rawField(state.issue, state.logicalId);
      const text = raw == null ? '' : String(raw.value || raw.name || raw);
      bodyEl().innerHTML = '<label class="jw-label" for="jw-text">' + esc(state.spec.label) + '</label>'
        + '<input id="jw-text" class="jw-input" type="text" maxlength="2000" value="' + esc(text) + '">';
      state.control = 'text';
      captureBaseline(state);
      focusFirst();
      return;
    }
    bodyEl().innerHTML = '<p class="jw-empty-copy">This field type cannot be edited here.</p>';
    document.getElementById('jw-save').disabled = true;
  }

  function renderMultiChoice(state, allowed, raw) {
    const selected = new Set(choiceEntries(raw).map(function (entry) { return entry.id; }).filter(Boolean));
    const items = allowed.map(function (value) {
      const id = value.id != null ? String(value.id) : '';
      return id ? { id: id, label: optionLabel(value) || id } : null;
    }).filter(Boolean);
    choiceEntries(raw).forEach(function (entry) {
      if (entry.id && !items.some(function (item) { return item.id === entry.id; })) {
        items.unshift({ id: entry.id, label: entry.label || entry.id });
      }
    });
    if (!items.length) {
      bodyEl().innerHTML = '<p class="jw-empty-copy">This field has no choices.</p>';
      const save = document.getElementById('jw-save');
      if (save) save.disabled = true;
      return;
    }
    bodyEl().innerHTML = '<div class="jw-list">' + items.map(function (item, index) {
      const id = 'jw-opt-' + index;
      return '<label class="jw-check" for="' + id + '"><input id="' + id + '" type="checkbox" value="' + esc(item.id) + '"'
        + (selected.has(item.id) ? ' checked' : '') + '><span>' + esc(item.label) + '</span></label>';
    }).join('') + '</div><p class="jw-hint">Uncheck every value to clear this field.</p>';
    state.control = 'options';
    captureBaseline(state);
    focusFirst();
  }

  function renderChoice(state, allowed, isPriority) {
    const raw = isPriority
      ? (state.issue.fields && state.issue.fields.priority)
      : rawField(state.issue, state.logicalId);
    if (!isPriority && (state.spec.multiple || Array.isArray(raw))) {
      renderMultiChoice(state, allowed, raw);
      return;
    }
    const currentId = raw && raw.id != null ? String(raw.id) : '';
    const currentLabel = raw && (raw.name || raw.value) || (typeof raw === 'string' ? raw : '');
    let matched = false;
    const options = allowed.map(function (value) {
      const id = value.id || '';
      const label = optionLabel(value);
      const selected = currentId ? String(id) === currentId : !!(currentLabel && label === currentLabel);
      if (selected) matched = true;
      return '<option value="' + esc(id || label) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
    const currentOption = !matched && (currentId || currentLabel)
      ? '<option value="' + esc(currentId || currentLabel) + '" selected>' + esc(currentLabel || currentId) + '</option>'
      : '';
    const clear = isPriority ? '' : '<option value="">Clear</option>';
    const choiceClass = state.inline ? 'jw-inline-input' : 'jw-input';
    bodyEl().innerHTML = (state.inline ? '' : '<label class="jw-label" for="jw-choice">' + esc(state.spec.label) + '</label>')
      + '<select id="jw-choice" class="' + choiceClass + '" aria-label="' + esc(state.spec.label) + '">' + clear + currentOption + options + '</select>';
    state.control = isPriority ? 'priority' : 'option';
    state.choiceByValue = {};
    allowed.forEach(function (value) {
      state.choiceByValue[value.id || optionLabel(value)] = value;
    });
    captureBaseline(state);
    focusFirst();
  }

  function renderNumber(state) {
    const raw = rawField(state.issue, state.logicalId);
    const value = raw == null || raw === '' ? '' : String(raw);
    bodyEl().innerHTML = '<label class="jw-label" for="jw-number">' + esc(state.spec.label) + '</label>'
      + '<input id="jw-number" class="jw-input" type="number" min="0" max="100000" step="0.5" inputmode="decimal" value="' + esc(value) + '">'
      + '<p class="jw-hint">Leave blank to clear the field.</p>';
    state.control = 'number';
    captureBaseline(state);
    focusFirst();
  }

  function renderUser(state) {
    const raw = rawField(state.issue, state.logicalId);
    const person = Array.isArray(raw) ? raw[0] : raw;
    state.accountId = person && person.accountId || '';
    const name = person && (person.displayName || person.name) || 'No one assigned';
    bodyEl().innerHTML = '<p class="jw-current" id="jw-user-current">' + esc(name) + '</p>'
      + '<label class="jw-label" for="jw-user-q">Search people</label>'
      + '<input id="jw-user-q" class="jw-input" type="search" autocomplete="off">'
      + '<div class="jw-list" id="jw-user-list" role="listbox"></div>'
      + '<button type="button" class="btn btn-sm" id="jw-unassign">Clear assignment</button>';
    state.control = 'user';
    document.getElementById('jw-unassign').addEventListener('click', function () {
      state.accountId = '';
      document.getElementById('jw-user-current').textContent = 'Assignment will be cleared';
    });
    const input = document.getElementById('jw-user-q');
    let timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      const token = state.token;
      timer = setTimeout(function () { searchUsers(state, input.value, token); }, 220);
    });
    if (state.logicalId === 'assignee') searchUsers(state, '', state.token);
    captureBaseline(state);
    focusFirst();
  }

  async function searchUsers(state, query, token) {
    const list = document.getElementById('jw-user-list');
    if (!list || token !== session) return;
    const fieldId = state.logicalId === 'assignee' ? 'assignee' : state.fieldId;
    const params = new URLSearchParams({ query: query || '', issueKey: state.key, fieldId: fieldId });
    const res = await authFetch('/api/jira/users?' + params.toString());
    const json = await res.json().catch(function () { return {}; });
    if (token !== session) return;
    if (!res.ok) {
      list.innerHTML = '<p class="jw-hint">' + esc(json.error || 'Could not search people.') + '</p>';
      return;
    }
    const users = json.users || [];
    if (!users.length) {
      list.innerHTML = '<p class="jw-hint">No matching people.</p>';
      return;
    }
    list.innerHTML = users.map(function (user) {
      return '<button type="button" class="jw-pick" data-account="' + esc(user.accountId) + '">' + esc(user.displayName) + '</button>';
    }).join('');
    list.querySelectorAll('.jw-pick').forEach(function (button) {
      button.addEventListener('click', function () {
        state.accountId = button.getAttribute('data-account');
        document.getElementById('jw-user-current').textContent = button.textContent;
      });
    });
  }

  function renderVersions(state) {
    const selected = new Set(((state.issue.fields && state.issue.fields.fixVersions) || []).map(function (version) {
      return version && version.id != null ? String(version.id) : '';
    }));
    const versions = state.versions.slice().sort(function (a, b) {
      if (!!a.released !== !!b.released) return a.released ? 1 : -1;
      return String(a.name).localeCompare(String(b.name), undefined, { numeric: true });
    }).filter(function (version) {
      return !version.archived || selected.has(version.id);
    });
    if (!versions.length) {
      bodyEl().innerHTML = '<p class="jw-empty-copy">This project has no fix versions.</p>';
      document.getElementById('jw-save').disabled = true;
      return;
    }
    bodyEl().innerHTML = '<div class="jw-list">' + versions.map(function (version) {
      const id = 'jw-ver-' + version.id;
      return '<label class="jw-check" for="' + id + '"><input id="' + id + '" type="checkbox" value="' + esc(version.id) + '" data-name="' + esc(version.name) + '"'
        + (selected.has(version.id) ? ' checked' : '') + '>'
        + '<span>' + esc(version.name) + (version.released ? ' <span class="jw-muted">released</span>' : '') + '</span></label>';
    }).join('') + '</div><p class="jw-hint">Uncheck every version to clear Fix Version.</p>';
    state.control = 'versions';
    captureBaseline(state);
    focusFirst();
  }

  function renderTransition(state) {
    const transitions = state.transitions || [];
    if (!transitions.length) {
      bodyEl().innerHTML = '<p class="jw-empty-copy">No transitions are available for your Jira account.</p>';
      document.getElementById('jw-save').disabled = true;
      return;
    }
    const current = (state.issue.fields && state.issue.fields.status && state.issue.fields.status.name) || '';
    bodyEl().innerHTML = '<p class="jw-current">Now ' + esc(current) + '</p><div class="jw-list" id="jw-transitions">'
      + transitions.map(function (transition) {
        const label = transition.to && transition.to.name ? transition.to.name : transition.name;
        return '<label class="jw-check"><input type="radio" name="jw-transition" value="' + esc(transition.id) + '">'
          + '<span>' + esc(label) + '</span></label>';
      }).join('') + '</div><div id="jw-transition-extra"></div>';
    state.control = 'transition';
    captureBaseline(state);
    root.querySelectorAll('input[name="jw-transition"]').forEach(function (input) {
      input.addEventListener('change', function () { renderTransitionExtra(state, input.value); });
    });
    focusFirst();
  }

  function renderTransitionExtra(state, id) {
    const extra = document.getElementById('jw-transition-extra');
    const transition = (state.transitions || []).find(function (item) { return item.id === id; });
    state.transition = transition;
    if (!extra || !transition) return;
    if (transition.unsupported && transition.unsupported.length) {
      extra.innerHTML = '<p class="jw-hint">This transition asks for ' + esc(transition.unsupported.join(', '))
        + ', which this dashboard cannot fill. Open the ticket in Jira.</p>';
      return;
    }
    extra.innerHTML = (transition.fields || []).map(function (field) {
      if (field.kind === 'comment') {
        return '<label class="jw-label" for="jw-comment">' + esc(field.name) + '</label><textarea id="jw-comment" class="jw-input" rows="3" maxlength="2000"></textarea>';
      }
      const options = (field.allowedValues || []).map(function (value) {
        return '<option value="' + esc(value.id) + '">' + esc(value.label) + '</option>';
      }).join('');
      return '<label class="jw-label" for="jw-resolution">' + esc(field.name) + '</label><select id="jw-resolution" class="jw-input"><option value="">Choose</option>' + options + '</select>';
    }).join('');
  }

  function collect(state) {
    if (state.control === 'summary' || state.spec.kind === 'summary') {
      return { type: 'summary', summary: document.getElementById('jw-summary').value };
    }
    if (state.control === 'number') {
      return { type: 'number', fieldId: state.fieldId, value: document.getElementById('jw-number').value };
    }
    if (state.control === 'text') {
      return { type: 'text', fieldId: state.fieldId, text: document.getElementById('jw-text').value };
    }
    if (state.control === 'priority') {
      const selected = document.getElementById('jw-choice').value;
      const choice = state.choiceByValue[selected];
      if (!choice || !choice.id) throw new Error('Choose a priority.');
      return { type: 'priority', priorityId: choice.id };
    }
    if (state.control === 'options') {
      const optionIds = Array.from(bodyEl().querySelectorAll('.jw-check input:checked')).map(function (input) {
        return input.value;
      });
      return { type: 'option', fieldId: state.fieldId, optionIds: optionIds, multiple: true };
    }
    if (state.control === 'option') {
      const selected = document.getElementById('jw-choice').value;
      if (!selected) return { type: 'option', fieldId: state.fieldId, optionId: null };
      const choice = state.choiceByValue[selected] || {};
      if (choice.id) return { type: 'option', fieldId: state.fieldId, optionId: choice.id };
      return { type: 'option', fieldId: state.fieldId, optionValue: choice.value || selected };
    }
    if (state.control === 'user') {
      return {
        type: 'user',
        fieldId: state.logicalId === 'assignee' ? 'assignee' : state.fieldId,
        accountId: state.accountId || null,
      };
    }
    if (state.control === 'versions') {
      const versions = Array.from(root.querySelectorAll('.jw-check input:checked')).map(function (input) {
        return { id: input.value, name: input.getAttribute('data-name') || '' };
      });
      return { type: 'versions', versions: versions };
    }
    if (state.spec.kind === 'parent') {
      const parentKey = document.getElementById('jw-parent').value.trim();
      if (parentKey && parentKey.toUpperCase() === state.key) throw new Error('A ticket cannot be its own parent.');
      return { type: 'parent', parentKey: parentKey };
    }
    if (state.control === 'transition') {
      const selected = root.querySelector('input[name="jw-transition"]:checked');
      if (!selected) throw new Error('Choose a status.');
      const transition = (state.transitions || []).find(function (item) { return item.id === selected.value; });
      if (transition && transition.unsupported && transition.unsupported.length) {
        throw new Error('Open the ticket in Jira to use this transition.');
      }
      const change = { type: 'transition', transitionId: selected.value };
      const resolution = document.getElementById('jw-resolution');
      if (resolution) {
        if (!resolution.value) throw new Error('Choose a resolution.');
        change.resolutionId = resolution.value;
      }
      const comment = document.getElementById('jw-comment');
      if (comment) {
        if (!comment.value.trim()) throw new Error('Enter the transition comment.');
        change.comment = comment.value;
      }
      return change;
    }
    throw new Error('This field cannot be saved.');
  }

  function captureBaseline(state) {
    if (!state || !state.issue) return;
    const fields = state.issue.fields || {};
    if (state.spec.kind === 'summary') state.fieldBaseline = state.summaryBaseline != null ? state.summaryBaseline : (fields.summary || '');
    else if (state.spec.kind === 'transition') state.fieldBaseline = fields.status || null;
    else if (state.spec.kind === 'priority') state.fieldBaseline = fields.priority || null;
    else if (state.spec.kind === 'parent') state.fieldBaseline = fields.parent || null;
    else if (state.spec.kind === 'versions') state.fieldBaseline = fields.fixVersions || [];
    else if (state.logicalId === 'assignee') state.fieldBaseline = fields.assignee || null;
    else state.fieldBaseline = rawField(state.issue, state.logicalId);
  }

  function conflictFieldId(state) {
    if (!state || state.spec.kind === 'summary') return '';
    if (state.spec.kind === 'transition') return 'status';
    if (state.spec.kind === 'priority') return 'priority';
    if (state.spec.kind === 'parent') return 'parent';
    if (state.spec.kind === 'versions') return 'fixVersions';
    if (state.logicalId === 'assignee') return 'assignee';
    return state.fieldId || jiraFieldId(state.logicalId);
  }

  function eachCachedIssue(fn) {
    if (typeof S === 'undefined') return;
    function walk(projects) {
      if (!projects || typeof projects !== 'object') return;
      Object.keys(projects).forEach(function (name) {
        const issues = projects[name] && projects[name].issues;
        if (Array.isArray(issues)) issues.forEach(fn);
      });
    }
    walk(S.cache);
    if (S.releaseCache) Object.keys(S.releaseCache).forEach(function (name) { walk(S.releaseCache[name]); });
    if (S._projData) {
      Object.keys(S._projData).forEach(function (name) {
        const data = S._projData[name];
        if (data && Array.isArray(data.issues)) data.issues.forEach(fn);
      });
    }
  }

  function stampUpdated(key, updated) {
    if (!key || !updated) return;
    eachCachedIssue(function (row) {
      if (row && row.key === key && row.fields) row.fields.updated = updated;
    });
  }

  function writeCachedField(key, state, value) {
    eachCachedIssue(function (row) {
      if (!row || row.key !== key) return;
      if (!row.fields) row.fields = {};
      if (state.spec.kind === 'priority') row.fields.priority = value;
      else if (state.spec.kind === 'parent') row.fields.parent = value;
      else if (state.spec.kind === 'versions') row.fields.fixVersions = Array.isArray(value) ? value : [];
      else if (state.spec.kind === 'transition') {
        if (value && typeof value === 'object') row.fields.status = Object.assign({}, row.fields.status, value);
      } else if (state.logicalId === 'assignee') row.fields.assignee = value;
      else if (state.fieldId) row.fields[state.fieldId] = value;
      else {
        const id = jiraFieldId(state.logicalId);
        if (id) row.fields[id] = value;
      }
    });
  }

  function sameLive(baseline, live) {
    if (baseline == null && (live == null || live === '')) return true;
    if ((baseline === '' || baseline == null) && (live == null || live === '')) return true;
    if (typeof baseline === 'number' || typeof live === 'number') {
      if (baseline == null || live == null || baseline === '' || live === '') return false;
      const left = Number(baseline);
      const right = Number(live);
      return Number.isFinite(left) && left === right;
    }
    if (typeof baseline === 'string' || typeof live === 'string') {
      const left = baseline && typeof baseline === 'object' ? (baseline.name || baseline.value || '') : baseline;
      const right = live && typeof live === 'object' ? (live.name || live.value || '') : live;
      return String(left == null ? '' : left).trim() === String(right == null ? '' : right).trim();
    }
    if (Array.isArray(baseline) || Array.isArray(live)) {
      const ids = function (list) {
        return (Array.isArray(list) ? list : []).map(function (item) {
          if (!item) return '';
          if (item.accountId) return 'user:' + item.accountId;
          if (item.id != null) return 'id:' + item.id;
          if (item.key) return 'key:' + String(item.key).toUpperCase();
          return '';
        }).filter(Boolean).sort().join(',');
      };
      return ids(baseline) === ids(live);
    }
    const left = baseline || {};
    const right = live || {};
    if (left.accountId || right.accountId) return String(left.accountId || '') === String(right.accountId || '');
    if (left.key && right.key) return String(left.key).toUpperCase() === String(right.key).toUpperCase();
    if (left.id != null && right.id != null) return String(left.id) === String(right.id);
    const leftValue = left.value != null ? left.value : left.name;
    const rightValue = right.value != null ? right.value : right.name;
    return String(leftValue || '') === String(rightValue || '');
  }

  function readLive(state, live) {
    if (!live || !state) return undefined;
    if (state.spec.kind === 'summary') return Object.prototype.hasOwnProperty.call(live, 'summary') ? live.summary : undefined;
    const id = conflictFieldId(state);
    if (!id || !Object.prototype.hasOwnProperty.call(live, id)) return undefined;
    return live[id];
  }

  async function loadLive(state, json) {
    let updated = json && typeof json.updated === 'string' ? json.updated : '';
    let live = json && json.live && typeof json.live === 'object' ? json.live : null;
    if (updated && live) return { updated: updated, live: live };
    const field = conflictFieldId(state);
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(state.key) + (field ? '?field=' + encodeURIComponent(field) : ''));
      const brief = await res.json().catch(function () { return {}; });
      if (state.token != null && (!current || current.token !== state.token)) return null;
      if (res.ok && brief) {
        if (brief.updated) updated = brief.updated;
        if (!live) {
          live = {};
          if (typeof brief.summary === 'string') live.summary = brief.summary;
          if (field && Object.prototype.hasOwnProperty.call(brief, 'field')) live[field] = brief.field;
          else if (field === 'status' && brief.status) live.status = { name: brief.status };
        }
      }
    } catch (err) {
      live = live || null;
    }
    if (!updated) return null;
    return { updated: updated, live: live || {} };
  }

  async function recoverConflict(json) {
    if (!current || !current.issue || !current.issue.fields) return '';
    const fresh = await loadLive(current, json);
    if (!current || current.token !== session || !fresh) return '';
    current.issue.fields.updated = fresh.updated;
    stampUpdated(current.key, fresh.updated);
    const live = fresh.live || {};

    if (current.spec.kind === 'summary') {
      const liveSummary = typeof live.summary === 'string' ? live.summary : null;
      if (liveSummary == null) return '';
      if (sameText(liveSummary, current.summaryBaseline)) return 'retry';
      current.summaryBaseline = liveSummary;
      current.fieldBaseline = liveSummary;
      const shown = liveSummary.length > 180 ? liveSummary.slice(0, 177) + '…' : liveSummary;
      showError('Jira has a newer summary: ' + shown + ' Your text is still in the box. Save again to replace it.');
      return 'shown';
    }

    const liveValue = readLive(current, live);
    if (liveValue === undefined) {
      showError('This ticket was refreshed from Jira. Save again to replace the current value.');
      return 'shown';
    }
    if (sameLive(current.fieldBaseline, liveValue)) return 'retry';

    writeCachedField(current.key, current, liveValue);
    current.fieldBaseline = liveValue;
    if (current.spec.kind === 'transition') {
      const name = liveValue && (liveValue.name || liveValue.value) || 'a new status';
      showError('Jira moved this ticket to ' + name + '. Choose a status again.');
      try {
        const res = await authFetch('/api/jira/issue/' + encodeURIComponent(current.key) + '/transitions');
        const body = await res.json().catch(function () { return {}; });
        if (current && current.token === session && res.ok) {
          current.transitions = body.transitions || [];
          renderTransition(current);
        }
      } catch (err) {
        /* The status line still tells them to choose again. */
      }
      refreshOpen();
      return 'shown';
    }
    showError('Jira changed this field. Your choice is still selected. Save again to replace it.');
    refreshOpen();
    return 'shown';
  }

  async function recoverDays(key, logicalId, json, original) {
    const fieldId = jiraFieldId(logicalId);
    const state = { key: key, logicalId: logicalId, spec: EDITABLE[logicalId] || { kind: 'number' }, fieldId: fieldId, issue: findIssue(key) };
    const fresh = await loadLive(state, json);
    if (!fresh) return '';
    stampUpdated(key, fresh.updated);
    const issue = findIssue(key);
    if (issue && issue.fields) issue.fields.updated = fresh.updated;
    const liveValue = fresh.live && Object.prototype.hasOwnProperty.call(fresh.live, fieldId) ? fresh.live[fieldId] : undefined;
    if (liveValue === undefined) return 'stamp';
    const liveNumber = liveValue == null || liveValue === '' ? null : Number(liveValue);
    const cachedNumber = String(original || '').trim() === '' ? null : Number(original);
    if (liveNumber == null && cachedNumber == null) return 'retry';
    if (Number.isFinite(liveNumber) && liveNumber === cachedNumber) return 'retry';
    writeCachedField(key, state, liveValue);
    return 'changed';
  }

  async function saveCurrent(attempt) {
    if (!current || current.token !== session) return;
    if (current.mode === 'create') return createCurrent();
    if (busy && attempt !== 1) return;
    let change;
    try {
      change = collect(current);
    } catch (err) {
      showError(err.message || 'Check this field and try again.');
      return;
    }
    setBusy(true);
    showError('');
    const token = current.token;
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(current.key), {
        method: 'POST',
        body: JSON.stringify({ updated: current.issue.fields.updated, change: change }),
      });
      const json = await res.json().catch(function () { return {}; });
      if (token !== session) return;
      if (res.status === 409) {
        if (attempt !== 1) {
          const action = await recoverConflict(json);
          if (!current || current.token !== session) return;
          if (action === 'retry') return saveCurrent(1);
          setBusy(false);
          if (action !== 'shown') showError(json.error || 'This ticket changed in Jira. Save again to replace it.');
          return;
        }
        if (json.updated && current.issue && current.issue.fields) {
          current.issue.fields.updated = json.updated;
          stampUpdated(current.key, json.updated);
        }
        setBusy(false);
        showError(json.error || 'This ticket changed in Jira. Save again to replace it.');
        return;
      }
      if (!res.ok || !json.issue) throw new Error(json.error || 'Could not save to Jira.');
      applyLocal(json.issue);
      if (current) current.committed = true;
      busy = false;
      close();
      refreshOpen();
    } catch (err) {
      setBusy(false);
      showError(err.message || 'Could not save to Jira.');
    }
  }

  function forgetIssue(key) {
    const issueKey = String(key || '').trim().toUpperCase();
    if (!issueKey || typeof S === 'undefined') return;
    const seenBuckets = new Set();
    const seen = new Map();
    function drop(bucket) {
      if (!bucket || typeof bucket !== 'object' || seenBuckets.has(bucket)) return;
      seenBuckets.add(bucket);
      const issues = bucket.issues;
      if (!Array.isArray(issues)) return;
      let removed = seen.get(issues);
      if (removed == null) {
        removed = 0;
        for (let i = issues.length - 1; i >= 0; i -= 1) {
          const row = issues[i];
          if (row && String(row.key || '').toUpperCase() === issueKey) {
            issues.splice(i, 1);
            removed += 1;
          }
        }
        seen.set(issues, removed);
      }
      if (removed && typeof bucket.total === 'number') bucket.total = Math.max(0, bucket.total - removed);
    }
    function walk(projects) {
      if (!projects || typeof projects !== 'object') return;
      Object.keys(projects).forEach(function (name) { drop(projects[name]); });
    }
    walk(S.cache);
    if (S.releaseCache) Object.keys(S.releaseCache).forEach(function (name) { walk(S.releaseCache[name]); });
    if (S._projData) Object.keys(S._projData).forEach(function (name) { drop(S._projData[name]); });
  }

  function applyLocal(issue) {
    catalogs = null;
    if (!issue || !issue.key || typeof S === 'undefined') return;
    function visit(row) {
      if (!row || row.key !== issue.key) return;
      row.id = issue.id || row.id;
      row.fields = issue.fields;
      if (issue.changelog) row.changelog = issue.changelog;
    }
    function walk(projects) {
      if (!projects || typeof projects !== 'object') return;
      Object.keys(projects).forEach(function (name) {
        const issues = projects[name] && projects[name].issues;
        if (!Array.isArray(issues)) return;
        issues.forEach(visit);
      });
    }
    walk(S.cache);
    if (S.releaseCache) Object.keys(S.releaseCache).forEach(function (name) { walk(S.releaseCache[name]); });
    if (S._projData) {
      Object.keys(S._projData).forEach(function (name) {
        const data = S._projData[name];
        if (data && Array.isArray(data.issues)) data.issues.forEach(visit);
      });
    }
    const openKey = String(issue.key || '').toUpperCase();
    if (S._ticketIssue && String(S._ticketIssue.key || '').toUpperCase() === openKey) {
      const prev = S._ticketIssue.fields || {};
      const next = issue.fields || {};
      const merged = Object.assign({}, next);
      ['description', 'comment', 'issuelinks', 'subtasks', 'attachment'].forEach(function (id) {
        if (merged[id] == null && prev[id] != null) merged[id] = prev[id];
      });
      S._ticketIssue.id = issue.id || S._ticketIssue.id;
      S._ticketIssue.fields = merged;
    }
  }

  function refreshOpen() {
    try {
      const proj = typeof getAllProjects === 'function' && getAllProjects().find(function (item) { return item.id === S.page; });
      if (proj && S.cache && S.cache[proj.key] && typeof filterIssuesToActiveRelease === 'function') {
        const filtered = filterIssuesToActiveRelease(S.cache[proj.key].issues || [], proj);
        if (!S._projData) S._projData = {};
        const prev = S._projData[proj.key] || {};
        S._projData[proj.key] = Object.assign({}, prev, { issues: filtered.issues });
        if (typeof refreshProjectListing === 'function') refreshProjectListing(proj.key);
        return;
      }
      if (S.page === 'ticket' && typeof renderTicketPage === 'function') {
        renderTicketPage();
        return;
      }
      if (typeof isWorkspacePageId === 'function' && isWorkspacePageId(S.page)) {
        if (typeof refreshWorkspaceListing === 'function') refreshWorkspaceListing();
        else if (typeof renderWorkspacePage === 'function') renderWorkspacePage();
        return;
      }
      if (S.page === 'data-gaps' && typeof renderDataGaps === 'function') renderDataGaps();
      else if (S.page === 'velocity' && typeof renderVelocity === 'function') renderVelocity();
      else if (S.page === 'analytics' && typeof renderAnalytics === 'function') renderAnalytics();
      else if (S.page === 'quality-insights' && typeof renderQualityInsights === 'function') renderQualityInsights();
      else if ((S.page === 'quality-phase' || S.page === 'phase-timeline') && typeof renderPhaseTimeline === 'function') renderPhaseTimeline();
      else if ((S.page === 'quality-progress' || S.page === 'log') && typeof renderDailyProgress === 'function') renderDailyProgress();
      else if (S.page === 'scope-change' && typeof renderScopeChange === 'function') renderScopeChange();
      else if (S.page === 'team' && typeof renderTeam === 'function') renderTeam();
      else if (S.page === 'release-plan' && typeof renderReleasePlan === 'function') renderReleasePlan({ keepScroll: true });
      else if (S.page === 'release-report' && typeof renderReleaseReportPage === 'function') renderReleaseReportPage();
    } catch (err) {
      console.error('[jira-write]', err);
    }
  }

  function fieldKind(id) {
    return EDITABLE[id] ? EDITABLE[id].kind : '';
  }

  let catalogs = null;
  const choiceMeta = {};

  function rawChoice(issue, logicalId) {
    const spec = EDITABLE[logicalId];
    if (!spec || !issue || !issue.fields) return null;
    if (spec.kind === 'priority') return issue.fields.priority || null;
    if (spec.kind === 'transition') return issue.fields.status || null;
    return rawField(issue, logicalId);
  }

  function choiceEntries(raw) {
    if (raw == null || raw === '') return [];
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map(function (item) {
      if (item == null || item === '') return null;
      if (typeof item === 'string') {
        const label = item.trim();
        return label ? { id: '', label: label } : null;
      }
      if (typeof item !== 'object') return null;
      const id = item.id != null && item.id !== '' ? String(item.id) : '';
      const label = String(item.value || item.name || '').trim();
      if (!id && !label) return null;
      return { id: id, label: label || id };
    }).filter(Boolean);
  }

  function choiceLabelOf(raw) {
    return choiceEntries(raw).map(function (item) { return item.label; }).filter(Boolean).join(', ');
  }

  function choiceIdOf(raw) {
    const entries = choiceEntries(raw);
    if (entries.length !== 1 || !entries[0].id) return '';
    return entries[0].id;
  }

  function buildCatalogs() {
    const out = {};
    eachCachedIssue(function (issue) {
      if (!issue || !issue.fields) return;
      Object.keys(EDITABLE).forEach(function (id) {
        const spec = EDITABLE[id];
        if (!spec || (spec.kind !== 'option' && spec.kind !== 'priority')) return;
        choiceEntries(rawChoice(issue, id)).forEach(function (entry) {
          const label = entry.label;
          const optionId = entry.id;
          if (!label && !optionId) return;
          if (!out[id]) out[id] = [];
          const key = optionId || label;
          if (out[id].some(function (item) { return (item.id || item.label) === key; })) return;
          out[id].push({ id: optionId, label: label || optionId });
        });
      });
    });
    Object.keys(out).forEach(function (id) {
      out[id].sort(function (a, b) {
        return String(a.label).localeCompare(String(b.label), undefined, { numeric: true, sensitivity: 'base' });
      });
    });
    return out;
  }

  function optionsFor(logicalId, raw) {
    if (!catalogs) catalogs = buildCatalogs();
    const meta = Array.isArray(choiceMeta[logicalId]) ? choiceMeta[logicalId] : null;
    const base = meta || catalogs[logicalId] || [];
    const items = base.map(function (item) {
      return {
        id: item.id != null && item.id !== '' ? String(item.id) : '',
        label: item.label || item.value || item.name || '',
      };
    }).filter(function (item) { return item.id || item.label; });
    const optionId = choiceIdOf(raw);
    const label = choiceLabelOf(raw);
    const selected = optionId || label;
    if (selected && !items.some(function (item) { return (item.id || item.label) === selected; })) {
      items.unshift({ id: optionId || label, label: label || optionId });
    }
    return items;
  }

  function choiceOptionsHtml(items, selected, kind) {
    const blank = kind === 'priority' ? '' : '<option value=""' + (selected ? '' : ' selected') + '>None</option>';
    return blank + items.map(function (item) {
      const value = item.id || item.label;
      const on = selected && value === selected;
      return '<option value="' + esc(value) + '"' + (on ? ' selected' : '') + '>' + esc(item.label || value) + '</option>';
    }).join('');
  }

  function refillChoice(select, allowed) {
    if (!select || document.activeElement === select) return;
    const selected = select.value;
    const savedLabel = select.getAttribute('data-label') || '';
    const items = allowed.map(function (item) {
      return {
        id: item.id != null && item.id !== '' ? String(item.id) : '',
        label: item.label || item.value || item.name || '',
      };
    }).filter(function (item) { return item.id || item.label; });
    if (selected && !items.some(function (item) { return (item.id || item.label) === selected; })) {
      items.unshift({ id: selected, label: savedLabel || selected });
    }
    select.innerHTML = choiceOptionsHtml(items, selected, select.getAttribute('data-kind'));
    if (Array.prototype.some.call(select.options, function (option) { return option.value === selected; })) {
      select.value = selected;
    }
  }

  async function loadChoiceMeta(logicalId, key) {
    if (Array.isArray(choiceMeta[logicalId]) || choiceMeta[logicalId] === 'loading') return;
    const spec = EDITABLE[logicalId];
    if (!spec || (spec.kind !== 'option' && spec.kind !== 'priority') || !key) return;
    choiceMeta[logicalId] = 'loading';
    try {
      const fieldId = spec.kind === 'priority' ? 'priority' : jiraFieldId(logicalId);
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(key) + '/meta?field=' + encodeURIComponent(fieldId));
      const json = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(json.error || 'Could not load choices.');
      const allowed = (json.allowedValues || []).map(function (value) {
        return { id: value.id != null ? String(value.id) : '', label: optionLabel(value) };
      }).filter(function (value) { return value.id || value.label; });
      choiceMeta[logicalId] = allowed;
      document.querySelectorAll('select.jw-choice[data-field="' + CSS.escape(logicalId) + '"]').forEach(function (select) {
        refillChoice(select, allowed);
      });
    } catch (err) {
      delete choiceMeta[logicalId];
    }
  }

  async function ensureChoiceItems(logicalId, key) {
    const spec = EDITABLE[logicalId];
    if (!spec || (spec.kind !== 'option' && spec.kind !== 'priority')) return [];
    if (choiceMeta[logicalId] === 'loading') {
      await new Promise(function (resolve) {
        const timer = setInterval(function () {
          if (choiceMeta[logicalId] !== 'loading') {
            clearInterval(timer);
            resolve();
          }
        }, 40);
      });
    } else if (!Array.isArray(choiceMeta[logicalId])) {
      await loadChoiceMeta(logicalId, key);
    }
    return optionsFor(logicalId, null);
  }

  function warmChoices() {
    const pending = {};
    document.querySelectorAll('select.jw-choice').forEach(function (select) {
      const id = select.getAttribute('data-field');
      const kind = select.getAttribute('data-kind');
      if (kind !== 'option' && kind !== 'priority') return;
      if (Array.isArray(choiceMeta[id]) || choiceMeta[id] === 'loading' || pending[id]) return;
      pending[id] = select.getAttribute('data-key');
    });
    Object.keys(pending).forEach(function (id) { loadChoiceMeta(id, pending[id]); });
  }

  function choiceField(key, logicalId) {
    const spec = EDITABLE[logicalId];
    if (!spec) return '';
    const issue = findIssue(key);
    if (spec.kind === 'transition') {
      const name = choiceLabelOf(rawChoice(issue, logicalId)) || 'Status';
      const statusName = String(name).trim();
      const tone = /^(rejected|replied)/i.test(statusName) ? ' is-bounced'
        : (/^(qa|pqa|pending[\s-]*dep|eoa[\s-]*pending)/i.test(statusName) ? ' is-qa'
        : (/^(closed|done|resolved|cancelled|fixed|all[\s-]*fixed|won't\s*fix)/i.test(statusName) ? ' is-closed' : ''));
      return '<span class="jw-choice-wrap" onclick="event.stopPropagation()"><select class="jw-choice' + tone + '" data-kind="transition" data-key="'
        + esc(key) + '" data-field="status" data-original="" data-label="' + esc(name) + '" aria-label="'
        + esc(spec.label + ' for ' + key) + '" title="' + esc(spec.note || 'Saves to Jira') + '"'
        + ' onmousedown="JiraWrite.onChoiceDown(event)" onchange="JiraWrite.onChoice(event)" onkeydown="JiraWrite.onChoiceKey(event)">'
        + '<option value="" selected>' + esc(name) + '</option></select></span>';
    }
    const raw = rawChoice(issue, logicalId);
    const entries = choiceEntries(raw);
    const isMultiple = !!spec.multiple || Array.isArray(raw);
    if (entries.length > 1) {
      const label = entries.map(function (item) { return item.label; }).filter(Boolean).join(', ');
      const name = 'Edit ' + spec.label + ' for ' + (key || '');
      return '<button type="button" class="jw-inline" aria-label="' + esc(name) + '" title="' + esc(name) + '" onclick=\'JiraWrite.open(event,'
        + JSON.stringify(key) + ',' + JSON.stringify(logicalId) + ')\'><span class="jw-multi">' + esc(label) + '</span></button>';
    }
    const single = entries.length === 1 && (Array.isArray(raw) || isMultiple) ? (Array.isArray(raw) ? raw[0] : raw) : raw;
    const selected = choiceIdOf(single) || choiceLabelOf(single);
    const items = optionsFor(logicalId, single);
    const multiple = isMultiple ? ' data-multiple="1"' : '';
    return '<span class="jw-choice-wrap" onclick="event.stopPropagation()"><select class="jw-choice" data-kind="'
      + esc(spec.kind) + '" data-key="' + esc(key) + '" data-field="' + esc(logicalId) + '" data-original="'
      + esc(selected) + '" data-label="' + esc(choiceLabelOf(single)) + '"' + multiple + ' aria-label="'
      + esc(spec.label + ' for ' + key) + '" title="' + esc(spec.note || 'Saves to Jira') + '"'
      + ' onmousedown="JiraWrite.onChoiceDown(event)" onchange="JiraWrite.onChoice(event)" onkeydown="JiraWrite.onChoiceKey(event)">'
      + choiceOptionsHtml(items, selected, spec.kind) + '</select></span>';
  }

  function onChoiceDown(event) {
    event.stopPropagation();
    const select = event.currentTarget;
    if (select && select.getAttribute('data-kind') === 'transition') prepareStatus(event);
  }

  function onChoiceKey(event) {
    event.stopPropagation();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    const select = event.currentTarget;
    select.dataset.skip = '1';
    select.value = select.getAttribute('data-original') || '';
    select.classList.remove('is-error');
    select.removeAttribute('title');
    select.blur();
  }

  function onChoice(event) {
    event.stopPropagation();
    const select = event.currentTarget;
    if (!select || select.dataset.skip === '1') {
      if (select) delete select.dataset.skip;
      return;
    }
    commitChoice(select);
  }

  async function prepareStatus(event) {
    const select = event.currentTarget;
    if (!select || select.dataset.ready === '1' || select.dataset.loading === '1') return;
    if (event.type === 'mousedown') event.preventDefault();
    const key = select.getAttribute('data-key');
    select.dataset.loading = '1';
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(key) + '/transitions');
      const json = await res.json().catch(function () { return {}; });
      if (!select.isConnected) return;
      if (!res.ok) throw new Error(json.error || 'Could not load statuses.');
      const current = select.getAttribute('data-label') || 'Status';
      const transitions = json.transitions || [];
      select.innerHTML = '<option value="" selected>' + esc(current) + '</option>' + transitions.map(function (transition) {
        const label = transition.to && transition.to.name ? transition.to.name : transition.name;
        const extra = transition.unsupported && transition.unsupported.length ? ' data-extra="1"' : '';
        return '<option value="' + esc(transition.id) + '"' + extra + '>' + esc(label) + '</option>';
      }).join('');
      select.value = '';
      select.dataset.ready = '1';
      select.dataset.loading = '0';
      if (select.showPicker) {
        try { select.showPicker(); } catch (err) { select.focus(); }
      } else select.focus();
    } catch (err) {
      select.dataset.loading = '0';
      select.classList.add('is-error');
      select.title = err.message || 'Could not load statuses.';
    }
  }

  function choicePayload(select) {
    const kind = select.getAttribute('data-kind');
    const logicalId = select.getAttribute('data-field');
    const value = select.value;
    if (kind === 'priority') {
      if (!value) throw new Error('Choose a priority.');
      return { type: 'priority', priorityId: value };
    }
    if (kind === 'transition') {
      if (!value) return null;
      const option = select.options[select.selectedIndex];
      if (option && option.getAttribute('data-extra') === '1') {
        select.value = '';
        open({ preventDefault: function () {}, stopPropagation: function () {}, currentTarget: select }, select.getAttribute('data-key'), 'status');
        return null;
      }
      return { type: 'transition', transitionId: value };
    }
    const fieldId = jiraFieldId(logicalId);
    const multiple = select.getAttribute('data-multiple') === '1';
    if (!value) return { type: 'option', fieldId: fieldId, optionId: null, multiple: multiple };
    return { type: 'option', fieldId: fieldId, optionId: value, multiple: multiple };
  }

  async function recoverChoice(key, logicalId, json, original) {
    const spec = EDITABLE[logicalId] || { kind: 'option' };
    const fieldId = spec.kind === 'priority' ? 'priority' : (spec.kind === 'transition' ? 'status' : jiraFieldId(logicalId));
    const state = { key: key, logicalId: logicalId, spec: spec, fieldId: fieldId, issue: findIssue(key) };
    const fresh = await loadLive(state, json);
    if (!fresh) return '';
    stampUpdated(key, fresh.updated);
    const issue = findIssue(key);
    if (issue && issue.fields) issue.fields.updated = fresh.updated;
    const liveValue = readLive(state, fresh.live || {});
    if (liveValue === undefined) return 'stamp';
    const liveId = choiceIdOf(liveValue);
    const liveLabel = choiceLabelOf(liveValue);
    const same = original ? (liveId === original || liveLabel === original) : !liveId && !liveLabel;
    if (same) return 'retry';
    writeCachedField(key, state, liveValue);
    return 'changed';
  }

  async function commitChoice(select, attempt) {
    if (!select || select.dataset.saving === '1') return;
    const original = select.getAttribute('data-original') || '';
    if (select.value === original) {
      select.classList.remove('is-error');
      return;
    }
    const key = select.getAttribute('data-key');
    const logicalId = select.getAttribute('data-field');
    const issue = findIssue(key);
    if (!issue || !issue.fields || !issue.fields.updated) {
      select.classList.add('is-error');
      select.title = 'Refresh this release before editing. The cached ticket has no updated time.';
      select.value = original;
      return;
    }
    let change;
    try {
      change = choicePayload(select);
    } catch (err) {
      select.classList.add('is-error');
      select.title = err.message || 'Choose a value.';
      select.value = original;
      return;
    }
    if (!change) return;
    select.dataset.saving = '1';
    select.disabled = true;
    select.classList.remove('is-error');
    select.title = 'Saving to Jira…';
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(key), {
        method: 'POST',
        body: JSON.stringify({ updated: issue.fields.updated, change: change }),
      });
      const json = await res.json().catch(function () { return {}; });
      if (res.status === 409) {
        if (attempt !== 1) {
          const action = await recoverChoice(key, logicalId, json, original);
          if (action === 'retry') {
            select.dataset.saving = '0';
            select.disabled = false;
            return commitChoice(select, 1);
          }
          select.dataset.saving = '0';
          select.disabled = false;
          select.classList.add('is-error');
          select.title = action === 'changed'
            ? 'Jira changed this value. Save again to replace it.'
            : (json.error || 'This ticket was refreshed from Jira. Save again to replace the current value.');
          select.focus();
          return;
        }
        if (json.updated) stampUpdated(key, json.updated);
        select.dataset.saving = '0';
        select.disabled = false;
        select.classList.add('is-error');
        select.title = json.error || 'This ticket changed in Jira. Save again to replace it.';
        select.focus();
        return;
      }
      if (!res.ok || !json.issue) throw new Error(json.error || 'Could not save to Jira.');
      applyLocal(json.issue);
      select.dataset.saving = '0';
      refreshOpen();
    } catch (err) {
      select.dataset.saving = '0';
      select.disabled = false;
      select.classList.add('is-error');
      select.title = err.message || 'Could not save to Jira.';
      select.focus();
    }
  }

  function bindInlineCommit(state) {
    const field = state.host && state.host.querySelector('input, select, textarea');
    if (!field) return;
    if (field.tagName === 'SELECT') {
      field.addEventListener('change', function () {
        field.dataset.skip = '1';
        saveCurrent();
      });
    }
    field.addEventListener('blur', function () {
      if (field.dataset.skip === '1') {
        delete field.dataset.skip;
        return;
      }
      if (!current || current.token !== state.token) return;
      if (field.getAttribute('data-original') === field.value) {
        if (!busy) close();
        return;
      }
      saveCurrent();
    });
    field.addEventListener('keydown', function (event) {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        field.dataset.skip = '1';
        if (!busy) close();
        return;
      }
      const newline = field.tagName === 'TEXTAREA' && !event.ctrlKey && !event.metaKey;
      if (event.key === 'Enter' && !newline) {
        event.preventDefault();
        field.blur();
      }
    });
  }

  async function beginInline(event, key, logicalId) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const spec = EDITABLE[logicalId];
    if (!spec) return;
    const inCell = spec.kind === 'summary' || spec.kind === 'parent' || spec.kind === 'option' || spec.kind === 'priority';
    const anchor = event && event.currentTarget;
    const cell = inCell && anchor && anchor.closest ? anchor.closest('td') : null;
    const issue = findIssue(key);
    if (!inCell || !cell || !issue || !issue.fields || !issue.fields.updated) return open(event, key, logicalId);
    const restore = cell.innerHTML;
    if (current) {
      if (busy) return;
      close();
    }
    const host = document.createElement('div');
    host.className = 'jw-inline-host';
    host.addEventListener('click', function (clickEvent) { clickEvent.stopPropagation(); });
    host.addEventListener('mousedown', function (mouseEvent) { mouseEvent.stopPropagation(); });
    host.addEventListener('keydown', function (keyEvent) {
      if (keyEvent.key !== 'Escape' || busy) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const field = host.querySelector('input, select, textarea');
      if (field) field.dataset.skip = '1';
      close();
    });
    cell.classList.add('is-editing');
    cell.textContent = '';
    cell.appendChild(host);
    const state = {
      key: key,
      logicalId: logicalId,
      spec: spec,
      issue: issue,
      token: ++session,
      inline: true,
      host: host,
      cell: cell,
      restore: restore,
    };
    current = state;
    lastFocus = null;
    busy = false;
    host.textContent = 'Loading…';
    try {
      if (spec.kind === 'summary') await renderSummary(state);
      else if (spec.kind === 'parent') renderParent(state);
      else await loadForm(state);
    } catch (err) {
      if (!current || current.token !== state.token) return;
      host.textContent = '';
      showError(err.message || 'Could not load this field from Jira.');
      return;
    }
    if (!current || current.token !== state.token) return;
    const field = host.querySelector('input, select, textarea');
    if (field) field.setAttribute('data-original', field.value);
    bindInlineCommit(state);
  }

  function wrap(key, logicalId, label, innerHtml) {
    if (!canEdit(logicalId)) return innerHtml;
    const name = 'Edit ' + (label || logicalId) + ' for ' + (key || '');
    const shown = innerHtml && String(innerHtml).trim() ? innerHtml : '<span class="jw-empty">—</span>';
    return '<button type="button" class="jw-inline" aria-label="' + esc(name) + '" title="' + esc(name) + '" onclick=\'JiraWrite.beginInline(event,'
      + JSON.stringify(key) + ',' + JSON.stringify(logicalId) + ')\'>' + shown + '</button>';
  }

  function gapButton(key, logicalId, innerHtml) {
    const spec = EDITABLE[logicalId];
    const name = 'Edit ' + (spec ? spec.label : logicalId) + ' for ' + key;
    return '<button type="button" class="jw-gap" aria-label="' + esc(name) + '" onclick=\'JiraWrite.open(event,'
      + JSON.stringify(key) + ',' + JSON.stringify(logicalId) + ')\'>' + innerHtml + '</button>';
  }

  function parseDays(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return { empty: true, value: null };
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0 || n > 100000) return { error: 'Enter a number from 0 to 100000.' };
    return { empty: false, value: Math.round(n * 100) / 100 };
  }

  function daysUnchanged(original, parsed) {
    if (parsed.empty) return !original;
    if (!original) return false;
    return Number(original) === parsed.value;
  }

  function daysField(key, logicalId, value) {
    const spec = EDITABLE[logicalId];
    const name = (spec ? spec.label : 'Days') + ' for ' + key;
    const shown = value == null || value === '' ? '' : String(value);
    const missing = shown === '' ? ' is-missing' : '';
    return '<span class="jw-days-wrap" onclick="event.stopPropagation()">'
      + '<input class="jw-days' + missing + '" type="number" min="0" max="100000" step="0.5" inputmode="decimal"'
      + ' aria-label="' + esc(name) + '" placeholder="Add" value="' + esc(shown) + '"'
      + ' data-key="' + esc(key) + '" data-field="' + esc(logicalId) + '" data-original="' + esc(shown) + '"'
      + ' onkeydown="JiraWrite.onDaysKey(event)" onblur="JiraWrite.onDaysBlur(event)">'
      + '</span>';
  }

  function onDaysKey(event) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.value = event.currentTarget.getAttribute('data-original') || '';
      event.currentTarget.dataset.skip = '1';
      event.currentTarget.classList.remove('is-error');
      event.currentTarget.removeAttribute('title');
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      commitDays(event.currentTarget, 'enter');
    }
  }

  function onDaysBlur(event) {
    const input = event.currentTarget;
    if (input.dataset.skip === '1') {
      delete input.dataset.skip;
      return;
    }
    if (input.dataset.saving === '1') return;
    commitDays(input, 'blur');
  }

  function nextDaysTarget(input) {
    const all = Array.from(document.querySelectorAll('input.jw-days'));
    const next = all[all.indexOf(input) + 1];
    if (!next) return null;
    return { key: next.getAttribute('data-key'), field: next.getAttribute('data-field') };
  }

  function focusDaysTarget(target) {
    if (!target || !target.key) return;
    const el = document.querySelector('input.jw-days[data-key="' + CSS.escape(target.key) + '"][data-field="' + CSS.escape(target.field) + '"]');
    if (el) el.focus();
  }

  async function commitDays(input, intent, attempt) {
    if (!input || input.dataset.saving === '1') return;
    const parsed = parseDays(input.value);
    const original = input.getAttribute('data-original') || '';
    if (parsed.error) {
      input.classList.add('is-error');
      input.title = parsed.error;
      return;
    }
    if (daysUnchanged(original, parsed)) {
      input.classList.remove('is-error');
      input.removeAttribute('title');
      if (intent === 'enter') focusDaysTarget(nextDaysTarget(input));
      return;
    }
    const key = input.getAttribute('data-key');
    const logicalId = input.getAttribute('data-field');
    const issue = findIssue(key);
    if (!issue || !issue.fields || !issue.fields.updated) {
      input.classList.add('is-error');
      input.title = 'Refresh this release before editing. The cached ticket has no updated time.';
      return;
    }
    const next = intent === 'enter' ? nextDaysTarget(input) : null;
    input.dataset.saving = '1';
    input.disabled = true;
    input.classList.remove('is-error');
    input.title = 'Saving to Jira…';
    try {
      const res = await authFetch('/api/jira/issue/' + encodeURIComponent(key), {
        method: 'POST',
        body: JSON.stringify({
          updated: issue.fields.updated,
          change: { type: 'number', fieldId: jiraFieldId(logicalId), value: parsed.empty ? null : parsed.value },
        }),
      });
      const json = await res.json().catch(function () { return {}; });
      if (res.status === 409) {
        if (attempt !== 1) {
          const action = await recoverDays(key, logicalId, json, original);
          if (action === 'retry') {
            input.dataset.saving = '0';
            input.disabled = false;
            return commitDays(input, intent, 1);
          }
          input.dataset.saving = '0';
          input.disabled = false;
          input.classList.add('is-error');
          input.title = action === 'changed'
            ? 'Jira changed this value. Save again to replace it.'
            : (json.error || 'This ticket was refreshed from Jira. Save again to replace the current value.');
          input.focus();
          return;
        }
        if (json.updated) stampUpdated(key, json.updated);
        input.dataset.saving = '0';
        input.disabled = false;
        input.classList.add('is-error');
        input.title = json.error || 'This ticket changed in Jira. Save again to replace it.';
        input.focus();
        return;
      }
      if (!res.ok || !json.issue) throw new Error(json.error || 'Could not save to Jira.');
      applyLocal(json.issue);
      input.dataset.saving = '0';
      const focused = document.activeElement;
      const focusedTarget = focused && focused.classList && focused.classList.contains('jw-days') && focused !== input
        ? { key: focused.getAttribute('data-key'), field: focused.getAttribute('data-field') }
        : null;
      refreshOpen();
      if (intent === 'enter') focusDaysTarget(next);
      else if (focusedTarget) focusDaysTarget(focusedTarget);
    } catch (err) {
      input.dataset.saving = '0';
      input.disabled = false;
      input.classList.add('is-error');
      input.title = err.message || 'Could not save to Jira.';
      input.focus();
    }
  }

  function jiraProjectKeysFromJql(jql) {
    const text = String(jql || '');
    const list = text.match(/project\s+in\s*\(([^)]+)\)/i);
    if (list) {
      return list[1].split(',').map(function (part) {
        return part.replace(/["']/g, '').trim().toUpperCase();
      }).filter(function (part) { return /^[A-Z][A-Z0-9]+$/.test(part); });
    }
    const one = text.match(/project\s*=\s*["']?([A-Za-z][A-Za-z0-9]+)["']?/i);
    return one ? [one[1].toUpperCase()] : [];
  }

  function issueTypeNamesFromJql(jql) {
    const text = String(jql || '');
    const list = text.match(/issuetype\s+in\s*\(([^)]+)\)/i);
    if (list) {
      return list[1].split(',').map(function (part) {
        return part.replace(/^["'\s]+|["'\s]+$/g, '').trim();
      }).filter(Boolean);
    }
    const quoted = text.match(/issuetype\s*=\s*"([^"]+)"/i) || text.match(/issuetype\s*=\s*'([^']+)'/i);
    if (quoted) return [quoted[1].trim()];
    const plain = text.match(/issuetype\s*=\s*([A-Za-z][A-Za-z0-9 &-]*)/i);
    return plain ? [plain[1].trim()] : [];
  }

  function preferredType(types, names) {
    if (!types.length) return null;
    const wanted = (names || []).map(function (name) { return name.toLowerCase(); });
    const enhancement = types.find(function (type) { return type.name.toLowerCase() === 'enhancement'; });
    if (enhancement && (!wanted.length || wanted.indexOf('enhancement') >= 0)) return enhancement;
    if (wanted.length === 1) {
      const match = types.find(function (type) { return type.name.toLowerCase() === wanted[0]; });
      if (match) return match;
    }
    const named = types.find(function (type) { return wanted.indexOf(type.name.toLowerCase()) >= 0; });
    return named || types[0];
  }

  function preferredFixVersionName(proj) {
    if (typeof getSelectedReleaseNames !== 'function') return '';
    const selected = getSelectedReleaseNames().filter(function (name) { return name && name !== 'Blank'; });
    if (!selected.length) return '';
    const names = [];
    selected.forEach(function (name) {
      if (name === 'UnPlanned') names.push('UnPlanned');
      else if (typeof getFixVersionsForRelease === 'function') {
        getFixVersionsForRelease(name, proj.key, proj).forEach(function (version) { names.push(version); });
      } else names.push(name);
    });
    const market = selected.filter(function (name) { return name !== 'UnPlanned'; })[0];
    if (market && names.some(function (name) { return name.toLowerCase() === market.toLowerCase(); })) return market;
    return names[0] || '';
  }

  function optionHtml(value, label, selected) {
    return '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>';
  }

  function renderCreateForm() {
    seedLeaderDefaults();
    const state = current;
    const projects = state.projectKeys || [];
    const projectField = projects.length > 1
      ? '<label class="jw-label" for="jw-create-project">Jira project</label><select id="jw-create-project" class="jw-input">'
        + projects.map(function (key) { return optionHtml(key, key, key === state.projectKey); }).join('')
        + '</select>'
      : '<p class="jw-current">' + esc(state.projectKey || 'Jira project') + '</p>';
    const types = state.issueTypes || [];
    const typeField = '<label class="jw-label" for="jw-create-type">Issue type</label><select id="jw-create-type" class="jw-input"'
      + (types.length ? '' : ' disabled') + '>'
      + (types.length ? types.map(function (type) {
        return optionHtml(type.id, type.name, state.issueTypeId === type.id);
      }).join('') : '<option value="">Loading…</option>')
      + '</select>';
    const versions = (state.versions || []).filter(function (version) { return !version.archived; });
    const versionField = '<label class="jw-label" for="jw-create-version">Fix version'
      + (state.fixVersionRequired ? '' : ' <span class="jw-muted">optional</span>') + '</label>'
      + '<select id="jw-create-version" class="jw-input"><option value="">None</option>'
      + versions.map(function (version) {
        return optionHtml(version.id, version.name, state.fixVersionId === version.id);
      }).join('')
      + '</select>';
    const showParent = state.parentRequired || (state.hierarchyLevel != null && state.hierarchyLevel <= 0);
    const parentField = showParent
      ? '<label class="jw-label" for="jw-create-parent">Parent' + (state.parentRequired ? '' : ' <span class="jw-muted">optional</span>')
        + '</label><input id="jw-create-parent" class="jw-input" autocomplete="off" placeholder="NFS-123" value="'
        + esc(state.parentKey || '') + '">'
      : '';
    const extras = (state.extraFields || []).slice().sort(function (a, b) {
      return createExtraRank(a) - createExtraRank(b);
    }).map(function (field) {
      const optional = field.required === false;
      const req = optional ? ' data-create-required="0"' : ' data-create-required="1"';
      const hint = optional ? ' <span class="jw-muted">optional</span>' : '';
      const label = createFieldLabel(field);
      if (field.kind === 'user') {
        const picked = state.peoplePicks && state.peoplePicks[field.fieldId];
        const accountId = picked && picked.accountId ? picked.accountId : '';
        const person = picked && picked.name ? picked.name : '';
        return '<label class="jw-label" for="jw-extra-q-' + esc(field.fieldId) + '">' + esc(label) + hint + '</label>'
          + '<input type="hidden" data-create-field="' + esc(field.fieldId) + '" data-create-kind="user"' + req + ' value="' + esc(accountId) + '">'
          + '<input id="jw-extra-q-' + esc(field.fieldId) + '" class="jw-input jw-create-user" type="search" autocomplete="off" placeholder="Type a name" data-create-user="' + esc(field.fieldId) + '">'
          + '<p class="jw-current jw-create-picked"' + (person ? '' : ' hidden') + ' data-create-picked="' + esc(field.fieldId) + '">' + esc(person) + '</p>'
          + '<div class="jw-list" data-create-user-list="' + esc(field.fieldId) + '"></div>';
      }
      if (field.kind === 'option' || field.kind === 'priority') {
        return '<label class="jw-label" for="jw-extra-' + esc(field.fieldId) + '">' + esc(label) + hint + '</label>'
          + '<select id="jw-extra-' + esc(field.fieldId) + '" class="jw-input" data-create-field="' + esc(field.fieldId) + '" data-create-kind="' + esc(field.kind) + '"' + req + '>'
          + '<option value="">' + (optional ? 'None' : 'Choose') + '</option>'
          + (field.allowedValues || []).map(function (value) {
            const label = value.value || value.name || value.id;
            return optionHtml(value.id, label, false);
          }).join('')
          + '</select>';
      }
      const inputType = field.kind === 'number' ? 'number' : 'text';
      return '<label class="jw-label" for="jw-extra-' + esc(field.fieldId) + '">' + esc(label) + hint + '</label>'
        + '<input id="jw-extra-' + esc(field.fieldId) + '" class="jw-input" type="' + inputType + '" data-create-field="'
        + esc(field.fieldId) + '" data-create-kind="' + esc(field.kind) + '"' + req + '>';
    }).join('');
    const unsupported = (state.unsupported || []).length
      ? '<p class="jw-hint">Jira also requires ' + esc(state.unsupported.join(', ')) + '. This form cannot set that, so create the ticket in Jira.</p>'
      : '';
    bodyEl().innerHTML = projectField + typeField
      + '<label class="jw-label" for="jw-create-summary">Summary</label>'
      + '<input id="jw-create-summary" class="jw-input" maxlength="255" autocomplete="off" value="' + esc(state.summary || '') + '">'
      + '<label class="jw-label" for="jw-create-description">Description'
      + (state.descriptionRequired ? '' : ' <span class="jw-muted">optional</span>') + '</label>'
      + '<textarea id="jw-create-description" class="jw-input jw-summary" maxlength="8000">' + esc(state.description || '') + '</textarea>'
      + parentField + versionField + extras + unsupported;
    const projectSelect = document.getElementById('jw-create-project');
    if (projectSelect) projectSelect.addEventListener('change', function () { loadCreateMeta(projectSelect.value); });
    const typeSelect = document.getElementById('jw-create-type');
    if (typeSelect) typeSelect.addEventListener('change', function () { loadCreateFields(typeSelect.value); });
    bindCreateUsers();
    const save = document.getElementById('jw-save');
    if (save) save.disabled = busy || !types.length;
  }

  function createExtraRank(field) {
    if (field && field.scope) return 0;
    if (field && field.role === 'product') return 1;
    if (field && field.role === 'development') return 2;
    if (field && field.role === 'partner') return 3;
    return 4;
  }

  function createFieldLabel(field) {
    if (field && field.role === 'product') return 'Assignee: Product';
    if (field && field.role === 'development') return 'Assignee: Development';
    if (field && field.role === 'partner') return 'Assignee: Development Partner';
    return field && field.name || '';
  }

  function bindCreateUsers() {
    root.querySelectorAll('.jw-create-user').forEach(function (input) {
      const fieldId = input.getAttribute('data-create-user');
      let timer = null;
      input.addEventListener('input', function () {
        clearTimeout(timer);
        const token = current && current.token;
        timer = setTimeout(function () { searchCreateUsers(fieldId, input.value, token); }, 220);
      });
    });
    root.querySelectorAll('[data-create-picked]').forEach(function (picked) {
      ensureCreateClear(picked.getAttribute('data-create-picked'));
    });
  }

  async function searchCreateUsers(fieldId, query, token) {
    const list = root && root.querySelector('[data-create-user-list="' + fieldId + '"]');
    if (!list || !current || current.token !== token || current.mode !== 'create') return;
    const text = String(query || '').trim();
    if (text.length < 2) {
      list.innerHTML = '';
      return;
    }
    const params = new URLSearchParams({ query: text, fieldId: fieldId });
    const res = await authFetch('/api/jira/users?' + params.toString());
    const json = await res.json().catch(function () { return {}; });
    if (!current || current.token !== token) return;
    if (!res.ok) {
      list.innerHTML = '<p class="jw-hint">' + esc(json.error || 'Could not search people.') + '</p>';
      return;
    }
    const users = json.users || [];
    if (!users.length) {
      list.innerHTML = '<p class="jw-hint">No matching people.</p>';
      return;
    }
    list.innerHTML = users.map(function (user) {
      return '<button type="button" class="jw-pick" data-account="' + esc(user.accountId) + '">' + esc(user.displayName) + '</button>';
    }).join('');
    list.querySelectorAll('.jw-pick').forEach(function (button) {
      button.addEventListener('click', function () {
        if (!current) return;
        const hidden = root.querySelector('input[data-create-field="' + fieldId + '"]');
        const picked = root.querySelector('[data-create-picked="' + fieldId + '"]');
        const search = root.querySelector('[data-create-user="' + fieldId + '"]');
        const accountId = button.getAttribute('data-account') || '';
        const name = button.textContent || '';
        if (hidden) hidden.value = accountId;
        if (picked) {
          picked.hidden = false;
          picked.textContent = name;
        }
        setCreatePerson(fieldId, accountId, name);
        if (!current.peopleTouched) current.peopleTouched = {};
        current.peopleTouched[fieldId] = true;
        list.innerHTML = '';
        if (search) search.value = '';
      });
    });
  }

  function setCreatePerson(fieldId, accountId, name) {
    const hidden = root.querySelector('input[data-create-kind="user"][data-create-field="' + fieldId + '"]');
    const picked = root.querySelector('[data-create-picked="' + fieldId + '"]');
    if (!hidden || !picked) return;
    hidden.value = accountId || '';
    picked.hidden = !name;
    picked.textContent = name || '';
    if (!current.peoplePicks) current.peoplePicks = {};
    if (accountId) current.peoplePicks[fieldId] = { accountId: accountId, name: name || '' };
    else delete current.peoplePicks[fieldId];
    ensureCreateClear(fieldId);
  }

  function leaderNamesForCreate() {
    if (!current || !current.proj || typeof S === 'undefined' || !window.Resources || !S.resources || typeof Resources.leadersForProject !== 'function') {
      return { product: '', partner: '' };
    }
    return Resources.leadersForProject(S.resources, current.proj.key, current.proj.name);
  }

  function personOnProject(projKey, name) {
    const wanted = String(name || '').trim().toLowerCase();
    if (!wanted || !projKey || typeof S === 'undefined') return null;
    const ids = ['assignee'];
    ['cf_product', 'cf_dev', 'cf_devpart'].forEach(function (logicalId) {
      const id = jiraFieldId(logicalId);
      if (id) ids.push(id);
    });
    const buckets = [];
    if (S.cache && S.cache[projKey]) buckets.push(S.cache[projKey]);
    if (S.releaseCache && typeof S.releaseCache === 'object') {
      Object.keys(S.releaseCache).forEach(function (release) {
        const bucket = S.releaseCache[release] && S.releaseCache[release][projKey];
        if (bucket) buckets.push(bucket);
      });
    }
    let found = null;
    buckets.some(function (bucket) {
      return (bucket.issues || []).some(function (issue) {
        const fields = issue && issue.fields || {};
        return ids.some(function (id) {
          const value = fields[id];
          const people = Array.isArray(value) ? value : [value];
          return people.some(function (person) {
            if (!person || !person.accountId) return false;
            const display = String(person.displayName || person.name || '').trim().toLowerCase();
            if (display !== wanted) return false;
            found = { accountId: String(person.accountId), name: person.displayName || person.name || name };
            return true;
          });
        });
      });
    });
    return found;
  }

  function seedLeaderDefaults() {
    if (!current || current.mode !== 'create') return;
    const leaders = leaderNamesForCreate();
    if (!current.peoplePicks) current.peoplePicks = {};
    (current.extraFields || []).forEach(function (field) {
      if (!field || field.kind !== 'user') return;
      if (field.role !== 'product' && field.role !== 'partner') return;
      if (current.peopleTouched && current.peopleTouched[field.fieldId]) return;
      const existing = current.peoplePicks[field.fieldId];
      if (existing && existing.accountId) return;
      const name = String(leaders[field.role] || '').trim();
      if (!name) return;
      const found = personOnProject(current.proj && current.proj.key, name);
      if (found) current.peoplePicks[field.fieldId] = found;
    });
  }

  async function applyLeaderDefaults(token, fieldsToken) {
    if (!current || current.token !== token || current.fieldsToken !== fieldsToken) return;
    const leaders = leaderNamesForCreate();
    const jobs = [];
    (current.extraFields || []).forEach(function (field) {
      if (!field || field.kind !== 'user') return;
      if (field.role !== 'product' && field.role !== 'partner') return;
      const name = String(leaders[field.role] || '').trim();
      if (!name) return;
      if (current.peopleTouched && current.peopleTouched[field.fieldId]) return;
      const existing = current.peoplePicks && current.peoplePicks[field.fieldId];
      if (existing && existing.accountId) return;
      jobs.push(fillLeaderDefault(field.fieldId, name, token, fieldsToken));
    });
    await Promise.all(jobs);
  }

  async function fillLeaderDefault(fieldId, name, token, fieldsToken) {
    const params = new URLSearchParams({ query: name, fieldId: fieldId });
    const res = await authFetch('/api/jira/users?' + params.toString());
    const json = await res.json().catch(function () { return {}; });
    if (!current || current.token !== token || current.fieldsToken !== fieldsToken) return;
    if (current.peopleTouched && current.peopleTouched[field.fieldId]) return;
    if (!res.ok) return;
    const wanted = name.toLowerCase();
    const users = json.users || [];
    const exact = users.filter(function (user) {
      return String(user.displayName || '').trim().toLowerCase() === wanted;
    });
    const user = exact[0] || (users.length === 1 ? users[0] : null);
    if (!user || !user.accountId) return;
    setCreatePerson(fieldId, user.accountId, user.displayName || name);
  }

  function ensureCreateClear(fieldId) {
    const picked = root.querySelector('[data-create-picked="' + fieldId + '"]');
    if (!picked || picked.hidden) return;
    const next = picked.nextElementSibling;
    if (next && next.classList && next.classList.contains('jw-create-clear')) return;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn btn-sm jw-create-clear';
    clear.textContent = 'Clear';
    clear.addEventListener('click', function () {
      const hidden = root.querySelector('input[data-create-kind="user"][data-create-field="' + fieldId + '"]');
      if (hidden) hidden.value = '';
      picked.hidden = true;
      picked.textContent = '';
      clear.remove();
      if (current && current.peoplePicks) delete current.peoplePicks[fieldId];
      if (current) {
        if (!current.peopleTouched) current.peopleTouched = {};
        current.peopleTouched[fieldId] = true;
      }
    });
    picked.insertAdjacentElement('afterend', clear);
  }

  function readCreateDraft() {
    if (!current || current.mode !== 'create') return;
    const summary = document.getElementById('jw-create-summary');
    const description = document.getElementById('jw-create-description');
    const parent = document.getElementById('jw-create-parent');
    const version = document.getElementById('jw-create-version');
    if (summary) current.summary = summary.value;
    if (description) current.description = description.value;
    if (parent) current.parentKey = parent.value;
    if (version) current.fixVersionId = version.value;
    if (!current.peoplePicks) current.peoplePicks = {};
    root.querySelectorAll('input[data-create-kind="user"]').forEach(function (input) {
      const fieldId = input.getAttribute('data-create-field');
      const picked = root.querySelector('[data-create-picked="' + fieldId + '"]');
      if (input.value) current.peoplePicks[fieldId] = { accountId: input.value, name: picked ? picked.textContent : '' };
      else delete current.peoplePicks[fieldId];
    });
  }

  async function loadCreateMeta(projectKey) {
    if (!current || current.mode !== 'create') return;
    readCreateDraft();
    const token = current.token;
    current.projectKey = projectKey;
    current.issueTypes = [];
    current.extraFields = [];
    current.unsupported = [];
    showError('');
    renderCreateForm();
    try {
      const res = await authFetch('/api/jira/create-meta?projectKey=' + encodeURIComponent(projectKey));
      const json = await res.json().catch(function () { return {}; });
      if (!current || current.token !== token) return;
      if (!res.ok) throw new Error(json.error || 'Could not load issue types.');
      current.issueTypes = json.issueTypes || [];
      current.versions = json.versions || [];
      const picked = preferredType(current.issueTypes, current.typeNames);
      current.issueTypeId = picked ? picked.id : '';
      current.hierarchyLevel = picked ? picked.hierarchyLevel : 0;
      const preferredName = preferredFixVersionName(current.proj);
      const match = (current.versions || []).find(function (version) {
        return preferredName && String(version.name || '').toLowerCase() === preferredName.toLowerCase();
      });
      if (!current.fixVersionId) current.fixVersionId = match ? match.id : '';
      renderCreateForm();
      if (current.issueTypeId) await loadCreateFields(current.issueTypeId);
      else focusCreateIfIdle();
    } catch (err) {
      if (!current || current.token !== token) return;
      showError(err.message || 'Could not load issue types.');
    }
  }

  async function loadCreateFields(issueTypeId) {
    if (!current || current.mode !== 'create') return;
    readCreateDraft();
    const token = current.token;
    const type = (current.issueTypes || []).find(function (item) { return item.id === issueTypeId; });
    current.issueTypeId = issueTypeId;
    current.hierarchyLevel = type ? type.hierarchyLevel : 0;
    current.extraFields = [];
    current.unsupported = [];
    current.fieldsToken = (current.fieldsToken || 0) + 1;
    const fieldsToken = current.fieldsToken;
    renderCreateForm();
    try {
      const res = await authFetch('/api/jira/create-meta?projectKey=' + encodeURIComponent(current.projectKey)
        + '&issueTypeId=' + encodeURIComponent(issueTypeId));
      const json = await res.json().catch(function () { return {}; });
      if (!current || current.token !== token || current.fieldsToken !== fieldsToken) return;
      if (!res.ok) throw new Error(json.error || 'Could not load fields for this issue type.');
      current.extraFields = json.fields || [];
      current.unsupported = json.unsupported || [];
      current.descriptionRequired = !!json.descriptionRequired;
      current.parentRequired = !!json.parentRequired;
      current.fixVersionRequired = !!json.fixVersionRequired;
      renderCreateForm();
      applyLeaderDefaults(token, fieldsToken);
      focusCreateIfIdle();
    } catch (err) {
      if (!current || current.token !== token || current.fieldsToken !== fieldsToken) return;
      showError(err.message || 'Could not load fields for this issue type.');
    }
  }

  function focusCreateIfIdle() {
    const panel = root && root.querySelector('.jw-panel');
    const active = document.activeElement;
    if (!active || active === panel || active === document.body) focusFirst();
  }

  function placesForCreated(proj, versionName) {
    if (typeof getSelectedReleaseNames !== 'function') return [{ release: '', dashboardKey: proj.key }].filter(function (place) { return place.release; });
    const selected = getSelectedReleaseNames();
    const matches = [];
    selected.forEach(function (name) {
      if (name === 'Blank') {
        if (!versionName) matches.push(name);
        return;
      }
      if (name === 'UnPlanned') {
        if (versionName && versionName.toLowerCase() === 'unplanned') matches.push(name);
        return;
      }
      const versions = typeof getFixVersionsForRelease === 'function'
        ? getFixVersionsForRelease(name, proj.key, proj)
        : [name];
      if (versionName && versions.some(function (version) { return String(version).toLowerCase() === versionName.toLowerCase(); })) matches.push(name);
    });
    return matches.map(function (release) { return { release: release, dashboardKey: proj.key }; });
  }

  function rememberCreatedIssue(issue, places) {
    if (!issue || !issue.key || typeof S === 'undefined') return;
    const seen = new Set();
    function add(bucket) {
      if (!bucket || typeof bucket !== 'object') return;
      if (!Array.isArray(bucket.issues)) bucket.issues = [];
      if (seen.has(bucket.issues)) return;
      seen.add(bucket.issues);
      const index = bucket.issues.findIndex(function (row) { return row && row.key === issue.key; });
      if (index >= 0) bucket.issues[index] = issue;
      else bucket.issues.unshift(issue);
      bucket.total = bucket.issues.length;
    }
    (places || []).forEach(function (place) {
      if (!place || !place.release || !place.dashboardKey) return;
      if (!S.releaseCache || typeof S.releaseCache !== 'object') S.releaseCache = {};
      if (!S.releaseCache[place.release] || typeof S.releaseCache[place.release] !== 'object') {
        const sameView = S.cache && !S._cacheViewMerged && (S.activeRelease || '') === place.release;
        S.releaseCache[place.release] = sameView ? S.cache : {};
      }
      const projects = S.releaseCache[place.release];
      if (!projects[place.dashboardKey] || typeof projects[place.dashboardKey] !== 'object') {
        projects[place.dashboardKey] = { issues: [] };
      }
      add(projects[place.dashboardKey]);
    });
    const dash = (places[0] && places[0].dashboardKey) || (current && current.proj && current.proj.key);
    if (dash && S.cache) {
      if (!S.cache[dash] || typeof S.cache[dash] !== 'object') S.cache[dash] = { issues: [] };
      add(S.cache[dash]);
    }
  }

  function createdVersionName(versionId) {
    const id = versionId == null ? '' : String(versionId);
    if (!id || !current) return '';
    const version = (current.versions || []).find(function (item) { return String(item.id) === id; });
    return version && version.name ? String(version.name).trim() : '';
  }

  function jiraBrowseUrl(key) {
    if (!key || typeof S === 'undefined' || !S.creds || !S.creds.url) return '';
    return String(S.creds.url).replace(/\/+$/, '') + '/browse/' + key;
  }

  const CREATED_POPUP_MS = 60 * 1000;

  function dismissCreatedPopup() {
    const pop = document.getElementById('jw-created');
    if (!pop) return;
    pop.classList.remove('is-in');
    pop.hidden = true;
    if (pop._timer) clearTimeout(pop._timer);
    if (pop._tick) clearInterval(pop._tick);
    pop._timer = null;
    pop._tick = null;
  }

  function showCreatedPopup(issue, projKey) {
    if (!issue || !issue.key) return;
    let pop = document.getElementById('jw-created');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'jw-created';
      document.body.appendChild(pop);
    }
    pop.classList.add('jw-created');
    pop.setAttribute('role', 'status');
    const summary = (issue.fields && issue.fields.summary) || 'New ticket';
    const href = jiraBrowseUrl(issue.key);
    const open = '<a class="jw-created-link" data-issue-key="' + esc(issue.key) + '"'
      + (href ? ' href="' + esc(href) + '" target="_blank" rel="noopener"' : ' href="#"')
      + '>';
    const timer = '<svg class="jw-created-timer" viewBox="0 0 18 18" aria-hidden="true"><circle class="jw-created-timer-track" cx="9" cy="9" r="7"></circle><circle class="jw-created-timer-arc" cx="9" cy="9" r="7"></circle></svg>';
    pop.innerHTML = open
      + timer
      + '<span class="jw-created-count" aria-hidden="true">60</span>'
      + '<span class="jw-created-key">' + esc(issue.key) + '</span>'
      + '<span class="jw-created-name" title="' + esc(summary) + '">' + esc(summary) + '</span>'
      + '</a>'
      + '<button type="button" class="jw-created-close" aria-label="Close">×</button>';
    const link = pop.querySelector('.jw-created-link');
    if (link) {
      link.addEventListener('click', function (event) {
        focusCreatedRow(projKey, issue.key);
        if (!href) event.preventDefault();
      });
    }
    pop.querySelector('.jw-created-close').addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      dismissCreatedPopup();
    });
    pop.hidden = false;
    pop.classList.remove('is-in');
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { pop.classList.add('is-in'); });
    } else {
      pop.classList.add('is-in');
    }
    if (pop._timer) clearTimeout(pop._timer);
    if (pop._tick) clearInterval(pop._tick);
    const started = Date.now();
    const count = pop.querySelector('.jw-created-count');
    const paintCount = function () {
      const left = Math.max(0, Math.ceil((CREATED_POPUP_MS - (Date.now() - started)) / 1000));
      if (count) count.textContent = String(left);
      if (left <= 0) dismissCreatedPopup();
    };
    pop._tick = setInterval(paintCount, 250);
    pop._timer = setTimeout(dismissCreatedPopup, CREATED_POPUP_MS);
  }

  function focusCreatedRow(projKey, issueKey) {
    if (!projKey || !issueKey) return;
    const run = function () {
      const box = document.getElementById('issues-' + projKey);
      if (!box) return;
      const row = box.querySelector('tr[data-issue-key="' + (window.CSS && CSS.escape ? CSS.escape(issueKey) : issueKey) + '"]');
      if (!row) return;
      row.classList.add('is-just-created');
      row.scrollIntoView({ block: 'nearest' });
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  function revealCreatedIssue(proj, issue) {
    if (!proj || !issue || typeof S === 'undefined') return;
    if (!S._projData) S._projData = {};
    const prev = S._projData[proj.key] || {};
    const issues = (Array.isArray(prev.issues) ? prev.issues : []).filter(function (row) { return row && row.key !== issue.key; });
    issues.unshift(issue);
    const next = Object.assign({}, prev, { issues: issues });
    if (!next.PHASES && typeof PHASES !== 'undefined') next.PHASES = PHASES;
    S._projData[proj.key] = next;
    if (!S.activeFilter) S.activeFilter = {};
    const active = S.activeFilter[proj.key];
    if (active && active !== 'Total') {
      const statusName = (issue.fields && issue.fields.status && issue.fields.status.name) || '';
      const phaseDef = (next.PHASES || []).find(function (phase) { return phase.label === active; });
      const visible = phaseDef ? phaseDef.re.test(statusName.trim()) : statusName === active;
      if (!visible) S.activeFilter[proj.key] = null;
    }
    if (typeof getProjectColFilters === 'function' && typeof issueMatchesListingSearchAndCols === 'function' && !issueMatchesListingSearchAndCols(proj, issue)) {
      const filters = getProjectColFilters(proj.key);
      filters.q = '';
      filters.cols = {};
    }
    const parentKey = issue.fields && issue.fields.parent && issue.fields.parent.key;
    if (parentKey && typeof epicCollapseId === 'function' && typeof _epicCollapsed !== 'undefined') {
      delete _epicCollapsed[epicCollapseId(proj.key, parentKey)];
    }
    if (typeof refreshProjectListing === 'function') refreshProjectListing(proj.key);
    focusCreatedRow(proj.key, issue.key);
  }

  function openCreate(dashboardKey) {
    const proj = typeof getAllProjects === 'function'
      ? getAllProjects().find(function (item) { return item.key === dashboardKey; })
      : null;
    if (!proj) return;
    if (current && current.inline) {
      if (busy) return;
      close();
    }
    lastFocus = document.activeElement;
    ensureRoot();
    const panel = root.querySelector('.jw-panel');
    if (panel) {
      panel.classList.remove('is-inline');
      panel.style.left = '';
      panel.style.top = '';
      panel.style.width = '';
      panel.style.transform = '';
      panel.classList.add('is-create');
    }
    root.classList.remove('is-inline');
    const jql = typeof getProjectJql === 'function' ? getProjectJql(proj) : proj.jql;
    const projectKeys = jiraProjectKeysFromJql(jql);
    busy = false;
    current = {
      mode: 'create',
      token: ++session,
      proj: proj,
      projectKeys: projectKeys,
      projectKey: projectKeys[0] || '',
      typeNames: issueTypeNamesFromJql(jql),
      issueTypes: [],
      versions: [],
      extraFields: [],
      unsupported: [],
      summary: '',
      description: '',
      parentKey: '',
      fixVersionId: '',
      peoplePicks: {},
      peopleTouched: {},
    };
    root.hidden = false;
    document.getElementById('jw-key').textContent = proj.name || proj.key;
    document.getElementById('jw-title').textContent = 'New ticket';
    const note = document.getElementById('jw-note');
    note.hidden = false;
    note.textContent = 'This creates a ticket in Jira. It appears in this list when the project, issue type, and fix version match.';
    const foot = root.querySelector('.jw-foot-note');
    if (foot) foot.textContent = 'Creates the ticket with your Jira account.';
    showError('');
    bindKeys();
    const save = document.getElementById('jw-save');
    save.disabled = true;
    save.textContent = 'Create in Jira';
    if (!projectKeys.length) {
      bodyEl().innerHTML = '<p class="jw-hint">This page has no Jira project in its JQL, so a ticket cannot be created from here.</p>';
      return;
    }
    renderCreateForm();
    loadCreateMeta(projectKeys[0]);
    root.querySelector('.jw-panel').focus();
  }

  async function createCurrent() {
    if (!current || current.mode !== 'create' || current.token !== session || busy) return;
    readCreateDraft();
    const summary = String(current.summary || '').trim();
    if (!summary) {
      showError('Enter a summary.');
      return;
    }
    const description = String(current.description || '').trim();
    if (current.descriptionRequired && !description) {
      showError('Enter a description.');
      return;
    }
    const parentKey = String(current.parentKey || '').trim();
    if (current.parentRequired && !parentKey) {
      showError('Enter a parent ticket.');
      return;
    }
    const version = document.getElementById('jw-create-version');
    const versionId = version && version.value ? version.value : '';
    const versionName = createdVersionName(versionId);
    if (current.fixVersionRequired && !versionId) {
      showError('Choose a fix version.');
      return;
    }
    const fields = {};
    let priorityId = '';
    let missingExtra = '';
    root.querySelectorAll('[data-create-field]').forEach(function (input) {
      const fieldId = input.getAttribute('data-create-field');
      const kind = input.getAttribute('data-create-kind');
      const value = String(input.value || '').trim();
      if (!value) {
        if (input.getAttribute('data-create-required') !== '0' && !missingExtra) {
          missingExtra = input.previousElementSibling ? input.previousElementSibling.textContent : 'a required field';
        }
        return;
      }
      if (kind === 'priority') priorityId = value;
      else if (kind === 'user') fields[fieldId] = { accountId: value };
      else if (kind === 'option') fields[fieldId] = { id: value };
      else if (kind === 'number') fields[fieldId] = Number(value);
      else fields[fieldId] = value;
    });
    if (missingExtra) {
      showError('Choose ' + missingExtra.replace(/\s+/g, ' ').trim() + '.');
      return;
    }
    const places = placesForCreated(current.proj, versionName);
    setBusy(true);
    showError('');
    const token = current.token;
    try {
      const res = await authFetch('/api/jira/issues', {
        method: 'POST',
        body: JSON.stringify({
          projectKey: current.projectKey,
          issueTypeId: current.issueTypeId,
          summary: summary,
          description: description,
          parentKey: parentKey,
          fixVersionId: versionId,
          priorityId: priorityId,
          fields: fields,
          places: places,
        }),
      });
      const json = await res.json().catch(function () { return {}; });
      if (!current || current.token !== token) return;
      if (!res.ok || !json.issue) throw new Error(json.error || 'Could not create the ticket.');
      const created = json.issue;
      if (!created.fields) created.fields = {};
      if (!created.fields.summary) created.fields.summary = summary;
      const returnedName = (created.fields.fixVersions || []).map(function (item) {
        return item && (item.name || item.value) || '';
      }).find(Boolean);
      if (versionId) {
        const list = Array.isArray(created.fields.fixVersions) ? created.fields.fixVersions : [];
        let chosen = list.find(function (item) { return item && String(item.id) === String(versionId); });
        if (!chosen) {
          chosen = { id: String(versionId), name: versionName };
          list.unshift(chosen);
        } else if (!chosen.name && versionName) chosen.name = versionName;
        created.fields.fixVersions = list;
      }
      const proj = current.proj;
      const shownPlaces = placesForCreated(proj, returnedName || versionName);
      rememberCreatedIssue(created, shownPlaces.length ? shownPlaces : places);
      busy = false;
      close();
      showCreatedPopup(created, proj && proj.key);
      revealCreatedIssue(proj, created);
    } catch (err) {
      setBusy(false);
      showError(err.message || 'Could not create the ticket.');
    }
  }

  document.addEventListener('mousedown', function (event) {
    if (!current || !current.inline || !current.cell || busy) return;
    if (current.cell.contains(event.target)) return;
    const field = current.host && current.host.querySelector('input, select, textarea');
    if (field && field.tagName === 'SELECT') return;
    if (field && field.getAttribute('data-original') !== field.value) return;
    close();
  });

  window.JiraWrite = {
    canEdit: canEdit,
    fieldKind: fieldKind,
    open: open,
    openCreate: openCreate,
    beginInline: beginInline,
    wrap: wrap,
    gapButton: gapButton,
    daysField: daysField,
    onDaysKey: onDaysKey,
    onDaysBlur: onDaysBlur,
    choiceField: choiceField,
    warmChoices: warmChoices,
    ensureChoiceItems: ensureChoiceItems,
    rememberIssue: applyLocal,
    forgetIssue: forgetIssue,
    rememberUpdated: stampUpdated,
    onChoice: onChoice,
    onChoiceDown: onChoiceDown,
    onChoiceKey: onChoiceKey,
  };
})();
