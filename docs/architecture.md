# Architecture and development

## Stack

Node.js ES modules, server-rendered HTML, HTMX, WebSockets, plain CSS and JavaScript.
No frontend compilation and no hosted backend. Runtime dependencies handle file watching, Markdown sanitization,
syntax highlighting, diffs and WebSocket transport.

## Layout

```
bin/          Executable CLI
src/          Server, project reader, previews, impact and review implementation
public/       Runtime styles and browser JavaScript
skills/       Maintained portable agent skill
templates/    Self-contained project launcher template
scripts/      Maintenance scripts
test/         Tests
docs/         Documentation and README screenshots (excluded from the npm package)
```

## Development

```bash
npm ci
npm run check
npm pack --dry-run
npm publish --dry-run
```

## Views, styles and formatting

Views are split by screen in `src/*-view.mjs`. Styles load in this order: `app.css`, `requests.css`, `diff.css`, `review.css`, `studio.css`, `new-spec.css`, `plan-push.css`, `workflow.css`, `session.css`; keep the order, since later rules win. Format JavaScript and CSS with `npx prettier@3 --write "public/*.{js,css}" "src/*.mjs" "bin/*.mjs"` (settings in `.prettierrc.json`).

There is no build step. `package.json` `files` limits the npm archive to runtime code and assets, the portable skill,
the launcher template, package metadata, README and license. Publication runs syntax checks first.

The [screenshot capture script](screenshots/README.md) launches headless Chrome against a disposable example project and updates the real light/dark workspace images and landing-page embeds.

## Naming

The app is **Spequi**. The npm package, shell command and agent skill are all `spequi`: `$spequi` in Codex,
`/spequi` in tools that support command wrappers. Initialization creates `.spequi/` for local configuration, queued jobs,
previews, comments and backups.
