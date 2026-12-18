import { inventory } from './specs.mjs';
import { localReadiness } from './openspec-cli.mjs';

// Browsing never waits for a CLI process. Mutating actions still use fresh localReadiness.
export function createWorkspaceState(root, { check = localReadiness, git = null, changed = () => {} } = {}) {
  let tree,
    treeAt = 0,
    generation = 0,
    running = false,
    gitRunning = false,
    closed = false;
  const entries = new Map(),
    queue = new Set(),
    abort = new AbortController();
  const gits = new Map(),
    gitQueue = new Map();
  async function data() {
    if (tree && Date.now() - treeAt > 5000) tree = null;
    if (!tree) {
      const current = generation;
      const promise = inventory(root);
      tree = promise;
      treeAt = Date.now();
      promise.then(
        () => {
          if (tree === promise && current !== generation) tree = null;
        },
        () => {
          if (tree === promise) tree = null;
        },
      );
    }
    return tree;
  }
  async function drain() {
    if (running || closed) return;
    running = true;
    try {
      while (queue.size && !closed) {
        const change = [...queue].at(-1);
        queue.delete(change);
        const entry = entries.get(change);
        if (!entry) continue;
        try {
          entry.value = await check(root, change, { signal: abort.signal });
        } catch (error) {
          entry.error = error.message;
        }
        entry.pending = false;
        if (entries.get(change) === entry && !closed) changed(change, entry.value);
      }
    } finally {
      running = false;
    }
  }
  // The Git snapshot costs a second of spawns on Windows, so a page renders the last one and
  // refreshes on its own when a fresh read differs.
  async function drainGit() {
    if (gitRunning || closed || !git) return;
    gitRunning = true;
    try {
      while (gitQueue.size && !closed) {
        const [change, selected] = [...gitQueue].at(-1);
        gitQueue.delete(change);
        const entry = gits.get(change);
        if (!entry) continue;
        let value = null;
        try {
          value = await git(selected);
        } catch {
          value = null;
        }
        if (gits.get(change) !== entry) continue;
        entry.value = value;
        if (value && JSON.stringify(value) !== entry.shown && !closed) changed(change, null);
      }
    } finally {
      gitRunning = false;
    }
  }
  function readiness(change) {
    let entry = entries.get(change);
    if (!entry) {
      entry = { pending: true };
      entries.set(change, entry);
      queue.add(change);
      void drain();
    }
    if (entry.error) throw new Error(entry.error);
    return entry.value || null;
  }
  function gitInfo(change, selected) {
    if (!git || !change || !selected) return null;
    let entry = gits.get(change);
    if (!entry) {
      entry = {};
      gits.set(change, entry);
    }
    entry.shown = entry.value === undefined ? null : JSON.stringify(entry.value);
    if (!gitQueue.has(change)) {
      gitQueue.set(change, selected);
      void drainGit();
    }
    return entry.value || null;
  }
  function invalidate(change) {
    tree = null;
    generation++;
    if (change) {
      entries.delete(change);
      gits.delete(change);
    } else {
      entries.clear();
      gits.clear();
    }
  }
  function seed(change, value) {
    if (change && value) entries.set(change, { value, pending: false });
  }
  return {
    data,
    readiness,
    gitInfo,
    invalidate,
    seed,
    close() {
      closed = true;
      queue.clear();
      gitQueue.clear();
      abort.abort();
    },
    _readinessCheck: check,
  };
}
