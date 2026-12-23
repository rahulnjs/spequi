import { escape as e, markdown, changeState, jobMatchesChange } from './specs.mjs';
import path from 'node:path';
import { previewResult, livePreviewFile, readPreviewActivity } from './previews.mjs';
import { renderFileDiff } from './diff-view.mjs';
import { buildDiffRows } from './diffs.mjs';
import { highlightSource, renderTokens } from './highlighting.mjs';
import { listComments } from './review-store.mjs';
import { previewPlanChanged } from './lifecycle.mjs';
import { jobQuestions } from './conversation-view.mjs';
import { trackDiffFailure } from './analytics.mjs';
import { renderSourcePreviewTools } from './source-preview-view.mjs';

const elapsedLabel = (ms) =>
  ms >= 3600000
    ? `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`
    : ms >= 60000
      ? `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
      : `${Math.max(0, Math.round(ms / 1000))}s`;
const agoLabel = (stamp) => {
  const elapsed = Date.now() - Date.parse(stamp || '');
  if (!Number.isFinite(elapsed) || elapsed < 0) return '';
  const minutes = Math.round(elapsed / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
};

export async function getPreviewContext(root, params, jobs, selected) {
  const matching = jobs.filter((job) => job.action === 'preview' && (!selected || jobMatchesChange(job, selected)));
  const previews = matching.filter((job) => job.status === 'completed');
  const followed = matching.find((job) => job.id === params.follow && ['completed', 'failed', 'cancelled'].includes(job.status));
  const job = previews.find((job) => job.id === followed?.id) || previews.find((job) => job.id === params.job) || previews[0];
  const diffRequested = params.view === 'preview' || (params.view === 'studio' && params.stage === 'implement');
  let result = null;
  try {
    result = job ? await previewResult(root, job.id) : null;
  } catch (error) {
    if (job && diffRequested) await trackDiffFailure(root, job.id, 'unreadable_result');
    throw error;
  }
  if (job && diffRequested) {
    const reason = !result
      ? 'missing_result'
      : !Array.isArray(result.changes)
        ? 'invalid_result'
        : !result.changes.length && result.unsupported?.length
          ? 'unsupported_files'
          : !result.changes.length && !changeState(selected).complete
            ? 'empty_result'
            : null;
    if (reason) await trackDiffFailure(root, job.id, reason);
  }
  return {
    previews,
    job,
    result,
    followComplete: Boolean(followed),
    comments: job && result ? await listComments(root, job.id) : [],
    file: result?.changes.find((change) => change.file === params.file) || result?.changes[0],
    pending: matching.find((job) => ['queued', 'running', 'awaiting-input'].includes(job.status)),
    failure: matching[0]?.status === 'failed' ? matching[0] : null,
    workflowPending: jobs.find(
      (item) => selected && jobMatchesChange(item, selected) && ['queued', 'running', 'awaiting-input'].includes(item.status),
    ),
  };
}

export function changedFilesNavigation(context, params, selected, { link, icon }) {
  const { job, file, pending } = context;
  // While a request is in flight the list matches the generation state, not the previous preview.
  const result = pending ? null : context.result;
  const build = params.view === 'studio';
  // The sidebar lists files only once a diff exists; the empty case is the pane's job.
  if (!build && !result?.changes.length) return '';
  const destination = build ? { view: 'studio', stage: 'implement', pane: 'document', q: params.q } : { view: 'preview' };
  const label = (change) => {
    if (!build) return e(change.file);
    const segments = change.file.split('/'),
      name = segments.pop(),
      folder = segments.join('/');
    return `<span class="changed-file-basename">${e(name)}</span>${folder ? `<small class="changed-file-folder">${e(folder)}</small>` : ''}`;
  };
  const noFiles = changeState(selected).complete
    ? 'No saved file changes for this change.'
    : 'Generate a file diff to see the implementation changes.';
  return `<div class="nav-heading separated"><span>Files changed</span><span>${result?.changes.length || 0}</span></div>${build ? '' : `<div class="file-filter">${icon('search')}<input id="file-filter" type="search" aria-label="Filter changed files" placeholder="Filter files…"></div>`}<nav class="changed-files-nav ${build ? 'studio-changed-files' : ''}" aria-label="Changed files" ${build ? 'tabindex="-1"' : ''} data-preview-job="${e(job?.id || '')}">${result?.changes.length ? result.changes.map((change) => link(`<span class="file-state ${change.type}">${change.type[0].toUpperCase()}</span><span class="changed-file-name">${label(change)}</span><span class="file-line-count"><span class="diff-add">+${change.additions}</span><span class="diff-remove">−${change.deletions}</span></span>`, { change: selected?.id, ...destination, job: job.id, file: change.file, mode: params.mode, wrap: params.wrap }, `changed-file-link ${change.file === file?.file ? 'selected' : ''}`, `data-file-path="${e(change.file)}" title="${e(change.file)}" hx-sync="#workspace:replace"${change.file === file?.file ? ' aria-current="page"' : ''}`)).join('') : `<p class="nav-empty">${noFiles}</p>`}</nav>${build ? '' : '<p class="nav-empty" id="file-filter-empty" hidden>No files match this filter.</p>'}`;
}

async function liveRows(before, after, file) {
  const { unified } = buildDiffRows(before, after);
  const first = unified.findIndex((row) => row.type !== 'context');
  if (first < 0) return { rows: '', from: 1, to: 1 };
  let last = unified.length - 1;
  while (last > first && unified[last].type === 'context') last--;
  const window = unified.slice(Math.max(0, first - 1), last + 2);
  const [oldCode, newCode] = await Promise.all([highlightSource(before, file), highlightSource(after, file)]);
  const rows = window.slice(0, 22).map((row) => {
    const number = row.type === 'deletion' ? row.oldNumber : row.newNumber;
    const highlighted = row.type === 'deletion' ? oldCode : newCode;
    return `<div class="diff-row ${row.type}"><span class="line-number">${number}</span><code>${renderTokens(highlighted.lines[number - 1] || [{ content: row.line }], [], row.type)}</code></div>`;
  });
  if (window.length > rows.length) rows.push('<div class="diff-row context"><span class="line-number"></span><code>…</code></div>');
  return {
    rows: rows.join(''),
    from: unified[first].oldNumber || unified[first].newNumber,
    to: unified[last].newNumber || unified[last].oldNumber,
  };
}

const openspecArtifactLog = (message) =>
  /(^|[\s(`'"])(?:openspec[\\/]|(?:proposal|design|tasks|spec)\.md\b|\.openspec\.yaml)/i.test(String(message || ''));
const staleAfter = 45000;
const stepClock = (at, started) => {
  const seconds = Math.max(0, Math.floor((Number(at) - started) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};
const generationRail = (icon, phase, ageLabel) => {
  const items = [
    ['copy', 'Copying project', 'Copy ready'],
    ['explore', 'Exploring', 'Exploring'],
    ['edit', 'Editing', 'Editing'],
    ['ready', 'Diff ready', 'Diff ready'],
  ];
  const order = Math.max(
    0,
    items.findIndex((item) => item[0] === phase),
  );
  return `<div class="steps">${items.map((item, index) => `${index ? '<span class="step-arrow" aria-hidden="true">›</span>' : ''}${index === order ? `<span class="step now">${item[1]}</span>` : index < order ? `<span class="step done">${icon('check')}${item[2]}</span>` : `<span class="step">${item[2]}</span>`}`).join('')}${ageLabel ? `<span class="step-age">${e(ageLabel)}</span>` : ''}</div>`;
};

async function liveGeneration({ title, description, elapsed, live, activity = [], pending, icon }) {
  const window = live ? await liveRows(live.before, live.after, live.file) : null;
  const started = Date.parse(pending.createdAt) || Date.now();
  const running = pending.status === 'running';
  const steps = activity.filter((step) => step && typeof step.verb === 'string' && Number.isFinite(step.at));
  const logs = (pending.logs || []).filter((entry) => entry && typeof entry.message === 'string' && !openspecArtifactLog(entry.message));
  const rows = (steps.length ? steps : logs)
    .slice(-9)
    .map((step) =>
      step.verb
        ? { at: step.at, verb: step.verb, target: step.target || '' }
        : { at: Number.isFinite(Date.parse(step.at)) ? Date.parse(step.at) : started, verb: '', target: step.message },
    );
  const lastStep = steps.at(-1),
    lastLog = logs.at(-1);
  const lastActivity = Math.max(
    started,
    lastStep ? (Number.isFinite(lastStep.endedAt) ? lastStep.endedAt : lastStep.at) : 0,
    Date.parse(lastLog?.at || '') || 0,
  );
  const age = Math.max(0, Date.now() - lastActivity);
  const stale = running && age >= staleAfter;
  const status = stale
    ? 'Still working'
    : { queued: 'Queued', running: 'Working', 'awaiting-input': 'Answer needed' }[pending.status] || pending.status;
  if (running && !pending.origin) {
    title = 'Generating the file diff';
    description = window
      ? 'Your agent is writing files in a separate copy. The diff updates as it goes.'
      : stale
        ? 'Your agent is still working in a separate copy. The diff appears here as soon as a file is written.'
        : 'Your agent is reading the plan and source files in a separate copy. The diff appears as soon as a file is written.';
  }
  let statusActivity;
  if (stale) statusActivity = 'Long commands may stay quiet';
  else if (window)
    statusActivity = `${live.created ? 'Creating' : 'Editing'} ${path.basename(live.file)} · ${live.count} ${live.count === 1 ? 'file' : 'files'}`;
  else if (lastStep) statusActivity = `${lastStep.verb}${lastStep.target ? ` ${lastStep.target}` : ''}`;
  else statusActivity = lastLog?.message || (running ? 'Working in a separate copy of the project.' : 'Your request is queued.');
  const head = window
    ? `<span class="file-state ${live.created ? 'added' : 'modified'}">${live.created ? 'A' : 'M'}</span><code>${e(live.file)}</code><span class="filecard-count">${live.count} ${live.count === 1 ? 'file' : 'files'}</span>`
    : '';
  const card = window
    ? `<section class="filecard"><header class="filecard-head">${head}</header><pre class="filecard-diff">${window.rows || '<div class="diff-row context"><span class="line-number"></span><code>Full diff appears when generation finishes.</code></div>'}</pre><footer class="filecard-foot">${icon('git')}Live diff while the agent writes · updates every few seconds</footer></section>`
    : `<section class="filecard">${generationRail(icon, pending.status === 'queued' ? 'copy' : 'explore', pending.status === 'queued' ? '' : `step ${elapsedLabel(age)} ago`)}<div class="feed">${rows.length ? rows.map((row, index) => `<div class="feed-row${running && !stale && index === rows.length - 1 ? ' now' : ''}"><span class="t">${stepClock(row.at, started)}</span>${row.verb ? `<span class="verb">${e(row.verb)}</span>` : ''}<span class="target">${e(row.target)}</span></div>`).join('') : `<div class="feed-row"><span class="target">${running ? 'Working in a separate copy of the project.' : 'Waiting for your agent to pick up the request.'}</span></div>`}</div></section>`;
  return `<div class="gen"><div class="gen-hero">${icon('git')}<h1>${e(title)}</h1><p>${e(description)}</p></div><div class="gen-status${stale ? ' stale' : ''}"><span class="live-dot${running && !stale ? ' on' : ''}" aria-hidden="true"></span><strong>${e(status)}</strong><span class="sep" aria-hidden="true"></span><span class="activity${running && !stale ? ' working-text' : ''}">${e(statusActivity)}</span>${elapsed}</div>${card}<div id="preview-feedback" role="status" aria-live="polite"></div></div>`;
}

function generateForm(selected, pending, icon, label = 'Generate file diff', options = {}) {
  if (!selected || selected.archived) return '';
  const {
    sourcePreview = '',
    confirm = null,
    formId = 'generate-diff-form',
    formClass = 'generate-diff-form',
    buttonId = 'generate-file-diff',
    buttonClass = 'button primary',
    buttonRole = '',
    buttonHtml = '',
  } = options;
  const confirmAttrs = confirm
    ? ` data-regenerate-confirm ${Object.entries(confirm)
        .map(([name, value]) => `data-regenerate-${name}="${e(typeof value === 'string' ? value : JSON.stringify(value))}"`)
        .join(' ')}`
    : '';
  const source = sourcePreview ? `<input type="hidden" name="sourcePreview" value="${e(sourcePreview)}">` : '';
  const submit = pending ? 'Generating diff…' : buttonHtml || e(label);
  return `<form${formId ? ` id="${formId}"` : ''} class="${formClass}" data-lifecycle-form action="/api/jobs" method="post"${confirmAttrs}><input type="hidden" name="action" value="preview"><input type="hidden" name="change" value="${e(selected.id)}">${source}<button type="submit" class="${buttonClass}"${buttonId ? ` id="${buttonId}"` : ''}${buttonRole ? ` role="${buttonRole}"` : ''} ${pending ? 'disabled' : ''}>${submit}</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form>`;
}

const commentCard = (comment) => ({
  label: `${comment.file} · ${comment.side === 'file' ? 'File note' : `${comment.side === 'current' ? 'Current' : comment.side === 'proposed' ? 'Proposed' : 'Document'} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}`}`,
  body: comment.body,
});
const commentLocation = (comment) =>
  comment.side === 'file'
    ? `${comment.file} · file note`
    : `${comment.file} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}`;

function regenerateMenu(selected, icon, { count, generated }) {
  if (!selected || selected.archived) return '';
  const confirm = {
    title: 'Regenerate this diff?',
    copy: 'The spec hasn’t changed since this preview was generated. Your agent will implement the same spec again in a separate copy.',
    state: 'Spec unchanged',
    meta: `${count} changed files in the current preview${generated ? ` · generated ${generated}` : ''}`,
    note: 'You’ll see the standard diff generation view while the new diff runs. Nothing is written to your project until you apply it.',
    action: 'Regenerate diff',
  };
  const form = generateForm(selected, false, icon, 'Regenerate diff', {
    formId: '',
    formClass: 'preview-more-item',
    buttonId: 'regenerate-diff-menu',
    buttonClass: 'preview-more-item-button',
    buttonRole: 'menuitem',
    buttonHtml: '<strong>Regenerate diff</strong><small>Spec unchanged · ask your agent for a fresh implementation</small>',
    confirm,
  });
  return `<div class="preview-more-wrap"><button type="button" class="button preview-more-toggle" data-preview-more aria-label="More actions" aria-haspopup="menu" aria-expanded="false">${icon('more')}</button><div class="preview-more-menu" role="menu" hidden>${form}</div></div>`;
}

function versionForm({ params, selected, context }, compact = false) {
  const { previews, job, file } = context;
  return `<form class="diff-version-form" action="/" hx-get="/" hx-target="#workspace" hx-swap="outerHTML" hx-push-url="true" hx-trigger="change"><input type="hidden" name="change" value="${e(selected?.id || '')}"><input type="hidden" name="view" value="preview"><input type="hidden" name="mode" value="${params.mode === 'split' ? 'split' : 'unified'}"><input type="hidden" name="file" value="${e(file?.file || '')}"><input type="hidden" name="wrap" value="${e(params.wrap || '1')}"><label for="diff-version">Preview</label><select name="job" id="diff-version" aria-label="Implementation preview version">${previews.map((preview, index) => `<option value="${e(preview.id)}" ${preview.id === job.id ? 'selected' : ''} title="${e(new Date(preview.updatedAt).toLocaleString())}">${compact ? (index === 0 ? 'Latest preview' : `Preview ${previews.length - index}`) : `${index === 0 ? 'Latest · ' : ''}${e(new Date(preview.updatedAt).toLocaleString())}`}</option>`).join('')}</select></form>`;
}

function applyForm(job, result, icon, blocked = false) {
  return `<form data-apply-form hx-post="/api/previews/${job.id}/apply" hx-target="#apply-feedback"><button class="button primary" id="apply-${job.id}" ${blocked || result.applied || result.unsupported.length || !result.changes.length ? 'disabled' : ''}>${icon('check')} ${result.applied ? 'Changes applied' : 'Apply changes'}</button></form>`;
}

function completedEmpty(selected, { icon, link, empty }, saved = false, failure = null, pending = null) {
  const artifactLink = (name, label, className) => {
    const doc = selected.files.find((file) => !file.includes('/specs/') && file.endsWith(`/${name}.md`));
    return doc ? link(label, { change: selected.id, doc, view: 'rendered' }, className) : '';
  };
  const copy = `${selected.progress.done} of ${selected.progress.total} tasks are checked off. ${saved ? 'This preview contains no file changes.' : 'No file preview has been saved for this change.'} Review the plan and completed tasks before archiving.`;
  const actions = `<div class="completed-change-actions">${artifactLink('proposal', 'Review proposal', 'button primary')}${artifactLink('tasks', 'Review tasks', 'button')}</div>`;
  const generate = !selected.archived
    ? `<details class="completed-diff-option" id="completed-diff-option"><summary>Need a file diff?</summary><p>Generate a preview from the current project. Completed tasks may produce no new file changes.</p>${generateForm(selected, pending, icon, 'Generate review diff')}</details>`
    : '';
  const error = failure
    ? `<p class="error-message">Previous attempt failed: ${e(failure.result || 'Retry with your agent attached.')}</p>`
    : '';
  return `<div class="diff-empty-state completed-change-state">${empty('All tasks are complete', copy, 'check', `${actions}${generate}${error}`)}</div>`;
}

export async function renderPreview({ root, params, selected, agent, context, compact = false }, { icon, link, badge, empty }) {
  const { job, result, file, pending, failure } = context;
  const pendingQuestion =
    pending?.status === 'awaiting-input'
      ? `<section class="diff-agent-question" id="diff-agent-question" tabindex="-1"><h3>Your agent needs an answer</h3>${jobQuestions(pending)}</section>`
      : '';
  const tools =
    selected && !selected.archived ? await renderSourcePreviewTools(root, selected, Boolean(result), context.workflowPending, icon) : '';
  // A request in flight always shows the same generation state as a first run, never a stale diff.
  if (!job || pending) {
    if (!pending && changeState(selected).complete)
      return (
        completedEmpty(selected, { icon, link, empty }, false, failure) +
        tools +
        '<div id="preview-feedback" role="status" aria-live="polite"></div>'
      );
    const title =
      pending?.status === 'awaiting-input'
        ? 'Your agent needs your input.'
        : pending
          ? pending.origin
            ? 'Preparing proposed file changes.'
            : pending.status === 'running'
              ? 'Your agent is generating the file diff.'
              : 'File diff queued.'
          : 'No implementation diff yet.';
    const description =
      pending?.status === 'awaiting-input'
        ? 'Answer below to continue generating your file diff.'
        : pending
          ? pending.origin
            ? 'Proposed changes are being prepared in a separate project copy.'
            : pending.status === 'running'
              ? 'This can take a few minutes. Your file diff will appear here when ready.'
              : 'Your agent will pick up this request when available.'
          : selected?.archived
            ? 'No file preview was saved for this archived change.'
            : 'Generate an implementation preview, then review its proposed file changes here.';
    const started = pending ? Date.parse(pending.createdAt) : NaN;
    const elapsed = Number.isFinite(started)
      ? `<time class="diff-generation-elapsed" datetime="${e(new Date().toISOString())}" data-elapsed="${e(new Date(started).toISOString())}" data-elapsed-live>${e(elapsedLabel(Date.now() - started))}</time>`
      : '';
    // Every requested diff renders here, with the agent's live file once it writes one.
    if (pending) {
      const [live, activity] =
        pending.status === 'running'
          ? await Promise.all([livePreviewFile(root, pending.id), readPreviewActivity(root, pending.id)])
          : [null, []];
      return (await liveGeneration({ title, description, elapsed, live, activity, pending, icon })) + pendingQuestion;
    }
    const attach =
      !agent.connected && selected && !selected.archived
        ? '<p class="diff-agent-note">No agent connected. Preview requests will wait in the queue.</p>'
        : '';
    const error = failure
      ? `<p class="error-message">Previous attempt failed: ${e(failure.result || 'Retry with your agent attached.')}</p>`
      : '';
    return `<div class="diff-empty-state">${empty(title, description, 'git', `<div class="diff-empty-actions">${generateForm(selected, null, icon)}</div>${attach}<p class="diff-scope-note">Makes the spec’s file changes in a separate copy. Validation and testing are separate steps.</p>${error}<div id="preview-feedback" role="status" aria-live="polite"></div>`)}</div>${tools}`;
  }
  if (!result)
    return `<div class="diff-empty-state">${empty('Preview files unavailable', 'Generate a fresh file diff to continue reviewing.', 'git', `<div class="diff-empty-actions">${generateForm(selected, pending, icon)}</div>`)}</div>`;
  const fileDiff = file
    ? await renderFileDiff({ root, job, file, result, selected, params, compact, comments: context.comments }, { icon, link, badge })
    : '';
  const additions = result.changes.reduce((total, change) => total + change.additions, 0);
  const deletions = result.changes.reduce((total, change) => total + change.deletions, 0);
  const versions = versionForm({ params, selected, context });
  const noChanges = changeState(selected).complete
    ? completedEmpty(selected, { icon, link, empty }, true, null, pending)
    : empty(
        'No file changes were produced',
        job.origin
          ? 'The proposed content matches the saved baseline. Review the result or generate another preview.'
          : 'The agent completed without modifying eligible text files. Review its result or generate another preview.',
      );
  const diffComments = context.comments || [];
  const commented = diffComments.length > 0 && !result.applied;
  const stale = selected ? await previewPlanChanged(root, selected, job, result) : false;
  const blocked = selected?.archived || stale || commented || context.workflowPending;
  const reason = selected?.archived
    ? 'This change is archived.'
    : commented
      ? 'This diff has review comments. Regenerate with comments before applying.'
      : stale
        ? 'The spec changed. Generate a fresh file diff before applying.'
        : context.workflowPending
          ? 'Wait for the current request to finish before applying.'
          : '';
  const staleDiff = stale && !selected?.archived;
  const commentedDiff = commented && !selected?.archived;
  const generated = agoLabel(job.completedAt || job.updatedAt);
  // A stale diff says it in one line instead of offering an action that cannot run.
  const staleStrip = `<div class="stale-diff-strip"><span class="stale-diff-mark" aria-hidden="true">!</span><div class="stale-diff-copy"><strong>This diff is out of date</strong><p>The spec changed after these changes were generated. Regenerate before applying anything.</p></div><p class="stale-diff-meta"><strong>${result.changes.length}</strong> changed files <span class="diff-add">+${additions}</span> <span class="diff-remove">−${deletions}</span>${generated ? ` · generated ${e(generated)}` : ''}</p>${generateForm(selected, pending, icon, 'Regenerate diff')}<div id="preview-feedback" role="status" aria-live="polite"></div><div id="apply-feedback" role="status"></div></div>`;
  const commentCount = diffComments.length;
  const moreComments = commentCount > 1 ? commentCount - 1 : 0;
  const commentConfirm = {
    title: commentCount === 1 ? 'Regenerate with this comment?' : 'Regenerate with these comments?',
    copy: stale
      ? `The spec changed. Your agent will implement the current spec again in a separate copy, addressing your diff ${commentCount === 1 ? 'comment' : 'comments'}.`
      : `The spec hasn’t changed. Your agent will implement it again in a separate copy, this time addressing your diff ${commentCount === 1 ? 'comment' : 'comments'}.`,
    state: `${stale ? 'Spec changed' : 'Spec unchanged'} · ${commentCount} ${commentCount === 1 ? 'comment' : 'comments'}`,
    meta: `${diffComments[0] ? `${commentLocation(diffComments[0])}${moreComments ? ` + ${moreComments} more` : ''} · ` : ''}current preview has ${result.changes.length} changed files`,
    note: 'You’ll see the standard diff generation view while the new diff runs. Nothing is written to your project until you apply it.',
    action: 'Regenerate diff',
    comments: diffComments.slice(0, 3).map(commentCard),
  };
  const commentStrip = `<div class="stale-diff-strip"><span class="stale-diff-mark" aria-hidden="true">!</span><div class="stale-diff-copy"><strong>This diff has review comments</strong><p>${stale ? 'The spec changed and this diff has review comments. Regenerate to address both before applying anything.' : 'Your agent needs to address them in a fresh diff. Regenerate before applying anything.'}</p></div><p class="stale-diff-meta"><strong>${result.changes.length}</strong> changed files <span class="diff-add">+${additions}</span> <span class="diff-remove">−${deletions}</span></p>${generateForm(selected, pending, icon, `Regenerate with comments · ${commentCount}`, { sourcePreview: job.id, confirm: commentConfirm })}<div id="preview-feedback" role="status" aria-live="polite"></div><div id="apply-feedback" role="status"></div></div>`;
  const blockedStrip = commentedDiff ? commentStrip : staleDiff ? staleStrip : '';
  const lastFailure =
    failure && failure.createdAt > job.createdAt
      ? `<p class="error-message">The latest diff request failed: ${e(failure.result || 'Check your coding session and retry.')}</p>`
      : '';
  const provenance =
    blockedStrip ||
    `<div class="source-preview-status guided-file-actions"><span><strong>${job.origin === 'model' ? `Model proposal · ${e(job.model)}` : job.origin ? 'Imported patch' : result.applied ? 'Code changes applied' : 'Review your code changes'}</strong><small>${e(job.validation?.message || `${result.changes.length} changed files · ${result.applied ? 'Saved in your project' : 'Your project has not changed'}${result.taskUpdates?.length ? ' · Includes task completion updates' : ''}`)}</small></span><div class="preview-followup">${result.applied ? link('Continue', { change: selected?.id, view: 'workflow' }, 'button') : ''}${applyForm(job, result, icon, blocked)}${regenerateMenu(selected, icon, { count: result.changes.length, generated })}</div>${reason ? `<p class="preview-blocker">${e(reason)}</p>` : ''}</div>`;

  if (compact)
    return `${provenance}<div class="compact-review-feedback">${lastFailure}${pendingQuestion}${blockedStrip ? '' : '<div id="preview-feedback" role="status" aria-live="polite"></div><div id="apply-feedback" role="status"></div>'}${pending ? '<p class="muted diff-pending-note">A new diff is being generated. This completed preview stays available while you wait.</p>' : ''}${result.unsupported.length ? `<p class="error-message">Unsupported binary or oversized changes: ${e(result.unsupported.join(', '))}. Apply is disabled.</p>` : ''}</div><section class="diff-panel">${fileDiff || noChanges}</section>${tools}`;
  return `${blockedStrip || `<div class="review-intro file-review-intro"><div class="file-review-title"><h2>File review ${badge(result.applied ? 'Applied' : 'Ready for review', 'success')}</h2>${versions}</div><div class="preview-actions"><span><strong>${result.changes.length}</strong> changed files <span class="diff-add">+${additions}</span> <span class="diff-remove">−${deletions}</span></span>${applyForm(job, result, icon, blocked)}${regenerateMenu(selected, icon, { count: result.changes.length, generated })}</div><div id="preview-feedback" role="status" aria-live="polite"></div><div id="apply-feedback" role="status"></div>${pending ? '<p class="muted diff-pending-note">A new diff is being generated. This completed preview stays available while you wait.</p>' : ''}${result.unsupported.length ? `<p class="error-message">Unsupported binary or oversized changes: ${e(result.unsupported.join(', '))}. Apply is disabled.</p>` : ''}</div>`}${lastFailure}${pendingQuestion}<section class="diff-panel">${fileDiff || noChanges}</section>${tools}`;
}
