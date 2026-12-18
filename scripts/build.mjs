import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const mode = process.argv[2] || 'build';
const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));

if (mode === 'release') {
  const changelog = await fs.readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
  const heading = changelog.split(/\r?\n/).find((line) => line.startsWith('## '));
  if (!heading?.startsWith(`## ${metadata.version} `))
    throw new Error(
      `CHANGELOG.md must start with "## ${metadata.version}" for ${metadata.name}; found "${heading ?? 'no version heading'}".`,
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
