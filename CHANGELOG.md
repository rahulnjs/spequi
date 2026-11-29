# Changelog


## Unreleased

- Completed changes fold into their own sidebar group; changes waiting on you come first.
- New spec suggests the change name from your idea.
- The browser tab title counts waiting questions and permission requests.
- Redesign the startup screen as a short spec that checks itself off, with a footer of tips.
- A finished plan opens on Tasks with a **Review** button; the push screen is simpler, with an icon button to generate the commit message.
- Redesign the planning screen: one live card with the agent’s one-line summary, timer, inline questions, recent updates and an expandable request.
- `/spequi` opens the browser right away on a startup page showing each step until the agent is ready (`start --open`).
- Answer Claude Code, Codex and GigaCode permission prompts in the workspace (**Allow once**, **Always allow**, **Deny**, or confirmed 5-minute auto-allow). `init` installs the hooks.
- Attach files and paste images in **New spec > What should change?**; references are saved with the draft and sent to the agent.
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
