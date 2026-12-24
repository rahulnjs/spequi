import * as fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import { compareLines, lineEndingStyle } from './diffs.mjs';
import { captureSpecLinks } from './spec-context.mjs';
import { walk, within, runtime, safeID, exists, writeJSON, readJSON, withLock } from './files.mjs';
import { trackDiffFailure } from './analytics.mjs';

const exec = promisify(execFile);

const ignoredDirs = new Set([
  '.git',
  '.spequi',
  '.openspec-ui',
  '.change-viewer',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.impeccable',
]);
export function eligible(relative) {
  const parts = relative.split('/');
  return !parts.some(
    (part) =>
      ignoredDirs.has(part) ||
      /^\.env(?:\.|$)/.test(part) ||
      /\.(pem|key|p12|pfx|tgz)$/i.test(part) ||
      /^(id_rsa|id_ed25519|credentials(?:\.json)?|\.npmrc|\.netrc|\.DS_Store)$/.test(part),
  );
}
export const implementationPath = (file) => !file.startsWith('openspec/') && path.posix.basename(file) !== 'apply-instr.json';
const taskStates = (text) => text.replace(/^(\s*[-*]\s+\[)[ xX](\])/gm, '$1 $2');
function taskUpdate(file, before, after, change) {
  return (
    file === `openspec/changes/${change}/tasks.md` &&
    before &&
    after &&
    !before.includes(0) &&
    !after.includes(0) &&
    taskStates(before.toString('utf8')) === taskStates(after.toString('utf8'))
  );
}
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex');
const basePath = (root, id) => runtime(root, 'previews', safeID(id));
// During a running preview only file tools whose every path stays inside its work copy pass without a prompt.
const previewFileTools = new Set([
  'read_file',
  'grep_search',
  'glob',
  'list_directory',
  'edit',
  'write_file',
  'notebook_edit',
  'read',
  'write',
  'multiedit',
  'notebookedit',
  'grep',
  'ls',
]);
export function previewAutoApprove(root, id, tool, input) {
  try {
    const name = typeof tool === 'string' ? tool.trim().toLowerCase() : '';
    if (!name || name.includes('__') || !previewFileTools.has(name)) return false;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
    const listed = [];
    for (const key of ['file_path', 'absolute_path', 'path', 'filePath', 'target_file', 'paths']) {
      const value = input[key];
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) listed.push(...value);
      else listed.push(value);
    }
    if (!listed.length) return false;
    const work = path.resolve(basePath(root, id), 'work');
    return listed.every((value) => {
      if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > 1000) return false;
      const relative = path.relative(work, path.isAbsolute(value) ? path.resolve(value) : path.resolve(work, value));
      return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    });
  } catch {
    return false;
  }
}
// In Git, snapshot tracked and new unignored files only: ignored output and local files never reach the agent.
async function snapshotFiles(root) {
  try {
    const { stdout } = await exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      timeout: 15000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return [...new Set(stdout.split('\0').filter(Boolean))].filter(eligible).sort();
  } catch {
    return walk(root, { filter: eligible });
  }
}
export async function createPreview(root, id) {
  const dir = basePath(root, id),
    baseline = path.join(dir, 'baseline'),
    work = path.join(dir, 'work');
  await fs.mkdir(baseline, { recursive: true });
  await fs.mkdir(work, { recursive: true });
  const files = await snapshotFiles(root);
  let total = 0,
    count = 0;
  const manifest = {};
  for (const relative of files) {
    let source, stat;
    try {
      source = await within(root, relative);
      stat = await fs.lstat(source);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (++count > 15000) throw new Error('Project exceeds 15000 files; narrow the project root');
    total += stat.size;
    if (stat.size > 10 * 1024 * 1024 || total > 150 * 1024 * 1024)
      throw new Error('Snapshot exceeds 10 MB per file or 150 MB total; use a smaller project');
    const content = await fs.readFile(source);
    manifest[relative] = { hash: hash(content), mode: stat.mode & 0o777 };
    const baselineFile = await within(baseline, relative);
    await fs.mkdir(path.dirname(baselineFile), { recursive: true });
    await fs.writeFile(baselineFile, content, { mode: stat.mode & 0o777 });
    // Copy-on-write where the filesystem supports it; Node falls back to a plain copy.
    const workFile = await within(work, relative);
    await fs.mkdir(path.dirname(workFile), { recursive: true });
    await fs.copyFile(baselineFile, workFile, fs.constants.COPYFILE_FICLONE);
    await fs.chmod(workFile, stat.mode & 0o777);
  }
  await writeJSON(path.join(dir, 'manifest.json'), manifest);
  return work;
}
// Settled previews no longer need the agent's copy; diffs, apply and impact read baseline/ and proposed/.
export async function cleanupPreviewWork(root, jobs) {
  let removed = 0;
  for (const job of jobs) {
    if (job.action !== 'preview' || !['completed', 'failed', 'cancelled'].includes(job.status)) continue;
    try {
      const work = path.join(basePath(root, job.id), 'work');
      if (!(await exists(work))) continue;
      await fs.rm(work, { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}
async function getBuffer(root, file) {
  const absolute = await within(root, file);
  return (await exists(absolute)) ? fs.readFile(absolute) : null;
}
export async function freezePreview(root, id, { change } = {}) {
  const dir = basePath(root, id),
    baseline = path.join(dir, 'baseline'),
    work = path.join(dir, 'work'),
    proposed = path.join(dir, 'proposed');
  if (await exists(path.join(dir, 'result.json'))) throw new Error('This preview is already frozen');
  const manifest = await readJSON(path.join(dir, 'manifest.json'));
  if (!manifest) throw new Error('Preview baseline is missing');
  const files = new Set([...Object.keys(manifest), ...(await walk(work, { filter: eligible }))]);
  const changes = [],
    taskUpdates = [],
    unsupported = [];
  await fs.mkdir(proposed, { recursive: true });
  for (const file of [...files].sort()) {
    const before = await getBuffer(baseline, file),
      after = await getBuffer(work, file);
    if ((before && after && before.equals(after)) || (!before && !after)) continue;
    const tracking = !implementationPath(file);
    if (tracking && !taskUpdate(file, before, after, change)) {
      if (change && file === `openspec/changes/${change}/tasks.md`)
        throw new Error(
          'Task updates must only change checkbox states. Preserve tasks.md wording, order and line endings in the isolated copy, then finish again.',
        );
      continue;
    }
    if (after?.length > 2 * 1024 * 1024 || before?.length > 2 * 1024 * 1024 || before?.includes(0) || after?.includes(0)) {
      unsupported.push(file);
      continue;
    }
    if (after) {
      const target = await within(proposed, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, after, { mode: (await fs.stat(await within(work, file))).mode & 0o777 });
    }
    const oldText = before?.toString('utf8') || '',
      newText = after?.toString('utf8') || '';
    const lines = compareLines(oldText, newText);
    (tracking ? taskUpdates : changes).push({
      file,
      type: !before ? 'added' : !after ? 'deleted' : 'modified',
      beforeHash: before ? hash(before) : null,
      afterHash: after ? hash(after) : null,
      lineEndings: { before: lineEndingStyle(oldText), after: lineEndingStyle(newText) },
      additions: lines.filter((part) => part.added).reduce((sum, part) => sum + part.count, 0),
      deletions: lines.filter((part) => part.removed).reduce((sum, part) => sum + part.count, 0),
      patch: createTwoFilesPatch(before ? `a/${file}` : '/dev/null', after ? `b/${file}` : '/dev/null', oldText, newText),
    });
  }
  const result = { changes, taskUpdates, unsupported, completedAt: new Date().toISOString(), applied: false };
  result.specContext = await captureSpecLinks(root, id, changes);
  await writeJSON(path.join(dir, 'result.json'), result);
  // Only after a successful freeze: a rejected finish keeps work/ so the agent can retry.
  await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  return result;
}
export async function previewResult(root, id) {
  const result = await readJSON(path.join(basePath(root, id), 'result.json'));
  if (!result || !Array.isArray(result.changes)) return result;
  // Older snapshots also included planning artifacts in the code review.
  const excluded = result.changes.filter((item) => !implementationPath(item.file));
  if (excluded.length && !result.taskUpdates) {
    result.taskUpdates = [];
    const job = await readJSON(runtime(root, 'jobs', `${safeID(id)}.json`));
    for (const item of excluded)
      if (
        job?.change &&
        taskUpdate(
          item.file,
          await getBuffer(path.join(basePath(root, id), 'baseline'), item.file),
          await getBuffer(path.join(basePath(root, id), 'proposed'), item.file),
          job.change,
        )
      )
        result.taskUpdates.push(item);
  }
  result.changes = result.changes.filter((item) => implementationPath(item.file));
  result.unsupported = result.unsupported.filter(implementationPath);
  return result;
}
// What the agent has written so far in its isolated copy, for the generation screen.
export async function livePreviewFile(root, id) {
  const dir = basePath(root, id),
    manifest = await readJSON(path.join(dir, 'manifest.json'));
  if (!manifest) return null;
  const names = Object.keys(manifest).filter(implementationPath);
  const changed = [];
  for (let index = 0; index < names.length && changed.length < 60; index += 96) {
    const stats = await Promise.all(
      names.slice(index, index + 96).map(async (file) => {
        try {
          const [worked, saved] = await Promise.all([fs.stat(path.join(dir, 'work', file)), fs.stat(path.join(dir, 'baseline', file))]);
          return worked.size !== saved.size || worked.mtimeMs - saved.mtimeMs > 1000
            ? { file, at: worked.mtimeMs, size: worked.size, created: !saved.size }
            : null;
        } catch {
          return null;
        }
      }),
    );
    for (const stat of stats) if (stat) changed.push(stat);
  }
  if (!changed.length) return null;
  changed.sort((left, right) => right.at - left.at);
  const current = changed[0];
  const summary = { count: changed.length, file: current.file, created: current.created, before: '', after: '' };
  if (current.size > 512 * 1024) return summary;
  const [before, after] = await Promise.all([
    getBuffer(path.join(dir, 'baseline'), current.file),
    getBuffer(path.join(dir, 'work'), current.file),
  ]);
  if (!after || after.includes(0) || before?.includes(0)) return summary;
  return { ...summary, created: !before, before: before?.toString('utf8') || '', after: after.toString('utf8') };
}
// Tool steps the attached agent reports while generating, for the waiting card.
const activityVerbs = (tool) => {
  const name = String(tool || '').toLowerCase();
  if (!name || /todo|memory|web|fetch|shell|bash|terminal|command|skill|plan/.test(name)) return null;
  if (/^(read|view|open)/.test(name)) return 'Reading';
  if (/grep|glob|search|find/.test(name)) return 'Searching';
  if (/edit|write|patch|replace|create/.test(name)) return 'Editing';
  return null;
};
const privatePath = /^(?:openspec|node_modules)(?:\/|$)|^\./i;
function activityTarget(root, id, raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return '';
  const value = raw.trim().replace(/\\/g, '/');
  const lower = value.toLowerCase();
  const work = `${basePath(root, id)}/work`.replace(/\\/g, '/');
  const project = `${root}`.replace(/\\/g, '/');
  const relative = `.spequi/previews/${safeID(id)}/work/`;
  let file = null;
  if (lower === work.toLowerCase()) file = '';
  else if (lower.startsWith(`${work.toLowerCase()}/`)) file = value.slice(work.length + 1);
  else if (lower === project.toLowerCase()) file = '';
  else if (lower.startsWith(`${project.toLowerCase()}/`)) {
    file = value.slice(project.length + 1);
    if (file.toLowerCase().startsWith(relative)) file = file.slice(relative.length);
    else if (privatePath.test(file)) return null;
  } else if (/^[a-z]:\//i.test(value) || value.startsWith('//') || value.startsWith('/')) return null;
  else {
    file = value;
    if (file.toLowerCase().startsWith(relative)) file = file.slice(relative.length);
  }
  const parts = file.split('/');
  if (parts.includes('..')) return null;
  file = path.posix.normalize(parts.filter((part) => part && part !== '.').join('/') || '.');
  if (file === '.' || file === './') return '';
  if (file.startsWith('../')) return null;
  return privatePath.test(file) ? null : file;
}
export async function readPreviewActivity(root, id) {
  const saved = await readJSON(path.join(basePath(root, id), 'activity.json'), { steps: [] }).catch(() => null);
  const steps = Array.isArray(saved?.steps) ? saved.steps : [];
  return steps
    .filter((step) => step && typeof step.verb === 'string' && Number.isFinite(step.at))
    .map((step) => ({
      at: step.at,
      verb: step.verb,
      target: typeof step.target === 'string' ? step.target : '',
      done: Boolean(step.done),
      ...(Number.isFinite(step.endedAt) ? { endedAt: step.endedAt } : {}),
    }));
}
export async function recordPreviewActivity(root, id, payload = {}) {
  const verb = activityVerbs(payload.tool);
  if (!verb) return false;
  const target = activityTarget(root, id, payload.path);
  if (target === null || (!target && verb !== 'Searching')) return false;
  const at = Date.now(),
    done = payload.phase === 'end';
  const file = path.join(basePath(root, id), 'activity.json');
  return withLock(
    runtime(root, `preview-activity-${safeID(id)}.lock`),
    async () => {
      const saved = await readJSON(file, { steps: [] }).catch(() => ({ steps: [] }));
      const steps = Array.isArray(saved?.steps)
        ? saved.steps.filter((step) => step && typeof step.verb === 'string' && Number.isFinite(step.at))
        : [];
      if (done) {
        const index = steps.findLastIndex((step) => !step.done && step.verb === verb && step.target === target && at - step.at < 600000);
        if (index >= 0) steps[index] = { ...steps[index], done: true, endedAt: at };
        else steps.push({ at, verb, target, done: true, endedAt: at });
      } else steps.push({ at, verb, target, done: false });
      await writeJSON(file, { steps: steps.slice(-40) });
      return true;
    },
    { waitMs: 1000 },
  ).catch(() => false);
}
export async function previewContents(root, id, file) {
  const result = await previewResult(root, id);
  const change = result?.changes.find((change) => change.file === file);
  if (!change) throw new Error('File is not part of this preview');
  const dir = basePath(root, id);
  const before = await getBuffer(path.join(dir, 'baseline'), file),
    after = await getBuffer(path.join(dir, 'proposed'), file);
  if ((change.beforeHash && before === null) || (change.afterHash && after === null)) await trackDiffFailure(root, id, 'missing_snapshot');
  return { before: before?.toString('utf8') || '', after: after?.toString('utf8') || '' };
}
export async function applyPreview(root, id) {
  return withLock(runtime(root, 'apply.lock'), async () => {
    const dir = basePath(root, id),
      result = await previewResult(root, id);
    if (!result || result.applied) throw new Error('Preview is unavailable or already applied');
    if (result.unsupported.length) throw new Error('Preview contains unsupported binary or oversized changes; apply is disabled');
    if (!result.changes.length) throw new Error('Preview contains no file changes');
    const conflicts = [],
      writes = [];
    const manifest = await readJSON(path.join(dir, 'manifest.json'));
    const job = result.taskUpdates?.length ? await readJSON(runtime(root, 'jobs', `${safeID(id)}.json`)) : null;
    for (const change of [...result.changes, ...(result.taskUpdates || [])]) {
      if (!eligible(change.file)) throw new Error('Preview contains an excluded path');
      const target = await within(root, change.file);
      const current = await getBuffer(root, change.file);
      if ((current ? hash(current) : null) !== change.beforeHash) conflicts.push(change.file);
      const proposed = await getBuffer(path.join(dir, 'proposed'), change.file);
      if ((proposed ? hash(proposed) : null) !== change.afterHash) throw new Error(`Proposed file changed after review: ${change.file}`);
      const original = await getBuffer(path.join(dir, 'baseline'), change.file);
      if ((original ? hash(original) : null) !== change.beforeHash) throw new Error('Preview baseline was modified');
      if (!implementationPath(change.file) && !taskUpdate(change.file, original, proposed, job?.change))
        throw new Error('Invalid task completion update');
      writes.push({
        ...change,
        target,
        current,
        proposed,
        mode:
          manifest[change.file]?.mode ??
          (proposed ? (await fs.stat(await within(path.join(dir, 'proposed'), change.file))).mode & 0o777 : 0o644),
      });
    }
    if (conflicts.length) throw new Error(`Project changed since preview. No files applied. Conflicts: ${conflicts.join(', ')}`);
    const backupRoot = runtime(root, 'backups', safeID(id));
    await fs.mkdir(backupRoot, { recursive: true });
    for (const write of writes)
      if (write.current) {
        const backup = await within(backupRoot, write.file);
        await fs.mkdir(path.dirname(backup), { recursive: true });
        await fs.writeFile(backup, write.current, { mode: write.mode });
      }
    await writeJSON(
      path.join(backupRoot, 'changes.json'),
      writes.map(({ file, type, beforeHash, afterHash }) => ({ file, type, beforeHash, afterHash })),
    );
    const completed = [];
    try {
      for (const write of writes) {
        await within(root, write.file);
        completed.push(write);
        if (write.proposed) {
          await fs.mkdir(path.dirname(write.target), { recursive: true });
          const temp = `${write.target}.spequi-${id}.tmp`;
          await fs.writeFile(temp, write.proposed, { mode: write.mode });
          await fs.rename(temp, write.target);
        } else await fs.unlink(write.target);
      }
      result.applied = true;
      result.appliedAt = new Date().toISOString();
      await writeJSON(path.join(dir, 'result.json'), result);
      return result;
    } catch (error) {
      for (const write of completed.reverse()) {
        if (write.current) await fs.writeFile(write.target, write.current, { mode: write.mode });
        else await fs.unlink(write.target).catch(() => {});
      }
      throw error;
    }
  });
}
