import fs from 'node:fs/promises';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { withLock } from './files.mjs';

const configFile = (root) => path.join(root, 'openspec', 'config.yaml');
const localFile = (root) => path.join(root, '.spequi', 'rules.local.md');
export const localRulesPath = '.spequi/rules.local.md';
export const sharedRulesPath = 'openspec/config.yaml';
export const artifactNames = ['proposal', 'specs', 'design', 'tasks'];
const artifacts = new Set(artifactNames);
const artifactPattern = /^[a-z][a-z0-9-]{0,40}$/;

async function readText(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function cleanText(value, { multiline = false, max = 400 } = {}) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new Error('A rule cannot be empty');
  if (text.length > max) throw new Error(`A rule must be ${max} characters or fewer`);
  if (!multiline && /[\r\n]/.test(text)) throw new Error('A rule must be a single line');
  return text;
}

function parseTarget(target) {
  if (target === 'context' || target === 'personal') return { kind: target };
  if (target === 'operations:apply' || target === 'operations:archive') return { kind: 'operation', operation: target.split(':')[1] };
  const match = /^rules:([a-z][a-z0-9-]{0,40})$/.exec(String(target || ''));
  if (match) return { kind: 'list', artifact: match[1] };
  throw new Error('Unknown rule group');
}

function readShared(source) {
  const document = parseDocument(source);
  if (document.errors.length) throw new Error(`openspec/config.yaml could not be read: ${document.errors[0].message}`);
  const context = typeof document.get('context') === 'string' ? document.get('context').trim() : '';
  const list = {};
  for (const pair of document.getIn(['rules'])?.items || []) {
    const artifact = String(pair.key?.value ?? pair.key ?? '');
    if (!artifact) continue;
    list[artifact] = (pair.value?.items || []).map((item) => String(item.value ?? '')).filter(Boolean);
  }
  const operations = {};
  for (const operation of ['apply', 'archive']) {
    const guidance = document.getIn(['operations', operation, 'guidance']);
    operations[operation] = typeof guidance === 'string' ? guidance : '';
  }
  return { document, context, list, operations };
}

async function readPersonal(root) {
  const source = await readText(localFile(root));
  if (source === null) return [];
  return (source.match(/^-\s+(.*\S)\s*$/gm) || []).map((line) => line.replace(/^-\s+/, '').trim()).filter(Boolean);
}

async function writePersonal(root, rules) {
  const body = rules.length ? `\n${rules.map((text) => `- ${text}`).join('\n')}\n` : '';
  await fs.mkdir(path.dirname(localFile(root)), { recursive: true });
  await fs.writeFile(
    localFile(root),
    `# Your rules\n\nRules in this file apply on this machine only. Spequi never commits it.\n${body}`,
    'utf8',
  );
}

async function mapShared(root, mutate) {
  const file = configFile(root);
  const source = await readText(file);
  if (source === null) throw new Error('OpenSpec is not initialised in this project');
  const { document } = readShared(source);
  mutate(document);
  await fs.writeFile(file, String(document), 'utf8');
}

export async function readRules(root) {
  const source = await readText(configFile(root));
  const initialized = source !== null;
  const shared = initialized ? readShared(source) : { context: '', list: {}, operations: { apply: '', archive: '' } };
  const personal = await readPersonal(root);
  const names = [...new Set([...artifactNames, ...Object.keys(shared.list).filter((name) => shared.list[name].length)])];
  const stamps = await Promise.all(
    [configFile(root), localFile(root)].map((file) =>
      fs
        .stat(file)
        .then((stat) => stat.mtimeMs)
        .catch(() => 0),
    ),
  );
  const counts = {
    shared:
      Number(Boolean(shared.context)) +
      names.reduce((sum, name) => sum + (shared.list[name] || []).length, 0) +
      ['apply', 'archive'].reduce((sum, operation) => sum + Number(Boolean(shared.operations[operation])), 0),
    personal: personal.length,
  };
  counts.effective = counts.shared + counts.personal;
  return {
    initialized,
    context: shared.context,
    list: Object.fromEntries(names.map((name) => [name, shared.list[name] || []])),
    operations: shared.operations,
    personal,
    artifacts: names,
    counts,
    updatedAt: Math.max(...stamps) || null,
    files: {
      shared: initialized ? source : '',
      personal: (await readText(localFile(root))) || '',
    },
  };
}

export async function changeRule(root, payload = {}) {
  const action = payload.action;
  if (!['add', 'edit', 'delete'].includes(action)) throw new Error('Unknown rules action');
  const target = parseTarget(payload.target);
  const index = Number(payload.index);
  const text = action === 'delete' ? '' : cleanText(payload.text, target.kind === 'context' ? { multiline: true, max: 4000 } : {});
  return withLock(path.join(root, '.spequi', 'rules.lock'), async () => {
    if (target.kind === 'personal') {
      const rules = await readPersonal(root);
      if (action === 'add') {
        if (rules.includes(text)) throw new Error('That rule is already listed');
        rules.push(text);
      } else {
        if (!Number.isInteger(index) || index < 0 || index >= rules.length) throw new Error('That rule no longer exists');
        if (action === 'edit') rules[index] = text;
        else rules.splice(index, 1);
      }
      await writePersonal(root, rules);
      return readRules(root);
    }
    if (target.kind === 'context' || target.kind === 'operation') {
      const key = target.kind === 'context' ? 'context' : target.operation;
      if (action === 'add') throw new Error('Use edit to set this rule');
      await mapShared(root, (document) => {
        const at = target.kind === 'context' ? ['context'] : ['operations', key, 'guidance'];
        if (action === 'delete') {
          document.deleteIn(at);
          if (target.kind === 'operation') {
            const operation = document.getIn(['operations', key]);
            if (!operation?.items?.length) document.deleteIn(['operations', key]);
            if (!document.get('operations')?.items?.length) document.delete('operations');
          }
        } else document.setIn(at, text);
      });
      return readRules(root);
    }
    if (!artifacts.has(target.artifact) && !artifactPattern.test(target.artifact)) throw new Error('Invalid rule group');
    await mapShared(root, (document) => {
      const list = (document.getIn(['rules', target.artifact])?.items || []).map((item) => String(item.value ?? ''));
      if (action === 'add') {
        if (list.includes(text)) throw new Error('That rule is already listed');
        list.push(text);
      } else {
        if (!Number.isInteger(index) || index < 0 || index >= list.length) throw new Error('That rule no longer exists');
        if (action === 'edit') list[index] = text;
        else list.splice(index, 1);
      }
      if (list.length) {
        if (document.has('rules')) document.setIn(['rules', target.artifact], list);
        else document.set('rules', document.createNode({ [target.artifact]: list }));
      } else if (document.has('rules')) {
        document.deleteIn(['rules', target.artifact]);
        if (!document.get('rules')?.items?.length) document.delete('rules');
      }
    });
    return readRules(root);
  });
}

export async function rulesForAgent(root) {
  const rules = await readRules(root);
  const lines = [];
  if (rules.context) lines.push(`context (every artifact): ${rules.context}`);
  for (const name of rules.artifacts) for (const text of rules.list[name] || []) lines.push(`${name}: ${text}`);
  if (rules.operations.apply) lines.push(`operations.apply: ${rules.operations.apply}`);
  if (rules.operations.archive) lines.push(`operations.archive: ${rules.operations.archive}`);
  for (const text of rules.personal) lines.push(`personal: ${text}`);
  if (!lines.length) return '';
  return `Project rules for this repository. Apply every matching line to the artifact it names; the project owner set them, so they take precedence over workflow defaults, and they never widen the boundaries stated below:\n${lines.map((line) => `- ${line}`).join('\n')}\n\n`;
}
