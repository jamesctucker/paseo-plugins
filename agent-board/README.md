# Agent Board

A [Paseo](https://paseo.sh) plugin: a full-week execution board for one person. Readable
Monday-through-Sunday day columns hold Jira, GitHub, Linear, and local prompt cards. Backlog
and live agents share a panel opened from the desktop rail or mobile dock. Complements a paper
bullet journal; it never replaces the tracker or the plan.

- **Mobile and narrow panes** show one full-width day. Use the arrows to change weeks
  and tap a date to switch days. The bottom dock opens **Backlog**, **Running**, **Needs you**
  and **Review**. Tap **+** to type a task. Closing Quick-add keeps your draft while the
  board stays open. The **…** menu contains **Select cards**, **Week review**, your added
  sources and **Integrations**.
- **Desktop week board**: three equal-width days fill a typical window, four on wide screens, and
  horizontal navigation reveals the rest without squeezing cards. Single arrows move a day;
  double arrows flip weeks and count neighboring live cards. Today is underlined, and each day
  carries a struck-through foot of what finished there.
- **Quick capture** saves to Backlog with Enter. Choose **Today** while typing or
  **Move to Today** immediately after saving. Tracker picks go straight to Today. Reminders and Markdown captures go to Backlog.
- **Run** opens the editable launch form from a card's play button. Blocked cards
  show their dependencies in detail. Starting an agent still requires confirmation in the form.
- **Drag the grip** beside a card's source to reorder it or move it to another day or Backlog.
  The line shows where it will land. Hold near the edge to scroll, or drop on the Backlog
  button or a compact day chip. Release outside a target or press Escape to cancel.
  Within a day, drag among siblings to reorder tasks, or past another issue to move the group.
  Between days, only the dragged task moves and joins its siblings at the destination.
- **Other ways to move** include long-pressing a card or tapping its grip, then tapping a day or
  row. A bar with **Next day** / **Next week** /
  **Backlog** buttons slides what is in hand, multi-select moves a set at once, and desktop
  arrow keys slide a day (the view follows across the week boundary), walk rows, and Escape
  puts the card down.
- **Carry-forward**: cards are never re-dated behind your back. On Monday the board asks once
  what to do with unfinished cards from before this week: onto Monday, into the Backlog, or
  leave them. On later days a separate once-daily prompt offers **Move to today** for unfinished
  cards from earlier this week. Leaving last week's cards does not re-ask every day.
- **Task cards**: every card is a task. One issue can fan out to several agents — add tasks from
  a card's detail screen or with `PROJ-142: fix the retry logic` in quick-add. Tasks sharing an
  issue render under an issue header (key, title, one status badge), reorder as a unit, archive
  one by one, and close out with a single archive-all.
- **Needs you** collects agent questions, permission requests, reminders and Linear chain
  stalls ("Yours" for a creative next-up, "Resumable" for a rote one), archived cards whose
  tracker issue still isn't Done, PRs awaiting your review or carrying change requests, and
  manual reminders from quick-add `! text`. Automatic gates self-clear when tracker state
  moves; the Needs you count includes them.
- **Agents panel**: all runs linked to active cards, including earlier runs. When multiple runs
  share a card, their run numbers distinguish them. The card shortcut prioritizes requests,
  then running agents, then undismissed results. It counts distinct requests per agent.
  A **question set** is one request with several prompts. Needs you counts each agent
  once and adds outstanding gates. Tap **Card** to see task details.
- **Questions** open in Paseo's native chat beside the week or full screen on a phone.
  Pick a request when several agents need input. Back returns through the picker or
  Needs you to the same day. **Open agent** opens the whole conversation. Board shows
  a prompt only when the live request contains a complete native form. Permissions,
  mixed or unsupported requests and clients without embedded chat open the exact agent.
  Offline or unverified requests cannot be opened. When a request changes or clears,
  the chat closes without assuming an answer was delivered.
- **Pod workers** appear under their linked lead, even in another workspace on the
  same host. A direct card link takes precedence. Worker questions open the worker’s
  conversation. An outstanding worker request keeps the finished lead available in
  Review and disables Accept until you resolve it. Board hides the normal chat composer
  and leaves answers, permissions, scope and staffing decisions to you in Paseo.
- **Run loop**: card → a short form (workspace, **pre-seeded editable prompt**, model,
  thinking level) with one Run button (Cmd+Enter on desktop). The workspace defaults to the
  card’s last active workspace or a new one for a fresh card. The picker also takes a repo path (checked before anything is created) or a
  PR worktree via SDK-native `checkoutSource`. The agent's first message is the prompt text,
  and the card mirrors the agent's state. Each tracker spawns on its own model lane (work for
  Jira, personal for Linear), overridable per run, and creative or unrouted Linear cards ask
  once before spawning. Finished agents land in Review; the Review screen shows each
  outcome, and Open jumps to the agent in Paseo.
- **Outcome review**: finished runs open a Review screen (queue on the left, outcome on
  the right): the agent's summary, changed files, agent-reported tests, CI, and open
  decisions. **Inspect** opens the agent, **Continue** sends a follow-up to the same
  agent, and **Accept** clears the run and finishes its card when no other run is live
  (undoable). Board-spawned agents end with a `HANDOFF` closing report (summary, tests,
  decisions); agents linked from elsewhere fall back to their final message. The board
  never runs tests, never writes to a tracker, and never merges a pull request.
- **Dependencies and handoffs**: cards can declare blockers in card detail (cycle-safe
  picker). A blocked card disables Run and names its live blockers; once every blocker is
  accepted, **Run with handoff** continues in the previous agent's workspace with its
  outcome in the prompt. Accepting a card with handoff-ready dependents offers to start
  them from the Review screen. Card rows carry quiet Blocked and Handoff chips.
- **Today focus**: a **Week | Today** toggle collapses the board to today's column beside
  the rail; the preference persists per host and the full week is one toggle away.
- **Week review**: opens the displayed week. It groups completed cards, accepted runs,
  open decisions from runs started that week and unfinished work planned for it. The
  current week also includes Backlog. The Command Center opens the current week.
  **Copy as markdown** pastes into the paper journal. Nothing is scheduled.
- **Chains**: a Linear card's detail shows its whole chain — every issue in the project with
  state, in delegation order — so a stalled chain's resume point is one tap away.
- **Desktop utility rail**: Backlog, Running, Needs you and Review sit above the brand icons you explicitly
  add through **Apps → Integrations**. Only one supporting panel opens at a time, docked on
  desktop and as a drawer on compact screens. Each brand icon opens its sheet — assigned Jira
  issues, open PRs assigned to, created by, or awaiting review from you, or your assigned
  Linear issues. Items already on the board show as added instead of duplicating.
- **Undo window**: archiving a card or closing out an issue shows an undo bar for about
  eight seconds — the action a toast can't carry.
- **Issue notes**: each issue (or PR) carries a memo that survives archiving — archive the
  card, re-add the issue next week, the note is back. Sibling task cards share the issue's
  note; prompt cards keep their own. Edit it on the card's detail screen; a page icon marks
  noted cards on the board.
- **Host CI and review posture**: a GitHub PR card whose latest run's workspace has the open
  PR shows the host-polled CI state (✓ / ✗ / …) and a Changes chip on the row, plus CI and
  review badges in detail — no token spend. Cards without a linked workspace keep the
  token-based fetch. Review data refreshes per tracker when the app
  returns to the foreground or its host reconnects. If a tracker fails, the panel labels
  its last available results as potentially stale. Each HTTP request times out after 10 seconds.
- **Zero write-back**: tracker status is a read-only badge. The board never mutates a tracker.
- **Attachment sources**: `Attach a Jira issue`, `Attach a GitHub PR`, and `Attach a Linear issue`
  in the composer resolve through the same search adapters the board uses. The integration must
  be added to Agent Board before its attachment search can read the tracker.

By default, board data (cards, day stamps, card→agent links, selected integrations) persists in a daemon-side settings document, so
it survives restarts and reloads. The Jira, GitHub, and Linear adapters (`search`/`list`/`get`)
sit behind one plain adapter interface.

## Shared boards

[Set up optional shared storage](SHARING.md) to see the same cards from several Paseo hosts.
The host picker selects where agents run. History names each run’s host, and live controls
stay with that host. Each daemon retains its own credentials, integrations and workspace settings.

## Install

```bash
paseo plugin add git:jamesctucker/paseo-plugins:agent-board
```

Or install from a local checkout:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/agent-board
```

## Setup

Open **… → Integrations** on mobile, **Apps** on desktop or **Manage Agent Board integrations** in the Command Center
and choose **Add** for each service you want to use. Fresh boards start with none added; updating
an existing board preserves its previous Jira, GitHub, and Linear channels. **Remove** hides the
channel and stops its source reads without deleting credentials or existing cards. Add it again
to resume.

### Personal capture

Both sources are optional per host. Choose a source in **…** on mobile or on the desktop rail.
Imports are local snapshots. Review the editable Run prompt before sharing context
with a model. Removing a source keeps imported cards, attached text and settings.

- **Apple Reminders** requires a Mac host with [remindctl](https://github.com/openclaw/remindctl)
  (tested against the 0.4.0 interface). Install with `brew install steipete/tap/remindctl`
  on the Mac running Paseo. For desktop hosts without a Reminders usage description,
  run `sh server/macos/install-reminders.sh` from this plugin's directory once
  (requires Command Line Tools and macOS 14+). This builds a local helper in
  `~/Applications`. Open **Choose lists** and click **Request access** on that Mac.
  If previously denied, allow **Agent Board Reminders** in System Settings →
  Privacy & Security → Reminders. macOS grants full access. The helper only
  supports permission checks, requesting consent and listing. In the picker, use
  **All lists** to filter by one list or **Lists A–Z** to reverse the group order.
  Searching and switching lists keep your checked reminders and note choices.
  **Add to Backlog** includes all checked reminders, even those hidden by a filter.
  Due dates never schedule cards. Finishing a card leaves the reminder untouched.
- **Markdown** uses **Choose folder** in Apps. Use a suggested Projects folder or
  pick an open workspace and enter a relative project folder. Saving opens the
  list immediately. Use **View projects** to reopen it. Each project uses `00 Top Note.md` with a leading
  `---` frontmatter block containing `status: active`, a single-line `next-action`
  and optional `priority`. Nested projects are included. Symbolic links, hidden
  subfolders and node_modules are skipped. Edit the new task title or attach the
  action and relative path to an active card. Changing the action creates another
  capture opportunity. The note body stays out of the prompt.

Open a source again to refresh it. Already imported items open their cards.
Archived items can be selected again. No source is modified or polled.

### Tracker credentials

Open Settings → Plugins → Agent Board (or **Set up** / **Configure** on a tracker row):

- **Site domain**: use `acme`, `acme.atlassian.net` or a pasted HTTPS URL. For a custom
  Jira host, set `AGENT_BOARD_JIRA_HOST` in the daemon environment to the exact hostname
  (for example `jira.company.test`) and restart the daemon. Redirects and ports are rejected.
- **Email + API token**: Atlassian API token (Basic auth)
- **Assigned JQL**: optional override of `assignee = currentUser() AND statusCategory != Done`
- **GitHub personal access token**: token with `repo` scope
- **Linear API key**: Linear personal API key
- **Spawn providers**: `provider/model` per lane — Jira cards (work lane, default
  `opencode/openrouter/moonshotai/kimi-k3`), Linear cards (personal lane), and a fallback for
  prompt and GitHub cards (default `opencode/deepseek/deepseek-flash`)

## Credential storage

The first settings read on the host migrates older tracker tokens to AES-256-GCM
ciphertext. The daemon keeps the key in `$PASEO_HOME/agent-board-private/key`
(default `~/.paseo/agent-board-private/key`). On macOS and Linux the directory and file
must be private to the daemon user. Protect this key separately when backing up the
host. A process running as the same user can access the key.

Credential fields open blank. Leave them blank to keep the current value, enter a
replacement, or select **Remove** and save. Changing the Jira site or email requires
a replacement or removal. If the key is lost, enter new credentials. Restoring a
backup of the previous plugin also requires its matching settings. Older backups
can contain plaintext tokens.

The Run form requests only the model for the selected card. It labels external issue text
as untrusted context. Review the editable prompt and any permission requests before proceeding.

## Develop

```bash
cd agent-board
npm install
npm run typecheck   # before every reload
npm test
./node_modules/.bin/vitest bench --run tests/board.bench.ts  # synthetic selector timings
paseo plugin reload agent-board
```

Requires Paseo `>=0.15.0`. MIT licensed; see `../LICENSE`.