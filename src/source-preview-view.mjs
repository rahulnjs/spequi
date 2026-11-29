import { escape as e } from './specs.mjs';
import { savedAnalysis } from './spec-impact.mjs';
import { modelInfo } from './direct-preview.mjs';

export async function renderSourcePreviewTools(root, selected, hasPreview, pending, icon) {
  if (!selected || selected.archived) return '';
  const [analysis, model] = await Promise.all([savedAnalysis(root, selected.id), modelInfo(root)]);
  const disabled = pending ? 'disabled' : '';
  const hidden = `<input type="hidden" name="change" value="${e(selected.id)}">`;
  const action = (kind, label) =>
    `<button type="submit" class="button" ${disabled}>${icon(kind === 'analyze' ? 'search' : 'git')}${label}</button>`;
  const candidates = analysis
    ? `<p class="source-analysis-note">${analysis.candidates.length} likely affected ${analysis.candidates.length === 1 ? 'file' : 'files'} · ${analysis.coverage.scanned} scanned. ${analysis.stale ? '<strong>Inputs changed. Analyze again before generating.</strong>' : 'These suggestions contain no proposed edits.'}</p><div class="source-candidates">${analysis.candidates.map((candidate, index) => `<div class="source-candidate">${model.configured ? `<label class="source-context-choice"><input type="checkbox" name="files" value="${e(candidate.file)}" form="model-preview-form" ${analysis.stale || !model.configured || pending ? 'disabled' : ''}><span>Select ${e(candidate.file)} as model context</span></label>` : ''}<details id="source-candidate-${index}"><summary><code>${e(candidate.file)}</code><span class="badge">${e(candidate.strength)}</span></summary><ul>${candidate.evidence.map((item) => `<li><strong>${e(item.kind)}</strong> ${e(item.text)}${item.artifact ? `<small>${e(item.artifact)}:${item.line}</small>` : ''}</li>`).join('')}</ul><pre aria-label="Source context for ${e(candidate.file)}">${candidate.excerpt.map((item) => `${item.line}  ${e(item.text)}`).join('\n')}</pre></details></div>`).join('') || '<p>No matching files yet. Add filenames or symbols to the plan, then scan again.</p>'}</div><details class="source-coverage" id="source-analysis-coverage"><summary>Analysis coverage</summary><p>${e(analysis.coverage.scope)}</p><p>${analysis.coverage.skipped.length} skipped files · ${analysis.coverage.unresolved.length} unresolved references · ${analysis.coverage.omitted} additional candidates omitted.</p>${
        analysis.coverage.skipped.length
          ? `<ul>${analysis.coverage.skipped
              .slice(0, 20)
              .map((item) => `<li><code>${e(item.file)}</code> — ${e(item.reason)}</li>`)
              .join('')}</ul>`
          : ''
      }${
        analysis.coverage.unresolved.length
          ? `<ul>${analysis.coverage.unresolved
              .slice(0, 20)
              .map((item) => `<li><code>${e(item.reference)}</code> in ${e(item.file)}</li>`)
              .join('')}</ul>`
          : ''
      }</details>`
    : '';
  const modelForm = model.configured
    ? `<form id="model-preview-form" data-source-action="model" action="/api/source-preview/model" method="post">${hidden}<input type="hidden" name="analysisId" value="${e(analysis?.id || '')}"><p>Generate with <strong>${e(model.model)}</strong> at <code>${e(model.destination)}</code>. This sends the planning documents and only the source files you select (up to 12). Review the proposed edits before applying.</p><button type="submit" class="button" ${pending || !analysis || analysis.stale || !analysis.candidates.length ? 'disabled' : ''}>${icon('spark')}Generate with model</button></form>`
    : '';
  return `<details class="source-preview-tools" id="source-preview-tools"><summary>${icon('search')}<strong>Affected files</strong><span class="source-analysis-state">${analysis ? `${analysis.candidates.length} matches${analysis.stale ? ' · Outdated' : ''}` : 'Not scanned'}</span>${icon('chevron')}</summary><div class="source-preview-body" data-analysis-id="${e(analysis?.id || '')}"><div class="source-analysis-toolbar"><p>Find files referenced by this plan. Nothing is changed.</p><form data-source-action="analyze" action="/api/source-preview/analyze" method="post">${hidden}${action('analyze', analysis ? 'Scan again' : 'Scan files')}</form></div>${candidates}${modelForm}<div id="source-preview-feedback" role="status" aria-live="polite"></div></div></details>`;
}
