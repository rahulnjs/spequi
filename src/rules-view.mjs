import { escape as e } from './specs.mjs';
import { highlightSource, renderTokens } from './highlighting.mjs';

const labels = {
  proposal: 'proposal.md',
  specs: 'specs/**',
  design: 'design.md',
  tasks: 'tasks.md',
  apply: 'on apply',
  archive: 'on archive',
};

function shorten(text) {
  if (text.length <= 20) return text;
  const cut = text.slice(0, 20);
  const space = cut.lastIndexOf(' ');
  return `${(space >= 6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function chips(rules, limit = 2) {
  const all = [...Object.values(rules.list).flat(), ...rules.personal];
  if (rules.context) all.unshift(rules.context);
  const shown = all.slice(0, limit).map((text) => `<span>${e(shorten(text))}</span>`);
  if (all.length > limit) shown.push(`<span>+${all.length - limit}</span>`);
  return shown.join('');
}

export function renderRulesBanner(rules, { icon } = {}) {
  const count = rules.counts.effective;
  const copy = count
    ? `<strong>${count} project ${count === 1 ? 'rule' : 'rules'} will apply to this spec</strong><small>${rules.counts.shared} shared · ${rules.counts.personal} yours · read when your request is claimed</small>`
    : '<strong>No project rules yet</strong><small>Add rules your agent must follow on every request in this project</small>';
  return `<div class="rules-banner${count ? '' : ' empty'}" data-rules-banner><span class="icon">${icon('rules')}</span><span class="copy">${copy}</span>${count ? `<span class="banner-chips">${chips(rules)}</span>` : ''}<button type="button" class="button" data-rules-open aria-haspopup="dialog">${icon('rules')}${count ? 'View rules' : 'Add rules'}</button></div>`;
}

function ruleRow(text, { target, scope, index, when, note = '' }) {
  return `<div class="lrule" data-rule data-target="${e(target)}" data-scope="${e(scope)}"${index === undefined ? '' : ` data-index="${index}"`} role="button" tabindex="0" title="Click to edit"><div class="ltxt"><p>${e(text)}</p>${note}</div><span class="edit-hint">Edit</span></div>`;
}

function emptyRow({ target, scope, label = 'No rule set.' }) {
  return `<div class="lrule empty" data-rule data-target="${e(target)}" data-scope="${e(scope)}" role="button" tabindex="0" title="Click to add"><div class="ltxt"><p>${e(label)}</p></div><span class="edit-hint">Add</span></div>`;
}

function row(key, when, rules, { target, scope }) {
  const rows = Array.isArray(rules)
    ? rules.map((text, index) => ruleRow(text, { target, scope, index })).join('')
    : rules
      ? ruleRow(rules, { target, scope })
      : '';
  return `<div class="lrow"><div class="lkey">${key}<span class="lwhen">${e(when)}</span></div><div class="lrules">${rows || emptyRow({ target, scope })}</div></div>`;
}

function ledger(rules, { icon } = {}) {
  const artifacts = rules.artifacts
    .map((name) =>
      row(`rules › ${name}`, labels[name] || '', rules.list[name], {
        target: `rules:${name}`,
        scope: 'shared',
      }),
    )
    .join('');
  const personal = rules.personal.length
    ? rules.personal.map((text, index) => ruleRow(text, { target: 'personal', scope: 'personal', index })).join('')
    : emptyRow({
        target: 'personal',
        scope: 'personal',
        label: 'No personal rule yet.',
      });
  return `<section class="sec">
  <div class="sec-head"><span class="dot shared"></span><h2>Shared rules</h2><span class="path">${e('openspec/config.yaml')} · committed</span></div>
  ${row('context', 'every artifact', rules.context, { target: 'context', scope: 'shared' })}
  ${artifacts}
  ${row('operations › apply › guidance', labels.apply, rules.operations.apply, { target: 'operations:apply', scope: 'shared' })}
  ${row('operations › archive › guidance', labels.archive, rules.operations.archive, { target: 'operations:archive', scope: 'shared' })}
  <button type="button" class="add-rule" data-rule-add="shared">${icon ? icon('plus') : ''}Add a shared rule</button>
</section>
<section class="sec">
  <div class="sec-head"><span class="dot mine"></span><h2>Your rules</h2><span class="path">${e('.spequi/rules.local.md')} · never pushed</span></div>
  <div class="lrow"><div class="lkey">rules.local<span class="lwhen">after the shared rules</span></div><div class="lrules">${personal}</div></div>
  <button type="button" class="add-rule" data-rule-add="personal">${icon ? icon('plus') : ''}Add a personal rule</button>
</section>`;
}

function tabs(rules, { icon } = {}) {
  return `<nav class="rules-tabs" role="tablist" aria-label="Rules or file">
  <span class="thumb">
    <button type="button" role="tab" class="on" aria-selected="true" data-rules-tab="rules">Rules<span class="n">${rules.counts.effective}</span></button>
    <button type="button" role="tab" aria-selected="false" data-rules-tab="file">${icon ? icon('file') : ''}File<span class="n">2 files</span></button>
  </span>
  <span class="rules-tabs-note">read once, when a request is claimed</span>
</nav>`;
}

function fileBlocks(rules) {
  const block = (title, html) => `<section class="file-block"><h3>${e(title)}</h3><pre class="file-source">${html}</pre></section>`;
  return `${block('openspec/config.yaml', rules.code?.shared || e(rules.files.shared || 'Not created yet.'))}${block('.spequi/rules.local.md', rules.code?.personal || e(rules.files.personal || 'Not created yet.'))}`;
}

export async function highlightRules(rules) {
  if (!rules.initialized) return rules;
  const [shared, personal] = await Promise.all([
    highlightSource(rules.files.shared || 'Not created yet.', 'config.yaml'),
    highlightSource(rules.files.personal || 'Not created yet.', 'rules.local.md'),
  ]);
  rules.code = {
    shared: shared.lines.map((line) => renderTokens(line)).join('\n'),
    personal: personal.lines.map((line) => renderTokens(line)).join('\n'),
  };
  return rules;
}

export function renderRulesPanels(rules, { icon } = {}) {
  return { rules: ledger(rules, { icon }), file: fileBlocks(rules) };
}

export function renderRulesPage(rules, { icon } = {}) {
  if (!rules.initialized)
    return `<div class="rules-empty">${icon('rules')}<h2>OpenSpec is not initialised</h2><p>Run <code>openspec init</code> in this project, then reload the page to set project rules.</p></div>`;
  const note = `<p class="foot-note">${icon('privacy')}<span><strong>Rules constrain, they do not grant access.</strong> They cannot widen the preview boundary, skip the Apply confirmation or push without confirmation.</span></p>`;
  return `<div class="rules-page" data-rules data-rule-artifacts="${e(rules.artifacts.join(','))}">
  <div class="rules-head">
    <div><h1>Project rules</h1><p class="rules-lead">Every request in this project reads these rules before it writes anything. The shared list travels with the repo; your own rules layer on top and stay on this machine.</p></div>
  </div>
  ${tabs(rules, { icon })}
  <div data-rules-panel="rules">${ledger(rules, { icon })}${note}</div>
  <div data-rules-panel="file" hidden>${fileBlocks(rules)}</div>
  <p class="rules-status" data-rules-status role="status" aria-live="polite"></p>
</div>`;
}

function payloadBlock(rules) {
  const shared = [];
  if (rules.context) shared.push(rules.context);
  for (const name of rules.artifacts) for (const text of rules.list[name] || []) shared.push(text);
  if (rules.operations.apply) shared.push(rules.operations.apply);
  if (rules.operations.archive) shared.push(rules.operations.archive);
  const all = [...shared, ...rules.personal].map((text) => text.replace(/\s+/g, ' ').trim());
  const head = `<p class="payload-head">${e(`Project rules (effective, ${all.length})`)}</p>`;
  if (!all.length) return `<div class="payload">${head}<p class="payload-rule empty">No rule is set yet.</p></div>`;
  const rows = all
    .map(
      (text, index) =>
        `<li class="payload-rule"><span class="payload-n">${index + 1}</span><p>${e(text)}</p>${index >= shared.length ? '<span class="payload-tag">yours</span>' : ''}</li>`,
    )
    .join('');
  return `<div class="payload">${head}<ol class="payload-list">${rows}</ol></div>`;
}

function ago(stamp) {
  const minutes = Math.max(1, Math.round((Date.now() - stamp) / 60000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function renderRulesSide(rules, { icon } = {}) {
  if (!rules.initialized) return '';
  const saved = rules.updatedAt ? `Last saved ${ago(rules.updatedAt)}` : 'Nothing saved yet';
  return `<section class="inspector-section"><p class="side-eyebrow">Effective for every request</p><div class="side-count"><strong>${rules.counts.effective} ${rules.counts.effective === 1 ? 'rule' : 'rules'}</strong><span>${rules.counts.shared} shared · ${rules.counts.personal} yours</span></div><p class="side-note">Read once, when a request is claimed. An edit here changes the next request, not one already running.</p></section>
  <section class="inspector-section"><p class="side-eyebrow">Rule files</p><div class="file-row"><span>openspec/config.yaml</span><b>Committed</b></div><div class="file-row"><span>.spequi/rules.local.md</span><b>Local</b></div><p class="side-note">Shared rules travel with the repo. Your layer is never committed or pushed.</p></section>
  <section class="inspector-section"><p class="side-eyebrow">What the agent receives<button type="button" class="side-expand" data-payload-open aria-haspopup="dialog" aria-label="Expand what the agent receives" title="Expand">${icon('expand')}</button></p>${payloadBlock(rules)}<p class="side-note">Composed into the job instruction at claim time.</p></section>
  <section class="inspector-section"><div class="saved-row"><i class="dot"></i>${e(saved)}</div></section>
  <dialog class="payload-dialog" id="payload-dialog" aria-labelledby="payload-dialog-title">
  <div class="rules-dialog-head"><div><h2 id="payload-dialog-title">What the agent receives</h2><p class="rules-dialog-meta">${rules.counts.effective} effective · ${rules.counts.shared} shared · ${rules.counts.personal} yours</p></div><button type="button" class="icon-button" data-payload-close aria-label="Close what the agent receives">${icon('close')}</button></div>
  <div class="rules-dialog-body">${payloadBlock(rules)}</div>
  <div class="rules-dialog-foot">${icon('privacy')}<span>Read once, when a request is claimed.</span><button type="button" class="button primary" data-payload-close>Done</button></div>
</dialog>`;
}

export function renderRulesDialog(rules, { icon } = {}) {
  return `<dialog class="rules-dialog" id="rules-dialog" aria-labelledby="rules-dialog-title" data-rules data-rule-artifacts="${e(rules.artifacts.join(','))}">
  <div class="rules-dialog-head"><div><h2 id="rules-dialog-title">Project rules</h2><p class="rules-dialog-meta">${rules.counts.effective} effective · ${rules.counts.shared} shared · ${rules.counts.personal} yours</p></div><button type="button" class="icon-button" data-rules-close aria-label="Close project rules">${icon('close')}</button></div>
  <div class="rules-dialog-body">${tabs(rules, { icon })}<div data-rules-panel="rules">${ledger(rules, { icon })}</div><div data-rules-panel="file" hidden>${fileBlocks(rules)}</div></div>
  <div class="rules-dialog-foot">${icon('privacy')}<span>Rules constrain, they do not grant access.</span><button type="button" class="button primary" data-rules-close>Done</button></div>
  <p class="rules-status" data-rules-status role="status" aria-live="polite"></p>
</dialog>`;
}
