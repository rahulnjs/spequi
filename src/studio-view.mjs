import { renderPlanGit, planGitInfo, planPublished } from './plan-git.mjs';
import { escape as e, markdown } from './specs.mjs';
import { lifecycleState } from './lifecycle.mjs';
import { planVersions, planChanges } from './studio-plans.mjs';
import { renderPlanMarkdown } from './studio-documents.mjs';
import { renderReviewMarkdown, renderDocumentDiscussion } from './document-view.mjs';
import { documentHash, artifactReviewID, listComments, isCommentableArtifact, commentIsSent } from './review-store.mjs';
import { renderCreation } from './creation-view.mjs';
import { renderWorkflow } from './workflow-view.mjs';
import { conversation, jobQuestions, question } from './conversation-view.mjs';

const stages = [
  ['shape', 'Plan'],
  ['finish', 'Workflow'],
];
const feedback = '<div data-lifecycle-feedback role="status" aria-live="polite"></div>';
const elapsedLabel = (ms) =>
  ms >= 3600000
    ? `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`
    : ms >= 60000
      ? `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
      : `${Math.max(0, Math.round(ms / 1000))}s`;
const fields = (action, change) =>
  `<input type="hidden" name="action" value="${e(action)}"><input type="hidden" name="change" value="${e(change)}">`;

function documentDescription(text = '') {
  const section = text.match(/^#{1,6}\s+(?:Purpose|Overview|Why|Summary)\s*\r?\n+([\s\S]*?)(?=\n#{1,6}\s|$)/im)?.[1] || text;
  const paragraph =
    section
      .split(/\r?\n\s*\r?\n/)
      .map((part) => part.trim())
      .find((part) => part && !/^(?:#|```|<!--|[-*]\s|\|)/.test(part)) || 'Open this planning document.';
  const description = paragraph
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]*>|[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return description.length > 180 ? `${description.slice(0, 177)}…` : description;
}

export async function renderStudio({ root, selected, jobs, agent, params = {}, changes = [], draft, rules = null, getReadiness, getGitInfo }, helpers) {
  const { icon, link, badge } = helpers;
  if (!selected)
    return renderCreation({ jobs, params, agent, changes, draft, rules }, { ...helpers, renderQuestions: jobQuestions });
  const state = await lifecycleState(root, selected.id, { jobs, selected, getReadiness });
  // A new spec keeps its request page until the agent has written the first planning document.
  const firstPlan =
    state.pending?.action === 'start-plan'
      ? state.pending
      : (jobs || []).find(
          (job) =>
            job.action === 'start-plan' && job.change === selected.id && (job.id === params.creation || job.id === draft?.creationId),
        );
  if (firstPlan && !(selected.files || []).length)
    return renderCreation(
      { jobs, params: { ...params, creation: firstPlan.id }, agent, changes, draft, rules },
      { ...helpers, renderQuestions: jobQuestions },
    );
  const planningNotes = await listComments(root, artifactReviewID(selected.id));
  const isSent = commentIsSent(state.jobs, selected.id, artifactReviewID(selected.id));
  const stage = stages.some(([id]) => id === params.stage) ? params.stage : 'shape';
  const base = {
    change: selected.id,
    view: 'studio',
    stage,
    q: params.q,
    created: params.created,
    pane: params.pane === 'conversation' ? 'conversation' : 'document',
  };
  const stageLink = (label, values = {}, classes = '', extra = '') => link(label, { ...base, ...values }, classes, extra);
  const action = (name, label, primary = false, id = name) => {
    if (selected.archived) return '';
    const option = state.actions[name];
    return `<div class="studio-action"><form data-lifecycle-form id="studio-action-${e(id)}" action="/api/lifecycle/actions" method="post">${fields(name, selected.id)}<button type="submit" class="button ${primary ? 'primary' : ''}" ${option?.enabled ? '' : 'disabled'}>${e(label || option?.label || name)}</button>${feedback}</form>${option?.reason ? `<p class="studio-blocker">${e(option.reason)}</p>` : ''}</div>`;
  };
  let canvas = '',
    toolbar = '',
    footer = '',
    selectedPlan = '',
    followComplete = false,
    pushedPlan = false;
  if (stage === 'shape') {
    const versions = await planVersions(root, selected, jobs);
    const current = versions.current?.documents || {},
      previous = versions.previous?.documents || {};
    const documents = [...new Set([...Object.keys(current), ...Object.keys(previous)])];
    // When planVersions snapshot is empty (e.g. right after a new spec is created before the first capture),
    // fall back to the change's actual file list so the initial document renders and navigation works.
    const fileNames = documents.length ? documents : (selected.files || []).map((f) => f.split('/').at(-1));
    const following = state.jobs.find(
      (job) => job.id === params.follow && ['plan-next', 'propose'].includes(job.action) && job.status === 'completed',
    );
    const followedFile =
      following && versions.current?.hash === following.planAfter?.hash
        ? fileNames.find((name) => !(name in previous)) ||
          fileNames.find((name) => {
            const path = selected.files.find((f) => f.endsWith('/' + name));
            return current[path] !== previous[path];
          }) ||
          ''
        : '';
    followComplete = Boolean(following && state.readiness);
    const file =
      followedFile ||
      (fileNames.includes(params.plan)
        ? params.plan
        : params.created === '1'
          ? fileNames.find((name) => name === 'proposal.md') || fileNames[0]
          : fileNames.find((name) => name.startsWith('specs/')) || fileNames[0]);
    selectedPlan = file || '';
    const changes = versions.previous ? planChanges(previous, current) : [];
    const newSpec = params.created === '1';
    const compare = !newSpec && params.compare === '1' && Boolean(versions.previous);
    const files =
      state.readiness?.artifacts
        .filter((item) => item.status !== 'skipped')
        .map((item) => {
          const paths = state.readiness.artifactPaths[item.id]?.existingOutputPaths || [];
          return fileNames.filter((name) => paths.some((output) => output.replaceAll('\\', '/').endsWith('/' + name)));
        })
        .find((files) => files.includes(file)) || fileNames;
    const fileHint = files.every((name) => name.startsWith('specs/'))
      ? 'OpenSpec stores each capability in specs/<capability>/spec.md. Select one to review its requirement changes and scenarios.'
      : 'OpenSpec separates proposals, design, tasks, and capability specs. Select a document to review that part of the plan.';
    const fileLabel = (name) =>
      name
        .replace(/^specs\//, '')
        .replace(/\/spec\.md$/, '')
        .replace(/\.md$/, '');
    const displayLabel = (name) =>
      fileLabel(name)
        .replace(/[-_]/g, ' ')
        .replace(/^./, (letter) => letter.toUpperCase());
    const filePicker =
      files.length > 1
        ? `<div class="studio-artifact-file-picker"><button type="button" id="studio-plan-file" popovertarget="studio-plan-files" aria-controls="studio-plan-files" aria-expanded="false" aria-label="Choose planning document" aria-describedby="studio-plan-files-help" title="${e(file)}">${icon('file')}<span>${e(displayLabel(file))}</span>${icon('down')}</button><nav id="studio-plan-files" class="studio-artifact-file-menu" popover="auto" data-dropdown-panel aria-label="Planning documents">${files.map((name) => stageLink(`<span class="studio-artifact-option-copy"><strong class="studio-artifact-option-heading"><span class="studio-artifact-folder">${e(name.slice(0, name.lastIndexOf('/') + 1))}</span><span class="studio-artifact-filename">${e(name.split('/').at(-1))}</span></strong><small>${e(documentDescription(current[name] ?? previous[name]))}</small></span><span class="studio-artifact-choice-state">${name === file ? icon('check') : ''}</span>`, { plan: name, compare: params.compare }, name === file ? 'selected' : '', `aria-label="${e(name)}" data-dropdown-choice hx-sync="#workspace:replace"${name === file ? ' aria-current="page"' : ''}`)).join('')}<p class="studio-artifact-file-help" id="studio-plan-files-help">${e(fileHint)}</p></nav></div>`
        : '';
    toolbar = filePicker ? `<div class="studio-artifact-navigation">${filePicker}</div>` : '';
    const summary = changes.length
      ? `<details class="studio-change-summary" id="studio-change-summary"><summary>${changes.length} ${changes.length === 1 ? 'document changed' : 'documents changed'} in this revision</summary><ul>${changes.map((item) => `<li>${stageLink(e(item.file), { stage: 'shape', plan: item.file, compare: params.compare })}<span>${e(item.type)} · +${item.additions} −${item.deletions}</span></li>`).join('')}</ul><p>Highlights mark changed sections.</p><button type="button" class="text-button" data-studio-change-jump>Show first changed section</button></details>`
      : '';
    const notice = versions.pending
      ? '<p class="studio-notice">The agent is updating the plan. The last retained version remains visible until the request finishes.</p>'
      : versions.failed
        ? '<p class="studio-notice studio-error">The last planning request failed. Current files may include unfinished edits; review them before continuing.</p>'
        : '';
    const artifactPath = selected.files.find((name) => name.endsWith('/' + file));
    const artifact =
      file in current && isCommentableArtifact(selected, artifactPath)
        ? { file: artifactPath, kind: 'artifact', sourceHash: documentHash(current[file]) }
        : null;
    const allNotes = artifact ? await listComments(root, artifactReviewID(selected.id)) : [];
    const notes = allNotes.filter((note) => note.file === artifactPath);
    const document =
      file in current
        ? artifact
          ? `<div data-document-content data-source-hash="${artifact.sourceHash}"><article class="prose studio-document document-prose">${renderReviewMarkdown(current[file], { sourceHash: artifact.sourceHash, comments: notes, icon, sent: isSent, previous: versions.previous ? previous[file] || '' : undefined })}</article></div>${renderDocumentDiscussion({ artifact, change: selected, comments: notes, sent: isSent, compact: true }, { icon })}`
          : `<article class="prose studio-document">${renderPlanMarkdown(current[file], versions.previous ? previous[file] || '' : undefined)}</article>`
        : '<p class="studio-empty">This document was removed from the current revision.</p>';
    canvas = documents.length
      ? `${notice}${summary}${compare ? `<div class="studio-comparison"><section><h2>Previous · v${versions.previous.version}</h2><article class="prose studio-document">${file in previous ? markdown(previous[file]) : '<p>This document did not exist in this version.</p>'}</article></section><section><h2>Current · v${versions.current.version}</h2>${document}</section></div>` : document}`
      : `${notice}<div class="studio-empty"><h1>Plan this change</h1><p>Create the next artifact or generate the full plan, then revise it in the conversation.</p></div>`;
    footer = state.error
      ? action('refresh', 'Retry readiness', true)
      : !state.readiness
        ? ''
        : !state.readiness.planningComplete
          ? action('plan-next', state.readiness.nextArtifact ? `Create ${state.readiness.nextArtifact}` : 'Create next artifact', true)
          : action('finish-planning', 'Publish Spec', true);
    const wantsPush = params.plan === 'publish';
    const showPush = state.readiness?.planningComplete && (wantsPush || (!params.plan && !following));
    if (wantsPush) {
      // Keep the publish view across readiness refreshes instead of falling back to a document.
      selectedPlan = 'publish';
      toolbar = '';
      if (!state.readiness && !state.error) {
        canvas =
          '<section class="studio-plan-ready" aria-labelledby="studio-plan-ready-title"><h1 id="studio-plan-ready-title">Push spec files</h1><p>Checking the planning documents before showing the commit form…</p></section>';
        footer = '';
      }
    }
    if (showPush) {
      selectedPlan = 'publish';
      toolbar = '';
      // The stage reads Git itself: a card that only a later WebSocket frame can fill can stay empty forever.
      const pushInfo = await planGitInfo(root, selected);
      pushedPlan = await planPublished(root, selected, pushInfo);
      canvas = `<section class="studio-plan-ready" aria-labelledby="studio-plan-ready-title"><h1 id="studio-plan-ready-title">Push spec files</h1><p>Keep your proposal, specs, design and tasks together in your Git repository.</p>${await renderPlanGit(root, selected, Boolean(state.pending), icon, true, pushInfo)}</section>`;
      footer = state.building
        ? action('finish-planning', 'Publish Spec')
        : `<div class="studio-action"><form data-lifecycle-form id="studio-action-finish-push" action="/api/lifecycle/actions" method="post">${fields('finish-planning', selected.id)}<input type="hidden" name="finish" value="yes"><button type="submit" class="button primary">Finish planning</button>${feedback}</form></div>`;
    }
  } else {
    ({ canvas, footer } = await renderWorkflow({ root, selected, state, getGitInfo }, { icon, link, badge, action }));
  }
  if (state.pending) footer = '<button type="button" class="button" data-studio-conversation-jump>View progress</button>';
  const latestQuestion = state.pending?.status === 'awaiting-input';
  const planningComplete = Boolean(state.readiness?.planningComplete) && !state.building;
  const revisionAction = selected.files.length ? 'revise-plan' : 'plan-next';
  const composer = `<form ${state.pending || selected.archived ? 'hidden' : ''} class="studio-composer" data-attachment-scope="${artifactReviewID(selected.id)}" data-preview="${artifactReviewID(selected.id)}" data-file="conversation" data-attachment-blocked="${Boolean(state.pending || selected.archived || state.error)}" data-lifecycle-form data-studio-composer id="studio-composer" action="/api/lifecycle/actions" method="post">${fields(revisionAction, selected.id)}<label for="studio-message">Describe a revision or ask about this change</label><div class="studio-message-box"><textarea name="message" id="studio-message" rows="2" maxlength="12000" required ${selected.archived || state.pending ? 'disabled' : ''} placeholder="Describe what should change in the plan…" aria-describedby="studio-paste-hint"></textarea><p class="attachment-paste-hint" id="studio-paste-hint">Paste images here, or attach files.</p><div class="comment-image-drafts" data-comment-images></div><div data-composer-feedback role="status" aria-live="polite"></div><div class="studio-composer-end"><fieldset ${selected.archived || state.pending ? 'disabled' : ''}><legend>Conversation intent</legend><label><input type="radio" name="intent" value="${revisionAction}" checked><span>${icon('file')}Revise spec</span></label><label><input type="radio" name="intent" value="explore"><span>${icon('comment')}Ask a question</span></label></fieldset><div class="studio-send-actions"><button type="button" class="comment-image-add" data-comment-image-choose aria-label="Attach files" ${selected.archived || state.pending || state.error ? 'disabled' : ''} title="Attach files or paste text and images">${icon('attachment')}<span>Attach files</span></button><input type="file" data-comment-image-input multiple hidden><button type="submit" class="button primary" ${selected.archived || state.pending || state.error ? 'disabled' : ''}>Send ${icon('arrow')}</button></div></div></div>${state.error || selected.archived || state.pending ? `<p class="studio-blocker">${e(state.error || (selected.archived ? 'This change is archived and read-only.' : 'Answer or finish the current request before sending another message.'))}</p>` : ''}${feedback}</form>`;

  const header = draft?.creationId
    ? `<div class="studio-flow-controls"><button type="button" class="button danger" data-draft-delete="${e(draft.id)}" data-has-plan="true">Delete draft</button></div>`
    : '';
  const pendingQuestion = state.pending?.status === 'awaiting-input' ? state.pending.questions?.at(-1) : null;
  const pendingUpdate = state.jobs.find(
    (job) => job.action === 'update-specs' && job.change === selected.id && ['queued', 'running', 'awaiting-input'].includes(job.status),
  );
  const reviewScope = artifactReviewID(selected.id);
  const updateBlocked = Boolean(pendingUpdate) || selected.archived;
  const unsent = planningNotes.filter((note) => !isSent(note)).length;
  const updateForm = unsent
    ? `<form id="studio-update-spec" class="studio-update" method="post" action="/api/reviews/${e(reviewScope)}/update-specs" data-spec-update data-preview="${e(reviewScope)}" data-change="${e(selected.id)}" data-count="${unsent}" data-pending-status="${e(pendingUpdate?.status || '')}" data-blocked="${updateBlocked}"><button type="submit" class="button primary" title="Send every review comment to your agent in one revision" ${updateBlocked ? 'disabled' : ''}>${icon('spark')}<span data-update-label>Update spec · ${unsent}</span></button></form>`
    : '';
  const noteLocation = (note) =>
    note.side === 'file' ? 'Document note' : `L${note.start}${note.end !== note.start ? `–${note.end}` : ''}`;
  const noteCards = planningNotes.length
    ? `<section class="studio-notes" aria-label="Your planning comments">${planningNotes.map((note) => `<article class="studio-note" id="studio-note-${e(note.id)}" tabindex="-1"><header><span class="studio-note-who">You</span><span class="studio-note-where">on ${e(note.file.split('/').at(-1))} · ${e(noteLocation(note))}</span><time data-document-comment-time datetime="${e(note.createdAt)}">Saved</time></header><p class="studio-note-body">${e(note.body)}</p><footer>${link(`Open document ${icon('arrow')}`, { change: selected.id, view: 'studio', stage: 'shape', plan: note.file.split('/').slice(3).join('/'), comment: note.id }, 'text-button studio-note-open', `title="Open ${e(note.file)}"`)}${isSent(note) ? `<span class="studio-note-sent">${icon('check')}Sent</span>` : ''}</footer></article>`).join('')}</section>`
    : '';
  const commentCount = planningNotes.length ? `<span>${planningNotes.length} comment${planningNotes.length === 1 ? '' : 's'}</span>` : '';
  return {
    header,
    plan: selectedPlan,
    followComplete,
    content: `<section class="studio" id="studio" data-studio data-readiness-pending="${!selected.archived && !state.readiness && !state.error}" data-awaiting-input="${latestQuestion}" data-stage="${stage}" data-pane="${base.pane}"><nav class="studio-mobile-panes" aria-label="Studio panes"><button type="button" data-studio-pane="document" aria-pressed="${base.pane === 'document'}">Document</button><button type="button" data-studio-pane="conversation" aria-pressed="${base.pane === 'conversation'}">Conversation${latestQuestion ? ' · Answer needed' : ''}</button></nav><div class="studio-body" id="studio-body"><section class="studio-canvas" aria-label="${e(stages.find(([id]) => id === stage)[1])} canvas">${toolbar ? `<div class="studio-canvas-toolbar">${toolbar}</div>` : ''}<div class="studio-canvas-body" id="studio-canvas-body">${canvas}</div></section><aside class="studio-conversation" aria-label="Change conversation"><header><div><h2>Conversation</h2>${commentCount}</div><div class="studio-head-actions">${updateForm}<button type="button" class="button studio-expand" data-studio-expand aria-expanded="false" aria-controls="studio-body" aria-label="Expand conversation" title="Expand conversation">${icon('panel')}<span data-studio-expand-label hidden>Expand conversation</span></button></div></header><div class="studio-thread" id="studio-thread">${conversation(state.jobs, agent, icon)}${noteCards}</div>${composer}</aside></div><footer class="studio-footer"><div><strong>${latestQuestion ? 'Answer the question to continue' : planningComplete ? 'Planning is complete' : stage === 'shape' || state.building ? 'Finish planning to open Review' : selected.archived ? 'This change is archived' : 'Finish at your own pace'}</strong><span ${latestQuestion ? 'hidden' : ''}>${state.pending ? 'The current request and its progress stay in the conversation.' : planningComplete ? (pushedPlan ? 'The spec files are in Git. Finish planning to open Review.' : 'Push the spec files to keep the plan in your Git history.') : stage === 'shape' || state.building ? 'Planning documents are ready when all required artifacts have been created.' : 'Validation and verification are optional, separate actions.'}</span></div>${latestQuestion ? '<button type="button" class="button primary" data-studio-question-jump>Answer question</button>' : footer}<div class="studio-footer-feedback" id="studio-action-feedback" role="status" aria-live="polite"></div></footer>${pendingQuestion ? `<dialog class="agent-question-dialog" id="question-dialog" aria-label="Your agent needs an answer">${question(state.pending, pendingQuestion)}</dialog>` : ''}</section>`,
  };
}
