import { escape as e, markdown } from './specs.mjs';

const labels = {
  'commit-message': 'Commit message',
  explore: 'Question',
  'revise-plan': 'Spec revision',
  'update-specs': 'Review feedback',
  'plan-next': 'Next artifact',
  propose: 'Full plan',
  preview: 'Implementation preview',
  verify: 'Implementation verification',
  archive: 'Archive',
  'sync-specs': 'Sync specifications',
  'create-change': 'New change',
  'start-plan': 'New spec',
  impact: 'File impact',
};
const statusLabel = (value) =>
  ({
    queued: 'Waiting for agent',
    running: 'Working',
    'awaiting-input': 'Your answer is needed',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
  })[value] || value;
const workingLabel = {
  'update-specs': 'Applying your comments to the plan',
  'revise-plan': 'Revising the plan',
  'plan-next': 'Writing the next planning document',
  'start-plan': 'Drafting your plan',
  propose: 'Drafting your plan',
  preview: 'Writing the file changes',
  verify: 'Checking the implementation',
  'commit-message': 'Writing a commit message',
  impact: 'Checking affected files',
  'sync-specs': 'Syncing the specifications',
  archive: 'Archiving the change',
};
const feedback = '<div data-lifecycle-feedback role="status" aria-live="polite"></div>';
const questionIcon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.1 9a3 3 0 1 1 4.6 2.5c-.9.6-1.7 1.2-1.7 2.5"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>';
const isWaiting = (job, item) => job.status === 'awaiting-input' && !item.answeredAt && item.id === job.questions.at(-1).id;
export function question(job, item) {
  const id = e(item.id),
    waiting = isWaiting(job, item);
  const head = `<div class="studio-question-head"><span class="studio-question-icon">${questionIcon}</span><div><h3 class="studio-question-title">Your agent needs an answer</h3><p>The conversation is paused until you reply.</p></div></div>`;
  const options = item.options.length
    ? `<fieldset class="studio-options"><legend class="studio-options-legend">Answer</legend>${item.options.map((option, index) => `<label class="studio-choice"><input type="radio" name="choice" value="${e(option)}"><span class="studio-choice-key" aria-hidden="true">${String.fromCharCode(65 + index)}</span><span>${e(option)}</span></label>`).join('')}</fieldset>`
    : '';
  const form = `<form data-lifecycle-form id="studio-answer-${id}" action="/api/lifecycle/jobs/${job.id}/reply" method="post"><input type="hidden" name="questionId" value="${id}">${options}<label class="studio-reply-label" for="studio-reply-${id}">${item.options.length ? 'Additional context (optional)' : 'Your answer'}</label><textarea id="studio-reply-${id}" name="answer" rows="3" maxlength="6000" ${item.options.length ? '' : 'required'}></textarea><div class="studio-question-foot"><button type="button" class="studio-decide" data-lifecycle-skip>Let your agent decide</button><button class="button primary" type="submit">Reply & continue</button></div>${feedback}</form>`;
  const answer = item.skipped
    ? '<div class="studio-answer"><span class="studio-answer-label">Skipped</span><p class="studio-answer-text">Your agent decided this one and recorded the assumption.</p></div>'
    : `<div class="studio-answer"><span class="studio-answer-label">Your answer</span><p class="studio-answer-text">${e(item.answer)}</p></div>`;
  const waitingMarkup = waiting ? form : item.answeredAt ? answer : '<p class="muted">This request is no longer waiting for a reply.</p>';
  return `<section class="studio-question${item.answeredAt ? ' studio-question-answered' : ''}" ${waiting ? `data-studio-question="${id}" tabindex="-1" aria-labelledby="studio-question-${id}"` : ''}>${waiting ? head : ''}<div class="studio-question-body"><p class="studio-question-text" id="studio-question-${id}">${e(item.message)}</p>${waitingMarkup}</div></section>`;
}

export function jobQuestions(job, skip, part) {
  return (job.questions || [])
    .filter((item) => item.id !== skip && (!part || (part === 'waiting' ? isWaiting(job, item) : !isWaiting(job, item))))
    .map((item) => question(job, item))
    .join('');
}

const elapsedLabel = (ms) =>
  ms >= 3600000
    ? `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`
    : ms >= 60000
      ? `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
      : `${Math.max(0, Math.round(ms / 1000))}s`;
export function conversation(jobs, agent = {}, icon = () => '', options = {}) {
  const visible = jobs.filter((job) => !job.hiddenAt);
  if (!visible.length)
    return `<div class="studio-thread-placeholder">${icon('comment')}<strong>No conversation yet</strong><p>Questions, replies and updates for this change will appear here.</p></div>`;
  const pendingJobs = visible.filter((job) => ['queued', 'running', 'awaiting-input'].includes(job.status));
  const current = pendingJobs.length ? pendingJobs : [visible[0]];
  const previous = visible.filter((job) => !current.includes(job));
  const render = (job, historical = false) => {
    const pending = ['queued', 'running', 'awaiting-input'].includes(job.status);
    const active = ['queued', 'running'].includes(job.status);
    const ownerConnected = agent.queue?.active?.id === job.id ? agent.queue.active.ownerConnected : agent.connected;
    const title =
      job.status === 'queued'
        ? agent.queue?.status === 'blocked'
          ? 'Queue needs attention'
          : agent.queue?.active
            ? 'Waiting for the current request'
            : 'Waiting for your agent'
        : ownerConnected
          ? job.preparing
            ? 'Getting your request ready'
            : workingLabel[job.action] || 'Working on your request'
          : 'Your request is in progress';
    const latest = job.logs.at(-1)?.message || '';
    const started = Date.parse(job.createdAt || job.updatedAt);
    const elapsed =
      job.status === 'running' && Number.isFinite(started)
        ? `<time class="studio-progress-elapsed" datetime="${e(new Date(started).toISOString())}" data-elapsed="${e(new Date(started).toISOString())}" data-elapsed-live>${e(elapsedLabel(Date.now() - started))}</time>`
        : '';
    const narrative = latest
      ? `<p class="studio-voice">${job.status === 'running' ? `<span class="working-text">${e(latest)}</span>` : e(latest)}</p>`
      : '<p>Progress will appear here as the agent works.</p>';
    const progress =
      active && !options.compact
        ? `<div class="studio-progress" role="status"><span class="studio-progress-indicator" ${ownerConnected && job.status === 'running' ? 'data-working' : ''} aria-hidden="true"></span><div class="studio-progress-body"><div class="studio-progress-head"><strong>${e(title)}</strong>${elapsed}</div>${narrative}<p class="studio-progress-meta"><time datetime="${e(job.updatedAt)}">Updated ${e(new Date(job.updatedAt).toLocaleTimeString())}</time></p></div></div>`
        : '';
    const body = `${job.message || job.attachments?.length ? `<div class="studio-message studio-user"><strong>${e(options.ideaLabel || 'You')}</strong><p>${e(job.message)}</p>${(job.attachments || []).map((file) => (/^image\/(png|jpeg|webp)$/.test(file.type) ? `<a class="comment-image" href="${e(file.url)}" target="_blank" rel="noopener noreferrer" data-image-preview aria-haspopup="dialog"><img src="${e(file.url)}" alt="${e(file.name)}" loading="lazy"></a>` : `<a class="comment-image" href="${e(file.url)}" target="_blank" rel="noopener noreferrer"><span>${e(file.name)}</span></a>`)).join('')}</div>` : ''}<div class="studio-message studio-agent"><div class="studio-message-heading"><strong>${e(labels[job.action] || job.action)}</strong><span class="${job.status === 'failed' ? 'studio-error' : ''}">${e(statusLabel(job.status))}</span></div>${jobQuestions(job, undefined, 'history')}${progress}${job.result ? `<div class="studio-result ${job.status === 'failed' ? 'studio-error' : ''}">${markdown(job.result)}</div>` : ''}${pending && !options.compact ? `<form data-lifecycle-form id="studio-cancel-${job.id}" action="/api/jobs/${job.id}/cancel" method="post" ${job.status === 'running' ? `data-studio-stalled-action data-request-owner="${e(job.id)}" ${ownerConnected ? 'hidden' : ''}` : ''}><button type="submit" class="button"${job.status === 'running' ? ` title="${job.origin ? 'The local preview worker stopped. Ending this request frees the queue.' : 'Ending this request does not stop the agent process in your coding tool or undo its edits.'}"` : ''}>${job.status === 'running' ? 'End request' : 'Cancel request'}</button>${feedback}</form>` : ''}</div>`;
    return `<section class="studio-exchange" id="studio-job-${job.id}">${historical ? `<details class="studio-history" id="studio-history-${job.id}"><summary><strong>${e(labels[job.action] || job.action)}</strong><span class="${job.status === 'failed' ? 'studio-error' : ''}">${e(statusLabel(job.status))} · ${e(new Date(job.updatedAt).toLocaleTimeString())}</span></summary>${body}</details>` : body}</section>`;
  };
  const history = previous.length
    ? `<details class="studio-request-history" id="studio-request-history"><summary>${icon('clock')}<strong>History</strong><span>${previous.length}</span>${icon('chevron')}</summary><div class="studio-history-list">${previous
        .slice(0, 20)
        .map((job) => render(job, true))
        .join(
          '',
        )}${previous.length > 20 ? '<button type="button" class="text-button" data-requests-toggle>View all requests</button>' : ''}</div></details>`
    : '';
  return (
    [...current]
      .reverse()
      .map((job) => render(job))
      .join('') + history
  );
}
