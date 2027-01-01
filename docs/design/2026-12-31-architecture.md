# A local work index for Bearings

**Proposal** · 2026-12-31 · [Design index](../README.md)

**Build a standalone terminal application.** Meanwhile owns the [work index](../adr/0001-own-the-work-index.md). Existing coding tools keep running the work. The first two milestones must work offline with no model credentials.

## One process

The command-line interface (CLI) calls the application core directly. The core reads selected evidence through source adapters and saves the user's organization in a local store.

```text
Terminal · meanwhile or plang
              │
        Application core
          ├── Work index ──────── SQLite
          └── Source adapters ──┬─ Claude Code
                                ├─ OpenCode
                                └─ Optional task notes
```

| Choice | Why start here | Revisit when |
|---|---|---|
| TypeScript on Node.js | Share types between the CLI, core and adapters. Use one runtime for development and tests. | A required integration cannot run in the selected environment. |
| One process with separate modules | Function calls keep setup small. Index updates happen when the application runs. | A client must connect remotely or work must continue while the CLI is closed. |
| SQLite | Save a task and its selected session links together. Reopen the same index from another directory. | Multiple writers or a new storage requirement change those assumptions. |
| Read-only source adapters | An import can leave existing tools and their history untouched. | A later feature needs a separately authorized action. |

No web server, background watcher or agent runtime is required for these milestones. Pi remains a candidate for later conversations. The choice of model must leave task identity unchanged.

## Keep the core usable without a terminal

**Return data and decisions from the core.** Keep prompts, row numbers, terminal formatting and output in `cli.ts`, `*-cli.ts` and `terminal.ts`. The source tree stays flat.

1. **Discover.** `searchWork` in `discover.ts` returns every match, the totals and the groups eligible for import. The terminal decides how many rows to show.
2. **Choose.** `proposeImport` in `selection.ts` returns a selection or identifies a decision the caller must make. A caller can resolve conflicting links without parsing terminal text.
3. **Confirm.** `previewImport` and `previewBatch` in `import.ts` validate the selection. Only confirmation writes the records.
4. **Inspect.** `listWork` returns the recorded anchor state. `readNotes` and `readHistory` expose the underlying evidence and gaps.

See [the test client](../../test/headless.mjs) for a complete example. The journey test runs it with a disposable profile and verifies that it writes nothing to the terminal.

## What belongs where

| Owner | Data | Rule |
|---|---|---|
| Meanwhile | Project names, task identifiers, confirmed objectives, archive state and conversation links | A refresh cannot overwrite a user decision. |
| Harness | Session identifier, original messages, tool records and linked transcripts | Read selected evidence on demand. Identify its source and time. |
| Optional task notes | Suggested objectives, checkpoints, session associations, worktree paths and ownership records | Show their origin. Let the user review a suggested grouping. Leave ownership with its source. |

Keep a last-known title, activity time and source reference for each selected session. Leave full transcripts in place. Private local storage belongs outside the checkout by default. Never put raw messages or credentials in diagnostics.

## Follow one import

1. **Choose.** The CLI shows candidate sessions from the sources the user selected. Browsing leaves the index unchanged.
2. **Preview.** An adapter returns the source, session identifier and available metadata. The core finds any existing link for that source and identifier.
3. **Confirm.** The user chooses a project and optionally assigns the conversation to a task. The core saves the confirmed records together.
4. **Return.** The CLI reads the index immediately. On inspection it asks the right adapter for current evidence. If the source is unavailable, it shows the last observation and when it was made.

## Keep identity explicit

**A source is one configured harness profile or store.** Give it a stable local identifier. Within a source, use the harness session identifier. A path helps locate evidence. A matching title, path or ticket never joins sessions.

For the first release, treat each selected session as distinct. If OpenCode explicitly references a Claude transcript, treat that file as evidence belonging exclusively to the OpenCode session. Omit it from the Claude Code picker when the mapping is known. If the mapping is missing, do not guess from similar text.

An optional notes adapter can propose one conversation for the sessions explicitly linked to an anchor. A later import can propose new links. The user confirms each selection. The [M1 plan](../plans/2026-12-31-m1-work-index.md) covers retries and conflicts.

## Keep observation separate from judgment

The work index can show a recorded checkpoint, the last message and whether execution can be verified. It cannot infer that the recipient accepted a delivery or that a question still blocks work. A future partner should be able to cite the same records the user can inspect.

**Next step** — [Organize work using a synthetic source in M1a](../plans/2026-12-31-m1-work-index.md#m1a-persist-the-work-index).
