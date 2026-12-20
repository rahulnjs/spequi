import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { within } from './files.mjs';
import { escape as e, markdown, jobMatchesChange } from './specs.mjs';

const titles = {
  'start-plan': 'Started this change',
  'create-change': 'Created this change',
  propose: 'Proposed this change',
  explore: 'Question',
  'plan-next': 'Next artifact',
  'revise-plan': 'Revision',
  'update-specs': 'Revision from review comments',
  preview: 'Implementation preview',
  verify: 'Verification',
  impact: 'Impact analysis',
  'sync-specs': 'Specifications synced',
  archive: 'Archived',
};

function oneLine(text, limit) {
  const value = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : limit).replace(/[,;:.—-]+$/, '')}…`;
}

function artifactOf(text) {
  return (
    /Wrote ([a-z0-9-]+)\.md/i.exec(text)?.[1] ||
    /Created the ([a-z0-9-]+) artifact/i.exec(text)?.[1] ||
    (/(?:^|[\s:])specs\/[^/\s]+\//.test(text) ? 'specs' : '')
  );
}

function stamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { day: '', clock: '', iso: '' };
  return {
    day: date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
    clock: date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    iso: date.toISOString(),
  };
}

function anchorLabel(value) {
  const anchor = String(value || '').trim();
  if (!anchor) return '';
  if (/^entire file$/i.test(anchor)) return 'whole file';
  const match = /^(artifact|document|current|proposed) lines (\d+)[–-](\d+)$/.exec(anchor);
  if (!match) return anchor;
  const range = match[2] === match[3] ? `line ${match[2]}` : `lines ${match[2]}–${match[3]}`;
  return ['artifact', 'document'].includes(match[1]) ? range : `${match[1]} ${range.replace(/^lines? /, '')}`;
}

// The exported feedback document is the immutable record of what a reviewer asked;
// a comment re-sent in a later export belongs to the revision that first carried it.
function parseFeedback(document) {
  const start = document.indexOf('\n## Reviewer comments');
  if (start < 0) return [];
  const comments = [];
  let file = '',
    current = null,
    block = '',
    fence = '';
  for (const line of document.slice(start).split(/\r?\n/)) {
    if (fence) {
      if (line.trimEnd() === fence) fence = '';
      else current.snippet = current.snippet ? `${current.snippet}\n${line}` : line;
      continue;
    }
    const heading = /^### File: (.+)$/.exec(line);
    if (heading) {
      file = heading[1].trim();
      current = null;
      block = '';
      continue;
    }
    const comment = /^#### Comment ([0-9a-fA-F]{8}-[0-9a-fA-F-]+)$/.exec(line);
    if (comment) {
      current = { id: comment[1], file, anchor: '', text: '', snippet: '' };
      comments.push(current);
      block = '';
      continue;
    }
    if (!current) continue;
    if (block === 'text') {
      if (line.startsWith('> ')) {
        current.text += `${current.text ? '\n' : ''}${line.slice(2)}`;
        continue;
      }
      if (!line.trim()) continue;
      block = '';
    }
    const location = /^Location: (.+)$/.exec(line);
    if (location) {
      current.anchor = location[1].trim();
      continue;
    }
    if (line === 'Reviewer text (verbatim):') {
      block = 'text';
      continue;
    }
    if (line === 'Selected source context (frozen):') {
      block = 'source';
      continue;
    }
    const opening = block === 'source' ? /^(`{3,})\s*$/.exec(line) : null;
    if (opening) {
      fence = opening[1];
      block = '';
    }
  }
  return comments.filter((comment) => comment.text);
}

async function exportedComments(root, job, sent) {
  if (!job.feedbackPath) return [];
  const document = await fs.readFile(await within(root, job.feedbackPath), 'utf8').catch(() => '');
  if (!document) return [];
  if (job.feedbackHash && createHash('sha256').update(document).digest('hex') !== job.feedbackHash) return [];
  const fresh = [];
  for (const comment of parseFeedback(document)) {
    if (sent.has(comment.id)) continue;
    sent.add(comment.id);
    fresh.push(comment);
  }
  return fresh;
}

export async function requestHistory(root, change, jobs) {
  const visible = jobs
    .filter((job) => !job.hiddenAt && titles[job.action] && jobMatchesChange(job, change))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const anchor = visible.find((job) => ['start-plan', 'create-change', 'propose'].includes(job.action))?.message?.trim() || '';
  const sent = new Set();
  const entries = [];
  for (const job of visible) {
    const comments = job.action === 'update-specs' ? await exportedComments(root, job, sent) : [];
    const latest =
      (job.logs || [])
        .map((log) => String(log.message || '').trim())
        .filter((message) => message && !/^Your request is (queued|running)\.?$/.test(message))
        .at(-1) || '';
    const artifact = job.action === 'plan-next' ? artifactOf(latest) : '';
    entries.push({
      id: job.id,
      action: job.action,
      at: stamp(job.createdAt),
      title: titles[job.action],
      detail: artifact,
      words: job.action === 'plan-next' && anchor && job.message === anchor ? '' : String(job.message || '').trim(),
      attachments: job.attachments || [],
      comments,
      outcome: job.action === 'plan-next' && artifact ? '' : oneLine(latest, 200),
    });
    // The agent's questions and their answers are why the plan reads as it does; unanswered ones are still open in the conversation.
    for (const item of (job.questions || []).filter((question) => question.answeredAt))
      entries.push({
        id: item.id,
        action: 'question',
        at: stamp(item.askedAt || item.answeredAt),
        title: 'Your agent asked',
        detail: '',
        words: String(item.message || '').trim(),
        attachments: [],
        comments: [],
        answer: item.skipped ? { skipped: true, text: 'Your agent decided and recorded the assumption in the plan.' } : { text: String(item.answer || '').trim() },
        outcome: '',
      });
  }
  return entries;
}

export function renderRequestHistory(entries, change) {
  let day = '';
  const items = entries
    .map((entry) => {
      const newDay = entry.at.day && entry.at.day !== day ? entry.at.day : '';
      if (newDay) day = entry.at.day;
      const words = entry.words ? `<div class="history-markdown history-words">${markdown(entry.words)}</div>` : '';
      const attachments = entry.attachments.length
        ? `<div class="history-attachments">${entry.attachments
            .map((file) => {
              const image = /^image\/(png|jpeg|webp)$/.test(file.type);
              return `<a class="comment-image" href="${e(file.url)}" target="_blank" rel="noopener noreferrer"${image ? ' data-image-preview aria-haspopup="dialog"' : ''}>${image ? `<img src="${e(file.url)}" alt="${e(file.name)}" loading="lazy">` : `<span>${e(file.name)}</span>`}</a>`;
            })
            .join('')}</div>`
        : '';
      const comments = entry.comments
        .map((comment) => {
          const file = comment.file.startsWith(`openspec/changes/${change.id}/`)
            ? comment.file.slice(`openspec/changes/${change.id}/`.length)
            : comment.file;
          const meta = [file, anchorLabel(comment.anchor)]
            .filter(Boolean)
            .map((value) => `<code>${e(value)}</code>`)
            .join('');
          return `<article class="history-comment"><div class="history-markdown history-comment-words">${markdown(comment.text)}</div><p class="history-comment-meta">${meta}</p>${comment.snippet ? `<div class="history-markdown history-comment-source">${markdown(comment.snippet)}</div>` : ''}</article>`;
        })
        .join('');
      const resend =
        entry.action === 'update-specs' && !entry.comments.length
          ? '<p class="history-outcome">The comments in this export were already sent.</p>'
          : '';
      const answer = entry.answer
        ? `<div class="history-answer${entry.answer.skipped ? ' history-answer-skipped' : ''}"><span class="history-answer-label">${entry.answer.skipped ? 'Skipped' : 'Answer'}</span><p>${e(entry.answer.text)}</p></div>`
        : '';
      const outcome = entry.outcome ? `<p class="history-outcome">${e(entry.outcome)}</p>` : '';
      return `<li class="history-entry"><time class="history-when" datetime="${e(entry.at.iso)}">${newDay ? `<span class="history-day">${e(newDay)}</span>` : ''}<span class="history-clock">${e(entry.at.clock)}</span></time><div class="history-entry-body"><p class="history-title">${e(entry.title)}${entry.detail ? `<span class="history-detail"> · ${e(entry.detail)}</span>` : ''}</p>${words}${answer}${attachments}${comments}${resend}${outcome}</div></li>`;
    })
    .join('');
  return `<div class="request-history"><p class="request-history-intro">Everything asked for this change, in order — kept here, not in the spec files.</p><ol class="request-history-list">${items}</ol></div>`;
}
