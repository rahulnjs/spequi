# Getting started

## Requirements

- **Node.js 20.19+** — the Node.js installer includes npm. Install the current LTS from [nodejs.org](https://nodejs.org/) if `node --version` fails.
- A target project containing [OpenSpec](https://openspec.dev/) files

For agent-driven planning and implementation you also need:

- The OpenSpec CLI and its workflow skills, available to your coding agent
- A skill-capable coding agent, attached with the `spequi` skill

The Node.js 20.19+ floor comes from the OpenSpec CLI 1.14.1, which
[declares Node.js 20.19+](https://github.com/Fission-AI/OpenSpec).

Browsing, review, offline affected-file analysis and patch import work without an attached agent.
Initializing this package installs the UI skill and command wrappers; OpenSpec setup and its workflow skills are separate.

## Initialize with npx

```bash
cd /path/to/your-project
npx spequi@latest init
```

A successful run reports the `workspace`, `skill`, `commands` and `hooks` it created.
The first run may ask **Need to install the following packages**; type `y`.

## Start with your agent

Open the same project in **your existing coding agent** and invoke the Spequi skill in the agent's input, using its command below. These are agent commands, not terminal commands. Spequi does not launch a model or need a separate provider API key.

| Agent | Invoke after initialization |
| --- | --- |
| Claude Code | `/spequi` (use `/spequi init` for setup) |
| Codex | `$spequi`, or select the viewer skill |
| Sber/GitVerse GigaCode CLI | `/skills spequi` or `/spequi` |
| Other skill-capable agents | Load `.agents/skills/spequi/SKILL.md` using the tool's own convention |

Reload your agent if newly generated commands or skills do not appear.

The skill starts the local server, which opens your browser as soon as it listens, and consumes queued requests. A boot checklist covers the workspace, specs, MCP connections and agent attachment, then fades into the workspace. If the agent takes a while, choose **Browse without an agent**. The URL is also shared, normally **http://127.0.0.1:4310**. If that port is busy, Spequi uses the next free one and records the real URL in `.spequi/server.json`; an explicit `--port` keeps that exact port and fails if it is taken. Pass `--no-open` to skip the browser; running `node .spequi/server.mjs` again reopens a server that is already running. Keep the agent session running while using the workspace.

Without an attached agent, planning and implementation
requests wait in the queue and everything else keeps working. Closing the agent pauses consumption and leaves requests saved.

Each job runs the matching installed OpenSpec workflow in the same agent session:

| Job | Workflow skill |
| --- | --- |
| Preview implementation | `openspec-apply-change` |
| Proposals | `openspec-propose` |
| Feedback updates | `openspec-update-change` |
| Archive | `openspec-archive-change` |

Exploration and verification use their corresponding workflows when available, with read-only fallbacks. Impact reports run directly.
Missing required workflows fail the job with an explanation; they are never installed automatically.

To upgrade an initialized project, refresh its managed launchers, skill and hooks, restart the server and your agent, then invoke the skill again:

```bash
npx spequi@latest init
```

### GigaCode notes

GigaCode uses monitored Shell calls with `is_background: true` for the server and five-minute `agent wait` calls.
Background completion must resume the host session for unattended idle attachment to work. The skill includes a check and
a foreground fallback. GigaCode CLI has also been tested on Windows.

## Other installation options

### Global installation

```bash
npm install -g spequi
cd /path/to/your-project
spequi init
```

Then [invoke the Spequi skill in your agent](#start-with-your-agent).

### Run from source

```bash
git clone https://github.com/rahulnjs/spequi.git
cd spequi
npm ci

node bin/spequi.mjs init --root "/path/to/your-project"
```

Open the target project in your coding agent and invoke the Spequi skill to start the workspace.
This repository does not ship sample OpenSpec plans. An empty project shows setup guidance.

## What initialization creates

```
your-project/
├── .spequi/
│   ├── config.json       # Initialized viewer version and optional port
│   ├── cli.mjs           # Project command launcher
│   ├── server.mjs        # Server launcher
│   ├── jobs/             # Queued agent requests
│   ├── previews/         # Isolated baseline and proposed files
│   └── backups/          # Recoverable applied-file backups
├── .agents/skills/spequi/SKILL.md
├── .claude/
│   ├── commands/spequi.md
│   └── settings.local.json   # Spequi permission hook added
├── .codex/hooks.json         # Spequi permission hook added
└── .gigacode/
    ├── settings.json         # Spequi permission hook added
    ├── skills/spequi/SKILL.md
    └── commands/spequi.md
```

- Hooks are added beside your existing settings; other entries are kept. A settings file that is not valid JSON is left unchanged and reported as skipped. See [Permission prompts](security.md#permission-prompts).
- Feedback storage is created when needed.
- `/.spequi/` and the exact files init generates (`/.agents/skills/spequi/`, `/.claude/commands/spequi.md`, `/.claude/settings.local.json`, `/.gigacode/skills/spequi/`, `/.gigacode/commands/spequi.md`) are appended to `.gitignore`. Your own agent folders stay in Git. Existing rules are preserved, including folder-wide entries from earlier versions; already-tracked files stay tracked.
- `skill install --global` writes registrations under your home directory instead.
- Repeat initialization preserves configuration, comments, previews, applied files and custom launchers. Explicit reinitialization refreshes managed launchers and registration.
- If the cached package disappears, the launcher can retrieve the initialized version through npm (registry access required).

Spequi starts fresh in `.spequi/`. It does not import, move or delete data from earlier tools.

## Usage sharing and updates

The first web visit asks for per-project usage consent, including existing projects. Until a choice is saved, no usage/failure events are sent. Choose no sharing, usage without names, or usage including the project folder and Git user name. **Settings > Usage sharing** lets you change this later; initialization no longer asks a terminal-only identity question. Docs, the Light/Dark mode action and optional desktop notifications also live in Settings. Opening Notifications closes Usage sharing, and vice versa. Requests, Agent and MCPs remain in the header.

Startup checks for a newer version using the project's configured npm registry. The release downloads in the background while the workspace runs; a cube pill beside Settings marks the version that is ready and opens its notes. The launcher applies it at the next start, rewriting the pin and the managed files with the new copy and recording what arrived, so the first start on the new version shows a single toast instead of a blocking dialog. `Don't show again` in that dialog silences the toast for later versions.

Run `/spequi update` in your host agent to stage immediately; it needs no stopped server and no resolved request. Offline checks do not stop the server. A staged copy with missing files is dropped instead of trusted. For a legacy runtime without the update command, use `npx spequi init` after retaining any customized managed files. Local source checkouts are refreshed with `node bin/spequi.mjs init`; published updates do not overwrite them.
