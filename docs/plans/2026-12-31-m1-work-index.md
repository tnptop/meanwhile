# M1 · Recover selected work after a restart

**Proposal** · 2026-12-31 · [Design index](../README.md)

**Choose a few sessions, close the terminal and find them again tomorrow.** The index must remain usable without a large language model, a provider account or a running harness. Start from [M0](2026-12-31-m0-foundation.md).

**Run `meanwhile import` whenever you want to track another session.** Once a session is linked, you can read new messages from its source without importing it again. A new session needs your confirmation, even if it continues the same discussion.

## The first useful journey

1. Run `meanwhile import --manual` to choose which local sources to inspect. Select a Claude Code discussion and an OpenCode review. Leave an unrelated session unchecked.
2. Create the **Reporting** project and the **Correct repeat orders** task. Enter an objective or edit a suggested one. Keep the two discussions separate under that task.
3. Review the proposed links and confirm. Exit, close the terminal and open a new one in a different directory.
4. Run `plang list`. Find the task and use its stable identifier to inspect either conversation. Read the latest exchange and open earlier messages in that session.
5. Archive the task. Confirm that it leaves the default list, remains inspectable and can be restored without importing it again.

In this example, `meanwhile show t7` opens the task. Use `meanwhile show c3` to read the export review.

```text
Reporting / Correct repeat orders                         t7
Objective     Keep orders from different stores separate
Checkpoint    Review the sample export · imported note, 09:42
Activity      OpenCode review · last message, 10:08
Execution     Unknown · no current evidence

Conversations
  c2  Counting rule   Claude Code
  c3  Export review   OpenCode
```

The checkpoint comes from a note. The activity time comes from a message. Neither tells you whether the review still needs a reply.

## Build in order

### M1a. Persist the work index

**Start with a synthetic source.** Verify the database belongs to Meanwhile before migrating schema version 1 in a transaction. A fresh workspace and an upgraded workspace must reach the same schema. Test a failed migration and verify the original M0 index still opens.

| Record | Minimum information |
|---|---|
| Project | Local identifier and name |
| Task | Local identifier, project, title, confirmed objective and archive state |
| Conversation | Local identifier, project, optional task and display title |
| Session link | Conversation, source identifier, harness session identifier and evidence location |
| Observation | Source reference, observed value, evidence time when known and last check time |

A project may contain unassigned conversations. A task and its conversations belong to the same project. The user can group several sessions into one conversation or keep separate conversations under one task.

Identify each session by its source and harness session identifier. A session belongs to at most one conversation.

**Stop when the selected work survives a restart.** Use a test fixture to exercise preview, confirmation, cancellation and repeat import through the application core. Verify `list`, `show`, `archive` and `restore` from another directory. Keep the fixture out of the installed product. Leave real source discovery to M1b.

### M1b. Import selected work

**Offer two ways to select work.** Both lead to the same preview.

| Start from | Proposed grouping |
|---|---|
| Individual sessions | One conversation per session. Let the user group them or attach them to an existing conversation. |
| An existing anchor | One conversation for the sessions explicitly linked by the source. Show the links and let the user adjust them. A task is optional. |

**Select all matching groups with `*`.** Include parked groups and groups outside the short list. Keep unlinked sessions available for manual selection. Preserve project boundaries and existing task assignments. Ask which group owns a shared session. Save the confirmed batch in one transaction.

**Propose one task per anchor** when the note supplies an objective. Use the recognizable conversation title and the recorded objective. On confirmation, attach the task to the existing unassigned conversation or create a new conversation. A later import preserves the confirmed task and objective. Allow several conversations under one task through explicit selection.

An **anchor** is a source record for a stream of work. It can point to a history of sessions, an objective, a checkpoint or a working directory. Only suggest a group when the source supplies the links. Show missing or ambiguous references separately. Keep individual selection available even when the user has no anchors.

For example, a review continues across three sessions. The user imports two and leaves the third unchecked. A later import shows the two existing links and offers the third for confirmation. If the source later drops an association, keep the user's confirmed links.

**Preview before writing.** Start with the same project groups and titles as discovery. Number only the entries with linked history. Show the proposed conversation, project, history counts and last checkpoint when available. Keep the harness, source, title, session identifier and last known activity available through `details`. Show the full preview for moves and replacements. Read only the source metadata needed to identify candidates. If a title is unavailable, show the identifier. Do not index the full backlog.

Let the user create or select a project, create or select a task, or leave a conversation unassigned. Save one confirmed selection in one transaction. Cancel or roll back the whole selection if a required record cannot be saved.

| Situation | Expected behavior |
|---|---|
| Same source and session selected again | Show the existing conversation. Refresh the observation without duplicating the link or overwriting the objective. |
| Same title or ticket in two sessions | Keep both. Never infer a shared task from wording. |
| Session already linked elsewhere | Show the current destination. Require an explicit reassignment before moving it. |
| Claude transcript explicitly linked by OpenCode | Offer it once under OpenCode. If it already has a conflicting manual link, ask for resolution before saving. |
| Source inaccessible or format unsupported | Name the affected source and the gap. Other readable sources remain usable. |

#### Read each source in its own adapter

- **Claude Code.** Locate the selected session in its configured profile. Read the transcript one line at a time. Each complete line contains a JavaScript Object Notation (JSON) record. Flag an incomplete final line and keep earlier messages available.
- **OpenCode.** Read its local session and message records in read-only mode. Use an explicit session mapping to locate any linked Claude transcript. The OpenCode record remains usable if the additional transcript is missing.
- **Optional task notes.** Read the anchor and its session log when available. Show the objective and latest checkpoint with their source and date. Keep a generated summary distinguishable from an original message. The user confirms what becomes part of the task.

Do not execute commands found in a transcript, invoke a model or write back to the source. A missing mapping is unknown. General duplicate detection, grouping by meaning and automatic registration of future sessions are outside M1.

**Stop after a real import.** Verify both selection paths, including a conversation that spans a context reset. Select the same session through both paths and confirm it appears once. Restart and read the original exchanges without a running harness.

### M1c. Inspect activity and execution

**Start with conversational activity.** Show the latest dated user message and visible assistant reply separately for each conversation. Read both from the selected histories on demand. Do not substitute file modification time, session update time or import time for either event. Show those source timestamps in `--details`.

Compare absolute message times with the linked checkpoint date in the displayed local time zone. Omit the comparison when the latest message falls on the checkpoint date. If a conversation spans different checkpoint sources, show the separate notes and omit the comparison. Mark incomplete coverage and keep native OpenCode messages separate from linked Claude history.

**Keep three observations separate.** A worktree path records where files were checked out. A lease records which session the source says owns the work. Execution describes what the session is doing now. Show the source and time of each observation. If a worktree disappears or a lease expires, the conversation and its history links survive.

Meanwhile never claims, renews or releases a lease in M1. It never creates or removes a worktree. [Working in parallel](../design/2026-12-31-working-in-parallel.md) explains how a later partner could use this evidence.

**Read changes on demand.** Query only selected sessions for events after the requested time. Show the source and event time for each entry. If a transcript is missing, mark the gap. Show the last import time until the index can record the last successful history check. Keep events with unknown times separate. An empty result with missing sources cannot establish that nothing changed.

**Check execution separately.** Start with current sessions in the active Claude Code profile. Include sessions the user has yet to import. Attach project and conversation names by profile and full session identifier, even for archived tasks. Leave the index unchanged.

**Separate blocked jobs from live requests.** Count a blocked background job as waiting only when the check verifies a live process. Show blocked jobs with no reported process as one count and expand them in `--details`. A background job reported as working without a process stays visible as running between steps.

A process identifier alone, a recent message or a checkpoint is insufficient. Use `unknown` when a listed session has uncertain state. Keep unmatched imports in `--details` and coverage warnings in the summary. Distinguish a failed check from an empty list. Never infer that the whole machine is safe to suspend.

## Commands across M1

| Milestone | Proposed command | What the user can inspect or change |
|---|---|---|
| M1a | `list` and `show <id>` | List active tasks and unassigned conversations by project. Include archived work with `--archived`. Inspect the objective and linked conversations. |
| M1a | `archive <id>` and `restore <id>` | Change task visibility. Leave source history, acceptance and execution untouched. |
| M1b | `import` | Confirm selected sessions and their grouping. Use `show <id>` with a conversation identifier to read original exchanges and their sources. |
| M1c | `show <id> [--details]` | Compare the last dated user message and agent reply with the checkpoint. Inspect the sources in detail. |
| M1c | `changes --since <time> [--tasks \| --details] [--archived]` | Show the latest activity per conversation. Group by task to see the linked checkpoints. Use the detailed view for messages in time order. Identify unknown or missing coverage. |
| M1c | `running [--details]` | List running, waiting, idle and unverified sessions. Expand for identifiers, reasons and imports outside the live list. |

## Acceptance checks

Use synthetic records in a temporary workspace. Include an unselected session, two profiles, two sessions with the same title and an OpenCode session with a linked Claude transcript.

1. **Selectivity.** Cancel a preview. Confirm that no new work records exist. Import only selected sessions. Repeat the import and check the counts and identifiers.
2. **Continuity.** Restart from another directory with no credentials or model access. Confirm that the same tasks, associations, last exchanges and evidence locations are available. Verify archive and restore.
3. **Independence.** Simulate a missing worktree and an expired lease. Remove the optional notes source from the test configuration. Preserve the confirmed objective and conversation links. Make one transcript unavailable and verify that its conversation remains visible with a clear warning.
4. **Truthfulness.** Simulate a running session on an archived task and a stale process identifier on another task. Verify that `running` reports the first as running and the second as unknown. Check that four blocked jobs with no process leave the live waiting count at zero. Append an incomplete record after a message claiming that checks passed. Verify that `changes` shows the claim as a message and flags the gap.
5. **Isolation.** Compare the original source records before and after. Confirm that the import never changes them and that no unselected message bodies appear in the local index or diagnostic output.

**Exit criterion.** Recover the selected workplace without reopening the original terminal tabs. [Bearings](../design/2026-12-28-continuity-and-coordination.md#proposed-test-for-bearings) will add interpretation and the timed orientation test later.
