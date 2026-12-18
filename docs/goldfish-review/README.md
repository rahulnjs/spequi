# Goldfish review in Spequi

> Status: planned. Paused after the first GigaCode feasibility test (2026-12-14).

Spequi will add a **goldfish review** stage: reviewers with no context check an OpenSpec plan before any code is generated. The reviewers come from Google's [Elephant-Goldfish Model (EGM)](https://github.com/google/elephant-goldfish-model), repackaged as an npm package, `egm-gigacode`, that `spequi init` installs into GigaCode with no extra steps for users.

The work is paused after the first feasibility test. GigaCode loads and runs EGM, but in headless runs it denied the subagent permission, so no fresh-context reviewers ran. The package has to solve that before anything else.

## How OpenSpec, EGM and Spequi fit together

OpenSpec sets the plan's shape, EGM checks how good the plan is, and Spequi connects the two in one workspace. EGM is mostly about planning and review, and leaves building to the agent.

| Tool | Role | What it owns | What it doesn't do |
| --- | --- | --- | --- |
| OpenSpec | The plan's shape and lifecycle | Proposal, design, spec deltas and tasks; `/opsx-propose`, `/opsx-apply`, validate, sync, archive | Judge whether the plan is good |
| EGM | Checking how good the plan is | Reviewers with no context (zoom-out, comprehension, critic, readiness and others); review → resolve loops; drift reports | Follow OpenSpec's structure; build anything beyond small `egm-lite` changes |
| Spequi | The workspace that connects them | Job queue to the user's agent, plan documents with comments, isolated preview, spec-linked diff, feedback → plan revision | Run models itself; it hands work to Claude Code, Codex or GigaCode |

EGM's commands, by area:

- **Plan:** `/egm-brainstorm` (idea → concepts), `/egm-draft` (design doc written section by section).
- **Review:** `/egm-review` (staged review by fresh reviewers), `/egm-review-loop` (review, fix, review again), `/egm-resolve` (work through findings).
- **Docs against code:** `/egm-drift-report`, `/egm-bootstrap`.
- **Build:** only `exec` inside `/egm-lite`, for small changes. It edits the working folder directly and keeps strictly to an approved checklist.

Spequi keeps `/opsx-apply` and its isolated preview as the builder. It borrows two EGM ideas: the strict scope rule ("no code outside the plan") and a goldfish review of the diff against the plan.

## Plan

1. **Prove that GigaCode can run EGM** (partly done)
    - Done: install EGM into GigaCode and run `/egm:egm-review` headless on an OpenSpec `design.md`.
    - Next: repeat the run with GigaCode's subagent tool allowed, and confirm that separate reviewer sessions start and write reports.
    - Gate: a run where real fresh-context reviewers produce the reports.
2. **Build the `egm-gigacode` npm package**
    - Pin to a specific upstream EGM version. Keep a script that rebuilds the package from newer versions and re-applies our changes.
    - Ship GigaCode's own extension format (`gigacode-extension.json`), so installing needs no plugin menu.
    - Rewrite the reviewer files without Claude Code paths (`${CLAUDE_PLUGIN_ROOT}`).
    - Swap EGM's document rules for OpenSpec-aware ones. The plan lives in `tasks.md`, so a missing "Implementation Plan" section isn't a blocker.
    - Have reviewers write structured findings (JSON) alongside the Markdown reports, into the change folder.
    - Fail with a clear error, instead of quietly faking the review, when subagents can't start.
    - Allow Spequi jobs to start the review commands. Upstream EGM marks every command as person-start only.
    - Add a light setting (one or two reviewers) for single-document reviews.
    - Keep EGM's Apache-2.0 LICENSE and NOTICE, state our changes, and use no Google branding.
3. **Integrate into Spequi**
    - Add `egm-gigacode` as a dependency. `spequi init` installs it into GigaCode non-interactively; Spequi updates refresh it.
    - Add a `goldfish-review` job action next to `verify` and `revise-plan`.
    - Build the UX described under Design: "Review whole change" in Workflow and "Ask a goldfish" beside each planning document.
4. **Follow-ups**
    - A drift check of `openspec/specs` against the code, on demand.
    - A goldfish check of spec-to-code links (see [issue-trace-unplanned-code.md](../../issue-trace-unplanned-code.md)).
    - The same reviewers for Claude Code and Codex.

## Design

The design combines two entry points, one for the whole change and one per document, over a single review job and a single set of findings.

```mermaid
flowchart LR
    E1["Review whole change<br/><small>Workflow, all documents</small>"] --> J
    E2["Ask a goldfish<br/><small>Beside one document</small>"] --> J
    J["goldfish-review job<br/><small>Spequi job queue</small>"] --> A
    A["GigaCode agent<br/><small>fresh reviewer sessions</small>"] --> F
    F["Structured findings<br/><small>lens, severity, quote</small>"] --> C
    C["Plan comments<br/><small>you accept or dismiss</small>"] --> R
    R["revise-plan job<br/><small>accepted findings only</small>"] --> P
    P["Plan revised<br/><small>old review marked stale</small>"] -- review again --> J
```

Both entry points queue the same job. Findings come back as comments on the plan, and accepted ones go to plan revision.

### Entry points

- **Review whole change** (a Workflow step): reviews every planning document in one run. Only this run catches problems that span documents, such as a requirement in the proposal that no task covers. The step also shows each document's status: clean, open findings, stale, or not reviewed.
- **Ask a goldfish** (beside each planning document): reviews one document while you plan step by step, so a wrong proposal is caught before the design and tasks build on it.

### Review rules

- **Scope:** a single-document review may read earlier documents as background, but posts findings only on its own document.
- **Reviewers per document:** proposal gets zoom-out and comprehension; design gets critic; tasks get coverage against the spec deltas. A whole-change run uses all of them.
- **Repeat runs:** a new run replaces that document's open goldfish findings. Accepted and dismissed findings stay as history.
- **Staleness:** reviews are tracked per document by content hash. Changing the proposal makes only the proposal review and the whole-change review stale.
- **Findings across documents:** attached to the document that needs the fix, linking to the sentence that conflicts.

### Findings

Each finding records its lens, severity (blocking, should or nit), file, the exact sentence it quotes, the finding, and the code it cites. Spequi saves it through the existing artifact-comment path, with the author "Goldfish · lens". If the quote isn't found in the document, the finding becomes a file-level comment and is never dropped.

### Install and run

- `spequi init` installs `egm-gigacode` into GigaCode with no prompts. Spequi updates refresh it; files the user added are left alone.
- The `goldfish-review` job tells the connected GigaCode agent to run the review commands headless, with the subagent tool allowed.
- If subagents can't start, the job fails with a clear message. It never falls back to a review with the full planning context.

## GigaCode test results

GigaCode 26.11.141 loads and runs EGM, but in a headless run no fresh-context reviewers ran, so the output was not a real goldfish review. The test used upstream EGM (commit 0ea9ff6, version 0.2.0) on `openspec/changes/prepare-npx-distribution/design.md`, 29 lines.

| Check | Result | What it means for the package |
| --- | --- | --- |
| Install | Works from the Claude Code plugin format: all 9 commands and 10 reviewer agents found. The plugin picker still asks even with `--consent` | Ship GigaCode's own extension format so `spequi init` can install with no prompts |
| Command names | `/egm:egm-review`, not `/egm-review`. The wrong name gave an ordinary review with no EGM skill and no error | Spequi jobs must use the namespaced names |
| Headless run | `gigacode -p "/egm:egm-review TargetFile=… Step=uninterrupted"` ran all five stages without stopping | Spequi can start reviews from a job |
| Fresh-context reviewers | Both subagent calls were denied: "permission to use agent … was declined (non-interactive mode cannot prompt)". The main model then wrote every report itself, with no warning | The main blocker: allow the agent tool, and fail loudly when subagents can't start |
| Time | 80 minutes for one 29-line document | Needs the lighter per-document setting and a time limit |
| Fit with OpenSpec | Both "blockers" were missing EGM sections (Alternatives Considered, Implementation Plan); in OpenSpec the plan lives in `tasks.md` | Replace EGM's document rules with OpenSpec-aware ones |
| Report location | Written to `.gigacode/tmp/`, not next to the change | Write reports and structured findings into the change folder |
| Reviewer files | Point to `${CLAUDE_PLUGIN_ROOT}` paths, which GigaCode's model worked out by hand | Rewrite the reviewer files for GigaCode |

Not yet tested: a run with GigaCode's subagent tool allowed, through `--approval-mode auto` or a project setting that allows only the agent tool.

## Open questions

- [ ] Do reviewers actually run when GigaCode's subagent tool is allowed, and how long does a run take?
- [ ] Can Spequi jobs start the review commands themselves, or must the agent read the skill files and follow them?
- [ ] Is the package name `egm-gigacode` final, and does it publish under the `@sberspace` scope?
- [ ] Should `spequi init` also install the reviewers for Claude Code and Codex, or only GigaCode at first?
- [ ] Is goldfish review on by default after install, or switched on per project?
- [ ] What time and cost limit should a single review run have?
- [ ] How often should the package follow upstream EGM, and who reviews each merge?

## Credits

EGM is © Google LLC, licensed under Apache-2.0. It is not an officially supported Google product. Spequi's goldfish review adapts EGM and is not affiliated with or endorsed by Google.
