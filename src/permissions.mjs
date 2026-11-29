import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readJSON, writeJSON, runtime, withLock } from './files.mjs';
import { heartbeat } from './jobs.mjs';

// These prompts need an answer typed in the CLI; allowing them from here would skip it.
const interactive = new Set(['AskUserQuestion', 'ExitPlanMode', 'ask_user_question', 'exit_plan_mode']);
const shellTools = new Set(['Bash', 'run_shell_command']);
const fileTools = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write_file']);

// "Always allow" matches only the same command, the same file, or otherwise the identical input.
function ruleKey(tool, input) {
  if (shellTools.has(tool) && input?.command) return JSON.stringify([tool, input.command, input.directory || '']);
  if (fileTools.has(tool) && input?.file_path) return JSON.stringify([tool, input.file_path]);
  return JSON.stringify([tool, input]);
}

export function createPermissions(root, { changed, watching, waitMs = 290000, autoMs = 300000, graceMs = 5000 }) {
  const pending = new Map();
  let sessions = [],
    autoUntil = 0;
  // Kept outside the project so an agent editing project files cannot grant itself access.
  // shortcut: no rule management UI; delete this file to reset, add a UI when users need to revoke single rules.
  const rulesFile = path.join(
    os.homedir(),
    '.spequi',
    'permissions',
    `${createHash('sha256').update(root).digest('hex').slice(0, 24)}.json`,
  );
  return {
    attach(ids) {
      sessions = ids.filter((id) => typeof id === 'string' && id);
    },
    list: () => [...pending.values()].map(({ finish, rule, ...item }) => item),
    // Resolving with {} means "no decision": the CLI shows its normal prompt.
    async request({ session, tool, input }, response) {
      if (!sessions.includes(session) || typeof tool !== 'string' || !tool || interactive.has(tool)) return {};
      const rule = ruleKey(tool, input);
      if ((await readJSON(rulesFile, [])).includes(rule)) return { behavior: 'allow' };
      if (!watching()) return {};
      if (Date.now() < autoUntil) return { behavior: 'allow' };
      const state = await readJSON(runtime(root, 'agent.json'));
      return new Promise((resolve) => {
        const id = randomUUID();
        const finish = (result) => {
          if (!pending.delete(id)) return;
          clearTimeout(timeout);
          clearInterval(alive);
          response.off('close', abandon);
          changed();
          resolve(result);
        };
        const abandon = () => finish({});
        const timeout = setTimeout(abandon, waitMs);
        const alive = setInterval(() => {
          if (!watching()) return abandon();
          if (state) heartbeat(root, state.agent, state.sessionId).catch(() => {});
        }, 5000);
        pending.set(id, { id, agent: state?.agent || 'Agent', tool, input, createdAt: Date.now(), rule, finish });
        response.on('close', abandon);
        changed();
      });
    },
    async decide(id, decision) {
      if (!['allow', 'always', 'deny'].includes(decision)) throw new Error('Choose allow, always allow, or deny');
      const item = pending.get(id);
      if (!item) throw new Error('This permission request is no longer waiting. Check your CLI.');
      if (decision === 'always')
        await withLock(`${rulesFile}.lock`, async () =>
          writeJSON(rulesFile, [...new Set([...(await readJSON(rulesFile, [])), item.rule])]),
        );
      item.finish(decision === 'deny' ? { behavior: 'deny', message: 'Denied in Spequi.' } : { behavior: 'allow' });
      return { decided: true };
    },
    autoAllow() {
      if (!watching()) throw new Error('Reconnecting to the server. Retry in a moment.');
      autoUntil = Date.now() + autoMs;
      for (const item of [...pending.values()]) item.finish({ behavior: 'allow' });
      return { until: autoUntil };
    },
    // Closing every tab ends auto-allow; the grace period lets a page reload keep it.
    disconnected() {
      setTimeout(() => {
        if (!watching()) autoUntil = 0;
      }, graceMs).unref();
    },
    close() {
      for (const item of [...pending.values()]) item.finish({});
    },
  };
}
