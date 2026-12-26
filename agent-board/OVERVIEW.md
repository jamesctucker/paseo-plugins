# Agent Board

Agent Board is a full-week execution board for one person. The main pane shows three readable day columns in a typical window and four on wide screens, with horizontal navigation across Monday through Sunday. Cards come from Jira, GitHub, or Linear, or are written as prompts. The desktop rail or mobile dock opens a shared panel for the Backlog or for agents linked to active cards, grouped into Running, Needs you and Ready for review. It is an execution surface, not a tracker mirror and not a planning app.

Every card is a task. When one issue fans out to several agents, each task gets its own card, and cards that share an issue render together under a small issue header. Add tasks from a card's detail screen, or with quick-add syntax like `PROJ-142: fix the retry logic`. Tasks archive one by one; a group action closes out the whole issue.

It complements a paper bullet journal instead of replacing it. You plan the week by moving cards from the Backlog onto days, run a card as an agent, and review what finished. Quick-add defaults to Backlog. Choose Today while typing or Move to Today after saving. A card in hand moves by tapping a day, and the Next day, Next week, and Backlog buttons slide it without a second gesture. Tracker sheets add straight to the current day. Apple Reminders and Markdown captures go to Backlog. Every day keeps the same readable width, and today's column carries an underline so the day reads at a glance.

Tap a question on a card or in Needs you to open the requesting agent’s conversation. On supported clients you can answer in Paseo’s chat beside the week or full screen on a phone. Back returns to the same day. Permissions, mixed requests and unsupported forms open the full agent. Worker requests stay with their lead’s card and open the worker’s conversation.

Needs you counts each agent awaiting input once and adds outstanding gates. Chain stalls surface from your Linear projects (a creative next-up reads "Yours", a rote one "Resumable"), archiving a card whose issue is not Done in its tracker parks a quiet reminder until it moves, pull requests waiting on your review or carrying change requests appear, and quick-add `! text` writes a manual reminder for everything no machine can detect. Automatic gates clear themselves when the tracker state moves; manual gates clear when you check them off. The Needs you count includes these items.

Finished runs open a Review screen: the queue on the left and the selected run's outcome on the right. The outcome gathers the agent's summary, the files it changed, the tests it reports, CI when the branch has an open pull request, and the decisions it left for you. Inspect opens the agent in Paseo, Continue sends a follow-up to the same agent, and Accept clears the run and finishes its card when no other run is live. The queue advances after each action. Accepting never writes to a tracker and never merges a pull request.

Cards can also depend on other cards. Blockers are picked in card detail, and a blocked card names what it waits on. Once every blocker is accepted, Run with handoff continues in the previous agent's workspace with its summary, changed files and open decisions carried into the prompt. Accepting a card with dependents ready offers to start them from the Review screen. These links are board-local and are never written to a tracker.

Choose Today to focus on today’s cards and Week to return to the week. The board remembers this preference per host. Week review shows the displayed week’s completed cards, accepted runs, open decisions and unfinished work. Copy as markdown exports the same week for the paper journal. Nothing is scheduled.

## How it works

By default the board keeps its own local document on the daemon (cards, day stamps, card to agent links). Jira, GitHub, and Linear are read through search, list, and get adapters behind one interface, so keys and pull references resolve to cards and bodies seed the agent prompt. The board never writes back to a tracker; status appears as a read-only badge on the card.

On mobile and in narrow panes, the bottom dock opens Backlog, Running, Needs you and Review. Tap + to open Quick-add. Closing it preserves your draft while the board stays open. Open the … menu for Select cards, Week review, your added sources and Integrations.

On desktop, the utility rail at the board's right edge combines Backlog, Running, Needs you and Review buttons with the official brand icons for integrations you explicitly add. One supporting panel opens at a time, docked beside the board on desktop and overlaid as a drawer on compact screens. Each brand icon opens its channel sheet: assigned Jira issues, open pull requests assigned to, created by, or awaiting review from you, or your assigned Linear issues. Compact layouts use a strip of day chips for the week.

Running a card opens a short form: workspace, prompt, model, and thinking level, with one Run button at the bottom. The workspace defaults to the card’s last active workspace or a new one for a fresh card. The picker also offers a repo path (checked before anything is created) or, for GitHub pull request cards, a fresh worktree checked out at the pull request. The prompt is pre-seeded with the issue context, so you can shape the first message before anything runs. Each tracker spawns on its own model lane (a work model for Jira, a personal model for Linear, a fallback for everything else), configured in settings. The form can override the model and, when the model offers levels, its thinking level for that one run. On desktop, Cmd+Enter runs. Linear cards carry their `Route:` doctrine line as a badge, and running a creative or unrouted card asks once first. The card then mirrors its agent's live state, including elapsed time, and finished agents land in Review for a verdict.

A Linear card's detail screen shows its chain: every issue in its Linear project with state, in delegation order, so the resume point is one tap away.

Agents started from the board end their work with a short closing report: a summary, the test commands they ran, and any decisions they need from you. The Review screen reads that report. An agent linked to a card from elsewhere falls back to its final message, and questions are inferred from plain prose only. Test results are reported by the agent and labeled that way; the board does not run tests.

Each Monday the board asks once what to do with unfinished cards planned before this week: move them onto Monday, drop them into the Backlog, or leave them where they are. On later days, a separate once-daily prompt offers Move to today for unfinished cards from earlier this week. Nothing is re-dated behind your back, and leaving last week's cards does not re-ask every day. Archived cards appear in a struck-through foot under the day they finished on, and every archive offers an undo bar for a few seconds after it lands, since a toast cannot carry the action. Each day column counts what finished that day, and an emptied day reads as cleared rather than blank.

## Setup

Open … then Integrations on mobile, or Apps on desktop. Apple Reminders uses remindctl on a Mac host. Choose your lists, then select incomplete reminders and decide which notes to include. Markdown reads active next actions from project top notes in a selected workspace folder. Capture a new task or attach an action to an existing card. Both sources remain read-only.

Jira, GitHub and Linear are also available in the Integrations catalog. Fresh boards start with no integrations added. Existing boards keep their previous channels when updated. Removing an integration hides its channel and pauses tracker reads while preserving its credentials and existing cards.

Open Settings, Plugins, Agent Board to configure:

- **Site domain**: your Atlassian site domain, for example `acme`, or the exact hostname configured in the daemon’s `AGENT_BOARD_JIRA_HOST` environment variable for a custom site. Jira requires HTTPS without an explicit port.
- **Email and API token**: an Atlassian API token for that account.
- **Assigned JQL**: optional override of the default assigned-to-me list.
- **GitHub personal access token**: a token with repo scope.
- **Linear API key**: a Linear personal API key.
- **Spawn providers**: the `provider/model` per lane: one for Jira cards (the work lane), one for Linear cards (the personal lane), and a fallback for prompt and GitHub cards, for example `opencode/deepseek/deepseek-flash`.

The daemon encrypts tracker credentials on first use. Settings opens with blank credential fields. Leave a field blank to keep its saved value, enter a replacement or select Remove and save. The daemon user can access the private key stored under its Paseo home. The Run form requests just the model for your card and labels external tracker content in the editable prompt. Open permission requests in the agent to review the full operation.

Requires Paseo 0.15.0 or later on the daemon. Works on desktop and mobile clients.

## Capabilities and limits

- Quick-add accepts a Jira or Linear key (`PROJ-142`, `ENG-5`), a GitHub pull reference (`owner/repo#123` or a pull URL), or plain text as a prompt card. Append a colon and a task name (`PROJ-142: fix the retry logic`) to add a named task under the issue. Bare keys try Jira first, then Linear; pull references resolve to the real PR title when the GitHub channel is configured. Prefix with `!` to write a manual "Needs you" reminder instead of a card. Press Enter to save to Backlog or select Today to schedule immediately.
- Gates read fresh tracker state when the board opens, when a card archives, on refresh, and when the app foregrounds or the host reconnects. Each tracker refreshes independently. If a request fails, Review keeps the last available results and shows a warning.
- A GitHub PR card whose latest run's workspace has the open PR shows the host-polled CI state and review posture on the row and in detail, without spending the GitHub token; cards with no linked workspace keep the token-based fetch.
- Changed files in an outcome come from read-only git in the run's workspace. A worktree reports the diff against its base branch; a shared checkout reports uncommitted changes, which can include other work. Outcome CI needs a GitHub personal access token and an open pull request for the branch. Accept is undoable from the same undo bar as archive.
- Dependencies are board-local card links with cycle prevention; a handoff always starts with you.
- Each issue carries a memo keyed to the issue identity, so it survives archiving and returns when the issue returns. Task cards under one issue share its note; prompt cards keep a note of their own that dies with the card. Edit on the detail screen; a page icon marks noted cards on the board.
- Chain gates and the chain section come from Linear projects: the project is the chain and blocked-by relations give the order. Jira has no equivalent yet.
- The composer attachment sources `Attach a Jira issue`, `Attach a GitHub PR`, and `Attach a Linear issue` resolve through the same search adapters, so a snapshot can ride any prompt. An integration must be added to Agent Board before its attachment search can read the tracker.
- Drag a card by its grip to reorder it, schedule it on a day or park it in Backlog. The line marks the insertion point. You can also tap the grip or long-press the card and then tap a day. While a move is armed, desktop arrow keys slide it a day, walk it a row at a time, and Escape puts it down. Multi-select moves several cards at once. On desktop, single arrows move a day and double arrows flip weeks and show neighboring live-card counts. On mobile, use the arrows to change weeks and tap a date to switch days.
- The board reads and writes its own document and reads the trackers through the configured tokens. It never mutates a tracker. Optional shared storage lets multiple hosts use the same cards, notes, dependencies, schedule and run history. The selected host runs agents and shows live activity. Switch to the host named on a previous run to inspect it. If shared storage goes offline, the last snapshot remains readable until the connection returns.