import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const mode = process.argv[2] || 'build';
const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const KINDS = ['New', 'Improved', 'Fixed'];

function sections(text) {
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('## ')) found.push({ heading: line.trim(), body: [] });
    else if (found.length) found.at(-1).body.push(line);
  }
  return found;
}

// Only the live part of the changelog is authored in this shape: the Unreleased
// queue and the release cut from it. Everything already shipped stays as written.
function checkSection(name, body) {
  const lines = body.map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return;
  let summary = null,
    kind = null;
  const counts = {};
  for (const line of lines) {
    if (line.startsWith('### ')) {
      const title = line.slice(4).trim();
      if (!KINDS.includes(title)) throw new Error(`CHANGELOG.md ${name}: "${title}" is not a kind. Use ${KINDS.join(', ')}.`);
      if (title in counts) throw new Error(`CHANGELOG.md ${name}: "### ${title}" appears twice.`);
      counts[(kind = title)] = 0;
    } else if (line.startsWith('- ')) {
      if (!kind)
        throw new Error(`CHANGELOG.md ${name}: bullet "${line.slice(2, 60)}" is outside a ### New, ### Improved or ### Fixed block.`);
      if (++counts[kind] > 3)
        throw new Error(`CHANGELOG.md ${name}: "### ${kind}" has more than three bullets. Keep the three that a user would notice.`);
      if (line.slice(2).trim().length > 140)
        throw new Error(`CHANGELOG.md ${name}: bullet "${line.slice(2, 60)}…" is longer than 140 characters.`);
    } else if (summary === null && !kind) {
      summary = line;
    } else {
      throw new Error(
        `CHANGELOG.md ${name}: "${line.slice(0, 60)}" must be a one-line summary above the kinds, a ### kind, or a - bullet.`,
      );
    }
  }
  if (!summary) throw new Error(`CHANGELOG.md ${name}: add a one-line summary of the release above its kinds.`);
  if (summary.length > 90) throw new Error(`CHANGELOG.md ${name}: the summary line is ${summary.length} characters; keep it within 90.`);
}

if (mode === 'release') {
  const changelog = await fs.readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
  const blocks = sections(changelog);
  const unreleased = blocks.find((block) => block.heading === '## Unreleased');
  if (unreleased && blocks[0] !== unreleased)
    throw new Error('CHANGELOG.md must keep "## Unreleased" as the first section, above the shipped releases.');
  if (unreleased) checkSection('Unreleased', unreleased.body);
  const heading = (unreleased ? blocks.find((block) => block !== unreleased) : blocks[0])?.heading;
  if (!heading?.startsWith(`## ${metadata.version} `))
    throw new Error(
      `CHANGELOG.md must open with "## Unreleased" and then "## ${metadata.version}" for ${metadata.name}; found "${heading ?? 'no version heading'}".`,
    );
  process.stdout.write(`release ${metadata.version} matches CHANGELOG.md\n`);
} else if (mode === 'build') {
  await fs.rm(dist, { recursive: true, force: true });
  for (const entry of metadata.files) await fs.cp(path.join(root, entry), path.join(dist, entry), { recursive: true });
  await fs.mkdir(path.join(root, 'dist-types'), { recursive: true });
  process.stdout.write(`build ${metadata.version}: ${metadata.files.length} entries copied to dist/\n`);
} else if (mode === 'docs') {
  await fs.mkdir(dist, { recursive: true });
  await fs.cp(path.join(root, 'docs'), path.join(dist, 'docs'), { recursive: true });
  await fs.mkdir(path.join(root, 'dist-types'), { recursive: true });
  process.stdout.write('docs: copied to dist/docs\n');
} else {
  throw new Error(`Unknown build step "${mode}". Use release, build or docs.`);
}
