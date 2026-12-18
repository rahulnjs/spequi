# File diff: show which changed code the plan explains, and flag code it doesn't

## Summary

Spequi already records and verifies links between changed code and the spec sections behind it, and shows them as requirement cards in the file diff. It only shows the **positive** case. A block of changes with no link looks the same as one where nobody checked. A reviewer can't see which parts of a diff are _unplanned_, even though Spequi already counts this for each file.

This issue proposes making traceability visible in the file diff:

- flag changed blocks with no link,
- show trace coverage for each file and each change,
- let the reviewer resolve each unplanned block.

## Current design

**1. The agent records links while it writes code.**
The Spequi skill (`skills/spequi/SKILL.md`) tells the agent to write `.spequi/spec-links.json` in the isolated preview copy:

```json
{
  "version": 1,
  "links": [
    {
      "file": "src/example.js",
      "side": "proposed",
      "start": 12,
      "end": 18,
      "spec": "openspec/changes/<change>/specs/<capability>/spec.md",
      "specStart": 3,
      "specEnd": 9
    }
  ]
}
```

The agent supplies locations only. It's told not to invent a link when no section explains a change.

**2. Spequi checks the links when it captures a preview.**
`captureSpecLinks()` in `src/spec-context.mjs` runs from `src/previews.mjs`. It keeps a link only if all of these hold:

- the file is part of the preview,
- the code range overlaps lines that actually changed,
- the spec range is valid in the saved baseline snapshot,
- the spec file's hash matches.

It also enforces limits: at most 8 links per file, 80 spec lines per quote, and 800 links per report. Invalid links are dropped, and the file is marked in `invalidFiles`.

**3. Spequi checks the links again when it renders a file.**
`specContextForFile()` re-checks the saved code and spec hashes. It also computes:

```js
context.coverage = { linked, total, requirements }; // changed lines linked, changed lines total, distinct spec sections
```

If a file has **no** links, it adds up to two **guessed** links (`suggestions()`), based on the file path, a unique filename, or a code name mentioned in a spec section.

**4. The diff shows the links.**
`specContextRows()` in `src/spec-context-view.mjs` puts a "Spec context" card above each block of changed lines that has a link. Repeats collapse to "Same requirement: …", and guessed links are labelled separately. `src/review-view.mjs` shows a warning in the inspector when some recorded links were invalid.

## Problem

| #   | Gap                                                                                                                                                                                                                                              | Evidence                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 1   | **Unlinked blocks are invisible.** A changed block with no link renders exactly like a block nobody checked. The reviewer can't spot code the plan doesn't explain, which is exactly the code that needs the closest look.                       | `specContextRows()` only adds cards to blocks that have references.                        |
| 2   | **Coverage is computed but never shown.** `context.coverage` (linked and total changed lines, number of distinct requirements) is computed for every file. No view uses it.                                                                      | `spec-context.mjs` computes it, and nothing in `src/*-view.mjs` or `public/*.js` reads it. |
| 3   | **File-level messages are thrown away.** `specContextRows()` builds a message (the `notice` from `specContextForFile`, or "No spec links recorded for this file.") and then returns `notice: ''` and `overview: ''`. The message is never shown. | `src/spec-context-view.mjs`, last lines of `specContextRows()`.                            |
| 4   | **The file list gives no hint.** You can't tell which files are fully explained by the plan and which aren't without opening each one.                                                                                                           | The file list shows only diff stats.                                                       |
| 5   | **The cap can create false gaps.** With at most 8 links per file, a large, well-planned file can show unlinked blocks only because the agent hit the cap. The reviewer can't tell this apart from code that's really unplanned.                  | `captureSpecLinks()` rejects links past 8 per file and marks the whole file invalid.       |
| 6   | **The reviewer can't act on a gap.** There's no way to say "this is incidental", "this belongs to requirement X", or "this shouldn't be here".                                                                                                   | No such action exists today.                                                               |

The result: Spequi proves that some code matches the spec, but it never says what _doesn't_ match. For spec-first development, that second half is what matters.

## Proposal

### A. Mark each changed block in the diff with its state

Every block of changed lines gets one of four states:

| State          | When                                     | How it looks                                                             |
| -------------- | ---------------------------------------- | ------------------------------------------------------------------------ |
| **Traced**     | A verified agent link covers the block   | Existing spec context card (unchanged)                                   |
| **Suggested**  | No verified link; a guessed link applies | Existing "Suggested" card (unchanged)                                    |
| **Unplanned**  | Neither of the above                     | A new compact row above the block: "Not linked to the plan" with actions |
| **Incidental** | The reviewer marked it                   | Collapsed, muted row: "Incidental · imports" (can be undone)             |

Actions on an **Unplanned** row:

- **Link to requirement:** a picker of the change's requirements and scenarios (spec deltas first, then design decisions and tasks). It saves a link made by a person, shown with a "Linked by you" label so it's never mistaken for an agent link.
- **Mark incidental**, with a short reason chosen from a list: imports, rename, formatting, generated, test support, other.
- **Comment:** opens the existing line-range comment composer, already filled in with "This change isn't explained by the plan." It flows into the existing feedback → `revise-plan` path.

Rules:

- The status must be readable as text, not colour alone (DESIGN.md: "Don't replace … labels … with color alone").
- Status rows must not change how lines are numbered, folded or anchored for comments.
- Light and dark modes share the same layout.

### B. Coverage for each file and each change

- **File header:** "Traced 42 / 50 changed lines · 3 requirements · 1 unplanned block", using the existing `context.coverage` plus a count of unplanned blocks.
- **File list:** a small marker on each file: fully traced, has unplanned blocks, or no links recorded.
- **Files view header:** a total for the whole change, e.g. "86% of changed lines traced · 3 unplanned blocks in 2 files", plus a **"Show unplanned only"** filter that limits the file list, and next/previous jumps, to unplanned blocks.

### C. Show file-level messages again

Return and render the `notice` that `specContextRows()` already builds: "No spec links recorded for this file", "Some spec links could not be verified", "Retained spec snapshot unavailable". Show it in the file header instead of discarding it.

### D. Tell a cap from a real gap

When `captureSpecLinks()` rejects links because a file passed the 8-link cap, record a separate reason (for example `cappedFiles`). The file header then says "Link limit reached; some blocks may be planned but unlinked", and those files don't count toward "Unplanned". Raise the cap, or count it per block instead of per file, if previews show it's too low.

## Data and implementation notes

- **Unplanned blocks:** derive them in `specContextRows()`, which already groups changed rows into blocks and matches each block to references. A block with no reference, while the file has no applicable suggestion, is unplanned.
- **Reviewer decisions** (person-made link, incidental, with reason) belong to a preview, like comments. Store them next to the existing preview review data (`review-store.mjs` paths), keyed by preview id, file, side and line range. Check them against the preview's code hash, as comments are.
- **Person-made links** reuse the same shape and check as agent links (code range overlaps changed lines; the spec range is quoted from the saved baseline) and add `provenance: 'reviewer'`.
- **Change-level totals:** compute them from each file's `specContextForFile()` result. Cache the totals for each preview so the file list doesn't re-read every file on each render.
- **No agent changes are needed** for A to C. D needs a small change to the `captureSpecLinks()` result.
- **Feedback export:** include unplanned blocks the reviewer commented on, and blocks marked incidental, in the immutable feedback Markdown, so `revise-plan` can see them.

## Acceptance criteria

- [ ] Every changed block in the split and unified diffs shows one of: traced card, suggested card, unplanned row, or incidental row.
- [ ] Unplanned rows offer Link to requirement, Mark incidental and Comment, each usable by keyboard with visible focus.
- [ ] Person-made links are labelled differently from agent links and are checked the same way.
- [ ] The file header shows traced and total changed lines, the number of requirements, and the number of unplanned blocks; the numbers match `context.coverage`.
- [ ] The file list marks files that have unplanned blocks; "Show unplanned only" filters files and block navigation.
- [ ] Messages for no links, unverifiable links and missing snapshots appear in the file header (no longer thrown away).
- [ ] Files that hit the link cap say so and aren't counted as unplanned.
- [ ] Commenting on an unplanned block, and marking one incidental, both appear in the exported feedback.
- [ ] Comment anchors, folding and line numbers are unchanged by the new rows.
- [ ] Light and dark modes keep the same layout.

## Out of scope (follow-ups)

- **Requirement → code:** a list of spec-delta requirements and scenarios with no linked code ("intent not implemented").
- **Goldfish check of links:** a fresh-context reviewer confirms each link actually implements its requirement. Today the agent grades its own work.
- **Keeping links after apply** (for example `openspec/changes/<id>/trace.json`), for intent history once code reaches the project.
- **Blocking apply** on unplanned code. This proposal only shows information.

## Open questions

1. Should "Link to requirement" offer only spec-delta requirements and scenarios, or also design decisions and tasks? (Proposed: spec deltas first, with design and tasks under "More".)
2. Is the 8-links-per-file cap still right? Should it count per block instead?
3. Should the incidental reasons be a fixed list or free text?
4. Should change-level coverage also appear in the Workflow "Generate, review and apply" step?
