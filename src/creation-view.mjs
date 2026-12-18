import { escape as e, markdown } from './specs.mjs';
import { renderRulesBanner, renderRulesDialog } from './rules-view.mjs';

const elapsedLabel = (ms) =>
  ms >= 3600000
    ? `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`
    : ms >= 60000
      ? `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
      : `${Math.max(0, Math.round(ms / 1000))}s`;

export function renderCreation({ jobs, params, agent, changes = [], draft = {}, rules = null }, { icon, link, renderQuestions }) {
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
    const blocking = job.status === 'queued' && agent.queue?.active && agent.queue.active.id !== job.id;
    const waiting = job.status === 'awaiting-input';
    const live = ['queued', 'running'].includes(job.status);
    const title =
      {
        queued: 'Your plan is queued',
        running: 'Creating your plan',
        'awaiting-input': 'Your agent has a question',
        failed: 'Planning needs attention',
        cancelled: 'Planning cancelled',
        completed: 'Your plan is ready',
      }[job.status] || 'Your plan';
    const activity =
      job.status === 'running'
        ? job.preparing
          ? 'Getting your workspace ready'
          : job.planMode === 'full'
            ? 'Drafting your plan'
            : 'Drafting your proposal'
        : job.status === 'queued'
          ? blocking
            ? 'Another request is ahead of this one'
            : agent.connected
              ? 'Waiting for your agent to pick this up'
              : 'Waiting for your agent to attach'
          : job.status === 'awaiting-input'
            ? 'Waiting for your answer'
            : job.status === 'failed'
              ? 'Planning stopped'
              : job.status === 'cancelled'
                ? 'Request ended'
                : 'Your plan is ready';
    const note = blocking
      ? 'Answer the current request or let it finish to continue.'
      : job.status === 'failed'
        ? 'Review the result above before trying again.'
        : job.status === 'cancelled'
          ? 'Your idea is saved. Resume it when you’re ready.'
          : job.status === 'completed'
            ? 'Opening the proposal.'
            : job.planMode === 'full'
              ? 'The plan opens here when it’s ready.'
              : 'The proposal opens here when it’s ready.';
    const lede = blocking
      ? 'Another request is ahead of this one. Answer it or let it finish to continue.'
      : job.status === 'queued'
        ? agent.connected
          ? 'Your request is in the queue. Your agent picks it up next.'
          : 'Your request is waiting for your agent to connect.'
        : job.status === 'awaiting-input'
          ? 'Your agent needs an answer before it can continue.'
          : job.status === 'failed'
            ? 'The request stopped before it finished.'
            : job.status === 'cancelled'
              ? 'This request ended. Your idea is saved.'
              : job.planMode === 'full'
                ? 'Your agent is drafting the plan. Nothing is written to your project until it lands.'
                : 'Your agent is drafting the proposal. Nothing is written to your project until it lands.';
    const startedAt = Date.parse(job.createdAt);
    const elapsed = Number.isFinite(startedAt) ? (live ? Date.now() : Date.parse(job.updatedAt) || startedAt) - startedAt : null;
    const elapsedTime =
      elapsed === null
        ? ''
        : `<time class="creation-elapsed" datetime="${e(new Date(startedAt + elapsed).toISOString())}" data-elapsed="${e(new Date(startedAt).toISOString())}"${live ? ' data-elapsed-live' : ''}>${e(elapsedLabel(elapsed))}</time>`;
    const detail = job.status === 'running' ? String(job.logs?.at(-1)?.message || '').trim() : '';
    const head = `<div class="creation-head"><span class="creation-dot" aria-hidden="true"></span>${detail ? `<div class="creation-live"><strong>${e(activity)}</strong><p class="creation-detail working-text" title="${e(detail)}" role="status">${e(detail)}</p></div>` : `<strong>${e(activity)}</strong>`}${elapsedTime}</div>`;
    const cancel = live
      ? `<form data-lifecycle-form id="studio-cancel-${e(job.id)}" action="/api/jobs/${e(job.id)}/cancel" method="post"><button type="submit" class="button"${job.status === 'running' ? ` title="${job.origin ? 'The local preview worker stopped. Ending this request frees the queue.' : 'Ending this request does not stop the agent process in your coding tool or undo its edits.'}"` : ''}>${job.status === 'running' ? 'End request' : 'Cancel request'}</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form>`
      : '';
    const actions = `${draftActions}${['failed', 'cancelled'].includes(job.status) ? link('Start another spec', { view: 'studio', new: '1' }, 'button') : ''}${['failed', 'cancelled'].includes(job.status) && hasPlan ? link('Continue planning', { change: job.change, view: 'studio', stage: 'shape' }, 'button primary') : ''}`;
    if (job.status === 'completed')
      return {
        header,
        content: `<section class="studio studio-creation" id="studio" data-studio data-stage="shape" data-pane="conversation" data-request-status="completed" data-awaiting-input="false"><div class="creation-scroll"><div class="creation-col"><h1 class="creation-heading">Opening the proposal…</h1><p class="creation-lede">The proposal opens by itself in a moment.</p><section class="creation-panel" aria-label="Request status"><div class="creation-head"><span class="creation-dot" aria-hidden="true"></span><strong>Your plan is ready</strong></div></section></div></div></section>`,
      };
    const attachments = (job.attachments || [])
      .map((file) => {
        const image = /^image\/(png|jpeg|webp)$/.test(file.type);
        return `<a class="comment-image" href="${e(file.url)}" target="_blank" rel="noopener noreferrer"${image ? ' data-image-preview aria-haspopup="dialog"' : ''}>${image ? `<img src="${e(file.url)}" alt="${e(file.name)}">` : `<span>${e(file.name)}</span>`}</a>`;
      })
      .join('');
    const facts = `<div class="creation-facts"><span>Change <b>${e(job.change || 'to be named')}</b></span>${job.branch ? `<span>Branch <b>${e(job.branch)}</b></span>` : ''}<span>Plan <b>${job.planMode === 'full' ? 'Full plan' : 'Next artifact'}</b></span></div>`;
    const idea =
      job.message || attachments
        ? `<div class="creation-idea">${job.message ? `<p class="creation-quote">${e(job.message)}</p>` : ''}${attachments}${facts}</div>`
        : '';
    // The stages read the files the agent has written, so they advance while the request runs.
    const artifactFiles = changes.find((change) => change.id === job.change)?.files || [];
    const artifacts = ['Proposal', 'Specs', 'Design', 'Tasks'];
    const pattern = { Proposal: /\/proposal\.md$/, Specs: /\/specs\/.+\.md$/, Design: /\/design\.md$/, Tasks: /\/tasks\.md$/ };
    const prefix = `openspec/changes/${job.change}/`;
    const written = artifacts.filter((name) => artifactFiles.some((file) => pattern[name].test(file)));
    const drafting = job.status === 'queued' ? '' : artifacts.find((name) => !written.includes(name)) || '';
    const tracked = job.planMode === 'full' ? artifacts : artifacts.slice(0, 1);
    const remaining = job.planMode === 'full' ? [] : artifacts.slice(1);
    // The column names the document each stage produced, because the marks already carry the state.
    const evidence = (name) => {
      const file = artifactFiles.find((item) => pattern[name].test(item)) || '';
      return file.startsWith(prefix) ? file.slice(prefix.length) : file;
    };
    const later = remaining.length
      ? `<li class="creation-step-later"><span class="creation-step-mark" aria-hidden="true"></span><span>Then, one at a time: <b>${e(remaining.join(' · '))}</b></span></li>`
      : '';
    const steps = ['queued', 'running', 'awaiting-input'].includes(job.status)
      ? `<ol class="creation-steps" aria-label="Planning documents">${tracked
          .map((name) => {
            const done = written.includes(name),
              active = name === drafting;
            const state = done ? evidence(name) : active ? (job.status === 'awaiting-input' ? 'waiting for you' : 'writing…') : 'queued';
            return `<li class="${done ? 'done' : active ? 'active' : 'pending'}"><span class="creation-step-mark" aria-hidden="true">${done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 12.7 10 16.4 17.8 7.9"/></svg>' : ''}</span><span>${name}</span><span class="creation-step-state"${state ? ` title="${e(state)}"` : ''}>${e(state)}</span></li>`;
          })
          .join('')}${later}</ol>`
      : '';
    const questions = renderQuestions ? renderQuestions(job, undefined, 'history') : '';
    const panel = `<section class="creation-panel" aria-label="Request status">${head}${idea}${steps}${blocking ? '<button type="button" class="button primary creation-queue-action" data-requests-toggle>View current request</button>' : ''}${questions}${job.result ? `<div class="studio-result ${job.status === 'failed' ? 'studio-error' : ''}">${markdown(job.result)}</div>` : ''}</section>`;
    return {
      header,
      content: `<section class="studio studio-creation" id="studio" data-studio data-stage="shape" data-pane="conversation" data-request-change="${e(job.change || '')}" data-request-status="${e(job.status)}" data-awaiting-input="${waiting}"><div class="creation-scroll"><div class="creation-col"><h1 class="creation-heading">${e(title)}</h1><p class="creation-lede">${e(lede)}</p>${panel}<footer class="creation-foot"><p class="creation-note">${e(note)}</p>${cancel}${actions ? `<div class="creation-actions">${actions}</div>` : ''}${draft.creationId ? '<p class="creation-note" data-draft-feedback role="status" aria-live="polite" hidden></p>' : ''}</footer></div></div></section>`,
    };
  }
  const pending = jobs.filter((item) => item.action === 'start-plan' && ['queued', 'running', 'awaiting-input'].includes(item.status));
  const scope = draft.id ? `draft-${draft.id}` : 'idea';
  return {
    header,
    content: `<section class="studio studio-creation" id="studio" data-studio data-stage="shape" data-pane="document"><div class="studio-creation-scroll" id="studio-canvas-body"><div class="studio-idea-layout"><section><h1>Start a new spec</h1><p class="studio-idea-intro">Describe what you want to build. Your agent will clarify the idea and create planning documents for you to review.</p>${rules ? renderRulesBanner(rules, { icon }) : ''}<form id="studio-create" class="studio-idea-form" data-lifecycle-form data-create-spec action="/api/lifecycle/actions" method="post" data-attachment-scope="${e(scope)}" data-preview="${e(scope)}" data-file="idea" data-comment-image-seeds="${e(JSON.stringify(draft.attachments || []))}"><input type="hidden" name="action" value="start-plan"><input type="hidden" name="draftId" value="${e(draft.id || '')}"><label for="studio-idea">What should change?</label><div class="studio-idea-box"><textarea id="studio-idea" name="message" maxlength="12000" rows="5" placeholder="Describe the feature, the problem it solves, and anything it must do." aria-describedby="studio-idea-paste-hint">${e(draft.message || '')}</textarea><div class="studio-idea-tools"><div class="studio-idea-attach"><button type="button" class="comment-image-add" data-comment-image-choose title="Attach files or paste text and images">${icon('attachment')}Attach files</button><span class="attachment-paste-hint" id="studio-idea-paste-hint">or paste images here</span><input type="file" data-comment-image-input multiple hidden></div><div class="comment-image-drafts" data-comment-images></div><div data-composer-feedback role="status" aria-live="polite"></div></div></div><div class="studio-idea-name"><label for="studio-change-name">Change name</label><input id="studio-change-name" name="change" required pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*" maxlength="80" placeholder="e.g. password-reset" value="${e(draft.change || '')}"><p class="studio-field-help">Planning documents will live in this change. The name cannot replace an existing change.</p></div><div class="studio-idea-name"><label for="studio-branch">Git branch <span class="muted">(optional)</span></label><input id="studio-branch" name="branch" maxlength="200" placeholder="e.g. feature/password-reset" value="${e(draft.branch || '')}"><p class="studio-field-help">Create or switch to this branch before the agent starts, including spec creation. Leave blank to use the current branch.</p></div><fieldset class="studio-generation"><legend>How much should the agent create?</legend><label><input type="radio" name="planMode" value="next" ${draft.planMode !== 'full' ? 'checked' : ''}><span><strong>Start with the next artifact</strong><small>For the default schema: create Proposal, review it, then continue to Specs, Design and Tasks.</small></span></label><label><input type="radio" name="planMode" value="full" ${draft.planMode === 'full' ? 'checked' : ''}><span><strong>Generate the full plan</strong><small>Create proposal, specs, design and tasks only, following this project’s schema. Stops after planning; no application code or tests are changed.</small></span></label></fieldset><p class="studio-field-help">The agent can ask questions before generating. This step creates planning documents; implementation comes later.</p><p class="studio-field-help" data-draft-save-state role="status">${draft.updatedAt ? 'Draft saved' : 'Your idea will be saved as a draft as you type.'}</p><button type="button" class="button danger" data-draft-delete="${e(draft.id || '')}" ${draft.updatedAt ? '' : 'hidden'}>Delete draft</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form>${rules ? renderRulesDialog(rules, { icon }) : ''}${pending.length ? `<section class="studio-pending-creations"><h2>Planning requests in progress</h2>${pending.map((item) => link(`${e(item.change)} · ${item.status === 'awaiting-input' ? 'Answer needed' : 'In progress'}`, { view: 'studio', new: '1', creation: item.id }, 'button')).join('')}</section>` : ''}</section><aside class="studio-creation-guide"><h2>What gets created</h2><p>For the default schema. Your agent follows the schema configured in this project.</p>${[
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
