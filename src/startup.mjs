import path from 'node:path';
import { spawn } from 'node:child_process';
import { runtime, readJSON } from './files.mjs';

export function openBrowser(url) {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  // The URL is printed too, so a missing opener is not an error.
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}

// Progress behind the full-page loader. Once done it stays done until the server restarts.
export function createStartup(root, { origin, load, slowMs = 15000 }) {
  const startedAt = Date.now();
  let specs,
    specsAt,
    error,
    reading,
    done = false;
  function read() {
    if (specs || reading) return;
    error = null;
    reading = load()
      .then(
        (data) => {
          specs = data;
          specsAt = Date.now();
        },
        (failure) => {
          error = failure.message;
        },
      )
      .finally(() => {
        reading = null;
      });
  }
  async function status() {
    const agent = await readJSON(runtime(root, 'agent.json'));
    const attached = agent?.at >= startedAt,
      ready = attached && agent.lastPollAt >= startedAt;
    if (specs && ready) done = true;
    const count = (items, word) => `${items.length} ${word}${items.length === 1 ? '' : 's'}`;
    const steps = [
      { name: 'Server started', detail: new URL(origin).host, complete: true },
      { name: 'Project initialized', detail: path.basename(root), complete: true },
      {
        name: 'Specs read',
        detail: specs ? `${count(specs.changes, 'change')}, ${count(specs.specs, 'specification')}` : '',
        complete: Boolean(specs),
      },
      { name: 'Agent attached', detail: attached ? agent.agent : '', complete: attached },
      { name: 'Agent ready', detail: '', complete: ready },
    ];
    const current = steps.findIndex((step) => !step.complete);
    const problem = error ? 'error' : specs && !ready && Date.now() - specsAt > slowMs ? 'slow' : null;
    return {
      done,
      problem,
      error,
      title: done
        ? 'Opening your workspace'
        : problem === 'error'
          ? 'Spequi couldn’t finish starting'
          : problem === 'slow'
            ? 'Waiting for your agent'
            : 'Starting Spequi',
      steps: steps.map(({ complete, ...step }, index) => ({
        ...step,
        state: complete ? 'done' : index === current ? (error ? 'fail' : problem || 'now') : 'next',
      })),
    };
  }
  return {
    read,
    status,
    skip() {
      done = true;
    },
    async finished() {
      if (!done) {
        read();
        await status();
      }
      return done;
    },
  };
}

const logo =
  '<svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 7 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5"/></svg>';
// The page reads as a short spec that checks itself off; only the dots and connecting line move.
const styles = `body{display:flex;flex-direction:column;height:100dvh;background:var(--surface)}
.topbar{flex:none;justify-content:flex-start}
.startup{flex:1;min-height:0;overflow:auto;display:grid;align-content:safe center;justify-items:start;padding:40px max(24px,6vw);font-size:15px;line-height:1.8}
.startup>article{width:100%;max-width:560px;min-height:420px}
.startup h1{margin:0;font-size:34px;font-weight:650;line-height:1.25;letter-spacing:-.025em}.startup h1 small{margin-left:10px;font-size:13px;letter-spacing:0}
.startup-hash{margin-right:12px;font:400 .6em 'IBM Plex Mono',monospace;vertical-align:.18em;color:var(--accent);opacity:.55}
.startup h2{margin:28px 0 14px;font-size:18px;font-weight:650}.startup ul{margin:0;padding:0;list-style:none}
.startup li{position:relative;display:flex;gap:18px;align-items:flex-start;padding:0 0 18px}.startup li:last-child{padding-bottom:0}
.startup li:not(:last-child)::after,.startup li:not(:last-child)::before{content:'';position:absolute;left:5px;top:21px;bottom:-6px;width:1px;background:var(--line)}
.startup li:not(:last-child)::before{z-index:1;background:var(--accent);transform:scaleY(0);transform-origin:top;transition:transform .5s cubic-bezier(.65,0,.35,1)}
.startup li[data-state=done]:not(:last-child)::before{transform:scaleY(1)}
.startup-dot{flex:none;width:11px;height:11px;margin-top:8px;border:1.5px solid color-mix(in srgb,var(--muted) 45%,var(--surface));border-radius:50%;background:var(--surface);transition:background-color .35s ease,border-color .35s ease}
[data-state=done]>.startup-dot,[data-state=now]>.startup-dot,[data-state=slow]>.startup-dot{border-color:var(--accent);background:var(--accent)}
[data-state=now]>.startup-dot,[data-state=slow]>.startup-dot{transition-delay:.4s;animation:startup-pulse 1.4s cubic-bezier(.16,1,.3,1) .6s infinite}
[data-state=fail]>.startup-dot{border-color:var(--red);background:var(--red)}
.startup strong{font-weight:550;color:color-mix(in srgb,var(--muted) 70%,var(--surface))}
[data-state=done] strong{color:var(--text)}[data-state=now] strong,[data-state=slow] strong{font-weight:650;color:var(--accent-text)}[data-state=fail] strong{color:var(--red)}
.startup li small{margin-left:10px;font-size:13px;overflow-wrap:anywhere}.startup li:not([data-state=done]) small{visibility:hidden}
.startup-help{margin:18px 0 0 29px;font-size:14px;color:var(--muted)}.startup-help[hidden]{display:none}.startup-help p{margin:0 0 12px;overflow-wrap:anywhere}.startup-help .button{min-height:36px}
.sr-only{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.startup-footer{flex:none;display:flex;flex-wrap:wrap;gap:4px 24px;justify-content:space-between;padding:14px max(24px,6vw);background:var(--rail);color:var(--muted);font-size:12px}.startup-footer p{margin:0}
@keyframes startup-pulse{from{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 55%,transparent)}to{box-shadow:0 0 0 10px transparent}}
@media(max-width:560px){.startup h1{font-size:27px}.startup li small{display:block;margin:0}}
@media(prefers-reduced-motion:reduce){.startup *,.startup li::before{animation:none!important;transition:none!important}}`;

export function startupPage({ version, csrf }) {
  return `<!doctype html><html lang="en" data-theme="enterprise"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="csrf-token" content="${csrf}"><title>Starting · Spequi</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/fonts.css"><link rel="stylesheet" href="/assets/app.css"><style>${styles}</style><script src="/assets/startup.js" defer></script></head><body><header class="topbar"><div class="brand">${logo}Spequi <span class="local-pill">LOCAL</span></div></header><main class="startup"><article><h1><span class="startup-hash" aria-hidden="true">#</span>Starting Spequi<small>v${version}</small></h1><h2>Spequi SHALL be ready when</h2><ul id="startup-steps" aria-label="Startup progress"></ul><p class="sr-only" id="startup-title" role="status"></p><div class="startup-help" id="startup-help" role="alert" hidden><p></p><button type="button" class="button primary"></button></div><noscript>Enable JavaScript to open Spequi.</noscript></article></main><footer class="startup-footer"><p>Runs locally on 127.0.0.1. Your coding agent does the work.</p><p id="startup-tip"></p></footer></body></html>`;
}
