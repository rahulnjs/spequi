(() => {
  // A count in the tab title shows that something is waiting while you work elsewhere.
  let waiting = 0;
  function badge() {
    if (typeof document.title !== 'string') return;
    const title = document.title.replace(/^\(\d+\) /, '');
    document.title = waiting ? `(${waiting}) ${title}` : title;
  }
  document.addEventListener('agent-status', (event) => {
    const agent = event.detail;
    waiting =
      (agent?.approval?.waiting || (agent?.approval?.status === 'terminal' ? 1 : 0)) +
      (agent?.queue?.active?.status === 'awaiting-input' ? 1 : 0);
    badge();
  });
  document.addEventListener('htmx:afterSwap', badge);
})();
