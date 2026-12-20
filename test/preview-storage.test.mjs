import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createPreview, freezePreview, cleanupPreviewWork } from '../src/previews.mjs';
import { initProject } from '../src/project.mjs';
import { startServer } from '../src/server.mjs';

const exec = promisify(execFile);
async function repo(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'spequi-storage-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '-q'], { cwd: root });
  await fs.writeFile(path.join(root, '.gitignore'), 'build/\nlocal.json\n');
  await fs.mkdir(path.join(root, 'build'));
  await fs.writeFile(path.join(root, 'build/out.js'), 'generated\n');
  await fs.writeFile(path.join(root, 'local.json'), '{"secret":1}\n');
  await fs.writeFile(path.join(root, 'app.mjs'), 'export const a = 1;\n');
  return root;
}

test('previews snapshot only unignored files, and free work/ after a successful freeze or at cleanup', async (t) => {
  const root = await repo(t);
  const work = await createPreview(root, 'p1');
  const copied = await fs.readdir(work);
  assert.ok(copied.includes('app.mjs'));
  assert.ok(!copied.includes('build') && !copied.includes('local.json'), 'ignored files must not reach the snapshot');
  await fs.writeFile(path.join(work, 'app.mjs'), 'export const a = 2;\n');
  assert.equal(await fs.readFile(path.join(root, '.spequi/previews/p1/baseline/app.mjs'), 'utf8'), 'export const a = 1;\n');
  const result = await freezePreview(root, 'p1');
  assert.equal(result.changes[0].file, 'app.mjs');
  await assert.rejects(fs.access(work), { code: 'ENOENT' });
  const other = await createPreview(root, 'p2');
  const running = await createPreview(root, 'p3');
  await cleanupPreviewWork(root, [
    { id: 'p2', action: 'preview', status: 'cancelled' },
    { id: 'p3', action: 'preview', status: 'running' },
  ]);
  await assert.rejects(fs.access(other), { code: 'ENOENT' });
  await fs.access(running);
});

test('a busy default port moves to the next free one; an explicit port does not', async (t) => {
  const root = await repo(t);
  await initProject(root);
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => blocker.close());
  const busy = blocker.address().port;
  await fs.writeFile(path.join(root, '.spequi/config.json'), JSON.stringify({ version: 1, port: busy, analytics: { enabled: false } }));
  const moved = await startServer({ root, quiet: true });
  try {
    assert.notEqual(new URL(moved.origin).port, String(busy));
    assert.equal(JSON.parse(await fs.readFile(path.join(root, '.spequi/server.json'))).origin, moved.origin);
  } finally {
    await moved.close();
  }
  await assert.rejects(startServer({ root, port: busy, quiet: true }), /Port \d+ is already in use/);
});
