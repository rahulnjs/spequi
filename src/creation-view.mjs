import { escape as e } from './specs.mjs';

const pendingStatuses = ['queued', 'running', 'awaiting-input'];
const isImage = (file) => /^image\/(png|jpeg|webp)$/.test(file.type);
const time = (at) => new Date(at).toLocaleTimeString();
export const elapsed = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000)),
    m = Math.floor(s / 60),
    pad = (value) => String(value).padStart(2, '0');
  return `${m >= 60 ? `${Math.floor(m / 60)}:${pad(m % 60)}` : m}:${pad(s % 60)}`;
};
const alertIcon =
  '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 3 20h18L12 4Zm0 6v4m0 3v.01"/></svg>';

function requestRow(job, icon) {
  const files = job.attachments || [],
    message = job.message || '';
  const meta = [job.change, job.branch || 'current branch', job.planMode === 'full' ? 'full plan' : 'next artifact'].join(' · ');
  const text = `${message ? `<p>${e(message)}</p>` : ''}<small>${e(meta)}</small>`;
  if (!files.length && message.length <= 140 && !message.includes('\n')) return `<div class="planning-request"><div>${text}</div></div>`;
  const first = files[0];
  const thumb = first
    ? `<span class="planning-thumb">${isImage(first) ? `<img src="${e(first.url)}" alt="">` : icon('file')}${files.length > 1 ? `<b>+${files.length - 1}</b>` : ''}</span>`
    : '';
  const full = files
    .map(
      (file) =>
        `<a class="planning-file" href="${e(file.url)}" target="_blank" rel="noopener noreferrer">${isImage(file) ? `<img src="${e(file.url)}" alt="${e(file.name)}">` : icon('file')}<span>${e(file.name)}</span></a>`,
    )
    .join('');
  return `<details class="planning-request" id="planning-request-${e(job.id)}"><summary id="planning-request-summary-${e(job.id)}"><div>${text}<span class="planning-toggle"><span>Show full request</span><span>Show less</span></span></div>${thumb}</summary>${full}</details>`;
}

// The live card for a new spec's planning request. It is re-rendered on every activity update.
export function renderPlanningCard(job, { agent = {}, icon, question, markdown }) {
  const active = agent.queue?.active,
    pending = pendingStatuses.includes(job.status);
  const blocking = job.status === 'queued' && active && active.id !== job.id ? active : null;
  const owner = active?.id === job.id ? active.ownerConnected : agent.connected;
  const quiet = job.status === 'running' && !owner;
  const name = job.agent || agent.agent || 'Your agent';
  const latest = job.logs.at(-1);
  const asked = job.status === 'awaiting-input' ? job.questions?.at(-1) : null;
  let state,
    title,
    presence,
    since,
    label,
    note = '',
    body = '';
  if (blocking) {
    [state, title, presence, since, label] = ['queued', 'Another request is ahead of this one', `${name} busy`, job.createdAt, 'Queued'];
    if (blocking.status === 'awaiting-input' && blocking.question)
      body = `<div class="planning-section"><p class="planning-from">From ${e(blocking.change || 'another request')}. Answer it so your plan can start.</p>${question({ id: blocking.id, status: blocking.status, questions: [blocking.question] }, blocking.question)}</div>`;
    else
      body = `<div class="planning-section planning-reason"><div><strong>Waiting on ${e(blocking.change || 'another request')}</strong><p>${blocking.ownerConnected ? 'Your plan starts after it finishes.' : 'Its agent has gone quiet. Open it to end it if that session stopped.'}</p></div><button type="button" class="button primary" data-requests-toggle>View current request</button></div>`;
  } else if (job.status === 'queued') {
    const blocked = agent.queue?.status === 'blocked';
    [state, title, presence, since, label] = [
      'queued',
      blocked ? 'Queue needs attention' : agent.connected ? 'Waiting for your agent to pick this up' : 'Connect your agent to start',
      agent.connected ? `${name} connected` : 'No agent connected',
      job.createdAt,
      'Queued',
    ];
    note = blocked
      ? agent.queue.message
      : agent.connected
        ? 'Starts automatically. The plan opens here.'
        : 'Run the Spequi skill (/spequi) in your coding session.';
  } else if (quiet) {
    [state, title, presence, since, label] = [
      'quiet',
      latest?.message || 'Your request is in progress',
      `No signal from ${name}`,
      latest?.at,
      'Last update',
    ];
    body =
      '<div class="planning-section planning-reason" role="alert"><div><strong>Your agent may be waiting on something</strong><p>Check your CLI for a prompt or another waiting action. The request is still saved.</p></div></div>';
  } else if (job.status === 'running') {
    [state, title, presence, since, label] = [
      'working',
      job.preparing ? 'Preparing the workspace' : latest?.message || 'Your agent is working',
      `${name} working`,
      latest?.at,
      'Updated',
    ];
    note = `Updates appear automatically. Your ${job.planMode === 'full' ? 'plan' : 'first artifact'} opens here when ready.`;
  } else if (job.status === 'awaiting-input') {
    [state, title, presence, since, label] = ['question', 'Your agent has a question', `${name} waiting for you`, asked?.askedAt, 'Asked'];
    if (asked) body = `<div class="planning-section">${question(job, asked)}</div>`;
  } else {
    [state, title, presence] = [
      job.status,
      { failed: 'Planning needs attention', cancelled: 'Planning cancelled', completed: 'Your plan is ready' }[job.status] || 'Your plan',
      name,
    ];
    note =
      job.status === 'failed'
        ? 'Review the result before trying again. Partial planning files may exist.'
        : job.status === 'cancelled'
          ? 'Your idea is saved. Resume it when you’re ready.'
          : '';
    if (job.result)
      body = `<div class="planning-section studio-result${job.status === 'failed' ? ' studio-error' : ''}">${markdown(job.result)}</div>`;
  }
  const answered = (job.questions || []).filter((item) => item.answeredAt);
  if (answered.length)
    body += `<details class="planning-section planning-answers" id="planning-answers-${e(job.id)}"><summary id="planning-answers-summary-${e(job.id)}">Your answers (${answered.length})</summary>${answered.map((item) => question(job, item)).join('')}</details>`;
  const mark =
    state === 'working'
      ? '<span class="planning-spin"></span>'
      : state === 'quiet'
        ? alertIcon
        : icon({ queued: 'clock', question: 'comment', completed: 'check' }[state] || 'close');
  // shortcut: shows the latest 6 updates; add paging if people need the whole history here.
  const updates = job.logs
    .slice(-6)
    .reverse()
    .map((log) => `<li><span>${e(log.message)}</span><time datetime="${e(log.at)}">${e(time(log.at))}</time></li>`)
    .join('');
  const clock = `<time class="planning-elapsed" aria-label="Elapsed time"${pending ? ` data-elapsed="${e(job.createdAt)}"` : ''}>${elapsed((pending ? Date.now() : Date.parse(job.updatedAt)) - Date.parse(job.createdAt))}</time>`;
  const stopped = job.status === 'running';
  const cancel = pending
    ? `<form data-lifecycle-form id="studio-cancel-${e(job.id)}" action="/api/jobs/${e(job.id)}/cancel" method="post"${stopped ? ` data-studio-stalled-action data-request-owner="${e(job.id)}"${owner ? ' hidden' : ''}` : ''}>${stopped ? '<p>Stop the old agent in your coding tool first. Ending this request does not stop that process or undo its edits.</p>' : ''}<button type="submit" class="button">${stopped ? 'End request' : 'Cancel request'}</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form>`
    : '';
  return `<section class="studio-exchange" id="studio-job-${e(job.id)}"><article class="planning-card" data-state="${e(state)}"><header class="planning-head"><span class="planning-state" aria-hidden="true">${mark}</span><div><h1 role="status">${e(title)}</h1><p class="planning-meta"><span>${e(presence)}</span>${since ? `<span data-since="${e(since)}" data-since-label="${label}">${label} ${e(time(since))}</span>` : ''}</p></div>${clock}</header>${body}<div class="planning-section"><h2>Recent updates</h2><ol class="planning-updates">${updates}</ol></div>${requestRow(job, icon)}${note || cancel ? `<footer>${note ? `<small>${e(note)}</small>` : ''}${cancel}</footer>` : ''}</article></section>`;
}

export function renderCreation({ jobs, params, changes = [], draft = {} }, { icon, link, card }) {
  const requested = params.creation;
  const job = jobs.find((item) => item.id === requested && item.action === 'start-plan');
  const hasPlan = job && changes.some((change) => change.id === job.change);
  const draftActions =
    draft.creationId && job && ['failed', 'cancelled', 'completed'].includes(job.status)
      ? `${!hasPlan ? `<form data-lifecycle-form id="resume-draft-${e(draft.id)}" action="/api/drafts/${e(draft.id)}/resume" method="post"><button type="submit" class="button primary">Resume draft</button><div data-lifecycle-feedback role="status"></div></form>` : ''}<button type="button" class="button danger" data-draft-delete="${e(draft.id)}" data-has-plan="${Boolean(hasPlan)}">Delete draft</button>`
      : '';
  const header = '';
  if (requested && !job)
    return {
      header,
      content: `<section class="studio studio-creation" data-studio><div class="studio-creation-scroll"><h1>Planning request not found</h1><p>Open a retained request or start a new spec.</p>${link('Start a new spec', { view: 'studio', new: '1' }, 'button')}</div></section>`,
    };
  if (job) {
    const actions = `${draftActions}${['failed', 'cancelled'].includes(job.status) ? link('Start another spec', { view: 'studio', new: '1' }, 'button') : ''}${['failed', 'completed', 'cancelled'].includes(job.status) && hasPlan ? link('Continue planning', { change: job.change, view: 'studio', stage: 'shape' }, 'button primary') : ''}`;
    return {
      header,
      content: `<section class="studio studio-creation" id="studio" data-studio data-stage="shape" data-pane="conversation" data-request-status="${e(job.status)}" data-awaiting-input="${job.status === 'awaiting-input'}"><div class="studio-thread studio-creation-thread" id="studio-thread">${card(job)}</div>${actions ? `<footer class="studio-footer"><div class="studio-creation-actions">${actions}</div></footer>` : ''}</section>`,
    };
  }
  const pending = jobs.filter((item) => item.action === 'start-plan' && ['queued', 'running', 'awaiting-input'].includes(item.status));
  return {
    header,
    content: `<section class="studio studio-creation" id="studio" data-studio data-stage="shape" data-pane="document"><div class="studio-creation-scroll" id="studio-canvas-body"><div class="studio-idea-layout"><section><h1>Start a new spec</h1><p class="studio-idea-intro">Describe what you want to build. Your agent will clarify the idea and create planning documents for you to review.</p><form id="studio-create" class="studio-idea-form" data-lifecycle-form data-create-spec data-attachment-scope="draft-${e(draft.id)}" data-preview="draft-${e(draft.id)}" data-file="idea" data-attachments="${e(JSON.stringify(draft.attachments || []))}" action="/api/lifecycle/actions" method="post"><input type="hidden" name="action" value="start-plan"><input type="hidden" name="draftId" value="${e(draft.id || '')}"><label for="studio-idea">What should change?</label><textarea id="studio-idea" name="message" ${draft.attachments?.length ? '' : 'required'} maxlength="12000" rows="5" aria-describedby="studio-idea-paste-hint" placeholder="Describe the feature, the problem it solves, and anything it must do.">${e(draft.message || '')}</textarea><div class="comment-attachment-actions"><button type="button" class="comment-image-add" data-comment-image-choose>${icon('attachment')}<span>Attach files</span></button><input type="file" data-comment-image-input multiple hidden><span class="attachment-paste-hint" id="studio-idea-paste-hint">Paste images here, or attach files.</span></div><div class="comment-image-drafts" data-comment-images></div><div data-composer-feedback role="status" aria-live="polite"></div><div class="studio-idea-name"><label for="studio-change-name">Change name</label><input id="studio-change-name" name="change" required pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*" maxlength="80" placeholder="e.g. password-reset" value="${e(draft.change || '')}"><p class="studio-field-help">Planning documents will live in this change. The name cannot replace an existing change.</p></div><div class="studio-idea-name"><label for="studio-branch">Git branch <span class="muted">(optional)</span></label><input id="studio-branch" name="branch" maxlength="200" placeholder="e.g. feature/password-reset" value="${e(draft.branch || '')}"><p class="studio-field-help">Create or switch to this branch before the agent starts, including spec creation. Leave blank to use the current branch.</p></div><fieldset class="studio-generation"><legend>How much should the agent create?</legend><label><input type="radio" name="planMode" value="next" ${draft.planMode !== 'full' ? 'checked' : ''}><span><strong>Start with the next artifact</strong><small>For the default schema: create Proposal, review it, then continue to Specs, Design and Tasks.</small></span></label><label><input type="radio" name="planMode" value="full" ${draft.planMode === 'full' ? 'checked' : ''}><span><strong>Generate the full plan</strong><small>Create proposal, specs, design and tasks only, following this project’s schema. Stops after planning; no application code or tests are changed.</small></span></label></fieldset><p class="studio-field-help">The agent can ask questions before generating. This step creates planning documents; implementation comes later.</p><p class="studio-field-help" data-draft-save-state role="status">${draft.updatedAt ? 'Draft saved' : 'Your idea will be saved as a draft as you type.'}</p><button type="button" class="button danger" data-draft-delete="${e(draft.id || '')}" ${draft.updatedAt ? '' : 'hidden'}>Delete draft</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form>${pending.length ? `<section class="studio-pending-creations"><h2>Planning requests in progress</h2>${pending.map((item) => link(`${e(item.change)} · ${item.status === 'awaiting-input' ? 'Answer needed' : 'In progress'}`, { view: 'studio', new: '1', creation: item.id }, 'button')).join('')}</section>` : ''}</section><aside class="studio-creation-guide"><h2>What gets created</h2><p>For the default schema. Your agent follows the schema configured in this project.</p>${[
      ['Proposal', 'The problem, intended outcome and scope.'],
      ['Specs', 'Requirements and acceptance scenarios.'],
      ['Design', 'The implementation approach and trade-offs.'],
      ['Tasks', 'A checklist the agent can implement.'],
    ]
      .map(([label, body]) => `<section><strong>${label}</strong><p>${body}</p></section>`)
      .join(
        '',
      )}<p>Finish planning to open Review. Generate and inspect implementation diffs from the Files tab.</p></aside></div></div><footer class="studio-footer"><div><strong>Describe the idea, then clarify it with your agent.</strong><span>No planning documents or application code are created until you continue.</span></div><button type="submit" form="studio-create" class="button primary">Continue with this idea ${icon('arrow')}</button></footer></section>`,
  };
}
