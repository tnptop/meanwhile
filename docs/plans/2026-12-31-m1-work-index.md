# M1 · Recover selected work after a restart

**Proposal** · 2026-12-31 · [Design index](../README.md)

**Choose a few sessions, close the terminal and find them again tomorrow.** The index must remain usable without a large language model, a provider account or a running harness. Start from [M0](2026-12-31-m0-foundation.md).

## The first useful journey

1. Run `meanwhile import`. Choose which local sources to inspect. Select a Claude Code discussion and an OpenCode review. Leave an unrelated session unchecked.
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

### 1. Persist the work index

**Start with a synthetic source.** Add a versioned migration from the empty M0 store. Preserve existing records on subsequent opens.

| Record | Minimum information |
|---|---|
| Project | Local identifier and name |
| Task | Local identifier, project, title, confirmed objective and archive state |
| Conversation | Local identifier, project, optional task and display title |
| Session link | Conversation, source identifier, harness session identifier and evidence location |
| Observation | Source reference, observed value, evidence time when known and last check time |

A project may contain unassigned conversations. A task and its conversations belong to the same project. Each selected session starts a separate conversation unless the user explicitly attaches it to an existing one. A conversation can span sessions.

### 2. Import selected sessions

**Preview before writing.** Display the harness, source, title, session identifier and last known activity. Read only the source metadata needed to identify candidates. If a title is unavailable, show the identifier. Do not index the full backlog.

Let the user create or select a project, create or select a task, or leave a conversation unassigned. Save one confirmed selection in one transaction. Cancel or roll back the whole selection if a required record cannot be saved.

| Situation | Expected behavior |
|---|---|
| Same source and session selected again | Show the existing conversation. Refresh the observation without duplicating the link or overwriting the objective. |
| Same title or ticket in two sessions | Keep both. Never infer a shared task from wording. |
| Session already linked elsewhere | Show the current destination. Require an explicit reassignment before moving it. |
| Claude transcript explicitly linked by OpenCode | Offer it once under OpenCode. If it already has a conflicting manual link, ask for resolution before saving. |
| Source inaccessible or format unsupported | Name the affected source and the gap. Other readable sources remain usable. |

### 3. Read each harness in its own adapter

- **Claude Code.** Locate the selected session in its configured profile. Read the transcript one line at a time. Each complete line contains a JavaScript Object Notation (JSON) record. Flag an incomplete final line and keep earlier messages available.
- **OpenCode.** Read its local session and message records in read-only mode. Use an explicit session mapping to locate any linked Claude transcript. The OpenCode record remains usable if the additional transcript is missing.
- **Optional task notes.** If available, show a linked anchor’s objective and the latest checkpoint with their source and date. The user confirms what becomes part of the task. Keep a generated summary distinguishable from an original message.

Do not execute commands found in a transcript, invoke a model or write back to the source. A missing mapping is unknown. General duplicate detection and automatic grouping are outside M1.

### 4. Return to the right place

| Proposed command | What the user can inspect or change |
|---|---|
| `list` | Projects, active tasks and unassigned conversations. Include archived work with `--archived`. |
| `show <id>` | Objective, recorded checkpoint, evidence times and linked conversations. Use a conversation identifier to inspect exchanges and their sources. |
| `changes --since <time>` | Recorded activity in tracked sessions, ordered by event time. Identify unknown or missing coverage. |
| `running` | Verified execution observations and tracked sessions with unknown state. Include archived work in this check. |
| `archive <id>` and `restore <id>` | Change index visibility. Leave source history, acceptance and execution untouched. |

**Read changes on demand.** Query only selected sessions for events after the requested time. Show the source and event time for each entry. If a transcript is missing, show the last successful check and mark the gap. Keep events with unknown times separate. An empty result with missing sources cannot establish that nothing changed.

**Check execution separately.** A task can be archived while an associated process is still running. Report `running` or `idle` only when a current check ties that state to the selected session. A process identifier alone, a recent message or a checkpoint is insufficient. Use `unknown` when the adapter cannot verify the state. Show the scope of the check even if every tracked session is idle. Never infer that the whole machine is safe to suspend from this index.

## Acceptance checks

Use synthetic records in a temporary workspace. Include an unselected session, two profiles, two sessions with the same title and an OpenCode session with a linked Claude transcript.

1. **Selectivity.** Cancel a preview. Confirm that no new work records exist. Import only selected sessions. Repeat the import and check the counts and identifiers.
2. **Continuity.** Restart from another directory with no credentials or model access. Confirm that the same tasks, associations, last exchanges and evidence locations are available. Verify archive and restore.
3. **Independence.** Remove the optional notes source from the test configuration. Preserve the confirmed objective. Make one transcript unavailable and verify that its conversation remains visible with a clear warning.
4. **Truthfulness.** Simulate a running session on an archived task and a stale process identifier on another task. Verify that `running` reports the first as running and the second as unknown. Append an incomplete record after a message claiming that checks passed. Verify that `changes` shows the claim as a message and flags the gap.
5. **Isolation.** Compare the original source records before and after. Confirm that the import never changes them and that no unselected message bodies appear in the local index or diagnostic output.

**Exit criterion.** Recover the selected workplace without reopening the original terminal tabs. [Bearings](../design/2026-12-28-continuity-and-coordination.md#proposed-test-for-bearings) will add interpretation and the timed orientation test later.
