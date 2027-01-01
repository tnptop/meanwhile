# Meanwhile · พลาง

**Focus on one conversation. Come back to the rest without losing your place.**

You leave for a meeting with several AI agents working on different tasks. When you return, one needs a decision, a fix has passed verification, and you’ve lost your place in a design discussion. Which conversation do you open first?

Meanwhile is a personal workspace for answering that question across projects and coding tools.

**Status** — The command-line interface (CLI) can discover work, link selected Claude Code and OpenCode sessions, and show recent activity by task. It also lists current Claude Code sessions before you import any work. Live OpenCode checks and Bearings are planned.

[Explore the vision and design](docs/README.md)

## Run from a checkout

Use **Node.js 26.8.1 or later** and npm. The `.node-version` file pins the development version. Run these commands in the repository root.

```sh
npm ci
npm run build
node dist/cli.js discover
```

The first `list` creates `~/.meanwhile/index.sqlite`. Opening an older index upgrades it to **schema version 3**. Earlier executables cannot read the upgraded file. Set `MEANWHILE_HOME` to an absolute directory path to use a separate workspace. The CLI works offline after installation.

To try both command names in a temporary directory on macOS or Linux, run the following commands after building.

```sh
demo="$(mktemp -d)"
npm install --offline --install-links --prefix "$demo" --cache "$demo/cache" .
MEANWHILE_HOME="$demo/work" "$demo/node_modules/.bin/meanwhile"
MEANWHILE_HOME="$demo/work" "$demo/node_modules/.bin/plang" list
```

Both commands should show **No tracked work yet.** Run `npm run typecheck` and `npm test` to verify the build and test both installed commands in temporary workspaces.

## Find work before you import

**Run `node dist/cli.js discover`** from the checkout or `meanwhile discover` after installation. Discovery reads local metadata. It leaves the work index and source files unchanged.

| Command | What you see |
|---|---|
| `meanwhile discover` | A short list of projects with current work, parked work and unlinked sessions |
| `meanwhile discover SHOP-83` | Matches in project names, anchor names, objectives and session titles, including earlier titles in a group |
| `meanwhile discover SHOP-83 --details` | The checkpoint, repository key and linked sessions for those results |
| `meanwhile discover --anchors` | All readable notes and session groups from lane logs, including groups with a missing note |
| `meanwhile discover --all` | All discovery results. Add a search term to narrow the list. |

**Read the totals.** The header counts all matching projects, readable anchor notes and distinct sessions before the preview limit. A search or `--anchors` narrows the totals. Use `--all` to expand the same search. A note split across projects counts once. A lane without a readable note contributes its sessions only.

**Read the groups.** The first view shows up to four projects ordered by the latest note date or source update. A file change can affect this order even if nobody sent a message. It previews one parked item per project and shows the parked count. Use `discover --anchors` to see the rest. A parked note stays visible after you reuse its terminal.

- **History unavailable** means the note has no confirmed links. **Partial history** means only some links resolved. You can still search the note and import individual sessions.
- **Unlinked sessions** share a project with the other work in that directory. They stay separate even when they have the same title. Discovery excludes sessions covered by an explicit lane closure. You can still import those sessions individually.
- **State unknown** means Meanwhile found the group in a lane log but could not establish its status. The group remains available for import. Use `--details` to see any recorded progress and next action.
- **Coverage** includes Claude Code and OpenCode. Discovery cannot tell which terminal tabs are open or which agents are running. It does not read Codex sessions.

### How Meanwhile finds a project

**The starting directory suggests the project.** Meanwhile uses the OpenCode session directory or the first absolute working directory in the first 1 MiB of a Claude Code transcript. A later directory change leaves that choice intact. For a lane, the first linked session with a known directory supplies the default.

Meanwhile asks Git for the repository root and groups linked worktrees under the main checkout. If Git cannot resolve the directory, Meanwhile keeps the recorded path. When no directory is available, it uses a source key if available. A confirmed project assignment takes precedence on later visits.

### Give a repository a familiar name

Run `meanwhile name-project old-shop-v2 "Store team"`. Both names work in later searches. If two repositories have the same name, use the full key shown by `discover --details`.

This command saves the display name in the local index for this profile. It leaves imported projects and repository files unchanged. Discovery uses the directory name when it can match the source key to a known directory. Otherwise it shows the key or a shortened form.

## Import selected work

**Run `node dist/cli.js import` from the checkout.** If you installed the package, use `meanwhile import` or `plang import`. You can search in the same command, for example `meanwhile import SHOP-83`.

1. **Find the work.** Import opens the same project list as discovery. Type `/text` to search or `/` to clear the search. Use `d` to show or hide details. Press `a` to show all matches or return to the short list. This leaves the selection unchanged.
2. **Choose the work.** Enter a number for one item. Type `*` to select all matching groups, including parked groups and those beyond the short list. Select unlinked sessions by number. Notes without linked history have no number.
3. **Review the selection.** Each anchor with a recorded objective proposes a task. Check the task and conversation counts. Type `details` to see objectives, source paths and session identifiers. For one item, type `edit` to select fewer sessions, change the grouping or choose a destination.
4. **Type `yes` to save.** Press Enter at confirmation or type `q` at any prompt to cancel. Individual sessions and groups without an objective stay unassigned unless you choose a task.

**To organize earlier imports**, run the same search and select the groups again. Confirming creates tasks for eligible unassigned conversations and keeps their conversation identifiers. Existing tasks keep their objectives. To use a shared task, select one group, type `edit` and enter its task identifier, such as `t1`. Leave the task prompt blank to keep a conversation unassigned.

**To import a folder**, run `meanwhile import old-shop-v2` and type `*`. The search also matches titles and notes. Check the project names and counts before you confirm. Each new group gets its own conversation. Existing conversations keep their task assignments. If two groups share a session, choose which group keeps it. Meanwhile saves the entire selection together.

**If a project name matches an existing project**, enter its identifier, such as `p1`, or type `new` to create another. If links conflict, choose the destination conversation explicitly. Moving a session requires `move`. Changing a saved transcript or replacing a standalone Claude link requires `replace`. If both apply, confirm each action separately. Cancelling either prompt cancels the whole selection.

| Command | When to use it |
|---|---|
| `meanwhile import --anchors` | Browse all notes and groups from lane logs |
| `meanwhile import --sessions` | Find one session by title or identifier, including closed history |
| `meanwhile import SHOP-83 --all --details` | Inspect every match before choosing |
| `meanwhile import --manual` | Choose a source or select a batch across unrelated groups with the original step-by-step picker |

Run import again for new sessions. If several OpenCode sessions claim the same Claude transcript, Meanwhile skips the ambiguous link. A missing or ambiguous mapping preserves a saved transcript. Meanwhile stores references and selected metadata locally. It reads messages from the source files on demand. Import never launches a model or edits the source records.

### Inspect a task or conversation

Use `node dist/cli.js list` to find the identifiers in your workspace. A row such as `t3  c7  Review orders` shows both identifiers when a task and its only conversation share a title. Use `show t3` for the objective and `show c7` for the conversation.

**Parked** groups work whose linked notes report that state. A missing note leaves the task visible. Archiving a task is a separate choice.

**Read the activity times.** Each conversation shows the latest dated user message and visible assistant response across its selected sessions. Tool calls, thinking, system records and file updates do not count. A response time cannot tell you whether an agent is running.

**Compare the checkpoint.** Meanwhile uses the displayed local time zone to compare messages with the calendar date of a shared checkpoint. If the latest message falls on the checkpoint date, Meanwhile skips the comparison. Missing history or undated messages can make these times incomplete. Conversations with different notes keep separate checkpoints.

| Command after `node dist/cli.js` | Result |
|---|---|
| `show t1` | Objective, checkpoint and message times per conversation. Message text stays hidden. |
| `show c1` | Activity and the latest exchange from each session |
| `show t1 --details` or `show c1 --details` | Note progress, paths, session identifiers, import metadata and precise message times in UTC |
| `show c1 --all` | Earlier user and assistant messages in those sessions |
| `show c1 --linked` | The linked Claude transcript for an OpenCode session. Add `--all` for earlier messages. |

**Source metadata** in `--details` reflects the last import. Meanwhile reads message times from the selected histories each time you run `show`. The OpenCode view uses its native messages. Use `--linked` to inspect the Claude transcript separately.

If the source disappears, the confirmed links remain visible. A missing note, unreadable transcript or incomplete record produces a warning. The source path identifies a local profile or store. Keep paths stable between imports.

### Check activity across conversations

```sh
node dist/cli.js changes --since 2026-12-20
node dist/cli.js changes --since 2026-12-20 --tasks
node dist/cli.js changes --since 2026-12-20T09:30:00+07:00 --details
```

**Choose a starting point.** A date includes the start of that day in your local time zone. A timestamp requires a time zone offset or `Z`. It includes only messages after that instant.

**Read the latest activity.** Each row shows the latest message time, the conversation, the number of messages in the period, the last speaker and the source. The most recent conversation appears first. Add `--details` to read short excerpts in time order with exact times in UTC and session identifiers.

**Catch up by task.** Use `--tasks` to group matching conversations by project and task, most recent first. Each conversation shows who spoke last, when they spoke and any current checkpoints. The date filter applies to messages. A checkpoint can be older than the period. Conversations without a task appear under their project.

Use `--tasks` for checkpoints or `--details` for message excerpts. Both views support `--archived`.

**Check coverage.** Meanwhile reads the sessions you imported, including parked work and conversations without tasks. Add `--archived` to include archived tasks. New messages in those sessions appear automatically when you run the command. Import new sessions separately.

Messages without usable times appear separately because they may fall outside the period. For missing or damaged histories, Meanwhile shows a warning and the last import time. The index does not record when a transcript was last read successfully.

### Check what is running

```sh
node dist/cli.js running
node dist/cli.js running --details
```

**You can run this before your first import.** Meanwhile asks the installed Claude Code CLI for the [current sessions in the active profile](https://code.claude.com/docs/en/agent-view#list-sessions-as-json) with `claude agents --json`. The command leaves the work index unchanged.

- **Imported sessions** appear under their project with the conversation name and IDs. A match requires the same profile and full session identifier. Archived work stays visible.
- **Not imported** lists other sessions by folder and name when available. A session without an identifier can appear here too. Meanwhile never assigns a task based on the name or folder.
- **Details** adds identifiers and the reason for each state. Earlier imports missing from the live list appear separately here. Their absence cannot establish that they closed.

| State | What the check found |
|---|---|
| Running | Claude Code reports a busy interactive session or ongoing background work. A working job with no reported process appears as `between steps`. |
| Waiting | A live process is waiting for input or its background job is blocked. |
| Idle | A live session explicitly reports that it is idle. |
| Unknown | A listed session has conflicting reports, an unverified process or an unrecognized state. |

**Blocked jobs without a process** appear as a separate count below the live sessions. Use `running --details` to see their names and job identifiers. The listing alone cannot tell you whether they still need attention.

**Check the scope before closing your laptop.** A failed listing produces a warning. An empty listing means Claude Code reported no sessions for this profile. Other profiles, harnesses and independent processes may still be working.

**OpenCode is outside this check.** The imported database and linked Claude transcript cannot confirm current execution. OpenCode reports [active sessions for a specific server](https://opencode.ai/docs/build/api). Meanwhile avoids calling `opencode api` automatically because that command [can start a background service](https://opencode.ai/docs/troubleshooting/).

### Local sources

Set an absolute path to override a default. The anchor reader uses explicit session identifiers and transcript paths from the log. When a link is missing or ambiguous, select the session directly.

| Source | Default | Override |
|---|---|---|
| Claude Code profile | `~/.claude` | `CLAUDE_CONFIG_DIR` |
| OpenCode database | `$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db` | `MEANWHILE_OPENCODE_DB` |
| Task notes | `task-anchors/` inside the Claude profile | `MEANWHILE_ANCHORS` |
| Lane logs | `lanes/` inside the Claude profile | `LANES_ROOT` |

## Try a populated index without real sessions

**Use the synthetic example in the checkout.** The example creates its own temporary workspace and prints its path. The installed package excludes test data. Run the following commands in the repository root after building.

```sh
example="$(node test/example.mjs)"
MEANWHILE_HOME="$example" node dist/cli.js list
MEANWHILE_HOME="$example" node dist/cli.js show t1
MEANWHILE_HOME="$example" node dist/cli.js show c2
```

The example has two conversations under task `t1` and one unassigned conversation. Try `archive t1` with the same workspace. The unassigned conversation stays visible. Use `list --archived` to find the task and `restore t1` to bring it back. Archiving leaves all session links intact.

## Bearings · ตั้งหลัก

Ask *“What changed while I was away?”* The first feature, **Bearings**, will give you a read-only briefing. You can follow any item back to the conversation or evidence behind it.

> **One decision before 12:00**
>
> The team changed how we count repeat orders. The export still uses the old rule. You can request a corrected file until noon or hold delivery until 13:45.
>
> **Reporting team unblocked**
>
> The fix you merged passed verification. The reporting team can resume its work.
>
> **Where you left off**
>
> You were comparing two retry strategies. The open question was whether a retry could send the same notification twice.

You can ask why the export is affected, open the test result, or return to the exact exchange where you paused. If Meanwhile cannot verify whether a task is still running, the briefing should say so.

## Nomenclatures

| | English | Thai |
|---|---|---|
| Workspace | Meanwhile | พลาง · `plang` |
| First feature | Bearings | ตั้งหลัก · `tanglak` |

In the proposed command line, either workspace name pairs with either feature name. `meanwhile bearings` and `plang tanglak` would open the same briefing, regardless of your language settings.

## Design principles

- **Keep conversations separate.** A question about another project should leave your current discussion in place.
- **Preserve the trail.** Keep the original exchange available when an agent starts with fresh context.
- **Respect decisions.** An agent’s suggestion stays a suggestion until you accept it. Approval applies only to the work it covers.
- **Keep the workspace portable.** Changing a model, coding tool, or terminal should leave your work history intact.

## The first test

After two hours focused on one problem, can you tell what changed, what needs your judgment, and what can continue without you?

The goal is **30 seconds after the full briefing appears**, without reopening every conversation. We’ll measure preparation time separately.
