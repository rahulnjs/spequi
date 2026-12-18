(() => {
  const dialog = document.getElementById('branch-dialog');
  if (!dialog) return;
  const filter = dialog.querySelector('[data-branch-filter]');
  const list = dialog.querySelector('[data-branch-list]');
  const warning = dialog.querySelector('[data-branch-warning]');
  const status = dialog.querySelector('[data-branch-status]');
  const confirmButton = dialog.querySelector('[data-branch-confirm]');
  const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || '';
  // Several chips open the palette — the dock, the push stage, the workflow — so it anchors on the one clicked.
  let origin = null;
  const trigger = () => (origin?.isConnected ? origin : null);
  let branches = [],
    current = '',
    rows = [],
    index = 0,
    busy = false,
    loaded = false,
    unavailable = '';

  // The palette is a popover on the chip that opened it, not a centred dialog: it grows upward from it.
  function place() {
    const chip = trigger();
    if (!chip) return;
    const rect = chip.getBoundingClientRect();
    const width = Math.min(440, innerWidth - 16);
    dialog.style.width = `${width}px`;
    dialog.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - width - 8))}px`;
    dialog.style.bottom = `${Math.max(8, innerHeight - rect.top + 8)}px`;
    dialog.style.top = 'auto';
    dialog.style.maxHeight = `${Math.max(160, rect.top - 16)}px`;
  }

  const requested = () => {
    const value = filter.value.trim();
    return /^[A-Za-z0-9._/-]{1,200}$/.test(value) && !value.includes('..') && !value.startsWith('-') ? value : '';
  };
  const span = (className, text) => {
    const node = document.createElement('span');
    node.className = className;
    node.textContent = text;
    return node;
  };

  function render() {
    const query = filter.value.trim().toLowerCase();
    const matches = branches.filter((branch) => !query || branch.name.toLowerCase().includes(query));
    const exact = branches.some((branch) => branch.name.toLowerCase() === query);
    rows = matches.map((branch) => ({ name: branch.name, meta: branch.name === current ? 'current' : branch.relative, create: false }));
    const create = requested();
    if (create && query && !exact) {
      // A partly typed name must not outrank a branch the user is filtering for.
      const row = { name: create, meta: 'new branch', create: true };
      if (rows.length) rows.push(row);
      else rows = [row];
    }
    index = Math.max(0, Math.min(index, rows.length - 1));
    list.replaceChildren();
    if (!rows.length) {
      const message = !loaded ? 'Loading branches…' : unavailable ? '' : 'No branch matches that name.';
      if (message) {
        const empty = document.createElement('li');
        empty.className = 'branch-empty';
        empty.textContent = message;
        list.append(empty);
      }
    }
    rows.forEach((row, position) => {
      const item = document.createElement('li');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(position === index));
      if (row.create) item.classList.add('create');
      item.append(
        span('branch-tick', row.meta === 'current' ? '✓' : ''),
        span('branch-name', row.create ? `Create and switch to “${row.name}”` : row.name),
        span('branch-meta', row.meta),
      );
      item.addEventListener('click', () => {
        if (index === position) {
          void apply();
          return;
        }
        index = position;
        render();
      });
      list.append(item);
    });
    confirmButton.disabled = busy || !rows.length;
  }

  async function load() {
    try {
      const response = await fetch('/api/branches', {
        headers: { Accept: 'application/json' },
        signal: globalThis.AbortSignal?.timeout?.(15000),
      });
      if (!response.ok) throw new Error('Branches are unavailable.');
      const result = await response.json();
      branches = Array.isArray(result.branches) ? result.branches : [];
      current = result.current || '';
      unavailable = result.unavailable || '';
      if (unavailable) status.textContent = unavailable;
      const dirty = Number(result.dirty) || 0;
      warning.hidden = !dirty;
      if (dirty) warning.textContent = `${dirty} uncommitted file${dirty === 1 ? '' : 's'} stay in your working tree.`;
    } catch (error) {
      status.textContent = error.message || 'Branches are unavailable.';
    }
    loaded = true;
    render();
  }

  async function apply() {
    const row = rows[index];
    if (!row || busy) return;
    if (row.meta === 'current') {
      dialog.close();
      return;
    }
    busy = true;
    confirmButton.disabled = true;
    status.textContent = '';
    try {
      const response = await fetch('/api/switch-branch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf() },
        body: JSON.stringify({ branch: row.name, change: document.getElementById('workspace')?.dataset.change || '' }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The branch could not be switched.');
      dialog.close();
      window.location.reload();
    } catch (error) {
      status.textContent = error.message;
      busy = false;
      confirmButton.disabled = false;
    }
  }

  function open(chip) {
    if (dialog.open || !chip) return;
    origin = chip;
    branches = [];
    rows = [];
    index = 0;
    busy = false;
    loaded = false;
    unavailable = '';
    filter.value = '';
    status.textContent = '';
    warning.hidden = true;
    dialog.showModal();
    place();
    render();
    filter.focus();
    chip.setAttribute('aria-expanded', 'true');
    void load();
  }

  dialog.addEventListener('close', () => trigger()?.setAttribute('aria-expanded', 'false'));
  window.addEventListener('resize', () => {
    if (dialog.open) place();
  });

  document.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-branch-open]');
    if (chip) {
      open(chip);
      return;
    }
    if (event.target.closest('[data-branch-close]')) {
      dialog.close();
      return;
    }
    if (event.target.closest('[data-branch-confirm]')) void apply();
  });
  filter.addEventListener('input', () => {
    index = 0;
    render();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!rows.length) return;
      event.preventDefault();
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      render();
      return;
    }
    if (event.key === 'Enter' && event.target === filter) {
      event.preventDefault();
      void apply();
    }
  });
})();
