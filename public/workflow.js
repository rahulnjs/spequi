(() => {
  const identities = new Map();
  const drafts = new Map(),
    feedback = new Map(),
    busy = new Set(),
    edited = new Set();
  const scope = () => document.getElementById('workspace')?.dataset.change || 'project';
  const key = (form) => `${form.dataset.requestScope || scope()}:${form.id}`;
  window.spequiQuestionForm = (job, question, prefix = 'request') => {
    const node = (tag, text, className) => {
      const item = document.createElement(tag);
      if (text) item.textContent = text;
      if (className) item.className = className;
      return item;
    };
    const section = node('section', '', 'request-question');
    section.dataset.questionKey = `${job.id}:${question.id}`;
    const heading = node('h3', 'Your answer is needed');
    const message = node('p', question.message, 'request-question-text');
    const form = node('form');
    form.id = `${prefix}-answer-${job.id}-${question.id}`;
    form.dataset.lifecycleForm = '';
    form.dataset.requestScope = job.id;
    form.action = `/api/lifecycle/jobs/${encodeURIComponent(job.id)}/reply`;
    form.method = 'post';
    const identity = node('input');
    identity.type = 'hidden';
    identity.name = 'questionId';
    identity.value = question.id;
    form.append(identity);
    const options = question.options || [];
    if (options.length) {
      const choices = node('fieldset'),
        legend = node('legend', 'Choose an answer');
      choices.append(legend);
      for (const option of options) {
        const label = node('label', '', 'studio-choice'),
          input = node('input');
        input.type = 'radio';
        input.name = 'choice';
        input.value = option;
        label.append(input, node('span', option));
        choices.append(label);
      }
      form.append(choices);
    }
    const label = node('label', options.length ? 'Additional context (optional)' : 'Your answer');
    const answer = node('textarea');
    answer.id = `${form.id}-text`;
    answer.name = 'answer';
    answer.rows = 3;
    answer.maxLength = 6000;
    answer.required = !options.length;
    label.htmlFor = answer.id;
    const submit = node('button', 'Reply & continue', 'button primary');
    submit.type = 'submit';
    const feedback = node('div');
    feedback.dataset.lifecycleFeedback = '';
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    form.append(label, answer, submit, feedback);
    section.append(heading, message, form);
    return section;
  };
  // The centered modal shows the same question card as the planning page, not the compact panel form.
  window.spequiStudioQuestionForm = (job, question) => {
    const node = (tag, className) => {
      const item = document.createElement(tag);
      if (className) item.className = className;
      return item;
    };
    const section = node('section', 'studio-question');
    const head = node('div', 'studio-question-head'),
      badge = node('span', 'studio-question-icon'),
      heading = node('div');
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.1 9a3 3 0 1 1 4.6 2.5c-.9.6-1.7 1.2-1.7 2.5"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>';
    const title = node('h3', 'studio-question-title');
    title.textContent = 'Your agent needs an answer';
    const subtitle = node('p');
    subtitle.textContent = 'The conversation is paused until you reply.';
    heading.append(title, subtitle);
    head.append(badge, heading);
    const body = node('div', 'studio-question-body');
    const prompt = node('p', 'studio-question-text');
    prompt.id = `studio-question-${question.id}`;
    prompt.textContent = question.message;
    section.setAttribute('aria-labelledby', prompt.id);
    const form = node('form');
    form.id = `studio-answer-${question.id}`;
    form.action = `/api/lifecycle/jobs/${encodeURIComponent(job.id)}/reply`;
    form.method = 'post';
    form.dataset.lifecycleForm = '';
    form.dataset.requestScope = job.id;
    const identity = node('input');
    identity.type = 'hidden';
    identity.name = 'questionId';
    identity.value = question.id;
    form.append(identity);
    const options = question.options || [];
    if (options.length) {
      const fieldset = node('fieldset', 'studio-options'),
        legend = node('legend', 'studio-options-legend');
      legend.textContent = 'Answer';
      fieldset.append(legend);
      options.forEach((option, index) => {
        const label = node('label', 'studio-choice'),
          input = node('input'),
          key = node('span', 'studio-choice-key'),
          text = node('span');
        input.type = 'radio';
        input.name = 'choice';
        input.value = option;
        key.setAttribute('aria-hidden', 'true');
        key.textContent = String.fromCharCode(65 + index);
        text.textContent = option;
        label.append(input, key, text);
        fieldset.append(label);
      });
      form.append(fieldset);
    }
    const label = node('label', 'studio-reply-label');
    label.htmlFor = `studio-reply-${question.id}`;
    label.textContent = options.length ? 'Additional context (optional)' : 'Your answer';
    const answer = node('textarea');
    answer.id = label.htmlFor;
    answer.name = 'answer';
    answer.rows = 3;
    answer.maxLength = 6000;
    answer.required = !options.length;
    const foot = node('div', 'studio-question-foot');
    const decide = node('button', 'studio-decide');
    decide.type = 'button';
    decide.dataset.lifecycleSkip = '';
    decide.textContent = 'Let your agent decide';
    const submit = node('button', 'button primary');
    submit.type = 'submit';
    submit.textContent = 'Reply & continue';
    foot.append(decide, submit);
    const feedback = node('div');
    feedback.dataset.lifecycleFeedback = '';
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    form.append(label, answer, foot, feedback);
    body.append(prompt, form);
    section.append(head, body);
    return section;
  };
  function remember(form) {
    drafts.set(
      key(form),
      [...form.querySelectorAll('textarea,input:not([type=hidden])')].map((input) => ({
        name: input.name,
        value: input.value,
        checked: input.checked,
        type: input.type,
      })),
    );
  }
  function notify(message) {
    document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message } }));
  }
  function show(form, text, error = false, id = key(form)) {
    if (!error) {
      feedback.delete(id);
      notify(text);
      return;
    }
    if (form.hasAttribute('data-create-spec')) {
      clearFeedback(form, id);
      notify(text);
      return;
    }
    feedback.set(id, { text, error });
    const node =
      form.closest('.studio-footer')?.querySelector('#studio-action-feedback') || form.querySelector('[data-lifecycle-feedback]');
    if (node) {
      node.textContent = text;
      node.className = error ? 'error-message' : 'success-message';
    }
  }
  function clearFeedback(form, id) {
    feedback.delete(id);
    const node =
      form.closest('.studio-footer')?.querySelector('#studio-action-feedback') || form.querySelector('[data-lifecycle-feedback]');
    if (node) {
      node.textContent = '';
      node.className = '';
    }
  }
  function restore() {
    for (const form of document.querySelectorAll('[data-lifecycle-form]')) {
      const id = key(form),
        saved = drafts.get(id);
      for (const field of saved || []) {
        for (const input of form.querySelectorAll('textarea,input:not([type=hidden])'))
          if (input.name === field.name) {
            if (field.type === 'radio') {
              if (input.value === field.value) input.checked = field.checked;
            }
            // An untouched empty memory must not erase a value the server just filled in.
            else if (field.value || edited.has(`${id}:${field.name}`) || !input.value) input.value = field.value;
          }
      }
      const message = feedback.get(id);
      if (message) show(form, message.text, message.error);
      if (busy.has(id)) {
        form.setAttribute('aria-busy', 'true');
        for (const button of form.querySelectorAll('button[type=submit]')) {
          if (!button.disabled) button.dataset.lifecycleBusy = 'true';
          button.disabled = true;
        }
      }
    }
    offerAgentDraft();
  }
  // A draft nobody typed is offered next to the field, never pasted over the user's own words.
  function offerAgentDraft() {
    const help = document.getElementById('plan-message-help');
    if (help) help.querySelector('[data-use-agent-draft]')?.remove();
    for (const editor of document.querySelectorAll('#plan-publish-form [name=message][data-agent-draft]')) {
      const draft = editor.dataset.agentDraft || '';
      if (!help || !draft || editor.readOnly || draft.trim() === editor.value.trim()) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button plan-use-draft';
      button.dataset.useAgentDraft = '';
      button.textContent = 'Use the agent draft';
      button.addEventListener('click', () => {
        editor.value = draft;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        button.remove();
        editor.focus();
      });
      help.append(' ', button);
    }
  }
  document.addEventListener('input', (event) => {
    const form = event.target.closest('[data-lifecycle-form]');
    if (!form) return;
    if (event.target.name) edited.add(`${key(form)}:${event.target.name}`);
    remember(form);
  });
  document.addEventListener('change', (event) => {
    const form = event.target.closest('[data-lifecycle-form]');
    if (form) remember(form);
  });
  document.addEventListener('htmx:beforeRequest', () => {
    for (const form of document.querySelectorAll('[data-lifecycle-form]')) remember(form);
  });
  document.addEventListener('htmx:afterSwap', restore);
  document.addEventListener('studio-thread-updated', restore);
  const planPushDialog = () => document.getElementById('plan-push-dialog');
  let planPushResolve = null;
  // The push runs while its confirmation stays open, so the page re-reads Git behind it and
  // the old form is never seen next to the pushed state.
  function planPushState(dialog, state) {
    const confirm = state === 'confirm',
      working = state === 'working',
      receipt = state === 'done';
    dialog.dataset.state = state;
    dialog.querySelector('[data-push-check]').hidden = !receipt;
    dialog.querySelector('[data-push-busy]').hidden = !working;
    dialog.querySelector('[data-push-done]').hidden = !receipt;
    // Working keeps everything the confirmation showed, so the box reads as the same object in motion.
    dialog.querySelector('[data-push-meta]').hidden = receipt;
    dialog.querySelector('[data-push-quote]').hidden = receipt || dialog.dataset.hasMessage !== 'yes';
    dialog.querySelector('#plan-push-note').hidden = receipt;
    dialog.querySelector('[data-push-files-section]').hidden = receipt || dialog.dataset.committing !== 'yes';
    dialog.querySelector('[data-push-open]').hidden = !receipt;
    const cancel = dialog.querySelector('[data-push-cancel]');
    cancel.hidden = working;
    cancel.textContent = receipt ? 'Finish planning' : 'Cancel';
    const primary = dialog.querySelector('[data-push-confirm]');
    primary.hidden = !(confirm || working);
    primary.disabled = working;
    primary.toggleAttribute('aria-busy', working);
    primary.textContent = working ? 'Pushing…' : dialog.dataset.confirmLabel || 'Push';
    dialog.querySelector('h2').textContent = confirm
      ? dialog.dataset.title
      : `${receipt ? 'Pushed to' : 'Pushing to'} ${dialog.dataset.destination}`;
  }
  function bindPlanPush(dialog) {
    if (dialog.dataset.bound) return;
    dialog.dataset.bound = 'yes';
    dialog.querySelector('[data-push-confirm]').addEventListener('click', (event) => {
      event.preventDefault();
      if (dialog.dataset.state !== 'confirm' || !planPushResolve) return;
      const resolve = planPushResolve;
      planPushResolve = null;
      planPushState(dialog, 'working');
      resolve(true);
    });
    // After a push the receipt leads on to planning's own ending instead of only dismissing itself.
    dialog.querySelector('[data-push-cancel]').addEventListener('click', (event) => {
      if (dialog.dataset.state !== 'done') return;
      const finish = document.getElementById('studio-action-finish-push');
      if (!finish) return;
      event.preventDefault();
      dialog.close();
      finish.requestSubmit();
    });
    dialog.addEventListener('close', () => {
      const resolve = planPushResolve;
      planPushResolve = null;
      resolve?.(false);
    });
  }
  function confirmPlanPublish(form) {
    const dialog = planPushDialog();
    if (!dialog || dialog.open) return Promise.resolve(false);
    bindPlanPush(dialog);
    const committing = form.dataset.planHasChanges === 'true';
    const files = JSON.parse(form.dataset.planFiles || '[]'),
      branch = form.dataset.branch || '',
      remote = form.dataset.remote || '';
    const change = form.querySelector('[name=change]')?.value || '';
    const prefix = change ? `openspec/changes/${change}/` : '';
    const message = form.querySelector('[name=message]')?.value.trim() || '';
    const count = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
    // The dialog mirrors the page's own file card: role first, path second, shared prefix once.
    const relative = (file) => (prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file);
    const role = (file) => {
      const path = relative(file);
      if (path === 'proposal.md') return 'Proposal';
      if (path === 'design.md') return 'Design';
      if (path === 'tasks.md') return 'Tasks';
      if (path === '.openspec.yaml') return 'Change metadata';
      if (path.startsWith('specs/'))
        return `Specs · ${path
          .slice(6)
          .replace(/\/spec\.md$/, '')
          .replaceAll('-', ' ')}`;
      return path;
    };
    dialog.dataset.committing = committing ? 'yes' : 'no';
    dialog.dataset.hasMessage = committing && message ? 'yes' : 'no';
    dialog.dataset.destination = remote ? `${remote}/${branch}` : branch;
    dialog.dataset.title = `Push to ${branch}`;
    dialog.dataset.count = committing ? `${files.length} ${files.length === 1 ? 'spec file' : 'spec files'}` : 'earlier commits';
    dialog.dataset.confirmLabel = committing ? `Push ${count}` : 'Push earlier commits';
    // The separators are their own quiet dots, as in the approved comp, not part of the text.
    const metaText = dialog.querySelector('[data-push-meta-text]');
    const parts = committing ? [remote || 'origin', '+1 commit', count] : [remote || 'origin', 'earlier commits'];
    metaText.replaceChildren(
      ...parts.flatMap((part, index) => {
        const dot = document.createElement('i');
        dot.textContent = '·';
        return index ? [dot, document.createTextNode(part)] : [document.createTextNode(part)];
      }),
    );
    dialog.querySelector('[data-push-quote]').textContent = message;
    dialog.querySelector('[data-push-group]').textContent = prefix;
    dialog.querySelector('[data-push-group]').hidden = !files.length || !prefix || files.some((file) => !file.startsWith(prefix));
    const list = dialog.querySelector('[data-push-files]');
    list.replaceChildren(
      ...files.map((file) => {
        const item = document.createElement('li'),
          name = document.createElement('b'),
          path = document.createElement('small');
        name.textContent = role(file);
        path.textContent = relative(file);
        item.append(name, path);
        return item;
      }),
    );
    dialog.querySelector('[data-push-file-count]').textContent = `Show the ${count}`;
    dialog.querySelector('#plan-push-note').textContent = committing
      ? 'Earlier commits on this branch go too; unrelated staged edits stay staged.'
      : 'Unrelated staged edits stay staged.';
    dialog.querySelector('[data-push-step]').textContent = committing
      ? `Committing ${count}, then pushing the branch…`
      : 'Pushing the branch…';
    planPushState(dialog, 'confirm');
    return new Promise((resolve) => {
      planPushResolve = resolve;
      dialog.showModal();
    });
  }
  function finishPlanPublish(result) {
    const dialog = planPushDialog();
    if (!dialog?.open || dialog.dataset.state !== 'working') return false;
    // A push changes no watched file, so the page behind has to be told to re-read Git.
    const behind = { detail: { force: true } };
    const pullRequest = result?.pullRequest;
    if (!pullRequest?.url) {
      dialog.close();
      document.dispatchEvent(new window.CustomEvent('workspace-updated', behind));
      return false;
    }
    const link = dialog.querySelector('[data-push-open]');
    link.href = pullRequest.url;
    dialog.querySelector('[data-push-open-label]').textContent = pullRequest.existing ? 'Open pull request' : 'Create pull request';
    dialog.querySelector('[data-push-commit]').textContent = result.commit || '';
    dialog.querySelector('[data-push-count]').textContent = dialog.dataset.count;
    planPushState(dialog, 'done');
    document.dispatchEvent(new window.CustomEvent('workspace-updated', behind));
    return true;
  }
  function closePlanPublish() {
    const dialog = planPushDialog();
    if (dialog?.open) dialog.close();
  }
  function confirmFinishWithoutPush() {
    const dialog = document.getElementById('plan-finish-dialog');
    if (!dialog || dialog.open) return Promise.resolve(false);
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
      dialog.showModal();
    });
  }
  function confirmDeletePlan(form) {
    const dialog = document.getElementById('plan-delete-dialog');
    if (!dialog || dialog.open) return Promise.resolve(false);
    const name = dialog.querySelector('[data-delete-change]');
    if (name) name.textContent = form.querySelector('[name=change]')?.value || '';
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
      dialog.showModal();
    });
  }
  function closePreviewMenus(except) {
    for (const wrap of document.querySelectorAll('.preview-more-wrap')) {
      if (wrap === except) continue;
      const button = wrap.querySelector('[data-preview-more]'),
        menu = wrap.querySelector('.preview-more-menu');
      if (!button || !menu) continue;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
  }
  function confirmRegenerate(form) {
    const dialog = document.getElementById('regenerate-dialog');
    if (!dialog || dialog.open) return Promise.resolve(false);
    closePreviewMenus();
    const data = form.dataset;
    dialog.querySelector('[data-regenerate-title]').textContent = data.regenerateTitle || 'Regenerate this diff?';
    dialog.querySelector('[data-regenerate-copy]').textContent = data.regenerateCopy || '';
    dialog.querySelector('[data-regenerate-state]').textContent = data.regenerateState || '';
    dialog.querySelector('[data-regenerate-meta]').textContent = data.regenerateMeta || '';
    dialog.querySelector('[data-regenerate-note]').textContent = data.regenerateNote || '';
    dialog.querySelector('[data-regenerate-submit]').textContent = data.regenerateAction || 'Regenerate diff';
    const list = dialog.querySelector('[data-regenerate-comments]');
    let comments = [];
    try {
      comments = JSON.parse(data.regenerateComments || '[]');
    } catch {}
    list.replaceChildren(
      ...comments.map((comment) => {
        const card = document.createElement('div'),
          label = document.createElement('small'),
          body = document.createElement('p');
        card.className = 'regenerate-comment';
        label.textContent = comment.label || '';
        body.textContent = comment.body || '';
        card.append(label, body);
        return card;
      }),
    );
    list.hidden = !comments.length;
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
      dialog.showModal();
    });
  }
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-preview-more]');
    if (toggle) {
      const wrap = toggle.closest('.preview-more-wrap'),
        menu = wrap?.querySelector('.preview-more-menu');
      if (!menu) return;
      const opening = menu.hidden;
      closePreviewMenus(wrap);
      menu.hidden = !opening;
      toggle.setAttribute('aria-expanded', String(opening));
      return;
    }
    if (!event.target.closest('.preview-more-wrap')) closePreviewMenus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const wrap = [...document.querySelectorAll('.preview-more-wrap')].find((item) => !item.querySelector('.preview-more-menu')?.hidden);
    if (!wrap) return;
    closePreviewMenus();
    wrap.querySelector('[data-preview-more]')?.focus();
  });
  document.addEventListener('htmx:afterSwap', () => closePreviewMenus());
  // "Let your agent decide" submits the reply form with a skip flag instead of a typed answer.
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-lifecycle-skip]'),
      form = button?.closest('[data-lifecycle-form]');
    if (!form) return;
    const flag = document.createElement('input');
    flag.type = 'hidden';
    flag.name = 'skip';
    flag.value = 'yes';
    form.append(flag);
    form.requestSubmit();
  });
  document.addEventListener(
    'submit',
    async (event) => {
      const form = event.target.closest('[data-lifecycle-form]');
      if (!form) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const id = key(form),
        workspace = document.getElementById('workspace');
      if (busy.has(id) || window.spequiAttachments?.busy(form)) return;
      if (form.hasAttribute('data-create-spec') && window.spequiEnsureDraft) await window.spequiEnsureDraft(form);
      const payload = {};
      for (const input of form.querySelectorAll('[name]')) if (input.type !== 'radio' || input.checked) payload[input.name] = input.value;
      if (form.hasAttribute('data-attachment-scope')) payload.attachments = window.spequiAttachments?.ids(form) || [];
      if (form.hasAttribute('data-create-spec') && !payload.message.trim() && !payload.attachments?.length) {
        show(form, 'Describe what should change or attach a reference.', true);
        return;
      }
      if (form.hasAttribute('data-studio-composer')) {
        payload.action = payload.intent;
        delete payload.intent;
      }
      let endpoint = form.getAttribute('action');
      if (form.hasAttribute('data-studio-composer') && payload.message?.trim().startsWith('/')) {
        endpoint = '/api/lifecycle/command';
        payload.command = payload.message.trim();
        delete payload.action;
        delete payload.message;
      }
      if (payload.questionId) {
        payload.answer = [payload.choice, payload.answer?.trim()].filter(Boolean).join('\n\n');
        if (payload.skip === 'yes') {
          delete payload.answer;
          form.querySelector('[name=skip]')?.remove();
        } else if (!payload.answer) {
          show(form, 'Choose an option or write an answer to continue.', true);
          return;
        }
        delete payload.choice;
      }
      if (form.hasAttribute('data-plan-publish') && !(await confirmPlanPublish(form))) return;
      if (form.hasAttribute('data-plan-message')) {
        const editor = document.querySelector('#plan-publish-form [name=message]');
        // Once a draft sits in the field, the spark hands the next one to the attached agent.
        if (editor?.value.trim()) payload.prefer = 'agent';
        if (editor) remember(editor.form);
      }
      if (form.hasAttribute('data-delete-plan') && !(await confirmDeletePlan(form))) return;
      if (form.hasAttribute('data-regenerate-confirm') && !(await confirmRegenerate(form))) return;
      remember(form);
      busy.add(id);
      form.setAttribute('aria-busy', 'true');
      const buttons = [
        ...form.querySelectorAll('button[type=submit]'),
        ...document.querySelectorAll(`button[type=submit][form="${form.id}"]`),
      ].map((button) => ({ button, disabled: button.disabled }));
      for (const { button } of buttons) button.disabled = true;
      clearFeedback(form, id);
      try {
        if (form.hasAttribute('data-create-spec')) {
          if (window.spequiSaveDraft) await window.spequiSaveDraft(form);
          form.dataset.draftSubmitting = 'true';
        }
        const page = location.pathname + location.search;
        if (
          endpoint === '/api/lifecycle/actions' ||
          endpoint === '/api/lifecycle/command' ||
          endpoint === '/api/jobs' ||
          endpoint === '/api/plan-git/message'
        ) {
          const signature = JSON.stringify(payload),
            previous = identities.get(id);
          const identity =
            previous?.signature === signature
              ? previous
              : { signature, value: window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` };
          identities.set(id, identity);
          payload.requestKey = identity.value;
        }
        const sendRequest = () =>
          fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'X-CSRF-Token': document.querySelector('meta[name=csrf-token]')?.content || '',
            },
            body: JSON.stringify(payload),
          });
        let response = await sendRequest();
        if (response.status === 403) throw new Error('Local session verification failed. Reload the viewer and retry.');
        let result = await response.json();
        if (!response.ok && result.code === 'branch_confirmation_required') {
          if (!window.confirm(result.error)) return;
          payload.confirmBranch = true;
          response = await sendRequest();
          result = await response.json();
        }
        if (!response.ok && result.code === 'finish_confirmation_required') {
          if (!(await confirmFinishWithoutPush())) return;
          payload.confirmed = 'yes';
          response = await sendRequest();
          result = await response.json();
        }
        if (response.status === 403) throw new Error('Local session verification failed. Reload the viewer and retry.');
        if (!response.ok) throw new Error(result.error || 'The workflow could not run. Refresh readiness and retry.');
        if (payload.questionId) document.getElementById('question-dialog')?.close();
        const message =
          result.summary ||
          (result.job
            ? 'Queued for your attached agent.'
            : result.validation
              ? result.validation.valid
                ? 'Specification validation passed.'
                : 'Validation found issues. See Spec validation below.'
              : result.cancelled
                ? 'Workflow cancelled.'
                : payload.questionId
                  ? 'Answer saved. Your agent can continue.'
                  : '');
        if (payload.questionId || endpoint.endsWith('/cancel')) {
          document.dispatchEvent(new window.CustomEvent('requests-updated'));
          void window.spequiRefreshAgent?.();
        }
        let skipRefresh = false;
        if (result.job) {
          if (form.hasAttribute('data-plan-message')) {
            form.dataset.messageQueued = 'true';
            if (typeof result.message === 'string' && result.message) {
              const editor = document.querySelector('#plan-publish-form [name=message]');
              if (editor) {
                editor.value = result.message;
                editor.readOnly = false;
                remember(editor.form);
              }
              const trigger = form.querySelector('button[type=submit]');
              if (trigger) {
                trigger.title = 'Ask your agent for another draft';
                trigger.setAttribute('aria-label', 'Ask your agent for another draft');
              }
              skipRefresh = true;
            }
          }
          if (form.hasAttribute('data-create-spec')) form.dataset.draftSubmitted = result.job.id;
          clearFeedback(form, id);
          const persist = Boolean(
            result.url && workspace === document.getElementById('workspace') && result.job.change !== workspace?.dataset.change,
          );
          if (result.job.status === 'queued' && result.attached === false) window.spequiNoAgentNotice?.({ start: result.job.createdAt });
          else document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message, persist } }));
        } else if (form.hasAttribute('data-plan-publish')) {
          // The confirmation answers the push itself; without a pull request link it closes and the outcome is a toast.
          if (!finishPlanPublish(result)) {
            show(form, message, false, id);
            document.dispatchEvent(new window.CustomEvent('spequi-toast', { detail: { message } }));
          }
        } else show(form, message, false, id);
        if (result.job || payload.questionId) {
          drafts.delete(id);
          identities.delete(id);
          if (form.hasAttribute('data-attachment-scope')) window.spequiAttachments?.clear(form);
        }
        // Do not redirect a response belonging to a page the user has already left.
        // A background workspace refresh replaces #workspace without changing the URL, so match on the page instead.
        if (result.url && page === location.pathname + location.search) {
          const isCurrentChange = result.job?.change && result.job.change === document.getElementById('workspace')?.dataset.change;
          if (result.finishedPlanning || result.deleted) {
            // Swap in place so the page shows the navigation progress instead of a frozen reload.
            const link = document.createElement('a');
            link.href = result.url;
            link.hidden = true;
            for (const [name, value] of Object.entries({
              'hx-get': result.url,
              'hx-target': '#workspace',
              'hx-swap': 'outerHTML',
              'hx-push-url': 'true',
            }))
              link.setAttribute(name, value);
            document.body.append(link);
            if (window.htmx) {
              window.htmx.process(link);
              link.click();
            } else location.assign(result.url);
            link.remove();
            return;
          }
          if (!isCurrentChange) {
            location.assign(result.url);
            return;
          }
          for (const input of form.querySelectorAll('textarea')) input.value = '';
        }
        if (workspace === document.getElementById('workspace') && !skipRefresh) {
          if (['plan-next', 'propose', 'preview'].includes(result.job?.action)) {
            const url = new URL(workspace.dataset.refreshUrl || location.href, location.href);
            url.searchParams.set('follow', result.job.id);
            workspace.dataset.refreshUrl = url.pathname + url.search;
          }
          if (form.contains(document.activeElement)) document.activeElement.blur();
          document.dispatchEvent(new window.CustomEvent('workspace-updated'));
        }
      } catch (error) {
        if (form.hasAttribute('data-plan-publish')) closePlanPublish();
        if (form.hasAttribute('data-regenerate-confirm') && form.closest('.preview-more-menu'))
          notify(error.message || 'Could not connect to the local viewer. Retry when it is running.');
        else if (!error.draftNotification)
          show(form, error.message || 'Could not connect to the local viewer. Retry when it is running.', true, id);
      } finally {
        if (form.hasAttribute('data-plan-message') && !form.dataset.messageQueued) {
          const editor = document.querySelector('#plan-publish-form [name=message]');
          if (editor) editor.readOnly = false;
        }
        delete form.dataset.draftSubmitting;
        busy.delete(id);
        form.removeAttribute('aria-busy');
        for (const { button, disabled } of buttons) button.disabled = disabled;
        for (const current of document.querySelectorAll('[data-lifecycle-form]'))
          if (key(current) === id) {
            current.removeAttribute('aria-busy');
            for (const button of current.querySelectorAll('[data-lifecycle-busy]')) {
              button.disabled = false;
              delete button.dataset.lifecycleBusy;
            }
            const message = feedback.get(id);
            if (message) show(current, message.text, message.error, id);
          }
      }
    },
    true,
  );
  restore();
})();
