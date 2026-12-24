import { isPlanningDraft } from './drafts.mjs';
import { commentImages } from './review-images.mjs';
import { exists, readJSON, runtime } from './files.mjs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { renderReviewMarkdown, renderReviewSource, renderDocumentDiscussion } from './document-view.mjs';
import { documentHash, isCommentableArtifact, artifactReviewID, listComments, commentIsSent } from './review-store.mjs';
import { escape as e, markdown, readArtifact, requirementDiffs, changeState, jobMatchesChange } from './specs.mjs';
import { renderReviewContext } from './review-view.mjs';
import { getPreviewContext, renderPreview, changedFilesNavigation } from './preview-view.mjs';
import { renderStudio } from './studio-view.mjs';
import { readRules } from './project-rules.mjs';
import { renderRulesPage, renderRulesSide, highlightRules } from './rules-view.mjs';
import { requestHistory, renderRequestHistory } from './history-view.mjs';
import { icon } from './icons.mjs';
import { emailDomain, feedbackEndpoint, issuesURL, sber } from './edition.mjs';
export { icon };

function url(params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  return `/?${query}`;
}
function link(label, params, className = '', extra = '') {
  return `<a href="${e(url(params))}" hx-get="${e(url(params))}" hx-target="#workspace" hx-swap="outerHTML" hx-push-url="true" class="${className}" ${extra}>${label}</a>`;
}
function badge(label, type = '') {
  return `<span class="badge ${type}">${e(label)}</span>`;
}
function progressBar(progress) {
  return `<span class="progress-track" aria-label="${progress.done} of ${progress.total} tasks complete"><span style="width:${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%"></span></span>`;
}
function bootScreen({ startedAt, url, specs }) {
  const check =
    '<svg class="boot-check" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17 19 7"/></svg>';
  const glyph =
    '<svg class="boot-glyph" aria-hidden="true" viewBox="0 0 32 32"><path class="boot-glyph-layer" d="M6 11 16 5 26 11 16 17Z"/><path class="boot-glyph-layer boot-glyph-mid" d="M6 17 16 23 26 17"/><path class="boot-glyph-layer boot-glyph-bot" d="M6 23 16 29 26 23"/><path class="boot-glyph-loop" d="M16 5 6 11 16 17 26 11Z" pathLength="100"/></svg>';
  const step = (number, label, detail = '', key = '') =>
    `<li class="boot-step" data-boot-step="${number}"><span class="boot-mark" aria-hidden="true">${check}<i class="boot-dot"></i></span><span class="boot-label">${label}</span><span class="boot-detail"${key ? ` data-boot-detail="${key}"` : ''}>${detail}</span></li>`;
  const normal = `<div class="boot-default" data-boot-default><div class="boot-hero"><div class="boot-hero-copy"><h1>Opening your workspace</h1><p class="boot-lede">Spequi opens first. Your agent joins it from the terminal.</p></div>${glyph}</div><ol class="boot-steps">${step(1, 'Workspace ready', 'Local server')}${step(2, 'Reading specs', e(specs))}${step(3, 'Checking MCP connections', '', 'mcps')}${step(4, 'Connecting your agent', '', 'agent')}${step(5, 'Listening for requests')}</ol><div class="boot-stall" data-boot-stall hidden><strong>Your agent isn’t connected yet</strong><p>Run <code>spequi</code> in your agent’s terminal to carry on. This page picks up by itself once it connects.</p><button type="button" class="boot-skip" data-boot-skip>Browse without an agent</button></div></div>`;
  const approval = `<div class="boot-approval-view" data-boot-approval-view hidden><span class="boot-approval-status"><i></i>Connecting your agent · waiting for you</span><div class="boot-hero"><div class="boot-hero-copy"><h1>Approve the command to continue</h1><p class="boot-lede">Your agent paused before connecting. Spequi keeps opening by itself once you approve.</p></div>${glyph}</div><section class="boot-approval" role="alertdialog" aria-labelledby="boot-approval-title"><div class="boot-approval-head"><span class="agent-attention-icon" aria-hidden="true">${icon('agent')}</span><strong data-boot-approval-agent>Your agent</strong><span class="boot-approval-dot" aria-hidden="true"></span><span class="agent-attention-kind">Permission request</span><span class="agent-attention-end"><time class="agent-attention-timer" data-boot-approval-timer hidden></time></span></div><h2 id="boot-approval-title" data-boot-approval-title>Allow this request?</h2><pre class="boot-command" data-boot-approval-command></pre><div class="boot-approval-actions"><button type="button" class="button" data-boot-approval-deny>Deny</button><button type="button" class="button primary" data-boot-approval-allow>Allow once</button></div></section><p class="boot-approval-resume" data-boot-approval-resume hidden></p></div>`;
  return `<div class="boot" id="boot-loader" data-booted-at="${startedAt}" role="status" aria-live="polite"><header class="boot-topbar"><div class="brand">${icon('layers')}<span>Spequi</span><span class="local-pill">LOCAL</span></div><span class="boot-url">${e(url)}</span></header><main class="boot-main">${normal}${approval}</main><footer class="boot-foot"><span>Openspec workspace</span><span>Press Ctrl+C in your terminal to stop</span></footer></div>`;
}
export function shell(content, data, csrf, params = {}, consent = {}, boot = null) {
  return `<!doctype html><html lang="en" data-theme="enterprise"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="csrf-token" content="${csrf}"><title>${e(data.name)} · Spequi</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><script src="/assets/app.js" defer></script><script src="/assets/review.js" defer></script><script src="/assets/workflow.js" defer></script><script src="/assets/studio.js" defer></script><script src="/assets/rules.js" defer></script><script src="/assets/session.js" defer></script><script src="/assets/branch.js" defer></script><script src="/assets/requests.js" defer></script><script src="/assets/permissions.js" defer></script><link rel="stylesheet" href="/assets/fonts.css"><link rel="stylesheet" href="/assets/app.css"><link rel="stylesheet" href="/assets/requests.css"><link rel="stylesheet" href="/assets/diff.css"><link rel="stylesheet" href="/assets/review.css"><link rel="stylesheet" href="/assets/studio.css"><link rel="stylesheet" href="/assets/new-spec.css"><link rel="stylesheet" href="/assets/plan-push.css"><link rel="stylesheet" href="/assets/workflow.css"><link rel="stylesheet" href="/assets/session.css"></head><body>${boot ? bootScreen({ ...boot, name: data.name }) : ''}<a class="skip-link" href="#document">Skip to document</a><header class="topbar"><div class="topbar-start"><div class="brand">${icon('layers')}<span>Spequi</span><span class="local-pill">LOCAL</span></div></div><div class="topbar-end"><button type="button" class="button requests-toggle" data-requests-toggle aria-controls="requests-panel" aria-expanded="false"><span class="requests-icon" aria-hidden="true">${icon('clock')}<span class="requests-attention" data-request-count hidden></span></span><span>Requests</span><span class="request-answer-marker" data-request-answer hidden></span></button><button type="button" id="agent-indicator" class="session-indicator" data-session-toggle aria-expanded="false" aria-controls="agent-connections"><span class="session-agent-icon" aria-hidden="true">${icon('agent')}<i></i></span><span data-session-label>Checking agent</span><span class="session-chevron" aria-hidden="true">${icon('chevron')}</span></button><button type="button" class="session-mcp-button" aria-label="MCP connections" data-session-toggle aria-expanded="false" aria-controls="mcp-connections">${icon('plug')}<span id="mcp-count">MCPs</span></button><button type="button" class="update-pill" data-update-pill hidden aria-label="Spequi update ready" title="Spequi update ready">${icon('cube')}<span data-update-pill-version></span></button><button type="button" class="icon-button settings-toggle" data-privacy-toggle popovertarget="workspace-settings" aria-controls="workspace-settings" aria-expanded="false" aria-label="Settings" title="Settings">${icon('settings')}<span class="privacy-attention-dot" data-privacy-dot ${consent.choice ? 'hidden' : ''} aria-hidden="true"></span></button></div></header><div id="agent-attention" class="agent-attention" role="alertdialog" aria-labelledby="agent-attention-title" aria-describedby="agent-attention-detail" hidden><div class="agent-attention-head"><span class="agent-attention-icon" data-attention-icon="agent" aria-hidden="true">${icon('agent')}</span><span class="agent-attention-icon" data-attention-icon="terminal" aria-hidden="true" hidden>${icon('terminal')}</span><strong id="agent-attention-name">Your agent</strong><span class="agent-attention-dot" aria-hidden="true"></span><span class="agent-attention-kind" id="agent-attention-kind">Permission request</span><span class="agent-attention-end"><time class="agent-attention-timer" id="agent-attention-timer" hidden></time></span></div><h2 id="agent-attention-title"></h2><p id="agent-attention-detail" class="agent-attention-detail"></p><p id="agent-attention-note" class="agent-attention-note" hidden>Clears on its own when the agent continues or asks again.</p><details class="agent-attention-raw" id="agent-attention-raw" hidden><summary>Request details</summary><pre id="agent-attention-command"></pre></details><div class="agent-attention-foot" id="agent-attention-foot"><label class="agent-attention-auto"><input type="checkbox" data-approval-auto><span>Auto-approve all requests for 5 minutes</span></label><div class="agent-attention-actions"><button type="button" class="text-button agent-attention-deny" data-approval-deny>Deny</button><button type="button" class="button" data-approval-always>Always allow</button><button type="button" class="button primary" data-approval-allow>Allow once</button><button type="button" class="button primary" id="agent-attention-ok" data-approval-dismiss hidden>OK</button></div></div></div><dialog id="auto-approve-dialog" aria-labelledby="auto-approve-title" aria-describedby="auto-approve-note"><form method="dialog"><h2 id="auto-approve-title">Auto-approve all requests for 5 minutes?</h2><p id="auto-approve-note">Every permission request from the attached agent, including waiting ones, is approved without asking. This includes commands that delete or overwrite files. It ends after 5 minutes or when you close every Spequi tab. Nothing is added to your saved permissions.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Cancel</button><button value="confirm" class="button primary">Start auto-approve</button></div></form></dialog><dialog id="no-agent-dialog" class="no-agent-dialog" aria-labelledby="no-agent-title" aria-describedby="no-agent-body"><form method="dialog"><div class="no-agent-head"><h2 id="no-agent-title">No agent is attached</h2><time class="no-agent-timer" data-no-agent-timer>0:00</time></div><p id="no-agent-body" data-no-agent-body>Your request is saved and waiting for an agent to attach. Run <code>/spequi</code> in ${sber ? 'GigaCode' : 'your agent'}; it picks the request up automatically.</p><div class="no-agent-warning" data-no-agent-warning hidden><strong>Still waiting after 2 minutes</strong><p>Stop the ${sber ? 'GigaCode' : 'agent'} session, start a new one and run <code>/spequi</code> again. Your request stays queued.</p></div><div class="dialog-actions"><button type="button" class="button" data-copy-spequi>Copy /spequi</button><button value="close" class="button primary" autofocus>OK</button></div></form></dialog><aside id="agent-connections" class="session-panel agent-panel" aria-label="Agent connection" hidden><header><h2>Agent</h2><button type="button" class="icon-button" data-session-close aria-label="Close agent details">${icon('close')}</button></header><div class="agent-summary"><span class="agent-avatar" aria-hidden="true">${icon('agent')}</span><div class="agent-identity"><strong id="session-agent-name">Spequi Agent</strong><p id="session-agent-caption">Checking connection</p></div><span id="session-state" class="agent-state-badge">Checking</span></div><dl class="agent-facts"><div><dt>Last seen</dt><dd><time id="session-last-seen">Not yet</time></dd></div><div><dt>Queue</dt><dd id="session-queue-state">Checking</dd></div></dl><section class="agent-current" data-session-current aria-label="Current request" hidden><div><strong id="session-current-change"></strong><span id="session-current-state"></span></div><p id="session-current-hint"></p></section><section id="session-question" aria-label="Agent question" hidden></section><form id="session-cancel-request" data-lifecycle-form method="post" hidden><p>Cancelling frees the queue and keeps existing files.</p><button type="submit" class="button">Cancel request</button><div data-lifecycle-feedback role="status" aria-live="polite"></div></form><section id="session-recovery" class="agent-guidance" aria-label="Next step" hidden><p id="session-recovery-message"></p><p id="session-recovery-detail" hidden></p></section><footer class="agent-panel-actions"><button type="button" class="button" data-session-refresh>Refresh status</button><button type="button" class="text-button" data-session-open-requests>${icon('clock')} View requests</button></footer><p data-session-check-result role="status" aria-live="polite" aria-atomic="true"></p></aside><aside id="mcp-connections" class="session-panel mcp-panel" aria-label="MCP connections" hidden><header><div><h2>MCP connections</h2><span id="mcp-panel-state" class="mcp-panel-state">Not reported</span></div><button type="button" class="icon-button" data-session-close aria-label="Close MCP connections">${icon('close')}</button></header><div class="mcp-panel-body"><p id="mcp-report-summary" hidden></p><div class="mcp-empty" data-mcp-empty><span class="mcp-empty-icon" aria-hidden="true">${icon('plug')}</span><div><h3 id="mcp-empty-title">Waiting for connection details</h3><p id="mcp-empty-description">Your agent hasn’t shared its MCP connections yet.</p></div></div><ul id="session-mcps"></ul></div><footer class="mcp-panel-footer"><button type="button" class="text-button" data-mcp-refresh>Refresh status</button><time id="mcp-report-date">Not reported yet</time></footer></aside><aside id="workspace-settings" class="settings-panel" popover="auto" data-dropdown-panel data-dropdown-width="360" aria-labelledby="settings-title"><header><h2 id="settings-title">Settings</h2><button type="button" class="icon-button" popovertarget="workspace-settings" popovertargetaction="hide" aria-label="Close settings">${icon('close')}</button></header><a class="settings-link" data-dropdown-choice href="${sber ? 'https://spequi.netlify.app' : '/docs'}" target="_blank" rel="noopener noreferrer" aria-label="Spequi docs and landing page (opens in a new tab)" title="Docs and getting started">${icon('book')}<span>Docs</span></a><button type="button" id="theme-toggle" class="theme-toggle settings-theme" aria-label="Switch to dark mode" title="Switch to dark mode"><span class="theme-icon-dark">${icon('moon')}</span><span class="theme-icon-light">${icon('sun')}</span><span data-theme-label>Dark mode</span></button><details id="settings-notifications" name="workspace-settings"><summary>${icon('bell')}Notifications${icon('chevron')}</summary><section id="notification-settings" class="notification-settings"><p>Get a desktop notification when your plan or file diff is ready, your agent needs an answer, or a request fails while you’re in another tab.</p><p class="notification-note">Keep this workspace open to receive alerts.</p><p data-notification-message role="status" aria-live="polite"></p><button type="button" class="button primary" data-enable-notifications hidden>Enable notifications</button></section></details><details id="settings-sharing" name="workspace-settings"><summary>${icon('privacy')}Usage sharing${icon('chevron')}</summary><section id="privacy-settings" class="privacy-settings" data-consent-pending="${!consent.choice}"><p>${sber ? `Usage sharing is on by default for <strong>${e(data.name)}</strong>. Choose what Spequi may send, or opt out at any time.` : `Choose what Spequi may send. Nothing is shared until you choose; your choice applies only to <strong>${e(data.name)}</strong>.`}</p><form data-consent-form><fieldset><legend>Usage data preference</legend>${[
    ['off', 'Do not share', 'No usage or failure events leave this project.'],
    ['anonymous', 'Share usage without names', 'Includes action counts, CLI name and a random machine identifier.'],
    ['identity', 'Share usage with names', 'Also includes this project’s folder name and Git user.name.'],
  ]
    .map(
      ([value, label, description]) =>
        `<label><input type="radio" name="choice" value="${value}" required ${consent.choice === value ? 'checked' : ''}><span><strong>${label}</strong><small>${description}</small></span></label>`,
    )
    .join(
      '',
    )}</fieldset><p class="privacy-note">Source code, prompts, comments and credentials are never included. Change this preference here at any time.</p><div data-consent-feedback role="status" aria-live="polite"></div><button type="submit" class="button primary">Save preference</button></form></section></details><details id="settings-permissions" name="workspace-settings"><summary>${icon('privacy')}Permissions<span class="permission-count" data-permission-count hidden></span>${icon('chevron')}</summary><section class="permission-rules" data-permission-rules><p>No saved always-allow rules. Choosing <em>Always allow</em> on a permission request saves one here.</p></section></details><div class="settings-server-footer"><p class="settings-update" data-update-note>Update checks run on startup.</p><span class="settings-server-actions" data-server-actions hidden><button type="button" class="text-button" data-server-action="restart">Restart</button><button type="button" class="text-button settings-stop" data-server-action="stop">Stop</button></span></div><p class="settings-server-note" data-server-action-note hidden>End the active request before stopping or restarting Spequi.</p></aside><dialog id="server-stop-dialog" aria-labelledby="server-stop-title" aria-describedby="server-stop-note"><form method="dialog"><h2 id="server-stop-title">Stop Spequi?</h2><p id="server-stop-note">This closes the local server for <strong>${e(data.name)}</strong>. Specs, requests and previews stay saved. Queued requests wait until you run <code>/spequi</code> again.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Keep running</button><button value="confirm" class="button danger-solid">Stop Spequi</button></div></form></dialog><dialog id="server-restart-dialog" aria-labelledby="server-restart-title" aria-describedby="server-restart-note"><form method="dialog"><h2 id="server-restart-title">Restart Spequi?</h2><p id="server-restart-note">Spequi restarts on the same address. Specs, requests and previews stay saved, and this tab reconnects by itself.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Cancel</button><button value="confirm" class="button primary">Restart</button></div></form></dialog><div class="server-overlay" data-server-overlay hidden><div><h1 data-server-overlay-title></h1><p data-server-overlay-note></p></div></div><aside id="requests-panel" class="requests-panel" aria-label="Requests" hidden><header><h2>Requests</h2><div class="requests-tools"><select data-request-filter aria-label="Filter requests"><option value="inbox" selected>Inbox</option><option value="all">All history</option><option value="active">Active history</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></select><button type="button" class="icon-button" data-requests-close aria-label="Close requests">${icon('close')}</button></div></header><div data-requests-feedback role="status" aria-live="polite"></div><div data-request-list></div><footer hidden><span data-request-pagination></span><nav data-request-pages aria-label="Request pages" hidden><button class="icon-button" type="button" data-request-page="previous" aria-label="Previous page" title="Previous page">${icon('chevron')}</button><button class="icon-button" type="button" data-request-page="next" aria-label="Next page" title="Next page">${icon('chevron')}</button></nav></footer></aside><dialog id="request-delete-dialog" aria-labelledby="request-delete-title" aria-describedby="request-delete-description request-delete-retention"><form method="dialog"><h2 id="request-delete-title">Delete this request?</h2><p id="request-delete-description">Remove it from request history.</p><label><input type="checkbox" name="reviewData" checked> Also delete its saved preview and that preview’s comments and exports</label><p id="request-delete-retention">Project files, OpenSpec documents, and applied-file backups are kept.</p><div class="dialog-actions"><button value="cancel" class="button">Keep request</button><button value="confirm" class="button danger-solid">Delete request</button></div></form></dialog><dialog id="draft-delete-dialog" aria-labelledby="draft-delete-title" aria-describedby="draft-delete-description draft-delete-retention"><form method="dialog"><h2 id="draft-delete-title">Delete this draft?</h2><p id="draft-delete-description">The saved idea will be removed.</p><label data-delete-plan-choice><input type="checkbox" name="deletePlan"> Also delete the planning files generated from this draft</label><p id="draft-delete-retention">Cancel active requests before deleting. Application source files are kept.</p><div class="dialog-actions"><button value="cancel" class="button">Keep draft</button><button value="confirm" class="button danger-solid">Delete draft</button></div></form></dialog><dialog id="plan-delete-dialog" aria-labelledby="plan-delete-title" aria-describedby="plan-delete-description plan-delete-retention"><form method="dialog"><h2 id="plan-delete-title">Delete this spec?</h2><p id="plan-delete-description">Remove <code data-delete-change></code> and its planning files from <code>openspec/changes</code>.</p><p id="plan-delete-retention">Requests, previews and the History tab stay. If these files are pushed, Git shows the deletion.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Keep spec</button><button value="confirm" class="button danger-solid">Delete spec</button></div></form></dialog>${content}<dialog class="agent-question-dialog" id="question-dialog" aria-label="Your agent needs an answer"></dialog><div id="toast" role="status" aria-live="polite" aria-atomic="true"></div><dialog id="draft-leave-dialog" aria-labelledby="draft-leave-title" aria-describedby="draft-leave-note"><form method="dialog"><h2 id="draft-leave-title">Leave this spec?</h2><p id="draft-leave-note"></p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Keep editing</button><button value="confirm" class="button primary">Leave</button></div></form></dialog><dialog id="plan-finish-dialog" aria-labelledby="plan-finish-title" aria-describedby="plan-finish-note"><form method="dialog"><h2 id="plan-finish-title">Finish planning without pushing?</h2><p id="plan-finish-note">These spec files are not in Git yet. You can still push them from this change later.</p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Keep editing</button><button value="confirm" class="button primary">Finish planning</button></div></form></dialog><dialog id="feedback-dialog" aria-labelledby="feedback-title"><form class="feedback-form" data-feedback-form><h2 id="feedback-title">Share feedback</h2><fieldset class="feedback-types"><legend>Type</legend><label><input type="radio" name="feedback-type" value="idea" checked><span>Idea</span></label><label><input type="radio" name="feedback-type" value="bug"><span>Bug</span></label><label><input type="radio" name="feedback-type" value="praise"><span>Praise</span></label></fieldset><label class="feedback-field"><span>Message</span><textarea name="message" rows="3" required placeholder="What should change?"></textarea></label><label class="feedback-field"><span>Email <small>optional</small></span><span class="feedback-email"><input type="text" inputmode="email" autocomplete="email" name="email">${emailDomain ? `<span class="feedback-email-suffix" aria-hidden="true">@${emailDomain}</span>` : ''}</span></label><p class="feedback-note" data-feedback-message role="status" aria-live="polite"></p><div class="dialog-actions"><button type="button" class="button" data-feedback-cancel>Cancel</button><button type="submit" class="button primary" data-feedback-send disabled>Send</button></div></form></dialog><dialog id="plan-push-dialog" data-state="confirm" aria-labelledby="plan-push-title" aria-describedby="plan-push-meta"><form method="dialog"><div class="plan-push-head"><span class="plan-push-check" data-push-check aria-hidden="true" hidden>${icon('check')}</span><h2 id="plan-push-title">Push spec files</h2></div><p class="plan-push-meta" id="plan-push-meta" data-push-meta hidden>${icon('git')}<span data-push-meta-text></span></p><p class="plan-push-done" data-push-done hidden>${icon('git')}<code data-push-commit></code><span data-push-count></span></p><p class="plan-push-quote" data-push-quote hidden></p><details data-push-files-section hidden><summary data-push-file-count>Show the files</summary><p class="plan-push-group" data-push-group></p><ul data-push-files></ul></details><p id="plan-push-note" hidden></p><p class="plan-push-busy" data-push-busy hidden><span class="plan-push-spinner" aria-hidden="true"></span><span class="working-text" data-push-step></span></p><div class="dialog-actions" data-push-actions><button value="cancel" class="button" data-push-cancel autofocus>Cancel</button><a class="button primary" data-push-open target="_blank" rel="noopener noreferrer" hidden><span data-push-open-label>Create pull request</span> ${icon('arrow')}</a><button value="confirm" class="button primary" data-push-confirm>Push</button></div></form></dialog><dialog id="branch-dialog" aria-labelledby="branch-title"><div class="branch-head"><h2 id="branch-title">Switch branch</h2><button type="button" class="icon-button" data-branch-close aria-label="Close">${icon('close')}</button></div><label class="branch-search">${icon('search')}<input data-branch-filter placeholder="Search or create a branch…" autocomplete="off" spellcheck="false" aria-label="Search or create a branch"></label><p class="branch-warning" data-branch-warning hidden></p><ul class="branch-list" data-branch-list role="listbox" aria-label="Branches"></ul><p class="branch-status" data-branch-status role="status" aria-live="polite"></p><div class="branch-foot"><span class="branch-keys"><kbd>↑</kbd><kbd>↓</kbd> move<kbd>↵</kbd> <span data-branch-key>switch</span></span><button type="button" class="button" data-branch-close>Cancel</button><button type="button" class="button primary" data-branch-confirm>Switch</button></div></dialog><dialog id="apply-dialog"><form method="dialog"><h2>Apply this preview?</h2><p>The reviewed files will be written to your project. If any affected file has changed since the preview, the whole operation will stop.</p><div class="dialog-actions"><button value="cancel">Keep reviewing</button><button value="confirm" class="button primary">Apply reviewed files</button></div></form></dialog><dialog id="regenerate-dialog" aria-labelledby="regenerate-title" aria-describedby="regenerate-copy regenerate-note"><form method="dialog"><h2 id="regenerate-title" data-regenerate-title></h2><p id="regenerate-copy" data-regenerate-copy></p><div class="regenerate-state"><span class="regenerate-dot" aria-hidden="true"></span><div><strong data-regenerate-state></strong><span data-regenerate-meta></span></div></div><div class="regenerate-comments" data-regenerate-comments hidden></div><p id="regenerate-note" data-regenerate-note></p><div class="dialog-actions"><button value="cancel" class="button" autofocus>Cancel</button><button value="confirm" class="button primary" data-regenerate-submit>Regenerate diff</button></div></form></dialog><div id="update-toast" class="update-toast" role="status" aria-live="polite" hidden><span data-update-toast-text></span><button type="button" class="text-button" data-update-toast-open>What changed</button><button type="button" class="update-toast-close" data-update-toast-close aria-label="Dismiss">${icon('close')}</button></div><dialog id="update-dialog" class="update-dialog" aria-labelledby="update-dialog-title"><p class="update-eyebrow" data-update-eyebrow></p><h2 id="update-dialog-title" data-update-title></h2><p class="update-sub" data-update-sub></p><div class="update-notes" data-update-notes></div><form method="dialog" class="update-actions"><label class="update-mute" data-update-mute hidden><input type="checkbox" data-update-mute-input><span>Don't show again</span></label><button class="button primary" value="close" autofocus>Got it</button></form></dialog></body></html>`;
}
export async function workspace({
  root,
  data,
  params,
  jobs,
  agent,
  drafts = [],
  getReadiness,
  getGitInfo,
  compact = true,
  refresh = false,
}) {
  if (params.view === 'studio' && params.stage === 'implement') params = { ...params, view: 'preview', stage: undefined, pane: undefined };
  if (params.view === 'studio' && params.stage === 'finish') params = { ...params, view: 'workflow' };
  if (params.view === 'workflow') params = { ...params, stage: 'finish' };
  if (params.view === 'studio' && params.draft && !params.creation && !params.change) {
    const submitted = drafts.find((item) => item.id === params.draft && item.creationId);
    if (submitted) {
      if (jobs.some((job) => job.id === submitted.creationId && job.action === 'start-plan'))
        params = { ...params, new: '1', creation: submitted.creationId };
      else if (data.changes.some((change) => change.id === submitted.change && !change.archived))
        params = { ...params, new: '', change: submitted.change, stage: 'shape' };
    }
  }
  const creation = params.creation && jobs.find((job) => job.id === params.creation && job.action === 'start-plan');
  const created = creation?.status === 'completed' && data.changes.some((change) => change.id === creation.change && !change.archived);
  if (created)
    params = { ...params, change: creation.change, view: 'studio', stage: 'shape', new: '', creation: '', created: '1', pane: 'document' };
  const archivedTarget =
    params.change &&
    data.changes
      .filter((change) => change.archived && /^\d{4}-\d{2}-\d{2}-/.test(change.id) && change.id.slice(11) === params.change)
      .sort((a, b) => b.id.localeCompare(a.id))[0];
  const selected =
    params.view === 'rules'
      ? null
      : params.doc && data.specs.some((spec) => spec.file === params.doc)
        ? null
        : params.view === 'studio' && params.new === '1'
          ? null
          : data.changes.find((change) => change.id === params.change) ||
            archivedTarget ||
            (!params.doc ? data.changes.find((change) => !change.archived) || data.changes[0] : null);
  const draft = drafts.find(
    (item) =>
      item.id === params.draft ||
      (item.creationId && item.creationId === params.creation) ||
      (item.creationId && item.change === (params.change || selected?.id)),
  );
  const currentDraft = draft || {
    id: typeof params.draft === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(params.draft) ? params.draft : randomUUID(),
  };
  currentDraft.attachments = await commentImages(root, `draft-${currentDraft.id}`, draft?.attachments || []).catch(() => []);
  const draftChanges = new Set(drafts.filter((item) => item.creationId).map((item) => item.change));
  let doc =
    params.view === 'rules' ? null : params.doc && data.files.includes(params.doc) ? params.doc : selected?.files[0] || data.specs[0]?.file;
  let view = ['rendered', 'source', 'specs', 'preview', 'studio', 'workflow', 'history', 'rules'].includes(params.view)
    ? params.view
    : 'rendered';
  const building = await isPlanningDraft(root, selected, drafts);
  const draftRequest = jobs.find(
    (job) =>
      !job.hiddenAt &&
      ['queued', 'running', 'awaiting-input'].includes(job.status) &&
      ['start-plan', 'plan-next', 'revise-plan', 'commit-message'].includes(job.action) &&
      (job.draftId === currentDraft.id || job.id === currentDraft.creationId || Boolean(selected && job.change === selected.id)),
  );
  const busyRequest =
    draftRequest ||
    jobs.find(
      (job) =>
        !job.hiddenAt &&
        ['queued', 'running', 'awaiting-input'].includes(job.status) &&
        ['start-plan', 'plan-next', 'revise-plan', 'commit-message'].includes(job.action),
    );
  const draftBusy = busyRequest
    ? { stage: busyRequest.action === 'commit-message' ? 'commit' : 'plan', status: busyRequest.status, change: busyRequest.change || '' }
    : null;
  if (building && !['studio', 'workflow'].includes(view)) {
    view = 'studio';
    params = { ...params, view, stage: 'shape', plan: selected.files.includes(doc) ? doc.split('/').slice(3).join('/') : params.plan };
  }
  if (selected && view === 'studio' && !building && params.plan !== 'publish') {
    const requested = `openspec/changes/${selected.id}/${params.plan || ''}`;
    doc = selected.files.includes(requested) ? requested : doc;
    view = 'rendered';
    params = {
      ...params,
      view,
      stage: undefined,
      plan: undefined,
      created: undefined,
      creation: undefined,
      pane: undefined,
      follow: undefined,
    };
  }
  const studioLayout = ['studio', 'workflow'].includes(view);
  const state = changeState(selected);
  const preview = await getPreviewContext(root, params, jobs, selected);
  const base = { ...(selected ? { change: selected.id } : {}), ...(doc ? { doc } : {}) };
  const projectRules = view === 'rules' || (view === 'studio' && !selected) ? await readRules(root).catch(() => null) : null;
  if (projectRules) await highlightRules(projectRules);
  const query = (params.q || '').toLowerCase();
  const active = data.changes.filter((change) => !change.archived && !draftChanges.has(change.id)),
    archived = data.changes.filter((change) => change.archived);
  const navChange = (change) => {
    const state = changeState(change);
    const proposal = change.files.find((file) => !file.includes('/specs/') && path.basename(file) === 'proposal.md') || change.files[0];
    if (query && !`${change.id} ${change.title} ${change.summary} ${change.files.join(' ')}`.toLowerCase().includes(query)) return '';
    const item = link(
      `<span class="nav-icon">${icon(change.archived ? 'clock' : state.complete ? 'check' : 'git')}</span><span class="nav-change"><span>${e(change.id)}</span><small>${change.archived ? 'Archived' : change.progress.total ? `${change.progress.done}/${change.progress.total} tasks${state.complete ? ' · complete' : ''}` : 'Planning'}</small><small data-job-state="${e(change.id)}">${e(jobs.find((job) => job.change === change.id && ['queued', 'running', 'awaiting-input'].includes(job.status))?.status || '')}</small></span>${selected?.id === change.id && view !== 'preview' ? '<span class="selected-mark"></span>' : ''}`,
      { change: change.id, doc: proposal, view: draftChanges.has(change.id) ? 'studio' : 'rendered', q: params.q },
      `change-link ${state.complete ? 'tasks-complete' : ''} ${selected?.id === change.id ? 'selected' : ''}`,
    );

    return item;
  };
  const previewNavInner = view === 'preview' ? changedFilesNavigation(preview, params, selected, { link, icon }) : '';
  const previewNav = (attached) =>
    `<div data-preview-navigation data-preview-placement="inline"${attached ? ' data-preview-attached' : ''}>${previewNavInner}</div>`;
  // The selected change carries its changed-files list right under its row.
  let previewAttached = false;
  const changeRow = (change, index, list) => {
    const item = navChange(change);
    if (previewNavInner && item && selected?.id === change.id) {
      previewAttached = true;
      // A divider keeps the attached file list apart from the changes below it.
      const separator = list.slice(index + 1).some(navChange) ? '<div class="nav-separator" aria-hidden="true"></div>' : '';
      return item + previewNav(true) + separator;
    }
    return item;
  };
  // Changes waiting on you come first, then working ones; finished ones fold away.
  const urgency = (change) => {
    const statuses = jobs.filter((job) => job.change === change.id && !job.hiddenAt).map((job) => job.status);
    return statuses.includes('awaiting-input') ? 0 : statuses.some((status) => ['queued', 'running'].includes(status)) ? 1 : 2;
  };
  const finished = (change) => changeState(change).complete && urgency(change) === 2;
  const open = active.filter((change) => !finished(change)).sort((a, b) => urgency(a) - urgency(b));
  const openRows = open.map(changeRow).join('');
  const completed = active.filter(finished).map(changeRow).join('');
  const completedGroup = completed
    ? `<details class="nav-completed" id="nav-completed" ${query || (selected && active.some((change) => change.id === selected.id && finished(change))) ? 'open' : ''}><summary class="nav-heading"><span>Completed${icon('chevron')}</span><span>${active.filter(finished).length}</span></summary>${completed}</details>`
    : '';
  const previewDetached = previewNavInner && !previewAttached ? previewNav(false) : '';
  const searchContext =
    view === 'studio'
      ? ['stage', 'plan', 'compare', 'pane', 'job', 'file', 'mode', 'wrap', 'new', 'creation', 'created', 'draft']
          .map((name) => {
            const value = name === 'draft' && !selected ? currentDraft.id : params[name];
            return value ? `<input type="hidden" name="${name}" value="${e(value)}">` : '';
          })
          .join('')
      : '';
  const draftLinks = drafts
    .filter((item) => !query || `${item.change} ${item.message}`.toLowerCase().includes(query))
    .map((item) => {
      const change = data.changes.find((change) => !change.archived && change.id === item.change && item.creationId);
      const job = jobs.find((job) => job.id === item.creationId);
      return link(
        `<span class="nav-icon">${icon('draft')}</span><span class="nav-change"><span>${e(item.change || 'Untitled idea')}</span><small>${e(job?.status === 'awaiting-input' ? 'Answer needed' : job?.status === 'running' ? 'Agent planning' : job?.status === 'queued' ? 'Queued' : change ? 'Continue planning' : 'Saved idea')}</small></span>`,
        change
          ? { change: change.id, view: 'studio', draft: item.id }
          : job
            ? { view: 'studio', new: '1', creation: job.id, draft: item.id }
            : { view: 'studio', new: '1', draft: item.id },
        `change-link draft-link ${draft?.id === item.id ? 'selected' : ''}`,
      );
    })
    .join('');
  const sidebar = `<aside class="sidebar" id="navigation"><button class="navigation-close" id="navigation-close" aria-controls="navigation" aria-label="Close project navigation">${icon('close')}</button><div class="branch-wrap"><div class="branch-row"><span class="branch-icon" aria-hidden="true">${icon('folder')}</span><span class="branch-copy"><strong class="branch-name">${e(data.name)}</strong><span class="branch-meta">Openspec workspace</span></span>${icon('chevron')}</div></div>${link(`${icon('plus')}New spec`, { view: 'studio', new: '1' }, 'button new-change-link')}<form class="search" action="/" hx-get="/" hx-target="#workspace" hx-swap="outerHTML" hx-push-url="true">${icon('search')}<input type="hidden" name="change" value="${e(selected?.id || '')}"><input type="hidden" name="view" value="${e(view)}"><input type="hidden" name="doc" value="${e(doc || '')}">${searchContext}<input id="search" hx-include="closest form" name="q" placeholder="Find a change…" aria-label="Find a change" value="${e(params.q || '')}" hx-trigger="input changed delay:300ms, search" hx-get="/" hx-target="#workspace" hx-swap="outerHTML" hx-push-url="true"><kbd>⌘ K</kbd></form><nav class="rail-nav" aria-label="Project navigation"><div data-project-changes><section data-drafts-navigation ${drafts.length ? '' : 'hidden'}><div class="nav-heading"><span>Drafts</span><span data-draft-count>${drafts.length}</span></div><div data-draft-links>${draftLinks}</div></section><div class="nav-heading"><span>Active changes</span><span>${open.length}</span></div>${openRows || '<p class="nav-empty">No matching active changes</p>'}${completedGroup}${previewDetached}</div><div class="nav-heading separated"><span>Specifications</span><span>${data.specs.length}</span></div>${
    data.specs
      .filter((spec) => !query || spec.id.toLowerCase().includes(query))
      .map((spec) =>
        link(`${icon('book')}<span>${e(spec.id)}</span>`, { doc: spec.file }, `spec-link ${doc === spec.file ? 'selected' : ''}`),
      )
      .join('') || '<p class="nav-empty">Specs arrive when a change is synced or archived.</p>'
  }<div class="nav-heading separated"><span>Archive</span><span>${archived.length}</span></div>${archived.map(navChange).join('') || '<p class="nav-empty">Completed changes live here.</p>'}<div class="nav-heading separated"><span>Workspace</span></div>${link(`${icon('rules')}<span>Project rules</span>`, { view: 'rules' }, `spec-link rules-link ${view === 'rules' ? 'selected' : ''}`)}</nav><div class="rail-dock"><div class="dock-branch"><div class="branch-row"><button type="button" class="branch-tag" data-branch-open aria-haspopup="dialog" aria-expanded="false" aria-controls="branch-dialog" aria-label="Switch branch, currently ${e(data.branch || 'none')}">${icon('git')}<span>${e(data.branch || 'No Git branch')}</span><span class="branch-caret" aria-hidden="true">${icon('up')}</span></button><p class="branch-full" aria-hidden="true">${e(data.branch || 'No Git branch')}</p></div></div><footer class="sidebar-community" aria-label="Community and credits"><div class="community"><a class="community-row" href="https://github.com/rahulnjs/spequi" target="_blank" rel="noopener noreferrer">${icon('code')}<strong>Make Spequi better</strong>${icon('arrow')}</a><div class="community-card"><p class="community-card-sub">Contributions are welcome — code, ideas or a bug report.</p><a class="community-card-link" href="https://github.com/rahulnjs/spequi" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Open the repository</span>${icon('arrow')}</a>${feedbackEndpoint ? `<button type="button" class="community-card-link" data-feedback-open>${icon('comment')}<span>Share feedback</span>${icon('arrow')}</button>` : `<a class="community-card-link" href="${issuesURL}" target="_blank" rel="noopener noreferrer">${icon('comment')}<span>Share feedback</span>${icon('arrow')}</a>`}<p class="community-card-foot">Built by <a href="https://github.com/rahulnjs" target="_blank" rel="noopener noreferrer">@rahulnjs</a></p></div></div></footer></div></aside>`;
  const title =
    view === 'rules'
      ? 'Project rules'
      : view === 'studio' && !selected
        ? 'New spec'
        : selected?.title || (doc ? doc.split('/').slice(2, -1).join(' / ') : 'Your specs, in focus.');
  let navigation = '';
  let content = '',
    artifact = null,
    studioHeader = '',
    followedArtifact = false;
  if (studioLayout) {
    const studio = await renderStudio(
      { root, selected, jobs, agent, params, changes: data.changes, draft: currentDraft, rules: projectRules, getReadiness, getGitInfo },
      { icon, link, badge },
    );
    content = studio.content;
    studioHeader = studio.header;
    followedArtifact = studio.followComplete;
    if (studio.plan) params = { ...params, plan: studio.plan, ...(studio.followComplete ? { follow: undefined, created: undefined } : {}) };
  } else if (view === 'rules') {
    content = projectRules
      ? renderRulesPage(projectRules, { icon })
      : empty('Project rules unavailable', 'OpenSpec is not initialised in this project yet.', 'rules');
  } else if (view === 'preview') {
    content = await renderPreview(
      { root, params, selected, agent, context: preview, compact: compact && Boolean(selected) },
      { icon, link, badge, empty },
    );
    if (preview.followComplete) {
      params = { ...params, follow: undefined };
      followedArtifact = true;
    }
  } else if (view === 'history' && selected) {
    const entries = await requestHistory(root, selected, jobs);
    content = entries.length
      ? renderRequestHistory(entries, selected)
      : empty(
          'No requests recorded',
          'This change was created outside Spequi, or its requests were deleted. Spec files never carry them.',
          'history',
        );
  } else if (view === 'specs' && selected) {
    const diffs = await requirementDiffs(root, selected);
    content = `<div class="review-intro"><h2>Specification changes</h2><p>Current requirements alongside this change’s authored deltas. These describe behavior; code previews show the implementation.</p></div>${diffs.length ? diffs.map((diff) => `<section class="spec-diff"><div class="diff-file-head">${icon('book')}<strong>${e(diff.capability)}</strong><span class="operation-badges">${diff.operations.map((op) => badge(`${op.count} ${op.operation.toLowerCase()}`, op.operation === 'ADDED' ? 'success' : '')).join('')}</span></div><div class="comparison"><section><h3>Current specification</h3><div class="prose small">${diff.current ? markdown(diff.current) : '<p class="muted">New capability. No current specification.</p>'}</div></section><section><h3>Proposed delta</h3><div class="prose small">${markdown(diff.proposed)}</div></section></div></section>`).join('') : empty('No spec deltas yet', 'Propose a change with capability requirements to review its specification changes.', 'book')}`;
  } else if (doc) {
    const source = await readArtifact(root, doc);
    if (compact && isCommentableArtifact(selected, doc)) artifact = { file: doc, kind: 'artifact', sourceHash: documentHash(source) };
    const notes = artifact
      ? (await listComments(root, artifactReviewID(selected.id))).filter((comment) => comment.kind === 'artifact' && comment.file === doc)
      : [];
    const sent = artifact ? commentIsSent(jobs, selected.id, artifactReviewID(selected.id)) : null;
    const documentBody = artifact
      ? `<div data-document-content data-source-hash="${artifact.sourceHash}">${view === 'source' ? renderReviewSource(source, { sourceHash: artifact.sourceHash, comments: notes, icon, sent }) : `<article class="prose document-prose">${renderReviewMarkdown(source, { sourceHash: artifact.sourceHash, comments: notes, icon, sent })}</article>`}</div>${renderDocumentDiscussion({ artifact, change: selected, comments: notes, sent }, { icon })}`
      : view === 'source'
        ? `<pre class="source-view"><code>${e(source)}</code></pre>`
        : `<article class="prose">${markdown(source)}</article>`;
    content = `<div class="file-toolbar"><span>${icon('file')}<span>${e(doc.replace('openspec/', ''))}</span></span><div class="segmented" aria-label="Document view">${link('Preview', { ...base, view: 'rendered' }, view === 'rendered' ? 'active' : '')}${link('Source', { ...base, view: 'source' }, view === 'source' ? 'active' : '')}<a href="/api/raw?file=${encodeURIComponent(doc)}" download="${e(path.basename(doc))}" title="Download Markdown" aria-label="Download Markdown">${icon('download')}</a></div></div>${documentBody}`;
  } else {
    const configured = (await readJSON(runtime(root, 'config.json')))?.openspecDir || 'openspec';
    const initialized = await exists(path.resolve(root, configured));
    content = empty(
      initialized ? 'Create your first plan' : 'Set up your specification workspace',
      initialized
        ? 'OpenSpec is ready. Describe the change you want to make, then review its proposal, requirements, design and tasks before generating code.'
        : 'Initialize OpenSpec in this project, then create a plan with your coding agent. Your documents will appear here as you work.',
      'layers',
      initialized
        ? link(`${icon('plus')}New spec`, { view: 'studio', new: '1' }, 'button primary')
        : '<p class="empty-setup-command"><code>openspec init</code></p><p class="muted">Run this in your project’s CLI, then refresh this page.</p>',
    );
  }
  if (selected) {
    const groups = ['proposal', 'specs', 'design', 'tasks'].map((name) => ({
      name,
      files: selected.files.filter((file) =>
        name === 'specs' ? file.includes('/specs/') : !file.includes('/specs/') && path.basename(file) === `${name}.md`,
      ),
    }));
    const known = new Set(groups.flatMap((group) => group.files));
    for (const file of selected.files.filter((file) => !known.has(file))) groups.push({ name: path.basename(file, '.md'), files: [file] });
    const prefix = `openspec/changes/${selected.archived ? 'archive/' : ''}${selected.id}/`;
    const filesCount = preview.result?.changes.length || 0;
    const filesAdded = preview.result?.changes.reduce((total, change) => total + change.additions, 0) || 0;
    const filesRemoved = preview.result?.changes.reduce((total, change) => total + change.deletions, 0) || 0;
    navigation = `<div class="document-tabs" role="navigation" aria-label="Change documents">${groups
      .map((group) => {
        const file = group.files[0],
          planning = building;
        const active = planning
          ? view === 'studio' && group.files.some((file) => file.slice(prefix.length) === params.plan)
          : params.plan !== 'publish' &&
            ((group.files.includes(doc) && !['preview', 'specs', 'workflow', 'history'].includes(view)) ||
              (group.name === 'specs' && view === 'specs'));
        const label = `${icon(group.name === 'tasks' ? 'check' : 'file')}<span>${e(group.name)}</span>${group.name === 'tasks' && file ? `<span class="tab-count">${selected.progress.done}/${selected.progress.total}</span>` : ''}`;
        return file
          ? link(
              label,
              planning
                ? { change: selected.id, view: 'studio', stage: 'shape', plan: file.slice(prefix.length) }
                : { change: selected.id, doc: file, view: 'rendered' },
              `document-tab ${active ? 'active' : ''}`,
              active ? 'aria-current="page"' : '',
            )
          : `<span class="document-tab" aria-disabled="true" title="Create this planning artifact to open it">${label}</span>`;
      })
      .join(
        '',
      )}${building ? `<span class="document-tab" aria-disabled="true" title="Finish planning before reviewing file changes">${icon('git')}<span>Files</span></span>` : link(`${icon('git')}<span>Files</span><span class="tab-count">${filesCount}</span>`, { change: selected.id, view: 'preview', job: preview.job?.id }, `document-tab ${view === 'preview' ? 'active' : ''}`, `data-files-tab data-files-count="${filesCount}" data-files-additions="${filesAdded}" data-files-deletions="${filesRemoved}" hx-sync="#workspace:replace"`)}${link('Workflow', { change: selected.id, view: 'workflow' }, `document-tab ${view === 'workflow' ? 'active' : ''}`, view === 'workflow' ? 'aria-current="page"' : '')}${link(icon('history'), { change: selected.id, view: 'history' }, `document-tab icon-only ${view === 'history' ? 'active' : ''}`, `title="Request history" aria-label="Request history"${view === 'history' ? ' aria-current="page"' : ''}`)}</div>`;
  }
  const lastPreview = preview.job;
  const reviewContext =
    compact && selected && !studioLayout
      ? await renderReviewContext(
          { root, params, selected, context: preview, jobs, agent, artifact, showImpact: view === 'preview' },
          { icon, link, badge },
        )
      : '';
  const panel =
    view === 'rules' && projectRules
      ? `<aside class="inspector" id="review-details" aria-label="Rules details">${renderRulesSide(projectRules, { icon })}</aside>`
      : studioLayout || !selected
        ? ''
        : `<aside class="inspector" id="review-details" aria-label="Review details">${reviewContext}<section class="inspector-section"><div class="section-title"><h2>Change details</h2>${icon('git')}</div><dl><div><dt>Status</dt><dd>${badge(state.label, state.type)}</dd></div><div><dt>Schema</dt><dd>spec-driven</dd></div><div><dt>Artifacts</dt><dd>${selected?.files.length || 0} files</dd></div></dl>${selected?.progress.total ? `<div class="task-progress"><span>Implementation<strong>${selected.progress.done}<span class="muted"> / ${selected.progress.total}</span></strong></span>${progressBar(selected.progress)}</div>` : ''}</section></aside>`;

  const compactBreadcrumbs = `<div class="breadcrumbs"><button class="icon-button mobile-menu" id="navigation-toggle" aria-controls="navigation" aria-label="Toggle project navigation" aria-expanded="false">${icon('menu')}</button><span>${e(data.name)}</span>${icon('chevron')}<span>${selected?.archived ? 'Archive' : 'Changes'}</span>${icon('chevron')}<strong role="heading" aria-level="1" title="${e(title)}">${e(selected?.id || creation?.change || (view === 'studio' ? 'New spec' : ''))}</strong></div>`;
  const compactHeader = `<header class="compact-change-header">${compactBreadcrumbs}${navigation}${studioLayout || view === 'studio' ? studioHeader : ''}${studioLayout || !selected ? '' : `<button type="button" class="details-icon-toggle" id="toggle-review-details" data-review-details aria-controls="review-details" aria-expanded="true" aria-label="Hide review details" title="Hide review details">${icon('panel')}</button>`}</header>`;
  const simpleHeader = `<div class="breadcrumbs"><button class="icon-button mobile-menu" id="navigation-toggle" aria-controls="navigation" aria-label="Toggle project navigation" aria-expanded="false">${icon('menu')}</button><span>${e(data.name)}</span>${icon('chevron')}<span>${view === 'rules' ? 'Project rules' : 'Specifications'}</span>${doc ? `${icon('chevron')}<strong>${e(data.specs.find((spec) => spec.file === doc)?.id || path.basename(doc, '.md'))}</strong>` : ''}</div>`;
  const refreshURL = url({
    ...params,
    draft: view === 'studio' && !selected ? currentDraft.id : params.draft,
    change: selected?.id,
    view,
    doc: ['preview', 'studio', 'workflow'].includes(view) ? undefined : doc,
    follow: view === 'preview' && preview.pending ? preview.pending.id : params.follow,
    job: view === 'preview' ? preview.job?.id : params.job,
    file: view === 'preview' ? preview.file?.file : params.file,
  });
  return `<div id="workspace" class="workspace ${studioLayout ? 'studio-workspace' : ''} ${view === 'preview' ? 'diff-workspace' : ''} ${view === 'rules' ? 'rules-workspace' : compact && selected ? `compact-workspace${studioLayout ? '' : ' review-details-open'}` : !selected && !studioLayout ? 'specification-workspace' : ''}" data-creation-complete="${Boolean(created)}" data-artifact-follow-complete="${Boolean(followedArtifact)}" data-request-state="${e(JSON.stringify(jobs.filter((job) => !job.hiddenAt && ((selected && jobMatchesChange(job, selected)) || job.id === params.creation)).map((job) => [job.id, job.status, job.updatedAt])))}" data-change="${e(selected?.id || '')}" data-workspace-mode="${building ? 'build' : 'review'}" data-draft-busy="${draftBusy?.stage || ''}" data-draft-busy-status="${draftBusy?.status || ''}" data-draft-busy-change="${e(draftBusy?.change || '')}" data-view="${e(view)}" ${compact ? `data-refresh-url="${e(refreshURL)}"` : ''}>${sidebar}<main class="main" id="document" tabindex="-1">${!selected && view !== 'studio' ? simpleHeader : (compact && selected) || view === 'studio' ? compactHeader : `<div class="breadcrumbs"><button class="icon-button mobile-menu" id="navigation-toggle" aria-controls="navigation" aria-label="Toggle project navigation" aria-expanded="false">${icon('menu')}</button><span>${e(data.name)}</span>${icon('chevron')}<span>${selected?.archived ? 'Archive' : selected ? 'Changes' : 'Specifications'}</span>${selected ? `${icon('chevron')}<strong>${e(selected.id)}</strong>` : ''}</div><div class="change-header"><div><div class="change-title-line"><h1>${e(title)}</h1>${badge(state.label, state.type)}</div><p>${selected ? e(selected.id) : 'A local workspace for intent, implementation, and review.'}</p></div><div class="header-actions">${view === 'preview' ? `<button type="button" class="button" id="toggle-review-details" data-review-details aria-expanded="false" aria-controls="review-details">${icon('layers')}Details</button>` : `${selected ? link(`${icon('git')} Spec changes`, { ...base, view: 'specs' }, `button ${view === 'specs' ? 'selected-button' : ''}`) : ''}${link(`${icon('git')} Files changed${lastPreview ? '<span class="new-dot"></span>' : ''}`, { ...base, view: 'preview', job: lastPreview?.id }, `button ${view === 'preview' ? 'selected-button' : ''}`)}`}</div></div>${navigation}`}<div class="reader ${view === 'preview' || view === 'specs' ? 'review-reader' : ''}">${content}</div><footer class="workspace-footer"><span>${icon('folder')} ${e(data.name)}<span class="footer-divider">/</span>openspec</span><span>${view === 'preview' ? 'Current files compared with a proposed implementation' : 'Markdown is the source of truth'}</span></footer></main>${panel}</div>`;
}
function empty(title, copy, symbol = 'code', extra = '') {
  return `<div class="empty-state">${icon(symbol)}<h2>${title}</h2><p>${copy}</p>${extra}</div>`;
}
