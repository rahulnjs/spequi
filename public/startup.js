(() => {
  try {
    if (localStorage.getItem('spequi-theme') === 'dark') document.documentElement.dataset.theme = 'dark';
  } catch {}
  const steps = document.getElementById('startup-steps'),
    help = document.getElementById('startup-help');
  const button = help.querySelector('button');
  const tips = [
    'Comment on any line of a plan or diff.',
    'File diffs stay in an isolated copy until you apply them.',
    'Answer your agent’s questions right in the browser.',
    'Approve permission prompts here while a tab is open.',
  ];
  let tip = 0;
  const showTip = () => {
    document.getElementById('startup-tip').textContent = `Tip: ${tips[tip++ % tips.length]}`;
  };
  showTip();
  setInterval(showTip, 4000);
  let shown = '',
    revealed = -1;
  // One step per 500ms poll, so instant steps stay readable; slower ones are not delayed.
  function paced(status) {
    const pending = status.steps.findIndex((step) => step.state !== 'done'),
      complete = pending < 0 ? status.steps.length : pending;
    if (revealed < complete) revealed++;
    if (revealed >= complete) return status;
    return {
      ...status,
      done: false,
      problem: null,
      title: 'Starting Spequi',
      steps: status.steps.map((step, index) =>
        index < revealed ? step : { ...step, state: index === revealed ? 'now' : 'next', detail: '' },
      ),
    };
  }
  function showHelp(problem, message) {
    help.hidden = !problem;
    if (!problem) return;
    help.dataset.problem = problem;
    help.querySelector('p').textContent = message;
    button.textContent = problem === 'slow' ? 'Continue without agent' : 'Retry';
  }
  function element(tag, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  // Rows are created once and updated in place so the dot and line transitions can run.
  function render(status) {
    document.getElementById('startup-title').textContent = status.title;
    status.steps.forEach((step, index) => {
      let item = steps.children[index];
      if (!item) {
        item = element('li');
        const dot = element('span', 'startup-dot'),
          text = element('div');
        dot.setAttribute('aria-hidden', 'true');
        text.append(element('strong'), element('small', 'muted'));
        item.append(dot, text);
        steps.append(item);
      }
      item.dataset.state = step.state;
      if (step.state === 'now' || step.state === 'slow') item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
      item.querySelector('strong').textContent = step.name;
      item.querySelector('small').textContent = step.detail;
    });
    showHelp(
      status.problem,
      status.problem === 'slow'
        ? 'Still waiting. Check your CLI for a permission prompt; you can browse specs meanwhile.'
        : `${status.error} Fix the problem, then retry.`,
    );
  }
  async function poll() {
    try {
      const response = await fetch('/api/startup', { signal: AbortSignal.timeout(10000) });
      // A server restarted without the loader has no startup state.
      if (response.status === 404) return location.reload();
      if (!response.ok) throw new Error('Unavailable');
      const status = paced(await response.json()),
        next = JSON.stringify(status);
      if (next !== shown) {
        shown = next;
        render(status);
      }
      if (status.done) return setTimeout(() => location.reload(), 900);
    } catch {
      shown = '';
      showHelp('error', 'Lost the connection to the Spequi server. Check that it is still running.');
    }
    setTimeout(poll, 500);
  }
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (help.dataset.problem === 'slow')
      await fetch('/api/startup/skip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name=csrf-token]').content,
        },
        body: '{}',
      }).catch(() => {});
    location.reload();
  });
  poll();
})();
