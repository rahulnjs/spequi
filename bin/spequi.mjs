#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readJSON, runtime } from '../src/files.mjs';
import { checkForUpdate, stageUpdate } from '../src/updates.mjs';
import { reportSession } from '../src/agent-session.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { initProject, installSkill, viewerVersion, ensureGitIdentity } from '../src/project.mjs';
import { startServer } from '../src/server.mjs';
import { claimNext, updateJob, listJobs, heartbeat, stopPolling, queueStatus } from '../src/jobs.mjs';
import { askJob, jobInput } from '../src/job-dialogue.mjs';
import { agentRequest } from '../src/agent-client.mjs';
import { openBrowser } from '../src/browser.mjs';

const argv = process.argv.slice(2);
function option(name, fallback) {
  const position = argv.indexOf(`--${name}`);
  return position >= 0 ? argv[position + 1] : fallback;
}
function print(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}
function initReport(root, result, git) {
  const rel = (value) => (value ? path.relative(root, value).split(path.sep).join('/') : '');
  const hooks = Object.entries(result.hooks || {});
  const installed = hooks.filter(([, status]) => status === 'installed').map(([file]) => file);
  const rows = [
    ['workspace', '.spequi/', 'queue, previews, backups'],
    ['skill', rel(result.skill), ''],
    ['commands', [result.command, result.gigacode?.command].filter(Boolean).map(rel).join(', '), ''],
    ['hooks', installed.join(', ') || 'none', installed.length ? 'permission bridge installed' : 'not installed'],
    ...hooks.filter(([, status]) => status !== 'installed').map(([file, status]) => ['', file, status]),
  ];
  const width = Math.max(...rows.map(([label]) => label.length)) + 2;
  const valueWidth = Math.max(...rows.map(([, value]) => value.length)) + 2;
  return `Spequi ${viewerVersion} · ${root}\n\n${rows.map(([label, value, note]) => `  ${label.padEnd(width)}${note ? value.padEnd(valueWidth) : value}${note}\n`).join('')}\n${git.source === 'global' ? `Git identity: ${git.name} <${git.email}>\n\n` : ''}Next: open this project in your coding agent and run /spequi\n`;
}
const root = path.resolve(option('root', process.cwd()));
const agentName = () => option('name', 'Spequi Agent');
function waitSeconds(fallback = 0) {
  const value = Number(option('wait', fallback));
  if (!Number.isFinite(value) || value < 0 || value > 300) throw new Error('Wait must be between 0 and 300 seconds');
  return value;
}
// Retries for 5 s, or for a poll's whole wait, so a restarting server is reached again; server.json is re-read each try.
async function agentCall(operation, payload, fallback) {
  const started = Date.now();
  const polling = Number.isFinite(payload.wait);
  const deadline = started + (polling ? Math.max(payload.wait * 1000, 5000) : 5000);
  for (;;) {
    try {
      const wait = polling ? Math.max(0, Math.ceil((started + payload.wait * 1000 - Date.now()) / 1000)) : undefined;
      return await agentCallOnce(operation, polling ? { ...payload, wait } : payload, fallback);
    } catch (error) {
      if (!error.retryable || Date.now() >= deadline) throw error;
      await delay(500);
    }
  }
}
async function agentCallOnce(operation, payload, fallback) {
  // The CLI's own session ID lets the server match its permission hooks to this attachment.
  const hostSessions = [
    process.env.CLAUDE_CODE_SESSION_ID,
    process.env.QWEN_CODE_SESSION_ID,
    process.env.CODEX_THREAD_ID,
    process.env.CODEX_SESSION_ID,
  ].filter(Boolean);
  const connection = await agentRequest(root, operation, { name: agentName(), sessionId: option('session-id'), hostSessions, ...payload });
  if (connection.available) return operation === 'list' ? connection.result.jobs : connection.result;
  return fallback();
}
// Opens the browser unless --no-open, or just reopens a server that is already running.
// A live server for this project is reused, never started twice; one that stops answering gets a clear error.
async function runningServer() {
  const running = await readJSON(runtime(root, 'server.json'));
  try {
    if (!running?.pid || !process.kill(running.pid, 0)) return null;
  } catch {
    return null;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if ((await agentRequest(root, 'list', { name: agentName() }, { timeout: 1000 })).available) return running;
    } catch {}
    if (attempt < 2) await delay(1000);
  }
  throw new Error(`Spequi is already running at ${running.origin} but is not responding. Stop that process, then start again.`);
}
async function start() {
  const open = !argv.includes('--no-open');
  const live = await runningServer();
  if (live) {
    if (open) openBrowser(live.origin);
    process.stdout.write(`Spequi is already running at ${live.origin}\n`);
    return;
  }
  try {
    const viewer = await startServer({ root, port: option('port') === undefined ? undefined : Number(option('port')) });
    if (open) openBrowser(viewer.origin);
  } catch (error) {
    const running = await readJSON(runtime(root, 'server.json'));
    let alive = false;
    try {
      alive = Boolean(running?.pid && process.kill(running.pid, 0));
    } catch {}
    if (!alive) throw error;
    if (open) openBrowser(running.origin);
    process.stdout.write(`Spequi is already running at ${running.origin}\n`);
  }
}
async function hookInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// CLI PermissionRequest hook. Any failure prints nothing, so the CLI prompts as usual.
async function permissionHook() {
  try {
    const input = await hookInput();
    const { result } = await agentRequest(root, 'permission', {
      session: input.session_id,
      tool: input.tool_name,
      input: input.tool_input,
    });
    if (['allow', 'deny'].includes(result?.behavior))
      print({
        hookSpecificOutput: {
          hookEventName: 'PermissionRequest',
          decision: { behavior: result.behavior, ...(result.message ? { message: result.message } : {}) },
        },
      });
  } catch {}
}
// GigaCode Notification hook: its own permission prompt opened in the terminal, so the viewer can say so. Failures stay silent.
async function noticeHook() {
  try {
    const input = await hookInput();
    if (input.notification_type === 'permission_prompt')
      await agentRequest(root, 'notice', { session: input.session_id, message: typeof input.message === 'string' ? input.message : '' });
  } catch {}
}
// GigaCode PreToolUse/PostToolUse hook: tells the viewer which file a running preview touches. Failures stay silent.
async function activityHook(phase) {
  try {
    const input = await hookInput();
    const args = input.tool_input && typeof input.tool_input === 'object' && !Array.isArray(input.tool_input) ? input.tool_input : {};
    const target = [
      args.file_path,
      args.absolute_path,
      args.path,
      args.filePath,
      args.target_file,
      Array.isArray(args.paths) ? args.paths[0] : null,
    ].find((value) => typeof value === 'string' && value.trim());
    await agentRequest(root, 'activity', {
      session: input.session_id,
      tool: typeof input.tool_name === 'string' ? input.tool_name : '',
      path: target || '',
      phase: phase === 'post' ? 'end' : 'start',
    });
  } catch {}
}
try {
  const [command, subcommand, id] = argv;
  if (command === 'init') {
    const result = await initProject(root);
    const git = await ensureGitIdentity(root);
    if (argv.includes('--json')) print({ ...result, git });
    else process.stdout.write(initReport(root, result, git));
    if (argv.includes('--start')) await start();
  } else if (command === 'update') {
    if (argv.includes('--check')) print(await checkForUpdate(root));
    else {
      const staged = await stageUpdate(root);
      print(staged);
      if (staged.staged)
        process.stdout.write(
          `spequi: ${staged.version} is downloaded. It applies the next time this project starts; the running copy is unchanged.\n`,
        );
      else if (staged.development) process.stdout.write('spequi: this runtime is a local source checkout. Update the checkout yourself.\n');
      else if (staged.error) process.stderr.write(`spequi: ${staged.error}\n`);
    }
  } else if (command === 'runtime' && subcommand === 'path')
    print({ version: viewerVersion, dir: fileURLToPath(new URL('../', import.meta.url)), cli: fileURLToPath(import.meta.url) });
  else if (command === 'start' || command === 'serve') await start();
  else if (command === 'skill' && subcommand === 'install') print(await installSkill(root, argv.includes('--global')));
  else if (command === 'stop') {
    const connection = await agentRequest(root, 'stop', { name: agentName() }).catch(() => ({ available: false }));
    print(connection.available ? connection.result : { stopped: false, message: 'Spequi is not running in this project.' });
  } else if (command === 'hook')
    await (subcommand === 'activity' ? activityHook(id) : subcommand === 'notice' ? noticeHook() : permissionHook());
  else if (command === 'agent') {
    if (subcommand === 'report') {
      const reportFile = option('file');
      if (!reportFile || (await fs.stat(reportFile)).size > 32768) throw new Error('Use --file with a session report under 32 KiB');
      const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
      if (!report || Object.keys(report).some((key) => !['sessionId', 'mcps'].includes(key)))
        throw new Error('Session reports accept sessionId and mcps only');
      print(await agentCall('report', { report }, () => reportSession(root, { ...report, agent: agentName() })));
    } else if (['next', 'wait'].includes(subcommand)) {
      const wait = waitSeconds(subcommand === 'wait' ? 300 : 0);
      print(
        await agentCall(subcommand, { wait }, async () => {
          const deadline = Date.now() + wait * 1000;
          const pollId = String(process.pid);
          try {
            do {
              await heartbeat(root, agentName(), option('session-id'), { polling: true, pollId });
              const queue = await queueStatus(root);
              if (subcommand === 'wait' && queue.queued && !queue.active) return { available: true, queue };
              if (subcommand === 'next') {
                const job = await claimNext(root, agentName(), option('session-id'));
                if (job) return { job };
              }
              if (queue.status === 'blocked') throw new Error(queue.message);
              if (Date.now() >= deadline) return subcommand === 'wait' ? { available: false, queue } : { job: null, queue };
              await delay(250);
            } while (true);
          } finally {
            await stopPolling(root, agentName(), option('session-id'), pollId);
          }
        }),
      );
    } else if (subcommand === 'ask') {
      const payload = { id, token: option('token'), message: option('message', ''), options: JSON.parse(option('options', '[]')) };
      print(await agentCall('ask', payload, () => askJob(root, id, payload.token, payload)));
    } else if (subcommand === 'input') {
      const wait = waitSeconds();
      print(
        await agentCall('input', { id, token: option('token'), wait }, async () => {
          const deadline = Date.now() + wait * 1000;
          let result;
          do {
            result = await jobInput(root, id, option('token'));
            if (result.status !== 'awaiting-input' || Date.now() >= deadline) break;
            await delay(250);
          } while (true);
          return result;
        }),
      );
    } else if (['log', 'finish', 'fail'].includes(subcommand)) {
      const payload = { id, token: option('token'), message: option('message', '') };
      print(await agentCall(subcommand, payload, () => updateJob(root, id, payload.token, subcommand, payload.message)));
    } else if (subcommand === 'list')
      print(await agentCall('list', {}, async () => (await listJobs(root)).map(({ claimToken, instructions, ...job }) => job)));
    else throw new Error('Use agent report, wait, next, ask, input, log, finish, fail, or list');
  } else if (command === '--version' || command === '-v') process.stdout.write(viewerVersion + '\n');
  else
    process.stdout.write(
      `spequi\n\n  spequi init [--start]       Scaffold .spequi and install project skills\n  spequi update [--check]    Download the next release, or check versions\n  spequi runtime path        Print this copy's version, directory and entry file\n  spequi start [--port <port>] [--no-open]  Serve the workspace and open it in the browser\n  spequi stop                Stop this project's server\n  spequi skill install --global  Install the skill for future projects\n  spequi agent wait --wait 300   Wait for work without claiming it\n  spequi agent next              Claim when the current agent is ready\n  spequi agent log|finish|fail <id> --token <token> --message "result"\n  spequi agent ask <id> --token <token> --message "question" [--options '["Yes","No"]']\n  spequi agent input <id> --token <token> --wait 300\n  spequi agent report --file <session.json> [--name "Spequi Agent"]\n  spequi agent list\n\nEvery command accepts --root <project>. No build step or agent API key required.\n`,
    );
} catch (error) {
  process.stderr.write(`spequi: ${error.message}\n`);
  process.exitCode = 1;
}
