(() => {
  let current = null,
    opener = null,
    checking = false,
    lastApprovalKey = '';
  const panels = () => document.querySelectorAll('#agent-connections, #mcp-connections');
  function close() {
    for (const panel of panels()) panel.hidden = true;
    for (const button of document.querySelectorAll('[data-session-toggle]')) button.setAttribute('aria-expanded', 'false');
  }
  function positionMCP() {
    for (const panel of panels())
      if (!panel.hidden)
        window.spequiPositionDropdown?.(panel, document.querySelector(`[data-session-toggle][aria-controls="${panel.id}"]`));
  }
  function text(id, value) {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
    return node;
  }
  const boot = document.getElementById('boot-loader');
  let bootAgent = null,
    bootStage = 0,
    bootDone = false,
    bootStalled = false,
    bootTimer = null,
    bootApproval = null,
    bootApprovalKey = '',
    bootPausedAt = 0;
  let bootBegin = boot ? performance.now() : 0;
  let bootTickedAt = bootBegin;
  function bootApprovalPending() {
    return Boolean(boot && !bootDone && bootApproval?.status === 'pending');
  }
  function bootDetails() {
    if (!boot || !bootAgent) return;
    const info = bootAgent.mcps;
    if (bootStage > 2) {
      const node = boot.querySelector('[data-boot-detail="mcps"]');
      if (node)
        node.textContent =
          !info || info.supported === false
            ? 'Not reported'
            : info.connectedCount === null
              ? 'Unavailable'
              : `${info.connectedCount} connected`;
    }
    if (bootStage > 3) {
      const node = boot.querySelector('[data-boot-detail="agent"]');
      if (node) node.textContent = bootAgent.agent || 'Attached';
    }
  }
  function bootPaint() {
    if (!boot) return;
    for (const step of boot.querySelectorAll('[data-boot-step]')) {
      const index = Number(step.dataset.bootStep) - 1;
      step.dataset.bootState = index < bootStage ? 'done' : index === bootStage ? 'active' : 'pending';
    }
    bootDetails();
  }
  function bootApprovalPaint() {
    if (!boot) return;
    const approval = bootApproval,
      pending = approval?.status === 'pending';
    const key = pending ? approval.id : '';
    const appearing = key !== bootApprovalKey;
    boot.dataset.bootApproval = pending ? 'true' : 'false';
    const normal = boot.querySelector('[data-boot-default]'),
      view = boot.querySelector('[data-boot-approval-view]');
    if (normal) normal.hidden = pending;
    if (view) view.hidden = !pending;
    bootApprovalKey = key;
    if (!pending) return;
    const name = typeof bootAgent?.agent === 'string' && bootAgent.agent.trim() ? bootAgent.agent.trim() : 'Your agent';
    const agentName = boot.querySelector('[data-boot-approval-agent]');
    if (agentName) agentName.textContent = name;
    const tool = String(approval.tool || '').toLowerCase();
    const parts = Array.isArray(approval.parts) ? approval.parts.join('').trim() : '';
    const heading = boot.querySelector('[data-boot-approval-title]');
    if (heading)
      heading.textContent =
        /shell|command|terminal|bash|exec|powershell/.test(tool) || /^(run|execute)\b/i.test(parts)
          ? 'Run this command?'
          : 'Allow this request?';
    const command = boot.querySelector('[data-boot-approval-command]');
    const detail = approval.summary || approval.raw || approval.detail || '';
    if (command) {
      command.textContent = detail;
      command.hidden = !detail;
    }
    const timer = boot.querySelector('[data-boot-approval-timer]');
    const expiresAt = Number(approval.expiresAt);
    if (timer) {
      if (Number.isFinite(expiresAt) && expiresAt > 0) {
        timer.hidden = false;
        timer.dataset.expires = String(expiresAt);
      } else {
        timer.hidden = true;
        delete timer.dataset.expires;
      }
    }
    const resume = boot.querySelector('[data-boot-approval-resume]');
    if (resume) {
      const labels = [...boot.querySelectorAll('[data-boot-step]')]
        .slice(0, bootStage)
        .map((step) => step.querySelector('.boot-label')?.textContent.trim())
        .filter(Boolean);
      resume.hidden = !labels.length;
      resume.textContent = labels.length ? `${labels.join(' · ')} ${labels.length === 1 ? 'is' : 'are'} already done.` : '';
    }
    if (appearing) {
      for (const button of boot.querySelectorAll('[data-boot-approval-allow],[data-boot-approval-deny]')) button.disabled = false;
      const primary = boot.querySelector('[data-boot-approval-allow]');
      if (primary && (document.activeElement === document.body || !document.activeElement)) primary.focus({ preventScroll: true });
    }
    synchronizeTimer();
  }
  function bootReady(agent) {
    const bootedAt = Number(boot.dataset.bootedAt) || 0,
      at = Number(agent?.at),
      reported = Number(agent?.mcps?.reportedAt);
    const attached = Boolean(agent?.connected) && Number.isFinite(at) && at >= bootedAt;
    const reportedThisBoot = Number.isFinite(reported) && reported >= bootedAt;
    return [
      true,
      true,
      reportedThisBoot || attached,
      attached,
      attached && ['live', 'working', 'waiting', 'blocked', 'paused'].includes(agent.status),
    ];
  }
  function bootFinish() {
    if (!boot || bootDone) return;
    bootDone = true;
    clearInterval(bootTimer);
    document.documentElement.dataset.boot = 'dissolved';
    setTimeout(() => {
      boot.hidden = true;
    }, 460);
  }
  function bootUpdate(agent) {
    if (!boot || bootDone) return;
    bootAgent = agent;
    const approval = agent.approval?.status === 'pending' ? agent.approval : null;
    if (approval && !bootApproval) bootPausedAt = performance.now();
    if (!approval && bootApproval && bootPausedAt) {
      bootBegin += performance.now() - bootPausedAt;
      bootPausedAt = 0;
    }
    bootApproval = approval;
    bootApprovalPaint();
    bootDetails();
  }
  function bootTick() {
    if (!boot || bootDone) return;
    if (bootApprovalPending()) return;
    const now = performance.now();
    if (bootStage < 5 && bootReady(bootAgent)[bootStage] && now - bootTickedAt >= 500) {
      bootStage += 1;
      bootTickedAt = now;
      bootPaint();
    }
    if (bootStage === 5) return bootFinish();
    if (!bootStalled && now - bootBegin >= 20000) {
      bootStalled = true;
      boot.dataset.bootStalled = 'true';
      boot.querySelector('[data-boot-stall]')?.removeAttribute('hidden');
    }
  }
  if (boot) {
    bootPaint();
    boot.addEventListener('click', (event) => {
      if (event.target.closest('[data-boot-skip]')) bootFinish();
    });
    bootTimer = setInterval(bootTick, 120);
  }
  function lastSeen(at) {
    const age = Math.max(0, Date.now() - at);
    if (age < 15000) return 'Just now';
    if (age < 60000) return `${Math.floor(age / 1000)} seconds ago`;
    if (age < 3600000) {
      const minutes = Math.floor(age / 60000);
      return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    }
    if (age < 86400000) {
      const hours = Math.floor(age / 3600000);
      return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    }
    return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function render(agent) {
    if (current?.observedAt && agent.observedAt && agent.observedAt < current.observedAt) return;
    bootUpdate(agent);
    if (current && (current.status !== agent.status || current.connected !== agent.connected || current.agent !== agent.agent)) {
      const result = document.querySelector('[data-session-check-result]');
      if (result) result.textContent = '';
    }
    current = agent;
    const labels = {
      live: 'Agent ready',
      connected: 'Agent connected',
      blocked: 'Queue blocked',
      working: 'Agent working',
      waiting: 'Awaiting your answer',
      paused: 'No recent activity',
      unresponsive: 'No recent update',
      unattached: 'No agent connected',
      unavailable: 'Status unavailable',
    };
    const running = agent.queue?.active?.status === 'running';
    const waiting = agent.queue?.active?.status === 'awaiting-input';
    const label = waiting
      ? 'Answer needed'
      : (running && agent.status === 'unresponsive' ? 'Request in progress' : labels[agent.status]) || 'Status unavailable';
    const indicator = document.getElementById('agent-indicator');
    const nameLabel = typeof agent.agent === 'string' ? agent.agent.trim() : '';
    const stateLabel = waiting
      ? 'Answer needed'
      : {
          live: 'Ready',
          connected: 'Connected',
          blocked: 'Queue blocked',
          working: 'Working',
          waiting: 'Answer needed',
          paused: 'No recent activity',
        }[agent.status];
    for (const node of document.querySelectorAll('[data-session-label]'))
      node.textContent = indicator?.contains(node) && agent.connected && nameLabel && stateLabel ? `${nameLabel} · ${stateLabel}` : label;
    indicator?.classList.toggle('session-online', Boolean(agent.connected));
    if (indicator) indicator.dataset.sessionState = waiting ? 'waiting' : agent.status;
    const heartbeatStopped = agent.status === 'unresponsive';
    const hint =
      agent.status === 'paused'
        ? 'No progress was reported recently. A long command such as openspec can run for minutes without a word.'
        : heartbeatStopped
          ? 'Longer requests can take a few minutes. The result will appear here when ready. Check your CLI for permissions or other actions waiting for you.'
          : agent.at
            ? `${agent.agent || 'Agent'} · Last heartbeat ${new Date(agent.at).toLocaleTimeString()}`
            : 'Attach the spequi skill in your coding agent';
    indicator?.setAttribute('title', hint);
    indicator?.setAttribute('aria-description', heartbeatStopped ? hint : 'Open agent status and recovery details.');
    const status = agent.status || 'unavailable';
    const displayStatus = waiting ? 'waiting' : status;
    const badge = text(
      'session-state',
      {
        live: 'Ready',
        connected: 'Connected',
        blocked: 'Blocked',
        working: 'Working',
        waiting: 'Answer needed',
        paused: 'Quiet',
        unresponsive: running ? 'In progress' : 'No recent update',
        unattached: 'Not attached',
        unavailable: 'Unknown',
      }[displayStatus] || 'Unknown',
    );
    if (badge) badge.dataset.state = displayStatus;
    text('session-agent-name', nameLabel || 'Spequi Agent');
    text(
      'session-agent-caption',
      {
        live: 'Listening for your next request',
        connected: 'Not listening for new requests',
        blocked: 'A request needs attention',
        working: 'Processing your request',
        waiting: 'Waiting for your answer',
        paused: 'No progress reported recently',
        unresponsive: running ? 'Request in progress; check your CLI if it pauses' : 'No recent agent heartbeat',
        unattached: 'No coding session connected',
        unavailable: 'Connection status unavailable',
      }[status] || 'Connection status unavailable',
    );
    const timestamp = Number(agent.at),
      validTime = Number.isFinite(timestamp) && timestamp > 0 && !Number.isNaN(new Date(timestamp).getTime());
    const seen = text('session-last-seen', validTime ? lastSeen(timestamp) : 'Not yet');
    if (seen) {
      seen.title = validTime ? new Date(timestamp).toLocaleString() : 'No activity reported';
      if (validTime) seen.setAttribute('datetime', new Date(timestamp).toISOString());
      else seen.removeAttribute('datetime');
    }
    const info = agent.mcps || { supported: null, stale: true, connections: [], connectedCount: null };
    const count = document.getElementById('mcp-count');
    if (count)
      count.textContent = info.connectedCount === null ? 'MCPs' : `${info.connectedCount} MCP${info.connectedCount === 1 ? '' : 's'}`;
    const mcpButton = document.querySelector('.session-mcp-button');
    mcpButton?.setAttribute(
      'aria-label',
      info.connectedCount === null
        ? 'MCP connections: status not reported'
        : `${info.connectedCount} connected MCP${info.connectedCount === 1 ? '' : 's'}`,
    );
    const summary = document.getElementById('mcp-report-summary');
    const connections = info.connections || [],
      hasConnections = connections.length > 0;
    const mcpState = text(
      'mcp-panel-state',
      hasConnections
        ? info.stale
          ? 'Last report'
          : `${info.connectedCount ?? 0} connected`
        : info.supported === true && !info.stale
          ? 'None reported'
          : 'Unavailable',
    );
    if (mcpState) mcpState.dataset.state = !info.stale && info.connectedCount > 0 ? 'connected' : 'unknown';
    if (summary) {
      summary.hidden = !hasConnections;
      summary.textContent = info.stale ? 'Last reported connections. Live status is unknown.' : `Shared by ${nameLabel || 'Spequi Agent'}.`;
    }
    const mcpEmpty = document.querySelector('[data-mcp-empty]');
    if (mcpEmpty) mcpEmpty.hidden = hasConnections;
    text(
      'mcp-empty-title',
      agent.status === 'unavailable'
        ? 'Couldn’t refresh connections'
        : info.supported === false
          ? 'Connection details unavailable'
          : info.supported === true && !info.stale
            ? 'No MCP connections reported'
            : 'Waiting for connection details',
    );
    text(
      'mcp-empty-description',
      agent.status === 'unavailable'
        ? 'Check the local server and try again.'
        : info.supported === false
          ? 'This session can’t report its MCP connection status.'
          : info.supported === true && !info.stale
            ? 'Your agent reported no MCP connections.'
            : 'Your agent hasn’t shared current connection details yet.',
    );
    const list = document.getElementById('session-mcps');
    if (list) {
      list.replaceChildren();
      for (const connection of connections) {
        const item = document.createElement('li'),
          icon = document.createElement('span'),
          title = document.createElement('span'),
          status = document.createElement('small');
        icon.className = 'mcp-service-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML =
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M6 9v6a3 3 0 0 0 3 3h6M9 6h6a3 3 0 0 1 3 3v6"/></svg>';
        title.className = 'mcp-service-name';
        title.textContent = connection.name;
        const statusLabel =
          { connected: 'Connected', disconnected: 'Disconnected', unavailable: 'Unavailable', unknown: 'Unknown' }[connection.status] ||
          'Unknown';
        status.textContent = `${info.stale ? 'Last: ' : ''}${statusLabel}`;
        status.className = 'mcp-service-state';
        status.dataset.state = info.stale ? 'unknown' : connection.status;
        item.append(icon, title, status);
        list.append(item);
      }
    }
    const queue = agent.queue,
      active = status !== 'unavailable' ? queue?.active : null;
    const stalled = active?.status === 'running' && !active.ownerConnected;
    text('session-queue-state', status === 'unavailable' || !queue ? 'Unknown' : queue.queued ? `${queue.queued} waiting` : 'Empty');
    const request = document.querySelector('[data-session-current]');
    if (request) request.hidden = !active;
    text('session-current-change', active?.change || 'Project question');
    text(
      'session-current-state',
      status === 'paused'
        ? 'No recent activity'
        : active?.status === 'awaiting-input'
          ? 'Answer needed'
          : stalled
            ? 'In progress · check CLI'
            : active?.preparing
              ? 'Preparing'
              : 'Working',
    );
    text(
      'session-current-hint',
      status === 'paused'
        ? 'No progress was reported recently. A long command may still be running; check your terminal only if it stays quiet.'
        : active?.status === 'awaiting-input'
          ? active.question
            ? 'Answer below to continue this request.'
            : 'The saved question is unavailable. Open the request, or cancel it to free the queue.'
          : stalled
            ? 'This can take a few minutes. Results appear here when ready. Check your CLI for permissions or other actions waiting for you.'
            : active?.origin
              ? 'A local preview is running. Follow progress in Requests.'
              : 'Follow progress in Requests.',
    );
    const questionHost = document.getElementById('session-question');
    const question = active?.question;
    if (questionHost) {
      questionHost.hidden = !question || !waiting;
      const key = question ? `${active.id}:${question.id}` : '';
      if (key !== questionHost.dataset.questionKey) {
        questionHost.dataset.questionKey = key;
        questionHost.replaceChildren();
        if (question && waiting) questionHost.append(window.spequiQuestionForm(active, question, 'agent'));
      }
    }
    const questionDialog = document.getElementById('question-dialog');
    if (questionDialog) {
      if (!questionDialog.dataset.cancelBound) {
        questionDialog.dataset.cancelBound = 'true';
        questionDialog.addEventListener('cancel', (event) => event.preventDefault());
      }
      const answerKey = question && waiting ? `${active.id}:${question.id}` : '';
      if (answerKey !== questionDialog.dataset.questionKey) {
        questionDialog.dataset.questionKey = answerKey;
        delete questionDialog.dataset.dismissed;
        questionDialog.replaceChildren();
        if (answerKey) questionDialog.append(window.spequiStudioQuestionForm(active, question));
        else if (questionDialog.open) questionDialog.close();
      }
      if (answerKey && !questionDialog.open && questionDialog.dataset.dismissed !== 'true' && questionDialog.showModal)
        questionDialog.showModal();
      if (!questionDialog.dataset.questionCloseBound) {
        questionDialog.dataset.questionCloseBound = 'true';
        questionDialog.addEventListener('close', () => {
          questionDialog.dataset.dismissed = 'true';
        });
      }
    }
    const cancel = document.getElementById('session-cancel-request');
    if (cancel) {
      cancel.hidden = !waiting;
      if (waiting) cancel.setAttribute('action', `/api/jobs/${encodeURIComponent(active.id)}/cancel`);
    }
    const needsHelp =
      !agent.connected || status === 'blocked' || status === 'paused' || (status === 'connected' && !active && !agent.ready);
    const recovery = document.getElementById('session-recovery');
    if (recovery) recovery.hidden = !needsHelp;
    text(
      'session-recovery-message',
      waiting && !active?.ownerConnected
        ? 'Your reply will be saved. Resume the same coding session to continue, or cancel this request to free the queue.'
        : status === 'unavailable'
          ? 'Could not read the connection status. Check the local server, then refresh.'
          : status === 'paused'
            ? 'No progress was reported recently. A long command may still be running; check your terminal only if it stays quiet, then continue this session.'
            : stalled
              ? 'This can take a few minutes. Results appear here when ready. Check your CLI for permissions or other actions waiting for you.'
              : status === 'blocked'
                ? 'Open Requests to review the queue, then resume Spequi.'
                : status === 'unattached'
                  ? 'Start the spequi skill in your coding session to attach an agent.'
                  : status === 'connected'
                    ? 'Resume the spequi skill in your coding session to receive requests.'
                    : 'Resume the spequi skill in your coding session to reconnect.',
    );
    const detail = text('session-recovery-detail', 'If the old session cannot resume, stop it before ending the request in Requests.');
    if (detail) detail.hidden = !(stalled || status === 'paused');
    const date = document.getElementById('mcp-report-date'),
      reported = Number(info.reportedAt);
    if (date) {
      const valid = Number.isFinite(reported) && reported > 0 && !Number.isNaN(new Date(reported).getTime());
      date.textContent = valid ? `Updated ${lastSeen(reported).toLowerCase()}` : 'Not reported yet';
      date.title = valid ? new Date(reported).toLocaleString() : 'No connection report received';
      if (valid) date.setAttribute('datetime', new Date(reported).toISOString());
      else date.removeAttribute('datetime');
    }
    const approval = agent.approval,
      approvalPending = approval?.status === 'pending';
    // A timeout or terminal notice only points the user to the CLI's own prompt.
    const notice = approval?.status === 'terminal' && ['timeout', 'terminal'].includes(approval.kind) ? approval : null;
    const agentLabel = nameLabel || 'Your agent';
    const noticeTitle = notice
      ? notice.kind === 'timeout' || notice.rejectedAllow
        ? `${agentLabel} is waiting for your approval`
        : `${agentLabel} is asking in your terminal${notice.tool ? `: ${notice.tool}` : ''}`
      : '';
    const bootApprovalShown = bootApprovalPending();
    const attentionHost = document.getElementById('agent-attention');
    if (attentionHost) {
      const visible = Boolean(approvalPending || notice) && !bootApprovalShown;
      const appearing = visible && attentionHost.hidden;
      attentionHost.hidden = !visible;
      attentionHost.dataset.state = 'approval';
      attentionHost.dataset.kind = notice ? notice.kind : 'request';
      attentionHost.dataset.approval = approvalPending ? approval.id : '';
      attentionHost.dataset.notice = notice ? notice.id : '';
      attentionHost.dataset.job = agent.queue?.active?.id || '';
      for (const glyph of attentionHost.querySelectorAll('[data-attention-icon]'))
        glyph.hidden = glyph.dataset.attentionIcon !== (notice ? 'terminal' : 'agent');
      const note = document.getElementById('agent-attention-note');
      if (note) note.hidden = !notice;
      const foot = document.getElementById('agent-attention-foot');
      if (foot) foot.hidden = Boolean(notice && notice.kind !== 'timeout');
      const auto = attentionHost.querySelector('.agent-attention-auto');
      if (auto) auto.hidden = Boolean(notice);
      const ok = document.getElementById('agent-attention-ok');
      if (ok) ok.hidden = notice?.kind !== 'timeout';
      if (visible && notice) {
        text('agent-attention-name', agentLabel);
        text('agent-attention-kind', 'In your terminal');
        const timer = document.getElementById('agent-attention-timer');
        if (timer) {
          timer.hidden = true;
          delete timer.dataset.expires;
        }
        text('agent-attention-title', noticeTitle);
        text(
          'agent-attention-detail',
          notice.rejectedAllow
            ? "Your Allow wasn't accepted for this command. Confirm in the terminal."
            : notice.kind === 'timeout'
              ? `No response in Spequi for ${notice.waitSeconds} seconds, so ${agentLabel} is now asking in your terminal. Confirm the request there to continue.`
              : 'Confirm the request there to continue.',
        );
        const raw = document.getElementById('agent-attention-raw');
        if (raw) {
          raw.hidden = true;
          raw.open = false;
        }
        for (const button of attentionHost.querySelectorAll('[data-approval-allow],[data-approval-deny],[data-approval-always]'))
          button.hidden = true;
        if (appearing && ok && !ok.hidden && (document.activeElement === document.body || !document.activeElement))
          ok.focus({ preventScroll: true });
      } else if (visible) {
        text('agent-attention-name', agentLabel);
        text('agent-attention-kind', 'Permission request');
        const timer = document.getElementById('agent-attention-timer');
        const expiresAt = Number(approval?.expiresAt);
        if (timer) {
          if (approvalPending && Number.isFinite(expiresAt) && expiresAt > 0) {
            timer.hidden = false;
            timer.dataset.expires = String(expiresAt);
          } else {
            timer.hidden = true;
            delete timer.dataset.expires;
          }
        }
        const heading = document.getElementById('agent-attention-title');
        if (heading) {
          const parts = Array.isArray(approval?.parts) ? approval.parts : [];
          if (approvalPending && parts.some(Boolean))
            heading.replaceChildren(
              ...parts.flatMap((part, index) => {
                if (!part) return [];
                const node = index === 1 ? document.createElement('b') : document.createTextNode('');
                node.textContent = part;
                return [node];
              }),
            );
          else heading.textContent = `${nameLabel || 'Your agent'} needs permission`;
        }
        text(
          'agent-attention-detail',
          approval.summary || `${approval.tool || 'A tool call'} is waiting for your decision before it can run.`,
        );
        const body = document.getElementById('agent-attention-command');
        if (body) body.textContent = approvalPending ? approval.raw || approval.detail || '' : '';
        const raw = document.getElementById('agent-attention-raw');
        if (raw) {
          raw.hidden = !approvalPending || !(approval.raw || approval.detail);
          if (raw.hidden) raw.open = false;
        }
        if (!visible || appearing) {
          const auto = attentionHost.querySelector('[data-approval-auto]');
          if (auto) auto.checked = false;
        }
        for (const button of attentionHost.querySelectorAll('[data-approval-allow],[data-approval-deny],[data-approval-always]'))
          button.hidden = !approvalPending;
        synchronizeTimer();
        const primary = attentionHost.querySelector('[data-approval-allow]');
        if (appearing && approvalPending && primary && (document.activeElement === document.body || !document.activeElement))
          primary.focus({ preventScroll: true });
      }
    }
    const approvalKey = approval ? `${approval.id}:${approval.status}:${approval.kind || ''}:${approval.rejectedAllow ? 1 : 0}` : '';
    if ((approvalPending || notice) && approvalKey !== lastApprovalKey) {
      const message = notice
        ? `${noticeTitle}.`
        : `${nameLabel || 'Your agent'} is waiting for permission${approval.tool ? ` · ${approval.tool}` : ''}.`;
      document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message } }));
      if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
        try {
          const notice = new Notification('Spequi', { body: message, tag: `spequi-approval-${approval.id}` });
          notice.onclick = () => {
            window.focus();
            notice.close();
          };
        } catch {}
      }
    }
    lastApprovalKey = approvalKey;
  }
  function synchronizeTimer() {
    for (const timer of document.querySelectorAll('#agent-attention-timer, [data-boot-approval-timer]')) {
      if (!timer || timer.hidden) continue;
      const expires = Number(timer.dataset.expires),
        left = expires - Date.now();
      if (!Number.isFinite(expires) || left <= 0) {
        timer.hidden = true;
        continue;
      }
      const seconds = Math.ceil(left / 1000);
      timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`;
    }
  }
  async function decide(decision, remember = false, auto = false) {
    const approval = current?.approval;
    const id = document.getElementById('agent-attention')?.dataset.approval || bootApproval?.id || approval?.id;
    if (!current || approval?.status !== 'pending' || !id) return;
    const buttons = document.querySelectorAll(
      '[data-approval-allow],[data-approval-deny],[data-approval-always],[data-boot-approval-allow],[data-boot-approval-deny]',
    );
    for (const button of buttons) button.disabled = true;
    try {
      const response = await fetch(auto ? '/api/permissions/auto' : `/api/permissions/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
        },
        body: JSON.stringify({ decision: remember ? 'always' : decision }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The decision could not be sent.');
      document.dispatchEvent(
        new window.CustomEvent('spequi-toast', {
          detail: {
            message:
              decision === 'deny'
                ? 'Denied. The agent will receive the denial.'
                : auto
                  ? 'Approved. Every request is auto-approved for the next 5 minutes.'
                  : remember
                    ? 'Approved, and saved as an always-allow rule.'
                    : 'Approved. The agent will continue.',
          },
        }),
      );
      await refresh();
    } catch (error) {
      document.dispatchEvent(
        new window.CustomEvent('spequi-toast', { detail: { message: error.message || 'The decision could not be sent.' } }),
      );
      await refresh();
    } finally {
      for (const button of buttons) if (button.isConnected) button.disabled = false;
    }
  }
  async function dismissNotice() {
    const id = document.getElementById('agent-attention')?.dataset.notice;
    if (!id) return;
    try {
      await fetch(`/api/permissions/${encodeURIComponent(id)}/dismiss`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
        },
        body: '{}',
      });
    } catch {}
    await refresh();
  }
  // Esc closes a timeout or terminal notice, unless a dialog has focus.
  document.addEventListener('keydown', (event) => {
    const host = document.getElementById('agent-attention');
    if (event.key !== 'Escape' || !host || host.hidden || !host.dataset.notice || document.querySelector('dialog[open]')) return;
    void dismissNotice();
  });
  function confirmAutoApprove() {
    const dialog = document.getElementById('auto-approve-dialog');
    const box = document.querySelector('[data-approval-auto]');
    if (!dialog || !box || dialog.open) return;
    if (!dialog.dataset.cancelBound) {
      dialog.dataset.cancelBound = 'true';
      dialog.addEventListener('cancel', (event) => event.preventDefault());
    }
    dialog.returnValue = 'cancel';
    dialog.showModal();
    dialog.addEventListener(
      'close',
      () => {
        const confirmed = dialog.returnValue === 'confirm';
        if (box.isConnected) box.checked = false;
        if (confirmed) void decide('allow', false, true);
      },
      { once: true },
    );
  }
  const rulesHost = () => document.querySelector('[data-permission-rules]');
  const ruleSpan = (className, text) => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  };
  const toolIcon = (kind) => {
    const paths = {
      path: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
      command: '<path d="M5 5h14v14H5z"/><path d="M9 9h6M9 13h4"/>',
      skill: '<path d="M12 3v18M3 12h18"/>',
      url: '<path d="M12 3a9 9 0 1 0 9 9H12z"/>',
    };
    const icon = document.createElement('span');
    icon.className = 'permission-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${paths[kind] || '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/>'}</svg>`;
    return icon;
  };
  function renderRules(rules) {
    const host = rulesHost();
    if (!host) return;
    host.replaceChildren();
    const list = Array.isArray(rules) ? rules : [];
    const count = document.querySelector('[data-permission-count]');
    if (count) {
      count.textContent = `${list.length} rule${list.length === 1 ? '' : 's'}`;
      count.hidden = !list.length;
    }
    if (!list.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No saved always-allow rules. Choosing Always allow on a permission request saves one here.';
      host.append(empty);
      return;
    }
    const groups = new Map();
    for (const rule of list) {
      const key = rule.tool || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(rule);
    }
    const total = (groupRules) => groupRules.reduce((sum, rule) => sum + rule.uses, 0);
    for (const [tool, groupRules] of [...groups].sort((a, b) => total(b[1]) - total(a[1]) || a[0].localeCompare(b[0]))) {
      groupRules.sort((a, b) => b.uses - a.uses || String(a.scope || '').localeCompare(String(b.scope || '')));
      const group = document.createElement('details');
      group.className = 'permission-group';
      const summary = document.createElement('summary');
      const first = groupRules[0].scope || groupRules[0].target || groupRules[0].label;
      const detail = groupRules.length > 1 ? `${first} +${groupRules.length - 1}` : first;
      summary.append(
        toolIcon(groupRules[0].kind || ''),
        ruleSpan('permission-tool', tool),
        ruleSpan('permission-detail', detail),
        ruleSpan('permission-total', String(groupRules.length)),
      );
      const body = document.createElement('div');
      body.className = 'permission-body';
      for (const rule of groupRules) {
        const row = document.createElement('div');
        row.className = rule.uses ? 'permission-rule' : 'permission-rule unused';
        const scope = ruleSpan('permission-scope', rule.scope || rule.target || rule.label);
        if (rule.target) scope.title = `${rule.tool} · ${rule.target}`;
        const uses = ruleSpan(rule.uses ? 'permission-uses' : 'permission-uses unused', rule.uses ? `used ${rule.uses}×` : 'unused');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'permission-remove';
        remove.dataset.ruleRemove = rule.id;
        remove.textContent = '✕';
        remove.setAttribute('aria-label', `Remove the always-allow rule for ${rule.label || rule.scope || rule.tool}`);
        row.append(scope, uses, remove);
        body.append(row);
      }
      group.append(summary, body);
      host.append(group);
    }
  }
  async function loadRules() {
    const host = rulesHost();
    if (!host) return;
    try {
      const response = await fetch('/api/approval-rules', {
        headers: { Accept: 'application/json' },
        signal: globalThis.AbortSignal?.timeout?.(10000),
      });
      if (!response.ok) throw new Error('Saved rules are unavailable.');
      renderRules((await response.json()).rules);
    } catch {
      const message = document.createElement('p');
      message.textContent = 'Could not load saved rules.';
      host.replaceChildren(message);
    }
  }
  async function removeRule(button) {
    const id = button.dataset.ruleRemove;
    if (!id || button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch(`/api/approval-rules/${encodeURIComponent(id)}/remove`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
        },
        body: '{}',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The rule could not be removed.');
      renderRules(result.rules);
      document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message: 'Always-allow rule removed.' } }));
    } catch (error) {
      if (button.isConnected) button.disabled = false;
      document.dispatchEvent(
        new window.CustomEvent('spequi-toast', { detail: { message: error.message || 'The rule could not be removed.' } }),
      );
    }
  }
  async function refresh() {
    try {
      let agent;
      if (window.spequiRefreshAgent) agent = await window.spequiRefreshAgent();
      else {
        const response = await fetch('/api/agent-status', { signal: globalThis.AbortSignal?.timeout?.(10000) });
        if (!response.ok) throw new Error('Unavailable');
        agent = await response.json();
      }
      if (!agent) throw new Error('Unavailable');
      render(agent);
      return agent;
    } catch {
      render({ ...current, connected: false, status: 'unavailable', mcps: { ...current?.mcps, stale: true, connectedCount: null } });
      return null;
    }
  }
  async function checkConnection(button) {
    if (checking) return;
    const restoreFocus = document.activeElement === button;
    checking = true;
    button.disabled = true;
    button.textContent = 'Checking…';
    button.setAttribute('aria-busy', 'true');
    const result = document.querySelector('[data-session-check-result]');
    if (result) {
      result.textContent = 'Checking agent status…';
      result.dataset.state = 'checking';
    }
    try {
      const agent = await refresh();
      const name = agent?.agent || 'Spequi Agent';
      const message = !agent
        ? 'Could not refresh status. Check that the local server is running and try again.'
        : !agent.connected
          ? agent.status === 'unattached'
            ? 'No agent attached. Start the Spequi skill in your coding session.'
            : 'Check your coding session for permissions or other actions waiting for you.'
          : agent.ready
            ? `${name} is connected and ready.`
            : agent.status === 'working'
              ? `${name} is connected and working.`
              : agent.status === 'waiting'
                ? `${name} is connected and waiting for your answer.`
                : agent.status === 'blocked'
                  ? `${name} is connected. The queue needs attention.`
                  : `${name} is connected. Resume Spequi to receive requests.`;
      if (result) {
        result.textContent = message;
        result.dataset.state = !agent ? 'error' : agent.connected ? 'connected' : 'disconnected';
      }
    } finally {
      checking = false;
      button.disabled = false;
      button.textContent = 'Refresh status';
      button.removeAttribute('aria-busy');
      if (
        restoreFocus &&
        button.isConnected &&
        !button.closest('.session-panel')?.hidden &&
        (document.activeElement === document.body || document.activeElement === button)
      )
        button.focus({ preventScroll: true });
    }
  }
  document.addEventListener('agent-status', (event) => render(event.detail));
  document.addEventListener('requests-updated', () => {
    void refresh();
  });
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-session-toggle]');
    const target = toggle && document.getElementById(toggle.getAttribute('aria-controls'));
    if (target) {
      const opening = target.hidden;
      close();
      if (opening) {
        opener = toggle;
        target.hidden = false;
        toggle.setAttribute('aria-expanded', 'true');
        positionMCP();
        target.querySelector('[data-session-close]')?.focus({ preventScroll: true });
        refresh();
      }
      return;
    }
    const check = event.target.closest('[data-session-refresh]');
    if (check) {
      void checkConnection(check);
      return;
    }
    if (event.target.closest('[data-approval-dismiss]')) {
      void dismissNotice();
      return;
    }
    const approvalChoice = event.target.closest('[data-approval-allow],[data-approval-deny],[data-approval-always]');
    if (approvalChoice) {
      const remember = approvalChoice.matches('[data-approval-always]');
      void decide(remember ? 'allow' : approvalChoice.matches('[data-approval-allow]') ? 'allow' : 'deny', remember);
      return;
    }
    const bootApprovalChoice = event.target.closest('[data-boot-approval-allow],[data-boot-approval-deny]');
    if (bootApprovalChoice) {
      void decide(bootApprovalChoice.matches('[data-boot-approval-allow]') ? 'allow' : 'deny');
      return;
    }
    const mcpRefresh = event.target.closest('[data-mcp-refresh]');
    if (mcpRefresh) {
      if (mcpRefresh.disabled) return;
      mcpRefresh.disabled = true;
      mcpRefresh.textContent = 'Refreshing…';
      mcpRefresh.setAttribute('aria-busy', 'true');
      void refresh().finally(() => {
        mcpRefresh.disabled = false;
        mcpRefresh.textContent = 'Refresh status';
        mcpRefresh.removeAttribute('aria-busy');
      });
      return;
    }
    if (event.target.closest('[data-session-open-requests]')) {
      close();
      document.querySelector('.topbar [data-requests-toggle]')?.click();
      return;
    }
    const ruleRemove = event.target.closest('[data-rule-remove]');
    if (ruleRemove) {
      void removeRule(ruleRemove);
      return;
    }
    if (event.target.closest('[data-session-close]')) {
      close();
      opener?.focus();
      return;
    }
    if (!event.target.closest('#agent-connections, #mcp-connections')) close();
  });
  document.addEventListener('change', (event) => {
    if (event.target.matches('[data-approval-auto]') && event.target.checked) confirmAutoApprove();
  });
  document.getElementById('settings-permissions')?.addEventListener('toggle', (event) => {
    if (event.target.open) void loadRules();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && [...panels()].some((panel) => !panel.hidden)) {
      close();
      opener?.focus();
    }
  });
  window.addEventListener('resize', positionMCP);
  window.addEventListener('scroll', positionMCP, { passive: true });
  refresh();
  setInterval(refresh, 30000);
  setInterval(synchronizeTimer, 1000);
})();
