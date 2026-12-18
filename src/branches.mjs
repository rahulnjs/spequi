import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readJSON, writeJSON, runtime, withLock } from './files.mjs';

const run = promisify(execFile);
// Spawning git costs most of a page render on Windows, and the branch only changes through
// checkoutChangeBranch below, which clears this entry.
const branchMemo = new Map();
export async function validateBranch(root, branch) {
  if (typeof branch !== 'string' || branch.length > 200) throw new Error('Use a Git branch name under 200 characters.');
  branch = branch.trim();
  if (branch && (branch.startsWith('-') || branch.includes('@{') || /\s/.test(branch))) throw new Error('Enter a valid Git branch name.');
  if (branch)
    await run('git', ['check-ref-format', '--branch', branch], { cwd: root, timeout: 5000 }).catch(() => {
      throw new Error('Enter a valid Git branch name.');
    });
  return branch;
}
export async function currentBranch(root) {
  const memo = branchMemo.get(root);
  if (memo && Date.now() - memo.at < 60000) return memo.value;
  const branch = await run('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: root, timeout: 5000 }).then(
    (result) => result.stdout.trim(),
    () => '',
  );
  const value =
    branch ||
    (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, timeout: 5000 }).then(
      (result) => result.stdout.trim(),
      () => '',
    ));
  branchMemo.set(root, { value, at: Date.now() });
  return value;
}
export async function changeBranch(root, change) {
  const branches = await readJSON(runtime(root, 'change-branches.json'));
  const saved = branches && Object.hasOwn(branches, change) ? branches[change] : null;
  return typeof saved === 'string' ? saved : saved?.name || '';
}
async function branchState(root, branch) {
  const current = await run('git', ['branch', '--show-current'], { cwd: root, timeout: 5000 });
  const exists = await run('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root, timeout: 5000 }).then(
    () => true,
    (error) => {
      if (error.code === 1) return false;
      throw error;
    },
  );
  return { current: current.stdout.trim() === branch, exists };
}
export async function confirmChangeBranch(root, change, branch, confirmed = false) {
  if (!branch) return false;
  const saved = (await readJSON(runtime(root, 'change-branches.json')))?.[change];
  if (confirmed === true || (saved?.name === branch && saved.reuseConfirmed === true)) return true;
  const state = await branchState(root, branch);
  if (state.exists && !state.current)
    throw Object.assign(new Error(`Branch “${branch}” already exists. Switch to and reuse it for this change?`), {
      code: 'branch_confirmation_required',
    });
  return state.current;
}
export async function saveChangeBranch(root, change, branch, reuseConfirmed = false) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(change || '')) throw new Error('Select an active change.');
  branch = await validateBranch(root, branch);
  await withLock(runtime(root, 'branches.lock'), async () => {
    const branches = (await readJSON(runtime(root, 'change-branches.json'))) || {};
    if (branch) branches[change] = { name: branch, reuseConfirmed };
    else delete branches[change];
    await writeJSON(runtime(root, 'change-branches.json'), branches);
  });
  return branch;
}
export async function checkoutChangeBranch(root, branch, reuseConfirmed = false) {
  if (!branch) return;
  await validateBranch(root, branch);
  try {
    const { current, exists } = await branchState(root, branch);
    if (current) return;
    if (exists && !reuseConfirmed) throw new Error('This branch now exists. Confirm reuse in Workflow before retrying.');
    await run('git', exists ? ['switch', branch] : ['switch', '-c', branch], { cwd: root, timeout: 10000 });
    branchMemo.delete(root);
  } catch (error) {
    throw new Error(
      `Could not switch to branch ${branch}. Resolve local changes or Git state in your CLI and retry. ${String(
        error.stderr || error.message,
      )
        .trim()
        .slice(0, 1000)}`,
    );
  }
}
export async function branchPalette(root) {
  try {
    const [current, list, status] = await Promise.all([
      currentBranch(root),
      run(
        'git',
        ['for-each-ref', '--count=10', '--sort=-committerdate', '--format=%(refname:short)%00%(committerdate:relative)', 'refs/heads'],
        { cwd: root, timeout: 10000 },
      ),
      run('git', ['status', '--porcelain'], { cwd: root, timeout: 10000 }).then(
        (result) => result.stdout.split('\n').filter((line) => line.trim()).length,
        () => 0,
      ),
    ]);
    const branches = list.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name, relative] = line.split('\0');
        return { name, relative: relative || '' };
      });
    // Branches sharing a commit date arrive in refname order; the checked-out one reads first.
    branches.sort((a, b) => (b.name === current) - (a.name === current));
    return { current, dirty: status, branches };
  } catch {
    return { unavailable: 'Git is unavailable in this project.', current: '', dirty: 0, branches: [] };
  }
}
export async function switchBranch(root, branch) {
  branch = await validateBranch(root, branch);
  if (!branch) throw new Error('Choose a branch to switch to.');
  const current = await currentBranch(root);
  if (current === branch) return { branch, created: false, unchanged: true };
  const exists = await run('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root, timeout: 5000 }).then(
    () => true,
    () => false,
  );
  try {
    await run('git', exists ? ['switch', branch] : ['switch', '-c', branch], { cwd: root, timeout: 30000 });
  } catch (error) {
    throw new Error(
      `Could not switch to branch ${branch}. ${String(error.stderr || error.message)
        .replace(/(?:https?|ssh):\/\/\S+/g, '[remote]')
        .trim()
        .split('\n')
        .filter(Boolean)
        .slice(-2)
        .join(' ')
        .slice(0, 400)}`,
    );
  }
  branchMemo.delete(root);
  return { branch, created: !exists };
}
