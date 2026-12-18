(() => {
  const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || '';
  const container = () => document.querySelector('[data-rules]');
  const isStringTarget = (target) => target === 'context' || target === 'operations:apply' || target === 'operations:archive';
  let openRow = null;
  let addRow = null;

  function status(message, kind = '') {
    const slot = container()?.querySelector('[data-rules-status]');
    if (!slot) return;
    slot.textContent = message;
    slot.dataset.kind = kind;
  }

  function toast(message) {
    document.dispatchEvent(new CustomEvent('spequi-toast', { detail: { message } }));
  }

  function refreshPanels(payload) {
    const root = container();
    for (const name of ['rules', 'file']) {
      const panel = root?.querySelector(`[data-rules-panel="${name}"]`);
      if (panel) panel.innerHTML = payload.panels[name];
    }
    const meta = root?.querySelector('.rules-dialog-meta');
    if (meta)
      meta.textContent = `${payload.rules.counts.effective} effective · ${payload.rules.counts.shared} shared · ${payload.rules.counts.personal} yours`;
    const thumbs = root?.querySelectorAll('[data-rules-tab="rules"] .n');
    if (thumbs?.length) thumbs[0].textContent = payload.rules.counts.effective;
  }

  function refreshSide(side) {
    const inspector = document.getElementById('review-details');
    if (inspector && side) inspector.innerHTML = side;
  }

  async function send(body) {
    const response = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf() },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'The rule could not be saved');
    return payload;
  }

  function restore() {
    if (!openRow) return;
    openRow.root.replaceChildren(...openRow.nodes);
    openRow.root.classList.remove('open');
    openRow = null;
  }

  function capture(row) {
    restore();
    row.classList.add('open');
    openRow = { row, root: row, nodes: [...row.childNodes].map((node) => node.cloneNode(true)) };
    return openRow;
  }

  function label(key) {
    const [prefix, name] = key.split(':');
    const wrap = document.createElement('span');
    wrap.className = 'ed-key';
    const head = document.createElement('span');
    head.className = 'k';
    head.textContent = `${prefix} ›`;
    const tail = document.createElement('span');
    tail.className = 'name';
    tail.textContent = name;
    wrap.append(head, tail);
    return wrap;
  }

  function chevron() {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('viewBox', '0 0 24 24');
    node.setAttribute('class', 'ed-chevron');
    node.innerHTML = '<path d="m6 9 6 6 6-6"/>';
    return node;
  }

  function picker({ target, artifacts }) {
    const hints = { proposal: 'proposal.md', specs: 'specs/**', design: 'design.md', tasks: 'tasks.md' };
    const wrap = document.createElement('div');
    wrap.className = 'ed-picker';
    wrap.dataset.edPicker = '';
    wrap.dataset.value = target;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ed-trigger';
    trigger.dataset.edTrigger = '';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', 'Rule group');
    trigger.append(label(target), chevron());
    const menu = document.createElement('div');
    menu.className = 'ed-menu';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    for (const name of artifacts) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'ed-option';
      option.setAttribute('role', 'option');
      option.dataset.edOption = `rules:${name}`;
      const key = `rules:${name}`;
      option.setAttribute('aria-selected', String(key === target));
      option.append(label(key));
      const hint = document.createElement('small');
      hint.textContent = hints[name] || '';
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = '✓';
      option.append(hint, tick);
      menu.append(option);
    }
    wrap.append(trigger, menu);
    return wrap;
  }

  function closePickers() {
    for (const picker of document.querySelectorAll('[data-ed-picker]')) {
      picker.querySelector('.ed-menu').hidden = true;
      picker.querySelector('[data-ed-trigger]').setAttribute('aria-expanded', 'false');
    }
  }

  function togglePicker(trigger) {
    const picker = trigger.closest('[data-ed-picker]');
    const menu = picker.querySelector('.ed-menu');
    const open = menu.hidden;
    closePickers();
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) (menu.querySelector('[aria-selected="true"]') || menu.firstElementChild)?.focus();
  }

  function chooseOption(option) {
    const picker = option.closest('[data-ed-picker]');
    picker.dataset.value = option.dataset.edOption;
    picker.querySelector('[data-ed-trigger]').replaceChildren(label(option.dataset.edOption), chevron());
    for (const item of picker.querySelectorAll('[data-ed-option]')) item.setAttribute('aria-selected', String(item === option));
    closePickers();
    picker.closest('.rule-editor')?.querySelector('textarea')?.focus();
  }

  function grow(input) {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 300)}px`;
  }

  function editor({ mode, target, scope, index, text, artifacts, deletable = false, label: ariaLabel }) {
    const form = document.createElement('form');
    form.className = 'rule-editor';
    if (mode === 'add' && scope === 'shared' && artifacts?.length)
      form.append(picker({ target: target || `rules:${artifacts[0]}`, artifacts }));
    const input = document.createElement('textarea');
    input.className = 'ed-input';
    input.rows = 2;
    input.value = text || '';
    input.setAttribute('aria-label', ariaLabel || 'Rule text');
    input.addEventListener('input', () => grow(input));
    form.append(input);
    const actions = document.createElement('div');
    actions.className = 'ed-actions';
    const note = document.createElement('span');
    note.className = 'ed-note';
    note.dataset.ruleNote = '';
    actions.append(note);
    const right = document.createElement('span');
    right.className = 'right';
    if (mode === 'edit' && deletable && (index !== undefined || isStringTarget(target))) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-btn danger';
      remove.dataset.ruleDelete = '';
      remove.textContent = 'Delete';
      right.append(remove);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'link-btn';
    cancel.dataset.ruleCancel = '';
    cancel.textContent = 'Cancel';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'link-btn save';
    save.textContent = 'Save';
    right.append(cancel, save);
    actions.append(right);
    form.append(actions);
    form.dataset.mode = mode;
    if (index !== undefined) form.dataset.index = String(index);
    if (target) form.dataset.target = target;
    form.dataset.scope = scope;
    return form;
  }

  function openEditor(row) {
    const target = row.dataset.target || '';
    const scope = row.dataset.scope || 'shared';
    const index = row.dataset.index === undefined ? undefined : Number(row.dataset.index);
    const text = row.classList.contains('empty') ? '' : row.querySelector('p')?.textContent || '';
    const mode = index !== undefined || isStringTarget(target) ? 'edit' : 'add';
    const state = capture(row);
    const artifacts = (container()?.dataset.ruleArtifacts || '').split(',').filter(Boolean);
    const form = editor({ mode, target, scope, index, text, artifacts, deletable: !row.classList.contains('empty') });
    state.root.replaceChildren(form);
    const input = form.querySelector('textarea');
    grow(input);
    input?.focus();
    input?.select();
    return form;
  }

  function openAdd(scope) {
    const sections = [...(container()?.querySelectorAll('.sec') || [])];
    const section = sections[scope === 'personal' ? 1 : 0];
    if (!section || section.querySelector('.add-row')) return;
    const artifacts = (container()?.dataset.ruleArtifacts || '').split(',').filter(Boolean);
    const form = editor({ mode: 'add', scope, artifacts, target: scope === 'shared' ? `rules:${artifacts[0]}` : 'personal' });
    const row = document.createElement('div');
    row.className = 'lrow add-row';
    const key = document.createElement('div');
    key.className = 'lkey';
    key.textContent = scope === 'personal' ? 'rules.local' : 'new rule';
    const cell = document.createElement('div');
    cell.className = 'lrules';
    cell.append(form);
    row.append(key, cell);
    section.insertBefore(row, section.querySelector('.add-rule'));
    addRow = row;
    grow(form.querySelector('textarea'));
    form.querySelector('textarea')?.focus();
  }

  function discardAdd() {
    if (!addRow) return false;
    addRow.remove();
    addRow = null;
    return true;
  }

  async function submit(form) {
    const text = form.querySelector('textarea')?.value.trim() || '';
    const pickerValue = form.querySelector('[data-ed-picker]')?.dataset.value;
    const target = pickerValue || form.dataset.target || 'personal';
    const scope = form.dataset.scope || 'shared';
    const index = form.dataset.index === undefined ? undefined : Number(form.dataset.index);
    const mode = form.dataset.mode;
    const note = form.querySelector('[data-rule-note]');
    if (!text) {
      if (note) note.textContent = 'A rule cannot be empty';
      form.querySelector('textarea')?.focus();
      return;
    }
    if (note) note.textContent = 'Saving…';
    try {
      const payload = await send({ action: mode === 'add' ? 'add' : 'edit', target, scope, index, text });
      openRow = null;
      addRow = null;
      refreshPanels(payload);
      refreshSide(payload.side);
      toast(mode === 'add' ? 'Rule added' : 'Rule saved');
    } catch (error) {
      if (note) note.textContent = error.message;
      else status(error.message, 'error');
    }
  }

  async function remove(form) {
    const index = form.dataset.index === undefined ? undefined : Number(form.dataset.index);
    const target = form.dataset.target || 'personal';
    const scope = form.dataset.scope || 'shared';
    try {
      const payload = await send({ action: 'delete', target, scope, index });
      openRow = null;
      addRow = null;
      refreshPanels(payload);
      refreshSide(payload.side);
      toast('Rule deleted');
    } catch (error) {
      const note = form.querySelector('[data-rule-note]');
      if (note) note.textContent = error.message;
      else status(error.message, 'error');
    }
  }

  function openDialog() {
    const dialog = document.getElementById('rules-dialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-rules-open]')) {
      event.preventDefault();
      openDialog();
      return;
    }
    if (target.closest('[data-rules-close]')) {
      event.preventDefault();
      document.getElementById('rules-dialog')?.close();
      return;
    }
    if (target.closest('[data-payload-open]')) {
      event.preventDefault();
      document.getElementById('payload-dialog')?.showModal();
      return;
    }
    if (target.closest('[data-payload-close]')) {
      event.preventDefault();
      document.getElementById('payload-dialog')?.close();
      return;
    }
    const tab = target.closest('[data-rules-tab]');
    if (tab) {
      const root = tab.closest('[data-rules]');
      for (const button of root?.querySelectorAll('[data-rules-tab]') || []) {
        const on = button === tab;
        button.classList.toggle('on', on);
        button.setAttribute('aria-selected', String(on));
      }
      for (const panel of root?.querySelectorAll('[data-rules-panel]') || [])
        panel.hidden = panel.dataset.rulesPanel !== tab.dataset.rulesTab;
      return;
    }
    const trigger = target.closest('[data-ed-trigger]');
    if (trigger) {
      event.preventDefault();
      togglePicker(trigger);
      return;
    }
    const option = target.closest('[data-ed-option]');
    if (option) {
      event.preventDefault();
      chooseOption(option);
      return;
    }
    if (!target.closest('[data-ed-picker]')) closePickers();
    const add = target.closest('[data-rule-add]');
    if (add) {
      event.preventDefault();
      openAdd(add.dataset.ruleAdd || 'shared');
      return;
    }
    if (target.closest('[data-rule-cancel]')) {
      event.preventDefault();
      const form = target.closest('.rule-editor');
      if (form && form.closest('.add-row')) discardAdd();
      else restore();
      return;
    }
    if (target.closest('[data-rule-delete]')) {
      event.preventDefault();
      const form = target.closest('.rule-editor');
      if (form) void remove(form);
      return;
    }
    const row = target.closest('[data-rule]');
    if (row && !target.closest('.rule-editor') && !row.querySelector('.rule-editor')) {
      event.preventDefault();
      openEditor(row);
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target instanceof Element ? event.target.closest('.rule-editor') : null;
    if (!form) return;
    event.preventDefault();
    void submit(form);
  });

  document.addEventListener('keydown', (event) => {
    const menu = document.querySelector('[data-ed-picker] .ed-menu:not([hidden])');
    if (menu && event.key === 'Escape') {
      event.stopPropagation();
      const trigger = menu.closest('[data-ed-picker]').querySelector('[data-ed-trigger]');
      closePickers();
      trigger.focus();
      return;
    }
    if (menu && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const items = [...menu.querySelectorAll('[data-ed-option]')];
      const current = items.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
      items[next].focus();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && !(event.target instanceof Element && event.target.closest('.rule-editor'))) {
      const row = event.target instanceof Element ? event.target.closest('[data-rule]') : null;
      if (row) {
        event.preventDefault();
        openEditor(row);
        return;
      }
    }
    if (event.key === 'Escape') {
      if (discardAdd()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (openRow) {
        event.preventDefault();
        event.stopPropagation();
        restore();
        return;
      }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      const form = event.target instanceof Element ? event.target.closest('.rule-editor') : null;
      if (form) {
        event.preventDefault();
        void submit(form);
      }
    }
  });

  document.addEventListener('click', (event) => {
    const dialog = event.target;
    if (dialog instanceof HTMLDialogElement && (dialog.id === 'rules-dialog' || dialog.id === 'payload-dialog')) dialog.close();
  });
})();
