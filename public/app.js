(() => {
  const dropdownTriggers = (panel) =>
    [...document.querySelectorAll('[aria-controls]')].filter((button) => button.getAttribute('aria-controls') === panel.id);
  function closeDropdowns(target = null, restoreFocus = false) {
    for (const detail of document.querySelectorAll('details[data-dropdown][open]')) {
      if (target && detail.contains(target)) continue;
      detail.open = false;
      if (restoreFocus && detail.contains(document.activeElement)) detail.querySelector('summary')?.focus();
    }
    for (const panel of document.querySelectorAll(
      '.session-panel:not([hidden]), #requests-panel:not([hidden]), [data-dropdown-panel][data-open="true"]',
    )) {
      const triggers = dropdownTriggers(panel);
      if (target && (panel.contains(target) || triggers.some((button) => button.contains(target)))) continue;
      if (restoreFocus && panel.contains(document.activeElement)) triggers[0]?.focus();
      if (panel.hasAttribute('popover')) panel.hidePopover();
      else panel.hidden = true;
      for (const button of triggers) button.setAttribute('aria-expanded', 'false');
    }
  }
  document.addEventListener('pointerdown', (event) => closeDropdowns(event.target), true);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') closeDropdowns(null, true);
    },
    true,
  );
  window.spequiPositionDropdown = (panel, trigger) => {
    if (!panel || !trigger) return;
    const anchor = trigger.getBoundingClientRect(),
      topbar = trigger.closest('.topbar')?.getBoundingClientRect();
    const gutter = window.innerWidth <= 520 ? 8 : 16;
    const width = Math.min(
      Number(panel.dataset.dropdownWidth) || panel.getBoundingClientRect().width || 380,
      window.innerWidth - gutter * 2,
    );
    const top = Math.max(gutter, (topbar?.bottom || anchor.bottom) + 8);
    const right = topbar ? window.innerWidth - gutter : Math.min(anchor.right, window.innerWidth - gutter);
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(gutter, right - width)}px`;
    panel.style.right = 'auto';
    panel.style.top = `${top}px`;
    panel.style.bottom = 'auto';
    panel.style.maxHeight = `${Math.max(0, Math.min(Number(panel.dataset.dropdownMaxHeight) || 640, window.innerHeight - top - gutter))}px`;
  };
  function positionDropdown(panel) {
    window.spequiPositionDropdown(panel, dropdownTriggers(panel)[0]);
  }
  document.addEventListener(
    'beforetoggle',
    (event) => {
      if (!event.target.matches('[data-dropdown-panel]')) return;
      const open = event.newState === 'open';
      event.target.dataset.open = String(open);
      for (const trigger of dropdownTriggers(event.target)) trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        closeDropdowns(event.target);
        positionDropdown(event.target);
      }
    },
    true,
  );
  document.addEventListener(
    'click',
    (event) => {
      const panel = event.target.closest('[data-dropdown-choice]')?.closest('[data-dropdown-panel]');
      if (panel?.dataset.open === 'true') panel.hidePopover();
    },
    true,
  );
  window.addEventListener('resize', () => {
    for (const panel of document.querySelectorAll('[data-dropdown-panel][data-open="true"]')) positionDropdown(panel);
  });
  let analyticsDay;
  const viewedPreviews = new Set();
  function recordUsage() {
    if (document.visibilityState !== 'visible') return;
    const send = (payload) => {
      void fetch('/api/analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    };
    const day = new Date().toISOString().slice(0, 10);
    if (analyticsDay !== day) {
      analyticsDay = day;
      send({ event: 'project_used' });
    }
    const diff = document.querySelector('[data-diff-preview]');
    if (!diff?.getClientRects().length) return;
    const preview = diff.dataset.diffPreview,
      key = `spequi-diff-viewed:${preview}`;
    if (viewedPreviews.has(preview)) return;
    viewedPreviews.add(preview);
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {}
    send({
      event: 'file_diff_viewed',
      preview_id: preview,
      changed_file_count: Number(diff.dataset.diffCount),
      layout: diff.dataset.diffLayout,
    });
  }
  for (const event of ['htmx:afterSettle', 'visibilitychange', 'click', 'keydown'])
    document.addEventListener(event, () => globalThis.requestAnimationFrame?.(recordUsage));
  globalThis.requestAnimationFrame?.(recordUsage);
  document.addEventListener(
    'toggle',
    (event) => {
      if (!event.target.matches?.('#workspace-settings>details[open]')) return;
      for (const detail of document.querySelectorAll('#workspace-settings>details[open]')) if (detail !== event.target) detail.open = false;
    },
    true,
  );
  const themeToggle = document.getElementById('theme-toggle');
  function applyTheme(theme) {
    const dark = theme === 'dark' || theme === 'developer';
    document.documentElement.dataset.theme = dark ? 'dark' : 'enterprise';
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    themeToggle?.setAttribute('aria-label', label);
    themeToggle?.setAttribute('title', label);
    const visible = themeToggle?.querySelector('[data-theme-label]');
    if (visible) visible.textContent = dark ? 'Light mode' : 'Dark mode';
  }
  try {
    applyTheme(localStorage.getItem('spequi-theme'));
  } catch {
    applyTheme('enterprise');
  }
  themeToggle?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'enterprise' : 'dark');
    try {
      localStorage.setItem('spequi-theme', document.documentElement.dataset.theme);
    } catch {}
  });
  function updateNotificationControls() {
    const supported = 'Notification' in window;
    const permission = supported ? Notification.permission : 'unavailable';
    for (const button of document.querySelectorAll('[data-enable-notifications]')) button.hidden = permission !== 'default';
    for (const toggle of document.querySelectorAll('[data-notification-toggle]')) {
      toggle.dataset.notificationState = permission;
      toggle.setAttribute('aria-label', permission === 'granted' ? 'Desktop notifications enabled' : 'Desktop notification settings');
      toggle.title =
        permission === 'granted' ? 'Desktop notifications enabled' : 'Get notified when work finishes or your agent needs an answer';
    }
    for (const status of document.querySelectorAll('[data-notification-message]')) {
      status.textContent = {
        granted: 'Desktop notifications are enabled for this browser.',
        denied: 'Notifications are blocked. Allow them in your browser’s site settings to enable desktop alerts.',
        unavailable: 'This browser does not support desktop notifications. In-app updates still work.',
        default: 'Desktop alerts are optional. In-app updates always stay available.',
      }[permission];
    }
  }
  document.addEventListener('click', async (event) => {
    const notificationButton = event.target.closest('[data-enable-notifications]');
    if (notificationButton) {
      notificationButton.disabled = true;
      try {
        const permission = await Notification.requestPermission();
        toast(
          permission === 'granted'
            ? 'Desktop notifications enabled for this browser.'
            : 'Desktop notifications are off. Completion messages will still appear here.',
        );
      } catch {
        toast('Desktop notifications are unavailable. Completion messages will still appear here.');
      } finally {
        notificationButton.disabled = false;
        updateNotificationControls();
      }
    }
    const toggle = event.target.closest('[data-spec-context-toggle]');
    if (toggle) {
      const quotes = [...toggle.closest('.file-diff').querySelectorAll('.spec-context-quote')];
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      for (const quote of quotes) {
        quote.open = open;
        specDisclosures.set(quote.id, open);
      }
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Collapse quotes' : 'Expand quotes';
    }
  });
  function syncSpecToggle() {
    for (const toggle of document.querySelectorAll('[data-spec-context-toggle]')) {
      const open = [...toggle.closest('.file-diff').querySelectorAll('.spec-context-quote')].some((quote) => quote.open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Collapse quotes' : 'Expand quotes';
    }
  }
  document.addEventListener(
    'toggle',
    (event) => {
      if (!event.target.matches?.('.spec-context-quote')) return;
      specDisclosures.set(event.target.id, event.target.open);
      syncSpecToggle();
    },
    true,
  );
  document.addEventListener('htmx:afterSwap', updateNotificationControls);
  window.addEventListener('focus', updateNotificationControls);
  document.addEventListener(
    'beforetoggle',
    (event) => {
      if (event.target.id !== 'workspace-settings') return;
      if (event.newState === 'open') updateNotificationControls();
      else for (const detail of event.target.querySelectorAll(':scope>details[open]')) detail.open = false;
    },
    true,
  );
  updateNotificationControls();
  let pendingRefresh = false,
    refreshing = false,
    followUpRefresh = false,
    navigationRequests = 0,
    navigationGeneration = 0,
    backgroundXHR = null;
  let progressTimer;
  function showProgress() {
    if (progressTimer) return;
    progressTimer = setTimeout(() => {
      progressTimer = null;
      document.getElementById('workspace')?.setAttribute('aria-busy', 'true');
    }, 140);
  }
  function hideProgress() {
    clearTimeout(progressTimer);
    progressTimer = null;
    document.getElementById('workspace')?.removeAttribute('aria-busy');
  }
  function settleProgress() {
    if (!navigationRequests) hideProgress();
  }
  window.addEventListener('pageshow', settleProgress);
  const drafts = {};
  const specDisclosures = new Map();
  const sourceDrafts = new Map(),
    sourcePending = new Set(),
    sourceMessages = new Map();
  const initialDetailsToggle = document.getElementById('toggle-review-details');
  let reviewDetailsOpen = initialDetailsToggle ? initialDetailsToggle.getAttribute('aria-expanded') === 'true' : undefined,
    preserveReader = null;
  function toast(message, href = '') {
    const node = document.getElementById('toast');
    if (!node) return;
    node.textContent = message;
    if (typeof href === 'string' && href.startsWith('/?')) {
      const link = document.createElement('a');
      link.href = href;
      link.textContent = 'Open result';
      node.append(link);
    }
    node.classList.add('visible');
    clearTimeout(node.hideTimer);
    const dismiss = () => {
      node.hideTimer = setTimeout(() => node.classList.remove('visible'), href ? 9000 : 4500);
    };
    node.onpointerenter = node.onfocusin = () => clearTimeout(node.hideTimer);
    node.onpointerleave = node.onfocusout = dismiss;
    dismiss();
  }
  document.addEventListener('spequi-toast', (event) => {
    const { message, href = '', persist = false } = event.detail || {};
    if (typeof message !== 'string' || !message) return;
    if (persist)
      try {
        sessionStorage.setItem('spequi-toast', JSON.stringify({ message, at: Date.now() }));
      } catch {}
    toast(message, href);
  });
  try {
    const saved = JSON.parse(sessionStorage.getItem('spequi-toast'));
    sessionStorage.removeItem('spequi-toast');
    if (saved && typeof saved.message === 'string' && Date.now() - saved.at < 10000) toast(saved.message);
  } catch {}
  // Queued with no agent attached: the dialog counts up and, after 2 minutes, says how to recover.
  const noAgentKey = 'spequi-no-agent-notice';
  let noAgentStarted = 0,
    noAgentTicker = 0;
  function paintNoAgent() {
    const dialog = document.getElementById('no-agent-dialog');
    if (!dialog) return;
    const seconds = Math.max(0, Math.floor((Date.now() - noAgentStarted) / 1000));
    const timer = dialog.querySelector('[data-no-agent-timer]');
    if (timer) timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const body = dialog.querySelector('[data-no-agent-body]'),
      warning = dialog.querySelector('[data-no-agent-warning]');
    if (body) body.hidden = seconds >= 120;
    if (warning) warning.hidden = seconds < 120;
  }
  window.spequiNoAgentNotice = ({ start, remember = true } = {}) => {
    const dialog = document.getElementById('no-agent-dialog');
    if (!dialog) return;
    noAgentStarted = Date.parse(start) || Number(start) || Date.now();
    // A page that navigates right after queueing reopens the dialog from here.
    if (remember)
      try {
        sessionStorage.setItem(noAgentKey, JSON.stringify({ started: noAgentStarted, at: Date.now() }));
      } catch {}
    paintNoAgent();
    clearInterval(noAgentTicker);
    noAgentTicker = setInterval(paintNoAgent, 500);
    if (!dialog.dataset.bound) {
      dialog.dataset.bound = 'true';
      dialog.addEventListener('close', () => {
        clearInterval(noAgentTicker);
        noAgentTicker = 0;
        try {
          sessionStorage.removeItem(noAgentKey);
        } catch {}
      });
    }
    if (!dialog.open) dialog.showModal();
  };
  document.addEventListener('spequi-no-agent', (event) => window.spequiNoAgentNotice({ start: event.detail?.createdAt }));
  document.addEventListener('agent-status', (event) => {
    const dialog = document.getElementById('no-agent-dialog');
    if (event.detail?.connected && dialog?.open) dialog.close();
  });
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy-spequi]');
    if (!button) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText('/spequi');
      copied = true;
    } catch {
      const field = Object.assign(document.createElement('textarea'), { value: '/spequi' });
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      try {
        copied = document.execCommand('copy');
      } catch {}
      field.remove();
    }
    if (!copied) return;
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => {
      if (button.isConnected) button.textContent = label;
    }, 1500);
  });
  // Stop and Restart (hidden in Settings for now): refused while a request is active.
  document.addEventListener('agent-status', (event) => {
    const active = Boolean(event.detail?.queue?.active);
    for (const button of document.querySelectorAll('[data-server-action]')) button.disabled = active;
    const note = document.querySelector('[data-server-action-note]');
    if (note) note.hidden = !active || Boolean(document.querySelector('[data-server-actions]')?.hidden);
  });
  function serverOverlay(title, note) {
    const overlay = document.querySelector('[data-server-overlay]');
    if (!overlay) return;
    overlay.querySelector('[data-server-overlay-title]').textContent = title;
    overlay.querySelector('[data-server-overlay-note]').textContent = note;
    overlay.hidden = false;
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-server-action]');
    if (!button) return;
    const action = button.dataset.serverAction;
    const dialog = document.getElementById(`server-${action}-dialog`);
    if (!dialog) return;
    dialog.returnValue = 'cancel';
    dialog.showModal();
    dialog.addEventListener(
      'close',
      async () => {
        if (dialog.returnValue !== 'confirm') return;
        try {
          const response = await fetch(`/api/server/${action}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
            },
            body: '{}',
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || 'Spequi could not do that. Retry in a moment.');
        } catch (error) {
          document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message: error.message } }));
          return;
        }
        if (action === 'stop') {
          serverOverlay(
            'Spequi stopped',
            'Your specs, requests and previews are saved. To start again, run /spequi in your agent. You can close this tab.',
          );
          return;
        }
        serverOverlay('Restarting Spequi…', 'This tab reconnects by itself.');
        // The new server takes the same port; reload once it answers.
        for (let attempt = 0; attempt < 60; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          try {
            if ((await fetch('/api/agent-status', { cache: 'no-store' })).ok) return window.location.reload();
          } catch {}
        }
        serverOverlay('Spequi did not come back', 'Run /spequi in your agent to start it again.');
      },
      { once: true },
    );
  });
  try {
    const saved = JSON.parse(sessionStorage.getItem(noAgentKey));
    if (saved && Date.now() - saved.at < 15000) window.spequiNoAgentNotice({ start: saved.started, remember: false });
    else sessionStorage.removeItem(noAgentKey);
  } catch {}
  function remember() {
    for (const node of document.querySelectorAll('.spec-context-quote[id]')) specDisclosures.set(node.id, node.open);
    for (const name of ['instructions', 'workflow-action', 'file-filter']) {
      const input = document.getElementById(name);
      if (input) drafts[name] = input.value;
    }
    const scope = document.getElementById('workspace')?.dataset.change;
    const tools = document.querySelector('.source-preview-body');
    if (tools && scope)
      sourceDrafts.set(scope, {
        patch: document.getElementById('source-preview-patch')?.value || '',
        analysisId: tools.dataset.analysisId,
        files: [...tools.querySelectorAll('input[name="files"]:checked')].map((input) => input.value),
      });
  }
  function restore() {
    for (const node of document.querySelectorAll('.spec-context-quote[id]'))
      if (specDisclosures.has(node.id)) node.open = specDisclosures.get(node.id);
    for (const [name, value] of Object.entries(drafts)) {
      const input = document.getElementById(name);
      if (input) input.value = value;
    }
    const scope = document.getElementById('workspace')?.dataset.change,
      saved = sourceDrafts.get(scope);
    const tools = document.querySelector('.source-preview-body');
    if (saved && tools) {
      const patch = document.getElementById('source-preview-patch');
      if (patch) patch.value = saved.patch;
      if (saved.analysisId === tools.dataset.analysisId)
        for (const input of tools.querySelectorAll('input[name="files"]')) input.checked = saved.files.includes(input.value);
    }
    if (sourcePending.has(scope)) for (const button of document.querySelectorAll('[data-source-action] button')) button.disabled = true;
    const message = sourceMessages.get(scope),
      feedback = document.getElementById('source-preview-feedback');
    if (message && feedback) {
      feedback.textContent = message.text;
      feedback.className = message.error ? 'error-message' : 'success-message';
    }
    syncSpecToggle();
  }
  function readingViewport() {
    return (
      document.querySelector('.diff-code-scroll') || document.querySelector('.reader') || document.getElementById('studio-canvas-body')
    );
  }
  let filesLoading = null;
  const filesSkeletonRow = (width) =>
    `<div class="files-skeleton-row"><span class="files-skeleton-gutter"></span><span class="files-skeleton-bar" style="width:${width}px"></span></div>`;
  const filesSkeleton = [
    '<div class="files-skeleton-row head"><span class="files-skeleton-bar" style="width:180px"></span><span class="files-skeleton-bar" style="width:74px;margin-left:auto"></span></div>',
    ...[196, 268, 132, 240, 164, 300, 116].map(filesSkeletonRow),
    '<div class="files-skeleton-row head"><span class="files-skeleton-bar" style="width:220px"></span></div>',
    ...[152, 244, 208, 124, 262].map(filesSkeletonRow),
  ].join('');
  function filesOpening(link) {
    const started = new Date().toISOString(),
      count = Number(link.dataset.filesCount || 0);
    const meta = count
      ? `<span aria-hidden="true">·</span><span class="files-opening-meta">${count} changed file${count === 1 ? '' : 's'}, +${Number(link.dataset.filesAdditions || 0)} −${Number(link.dataset.filesDeletions || 0)}</span>`
      : '';
    return `<div class="files-opening" role="status"><div class="files-opening-bar"><span class="files-opening-spinner" aria-hidden="true"></span><strong>Opening file changes</strong>${meta}<time datetime="${started}" data-elapsed="${started}" data-elapsed-live>0s</time></div><div class="files-skeleton" aria-hidden="true">${filesSkeleton}</div></div>`;
  }
  function restoreFilesLoading(error = false) {
    const saved = filesLoading;
    filesLoading = null;
    if (!saved) return;
    saved.link.removeAttribute('aria-busy');
    if (saved.wasActive) {
      saved.link.classList.add('active');
      saved.link.setAttribute('aria-current', 'page');
    } else {
      saved.link.classList.remove('active');
      saved.link.removeAttribute('aria-current');
    }
    if (saved.active?.isConnected) {
      saved.active.classList.add('active');
      if (saved.activeCurrent) saved.active.setAttribute('aria-current', saved.activeCurrent);
    }
    if (saved.reader?.isConnected) {
      saved.reader.replaceChildren(...saved.nodes);
      saved.reader.scrollTop = saved.top;
      saved.reader.scrollLeft = saved.left;
    }
    if (error) toast('Could not load file changes. Try the Files tab again.');
  }
  function showFilesLoading(link, xhr) {
    restoreFilesLoading();
    const reader = document.querySelector('#workspace .reader');
    const active = link.closest('.document-tabs')?.querySelector('.document-tab.active');
    const saved = {
      link,
      xhr,
      reader,
      nodes: reader ? [...reader.childNodes] : [],
      top: reader?.scrollTop || 0,
      left: reader?.scrollLeft || 0,
      active,
      activeCurrent: active?.getAttribute('aria-current'),
      wasActive: link.classList.contains('active'),
    };
    filesLoading = saved;
    link.setAttribute('aria-busy', 'true');
    link.classList.add('active');
    link.setAttribute('aria-current', 'page');
    if (active && active !== link) {
      active.classList.remove('active');
      active.removeAttribute('aria-current');
    }
    if (reader) {
      reader.innerHTML = filesOpening(link);
      reader.scrollTop = 0;
    }
  }
  let applyingRequest = null;
  let refreshTimer,
    refreshForce = false,
    deferTimer;
  function refresh(force = false) {
    refreshForce ||= force;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      const forced = refreshForce;
      refreshForce = false;
      refreshWorkspace(forced);
    }, 150);
  }
  // A lost or early update is corrected the next time the server reports request states.
  const unsettled = new Set(['queued', 'running', 'awaiting-input']);
  function reconcile(states) {
    const workspace = document.getElementById('workspace');
    if (!Array.isArray(states) || !workspace) return;
    let rendered;
    try {
      rendered = new Map(JSON.parse(workspace.dataset.requestState || '[]').map(([id, status]) => [id, status]));
    } catch {
      return;
    }
    const change = workspace.dataset.change;
    let force = false;
    const needs = states.some(([id, owner, status]) => {
      if (rendered.has(id)) {
        const before = rendered.get(id);
        if (before === status) return false;
        if (unsettled.has(before) && ['completed', 'failed'].includes(status)) force = true;
        return true;
      }
      return Boolean(owner) && owner === change && unsettled.has(status);
    });
    if (needs) refresh(force);
  }
  function refreshWorkspace(force = false) {
    if (sourcePending.size || navigationRequests || applyingRequest) {
      pendingRefresh = true;
      return;
    }
    if (refreshing) {
      pendingRefresh = true;
      followUpRefresh = true;
      return;
    }
    if (!window.htmx) {
      pendingRefresh = true;
      return;
    }
    if (
      !force &&
      (document.activeElement?.matches('input,textarea,select') ||
        document.getElementById('apply-dialog')?.open ||
        document.querySelector('dialog[open]'))
    ) {
      pendingRefresh = true;
      // workflow.js remembers lifecycle fields across a swap, so a held focus cannot defer an update forever.
      if (
        !deferTimer &&
        document.activeElement?.closest('[data-lifecycle-form]') &&
        !document.getElementById('apply-dialog')?.open &&
        !document.querySelector('dialog[open]')
      )
        deferTimer = setTimeout(() => {
          deferTimer = null;
          const active = document.activeElement;
          if (document.getElementById('apply-dialog')?.open || document.querySelector('dialog[open]')) return;
          if (active?.matches('input,textarea,select') && !active.closest('[data-lifecycle-form]')) return;
          refreshWorkspace(true);
        }, 2500);
      return;
    }
    clearTimeout(deferTimer);
    deferTimer = null;
    refreshing = true;
    pendingRefresh = false;
    remember();
    const reader = readingViewport(),
      top = reader?.scrollTop || 0,
      left = reader?.scrollLeft || 0;
    const disclosures = [...document.querySelectorAll('#workspace details[id]')]
      .filter((node) => node.id !== 'review-comment-composer')
      .map((node) => ({ id: node.id, open: node.hasAttribute('open') }));
    const focused = document.activeElement;
    const focusID = focused?.id;
    const focusHref = focused?.closest('a')?.getAttribute('href');
    const focusDetails = focused?.matches('summary') ? focused.closest('details')?.id : null;
    const menuOpen = document.getElementById('workspace').classList.contains('navigation-open');
    const refreshURL = document.getElementById('workspace').dataset.refreshUrl || location.pathname + location.search;
    const generation = navigationGeneration;
    window.htmx
      .ajax('GET', refreshURL, { target: '#workspace', swap: 'outerHTML', headers: { 'X-Spequi-Refresh': '1' } })
      .then(() => {
        if (generation !== navigationGeneration) return;
        restore();
        const updated = readingViewport();
        if (updated) {
          updated.scrollTop = top;
          updated.scrollLeft = left;
        }
        for (const state of disclosures) {
          const node = document.getElementById(state.id);
          if (node) node.toggleAttribute('open', state.open);
        }
        if (menuOpen) {
          document.getElementById('workspace').classList.add('navigation-open');
          document.querySelector('.mobile-menu')?.setAttribute('aria-expanded', 'true');
        }
        const target = focusID
          ? document.getElementById(focusID)
          : focusHref
            ? [...document.querySelectorAll('#workspace a')].find((node) => node.getAttribute('href') === focusHref)
            : focusDetails
              ? document.getElementById(focusDetails)?.querySelector('summary')
              : null;
        if (target && !target.disabled) target.focus({ preventScroll: true });
        else if (focused?.closest('#workspace')) document.getElementById('document')?.focus({ preventScroll: true });
      })
      .catch(() => {
        if (generation === navigationGeneration) pendingRefresh = true;
      })
      .finally(() => {
        refreshing = false;
        if (followUpRefresh) {
          followUpRefresh = false;
          setTimeout(refresh, 100);
        }
      });
  }
  document.addEventListener('htmx:configRequest', (event) => {
    event.detail.headers['X-CSRF-Token'] = document.querySelector('meta[name="csrf-token"]').content;
  });
  document.addEventListener('htmx:beforeRequest', (event) => {
    const xhr = event.detail?.xhr;
    const applyForm = event.detail?.elt?.closest?.('[data-apply-form]');
    if (applyForm) {
      if (applyingRequest) {
        event.preventDefault();
        return;
      }
      const button = applyForm.querySelector('button'),
        feedback = document.getElementById('apply-feedback');
      applyingRequest = { xhr, form: applyForm, button, html: button.innerHTML, disabled: button.disabled, feedback };
      navigationGeneration++;
      backgroundXHR?.abort();
      backgroundXHR = null;
      applyForm.setAttribute('aria-busy', 'true');
      button.disabled = true;
      button.innerHTML = '<span class="apply-spinner" aria-hidden="true"></span>Applying changes…';
      if (feedback)
        feedback.innerHTML =
          '<div class="applying-notice" role="status"><span class="apply-spinner" aria-hidden="true"></span><div><strong>Applying reviewed changes</strong><p>Saving the approved files to your project. This review will update when the operation finishes.</p></div></div>';
    }
    if (event.detail?.requestConfig?.headers?.['X-Spequi-Refresh'] === '1' && xhr) {
      xhr.spequiGeneration = navigationGeneration;
      backgroundXHR = xhr;
    } else if (event.detail?.target?.id === 'workspace' && event.detail?.elt?.matches('a,form,input')) {
      navigationGeneration++;
      navigationRequests++;
      showProgress();
      if (xhr) {
        xhr.spequiNavigation = true;
        xhr.spequiGeneration = navigationGeneration;
      }
      backgroundXHR?.abort();
      backgroundXHR = null;
    }
    remember();
    const filesTab = event.detail?.elt?.closest?.('a[data-files-tab]');
    if (filesTab) showFilesLoading(filesTab, xhr);
    else if (xhr?.spequiNavigation) restoreFilesLoading();
    if (event.detail.elt?.closest('[data-preserve-reader]')) {
      const reader = readingViewport();
      preserveReader = reader ? { top: reader.scrollTop, left: reader.scrollLeft } : null;
    }
  });
  document.addEventListener('htmx:afterRequest', (event) => {
    if (applyingRequest?.xhr === event.detail?.xhr) {
      const { form, button, html, disabled, feedback } = applyingRequest;
      applyingRequest = null;
      form.removeAttribute('aria-busy');
      const success = event.detail.xhr.status >= 200 && event.detail.xhr.status < 300 && !event.detail.failed;
      button.innerHTML = success ? 'Changes applied' : html;
      button.disabled = success || disabled;
      if (success) {
        pendingRefresh = true;
        setTimeout(refresh, 100);
      } else {
        pendingRefresh = false;
        if (feedback?.querySelector('.applying-notice')) {
          feedback.replaceChildren();
          const error = document.createElement('p');
          error.className = 'error-message';
          error.setAttribute('role', 'alert');
          error.textContent = 'Could not confirm whether the files were applied. Refresh this review before trying again.';
          feedback.append(error);
        }
      }
    }
    if (filesLoading?.xhr === event.detail?.xhr) {
      if (event.detail.failed || event.detail.xhr.status === 0 || event.detail.xhr.status >= 400) restoreFilesLoading(true);
      else restoreFilesLoading();
    }
    if (!event.detail?.xhr?.spequiNavigation) return;
    navigationRequests = Math.max(0, navigationRequests - 1);
    settleProgress();
    if (!navigationRequests && pendingRefresh) setTimeout(refresh, 100);
  });
  document.addEventListener('htmx:beforeSwap', (event) => {
    const generation = event.detail?.xhr?.spequiGeneration;
    if (generation !== undefined && generation !== navigationGeneration) event.detail.shouldSwap = false;
    if (filesLoading?.xhr === event.detail.xhr && event.detail.xhr.status >= 400) event.detail.shouldSwap = false;
  });
  let railScroll = 0;
  document.addEventListener('htmx:beforeSwap', () => {
    railScroll = document.querySelector('.rail-nav')?.scrollTop || 0;
  });
  document.addEventListener('htmx:afterSwap', () => {
    restore();
    initializeDiff();
    const rail = document.querySelector('.rail-nav');
    if (rail && railScroll) rail.scrollTop = railScroll;
    if (preserveReader) {
      const reader = readingViewport();
      if (reader) {
        reader.scrollTop = preserveReader.top;
        reader.scrollLeft = preserveReader.left;
      }
      preserveReader = null;
    }
  });
  // HTMX restores incoming class attributes during settling, after afterSwap.
  document.addEventListener('htmx:afterSettle', initializeDiff);
  document.addEventListener('htmx:beforeSwap', (event) => {
    if (event.detail.xhr.status >= 400 && event.detail.xhr.status < 500 && event.detail.xhr.spequiGeneration === undefined) {
      event.detail.shouldSwap = true;
      event.detail.isError = false;
    }
  });
  document.addEventListener('htmx:sendError', () => toast('Could not reach the viewer. Check that the local server is running.'));
  document.addEventListener('workspace-updated', (event) => {
    pendingRefresh = true;
    if (event.detail?.force) refreshWorkspace(true);
    else refresh();
  });
  document.addEventListener('focusout', () => {
    if (pendingRefresh) setTimeout(refresh, 100);
  });
  // Dialogs hold refreshes back; closing one has to release the update it deferred.
  document.addEventListener(
    'close',
    (event) => {
      if (event.target.tagName === 'DIALOG' && pendingRefresh) setTimeout(refresh, 100);
    },
    true,
  );
  let navigationOpener;
  function setNavigation(open, opener) {
    if (open) navigationOpener = opener || document.querySelector('.mobile-menu');
    document.getElementById('workspace')?.classList.toggle('navigation-open', open);
    document.querySelector('.mobile-menu')?.setAttribute('aria-expanded', String(open));
    if (!open) (navigationOpener?.isConnected ? navigationOpener : document.querySelector('.mobile-menu'))?.focus({ preventScroll: true });
  }
  function filterFiles() {
    const query = (document.getElementById('file-filter')?.value || '').toLowerCase();
    const links = [...document.querySelectorAll('[data-file-path]')];
    for (const link of links) link.hidden = !link.dataset.filePath.toLowerCase().includes(query);
    const empty = document.getElementById('file-filter-empty');
    if (empty) empty.hidden = !links.length || links.some((link) => !link.hidden);
  }
  function initializeDiff() {
    const workspace = document.getElementById('workspace');
    const toggle = document.getElementById('toggle-review-details'),
      panel = document.getElementById('review-details');
    if (toggle && panel) {
      reviewDetailsOpen ??= toggle.getAttribute('aria-expanded') === 'true';
      workspace?.classList.toggle('review-details-open', reviewDetailsOpen);
      toggle.setAttribute('aria-expanded', String(reviewDetailsOpen));
      if (toggle.classList.contains('details-icon-toggle')) {
        const label = `${reviewDetailsOpen ? 'Hide' : 'Show'} review details`;
        toggle.setAttribute('aria-label', label);
        toggle.setAttribute('title', label);
      }
      panel.hidden = !reviewDetailsOpen;
    } else workspace?.classList.remove('review-details-open');
    filterFiles();
  }
  document.addEventListener('input', (event) => {
    if (event.target.id === 'file-filter') {
      drafts['file-filter'] = event.target.value;
      filterFiles();
    }
  });
  document.addEventListener('click', (event) => {
    const filesButton = event.target.closest('[data-studio-files]');
    if (filesButton) {
      if (window.matchMedia?.('(max-width:760px)').matches) setNavigation(true, filesButton);
      document.querySelector('[data-preview-navigation]')?.scrollIntoView?.({ block: 'nearest' });
      const files = document.querySelector('.studio-changed-files');
      (
        document.getElementById('file-filter') ||
        files?.querySelector('[aria-current=page]') ||
        files?.querySelector('[data-file-path]') ||
        files
      )?.focus();
      return;
    }
    if (
      event.target.closest('#navigation [data-file-path]') &&
      document.getElementById('workspace')?.classList.contains('navigation-open')
    ) {
      setNavigation(false);
      return;
    }
    if (event.target.closest('[data-review-details]')) {
      reviewDetailsOpen = !reviewDetailsOpen;
      initializeDiff();
      return;
    }
    const jump = event.target.closest('[data-diff-jump]');
    if (jump) {
      const panel = document.querySelector('.diff-panel');
      const hunks = [...(panel?.querySelectorAll('[data-diff-hunk]') || [])];
      if (hunks.length) {
        const previous = Number(panel.dataset.hunkIndex ?? -1);
        const index =
          jump.dataset.diffJump === 'next'
            ? (previous + 1) % hunks.length
            : previous < 0
              ? hunks.length - 1
              : (previous - 1 + hunks.length) % hunks.length;
        panel.dataset.hunkIndex = index;
        hunks[index].scrollIntoView({ block: 'center', behavior: 'instant' });
        const position = panel.querySelector('.hunk-position');
        if (position) position.textContent = `Change ${index + 1} of ${hunks.length}`;
      }
      return;
    }
    const menu = event.target.closest('.mobile-menu');
    if (menu) {
      setNavigation(!document.getElementById('workspace').classList.contains('navigation-open'), menu);
      return;
    }
    if (event.target.closest('.navigation-close')) {
      setNavigation(false);
      return;
    }
    if (document.getElementById('workspace')?.classList.contains('navigation-open') && !event.target.closest('#navigation'))
      setNavigation(false);
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      setNavigation(true);
      document.getElementById('search')?.focus();
    }
    if (event.key === 'Escape' && document.getElementById('workspace')?.classList.contains('navigation-open')) setNavigation(false);
  });
  document.addEventListener('input', (event) => {
    if (event.target.closest('.source-preview-tools')) remember();
  });
  document.addEventListener('change', (event) => {
    if (event.target.closest('.source-preview-tools')) remember();
  });
  document.addEventListener(
    'submit',
    async (event) => {
      const form = event.target.closest('[data-source-action]');
      if (!form) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const change = form.querySelector('[name="change"]').value;
      if (sourcePending.has(change)) return;
      const kind = form.dataset.sourceAction,
        feedback = document.getElementById('source-preview-feedback');
      const files = [...document.querySelectorAll('.source-preview-tools input[name="files"]:checked')].map((input) => input.value);
      if (kind === 'model' && (!files.length || files.length > 12)) {
        feedback.textContent = 'Select between 1 and 12 source files for model context.';
        feedback.className = 'error-message';
        return;
      }
      remember();
      sourcePending.add(change);
      const buttons = [...document.querySelectorAll('[data-source-action] button')].map((button) => ({
        button,
        disabled: button.disabled,
      }));
      for (const { button } of buttons) button.disabled = true;
      form.setAttribute('aria-busy', 'true');
      feedback.className = '';
      feedback.textContent = kind === 'analyze' ? 'Scanning project files…' : 'Preparing proposed edits in a temporary copy…';
      let navigate = '';
      try {
        const payload = {
          change,
          ...(kind === 'patch' ? { patch: form.querySelector('[name="patch"]').value } : {}),
          ...(kind === 'model' ? { analysisId: form.querySelector('[name="analysisId"]').value, files } : {}),
        };
        const response = await fetch(form.getAttribute('action'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content,
          },
          body: JSON.stringify(payload),
        });
        const json = response.headers.get('content-type')?.includes('application/json');
        const result = json ? await response.json() : {};
        if (response.status === 403) throw new Error(result.error || 'Your workspace session expired. Reload the page and retry.');
        if (!response.ok || !json)
          throw new Error(result.error || 'The viewer returned an unexpected response. Reload the page and retry.');
        if (result.url) {
          navigate = result.url;
          if (kind === 'patch') sourceDrafts.delete(change);
        } else {
          feedback.className = 'success-message';
          feedback.textContent = `${result.analysis.candidates.length} matching ${result.analysis.candidates.length === 1 ? 'file' : 'files'} found · ${result.analysis.coverage.scanned} scanned.`;
          sourceMessages.set(change, { text: feedback.textContent });
          pendingRefresh = true;
        }
      } catch (error) {
        feedback.className = 'error-message';
        feedback.textContent = error.message || 'Could not reach the viewer. Retry when it is running.';
        sourceMessages.set(change, { text: feedback.textContent, error: true });
      } finally {
        sourcePending.delete(change);
        form.removeAttribute('aria-busy');
        for (const { button, disabled } of buttons) button.disabled = disabled;
        if (navigate && form.isConnected) location.assign(navigate);
        else if (navigate) toast('The proposed file preview is ready on Files.');
        else if (pendingRefresh) {
          if (window.htmx) refresh();
          else location.reload();
        }
      }
    },
    true,
  );
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target.closest('[data-apply-form]');
      if (form && applyingRequest) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!form || form.dataset.confirmed) {
        if (form) delete form.dataset.confirmed;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const dialog = document.getElementById('apply-dialog');
      dialog.returnValue = '';
      dialog.showModal();
      const action = form.getAttribute('hx-post');
      dialog.addEventListener(
        'close',
        () => {
          if (dialog.returnValue !== 'confirm') return;
          const current = [...document.querySelectorAll('[data-apply-form]')].find((item) => item.getAttribute('hx-post') === action);
          if (current && !current.querySelector('button').disabled) {
            current.dataset.confirmed = 'true';
            current.requestSubmit();
          }
        },
        { once: true },
      );
    },
    true,
  );
  let retry = 1000,
    hasConnected = false;
  let agentRequest;
  async function updateAgent() {
    if (agentRequest) return agentRequest;
    agentRequest = (async () => {
      try {
        const response = await fetch('/api/agent-status', { signal: globalThis.AbortSignal?.timeout?.(10000) });
        if (!response.ok) return null;
        const agent = await response.json();
        document.dispatchEvent(new window.CustomEvent('agent-status', { detail: agent }));
        const node = document.querySelector('.agent-state');
        if (node) {
          node.classList.toggle('online', agent.connected);
          node.querySelector('span').textContent = agent.connected ? agent.agent || 'Agent attached' : 'Waiting for your agent';
        }

        for (const form of document.querySelectorAll('[data-studio-stalled-action]'))
          form.hidden =
            agent.queue?.active?.id === form.dataset.requestOwner ? Boolean(agent.queue.active.ownerConnected) : Boolean(agent.connected);
        for (const caption of document.querySelectorAll('[data-lifecycle-agent-caption]'))
          (caption.querySelector('[data-lifecycle-agent-state]') || caption).textContent = agent.connected
            ? 'Agent connected'
            : 'Waiting for your agent';
        return agent;
      } catch {
        return null;
      }
    })();
    try {
      return await agentRequest;
    } finally {
      agentRequest = null;
    }
  }
  window.spequiRefreshAgent = updateAgent;
  function connect() {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
    let heard = Date.now();
    // A socket left open across a server restart can stay half-open and silently stop delivering updates.
    const watchdog = setInterval(() => {
      if (Date.now() - heard > 45000) socket.close();
    }, 15000);
    socket.addEventListener('open', () => {
      retry = 1000;
      if (hasConnected) {
        pendingRefresh = true;
        refresh();
      }
      hasConnected = true;
    });
    socket.addEventListener('message', (event) => {
      heard = Date.now();
      try {
        const message = JSON.parse(event.data);
        const workspace = document.getElementById('workspace');
        const requestChange = document.getElementById('studio')?.dataset.requestChange || '';
        if (
          message.type === 'changed' &&
          (!message.change || message.change === workspace?.dataset.change || message.change === requestChange)
        )
          refresh();
        if (message.type === 'requests') {
          document.dispatchEvent(new window.CustomEvent('requests-updated'));
          reconcile(message.states);
        }
        if (message.type === 'readiness' && message.change === document.getElementById('workspace')?.dataset.change) refresh();
        if (['agent', 'heartbeat', 'connected', 'permission'].includes(message.type)) updateAgent();
      } catch {}
    });
    socket.addEventListener('close', () => {
      clearInterval(watchdog);
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 15000);
    });
    socket.addEventListener('error', () => socket.close());
  }
  function loadHTMX() {
    const script = document.createElement('script');
    script.src = '/vendor/htmx.js';
    script.addEventListener('load', () => {
      window.htmx.config.defaultSettleDelay = 0;
      window.htmx.config.attributesToSettle = [];
      if (pendingRefresh) refresh();
    });
    script.addEventListener('error', () => toast('HTMX could not load. Reload the viewer to retry.'));
    document.head.append(script);
  }
  initializeDiff();
  // Dynamically loading HTMX between DOMContentLoaded and load can miss its ready callback.
  if (document.readyState === 'complete') loadHTMX();
  else window.addEventListener('load', loadHTMX, { once: true });
  connect();
  // The generation card reads the agent's working copy when the server renders it, so keep it fresh while it is on screen.
  setInterval(() => {
    if (document.hidden || !document.querySelector('.gen')) return;
    refresh();
  }, 5000);
})();

(() => {
  let dialog;
  const preview = (source, alt) => {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'image-preview';
      dialog.setAttribute('aria-label', 'Image preview');
      dialog.innerHTML =
        '<button type="button" class="icon-button image-preview-close" aria-label="Close image preview"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button><img alt="">';
      document.body.append(dialog);
      dialog.querySelector('img').addEventListener('click', () => dialog.close());
      dialog.querySelector('.image-preview-close').addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    }
    const image = dialog.querySelector('img');
    image.src = source;
    image.alt = alt;
    dialog.showModal();
    dialog.querySelector('.image-preview-close').focus();
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-image-preview]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    preview(link.href, link.querySelector('img')?.alt || '');
  });
})();

(() => {
  const panel = document.getElementById('privacy-settings');
  if (!panel) return;
  const form = panel.querySelector('[data-consent-form]');
  const marker = () => {
    const update = panel.dataset.updateAvailable === 'true',
      pending = panel.dataset.consentPending === 'true';
    const toggle = document.querySelector('[data-privacy-toggle]'),
      dot = document.querySelector('[data-privacy-dot]');
    if (dot) dot.hidden = !update && !pending;
    const label = update ? 'Settings — Spequi update is ready' : pending ? 'Settings — choose a usage preference' : 'Settings';
    toggle?.setAttribute('aria-label', label);
    toggle?.setAttribute('title', label);
  };
  marker();
  if (panel.dataset.consentPending === 'true') {
    document.getElementById('settings-sharing').open = true;
    document.getElementById('workspace-settings').showPopover?.();
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.hasAttribute('aria-busy')) return;
    const feedback = form.querySelector('[data-consent-feedback]'),
      button = form.querySelector('[type=submit]');
    form.setAttribute('aria-busy', 'true');
    button.disabled = true;
    feedback.textContent = '';
    try {
      const response = await fetch('/api/privacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name=csrf-token]').content },
        body: JSON.stringify({ choice: new FormData(form).get('choice') }),
      });
      if (!response.ok) throw new Error('Could not save your preference. Reload the viewer and retry.');
      const saved = await response.json();
      panel.dataset.consentPending = 'false';
      marker();
      feedback.textContent = saved.choice === 'off' ? 'Saved. No usage events will be sent.' : 'Saved for this project.';
      document.dispatchEvent(new CustomEvent('spequi-toast', { detail: { message: feedback.textContent } }));
      document.getElementById('workspace-settings').hidePopover?.();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      form.removeAttribute('aria-busy');
      button.disabled = false;
    }
  });
})();

(() => {
  const pill = document.querySelector('[data-update-pill]'),
    dot = document.querySelector('[data-privacy-dot]');
  const dialog = document.getElementById('update-dialog'),
    toast = document.getElementById('update-toast');
  const note = document.querySelector('[data-update-note]'),
    toggle = document.querySelector('[data-privacy-toggle]');
  if (!dialog) return;
  const part = (name) => dialog.querySelector(`[data-update-${name}]`);
  const eyebrow = part('eyebrow'),
    title = part('title'),
    sub = part('sub'),
    notes = part('notes'),
    mute = part('mute'),
    muteInput = part('mute-input');
  const read = (key) => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  };
  const write = (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {}
  };
  const MUTE = 'spequi-update-muted',
    SEEN = 'spequi-update-seen';
  let status = null;

  // The settings dot also flags a pending usage-sharing choice, kept on #privacy-settings.
  function marker() {
    const ready = Boolean(status?.pending),
      privacy = document.getElementById('privacy-settings');
    if (privacy) privacy.dataset.updateAvailable = String(ready);
    const pending = privacy?.dataset.consentPending === 'true';
    if (dot) dot.hidden = !ready && !pending;
    const label = ready
      ? `Settings — Spequi ${status.pending.version} is ready`
      : pending
        ? 'Settings — choose a usage preference'
        : 'Settings';
    toggle?.setAttribute('aria-label', label);
    toggle?.setAttribute('title', label);
  }

  function render(releases) {
    notes.replaceChildren();
    releases.forEach((release, index) => {
      const bullets = release.bullets || [],
        older = index > 0;
      const section = document.createElement(older ? 'details' : 'section');
      section.className = older ? 'update-release update-release-old' : 'update-release';
      if (releases.length > 1) {
        const head = document.createElement(older ? 'summary' : 'p');
        head.className = 'update-release-head';
        const version = document.createElement('code');
        version.textContent = release.version;
        head.append(version);
        if (release.date) {
          const when = document.createElement('span');
          when.textContent = release.date;
          head.append(when);
        }
        if (older) {
          const count = document.createElement('span');
          count.className = 'update-release-count';
          count.textContent = `${bullets.length} ${bullets.length === 1 ? 'change' : 'changes'}`;
          head.append(count);
        }
        section.append(head);
      }
      if (release.summary) {
        const lead = document.createElement('p');
        lead.className = 'update-release-summary';
        lead.textContent = release.summary;
        section.append(lead);
      }
      const list = document.createElement('ul');
      for (const bullet of bullets) {
        const item = document.createElement('li');
        item.textContent = bullet;
        list.append(item);
      }
      section.append(list);
      notes.append(section);
    });
    if (!releases.length) {
      const empty = document.createElement('p');
      empty.className = 'update-empty';
      empty.textContent = 'Release notes for this version are not listed in the shipped changelog.';
      notes.append(empty);
    }
  }

  function open(after) {
    const info = status;
    if (!info || (after ? !info.activated : !info.pending)) return;
    eyebrow.textContent = after
      ? `Updated ${info.activated.from} → ${info.activated.to}`
      : `New in ${info.pending.version} · not installed yet`;
    title.textContent = after ? 'What changed in Spequi' : "What's coming in Spequi";
    sub.textContent = after
      ? `You are running ${info.activated.to} now.`
      : `Applies automatically on the next start. You are still on ${info.current}.`;
    render(after ? info.activated.notes : info.pending.notes);
    mute.hidden = !after;
    muteInput.checked = read(MUTE) === 'yes';
    dialog.showModal();
  }

  function hideToast() {
    clearTimeout(toast.hideTimer);
    toast.classList.remove('visible');
    toast.hidden = true;
  }
  function showToast(applied) {
    toast.querySelector('[data-update-toast-text]').textContent = `Running ${applied.to} · updated from ${applied.from}`;
    toast.hidden = false;
    toast.classList.add('visible');
    clearTimeout(toast.hideTimer);
    toast.hideTimer = setTimeout(hideToast, 20000);
  }

  function apply(info) {
    status = info;
    marker();
    if (pill) {
      pill.hidden = !info.pending;
      if (info.pending) {
        pill.querySelector('[data-update-pill-version]').textContent = info.pending.version;
        pill.setAttribute('aria-label', `Spequi ${info.pending.version} is ready. Show what changed.`);
        pill.title = `Spequi ${info.pending.version} applies on the next start`;
      }
    }
    if (note) {
      if (info.pending) note.textContent = `Spequi ${info.pending.version} ready · applies on next start`;
      else if (info.development) note.textContent = `Spequi ${info.current}`;
      else if (info.unavailable) note.textContent = '';
      else if (info.available) note.textContent = `Downloading Spequi ${info.latest}…`;
      else note.textContent = `Spequi ${info.current} · Up to date`;
      note.hidden = !note.textContent;
    }
    if (info.activated && read(MUTE) !== 'yes' && read(SEEN) !== info.activated.to) {
      write(SEEN, info.activated.to);
      showToast(info.activated);
    }
  }

  function load(attempts) {
    void fetch('/api/update-status')
      .then((response) => (response.ok ? response.json() : null))
      .then((info) => {
        if (!info) return;
        apply(info);
        if (attempts > 0 && info.available && !info.pending && !info.development) setTimeout(() => load(attempts - 1), 6000);
      })
      .catch(() => {});
  }
  load(10);

  pill?.addEventListener('click', () => open(false));
  toast?.querySelector('[data-update-toast-open]')?.addEventListener('click', () => {
    hideToast();
    open(true);
  });
  toast?.querySelector('[data-update-toast-close]')?.addEventListener('click', hideToast);
  muteInput?.addEventListener('change', () => write(MUTE, muteInput.checked ? 'yes' : 'no'));
})();

(() => {
  const panel = document.getElementById('privacy-settings');
  if (!panel) return;
  const form = panel.querySelector('[data-consent-form]');
  const feedback = form?.querySelector('[data-consent-feedback]');
  const button = form?.querySelector('[type=submit]');
  if (!form || !feedback || !button) return;
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.hasAttribute('aria-busy')) return;
    form.setAttribute('aria-busy', 'true');
    button.disabled = true;
    feedback.textContent = '';
    try {
      const response = await fetch('/api/privacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ choice: new FormData(form).get('choice') }),
      });
      if (!response.ok) throw new Error('Could not save your preference. Reload the viewer and retry.');
      const saved = await response.json();
      feedback.textContent = saved.choice === 'off' ? 'Saved. No usage events will be sent.' : 'Saved for this project.';
      document.dispatchEvent(new CustomEvent('spequi-toast', { detail: { message: feedback.textContent } }));
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      form.removeAttribute('aria-busy');
      button.disabled = false;
    }
  });
})();

(() => {
  const dialog = document.getElementById('draft-leave-dialog'),
    note = document.getElementById('draft-leave-note');
  if (!dialog || !note) return;
  const sentences = {
    queued: 'is queued for your agent and keeps its place while you are away.',
    running: 'is still being written by your agent, which keeps running while you are away.',
    'awaiting-input': 'is waiting for your answer and stays paused until you reply.',
  };
  const samePlace = (href) => {
    const here = new URL(location.href),
      next = new URL(href, location.href);
    return ['change', 'draft', 'creation'].every((key) => (next.searchParams.get(key) || '') === (here.searchParams.get(key) || ''));
  };
  let approved = null;
  document.addEventListener(
    'click',
    (event) => {
      if (approved || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('#workspace a[hx-get]') || null;
      if (!link) return;
      const workspace = document.getElementById('workspace'),
        stage = workspace?.dataset.draftBusy;
      if (!stage || samePlace(link.getAttribute('href') || '')) return;
      const busyChange = workspace.dataset.draftBusyChange || '';
      const explanation =
        stage === 'commit'
          ? `Spequi is preparing the commit message${busyChange ? ` for ${busyChange}` : ' for these spec files'}. The request keeps running while you are away.`
          : sentences[workspace.dataset.draftBusyStatus]
            ? `${busyChange && busyChange !== (workspace.dataset.change || '') ? `The plan for ${busyChange}` : 'This spec'} ${sentences[workspace.dataset.draftBusyStatus]} Reopen it from Drafts.`
            : '';
      if (!explanation) return;
      event.preventDefault();
      approved = link;
      note.textContent = explanation;
      dialog.returnValue = '';
      dialog.showModal();
    },
    true,
  );
  dialog.addEventListener('close', () => {
    const link = approved;
    approved = null;
    if (dialog.returnValue !== 'confirm' || !link) return;
    approved = link;
    link.click();
    approved = null;
  });
})();

(() => {
  const reveal = (event, show) => {
    const tag = event.target.closest?.('.branch-tag') || null;
    const tip = tag?.parentElement?.querySelector('.branch-full');
    if (!tip) return;
    if (!show) {
      tip.classList.remove('visible');
      return;
    }
    const label = tag.querySelector('span');
    if (!label || label.scrollWidth <= label.clientWidth) {
      tip.classList.remove('visible');
      return;
    }
    const box = tag.getBoundingClientRect();
    tip.classList.add('visible');
    tip.style.top = `${Math.round(box.top + box.height / 2)}px`;
    const width = tip.getBoundingClientRect().width;
    tip.style.left = `${Math.round(Math.max(8, Math.min(box.right + 10, window.innerWidth - width - 12)))}px`;
  };
  document.addEventListener('pointerover', (event) => reveal(event, true));
  document.addEventListener('focusin', (event) => reveal(event, true));
  document.addEventListener('pointerout', (event) => reveal(event, false));
  document.addEventListener('focusout', (event) => reveal(event, false));
  document.addEventListener(
    'scroll',
    () => document.querySelectorAll('.branch-full.visible').forEach((tip) => tip.classList.remove('visible')),
    true,
  );
})();

(() => {
  const dialog = document.getElementById('feedback-dialog');
  if (!dialog) return;
  const form = dialog.querySelector('[data-feedback-form]');
  const message = dialog.querySelector('textarea[name=message]');
  const email = dialog.querySelector('input[name=email]');
  const send = dialog.querySelector('[data-feedback-send]');
  const status = dialog.querySelector('[data-feedback-message]');
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
  const syncSend = () => {
    send.disabled = !message.value.trim();
  };
  const emailField = email.closest('.feedback-email');
  const syncEmail = () => emailField?.classList.toggle('custom-domain', email.value.includes('@'));
  message.addEventListener('input', syncSend);
  email.addEventListener('input', syncEmail);
  const clearStatus = () => {
    status.textContent = '';
    status.classList.remove('feedback-note-error');
  };
  let opener = null;
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('[data-feedback-open]') || null;
    if (!trigger) return;
    event.preventDefault();
    opener = trigger.closest('.community');
    clearStatus();
    dialog.showModal();
    message.focus();
  });
  dialog.querySelector('[data-feedback-cancel]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    clearStatus();
    send.disabled = true;
    send.textContent = 'Sending…';
    try {
      const type = form.querySelector('input[name=feedback-type]:checked')?.value || 'idea';
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ type, message: message.value, email: email.value }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not send feedback. Try again later.');
      form.reset();
      dialog.close();
      if (opener) {
        opener.classList.add('feedback-sent');
        const release = () => opener.classList.remove('feedback-sent');
        opener.addEventListener('pointerenter', release, { once: true });
        opener.addEventListener('focusout', release, { once: true });
      }
      document.dispatchEvent(new CustomEvent('spequi-toast', { detail: { message: 'Thanks — feedback sent.' } }));
    } catch (error) {
      status.textContent = error.message || 'Could not send feedback. Try again later.';
      status.classList.add('feedback-note-error');
    } finally {
      send.textContent = 'Send';
      syncSend();
      syncEmail();
    }
  });
})();
