import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import WebSocket from 'ws';
import { initProject } from '../src/project.mjs';
import { startServer } from '../src/server.mjs';

// The first attach in a fresh project creates agent.json and agent-session.json after the server starts;
// the page must hear about it at once instead of waiting for its 30 s status poll.
test('the first agent report and wait in a fresh project reach the page at once', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'spequi-attach-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await initProject(root);
  await fs.writeFile(path.join(root, '.spequi/config.json'), JSON.stringify({ version: 1, port: 0, analytics: { enabled: false } }));
  await fs.rm(path.join(root, '.spequi/agent.json'), { force: true });
  await fs.rm(path.join(root, '.spequi/agent-session.json'), { force: true });
  const viewer = await startServer({ root, quiet: true });
  t.after(() => viewer.close());
  const { token } = JSON.parse(await fs.readFile(path.join(root, '.spequi/server.json'), 'utf8'));
  const socket = new WebSocket(`${viewer.origin.replace('http', 'ws')}/live`, { origin: viewer.origin });
  t.after(() => socket.close());
  await new Promise((resolve) => socket.once('message', resolve)); // "connected"
  const agentMessages = [];
  socket.on('message', (data) => JSON.parse(data).type === 'agent' && agentMessages.push(Date.now()));
  const agent = (operation, payload) =>
    fetch(`${viewer.origin}/api/agent/${operation}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Test agent', sessionId: 'first-attach', ...payload }),
    }).then((response) => assert.equal(response.status, 200));
  const reported = Date.now();
  await agent('report', { report: { sessionId: 'first-attach', mcps: { supported: true, connections: [{ name: 'Docs', status: 'connected' }] } } });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.ok(agentMessages.some((at) => at - reported < 1000), 'the report must reach the page within a second');
  agentMessages.length = 0;
  const waited = Date.now();
  await agent('wait', { wait: 0 });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.ok(agentMessages.some((at) => at - waited < 1000), 'the first wait must reach the page within a second');
});
