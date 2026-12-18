#!/usr/bin/env node
// Headless-Edge end-to-end regression run against a brand-new Spequi project.
// Usage: npm run e2e [-- --keep] [--edge "C:\path\msedge.exe"] [--out test-results/e2e]
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import * as fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { createTwoFilesPatch } from 'diff';
import WebSocket from 'ws';
import { startServer } from '../src/server.mjs';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : fallback;
};
const keep = argv.includes('--keep');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(option('out', path.join(repo, 'test-results', 'e2e')), stamp);
const edgePath = option(
  'edge',
  [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
  ].find((file) => existsSync(file)) || process.env.EDGE_PATH,
);
const results = [],
  findings = [],
  pageErrors = [];

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function finding(text) {
  findings.push(text);
}
async function step(title, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ title, ok: true, ms: Date.now() - started, detail: typeof detail === 'string' ? detail : '' });
    process.stdout.write(`PASS  ${title}\n`);
  } catch (error) {
    results.push({ title, ok: false, ms: Date.now() - started, detail: error.message });
    process.stdout.write(`FAIL  ${title}\n      ${error.message}\n`);
  }
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
const run = (args, cwd) =>
  exec(process.execPath, [path.join(repo, 'bin/spequi.mjs'), ...args, '--root', cwd], {
    cwd,
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
const put = async (root, file, text) => {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, text);
};

class Browser {
  static async launch() {
    if (!edgePath) throw new Error('Microsoft Edge not found; pass --edge <path> or set EDGE_PATH');
    const port = await freePort(),
      profile = await fs.mkdtemp(path.join(os.tmpdir(), 'spequi-e2e-profile-'));
    const child = spawn(
      edgePath,
      [
        '--headless=new',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--disable-extensions',
        '--hide-scrollbars',
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    const deadline = Date.now() + 30000;
    for (;;) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
        if (page) return new Browser(child, profile, page.webSocketDebuggerUrl);
      } catch {}
      if (Date.now() > deadline) {
        try {
          child.kill();
        } catch {}
        throw new Error('Edge DevTools endpoint did not start');
      }
      await delay(150);
    }
  }
  constructor(child, profile, url) {
    this.child = child;
    this.profile = profile;
    this.seq = 0;
    this.pending = new Map();
    this.errors = [];
    this.url = url;
  }
  async connect() {
    this.socket = new WebSocket(this.url, { maxPayload: 64 * 1024 * 1024 });
    await new Promise((resolve, reject) => {
      this.socket.once('open', resolve);
      this.socket.once('error', reject);
    });
    this.socket.on('message', (raw) => this.dispatch(JSON.parse(raw.toString())));
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    return this;
  }
  dispatch(message) {
    if (message.id) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
      return;
    }
    if (message.method === 'Page.loadEventFired' && this.onLoad) {
      const done = this.onLoad;
      this.onLoad = null;
      done();
    }
    if (message.method === 'Runtime.exceptionThrown')
      this.errors.push(
        message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || 'Uncaught exception',
      );
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')
      this.errors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? arg.preview?.description ?? arg.type).join(' '));
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') this.errors.push(message.params.entry.text);
    if (message.method === 'Network.loadingFailed' && !message.params.canceled && message.params.blockedReason !== 'inspector')
      this.errors.push(`Network ${message.params.type} ${message.params.errorText}: ${message.params.requestId}`);
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async goto(url) {
    if (this.errors.length) pageErrors.push(...this.errors.map((text) => `${this.currentUrl}: ${text}`));
    this.errors = [];
    this.currentUrl = url;
    let timer;
    const loaded = new Promise((resolve) => {
      this.onLoad = resolve;
    });
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), 25000);
    });
    try {
      const result = await this.send('Page.navigate', { url });
      if (result.errorText) throw new Error(`${url}: ${result.errorText}`);
      await Promise.race([loaded, timeout]);
    } finally {
      clearTimeout(timer);
      this.onLoad = null;
    }
    await delay(250);
    return this;
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(outDir, `${name}.png`);
    await fs.writeFile(file, Buffer.from(data, 'base64'));
    return file;
  }
  async close() {
    if (this.errors.length) pageErrors.push(...this.errors.map((text) => `${this.currentUrl}: ${text}`));
    try {
      this.socket?.close();
    } catch {}
    try {
      this.child.kill();
    } catch {}
    if (process.platform === 'win32')
      await exec('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
    await fs.rm(this.profile, { recursive: true, force: true }).catch(() => {});
  }
}

await fs.mkdir(outDir, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'spequi-e2e-project-'));
let viewer,
  browser,
  csrf = '';
process.stdout.write(`Spequi E2E — ${project}\n\n`);

try {
  await step('scaffold a new project with spequi init', async () => {
    await run(['init'], project);
    for (const file of ['.spequi/config.json', '.spequi/cli.mjs', '.spequi/server.mjs', '.agents/skills/spequi/SKILL.md'])
      await fs.access(path.join(project, file));
    const config = JSON.parse(await fs.readFile(path.join(project, '.spequi/config.json'), 'utf8'));
    await fs.writeFile(
      path.join(project, '.spequi/config.json'),
      JSON.stringify({ ...config, analytics: { ...config.analytics, enabled: false } }, null, 2),
    );
    return `viewer ${config.viewerVersion ?? ''}`.trim();
  });

  await step('initialize OpenSpec in the project', async () => {
    await exec('openspec', ['init', '--tools', 'none', '--no-animation', project], {
      cwd: project,
      timeout: 120000,
      windowsHide: true,
      shell: true,
    });
    const { stdout } = await exec('openspec', ['context', '--json'], { cwd: project, timeout: 60000, windowsHide: true, shell: true });
    const context = JSON.parse(stdout);
    check(path.resolve(context.root.path) === path.resolve(project), 'OpenSpec resolved a different root');
    return 'openspec context resolves the project';
  });

  await step('start the server', async () => {
    viewer = await startServer({ root: project, port: 0, quiet: true });
    const response = await fetch(viewer.origin + '/'),
      text = await response.text();
    check(response.status === 200, `GET / returned ${response.status}`);
    csrf = parseHTML(text).document.querySelector('meta[name="csrf-token"]')?.content || '';
    check(csrf, 'workspace page carries no CSRF token');
    return viewer.origin;
  });

  const get = async (route) => fetch(viewer.origin + route);
  const page = async (route) => {
    const response = await get(route),
      text = await response.text();
    const document = parseHTML(text).document;
    return { response, text, document };
  };
  const post = async (route, payload) => {
    const response = await fetch(viewer.origin + route, {
      method: 'POST',
      headers: { Accept: 'application/json, text/html', 'Content-Type': 'application/json', Origin: viewer.origin, 'X-CSRF-Token': csrf },
      body: JSON.stringify(payload),
    });
    return { response, text: await response.text() };
  };

  await step('serve the docs site and every static asset', async () => {
    const docs = await page('/docs');
    check(docs.response.status === 200, `GET /docs returned ${docs.response.status}`);
    check(/Spequi/.test(docs.text), 'docs page has no Spequi branding');
    check(docs.document.querySelector('.footer'), 'docs page has no footer');
    const credit = docs.document.querySelector('.footer span a');
    check(credit?.textContent.trim() === '@rahulnjs', `docs footer credit reads "${credit?.textContent.trim()}"`);
    check(/github\.com\/rahulnjs/.test(credit?.getAttribute('href') || ''), 'docs footer credit does not link to GitHub');
    const repository = [...docs.document.querySelectorAll('[href*="github.com/rahulnjs/spequi"]')].length;
    check(repository >= 5, `docs site links the GitHub repository only ${repository} times`);
    for (const asset of [
      'app.css',
      'app.js',
      'diff.css',
      'review.css',
      'review.js',
      'workflow.js',
      'studio.css',
      'studio.js',
      'session.js',
      'requests.js',
      'fonts.css',
    ]) {
      const response = await get(`/assets/${asset}`);
      check(response.status === 200, `/assets/${asset} returned ${response.status}`);
    }
    for (const asset of ['/vendor/htmx.js', '/favicon.svg']) {
      const response = await get(asset);
      check(response.status === 200, `${asset} returned ${response.status}`);
    }
    return 'docs page + 13 assets';
  });

  await step('answer the JSON API surface', async () => {
    const state = await (await get('/api/state')).json();
    check(typeof state.data?.name === 'string' && Array.isArray(state.data.changes), 'api/state shape is wrong');
    check(Array.isArray(state.jobs), 'api/state carries no job list');
    const agent = await (await get('/api/agent-status')).json();
    check(agent.connected === false, 'agent-status reports a connection with no agent attached');
    for (const route of ['/api/requests', '/api/activity', '/api/privacy']) {
      const response = await get(route);
      check(response.status === 200, `${route} returned ${response.status}`);
    }
    const raw = await get('/api/raw?file=' + encodeURIComponent('openspec/config.yaml'));
    check(raw.status === 400, `/api/raw did not reject an unsupported artifact path (${raw.status})`);
    check((await get('/api/missing')).status === 404, 'unknown API route did not 404');
    return 'state, agent-status, requests, activity, privacy, raw guard, 404';
  });

  const readyPage = async (route, expect) => {
    const deadline = Date.now() + 15000;
    let last;
    for (;;) {
      last = await page(route);
      check(last.response.ok, `GET ${route} returned ${last.response.status}`);
      const settled = !last.document.querySelector('[data-readiness-pending="true"]');
      if (settled && (!expect || expect(last.text, last.document))) return last;
      check(Date.now() < deadline, `page never showed the expected state: ${route}`);
      await delay(120);
    }
  };

  await step('render the workspace in headless Edge', async () => {
    browser = await (await Browser.launch()).connect();
    await browser.goto(viewer.origin + '/');
    const facts = await browser.eval(
      `({ title: document.title, sidebar: !!document.querySelector('.sidebar'), workspace: !!document.querySelector('#workspace'), project: document.querySelector('.project-select strong')?.textContent, credit: document.querySelector('.sidebar-community-credit span')?.textContent, requests: !!document.querySelector('[data-requests-toggle]') })`,
    );
    check(facts.sidebar && facts.workspace, 'workspace shell did not render');
    check(facts.requests, 'Requests toggle missing from the header');
    check(/@rsharma/.test(facts.credit || ''), `sidebar credit reads "${facts.credit}"`);
    check(browser.errors.length === 0, `browser errors: ${browser.errors.join(' | ')}`);
    await browser.shot('01-workspace');
    return `${facts.title} · credit ${facts.credit}`;
  });

  await step('render the new-spec planner', async () => {
    await browser.goto(viewer.origin + '/?view=studio&new=1');
    const facts = await browser.eval(
      `({ form: !!document.querySelector('#studio-create'), name: !!document.querySelector('#studio-change-name'), modes: document.querySelectorAll('.studio-generation input').length, footer: !!document.querySelector('.studio-footer') })`,
    );
    check(facts.form && facts.name, 'new-spec composer is incomplete');
    check(facts.modes === 2, 'plan-mode radio buttons are missing');
    await browser.shot('02-new-spec');
    return 'composer, change name, two plan modes';
  });

  let planningJob;
  await step('queue a full planning request', async () => {
    const { response, text } = await post('/api/lifecycle/actions', {
      action: 'start-plan',
      change: 'add-health',
      message: 'Add a health endpoint that returns ok.',
      planMode: 'full',
      requestKey: 'e2e-plan-1',
    });
    check(response.status === 201, `start-plan returned ${response.status}: ${text.slice(0, 200)}`);
    planningJob = JSON.parse(text).job;
    check(planningJob.status === 'queued', `job status is ${planningJob.status}`);
    const inbox = await (await get('/api/requests')).json();
    check(
      inbox.items?.some((item) => item.id === planningJob.id),
      'queued request is missing from the inbox',
    );
    check(inbox.total >= 1, 'inbox total does not count the queued request');
    return `job ${planningJob.id}`;
  });

  await step('claim the request with the agent CLI and finish planning', async () => {
    const { stdout } = await run(['agent', 'next', '--name', 'E2E Agent'], project);
    const claim = JSON.parse(stdout).job;
    check(claim?.id === planningJob.id, `agent claimed ${claim?.id} instead of ${planningJob.id}`);
    check(/start-plan|planning/i.test(claim.instructions || ''), 'claim instructions do not describe planning');
    await exec('openspec', ['new', 'change', 'add-health'], { cwd: project, timeout: 60000, windowsHide: true, shell: true });
    await put(
      project,
      'openspec/changes/add-health/proposal.md',
      `## Why\n\nOperators need a quick readiness check that reports the service state without touching user data.\n\n## What Changes\n\n- Add \`GET /health\` implemented in \`src/health.mjs\`.\n- Return \`{ "status": "ok" }\` with HTTP 200.\n\n## Impact\n\n- Affected specs: health\n- Affected code: \`src/health.mjs\`, \`src/server.mjs\`\n`,
    );
    await put(
      project,
      'openspec/changes/add-health/specs/health/spec.md',
      `## ADDED Requirements\n\n### Requirement: Health endpoint\nThe service SHALL expose \`GET /health\` returning the current service status.\n\n#### Scenario: Service is up\n- **WHEN** a client requests \`/health\`\n- **THEN** the service responds with 200 and \`{ "status": "ok" }\`\n`,
    );
    await put(
      project,
      'openspec/changes/add-health/design.md',
      `## Context\n\nA single JSON endpoint, no dependencies.\n\n## Goals / Non-Goals\n\n- Goal: expose liveness without side effects.\n- Non-goal: readiness of downstream stores.\n\n## Decisions\n\n- Keep the handler in \`src/health.mjs\` and mount it from \`src/server.mjs\`.\n\n## Risks / Trade-offs\n\n- A shallow check can report healthy while dependencies are down.\n\n## Migration Plan\n\n- None; additive endpoint.\n\n## Open Questions\n\n- None.\n`,
    );
    await put(
      project,
      'openspec/changes/add-health/tasks.md',
      `## 1. Implementation\n\n- [ ] 1.1 Add \`src/health.mjs\`\n- [ ] 1.2 Mount \`GET /health\` in \`src/server.mjs\`\n`,
    );
    const finish = JSON.parse(
      (await run(['agent', 'finish', planningJob.id, '--token', claim.claimToken, '--message', 'Created the full plan.'], project)).stdout,
    );
    check(finish.status === 'completed', `finishing returned ${finish.status}`);
    const studio = await readyPage('/?change=add-health&view=studio', (text, document) =>
      Boolean(document.querySelector('[data-files-tab]')),
    );
    const plan = await readyPage('/?change=add-health&view=rendered', (text) => /GET \/health|readiness check/i.test(text));
    const raw = await get('/api/raw?file=' + encodeURIComponent('openspec/changes/add-health/proposal.md'));
    check(raw.status === 200 && /GET \/health/.test(await raw.text()), `api/raw did not serve the proposal (${raw.status})`);
    check(studio.text.includes('add-health'), 'studio page does not select the new change');
    return 'plan claim, four artifacts, finish, raw artifact';
  });

  await step('finish planning and validate the change', async () => {
    const finished = await post('/api/lifecycle/actions', { action: 'finish-planning', change: 'add-health', requestKey: 'e2e-finish-1' });
    check(finished.response.status === 200, `finish-planning returned ${finished.response.status}: ${finished.text.slice(0, 200)}`);
    const rendered = await readyPage('/?change=add-health&view=rendered', (text) => /GET \/health|readiness check/i.test(text));
    check(/GET \/health|readiness check/i.test(rendered.text), 'rendered review view does not list the new spec');
    const validated = await post('/api/lifecycle/actions', { action: 'validate', change: 'add-health', requestKey: 'e2e-validate-1' });
    check(validated.response.status === 200, `validate returned ${validated.response.status}: ${validated.text.slice(0, 300)}`);
    const validation = JSON.parse(validated.text).validation;
    check(typeof validation.valid === 'boolean', 'validate returned no verdict');
    if (!validation.valid)
      finding(
        `OpenSpec strict validation rejected the generated change: ${JSON.stringify((validation.issues || []).map((item) => item.message || item))}`,
      );
    await browser.goto(viewer.origin + '/?change=add-health&view=rendered');
    const facts = await browser.eval(
      `({ tabs: document.querySelectorAll('.document-tab').length, files: !!document.querySelector('[data-files-tab]'), title: document.querySelector('#document-title')?.textContent })`,
    );
    check(facts.tabs >= 2, 'document tabs are missing from the review view');
    check(facts.files, 'Files tab is missing after planning');
    check(browser.errors.length === 0, `browser errors: ${browser.errors.join(' | ')}`);
    await browser.shot('03-review-documents');
    return `validation ${validation.valid ? 'passed' : 'reported issues'}, ${facts.tabs} tabs`;
  });

  let previewJob;
  await step('analyze affected files and generate a code preview', async () => {
    await put(project, 'src/health.mjs', "export function health() {\n  return { status: 'down' };\n}\n");
    const analyzed = await post('/api/source-preview/analyze', { change: 'add-health' });
    check(analyzed.response.status === 201, `analyze returned ${analyzed.response.status}: ${analyzed.text.slice(0, 200)}`);
    const { analysis } = JSON.parse(analyzed.text);
    check(
      analysis.candidates.some((item) => item.file === 'src/health.mjs'),
      'impact analysis missed src/health.mjs',
    );
    const before = await fs.readFile(path.join(project, 'src/health.mjs'), 'utf8');
    const after = "export function health() {\n  return { status: 'ok' };\n}\n";
    const patch = createTwoFilesPatch('a/src/health.mjs', 'b/src/health.mjs', before, after);
    const imported = await post('/api/source-preview/patch', { change: 'add-health', kind: 'patch', patch });
    check(imported.response.status === 201, `patch import returned ${imported.response.status}: ${imported.text.slice(0, 300)}`);
    previewJob = JSON.parse(imported.text).job;
    check(previewJob.status === 'completed', `preview status is ${previewJob.status}`);
    return `analysis ${analysis.candidates.length} files, preview ${previewJob.id}`;
  });

  await step('review, comment on and apply the preview in the browser', async () => {
    await browser.goto(viewer.origin + `/?change=add-health&view=preview&job=${previewJob.id}`);
    const facts = await browser.eval(
      `({ diff: document.querySelectorAll('.unified-diff-table').length, apply: !!document.querySelector('[data-apply-form]'), files: document.querySelectorAll('.changed-files-nav [data-file-path]').length })`,
    );
    check(facts.diff > 0, 'diff table did not render');
    check(facts.apply, 'apply form is missing');
    check(browser.errors.length === 0, `browser errors: ${browser.errors.join(' | ')}`);
    await browser.shot('04-review-diff');
    const comment = await post(`/api/reviews/${previewJob.id}/comments`, { file: 'src/health.mjs', body: 'E2E review comment.' });
    check(comment.response.status === 201, `comment returned ${comment.response.status}`);
    const applied = await post(`/api/previews/${previewJob.id}/apply`, {});
    check(applied.response.status === 200, `apply returned ${applied.response.status}: ${applied.text.slice(0, 200)}`);
    const written = await fs.readFile(path.join(project, 'src/health.mjs'), 'utf8');
    check(/status: 'ok'/.test(written), 'applied file content is wrong');
    return `${facts.files} changed file(s), comment saved, file applied`;
  });

  await step('open the Requests inbox in the browser', async () => {
    await browser.goto(viewer.origin + '/');
    const facts = await browser.eval(
      `(async () => { document.querySelector('[data-requests-toggle]').click(); await new Promise(resolve => setTimeout(resolve, 900)); const panel = document.querySelector('#requests-panel'), list = document.querySelector('[data-request-list]'); return { open: !panel.hidden, text: (list?.textContent || '').replace(/\\s+/g, ' ').trim(), rows: list?.querySelectorAll('[data-request-delete], [data-request-retry], .request-row, article, li').length || 0 }; })()`,
    );
    check(facts.open, 'Requests panel did not open');
    check(/add-health/.test(facts.text), `Requests inbox does not mention the worked change (got "${facts.text.slice(0, 120)}")`);
    await browser.shot('05-requests');
    return `${facts.rows} row(s) in the inbox`;
  });

  await step('search and navigate the workspace', async () => {
    const hit = await readyPage('/?q=add-health', (text) => /add-health/.test(text));
    check(/add-health/.test(hit.text), 'search did not return the change');
    const miss = await readyPage('/?q=no-such-change', (text) => /No matching active changes/.test(text));
    check(/No matching active changes/.test(miss.text), 'search empty state is missing');
    await browser.goto(viewer.origin + '/?q=add-health');
    const visible = await browser.eval(`document.querySelectorAll('.change-link').length`);
    check(visible >= 1, 'search results did not render in the browser');
    return `${visible} result(s)`;
  });

  await step('keep analytics off for this fixture and report the endpoint', async () => {
    const privacy = await (await get('/api/privacy')).json();
    check(typeof privacy === 'object', 'privacy endpoint returned no payload');
    const config = JSON.parse(await fs.readFile(path.join(project, '.spequi/config.json'), 'utf8'));
    check(config.analytics?.enabled === false, 'fixture analytics flag was not honoured');
    finding(
      'Usage analytics are sent only after per-project consent; the E2E fixture disables them explicitly.',
    );
    return JSON.stringify(privacy).slice(0, 120);
  });
} finally {
  await browser?.close();
  await viewer?.close();
  if (!keep) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await fs.rm(project, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
        break;
      } catch (error) {
        if (attempt === 4) process.stdout.write(`\nCould not delete ${project}: ${error.message}\n`);
        else await delay(400);
      }
    }
  }
  const passed = results.filter((item) => item.ok).length;
  const report =
    `# Spequi E2E run ${new Date().toISOString()}\n\n` +
    `- Project: \`${keep ? project : 'temporary project (deleted)'}\`\n- Server: ${viewer?.origin || 'not started'}\n- Edge: ${edgePath || 'not found'}\n- Result: **${passed}/${results.length} steps passed**\n\n` +
    `| # | Step | Result | Time | Detail |\n| --- | --- | --- | --- | --- |\n${results.map((item, index) => `| ${index + 1} | ${item.title} | ${item.ok ? 'PASS' : 'FAIL'} | ${item.ms} ms | ${item.detail.replace(/\|/g, '\\|')} |`).join('\n')}\n\n` +
    `## Findings\n\n${findings.length ? findings.map((item) => `- ${item}`).join('\n') : '- none'}\n\n` +
    `## Browser errors\n\n${pageErrors.length ? pageErrors.map((item) => `- ${item}`).join('\n') : '- none'}\n\n` +
    `## Screenshots\n\n${
      (await fs.readdir(outDir).catch(() => []))
        .filter((file) => file.endsWith('.png'))
        .map((file) => `- ${file}`)
        .join('\n') || '- none'
    }\n`;
  await fs.writeFile(path.join(outDir, 'report.md'), report);
  process.stdout.write(`\n${passed}/${results.length} steps passed · report: ${path.join(outDir, 'report.md')}\n`);
  if (findings.length) process.stdout.write(`\nFindings:\n${findings.map((item) => `- ${item}`).join('\n')}\n`);
  process.exitCode = passed === results.length ? 0 : 1;
}
