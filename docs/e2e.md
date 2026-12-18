# End-to-end regression

`npm run e2e` exercises a brand-new project end to end on headless Microsoft Edge. It is the release smoke check: it creates no fixture files in this repository and deletes the project afterwards unless `--keep` is passed.

## Prerequisites

- Node.js 20.19+ and installed dependencies (`npm ci`).
- Microsoft Edge. The script looks in the usual Windows/Linux locations; override with `--edge <path>` or `EDGE_PATH`.
- The `openspec` CLI on `PATH`. The run scaffolds the project with `openspec init --tools none`.

## Running

```bash
npm run e2e                 # full run, temporary project removed
npm run e2e -- --keep       # keep the generated project for inspection
npm run e2e -- --out out    # write reports somewhere other than test-results/e2e
```

Each run writes `test-results/e2e/<timestamp>/report.md`, the same data as JSON-free Markdown, and PNG screenshots of the workspace, the planner, the review view, the diff and the Requests inbox. The command exits non-zero when any step fails.

Usage analytics are switched off in the generated project so a run never posts events to the remote endpoints.

## Covered steps

| Step | What it proves |
| --- | --- |
| Scaffold | `spequi init` writes `.spequi/config.json`, the pinned launcher and the skill. |
| OpenSpec init | `openspec init` succeeds and `openspec context` resolves the same root. |
| Server | `startServer` binds a free port and serves the workspace. |
| Docs and assets | `/docs` renders, credits `@rahulnjs` on GitHub, links the GitHub repository, and every `/assets/*` script, style, font, `/vendor/htmx.js` and the favicon return 200. |
| JSON API | `/api/state`, `/api/agent-status`, `/api/requests`, `/api/activity`, `/api/privacy`, artifact download and a 404 for unknown routes. |
| Workspace | Headless Edge renders the sidebar, header, Requests toggle and the `@rsharma` credit with no console errors. |
| New spec | The planner shows the idea box, change name, both plan modes and the footer. |
| Planning request | `start-plan` queues a job and it appears in the Requests inbox. |
| Agent round trip | `spequi agent next` claims the job, the plan artifacts are written, `agent finish` completes it, and the studio plus rendered views show the plan. |
| Finish and validate | `finish-planning` and `validate` succeed; the review view exposes the document tabs. |
| Preview | Impact analysis finds the referenced file and an imported patch produces a completed preview. |
| Review and apply | The diff table and apply form render in Edge; a comment is saved and the file is written with the reviewed content. |
| Requests inbox | The inbox panel opens and lists the change that was worked on. |
| Search | Matches render, and an unmatched query shows the empty state. |
| Analytics | The fixture's `analytics.enabled: false` is honoured (`/api/privacy` reports `off`). |

## Not covered

- Archive, sync-specs, plan push/commit and branch switching.
- Agent questions (`ask`/`input`) and MCP session reports.
- Model-generated previews, attachment uploads and desktop notifications.
- `spequi start` opening the browser, which is deliberately skipped in headless runs.

Extend `scripts/e2e.mjs` with a new `step(...)` block when one of these needs regression cover.
