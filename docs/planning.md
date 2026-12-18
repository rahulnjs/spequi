# Planning workflow

## Start a spec from an idea

Choose **New spec** in the left panel. Describe the idea, attaching files or pasting images if useful. Spequi suggests a lowercase change name from your words until you type one; it must be unused. Optionally name a Git branch, then pick:

- **Start with the next artifact** (default), or
- **Generate the full plan** to create proposal, specs, design and tasks only (following the project schema). It never invokes an apply workflow or changes application code.

Continue queues one planning request for the attached agent. Its screen shows one live card: the agent’s latest update,
its connection state, a timer, recent updates and your request, which expands to the full text and attachments.
Questions appear there with their options, including a question from another request that is blocking yours. If the agent goes quiet, the card says so and offers **End request**.

Questions stay in the app, replies survive reloads,
and the generated change opens in its draft workspace when the request completes. Partial plans offer the next
schema-ready artifact. Planning never starts implementation automatically.

Ideas save under **Drafts** in the left panel. Return there to resume or delete a draft. Deleting a draft can also remove
its generated planning files, after confirmation.

## Planning and workflow

New specs and unfinished drafts show their planning artifact tabs directly. **Workflow** stays available beside the artifact and Files tabs. Choose **Finish planning** to move the change from Drafts into Review. This does not generate implementation code.
Existing changes open in document review from the left panel. Only unfinished drafts return to the planning workspace. Workflow keeps its numbered steps visible during planning, with clear statuses and disabled actions; implementation, validation, verification, sync and archive remain unavailable until Finish planning. Moving through Workflow and the document tabs preserves the planning workspace. Once planning is finished, document links, Requests and old planning URLs keep the change in Review. Completed task lists also open in Review. Comments and spec revisions remain available there.

### Planning artifacts

- Select a planning artifact tab and use **Revise spec** to request an update, or **Ask a question** for a read-only exploration. Inline passage comments and **Update spec** are available during planning, before Finish planning. All planning Markdown artifacts can retain exact reviewed snapshots.
- Commands in revision requests are proposed document content. Asking to use a different command changes the planned command; it does not execute it or implement code.
- Changes appear as highlighted sections with a document summary. Highlights begin with revisions to existing text.
- Artifacts with several documents use a dropdown showing each file's relative path and a description from its content.
- The footer action creates the next schema-ready artifact; **Publish Spec** finishes planning.
- Documents are read-only in the viewer.

### Review files

- Open **Files** in Review to generate and inspect an isolated implementation diff. The existing view stays visible while Files loads; a delayed tab label indicates slower requests.
- Reopening Files uses the saved diff without generating another implementation.
- Browse changed files in the left panel. OpenSpec planning artifacts and `apply-instr.json` are excluded from source diffs.
- Previous/next controls, the selected file and diff tools stay above the independently scrolling code.
- Inspect the actual diff, then confirm **Apply changes**. A changed spec or a source conflict prevents applying.
- A preview becomes stale when its planning documents change. Generate a fresh one before applying.

Task checkbox updates are retained separately and applied with the reviewed code, using the same conflict checks. Other planning edits are not applied.

Optional local file analysis and configured model proposals are available under **Affected files**. Choose **Scan files** to analyze the plan locally. Patch import is not shown in the workspace. See [Offline tools](offline-and-model.md).

### Workflow

Open **Workflow** for the numbered steps: prepare the plan; generate, review and apply; optionally validate specs and verify implementation; sync specs; archive. Each step explains what it does, shows its current state, and identifies its actual OpenSpec command or agent skill. The separate Commands dropdown has been removed. Validation and verification run only when explicitly requested. Archive confirmations appear in the conversation.

Compact command labels, such as `/opsx-sync`, sit beside the step headings. Hover for the underlying agent skill. **Archive change** is one action; the agent checks unfinished tasks and spec conflicts and asks for any needed confirmation in the conversation.

### Save the plan to Git

After all planning artifacts are generated, Build opens **Push spec files** in the main canvas, with the editable commit message, agent generation and file review together. The conversation stays on the right. You can save the generated files there before choosing **Finish planning**. The same form stays available under **Workflow > Prepare the plan**. Review the branch and changed planning-file list, then write a commit message or choose **Generate with agent**. The same attached agent reads only the reviewed planning changes and returns a message you can edit; it does not commit, push or modify files. **Push** opens a workspace-styled confirmation with the branch, message and file list; the card keeps its details while pushing and updates the page behind the dialog.

Write a commit message, or use the **Generate with agent** icon beside it. The attached agent reads only the reviewed planning changes and returns a message you can edit; it does not commit, push or modify files. **Commit & push** opens an in-app confirmation with the branch, message and file list. A changed plan invalidates a generated suggestion.

Only Markdown planning documents and `.openspec.yaml` under this change enter the commit. Unrelated staged edits remain staged. Normal Git hooks still run. Pushing publishes the branch’s earlier commits too, to the same branch name at the automatically selected push destination; it never force-pushes. If the commit succeeds but push fails, it stays locally and can be pushed after fixing authentication or remote access in the CLI. When nothing needs committing, **Push** sends the branch’s earlier commits and creates no new commit. Resolve active agent requests first; a changed branch, plan, staging state or remote requires refreshing the review.

If the commit succeeds but push fails, it stays locally and can be pushed after fixing authentication or remote access in the CLI. When nothing needs committing, the button reads **Push**. If Git ignores any selected spec files, they are marked and pushing and message generation are disabled; Spequi does not override ignore rules. Resolve active agent requests first; a changed branch, plan, staging state or remote requires refreshing the review.

Status, task readiness and strict validation use the installed `openspec` CLI locally, with no agent required.
Missing or incompatible CLI capabilities disable those actions with an explanation. Checked task boxes alone do not
prove the implementation is correct.

## Commands

Workflow is the primary action guide. The conversation composer still accepts these guarded app commands:

| Command | Purpose |
| --- | --- |
| `/new` | Start a new spec |
| `/explore <question>` | Read-only exploration |
| `/continue` | Create the next planning artifact |
| `/propose` | Generate the full plan |
| `/update <revision>` | Request a planning revision |
| `/apply` | Generate an isolated implementation preview (writing files still needs the separate Apply confirmation) |
| `/status` | Show change status |
| `/validate` | Run strict spec validation |
| `/verify` | Verify implementation with the agent |
| `/sync` | Sync specs |
| `/archive` | Archive the change |

`/opsx:<name>` and `/opsx-<name>` aliases also work. These are app commands, independent of the host agent's slash-command installation.

## Questions and agent handoff

Reasoning and writing requests use the current session running the viewer skill. The agent asks questions with
`agent ask` and waits for the app's reply with `agent input --wait 300`. The job resumes with the same ownership token.

- A distinct **answer needed** marker in the header separates unanswered questions from ordinary ongoing requests. Open it to see the question in the inbox.
- Pending questions and reply controls appear directly in the Agent panel and Requests inbox. Replies survive live list refreshes.
- Queued and awaiting-input requests can be cancelled. Cancelling an old waiting request frees the queue and keeps existing files. If its owner is disconnected, you can save an answer and resume the same coding session.
- Longer requests can take a few minutes. Results appear in the workspace when ready. Check your CLI for permissions or other actions waiting for you.
- Completion appears in an in-app toast. Open **Settings > Notifications** and choose **Enable notifications** to receive optional browser notifications while the page is in the background.
- A running request can be ended only after its owning session's heartbeat expires. Stop the old agent in your coding tool first; ending a request does not terminate its process or undo its edits.
- Keep the agent session attached to continue waiting work.

## Branches

An optional branch name on a new spec applies before the first agent request, including planning. The agent claim creates or switches to that branch before returning the work. Existing branches require confirmation before reuse. For an existing change, switch branch from the **Push spec files** stage; the switch is remembered for that change, so its next request stays there. Git refuses a switch that would overwrite local changes; Spequi never stashes, resets or force-switches.

## Diff generation scope

**Generate file diff** only makes the file changes required by the selected specs in an isolated copy. It does not run validation, builds, linters, type checks or tests. Test files change only when the specs require them. The generating agent records exact spec links as it edits. Quotes start collapsed and can be toggled individually. The full-width summary and link-coverage bars have been removed; suggested context stays separately labelled.

## Native tool and file permissions

Questions sent through Spequi’s agent protocol are answered on the planning screen, in the Agent panel or in the Requests inbox. Permission prompts raised by Claude Code, Codex or GigaCode, such as approving a shell command or a file edit, appear as a card in the workspace for the attached session. See [Permission prompts](security.md#permission-prompts). Other hosts keep them in their CLI. Spequi’s **Apply changes** confirmation is separate from the agent’s own permissions.

## Planning history

Planning versions are kept under `.spequi/studio/`. A revision stores the exact Markdown before a request and after it completes.
The most recent 40 versions are retained, with at most 8 MiB of planning documents per version.
This is local review evidence; the files under `openspec/` remain the source of truth.

## Verification reports

Verification is read-only and does not run tests or builds. The agent writes a Markdown report to `.spequi/verification/<job-id>.md` with inspected requirements/files, conclusions, findings with evidence and limitations. Completion ingests the report; a heading or generic “Completed” message is rejected. Earlier title-only results show **Report missing** and offer a rerun rather than a successful verification badge.

## Runtime updates

Run `/spequi update` in the host coding agent to stage the next Spequi release. This is different from the browser composer's `/update`, which revises planning documents. Startup also stages in the background; a cube pill beside Settings marks the staged version and opens its notes, and nothing is replaced until the next cold start, when the launcher runs the staged copy's `init`, records the version pair and launches it. So no request has to be resolved and no server has to be stopped to download. After the restart, reload the skill from disk and reattach; queued work and project state are retained.
