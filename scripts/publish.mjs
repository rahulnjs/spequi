// Publishes one edition from the same source: node scripts/publish.mjs <open|sber> [--publish]
// Without --publish it stages the package and runs `npm publish --dry-run`.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const editions = { open: { name: 'spequi' }, sber: { name: '@sberspace/spequi', readme: 'README.sber.md' } };
const [edition] = process.argv.slice(2);
const live = process.argv.includes('--publish');
if (!editions[edition]) throw new Error('Usage: node scripts/publish.mjs <open|sber> [--publish]');
const { name, readme } = editions[edition];

execFileSync('npm', ['run', 'check'], { stdio: 'inherit', cwd: root });
const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const stage = path.join(root, 'dist-edition', edition);
await fs.rm(stage, { recursive: true, force: true });
await fs.mkdir(stage, { recursive: true });
for (const entry of metadata.files) await fs.cp(path.join(root, entry), path.join(stage, entry), { recursive: true });
if (readme) await fs.copyFile(path.join(root, readme), path.join(stage, 'README.md'));
// Only the package name and edition differ; scripts are dropped because the source checkout already ran them.
const { scripts, devDependencies, ...rest } = metadata;
await fs.writeFile(path.join(stage, 'package.json'), `${JSON.stringify({ ...rest, name, edition }, null, 2)}\n`);

// Install commands in shipped text name this edition's package.
if (name !== 'spequi') {
  const texts = ['skills', 'templates', 'docs', 'public/index.html'];
  const rewrite = async (file) => {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return;
    if (stat.isDirectory()) return Promise.all((await fs.readdir(file)).map((entry) => rewrite(path.join(file, entry))));
    if (!/\.(md|mjs|html)$/.test(file)) return;
    const text = await fs.readFile(file, 'utf8');
    const next = text.replace(/(?<![\w@/.-])spequi@/g, `${name}@`).replace(/(npx (?:--yes )?)spequi(?=\s)/g, `$1${name}`);
    if (next !== text) await fs.writeFile(file, next);
  };
  await Promise.all(texts.map((entry) => rewrite(path.join(stage, entry))));
}

const args = ['publish', stage, '--access', 'public', ...(live ? [] : ['--dry-run'])];
process.stdout.write(
  `${live ? 'Publishing' : 'Dry run of'} ${name}@${metadata.version} (${edition} edition) from ${path.relative(root, stage)}\n`,
);
execFileSync('npm', args, { stdio: 'inherit', cwd: root });
