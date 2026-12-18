# Offline tools and model preview

These tools live under **Files > Affected files** and need no attached agent. Open the compact disclosure and choose **Scan files**; use **Scan again** when an analysis already exists.

## Analyze affected files

Matches the selected change's planning documents to current source, with no agent and no network. It explains explicit paths,
named symbols, related text and local dependencies separately from actual changed files.

Limits:

- At most 1,000 text files, 512 KB per file, and 8 MiB of source
- Planning documents limited to 2 MiB total
- Exclusions, skipped files, unresolved references and stale inputs are disclosed
- Dynamic references, aliases, external packages, and dependencies outside supported JS/TS, CSS and HTML forms can be missed

## Patch API (advanced)

Patch import is not shown in the workspace. The existing `POST /api/source-preview/patch` API remains available for integrations and stages a unified patch in a separate project copy.

- Add, modify or delete up to 30 eligible UTF-8 files
- 1 MiB limit for the patch and proposed content
- Renames are represented as a deletion plus an addition
- Review the saved diff, export it, comment on it, or apply it through the normal baseline conflict checks
- A failed import never publishes a partially completed preview

## Optional model generation

For generation without an agent session, add `previewModel` to `.spequi/config.json`, keeping the other settings:

```json
{
  "version": 1,
  "port": 4310,
  "previewModel": {
    "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
    "model": "your-installed-model",
    "timeoutMs": 120000
  }
}
```

- The endpoint must accept Chat Completions-compatible JSON and return text at `choices[0].message.content`. A local runtime keeps generation offline.
- Hosted endpoints require HTTPS. Plain HTTP is accepted only for loopback hosts.
- If authentication is needed, set `"apiKeyEnv": "SPEQUI_PREVIEW_API_KEY"` and provide that environment variable to the viewer process. Never put a key in the endpoint URL.
- No model is installed or downloaded by Spequi.

Workflow: **Analyze first**, select 1 to 12 candidate files, then choose **Generate with model**.

**Privacy:** this action sends the change's planning documents and the selected files to the displayed destination, and nothing else.

Limits and guardrails:

- Combined input is limited to 256 KB; output to 30 edits and 1 MiB of proposed source
- Stale analyses require a new scan
- Existing files outside the selected context, secrets, planning artifacts, agent configuration and escaping paths cannot be edited
- Eligible new source files can be added
- The model returns file contents only. Spequi runs no tools, shell commands, installations or tests

Generated and imported previews show their origin and unrun-check status. Review and test before applying.

## Commit message drafts

The spark button in **Push spec files** can draft a commit message with one direct model call instead of an agent turn. It uses `messageModel` when configured and otherwise falls back to `previewModel`, with the same endpoint, key and timeout rules:

```json
{
  "version": 1,
  "port": 4310,
  "messageModel": {
    "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
    "model": "your-installed-model",
    "timeoutMs": 30000
  }
}
```

- After any planning request finishes, Spequi prefetches a draft in the background when `openspec/changes/<change>/proposal.md` was created or its content changed. Prefetching is silent: failures never mark the planning request as failed.
- Drafts are cached in `.spequi/commit-messages/<change-hash>.json` together with the proposal hash they describe. The cache is reused when that hash still matches, so adding design or tasks does not discard it; editing the proposal outside a planning request does not refresh the cache until the plan is generated again.
- The commit message field starts empty, so a draft never looks like text you wrote. The first click on the spark fills it from the cache when it matches and otherwise from one inline model call, with a spinner on the button while it waits; a click while the field already has text asks your attached agent for a new draft instead. With no model configured, the first click goes to the agent directly.
- The call sends the change's `proposal.md` (up to 32 KB), the idea text from the planning request, the branch and change name, a Jira ticket key parsed from the idea text or branch name, and the last 30 commit subjects for style. Nothing else leaves the machine.
- Returned text is stripped of code fences, quotes and a leading label; a draft outside 1 to 500 characters is rejected, and a draft is only cached when the proposal is unchanged since the call started.

**Privacy:** the same destination as model generation receives the planning context above. Disable `messageModel` and `previewModel` to keep commit messages fully local.
