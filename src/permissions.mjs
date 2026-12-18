import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readJSON, writeJSON, runtime, withLock } from './files.mjs';
import { heartbeat } from './jobs.mjs';

// These prompts need an answer typed in the CLI; allowing them from here would skip it.
const interactive = new Set(['AskUserQuestion', 'ExitPlanMode', 'ask_user_question', 'exit_plan_mode']);

function clean(value, limit = 320) {
  return typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limit)
    : '';
}
const isObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
function field(value, key) {
  return isObject(value) && typeof value[key] === 'string' && value[key].trim() ? clean(value[key], 400) : '';
}
function detail(value) {
  if (!isObject(value)) return '';
  for (const key of ['command', 'file_path', 'path', 'url', 'args', 'pattern', 'prompt']) if (field(value, key)) return field(value, key);
  return '';
}
function raw(value) {
  if (!isObject(value)) return '';
  if (typeof value.command === 'string') return `${value.command}${value.directory ? `\n# in ${value.directory}` : ''}`;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
}
const shortName = (tool) => (tool.includes('__') ? tool.split('__').filter(Boolean).pop() : tool);
const firstTokens = (command, count = 2) => command.split(' ').filter(Boolean).slice(0, count).join(' ');
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
function directoryOf(file) {
  const parts = file.replaceAll('\\', '/').split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : parts[0] || '';
}
// "Always allow" covers the same skill, the same command's first two words, files in the same folder, or the same host.
function ruleTarget(value) {
  const skill = field(value, 'skill');
  if (skill) return `skill:${skill}`;
  const command = field(value, 'command');
  if (command) return `command:${firstTokens(command)}`;
  const file = field(value, 'file_path') || field(value, 'path');
  if (file) return `path:${directoryOf(file)}`;
  const host = hostOf(field(value, 'url'));
  if (host) return `url:${host}`;
  return '';
}
function ruleLabel(tool, target) {
  const name = shortName(tool);
  if (!target) return name;
  const [kind, ...rest] = target.split(':');
  const value = rest.join(':');
  if (kind === 'skill') return `Skill · ${value}`;
  return `${name} · ${kind === 'path' ? value || 'project' : value}`;
}
function scopeOf(root, kind, value) {
  if (kind !== 'path') return value;
  const relative = path.relative(root, path.resolve(root, value)).replaceAll('\\', '/');
  if (!relative) return '(project root)';
  return relative.startsWith('..') ? value : `${relative}/`;
}
function headline(tool, value, target) {
  const skill = field(value, 'skill');
  if (skill) return ['Run the ', skill, ' skill'];
  const command = field(value, 'command');
  if (command) return ['Run ', firstTokens(command), ''];
  const file = field(value, 'file_path') || field(value, 'path');
  if (file) return [`${shortName(tool)} `, file.replaceAll('\\', '/').split('/').filter(Boolean).pop() || file, ''];
  const host = hostOf(field(value, 'url'));
  if (host) return ['Open ', host, ''];
  if (field(value, 'prompt')) return ['Answer ', shortName(tool), ' with a prompt'];
  return [shortName(tool), target ? ` for ${target.split(':').slice(1).join(':') || 'this request'}` : '', ''];
}

export function createPermissions(root, { changed, watching, waitMs = 290000, autoMs = 300000, graceMs = 5000 }) {
  const pending = new Map();
  let sessions = [],
    autoUntil = 0;
  // Kept outside the project so an agent editing project files cannot grant itself access.
  const rulesFile = path.join(
    os.homedir(),
    '.spequi',
    'permissions',
    `${createHash('sha256').update(root).digest('hex').slice(0, 24)}.json`,
  );
  // Older versions stored exact-input strings; only structured rules are kept.
  const readRules = async () =>
    ((await readJSON(rulesFile, null))?.rules || []).filter(
      (rule) => rule && typeof rule.tool === 'string' && typeof rule.target === 'string',
    );
  const writeRules = (rules) => writeJSON(rulesFile, { version: 1, rules });
  const updateRules = (update) => withLock(`${rulesFile}.lock`, async () => update(await readRules()));
  const view = ({ finish, ...item }) => item;
  return {
    attach(ids) {
      sessions = ids.filter((id) => typeof id === 'string' && id);
    },
    owns: (id) => sessions.includes(id),
    list: () => [...pending.values()].map(view),
    // The oldest waiting request is the one shown; later ones follow once it is decided.
    current: () => {
      const first = pending.values().next().value;
      return first ? { ...view(first), status: 'pending', waiting: pending.size } : null;
    },
    // Resolving with {} means "no decision": the CLI shows its normal prompt.
    async request({ session, tool, input }, response) {
      if (!sessions.includes(session) || typeof tool !== 'string' || !tool || interactive.has(tool)) return {};
      const target = ruleTarget(input);
      const allowed = await updateRules(async (rules) => {
        const rule = rules.find((item) => item.tool === tool && item.target === target);
        if (!rule) return false;
        rule.uses = (Number(rule.uses) || 0) + 1;
        rule.lastUsedAt = new Date().toISOString();
        await writeRules(rules);
        return true;
      });
      if (allowed) return { behavior: 'allow' };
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
        const createdAt = Date.now();
        pending.set(id, {
          id,
          agent: state?.agent || 'Agent',
          tool,
          input,
          parts: headline(tool, input, target),
          summary: detail(input),
          raw: raw(input),
          target,
          label: ruleLabel(tool, target),
          createdAt,
          expiresAt: createdAt + waitMs,
          finish,
        });
        response.on('close', abandon);
        changed();
      });
    },
    async decide(id, decision) {
      if (!['allow', 'always', 'deny'].includes(decision)) throw new Error('Choose allow, always allow, or deny');
      const item = pending.get(id);
      if (!item) throw new Error('This permission request is no longer waiting. Check your CLI.');
      if (decision === 'always')
        await updateRules(async (rules) => {
          if (rules.some((rule) => rule.tool === item.tool && rule.target === item.target)) return;
          rules.push({
            id: randomUUID(),
            tool: item.tool,
            target: item.target,
            label: item.label,
            createdAt: new Date().toISOString(),
            uses: 0,
            lastUsedAt: null,
          });
          await writeRules(rules);
        });
      item.finish(decision === 'deny' ? { behavior: 'deny', message: 'Denied in Spequi.' } : { behavior: 'allow' });
      return { decided: true };
    },
    async rules() {
      return (await readRules()).map((rule) => {
        const [kind, ...rest] = rule.target.split(':');
        return {
          id: rule.id,
          kind,
          scope: scopeOf(root, kind, rest.join(':')),
          tool: rule.tool,
          target: rule.target,
          label: rule.label || ruleLabel(rule.tool, rule.target),
          createdAt: rule.createdAt || null,
          uses: Number(rule.uses) || 0,
          lastUsedAt: rule.lastUsedAt || null,
        };
      });
    },
    async removeRule(id) {
      await updateRules(async (rules) => {
        const remaining = rules.filter((rule) => rule.id !== id);
        if (remaining.length === rules.length) throw new Error('That rule is no longer saved.');
        await writeRules(remaining);
      });
      return { removed: true, rules: await this.rules() };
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
