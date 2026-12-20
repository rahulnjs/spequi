import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { registryArgs } from './edition.mjs';
import { promisify } from 'node:util';
import { readJSON, writeJSON, runtime, exists, withLock } from './files.mjs';

const exec = promisify(execFile);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const metadata = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
const command = Object.keys(metadata.bin)[0];
const release = (value) => /^\d+\.\d+\.\d+$/.test(value || '');
const newer = (a, b) => {
  const left = a.split('.').map(Number),
    right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i];
  return false;
};

async function npmEntry() {
  const candidates = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')];
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(directory, 'node_modules/npm/bin/npm-cli.js'));
    for (const name of ['npm', 'npm.cmd']) {
      const resolved = await fs.realpath(path.join(directory, name)).catch(() => null);
      if (resolved?.endsWith('npm-cli.js')) candidates.push(resolved);
    }
  }
  for (const file of candidates)
    if (
      file &&
      (await fs.stat(file).then(
        (stat) => stat.isFile(),
        () => false,
      ))
    )
      return file;
  throw new Error('npm could not be found. Install Node.js with npm and retry.');
}

function lastJSON(text) {
  const output = String(text || '').trim();
  try {
    return JSON.parse(output);
  } catch {}
  const start = output.lastIndexOf('{');
  if (start < 0) throw new Error('The downloaded runtime did not report its location.');
  return JSON.parse(output.slice(start));
}

export async function checkForUpdate(root) {
  const current = metadata.version;
  const npm = await npmEntry().catch(() => null);
  if (!npm) return { current, available: false, unavailable: true };
  for (const attempt of [1, 2]) {
    try {
      const { stdout } = await exec(
        process.execPath,
        [npm, 'view', ...registryArgs, `${metadata.name}@latest`, 'version', '--json', '--fetch-retries=0', '--fetch-timeout=8000'],
        { cwd: root, timeout: 12000, maxBuffer: 4096, windowsHide: true },
      );
      const latest = JSON.parse(stdout);
      if (!release(latest) || !release(current)) throw new Error('Invalid release version');
      return { current, latest, available: newer(latest, current), development: await exists(path.join(packageRoot, '.git')) };
    } catch {
      if (attempt === 2) break;
    }
  }
  return { current, available: false, unavailable: true };
}

export function releaseNotes(text, from, to) {
  const sections = [];
  let section = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const heading = line.match(/^##\s+(\d+\.\d+\.\d+)\s*[—–-]\s*(.+?)\s*$/);
    if (heading) {
      section = { version: heading[1], date: heading[2], summary: '', bullets: [] };
      sections.push(section);
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      section = null;
      continue;
    }
    if (!section || !line.trim() || /^###\s/.test(line)) continue;
    const bullet = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (bullet) section.bullets.push(bullet[1]);
    else if (!section.summary) section.summary = line.trim();
  }
  return sections.filter((item) => item.bullets.length && newer(item.version, from) && !newer(item.version, to)).reverse();
}

export async function updateState(root) {
  const current = metadata.version;
  const [staged, applied] = await Promise.all([readJSON(runtime(root, 'pending.json')), readJSON(runtime(root, 'activated.json'))]);
  const pending =
    staged && release(staged.version) && staged.version !== current && staged.cli && (await exists(staged.cli))
      ? { version: staged.version, from: staged.from, at: staged.stagedAt || '', notes: Array.isArray(staged.notes) ? staged.notes : [] }
      : null;
  const activated =
    applied && applied.to === current && release(applied.from) && newer(current, applied.from)
      ? { from: applied.from, to: current, notes: Array.isArray(applied.notes) ? applied.notes : [] }
      : null;
  return { pending, activated };
}

// Downloads the next release into npm's own store and records nothing but the
// marker: the pin, the generated launcher and the runnable copy are untouched
// until the launcher applies it at the next start.
export async function stageUpdate(root, known) {
  if (await exists(path.join(packageRoot, '.git'))) return { staged: false, development: true, current: metadata.version };
  try {
    return await withLock(
      runtime(root, 'update.lock'),
      async () => {
        const info = await checkForUpdate(root);
        if (info.unavailable) return { staged: false, current: metadata.version, unavailable: true };
        if (!info.available) return { staged: false, current: metadata.version, latest: info.latest };
        const latest = known && release(known) && newer(known, info.current) ? known : info.latest;
        const previous = await readJSON(runtime(root, 'pending.json'));
        if (previous?.version === latest && previous.cli && (await exists(previous.cli)))
          return { staged: true, version: latest, from: previous.from, reused: true };
        const { stdout } = await exec(
          process.execPath,
          [await npmEntry(), 'exec', '--yes', ...registryArgs, `--package=${metadata.name}@${latest}`, '--', command, 'runtime', 'path'],
          { cwd: root, timeout: 300000, maxBuffer: 262144, windowsHide: true },
        );
        const located = lastJSON(stdout);
        if (located?.version !== latest || !located.cli || !located.dir)
          throw new Error(`Could not confirm the downloaded Spequi ${latest}.`);
        if (!(await exists(located.cli))) throw new Error(`The downloaded Spequi ${latest} is missing its command line entry.`);
        const changelog = await fs.readFile(path.join(located.dir, 'CHANGELOG.md'), 'utf8').catch(() => '');
        const staged = {
          version: latest,
          from: info.current,
          cli: located.cli,
          stagedAt: new Date().toISOString(),
          notes: releaseNotes(changelog, info.current, latest),
        };
        await writeJSON(runtime(root, 'pending.json'), staged);
        return { staged: true, version: latest, from: info.current, releases: staged.notes.length };
      },
      { waitMs: 0 },
    );
  } catch (error) {
    return { staged: false, current: metadata.version, error: error.message };
  }
}
