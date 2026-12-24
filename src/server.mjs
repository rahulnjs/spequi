import { publishPlan, requestCommitMessage, planGitInfo, headPullRequest } from './plan-git.mjs';
import { saveReviewImage, readReviewImage } from './review-images.mjs';
import http from 'node:http';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import chokidar from 'chokidar';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, readJSON, writeJSON, runtime, isPreviewSnapshotPath, acquireLock, cleanupTemporaryFiles } from './files.mjs';
import { inventory, readArtifact, escape, jobMatchesChange } from './specs.mjs';
import {
  listJobs,
  enqueue,
  updateJob,
  agentStatus,
  getJob,
  pendingStatuses,
  createJobReader,
  claimNext,
  heartbeat,
  stopPolling,
  queueStatus,
  reconcileInterruptedJobs,
} from './jobs.mjs';
import { applyPreview, previewResult, recordPreviewActivity, cleanupPreviewWork, previewAutoApprove } from './previews.mjs';
import { workspace, shell, icon } from './views.mjs';
import { addComment, deleteComment, exportFeedback, listComments, reviewScope } from './review-store.mjs';
import { analyzeChange } from './spec-impact.mjs';
import { directPreview } from './direct-preview.mjs';
import { requestLifecycle, previewPlanChanged } from './lifecycle.mjs';
import { localReadiness } from './openspec-cli.mjs';
import { requestCommand } from './commands.mjs';
import { answerJob, askJob, jobInput } from './job-dialogue.mjs';
import { reportSession } from './agent-session.mjs';
import { createWorkspaceState } from './workspace-state.mjs';
import { listDrafts, saveDraft, deleteDraft, resumeDraft } from './drafts.mjs';
import { requestPage, deleteRequest, retryRequest, dismissRequest, inboxState } from './requests.mjs';
import { checkForUpdate, stageUpdate, updateState } from './updates.mjs';
import { viewerVersion } from './project.mjs';
import { conversation } from './conversation-view.mjs';
import { initializeAnalytics, trackEvent, analyticsConsent, saveAnalyticsConsent } from './analytics.mjs';
import { sendFeedback } from './feedback-send.mjs';
import { saveChangeBranch, branchPalette, switchBranch } from './branches.mjs';
import { createPermissions } from './permissions.mjs';
import { changeRule } from './project-rules.mjs';
import { renderRulesPanels, renderRulesSide, highlightRules } from './rules-view.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
function tokenMatches(actual, expected) {
  return typeof actual === 'string' && actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}
// A busy default or configured port moves to the next free one; an explicit --port does not.
async function listenOnAvailablePort(server, startPort, strict) {
  for (let candidate = startPort; candidate <= 65535; candidate++) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(candidate, '127.0.0.1');
      });
      return candidate;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (strict) throw new Error(`Port ${startPort} is already in use. Choose another port or omit --port.`);
      if (candidate === 65535) break;
    }
  }
  throw new Error(`No free port is available from ${startPort} to 65535.`);
}
async function body(request, limit = 100000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('Request body is too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return request.headers['content-type']?.includes('application/json') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
}
export async function startServer({ root = process.cwd(), port, quiet = false, readinessCheck } = {}) {
  root = await fs.realpath(root);
  if (!(await exists(runtime(root, 'config.json')))) throw new Error('Run spequi init in this project first');
  const config = await readJSON(runtime(root, 'config.json'));
  await initializeAnalytics(root);
  const bootedAt = Date.now();
  const selectedPort = port ?? config.port ?? 4310;
  const strictPort = port !== undefined && port !== null;
  if (!Number.isInteger(selectedPort) || selectedPort < 0 || selectedPort > 65535)
    throw new Error('Port must be an integer from 0 to 65535');
  const releaseServer = await acquireLock(runtime(root, 'server.lock'), { waitMs: 0 });
  try {
    await cleanupTemporaryFiles(root);
    await reconcileInterruptedJobs(root);
  } catch (error) {
    await releaseServer();
    throw error;
  }
  const csrf = randomBytes(32).toString('hex'),
    agentToken = randomBytes(32).toString('hex');
  const jobReader = createJobReader(root);
  let broadcast = () => {},
    closed = false;
  const state = createWorkspaceState(root, {
    check: readinessCheck,
    git: async (selected) => {
      const [info, pullRequest] = await Promise.all([planGitInfo(root, selected), headPullRequest(root)]);
      return { ...info, pullRequest };
    },
    changed: (change) => broadcast('readiness', { change }),
  });
  let origin,
    wss,
    shuttingDown = false;
  const permissions = createPermissions(root, { changed: () => broadcast('permission'), watching: () => Boolean(wss?.clients.size) });
  // The waiting permission request travels with the agent status, so every page shows the same card.
  // A request queued while no agent is attached opens the no-agent dialog in the page.
  const agentAttached = async () => (await agentStatus(root, { jobs: await jobReader.read() })).connected;
  const noAgentTrigger = async (job) =>
    job.status === 'queued' && !(await agentAttached()) ? { 'spequi-no-agent': { createdAt: job.createdAt } } : {};
  const statusOf = async (options) => ({ ...(await agentStatus(root, options)), approval: permissions.current() });
  const versionCheck = checkForUpdate(root);
  const send = (response, status, content, type = 'text/html; charset=utf-8', headers = {}) => {
    response.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      ...headers,
    });
    response.end(content);
  };
  // Request state is announced by the request that changed it, never inferred from a file-system event.
  const announce = (job) => {
    if (job) broadcast('changed', job.change ? { change: job.change } : {});
  };
  const server = http.createServer(async (request, response) => {
    try {
      const allowedHosts = [new URL(origin).host, `localhost:${server.address().port}`];
      if (!allowedHosts.includes(request.headers.host)) return send(response, 403, 'Invalid local host');
      const url = new URL(request.url, origin);
      if (request.method === 'POST' && url.pathname.startsWith('/api/agent/')) {
        if (request.headers.origin || !tokenMatches(request.headers.authorization, `Bearer ${agentToken}`))
          return send(response, 403, JSON.stringify({ error: 'Project agent authentication failed' }), 'application/json');
        const payload = await body(request),
          operation = url.pathname.slice('/api/agent/'.length);
        const name = payload.name || 'Spequi Agent',
          sessionId = payload.sessionId;
        if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new Error('Invalid agent display name');
        let result;
        if (['report', 'next', 'wait'].includes(operation) && payload.hostSessions?.length) permissions.attach(payload.hostSessions);
        // While the attached agent builds a file diff, its file tools inside the throwaway copy pass without a prompt.
        if (operation === 'permission') {
          const preview =
            permissions.owns(payload.session) &&
            (await jobReader.read()).find((job) => job.action === 'preview' && job.status === 'running' && !job.preparing && !job.origin);
          result =
            preview && previewAutoApprove(root, preview.id, payload.tool, payload.input)
              ? { behavior: 'allow' }
              : await permissions.request(payload, response);
        } else if (operation === 'notice') result = { noted: permissions.noteTerminal(payload.session, payload.message) };
        else if (operation === 'stop') {
          // `spequi stop` from the terminal: allowed even with an active request.
          shuttingDown = true;
          response.once('finish', () => void shutdown(false));
          result = { stopped: true };
        } else if (['next', 'wait'].includes(operation)) {
          const seconds = Number(payload.wait ?? (operation === 'wait' ? 300 : 0));
          if (!Number.isFinite(seconds) || seconds < 0 || seconds > 300) throw new Error('Wait must be between 0 and 300 seconds');
          const deadline = Date.now() + seconds * 1000;
          const pollId = randomBytes(16).toString('hex');
          let announced = false;
          try {
            do {
              await heartbeat(root, name, sessionId, { polling: true, pollId });
              // The file watcher can miss agent.json being created on a first attach (macOS), so tell pages directly.
              if (!announced) {
                announced = true;
                broadcast('agent');
              }
              const jobs = await jobReader.read(),
                queue = await queueStatus(root, jobs);
              if (operation === 'wait' && queue.queued && !queue.active) {
                result = { available: true, queue };
                break;
              }
              if (operation === 'next' && queue.queued && !queue.active) {
                const job = await claimNext(root, name, sessionId);
                if (job) {
                  announce(job);
                  result = { job };
                  break;
                }
              }
              if (queue.status === 'blocked') throw Object.assign(new Error(queue.message), { code: 'QUEUE_BLOCKED' });
              if (Date.now() >= deadline || closed || shuttingDown || response.destroyed) {
                result = operation === 'wait' ? { available: false, queue } : { job: null, queue };
                break;
              }
              await delay(250);
            } while (true);
          } finally {
            await stopPolling(root, name, sessionId, pollId);
          }
        } else if (operation === 'report') {
          result = await reportSession(root, { ...payload.report, agent: name });
          broadcast('agent');
        } else if (operation === 'ask') {
          result = await askJob(root, payload.id, payload.token, payload);
          announce(await getJob(root, payload.id));
        } else if (operation === 'input') {
          const seconds = Number(payload.wait || 0);
          if (!Number.isFinite(seconds) || seconds < 0 || seconds > 300) throw new Error('Wait must be between 0 and 300 seconds');
          const deadline = Date.now() + seconds * 1000;
          do {
            result = await jobInput(root, payload.id, payload.token);
            if (result.status !== 'awaiting-input' || Date.now() >= deadline || closed || response.destroyed) break;
            await delay(250);
          } while (true);
        } else if (operation === 'activity') {
          permissions.clearForActivity(payload.session, payload.phase);
          if (permissions.owns(payload.session)) {
            const job = (await jobReader.read()).find(
              (item) => item.action === 'preview' && ['running', 'awaiting-input'].includes(item.status),
            );
            if (job && (await recordPreviewActivity(root, job.id, payload))) broadcast('changed', job.change ? { change: job.change } : {});
          }
          result = { noted: true };
        } else if (['log', 'finish', 'fail'].includes(operation)) {
          result = await updateJob(root, payload.id, payload.token, operation, payload.message);
          // A commit message never edits planning files, so keeping readiness avoids a needless recheck.
          if (operation !== 'log') {
            if (result.action !== 'commit-message') state.invalidate(result.change);
            announce(result);
            announceRequests();
          }
        } else if (operation === 'list') result = (await jobReader.read()).map(({ claimToken, instructions, ...job }) => job);
        else throw new Error('Unknown agent operation');
        if (!response.destroyed)
          return send(
            response,
            200,
            JSON.stringify({ ...(['list'].includes(operation) ? { jobs: result } : result), root, protocol: 1 }),
            'application/json',
          );
        return;
      }
      if (request.method === 'GET') {
        if (['/docs', '/docs/'].includes(url.pathname))
          return send(response, 200, await fs.readFile(path.join(publicDir, 'index.html')), 'text/html; charset=utf-8');
        if (url.pathname === '/' && url.searchParams.get('view') === 'lifecycle') {
          url.searchParams.set('view', 'studio');
          return send(response, 302, '', undefined, { Location: url.pathname + url.search });
        }
        if (
          [
            '/assets/fonts.css',
            '/assets/app.css',
            '/assets/requests.css',
            '/assets/new-spec.css',
            '/assets/plan-push.css',
            '/assets/workflow.css',
            '/assets/session.css',
            '/assets/diff.css',
            '/assets/app.js',
            '/assets/branch.js',
            '/assets/review.css',
            '/assets/review.js',
            '/assets/workflow.js',
            '/assets/studio.css',
            '/assets/studio.js',
            '/assets/rules.js',
            '/assets/session.js',
            '/assets/requests.js',
            '/assets/permissions.js',
          ].includes(url.pathname)
        ) {
          const file = path.join(publicDir, path.basename(url.pathname));
          return send(response, 200, await fs.readFile(file), url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
        }
        const fontMatch = url.pathname.match(/^\/assets\/fonts\/([a-z0-9-]+\.woff2)$/);
        if (fontMatch) {
          const content = await fs.readFile(path.join(publicDir, 'fonts', fontMatch[1])).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          return content ? send(response, 200, content, 'font/woff2') : send(response, 404, 'Font not found');
        }
        if (url.pathname === '/vendor/htmx.js')
          return send(response, 200, await fs.readFile(path.join(publicDir, 'vendor', 'htmx.js')), 'text/javascript');
        if (url.pathname === '/favicon.svg')
          return send(
            response,
            200,
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#3f62b5"/><path d="m6 11 10-6 10 6-10 6-10-6Zm0 6 10 6 10-6m-20 6 10 6 10-6" fill="none" stroke="#f3f5fb" stroke-width="2"/></svg>',
            'image/svg+xml',
          );
        if (url.pathname === '/api/raw')
          return send(response, 200, await readArtifact(root, url.searchParams.get('file') || ''), 'text/plain; charset=utf-8');
        if (url.pathname === '/api/state') {
          const [data, jobs] = await Promise.all([state.data(), jobReader.read()]);
          const agent = await agentStatus(root, { jobs });
          return send(
            response,
            200,
            JSON.stringify({
              data,
              jobs: jobs.map(({ claimToken, instructions, ...job }) => job),
              agent: { ...(await statusOf({ jobs })), bootedAt },
            }),
            'application/json',
          );
        }
        if (url.pathname === '/api/agent-status')
          return send(
            response,
            200,
            JSON.stringify({ ...(await statusOf({ jobs: await jobReader.read() })), bootedAt }),
            'application/json',
          );
        if (url.pathname === '/api/requests') {
          const jobs = await jobReader.read(),
            agent = await statusOf({ jobs });
          const result = requestPage(jobs, Object.fromEntries(url.searchParams), { agent, dismissed: await inboxState(root) });
          const expose = ({ claimToken, instructions, workflow, workingDirectory, ...job }) => job;
          return send(
            response,
            200,
            JSON.stringify({ ...result, items: result.items.map(expose), recent: result.recent?.map(expose) }),
            'application/json',
          );
        }
        if (url.pathname === '/api/permissions')
          return send(response, 200, JSON.stringify({ items: permissions.list() }), 'application/json');
        if (url.pathname === '/api/approval-rules')
          return send(response, 200, JSON.stringify({ rules: await permissions.rules() }), 'application/json');
        if (url.pathname === '/api/update-status')
          return send(response, 200, JSON.stringify({ ...(await versionCheck), ...(await updateState(root)) }), 'application/json');
        if (url.pathname === '/api/privacy') return send(response, 200, JSON.stringify(await analyticsConsent(root)), 'application/json');
        if (url.pathname === '/api/branches') return send(response, 200, JSON.stringify(await branchPalette(root)), 'application/json');
        if (url.pathname === '/api/activity') {
          const [jobs, drafts] = await Promise.all([jobReader.read(), listDrafts(root)]);
          const change = url.searchParams.get('change');
          const validChange = typeof change === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,160}$/.test(change);
          const agent = await statusOf({ jobs }),
            selected = validChange
              ? {
                  id: change,
                  archived: /^\d{4}-\d{2}-\d{2}-/.test(change) && !(await exists(path.join(root, 'openspec', 'changes', change))),
                }
              : null;
          const relevant = jobs.filter(
            (job) => !job.hiddenAt && ((selected && jobMatchesChange(job, selected)) || job.id === url.searchParams.get('creation')),
          );
          const draftStates = await Promise.all(
            drafts.map(async (draft) => ({
              id: draft.id,
              change: draft.change,
              creationId: draft.creationId,
              status: jobs.find((job) => job.id === draft.creationId)?.status,
              hasPlan: Boolean(
                draft.creationId &&
                /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(draft.change) &&
                (await exists(path.join(root, 'openspec', 'changes', draft.change))),
              ),
            })),
          );
          const inbox = requestPage(jobs, {}, { agent, dismissed: await inboxState(root) });
          return send(
            response,
            200,
            JSON.stringify({
              notifications: jobs
                .filter((job) => !job.hiddenAt)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .slice(0, 100)
                .map(({ id, action, change, status, updatedAt }) => ({ id, action, change, status, updatedAt })),
              agent,
              attention: inbox.attention,
              inboxCount: inbox.total,
              revision: JSON.stringify(relevant.map((job) => [job.id, job.status, job.updatedAt])),
              thread: conversation(relevant, agent, icon),
              drafts: draftStates,
              active: jobs
                .filter((job) => pendingStatuses.includes(job.status))
                .map((job) => ({ id: job.id, change: job.change, status: job.status })),
            }),
            'application/json',
          );
        }
        const imageMatch = url.pathname.match(
          /^\/api\/(?:reviews\/([a-zA-Z0-9_-]+)|drafts\/([a-zA-Z0-9_-]+))\/(?:images|attachments)\/([a-f0-9-]{36}\.[a-z0-9]{1,12})$/,
        );
        if (imageMatch) {
          // Older request records may name a draft scope here; the file lookup below still has to succeed.
          if (!imageMatch[2]) await reviewScope(root, imageMatch[1]).catch(() => {});
          const image = await readReviewImage(root, imageMatch[2] ? `draft-${imageMatch[2]}` : imageMatch[1], imageMatch[3]);
          return send(
            response,
            200,
            image.bytes,
            image.type,
            image.type === 'application/octet-stream'
              ? { 'Content-Disposition': `attachment; filename="${image.id}"; filename*=UTF-8''${encodeURIComponent(image.name)}` }
              : {},
          );
        }
        const patchMatch = url.pathname.match(/^\/api\/previews\/([a-zA-Z0-9_-]+)\/patch$/);
        if (patchMatch) {
          const result = await previewResult(root, patchMatch[1]);
          if (!result) return send(response, 404, 'Preview not found');
          return send(response, 200, result.changes.map((change) => change.patch).join('\n'), 'text/plain; charset=utf-8', {
            'Content-Disposition': 'attachment; filename="preview.patch"',
          });
        }
        if (url.pathname !== '/') return send(response, 404, 'Page not found');
        const security = {
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        };
        const [data, jobs, drafts] = await Promise.all([state.data(), jobReader.read(), listDrafts(root)]);
        const agent = await statusOf({ jobs });
        const attached = Boolean(agent.connected && Number(agent.at) >= bootedAt);
        const draftChanges = new Set(drafts.filter((draft) => draft.creationId).map((draft) => draft.change));
        const changeCount = data.changes.filter((change) => !change.archived && !draftChanges.has(change.id)).length;
        const boot = attached
          ? null
          : {
              startedAt: bootedAt,
              url: origin.replace(/^https?:\/\//, ''),
              specs: `${changeCount} change${changeCount === 1 ? '' : 's'} · ${drafts.length} draft${drafts.length === 1 ? '' : 's'}`,
            };
        const refresh = request.headers['x-spequi-refresh'] === '1';
        const paramsObj = Object.fromEntries(url.searchParams);
        // A post-create navigation still needs the fresh check; pushing to an already-warm plan does not.
        let warmCache = new Map();
        const freshReadiness = !refresh && paramsObj.created === '1';
        if (freshReadiness && paramsObj.change)
          try {
            warmCache = new Map([[paramsObj.change, await state._readinessCheck?.(root, paramsObj.change)]]);
          } catch {
            warmCache = new Map();
          }
        const content = await workspace({
          root,
          data,
          params: paramsObj,
          jobs,
          drafts,
          agent,
          refresh,
          getReadiness: (_root, change) => warmCache.get(change) ?? state.readiness(change),
          getGitInfo: (change, selected) => state.gitInfo(change, selected),
        });
        return send(
          response,
          200,
          request.headers['hx-request'] ? content : shell(content, data, csrf, paramsObj, await analyticsConsent(root), boot),
          'text/html; charset=utf-8',
          security,
        );
      }
      if (request.method !== 'POST') return send(response, 405, 'Method not allowed');
      if (
        ![origin, `http://localhost:${server.address().port}`].includes(request.headers.origin) ||
        !tokenMatches(request.headers['x-csrf-token'], csrf)
      ) {
        const error = 'Your workspace session expired. Reload the page and retry.';
        return request.headers.accept?.includes('application/json')
          ? send(response, 403, JSON.stringify({ error }), 'application/json')
          : send(response, 403, `<p class="error-message">${error}</p>`);
      }
      const imageUpload = url.pathname.match(/^\/api\/(?:reviews\/([a-zA-Z0-9_-]+)|drafts\/([a-zA-Z0-9_-]+))\/(?:images|attachments)$/);
      const payload = await body(
        request,
        imageUpload ? 7 * 1024 * 1024 : url.pathname.startsWith('/api/source-preview/') ? 2 * 1024 * 1024 : 100000,
      );
      if (imageUpload?.[2]) {
        return send(
          response,
          201,
          JSON.stringify({ image: await saveReviewImage(root, `draft-${imageUpload[2]}`, payload) }),
          'application/json',
        );
      }
      if (imageUpload?.[1]) {
        await reviewScope(root, imageUpload[1]);
        return send(response, 201, JSON.stringify({ image: await saveReviewImage(root, imageUpload[1], payload) }), 'application/json');
      }
      if (url.pathname === '/api/plan-git/message') {
        const readiness = (() => {
          try {
            return state.readiness(payload.change);
          } catch {
            return null;
          }
        })();
        const result = await requestCommitMessage(root, payload, { readiness });
        if (result.job?.status === 'queued') result.attached = await agentAttached();
        return send(response, 201, JSON.stringify(result), 'application/json');
      }
      if (url.pathname === '/api/plan-git')
        return send(response, 200, JSON.stringify(await publishPlan(root, payload)), 'application/json');
      if (url.pathname === '/api/privacy') {
        const consent = await saveAnalyticsConsent(root, payload.choice);
        if (consent.choice !== 'off') await trackEvent(root, 'project_used');
        return send(response, 200, JSON.stringify(consent), 'application/json');
      }
      if (url.pathname === '/api/analytics') {
        if (payload.event === 'project_used') await trackEvent(root, 'project_used');
        else if (
          payload.event === 'file_diff_viewed' &&
          /^[a-zA-Z0-9_-]{1,100}$/.test(payload.preview_id || '') &&
          Number.isInteger(payload.changed_file_count) &&
          payload.changed_file_count > 0 &&
          ['unified', 'split'].includes(payload.layout)
        ) {
          await trackEvent(root, 'file_diff_viewed', {
            preview_id: payload.preview_id,
            changed_file_count: payload.changed_file_count,
            layout: payload.layout,
          });
        } else return send(response, 400, '', 'application/json');
        return send(response, 204, '');
      }
      if (url.pathname === '/api/feedback')
        return send(response, 201, JSON.stringify(await sendFeedback(root, payload)), 'application/json');
      if (url.pathname === '/api/rules') {
        const rules = await highlightRules(await changeRule(root, payload));
        return send(
          response,
          200,
          JSON.stringify({ rules, panels: renderRulesPanels(rules, { icon }), side: renderRulesSide(rules, { icon }) }),
          'application/json',
        );
      }
      if (url.pathname === '/api/switch-branch') {
        const jobs = await jobReader.read();
        const busy = jobs.find((job) => !job.hiddenAt && pendingStatuses.includes(job.status));
        if (busy) throw new Error('Finish or cancel the active request before switching branches.');
        const result = await switchBranch(root, payload.branch);
        // Record the branch on the change too, so its next request does not move you back.
        if (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(payload.change || '')) await saveChangeBranch(root, payload.change, result.branch, true);
        state.invalidate();
        broadcast('agent');
        return send(response, 200, JSON.stringify(result), 'application/json');
      }
      if (url.pathname === '/api/drafts')
        return send(response, 200, JSON.stringify({ draft: await saveDraft(root, payload) }), 'application/json');
      if (['/api/server/stop', '/api/server/restart'].includes(url.pathname)) {
        if ((await jobReader.read()).some((job) => ['running', 'awaiting-input'].includes(job.status)))
          return send(
            response,
            409,
            JSON.stringify({ error: 'End the active request before stopping or restarting Spequi.' }),
            'application/json',
          );
        const restart = url.pathname.endsWith('/restart');
        shuttingDown = true;
        response.once('finish', () => void shutdown(restart));
        return send(response, 200, JSON.stringify(restart ? { restarting: true, bootedAt } : { stopped: true }), 'application/json');
      }
      if (url.pathname === '/api/permissions/auto') return send(response, 200, JSON.stringify(permissions.autoAllow()), 'application/json');
      const noticeDismiss = url.pathname.match(/^\/api\/permissions\/([a-f0-9-]{36})\/dismiss$/);
      if (noticeDismiss) return send(response, 200, JSON.stringify(permissions.dismiss(noticeDismiss[1])), 'application/json');
      const permissionMatch = url.pathname.match(/^\/api\/permissions\/([a-f0-9-]{36})$/);
      if (permissionMatch)
        return send(response, 200, JSON.stringify(await permissions.decide(permissionMatch[1], payload.decision)), 'application/json');
      const ruleRemove = url.pathname.match(/^\/api\/approval-rules\/([a-f0-9-]{36})\/remove$/);
      if (ruleRemove) return send(response, 200, JSON.stringify(await permissions.removeRule(ruleRemove[1])), 'application/json');
      const draftResume = url.pathname.match(/^\/api\/drafts\/([a-zA-Z0-9_-]+)\/resume$/);
      if (draftResume) return send(response, 200, JSON.stringify(await resumeDraft(root, draftResume[1])), 'application/json');
      const draftDelete = url.pathname.match(/^\/api\/drafts\/([a-zA-Z0-9_-]+)\/delete$/);
      if (draftDelete) {
        const result = await deleteDraft(root, draftDelete[1], payload);
        state.invalidate();
        return send(response, 200, JSON.stringify(result), 'application/json');
      }
      const requestAction = url.pathname.match(/^\/api\/jobs\/([a-zA-Z0-9_-]+)\/(delete|retry|dismiss)$/);
      if (requestAction) {
        const result =
          requestAction[2] === 'dismiss'
            ? await dismissRequest(root, requestAction[1], payload)
            : requestAction[2] === 'delete'
              ? await deleteRequest(root, requestAction[1], payload)
              : { job: await retryRequest(root, requestAction[1]) };
        jobReader.invalidate(requestAction[1]);
        await jobReader.read();
        broadcast('requests');
        broadcast('agent');
        if (result.job?.status === 'queued') result.attached = await agentAttached();
        return send(response, 200, JSON.stringify(result), 'application/json');
      }
      if (['/api/lifecycle/actions', '/api/lifecycle/command'].includes(url.pathname)) {
        // The page already rendered these actions from its readiness; only pay for a CLI recheck when it is cold.
        const cachedReadiness = async (root, change) => {
          try {
            return state.readiness(change) ?? (await localReadiness(root, change));
          } catch {
            return localReadiness(root, change);
          }
        };
        const { job, readiness, ...result } = await (url.pathname.endsWith('/command')
          ? requestCommand(root, payload)
          : requestLifecycle(root, payload, { getReadiness: cachedReadiness }));
        if (result.refreshed) state.invalidate(payload.change);
        if (result.deleted) {
          state.invalidate(payload.change);
          broadcast('changed', { change: payload.change });
        }
        if (result.finishedPlanning) {
          if (readiness) state.seed(payload.change, readiness);
          broadcast('changed', { change: payload.change });
        }
        return send(
          response,
          job ? 201 : 200,
          JSON.stringify({
            ...result,
            ...(job
              ? {
                  job: { id: job.id, action: job.action, change: job.change, status: job.status, createdAt: job.createdAt },
                  attached: await agentAttached(),
                }
              : {}),
          }),
          'application/json',
          { 'HX-Trigger': 'workspace-updated' },
        );
      }
      const replyMatch = url.pathname.match(/^\/api\/lifecycle\/jobs\/([a-zA-Z0-9_-]+)\/reply$/);
      if (replyMatch)
        return send(response, 200, JSON.stringify(await answerJob(root, replyMatch[1], payload)), 'application/json', {
          'HX-Trigger': 'workspace-updated',
        });
      const sourceAction = url.pathname.match(/^\/api\/source-preview\/(analyze|patch|model)$/)?.[1];
      if (sourceAction) {
        if (sourceAction === 'analyze') {
          const analysis = await analyzeChange(root, payload.change);
          return send(response, 201, JSON.stringify({ analysis }), 'application/json', { 'HX-Trigger': 'workspace-updated' });
        }
        const { job } = await directPreview(root, { ...payload, kind: sourceAction });
        const query = new URLSearchParams({ change: job.change, view: 'preview', job: job.id });
        return send(
          response,
          201,
          JSON.stringify({ job: { id: job.id, change: job.change, origin: job.origin, status: job.status }, url: `/?${query}` }),
          'application/json',
          { 'HX-Trigger': 'workspace-updated' },
        );
      }
      const reviewMatch = url.pathname.match(/^\/api\/reviews\/([a-zA-Z0-9_-]+)\/(comments|update-specs|impact)$/);
      if (reviewMatch) {
        const [, preview, action] = reviewMatch;
        if (action === 'comments') {
          const comment = await addComment(root, preview, payload);
          if (request.headers.accept?.includes('application/json'))
            return send(response, 201, JSON.stringify({ comment }), 'application/json');
          return send(response, 201, '<p class="success-message">Comment saved.</p>', undefined, {
            'HX-Trigger': JSON.stringify({ 'review-saved': { preview, file: payload.file }, 'workspace-updated': true }),
          });
        }
        if (action === 'impact') {
          const impact = await enqueue(root, { action: 'impact', reviewPreview: preview, reviewFile: payload.file });
          const noAgent = await noAgentTrigger(impact);
          return send(response, 201, '', undefined, {
            'HX-Trigger': JSON.stringify({
              ...(noAgent['spequi-no-agent']
                ? noAgent
                : { 'spequi-toast': { message: 'Impact analysis queued for your attached agent.' } }),
              'workspace-updated': true,
            }),
          });
        }
        const snapshot = await exportFeedback(root, preview);
        const update = await enqueue(root, { action: 'update-specs', reviewPreview: preview, feedbackId: snapshot.id });
        if (request.headers.accept?.includes('application/json'))
          return send(
            response,
            201,
            JSON.stringify({
              feedback: { id: snapshot.id, preview, count: snapshot.count },
              update: {
                id: update.id,
                change: update.change,
                status: update.status,
                reviewPreview: update.reviewPreview,
                feedbackId: update.feedbackId,
                createdAt: update.createdAt,
              },
              attached: await agentAttached(),
            }),
            'application/json',
          );
        const noAgent = await noAgentTrigger(update);
        return send(response, 201, '', undefined, {
          'HX-Trigger': JSON.stringify({
            ...(noAgent['spequi-no-agent'] ? noAgent : { 'spequi-toast': { message: 'Spec update queued for your attached agent.' } }),
            'workspace-updated': true,
          }),
        });
      }
      const deleteMatch = url.pathname.match(/^\/api\/reviews\/([a-zA-Z0-9_-]+)\/comments\/([a-zA-Z0-9_-]+)\/delete$/);
      if (deleteMatch) {
        const deleted = await deleteComment(root, deleteMatch[1], deleteMatch[2]);
        if (request.headers.accept?.includes('application/json'))
          return send(response, 200, JSON.stringify({ deleted }), 'application/json');
        return send(response, 200, '<p class="success-message">Comment removed.</p>', undefined, { 'HX-Trigger': 'workspace-updated' });
      }
      if (url.pathname === '/api/jobs') {
        const job = await enqueue(root, payload);
        if (request.headers.accept?.includes('application/json'))
          return send(
            response,
            201,
            JSON.stringify({
              job: { id: job.id, action: job.action, change: job.change, status: job.status, createdAt: job.createdAt },
              attached: await agentAttached(),
            }),
            'application/json',
          );
        const noAgent = await noAgentTrigger(job);
        return send(response, 201, '', undefined, {
          'HX-Trigger': JSON.stringify({
            ...(noAgent['spequi-no-agent']
              ? noAgent
              : {
                  'spequi-toast': { message: `${job.action === 'preview' ? 'Preview' : 'Workflow'} queued. Your agent will pick it up.` },
                }),
            'workspace-updated': true,
          }),
        });
      }
      const cancelMatch = url.pathname.match(/^\/api\/jobs\/([a-zA-Z0-9_-]+)\/cancel$/);
      if (cancelMatch) {
        const cancelled = await updateJob(root, cancelMatch[1], null, 'cancel', 'Cancelled in viewer');
        jobReader.invalidate(cancelMatch[1]);
        await jobReader.read();
        announce(cancelled);
        broadcast('agent');
        announceRequests();
        return send(
          response,
          200,
          request.headers.accept?.includes('application/json') ? JSON.stringify({ cancelled: true }) : '<p>Request cancelled.</p>',
          request.headers.accept?.includes('application/json') ? 'application/json' : undefined,
          { 'HX-Trigger': 'workspace-updated' },
        );
      }
      const applyMatch = url.pathname.match(/^\/api\/previews\/([a-zA-Z0-9_-]+)\/apply$/);
      if (applyMatch) {
        const job = await getJob(root, applyMatch[1]);
        const selected = (await inventory(root)).changes.find((change) => change.id === job.change && !change.archived);
        if (!selected) throw new Error('Only active changes can apply implementation previews.');
        if ((await listJobs(root)).some((item) => item.change === job.change && pendingStatuses.includes(item.status)))
          throw new Error('Wait for the current request to finish before applying.');
        if ((await listComments(root, job.id)).length)
          throw new Error('This diff has review comments. Regenerate with comments before applying.');
        if (await previewPlanChanged(root, selected, job, await previewResult(root, job.id)))
          throw new Error('The spec changed. Generate a fresh code preview before applying.');
        await applyPreview(root, applyMatch[1]);
        return send(
          response,
          200,
          '<p class="success-message">Code changes applied to your project. <a href="/?change=' +
            encodeURIComponent(job.change) +
            '&amp;view=workflow">Continue to validation</a></p>',
          undefined,
          { 'HX-Trigger': 'workspace-updated' },
        );
      }
      return send(response, 404, 'Action not found');
    } catch (error) {
      if (!response.headersSent) {
        if (request.headers.accept?.includes('application/json'))
          send(response, 400, JSON.stringify({ error: error.message, ...(error.code ? { code: error.code } : {}) }), 'application/json');
        else send(response, 400, `<p class="error-message">${escape(error.message)}</p>`);
      } else response.end();
    }
  });
  server.requestTimeout = 15000;
  try {
    await listenOnAvailablePort(server, selectedPort, strictPort);
  } catch (error) {
    state.close();
    jobReader.close();
    await releaseServer();
    throw error;
  }
  origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await writeJSON(runtime(root, 'server.json'), {
      protocol: 1,
      origin,
      root,
      pid: process.pid,
      token: agentToken,
      version: viewerVersion,
    });
  } catch (error) {
    state.close();
    jobReader.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await releaseServer();
    throw error;
  }
  void listJobs(root)
    .then((jobs) => cleanupPreviewWork(root, jobs))
    .catch(() => {});
  wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', (request, socket, head) => {
    const allowedOrigins = [origin, `http://localhost:${server.address().port}`];
    if (
      request.url !== '/live' ||
      !allowedOrigins.includes(request.headers.origin) ||
      ![new URL(origin).host, `localhost:${server.address().port}`].includes(request.headers.host)
    ) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (connection) => {
      connection.on('error', () => {});
      connection.on('close', () => permissions.disconnected());
      connection.send(JSON.stringify({ type: 'connected' }));
    });
  });
  broadcast = (type, detail = {}) => {
    for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type, ...detail }));
  };
  // Clients compare these states with what they rendered, so a missed update heals on the next frame.
  function announceRequests() {
    return jobReader.read().then(
      (jobs) => broadcast('requests', { states: jobs.filter((job) => !job.hiddenAt).map((job) => [job.id, job.change || '', job.status]) }),
      () => broadcast('requests'),
    );
  }
  let timer,
    requestTimer,
    changeScope,
    globalChange = false;
  const watcher = chokidar.watch(
    [
      path.join(root, 'openspec'),
      runtime(root, 'jobs'),
      runtime(root, 'drafts'),
      runtime(root, 'agent.json'),
      runtime(root, 'agent-session.json'),
      runtime(root, 'previews'),
      runtime(root, 'reviews'),
      runtime(root, 'analyses'),
      runtime(root, 'validation'),
      runtime(root, 'studio'),
    ],
    {
      usePolling: process.platform === 'win32',
      interval: 500,
      ignoreInitial: true,
      ignored: (file) => isPreviewSnapshotPath(file) || file.endsWith('.tmp') || file.endsWith('.lock') || file.endsWith('.recovery'),
      depth: 12,
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 50 },
    },
  );
  watcher.on('all', (_event, watched) => {
    if ([runtime(root, 'agent.json'), runtime(root, 'agent-session.json')].includes(watched)) {
      broadcast('agent');
      return;
    }
    // Rule edits are applied by their own request, and refreshing here would close the open rules dialog.
    if (watched === path.join(root, 'openspec', 'config.yaml') || watched === path.join(root, 'openspec', 'config.yml')) return;
    if (watched.startsWith(runtime(root, 'jobs') + path.sep)) {
      const id = path.basename(watched).match(/^([a-zA-Z0-9_-]+)\.json$/)?.[1];
      if (id) jobReader.invalidate(id);
      clearTimeout(requestTimer);
      requestTimer = setTimeout(announceRequests, 150);
      return;
    }
    if (watched === runtime(root, 'drafts') || watched.startsWith(runtime(root, 'drafts') + path.sep)) {
      announceRequests();
      return;
    }
    if (watched === runtime(root, 'studio') || watched.startsWith(runtime(root, 'studio') + path.sep)) return;
    let scope;
    if (watched.startsWith(path.join(root, 'openspec') + path.sep)) {
      const relative = path.relative(path.join(root, 'openspec'), watched).split(path.sep);
      scope = relative[0] === 'changes' && relative[1] !== 'archive' ? relative[1] : undefined;
      state.invalidate(scope);
    }
    if (!scope || (changeScope && changeScope !== scope)) globalChange = true;
    changeScope = scope;
    clearTimeout(timer);
    timer = setTimeout(() => {
      broadcast('changed', globalChange ? {} : { change: changeScope });
      changeScope = undefined;
      globalChange = false;
    }, 200);
  });
  watcher.on('error', (error) => {
    if (!quiet) process.stderr.write(`File watching: ${error.message}\n`);
  });
  const interval = setInterval(() => broadcast('heartbeat'), 15000);
  interval.unref();
  if (!quiet)
    process.stdout.write(
      `\n  spequi\n  ${origin}\n  Project: ${root}\n\n  Attach the spequi skill in your agent to handle workflows.\n  Press Ctrl+C to stop.\n\n`,
    );
  void versionCheck.then((info) => {
    if (!info.available || quiet || info.development) return;
    process.stdout.write(
      `  Spequi ${info.latest} is available (running ${info.current}). It downloads in the background and applies at the next start.\n`,
    );
    void stageUpdate(root, info.latest).then((staged) => {
      if (staged.staged) process.stdout.write(`  Spequi ${staged.version} is downloaded. It applies the next time this project starts.\n`);
    });
  });
  const close = async () => {
    if (closed) return;
    closed = true;
    permissions.close();
    state.close();
    jobReader.close();
    clearInterval(interval);
    clearTimeout(timer);
    clearTimeout(requestTimer);
    await watcher.close();
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if ((await readJSON(runtime(root, 'server.json')))?.token === agentToken) await fs.rm(runtime(root, 'server.json'), { force: true });
    await releaseServer();
  };
  // Restart starts a detached copy on the same port once this one has let go of it, so it outlives the CLI session.
  const shutdown = async (restart) => {
    shuttingDown = true;
    const port = server.address()?.port;
    await close();
    if (restart && port) {
      const args = [runtime(root, 'server.mjs'), '--port', String(port), '--no-open'];
      // On Windows a detached Node child opens a visible console; a hidden `start /b` wrapper survives without one.
      const child =
        process.platform === 'win32'
          ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'start', '', '/b', process.execPath, ...args], {
              cwd: root,
              stdio: 'ignore',
              windowsHide: true,
            })
          : spawn(process.execPath, args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
    }
    process.exit(0);
  };
  return { server, origin, close };
}
