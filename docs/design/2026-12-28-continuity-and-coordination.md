# Continuity and coordination

**Accepted** · 2026-12-28 · Revised 2026-12-31 · [Design index](../README.md)

**You should always know which conversation you are in, what it is trying to achieve and what its agent may do.** Meanwhile should handle the session and working directory behind that conversation.

The accepted principles cover conversation boundaries, continuity and user control of scope. The first release targets a read-only briefing. The examples below also cover later interactions.

## Ask, capture or switch

You are investigating duplicate notifications. A question about the orders export occurs to you.

| You say | Response | Where you end up |
|---|---|---|
| “Did the export pass its checks?” | **Ask.** Retrieve the result and show its source. | Still discussing notifications. |
| “Leave a note for the export task to check store identifiers.” | **Capture.** Save the thought and show its destination. The note gives no permission to edit the export. | Still discussing notifications. |
| “Let’s work on the export.” | **Switch.** Open the export discussion at its checkpoint. Its ownership and execution state stay the same. | In the export conversation. |

If the destination is unclear, stay in the current conversation. Ask before saving a note to an uncertain destination. Keep unrelated history out of the new discussion.

## Separate the work from the conversation

**A task covers one outcome you can accept, pause or abandon independently.** For example, a feasibility study can conclude that a replacement is possible. Delivering that replacement is a separate commitment.

| Question | Where to look |
|---|---|
| What outcome did we agree on? | The task brief and the instruction that set its scope. |
| Why did we choose this approach? | The decision and the original exchange behind it. |
| Where did we stop? | The latest checkpoint and any unresolved question. |
| Who can still act? | The recorded owner and a current check of the running process. |
| Did the change work? | The affected output and verification results. |

A single task can span many sessions. A discussion can also reveal work that belongs elsewhere. Keep a link to that discovery without silently adding it to the brief.

See [Three conversation lifetimes](2026-12-28-conversation-lifetimes.md) for how readable history can survive a change in model context.

## Preserve the meaning of a decision

Suppose an agent recommends limiting concurrent exports to two. It saves the recommendation in a plan. A second agent reads the plan and tells you that you set the limit.

**The missing evidence is your acceptance.** A later summary can help locate the proposal. To say you approved it, the agent needs the exchange in which you did so. A correction should remain linked to the earlier claim so that a new session can tell which instruction applies.

When a meeting changes an assumption, the partner can point the affected task to the source. The task agent checks the impact against the current brief. It can continue work already covered by your instructions and the project’s rules.

If the change may conflict with your intent or increases the consequences of a mistake, surface that concern before proceeding with the affected action. An approved local preview gives no permission to replace a file used by three teams.

## After a restart

**Proposed recovery behavior**

**Restoring a question does not restore the ability to answer it.** Imagine that an agent asked to publish a corrected file just before a disconnect.

1. If the original request is still waiting, show the exact action, target and current evidence.
2. If only the transcript survives, show the question as history. Keep the reply control unavailable until the agent can verify a live request.
3. If you already answered but delivery is uncertain, check the destination before considering another attempt. Avoid sending the answer twice.

The same distinction matters before closing a laptop. A checkpoint can preserve unfinished work while an agent is still running. Report any process whose state cannot be verified.

## Proposed test for Bearings

**Can you regain your bearings in 30 seconds after the full briefing appears?** This is a target to test.

1. Choose five or six tasks across projects. Include a pending decision, a dependency and a quiet task. Record what you already know.
2. Focus on one problem for two hours. Let the briefing agent observe permitted sources without changing work.
3. Ask what changed, what needs your judgment and what can continue. Include older unresolved decisions. Show the last check time and any missing evidence.
4. Start the reading clock once the complete briefing appears. Name the outstanding decisions and next actions. Check them against original exchanges and actual results.
5. Repeat with no terminal tabs open. Test a real restart separately before claiming recovery works.

The proposed pass criteria are no missed approvals, no invented permissions and at most one false alert. Record time to first useful content and time to full display separately. If you read while the answer arrives, record that too.

## Open questions

- When should the partner check other tasks for effects of a new decision?
- Which findings should interrupt a focus period, and which can wait for the next checkpoint?
- When would automatic switching save enough effort to justify a mistaken change of conversation?
