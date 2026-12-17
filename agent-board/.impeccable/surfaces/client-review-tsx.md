---
version: 1
slug: "client-review-tsx"
primary_target: "client/review.tsx"
related_targets: ["client/rail.tsx","index.client.tsx"]
---

# Surface brief: Review screen (Agent Board v2.0)

- **Mode:** Operate.
- **Audience:** James at the end of a work block, with several finished board agents. He wants to clear the queue without opening each conversation. North star: ten finished agents in five minutes.
- **Job:** For each finished run, understand what happened and what is unproven, then act: Inspect, Continue, or Accept.
- **Proof:** The outcome shows the agent's own summary, changed files with line counts, agent-reported tests, CI state, and decisions waiting on him. Agent-reported facts are labeled as reported.
- **Entry:** "Review N" in the Review lane of the Agents panel, and a Command Center item "Review finished agents". Finished rows in the panel keep opening the agent.
- **Constraints:** React Native primitives only, theme tokens only, Paseo-native and restrained. Zero tracker write-back. Accept never merges a PR. The card stays the unit of work. Quiet by default: nothing in the queue nags and counts are wayfinding.

## Direction contract

- **THESIS:** The review screen is a triage desk, not an inbox: each finished run resolves to a one-glance verdict (what happened, what changed, what is unproven, what waits on me) with three exits, and the queue advances itself. It refuses the category default of an activity feed that only tells you something finished.
- **OWN-WORLD:** The established Agent Board system: surface0 page, surface1 raised detail pane with a 1px border and radius 10, surface2 plus accent border for the selected queue row, 13 to 14px titles at weight 500, 11px section labels, mono for keys and paths, status colors only for pass, warn and fail. No new colors, faces or shapes.
- **STORY:** James opens Review with ten finished runs. The queue on the left lists each with its card title, key and signal chips. He selects the first and reads a two-sentence summary, the files it changed, the tests it reports, CI, and the decisions it left. He Inspects (the agent opens in Paseo), Continues (types what happens next), or Accepts (the run clears; its card finishes when no other run is live). The next run is already selected. The clear-cut ones never open a conversation.
- **FIRST VIEWPORT:** Full-width screen. Header row: "Review", a muted "3 of 10" progress, and a "Back to board" link at the right. Below it a 300px queue column on surface0 and a detail pane filling the rest. Queue rows: status dot, card title (13px, one line), a muted meta line (key, run number), up to three small signal chips; the selected row uses surface2 and an accent border. Detail pane from top to bottom: meta line (key, run, Finished or Errored, time), summary paragraph (14px), one signal strip of four stat cells separated by hairlines (Files, Tests, CI, Decisions), then the sections Changed files, Tests, CI and Decisions. A footer holds Inspect (secondary), the Continue input with Send, and Accept (accent, right).
- **FORM:** seed: none (pinned). The owner chose: "Full page: finished-run queue on the left, selected outcome (summary, files, tests, CI, decisions) on the right. Opens from the Review lane; advances to the next run after each Accept or Continue."
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## States

- Empty queue: "Nothing to review." with Back to board.
- Outcome loading: three quiet placeholder lines in the detail pane; actions disabled except Inspect.
- Outcome failed or no final message: say so in one line; Inspect still works.
- Errored run: Errored label in statusDanger, with the agent's error text above the summary.
- Many files: show eight, then "Show N more". A truncated file list says so.
- Overlong summary or decision: clamp at six lines with a "Show more" toggle.
- Compact layouts: the queue fills the width; selecting a row shows the detail with a "Queue" back control.
- Host offline: cached outcomes stay, with a muted stale note.

## Open decisions

None. Keyboard shortcuts are out of scope for this build: the pinned plugin SDK types do not expose actions.
