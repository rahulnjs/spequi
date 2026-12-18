import { escape as e, markdown } from './specs.mjs';
import { renderPlanGit } from './plan-git.mjs';
import { hasVerificationReport } from './verification.mjs';
import { changeBranch, currentBranch } from './branches.mjs';

const feedback = '<div data-lifecycle-feedback role="status" aria-live="polite"></div>';

// The Workflow stage: each step from plan to archive, with its command and current status.
export async function renderWorkflow({ root, selected, state }, { icon, link, badge, action }) {
  const validation = state.validation;
  const report = state.jobs.find((job) => job.action === 'verify' && job.status === 'completed');
  const reportReady = Boolean(report && hasVerificationReport(report.result));
  const savedBranch = await changeBranch(root, selected.id);
  const branch = (await currentBranch(root)) || savedBranch;
  const stepCommands = {
    1: ['Agent skills', 'openspec-propose · openspec-update-change'],
    2: ['Agent skill, then review in Spequi', 'openspec-apply-change'],
    3: ['Local command', `openspec validate ${selected.id} --type change --strict --json --no-interactive`],
    4: ['Agent skill or read-only comparison', 'openspec-verify-change'],
    5: ['Agent skill', 'openspec-sync-specs'],
    6: ['Agent skill', 'openspec-archive-change'],
  };
  const step = (number, title, description, status, body) => {
    if (state.building) status = number === 1 ? (state.readiness?.planningComplete ? 'Ready to finish' : 'In progress') : 'Awaiting plan';
    const tone = ['Complete', 'Applied', 'Archived', 'Ready to finish'].includes(status)
      ? 'success'
      : ['In progress', 'Generating', 'Ready to review', 'Next'].includes(status)
        ? 'blue'
        : ['Awaiting plan', 'Run again'].includes(status)
          ? 'workflow-status-waiting'
          : status === 'Report missing'
            ? 'workflow-status-error'
            : '';
    return `<li class="workflow-step" data-step-state="${status === 'Complete' || status === 'Applied' || status === 'Archived' ? 'complete' : 'pending'}"><span class="workflow-step-number" aria-hidden="true">${number}</span><section><div class="workflow-step-heading"><div class="workflow-step-title"><h2>${title}</h2><code class="workflow-command-label" title="${e(stepCommands[number][1])}">${e({ 1: '/opsx-propose', 2: '/opsx-apply', 3: 'openspec validate', 4: '/opsx-verify', 5: '/opsx-sync', 6: '/opsx-archive' }[number])}</code></div>${badge(status, tone)}</div><p>${description}</p><div class="workflow-step-actions">${body}</div></section></li>`;
  };
  const publishPlan = state.readiness?.planningComplete ? await renderPlanGit(root, selected, Boolean(state.pending), icon) : '';
  const planStatus = selected.archived || state.readiness?.planningComplete ? 'Complete' : 'In progress';
  const planLink = link(
    'Open planning documents',
    { change: selected.id, view: 'rendered', doc: selected.files.find((file) => file.endsWith('/proposal.md')) || selected.files[0] },
    'button',
  );
  const diffLink = state.building
    ? '<button type="button" class="button" disabled>Open Files</button><p class="studio-blocker">Finish planning before reviewing file changes.</p>'
    : link(
        state.result?.applied ? 'Review applied changes' : state.result ? 'Review file diff' : 'Open Files',
        { change: selected.id, view: 'preview' },
        'button',
      );
  const validationBody = validation
    ? `<p>${badge(validation.stale ? (selected.archived ? 'Saved validation · earlier plan' : 'Plan changed; run again') : validation.valid ? 'Specification valid' : 'Findings to review', validation.valid && !validation.stale ? 'success' : '')}</p><time>${e(new Date(validation.checkedAt).toLocaleString())}</time>${validation.issues.length ? `<ul>${validation.issues.map((item) => `<li>${e(item.level || item.severity || 'Finding')}: ${e(item.message || '')}</li>`).join('')}</ul>` : ''}`
    : '';
  const reportStale =
    report &&
    (state.previewStale ||
      (state.result?.appliedAt && report.updatedAt < state.result.appliedAt) ||
      state.jobs.some(
        (job) =>
          ['start-plan', 'propose', 'plan-next', 'revise-plan', 'update-specs', 'sync-specs'].includes(job.action) &&
          job.status === 'completed' &&
          job.updatedAt > report.updatedAt,
      ));
  const reportBody =
    report && !reportReady
      ? `<p class="workflow-report-missing" role="status">${selected.archived ? 'No substantive report was saved for this run.' : 'The earlier run returned no report content. Run Check implementation again to get findings and inspected scope.'}</p>`
      : report
        ? `<details class="workflow-report" id="workflow-verification"><summary>${selected.archived ? 'Read saved verification report' : reportStale ? 'Earlier report · run again after changes' : 'Read verification report'}</summary><div class="prose studio-document">${markdown(report.result || 'Report completed without a summary.')}</div></details>`
        : '';
  const branchForm = selected.archived
    ? ''
    : `<details class="workflow-branch" id="workflow-branch"><summary>${icon('git')}<span>Branch: <strong>${e(branch || 'current branch')}</strong></span>${icon('chevron')}</summary><form id="change-branch-form" data-lifecycle-form action="/api/change-branch" method="post"><input type="hidden" name="change" value="${e(selected.id)}"><label for="change-branch">Git branch (optional)</label><div><input id="change-branch" name="branch" maxlength="200" value="${e(savedBranch)}" placeholder="feature/change-name" ${state.pending ? 'disabled' : ''}><button type="submit" class="button" ${state.pending ? 'disabled' : ''}>Save branch</button></div><p>The agent creates or switches to this branch before starting any request, including planning. Existing branches require confirmation.</p>${feedback}</form></details>`;
  const canvas = `<article class="studio-finish workflow-guide"><h1>${selected.archived ? 'Change archived' : 'From plan to finished change'}</h1><p>Plan first, review the proposed code, then apply it. Validation and verification are optional. Each step shows the command or agent skill it uses.</p>${branchForm}<ol class="workflow-steps">${step(1, 'Prepare the plan', 'Define what should change in the proposal, specs, design and tasks. Planning stops before application code is changed.', planStatus, planLink + publishPlan)}${step(2, 'Generate, review and apply', 'Generate the spec’s file changes in an isolated copy. Review the diff and its spec references, then apply when ready.', state.result?.applied ? 'Applied' : state.result ? 'Ready to review' : state.pending?.action === 'preview' ? 'Generating' : 'Next', diffLink)}${step(3, 'Validate the specification', 'Optional. Check the planning documents for OpenSpec format and consistency. This does not test application behavior.', validation && !validation.stale && validation.valid ? 'Complete' : 'Optional', validationBody + action('validate', validation ? 'Run validation again' : 'Validate specification'))}${step(4, 'Verify the implementation', 'Optional. Ask your agent to compare the implementation against the plan and report gaps. This runs only when you request it.', selected.archived && reportReady ? 'Recorded' : reportReady && !reportStale ? 'Complete' : report && !reportReady ? 'Report missing' : reportStale ? 'Run again' : 'Optional', reportBody + action('verify', 'Check implementation'))}${step(5, 'Sync the specifications', 'Optional before archive. Merge this change’s requirements into the project’s main specs while keeping the change active.', state.jobs.some((job) => job.action === 'sync-specs' && job.status === 'completed') ? 'Complete' : 'Optional', action('sync-specs'))}${step(6, 'Archive the change', 'Close the change when the work is complete. The archive workflow reviews task completion and spec conflicts before proceeding.', selected.archived ? 'Archived' : 'Finish', `${state.actions.archive?.enabled ? action('archive', 'Archive change') : state.actions['archive-override']?.enabled ? `${action('archive-override', 'Archive change')}<p class="studio-blocker">Some tasks are unfinished. Your agent will review them and ask before archiving.</p>` : action('archive', 'Archive change')}`)}</ol></article>`;
  const footer = state.building
    ? state.readiness?.planningComplete
      ? action('finish-planning', 'Finish planning', true)
      : '<p>Complete the planning documents to unlock the next steps.</p>'
    : selected.archived
      ? '<p>Archived documents and conversation remain available.</p>'
      : '<p>Choose a step above. Checks run only when you request them.</p>';
  return { canvas, footer };
}
