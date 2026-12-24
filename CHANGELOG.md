# Changelog

## Unreleased

## 2.1.7 — 2026-12-24

### Added

- Queueing a request with no agent attached opens a dialog with a live timer, a Copy /spequi button and, after 2 minutes, how to get the request picked up. Requests still queued after 2 minutes with an agent attached show the same advice.
- When GigaCode asks for permission in its own terminal, Spequi says so. If you had just clicked Allow, it explains that GigaCode didn't accept it. An unanswered request now ends with a card pointing to the terminal.
- `spequi stop` stops the project's server. Restart and Stop are built into Settings but stay hidden for now.

### Changed

- During a file diff, only file tools working inside the preview copy are approved automatically; shell commands ask as usual.
- Init no longer pre-approves `Bash(node *)` for GigaCode and removes it from existing projects.
- Starting Spequi while it is already running reuses the running server, and says so if it has stopped responding.
- The attached agent reconnects by itself when the server restarts.
- Requests that were still running when Spequi stopped are marked failed at the next start.
- In @sberspace/spequi, Settings > Docs opens spequi.netlify.app.

## 2.1.6 — 2026-12-23

### Added

- The live file diff card highlights syntax as the agent writes.
- Init pre-approves `node`, `npx` and `openspec` commands for GigaCode in the project.

### Changed

- While the attached agent builds a file diff, its permission requests are approved automatically, so a closed Spequi tab no longer stalls the diff. Other requests keep the normal approval flow.

## 2.1.5 — 2026-12-20

### Fixed

- The boot screen no longer stalls on "Checking MCP connections…" when an agent attaches to a fresh project for the first time.
- @sberspace/spequi installs and updates always use the public npm registry, even where npm defaults to an internal registry.

## 2.1.4 — 2026-12-20

Safer init ignores, an automatic free port and lighter previews.

### Improved

- Init ignores only the files it generates, so your own agent folders stay in Git. Rules from earlier versions are left as they are.
- If port 4310 (or the configured port) is busy, Spequi uses the next free port and records the real URL; an explicit `--port` keeps that exact port and fails if it is taken.
- Previews copy only files Git doesn't ignore, use copy-on-write where the filesystem supports it, and drop the agent's working copy once the diff is ready.

## 2.1.3 — 2026-12-20

### Improved

- A change's history lists each question your agent asked, with your answer, or notes that it was skipped and the agent recorded its assumption.
- The change name is no longer filled in from the idea; you name each change yourself.

## 2.1.2 — 2026-12-18

Smoother review flow, safer prompts and a quieter sidebar.

### Improved

- Finishing planning lands on Review, finished requests switch to their artifact at once, and the update note stays on one line.
- Boot asks for permissions with Allow once / Deny, prompts ignore Esc, and the footer no longer repeats actions.
- The attached changed-files list is quieter with monospace paths and its own scroll; next-artifact planning stays concise.

## 2.1.1 — 2026-12-18

Internal Spequi 2.1.1 merged in, published as spequi and @sberspace/spequi.

### New

- Project rules page: per-artifact rules your agent follows for every plan.
- Live diff generation shows the file your agent is editing; regenerate a diff with its review comments.
- Switch or create branches from the sidebar, a History tab per change, and staged updates that apply on next start.

### Improved

- One question modal and a progress card for planning and spec updates.
- Fira Code for code and diffs; changed files sit under the selected change.
- GigaCode sessions pre-approve Spequi commands and stay in auto-edit mode.

### Fixed

- A stale diff can only be regenerated, never applied.
- Update spec appears only for comments not yet sent.
- Inventory and Git state are cached briefly so large projects stay responsive.

## 0.1.11 — 2026-11-29

- Answer Claude Code, Codex and GigaCode permission prompts in the workspace: **Allow once**, **Always allow**, **Deny**, or a confirmed 5-minute auto-allow. `init` installs the hooks; restart your agent afterwards, and trust the hook with `/hooks` in Codex.
- `/spequi` opens the browser right away on a startup page that checks off each step until the agent is ready (`start --open`).
- Redesign the planning screen: one live card with the agent’s one-line update, timer, inline questions, recent updates and your expandable request.
- A finished plan opens on Tasks with a **Review** button. The push screen is simpler, with an icon button to generate the commit message.
- Attach files and paste images in **New spec > What should change?**; references are saved with the draft and sent to the agent.
- Suggest the change name from your idea.
- Fold completed changes into their own sidebar group; changes waiting for an answer come first.
- Count waiting questions and permission requests in the browser tab title.
- Keep the document comment button clear of the Build panel edge.
- Split styles and views by screen and format the source.

## 0.1.3 – 0.1.10

- Keep planning revisions within planning scope, including commands quoted in user feedback.
- Add inline planning comments and reuse snapshot-based review feedback before Finish planning.
- Remove file change summaries and linked-spec overview bars; collapse spec context by default.
- Show actual workflow commands/skills, fix validation layout, and reject empty verification reports.
- Distinguish unanswered questions in the header and focus main-specification reading on the document.
- Require per-project usage consent on first web visit, with full opt-out and editable settings.
- Refresh live MCP discovery guidance and use polling watchers on Windows for archive moves.
- Add explicit runtime updates and startup version notices without automatic installation.

## 0.1.2 — 2026-11-14

- Sharpen the README opening, show existing screenshots, and move detailed guidance into dedicated docs.
- Make the Spequi skill the recommended startup path; clarify agent setup, upgrades, analytics, and preview boundaries.
- Fix the package audit to allow the published changelog.

## 0.1.1 — 2026-11-14

- Group requests by spec, prioritize unresolved work, and mark pending inbox items in the header.
- Refine agent and MCP connection panels, contextual commands, and planning document selection.
- Simplify review comments and file preview states; add GitHub contribution links and creator credit.
- Add usage and failure analytics for project activity, spec creation, and file diffs. Events include project names, Git user names when available, and a persistent identifier shared across projects on the same machine account. Source files, prompts, and comments are excluded.
