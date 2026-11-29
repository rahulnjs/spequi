(() => {
  const host = document.createElement('section');
  host.id = 'permission-requests';
  host.hidden = true;
  host.setAttribute('aria-label', 'Permission requests');
  host.setAttribute('aria-live', 'polite');
  document.body.append(host);
  const cards = new Map();
  let asking = 0;
  // A count in the tab title shows that something is waiting while you work elsewhere.
  function badge() {
    if (typeof document.title !== 'string') return;
    const waiting = cards.size + asking,
      title = document.title.replace(/^\(\d+\) /, '');
    document.title = waiting ? `(${waiting}) ${title}` : title;
  }
  document.addEventListener('agent-status', (event) => {
    asking = event.detail?.queue?.active?.status === 'awaiting-input' ? 1 : 0;
    badge();
  });
  document.addEventListener('htmx:afterSwap', badge);
  let latest = 0;
  const confirm = document.createElement('dialog');
  confirm.setAttribute('aria-labelledby', 'auto-allow-title');
  confirm.setAttribute('aria-describedby', 'auto-allow-description');
  confirm.innerHTML =
    '<form method="dialog"><h2 id="auto-allow-title">Auto-allow for 5 minutes?</h2><p id="auto-allow-description">Every permission request from the attached agent, including waiting ones, will be approved without asking. This includes commands that delete or overwrite files. It ends after 5 minutes or when you close every Spequi tab.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Cancel</button><button value="confirm" class="button primary">Auto-allow</button></div></form>';
  document.body.append(confirm);
  async function post(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': document.querySelector('meta[name=csrf-token]').content,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    await refresh();
  }
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function card(item) {
    const node = element('article', '', 'permission-card');
    const input = item.input || {};
    // The whole input is shown: nothing may be approved unseen.
    const detail =
      typeof input.command === 'string'
        ? `${input.command}${input.directory ? `\n# in ${input.directory}` : ''}`
        : JSON.stringify(input, null, 2);
    const code = element('pre', detail);
    code.tabIndex = 0;
    const actions = element('div', '', 'permission-actions'),
      error = element('p', '', 'error-message');
    for (const [decision, label, style] of [
      ['deny', 'Deny', ''],
      ['always', 'Always allow', ''],
      ['allow', 'Allow once', 'primary'],
    ]) {
      const button = element('button', label, `button ${style}`);
      button.type = 'button';
      if (decision === 'always') button.title = 'Spequi will allow this exact command or file again without asking';
      button.addEventListener('click', async () => {
        const buttons = actions.querySelectorAll('button');
        for (const other of buttons) other.disabled = true;
        try {
          await post(`/api/permissions/${item.id}`, { decision });
        } catch (failure) {
          error.textContent = failure.message;
          for (const other of buttons) other.disabled = false;
        }
      });
      actions.append(button);
    }
    node.append(element('strong', `${item.agent} asks to use ${item.tool}`));
    if (input.description) node.append(element('p', String(input.description)));
    const auto = element('label', '', 'permission-auto'),
      checkbox = element('input');
    checkbox.type = 'checkbox';
    auto.append(checkbox, element('span', 'Auto-allow for next 5 minutes'));
    checkbox.addEventListener('change', () => {
      if (!checkbox.checked) return;
      confirm.returnValue = '';
      confirm.showModal();
      confirm.addEventListener(
        'close',
        async () => {
          if (confirm.returnValue !== 'confirm') {
            checkbox.checked = false;
            return;
          }
          try {
            await post('/api/permissions/auto', {});
          } catch (failure) {
            error.textContent = failure.message;
            checkbox.checked = false;
          }
        },
        { once: true },
      );
    });
    node.append(code, auto, actions, error);
    return node;
  }
  async function refresh() {
    const request = ++latest;
    try {
      const response = await fetch('/api/permissions');
      if (!response.ok) return;
      const { items } = await response.json();
      if (request !== latest) return;
      const ids = new Set(items.map((item) => item.id));
      for (const [id, node] of cards)
        if (!ids.has(id)) {
          node.remove();
          cards.delete(id);
        }
      for (const item of items) {
        if (cards.has(item.id)) continue;
        const node = card(item);
        cards.set(item.id, node);
        host.append(node);
        if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
          try {
            const notice = new Notification('Spequi', { body: `${item.agent} needs permission to use ${item.tool}`, tag: item.id });
            notice.onclick = () => {
              window.focus();
              notice.close();
            };
          } catch {}
        }
      }
      host.hidden = !items.length;
      badge();
    } catch {}
  }
  document.addEventListener('permissions-updated', () => {
    void refresh();
  });
  refresh();
})();
