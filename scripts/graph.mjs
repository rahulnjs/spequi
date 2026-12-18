#!/usr/bin/env node
// Dependency graph for Spequi's own runtime modules. No runtime dependencies:
// it must run before npm ci, so import parsing mirrors src/impact.mjs directly.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const root = path.resolve(option('root', process.cwd()));
const outDir = path.resolve(option('out', path.join(root, 'graph-out')));
const scopes = option('scope', 'src,bin,scripts')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const maxBytes = 512000;
const extensions = ['.js', '.mjs', '.cjs', '.ts'];
const isModule = (file) => extensions.includes(path.posix.extname(file).toLowerCase());
const nodeKey = (file) => file.replace(/\\/g, '/');
const clusterId = (cluster) => `#${cluster.id}`;

async function walk(root) {
  const files = [];
  async function visit(directory, prefix = '') {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        // Only descend into directories a scope actually names; otherwise a scope
        // like "bin" would pull in every sibling directory beneath the root.
        if (!scopes.some((scope) => scope === relative || scope.startsWith(`${relative}/`))) continue;
        await visit(path.join(directory, entry.name), relative);
      } else if (entry.isFile() && scopes.some((scope) => relative === scope || relative.startsWith(`${scope}/`))) files.push(relative);
    }
  }
  await visit(root);
  return files;
}

// Same token rules as src/impact.mjs: comments and string contents are not code.
const identifier = (token) => /^[$_\p{ID_Start}][$_\u200C\u200D\p{ID_Continue}]*$/u.test(token || '');
const tokens = (source) =>
  [
    ...source.matchAll(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[$_\p{ID_Start}][$_\u200C\u200D\p{ID_Continue}]*|[^\s]/gu,
    ),
  ]
    .map((match) => match[0])
    .filter((token) => !token.startsWith('//') && !token.startsWith('/*'));

function exportedNames(source) {
  const list = tokens(source),
    names = new Set();
  let wildcard = false;
  for (let at = 0; at < list.length; at++) {
    if (list[at] !== 'export') continue;
    let cursor = at + 1;
    if (list[cursor] === 'default') {
      names.add('default');
      continue;
    }
    if (list[cursor] === 'async') cursor++;
    if (list[cursor] === 'type' && list[cursor + 1] === '{') cursor++;
    if (list[cursor] === '{') {
      let name = null;
      for (cursor++; cursor < list.length && list[cursor] !== '}'; cursor++) {
        if (list[cursor] === ',') {
          if (name) names.add(name);
          name = null;
        } else if (list[cursor] === 'as') name = list[++cursor];
        else if (!name && identifier(list[cursor]) && list[cursor] !== 'type') name = list[cursor];
      }
      if (name) names.add(name);
    } else if (list[cursor] === '*') {
      if (list[cursor + 1] === 'as') names.add(list[cursor + 2]);
      else wildcard = true;
    } else if (['function', 'class', 'const', 'let', 'var', 'interface', 'type', 'enum'].includes(list[cursor])) {
      if (list[cursor + 1] === '*') cursor++;
      if (identifier(list[cursor + 1])) names.add(list[cursor + 1]);
    }
  }
  return { names: [...names].sort(), wildcard };
}

function references(source) {
  const list = tokens(source),
    refs = [];
  const string = (token) => (token && /^['"]/.test(token) ? token.slice(1, -1) : null);
  for (let at = 0; at < list.length; at++) {
    if (list[at] === 'import' && string(list[at + 1])) refs.push(string(list[at + 1]));
    if (list[at] === 'from' && string(list[at + 1])) refs.push(string(list[at + 1]));
    if (['import', 'require'].includes(list[at]) && list[at + 1] === '(' && string(list[at + 2])) refs.push(string(list[at + 2]));
  }
  return [...new Set(refs)];
}

// Only relative module specifiers resolve; bare and node: imports are external.
function resolve(file, reference, known) {
  if (!reference.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), reference.split(/[?#]/)[0]));
  if (base.startsWith('../')) return undefined;
  for (const candidate of [
    base,
    ...extensions.map((extension) => base + extension),
    ...extensions.map((extension) => `${base}/index${extension}`),
  ])
    if (known.has(candidate)) return candidate;
  return undefined;
}

// One-level Louvain: maximise modularity by repeatedly moving a single node to
// the community giving the best gain. Each node starts alone, so clusters follow
// the imports rather than the directory layout.
function louvain({ nodes, edges }) {
  const adjacency = new Map(nodes.map((id) => [id, new Map()]));
  const add = (a, b, weight) => {
    if (!adjacency.has(a) || !adjacency.has(b) || a === b) return;
    adjacency.get(a).set(b, (adjacency.get(a).get(b) || 0) + weight);
    adjacency.get(b).set(a, (adjacency.get(b).get(a) || 0) + weight);
  };
  for (const edge of edges) add(edge.from, edge.to, edge.weight ?? 1);
  const degree = new Map(nodes.map((id) => [id, [...adjacency.get(id).values()].reduce((sum, weight) => sum + weight, 0)]));
  const total = [...degree.values()].reduce((sum, value) => sum + value, 0);
  if (!total) return nodes.length ? [{ id: 'all', members: [...nodes].sort() }] : [];
  const groups = new Map(nodes.map((id) => [id, id]));
  // Σtot scales each community's degree share: high for big groups, so a node
  // only joins one when the internal links actually justify it.
  const sigma = new Map(nodes.map((id) => [id, degree.get(id)]));
  const order = [...nodes];
  let moved = true;
  for (let pass = 0; moved && pass < 40; pass++) {
    moved = false;
    for (const id of order) {
      const own = groups.get(id),
        links = adjacency.get(id);
      const internal = new Map();
      for (const [neighbour, weight] of links)
        if (groups.get(neighbour) !== own) internal.set(groups.get(neighbour), (internal.get(groups.get(neighbour)) || 0) + weight);
      const ki = degree.get(id),
        gain = (group) => (internal.get(group) || 0) / total - (ki * sigma.get(group)) / (2 * total * total);
      let best = own,
        bestGain = gain(own);
      for (const group of internal.keys())
        if (gain(group) > bestGain + 1e-12) {
          best = group;
          bestGain = gain(group);
        }
      if (best === own) continue;
      sigma.set(own, sigma.get(own) - ki);
      sigma.set(best, (sigma.get(best) || 0) + ki);
      groups.set(id, best);
      moved = true;
    }
  }
  const byGroup = new Map();
  for (const [id, group] of groups) {
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(id);
  }
  return [...byGroup.values()]
    .map((members) => {
      const sorted = members.sort();
      return { id: path.posix.dirname(sorted[0]) || '(root)', members: sorted };
    })
    .sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id));
}

function cycles(graph) {
  const index = new Map(),
    low = new Map(),
    onStack = new Set(),
    stack = [],
    found = [];
  let counter = 0;
  const visit = (vertex) => {
    index.set(vertex, counter);
    low.set(vertex, counter);
    counter++;
    stack.push(vertex);
    onStack.add(vertex);
    for (const next of graph.get(vertex) || []) {
      if (!index.has(next)) {
        visit(next);
        low.set(vertex, Math.min(low.get(vertex), low.get(next)));
      } else if (onStack.has(next)) low.set(vertex, Math.min(low.get(vertex), index.get(next)));
    }
    if (low.get(vertex) === index.get(vertex)) {
      const component = [];
      let item;
      do {
        item = stack.pop();
        onStack.delete(item);
        component.push(item);
      } while (item !== vertex);
      if (component.length > 1) found.push(component.sort());
    }
  };
  for (const vertex of graph.keys()) if (!index.has(vertex)) visit(vertex);
  return found.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

async function analyse() {
  const files = (await walk(root)).filter(isModule).map(nodeKey);
  const known = new Set(files);
  const nodes = new Map(),
    edges = [],
    unresolved = [],
    skipped = [];
  for (const file of files) {
    const absolute = path.join(root, file);
    const stat = await fs.stat(absolute);
    if (stat.size > maxBytes) {
      skipped.push(file);
      continue;
    }
    const source = await fs.readFile(absolute, 'utf8');
    const exports = exportedNames(source);
    const dependencies = new Set();
    for (const reference of references(source)) {
      const target = resolve(file, reference, known);
      if (target === undefined) unresolved.push({ file, reference });
      else if (target && target !== file) dependencies.add(target);
    }
    nodes.set(file, {
      file,
      module: path.posix.dirname(file),
      bytes: stat.size,
      lines: source.split(/\r?\n/).length,
      exports,
      dependencies: [...dependencies].sort(),
    });
  }
  for (const node of nodes.values())
    for (const target of node.dependencies) edges.push({ from: node.file, to: target, kind: 'import', weight: 1 });
  const importers = new Map([...nodes.keys()].map((file) => [file, new Set()]));
  for (const edge of edges) importers.get(edge.to).add(edge.from);
  const clusters = louvain({ nodes: [...nodes.keys()], edges }).map((cluster) => {
    // Name a community after the directory most of its members live in.
    const tally = new Map();
    for (const member of cluster.members) {
      const module = path.posix.dirname(member);
      tally.set(module, (tally.get(module) || 0) + 1);
    }
    return { ...cluster, module: [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] };
  });
  const clusterOf = new Map();
  clusters.forEach((cluster, position) => cluster.members.forEach((member) => clusterOf.set(member, position)));
  const weight = (node) => node.dependencies.length + importers.get(node.file).size;
  const godNodes = [...nodes.values()]
    .sort((a, b) => weight(b) - weight(a) || a.file.localeCompare(b.file))
    .slice(0, 12)
    .map((node) => ({
      file: node.file,
      imports: node.dependencies.length,
      importers: importers.get(node.file).size,
      exports: node.exports.names.length,
      cluster: clusterOf.get(node.file),
      module: node.module,
    }));
  const graph = new Map([...nodes.keys()].map((file) => [file, nodes.get(file).dependencies]));
  const cyclesFound = cycles(graph);
  const bidirectional = [...graph].flatMap(([from, targets]) =>
    targets.filter((to) => graph.get(to)?.includes(from) && from < to).map((to) => [from, to]),
  );
  const orphans = [...nodes.keys()].filter((file) => importers.get(file).size === 0 && file !== bestEntry([...nodes.values()]));
  const busiest = [...nodes.values()].sort((a, b) => importers.get(b.file).size - importers.get(a.file).size)[0];
  return {
    generatedAt: new Date().toISOString(),
    root,
    scopes,
    totals: {
      files: nodes.size,
      edges: edges.length,
      clusters: clusters.length,
      cycles: cyclesFound.length,
      unresolved: unresolved.length,
      skipped: skipped.length,
    },
    nodes: [...nodes.values()].map((node) => ({
      ...node,
      importers: [...importers.get(node.file)].sort(),
      cluster: clusterOf.get(node.file),
    })),
    edges,
    clusters: clusters.map((cluster) => ({ id: cluster.id, module: cluster.module, members: cluster.members })),
    godNodes,
    cycles: cyclesFound,
    bidirectional: bidirectional.sort((a, b) => a[0].localeCompare(b[0])),
    orphans: orphans.sort(),
    hub: busiest?.file || '',
    unresolved,
    skipped,
  };
}

function bestEntry(nodes) {
  const set = new Set(nodes.map((node) => node.file));
  const imported = new Set(nodes.flatMap((node) => node.dependencies));
  const entries = nodes
    .filter((node) => !imported.has(node.file) && set.has(node.file))
    .sort((a, b) => b.dependencies.length - a.dependencies.length);
  return entries[0]?.file || nodes[0]?.file || '';
}

function report(graph) {
  const { totals } = graph;
  const cell = (value) => String(value ?? '');
  const rows = [
    '',
    '# Spequi dependency graph',
    '',
    `Generated ${graph.generatedAt} from \`${graph.scopes.join(', ')}\`.`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Modules | ${totals.files} |`,
    `| Import edges | ${totals.edges} |`,
    `| Clusters | ${totals.clusters} |`,
    `| Import cycles | ${totals.cycles} |`,
    `| Unresolved imports | ${totals.unresolved} |`,
    '',
    '## Hub modules',
    '',
    'Highest combined import/imported degree. Changes here reach the most files, so review them the most carefully.',
    '',
    '| Module | Imports | Imported by | Exports | Cluster |',
    '| --- | --- | --- | --- | --- |',
    ...graph.godNodes.map(
      (node) =>
        `| \`${cell(node.file)}\` | ${node.imports} | ${node.importers} | ${node.exports} | ${clusterId(graph.clusters[node.cluster] || { id: node.cluster })} |`,
    ),
    '',
    '## Clusters',
    '',
    'Clusters group modules that import each other more than the rest of the graph. The name is the directory most members share. Small clusters of one or two modules are not meaningful groupings.',
    '',
    ...graph.clusters
      .filter((cluster) => cluster.members.length > 1)
      .map(
        (cluster) =>
          `- **${cluster.module}** ${clusterId(cluster)} (${cluster.members.length}): ${cluster.members.map((member) => `\`${nodeKey(member).split('/').pop()}\``).join(', ')}`,
      ),
    ...(graph.clusters.some((cluster) => cluster.members.length === 1)
      ? [
          '',
          `Ungrouped: ${graph.clusters
            .filter((cluster) => cluster.members.length === 1)
            .map((cluster) => `\`${cluster.members[0]}\``)
            .join(', ')}`,
        ]
      : []),
    '',
    graph.cycles.length
      ? '## Import cycles\n\nImport cycles make refactors and impact analysis harder to reason about.\n\n' +
        graph.cycles.map((group) => `- ${group.map((file) => `\`${file}\``).join(' → ')}`).join('\n')
      : '## Import cycles\n\nNone found.',
    '',
    graph.bidirectional.length
      ? '## Bidirectional imports\n\nPairs that import each other directly.\n\n' +
        graph.bidirectional.map(([a, b]) => `- \`${a}\` ⇄ \`${b}\``).join('\n')
      : '## Bidirectional imports\n\nNone found.',
    '',
    graph.orphans.length
      ? '## Unreferenced modules\n\nNo other scanned module imports these. Scripts and CLIs are expected here; anything else is worth a look.\n\n' +
        graph.orphans.map((file) => `- \`${file}\``).join('\n')
      : '## Unreferenced modules\n\nNone found.',
    '',
    graph.unresolved.length
      ? '## Unresolved relative imports\n\n' + graph.unresolved.map((item) => `- \`${item.file}\` → \`${item.reference}\``).join('\n')
      : '## Unresolved relative imports\n\nNone found.',
    '',
    '## How to read this',
    '',
    'Edges are static ES-module imports. The token rules mirror the in-app impact scanner in `src/impact.mjs`, but this tool is dependency-free so it runs before `npm ci`. Dynamic references, aliases, conditional requires and code inside strings are outside this scan. Generate the interactive view with `npm run graph` and open `graph-out/graph.html`.',
    '',
  ];
  return rows.join('\n');
}

const html = (
  graph,
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Spequi dependency graph</title><style>:root{color-scheme:light dark;--bg:#f7f8fb;--fg:#1b2333;--muted:#5a6478;--line:#c8cfdb;--accent:#3f62b5;--panel:#fff}@media (prefers-color-scheme:dark){:root{--bg:#12151c;--fg:#e7eaf1;--muted:#9aa4b8;--line:#2b3241;--accent:#8fb0ff;--panel:#1a1f29}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.45 ui-sans-serif,system-ui,sans-serif;height:100vh;display:grid;grid-template-rows:auto 1fr}header{display:flex;gap:12px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);flex-wrap:wrap}header strong{color:var(--accent)}header input,header select{background:var(--panel);color:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 8px;font:inherit}header .stat{color:var(--muted)}main{display:grid;grid-template-columns:1fr 320px;min-height:0}svg{width:100%;height:100%;display:block;cursor:grab}svg.drag{cursor:grabbing}aside{overflow:auto;border-left:1px solid var(--line);background:var(--panel);padding:12px}h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:16px 0 6px}aside h2:first-child{margin-top:0}ul{margin:0;padding-left:16px}li{margin:2px 0;word-break:break-word}code{font:12px ui-monospace,monospace}.edge{stroke:var(--line);fill:none}.edge.back{stroke:#d9534f;stroke-dasharray:3 3}.node circle{fill:var(--panel);stroke:var(--accent);stroke-width:1.4;cursor:pointer}.node text{fill:var(--fg);pointer-events:none}.node.dim, .edge.dim{opacity:.12}.node.sel circle{stroke:#e0a030;stroke-width:3}button{background:var(--panel);color:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 9px;font:inherit;cursor:pointer}button:hover{border-color:var(--accent)}@media (max-width:800px){main{grid-template-columns:1fr}aside{display:none}}</style></head><body><header><strong>Spequi graph</strong><input id="search" placeholder="Filter modules…" aria-label="Filter modules"><select id="cluster" aria-label="Highlight cluster"><option value="">All clusters</option></select><span class="stat" id="stats"></span><button id="reset" type="button">Reset view</button><button id="relayout" type="button">Re-layout</button></header><main><svg id="canvas" role="img" aria-label="Dependency graph"></svg><aside id="details"><h2>Select a module</h2><p>Click a node to inspect its imports, importers and cluster.</p><h2>Legend</h2><ul><li><code>solid</code> import edge</li><li><code style="color:#d9534f">dashed</code> mutual import</li><li>Colour groups are clusters</li></ul></aside></main><script>const graph=${JSON.stringify({ nodes: graph.nodes.map(({ file, dependencies, importers, cluster, lines, bytes }) => ({ file, dependencies, importers, cluster, lines, bytes })), edges: graph.edges, clusters: graph.clusters, bidirectional: graph.bidirectional }).replace(/</g, '\\u003c')};
${String(viewer)}</script></body></html>`;

function viewer() {
  const svg = document.getElementById('canvas'),
    NS = 'http://www.w3.org/2000/svg';
  const colours = ['#3f62b5', '#c8553d', '#2a9d8f', '#b58900', '#7e57c2', '#5f8f3e', '#d06ba2', '#4b8fb8', '#a1662f', '#6d7684'];
  const width = () => svg.clientWidth || 900,
    height = () => svg.clientHeight || 600;
  const index = new Map(graph.nodes.map((node) => [node.file, node]));
  const nodes = graph.nodes.map((node) => ({
    ...node,
    x: width() / 2 + (Math.random() - 0.5) * width() * 0.6,
    y: height() / 2 + (Math.random() - 0.5) * height() * 0.6,
    vx: 0,
    vy: 0,
    fixed: false,
  }));
  const byFile = new Map(nodes.map((node) => [node.file, node]));
  const edges = graph.edges
    .filter((edge) => byFile.has(edge.from) && byFile.has(edge.to))
    .map((edge) => ({
      ...edge,
      mutual: graph.bidirectional.some(([a, b]) => (a === edge.from && b === edge.to) || (a === edge.to && b === edge.from)),
    }));
  const radius = (node) => 4 + Math.min(10, Math.sqrt(node.importers.length + node.dependencies.length) * 2.2);
  const layer = document.createElementNS(NS, 'g'),
    links = document.createElementNS(NS, 'g'),
    dots = document.createElementNS(NS, 'g');
  layer.append(links, dots);
  svg.append(layer);
  for (const edge of edges) {
    edge.el = document.createElementNS(NS, 'line');
    edge.el.setAttribute('class', 'edge' + (edge.mutual ? ' back' : ''));
    edge.el.setAttribute('stroke-width', edge.mutual ? 1.4 : 0.8);
    links.append(edge.el);
  }
  const view = { x: 0, y: 0, k: 1 };
  for (const node of nodes) {
    const group = document.createElementNS(NS, 'g');
    group.setAttribute('class', 'node');
    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('r', radius(node));
    circle.setAttribute('fill', colours[node.cluster % colours.length] + '33');
    circle.setAttribute('stroke', colours[node.cluster % colours.length]);
    const label = document.createElementNS(NS, 'text');
    label.textContent = node.file.split('/').pop();
    label.setAttribute('font-size', '9');
    label.setAttribute('dx', radius(node) + 3);
    label.setAttribute('dy', '3');
    group.append(circle, label);
    group.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      drag = { node, offset: { x: node.x, y: node.y }, moved: false };
      svg.setPointerCapture(event.pointerId);
    });
    node.group = group;
    dots.append(group);
  }
  let drag = null,
    pan = null,
    selected = null;
  const select = (node) => {
    selected = node;
    for (const item of nodes) item.group.classList.toggle('sel', item === node);
    const neighbours = new Set(node ? [node.file, ...node.dependencies, ...node.importers] : []);
    for (const item of nodes) item.group.classList.toggle('dim', Boolean(node) && !neighbours.has(item.file));
    for (const edge of edges) edge.el.classList.toggle('dim', Boolean(node) && edge.from !== node.file && edge.to !== node.file);
    render();
  };
  const render = () => {
    if (!selected) {
      document.getElementById('details').innerHTML =
        '<h2>Select a module</h2><p>Click a node to inspect its imports, importers and cluster.</p><h2>Legend</h2><ul><li><code>solid</code> import edge</li><li><code style="color:#d9534f">dashed</code> mutual import</li><li>Colour groups are clusters</li></ul>';
      return;
    }
    const list = (items) =>
      items.length
        ? '<ul>' +
          items
            .map((file) => '<li><code>' + file.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]) + '</code></li>')
            .join('') +
          '</ul>'
        : '<p>None</p>';
    document.getElementById('details').innerHTML =
      '<h2>' +
      selected.file +
      '</h2><p>' +
      selected.lines +
      ' lines · ' +
      selected.bytes +
      ' bytes · cluster ' +
      selected.cluster +
      '</p><h2>Imports (' +
      selected.dependencies.length +
      ')</h2>' +
      list(selected.dependencies) +
      '<h2>Imported by (' +
      selected.importers.length +
      ')</h2>' +
      list(selected.importers);
  };
  const tick = () => {
    for (let step = 0; step < 2; step++) {
      for (const a of nodes) {
        a.vx *= 0.82;
        a.vy *= 0.82;
      }
      for (let i = 0; i < nodes.length; i++)
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i],
            b = nodes[j],
            dx = b.x - a.x || 0.01,
            dy = b.y - a.y || 0.01,
            distance = Math.hypot(dx, dy) || 1,
            force = Math.min(140, 2600 / (distance * distance));
          const fx = (dx / distance) * force,
            fy = (dy / distance) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      for (const edge of edges) {
        const a = byFile.get(edge.from),
          b = byFile.get(edge.to),
          dx = b.x - a.x,
          dy = b.y - a.y,
          distance = Math.hypot(dx, dy) || 1,
          force = (distance - 70) * 0.012;
        const fx = (dx / distance) * force,
          fy = (dy / distance) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
      for (const node of nodes) {
        node.vx += (width() / 2 - node.x) * 0.002;
        node.vy += (height() / 2 - node.y) * 0.002;
        if (node.fixed) continue;
        node.x += node.vx;
        node.y += node.vy;
      }
    }
    for (const node of nodes) {
      node.group.setAttribute('transform', 'translate(' + node.x.toFixed(1) + ',' + node.y.toFixed(1) + ')');
    }
    for (const edge of edges) {
      const a = byFile.get(edge.from),
        b = byFile.get(edge.to);
      edge.el.setAttribute('x1', a.x);
      edge.el.setAttribute('y1', a.y);
      edge.el.setAttribute('x2', b.x);
      edge.el.setAttribute('y2', b.y);
    }
    layer.setAttribute('transform', 'translate(' + view.x + ',' + view.y + ') scale(' + view.k + ')');
    requestAnimationFrame(tick);
  };
  svg.addEventListener('pointerdown', (event) => {
    pan = { x: event.clientX, y: event.clientY, ox: view.x, oy: view.y };
    svg.classList.add('drag');
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener('pointermove', (event) => {
    if (drag) {
      drag.moved = drag.moved || Math.hypot(event.movementX, event.movementY) > 1;
      const point = toGraph(event);
      drag.node.x = point.x;
      drag.node.y = point.y;
      drag.node.vx = drag.node.vy = 0;
    } else if (pan) {
      view.x = pan.ox + event.clientX - pan.x;
      view.y = pan.oy + event.clientY - pan.y;
    }
  });
  const toGraph = (event) => {
    const box = svg.getBoundingClientRect(),
      base = layer.getCTM();
    const point = svg.createSVGPoint();
    point.x = event.clientX - box.left;
    point.y = event.clientY - box.top;
    return point.matrixTransform(base.inverse());
  };
  svg.addEventListener('pointerup', (event) => {
    if (drag && !drag.moved) select(drag.node);
    else if (!drag && pan && Math.hypot(event.clientX - pan.x, event.clientY - pan.y) > 3) select(null);
    drag = null;
    pan = null;
    svg.classList.remove('drag');
  });
  svg.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const box = svg.getBoundingClientRect(),
        mx = event.clientX - box.left,
        my = event.clientY - box.top,
        factor = event.deltaY < 0 ? 1.12 : 0.89;
      view.x = mx - (mx - view.x) * factor;
      view.y = my - (my - view.y) * factor;
      view.k = Math.min(4, Math.max(0.15, view.k * factor));
    },
    { passive: false },
  );
  const filter = () => {
    const query = document.getElementById('search').value.trim().toLowerCase(),
      cluster = document.getElementById('cluster').value;
    for (const node of nodes) {
      const match = (!query || node.file.toLowerCase().includes(query)) && (cluster === '' || String(node.cluster) === cluster);
      node.group.style.display = match ? '' : 'none';
    }
    for (const edge of edges) {
      const a = byFile.get(edge.from),
        b = byFile.get(edge.to),
        match = a.group.style.display !== 'none' && b.group.style.display !== 'none';
      edge.el.style.display = match ? '' : 'none';
    }
  };
  document.getElementById('search').addEventListener('input', filter);
  document.getElementById('cluster').addEventListener('change', filter);
  document.getElementById('reset').addEventListener('click', () => {
    select(null);
    view.x = 0;
    view.y = 0;
    view.k = 1;
    filter();
  });
  document.getElementById('relayout').addEventListener('click', () => {
    for (const node of nodes) {
      node.x = width() / 2 + (Math.random() - 0.5) * width() * 0.6;
      node.y = height() / 2 + (Math.random() - 0.5) * height() * 0.6;
      node.vx = node.vy = 0;
    }
  });
  for (const cluster of graph.clusters) {
    const option = document.createElement('option');
    option.value = String(graph.clusters.indexOf(cluster));
    option.textContent = cluster.module + ' (' + cluster.members.length + ')';
    document.getElementById('cluster').append(option);
  }
  document.getElementById('stats').textContent =
    nodes.length + ' modules · ' + edges.length + ' imports · ' + graph.clusters.length + ' clusters';
  tick();
}

const graph = await analyse();
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'graph.json'), JSON.stringify(graph, null, 2) + '\n');
await fs.writeFile(path.join(outDir, 'GRAPH_REPORT.md'), report(graph));
await fs.writeFile(path.join(outDir, 'graph.html'), html(graph));
if (!args.includes('--quiet'))
  process.stdout.write(
    `spequi graph: ${graph.totals.files} modules, ${graph.totals.edges} imports, ${graph.totals.cycles} cycles → ${path.relative(root, outDir) || outDir}\n`,
  );
