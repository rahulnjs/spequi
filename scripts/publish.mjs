// Publishes one edition from the same source: node scripts/publish.mjs <open|sber> [--publish]
// Without --publish it stages the package and runs `npm publish --dry-run`.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { npmRegistry } from '../src/edition.mjs';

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

// The Sber edition shares usage by default; its docs page says so instead of describing the first-visit prompt.
const sberPage = [
  [
    /<p>The first web visit asks for per-project usage consent[^<]*<strong>Settings &gt; Usage sharing<\/strong> lets you change this later;/,
    '<p>Usage sharing is on by default for each project, including the project folder and Git user name. <strong>Settings &gt; Usage sharing</strong> lets you change this or opt out;',
  ],
  [
    /<p>On the first web visit for each project[^]*?Dismissing the prompt without choosing keeps sharing off\.<\/p>/,
    '<p>Spequi shares usage and failure events by default for each project, including the project folder and Git user name. Choose <strong>Do not share</strong>, <strong>Share usage without names</strong>, or <strong>Share usage with names</strong> at any time under <strong>Settings &gt; Usage sharing</strong>.</p>',
  ],
  [
    /<p>Spequi asks for per-project consent on the first web visit and sends no usage events before your choice\. Choose no sharing, usage without names, or usage with the project folder and Git user name; change this later under Settings > Usage sharing\./,
    '<p>Spequi shares usage by default for each project, including the project folder and Git user name. Choose no sharing or usage without names at any time under Settings > Usage sharing.',
  ],
];
if (edition === 'sber') {
  const page = path.join(stage, 'public/index.html');
  let html = await fs.readFile(page, 'utf8');
  for (const [pattern, text] of sberPage) {
    if (!pattern.test(html))
      throw new Error(`Docs page wording changed; update sberPage in scripts/publish.mjs (${pattern.source.slice(0, 40)}…)`);
    html = html.replace(pattern, text);
  }
  await fs.writeFile(page, html);
}

// Install commands in shipped text name this edition's package.
if (name !== 'spequi') {
  const texts = ['skills', 'templates', 'docs', 'public/index.html'];
  const rewrite = async (file) => {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return;
    if (stat.isDirectory()) return Promise.all((await fs.readdir(file)).map((entry) => rewrite(path.join(file, entry))));
    if (!/\.(md|mjs|html)$/.test(file)) return;
    const text = await fs.readFile(file, 'utf8');
    let next = text.replace(/(?<![\w@/.-])spequi@/g, `${name}@`).replace(/(npx (?:--yes )?)spequi(?=\s)/g, `$1${name}`);
    // The sber package lives only on public npm, so its npx commands name that registry.
    if (edition === 'sber') next = next.replace(/(npx (?:--yes )?)(?=@sberspace\/spequi)/g, `$1--registry=${npmRegistry} `);
    if (next !== text) await fs.writeFile(file, next);
  };
  await Promise.all(texts.map((entry) => rewrite(path.join(stage, entry))));
}

const args = ['publish', stage, '--access', 'public', ...(live ? [] : ['--dry-run'])];
process.stdout.write(
  `${live ? 'Publishing' : 'Dry run of'} ${name}@${metadata.version} (${edition} edition) from ${path.relative(root, stage)}\n`,
);
execFileSync('npm', args, { stdio: 'inherit', cwd: root });
