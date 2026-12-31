# Meanwhile · พลาง

**Focus on one conversation. Come back to the rest without losing your place.**

You leave for a meeting with several AI agents working on different tasks. When you return, one needs a decision, a fix has passed verification, and you’ve lost your place in a design discussion. Which conversation do you open first?

Meanwhile is a personal workspace for answering that question across projects and coding tools.

**Status** — The command-line interface (CLI) can import selected Claude Code and OpenCode sessions, organize conversations and read their original exchanges. Activity checks and Bearings are planned.

[Explore the vision and design](docs/README.md)

## Run from a checkout

Use **Node.js 26.8.1 or later** and npm. The `.node-version` file pins the development version. Run these commands in the repository root.

```sh
npm ci
npm run build
node dist/cli.js --help
node dist/cli.js list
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

## Import selected work

**Run `node dist/cli.js import` from the checkout.** If you installed the package, use `meanwhile import` or `plang import`. Press Enter for the first option at each choice. Type `q` to cancel.

1. **Choose sources.** Select `both` to check OpenCode for explicit links to Claude transcripts. A linked transcript appears under its OpenCode session. Selecting a single source limits discovery to that source.
2. **Find work.** Choose `sessions` or `anchors`. An anchor proposes a group from an existing task note and lane log. Use `/text` to filter, `/` to clear the filter and `n` or `p` for another page.
3. **Choose session numbers**, such as `1,3`. Individual sessions start separate conversations by default. Sessions selected from one anchor start together. Enter a conversation identifier such as `c2` to attach a continuation.
4. **Choose a destination.** For new work, enter a project name or an existing identifier such as `p1`. Enter a task name and objective, choose an existing task such as `t1`, or leave the task blank. A selection shares one project and task assignment.
5. **Review the preview.** Type `yes` to save ordinary links. Moving a session to a different conversation requires `move`. Replacing a standalone Claude link with its OpenCode session requires `replace`. Press Enter to cancel.

Run import again for new sessions. A refresh preserves the confirmed objective. Meanwhile keeps references and selected metadata in the local index. It reads messages from the original files on demand. It never launches a model or edits the source records.

### Inspect a conversation

Use `node dist/cli.js list` to find the identifiers in your workspace. These examples use the first conversation.

| Command after `node dist/cli.js` | Result |
|---|---|
| `show c1` | Latest exchange from each session and any available anchor checkpoint |
| `show c1 --all` | Earlier user and assistant messages in those sessions |
| `show c1 --linked` | The linked Claude transcript for an OpenCode session. Add `--all` for earlier messages. |

If the source disappears, the confirmed links remain visible. A missing note, unreadable transcript or incomplete record produces a warning. The source path identifies a local profile or store. Keep paths stable between imports.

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
