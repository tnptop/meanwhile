# Three conversation lifetimes

**Proposal** · 2026-12-28 · Revised 2026-12-31 · [Design index](../README.md)

**You can keep a conversation for longer than a model can hold it in memory.** Meanwhile proposes three roles with different reasons to remember. A single coding tool could support all three.

## Who do you talk to?

| Role | Example | How long the conversation lasts |
|---|---|---|
| Partner | “What changed across my projects while I was in the meeting?” | Across workdays and projects in one workspace. |
| Task agent | “Walk me through the two ways a retry can send a duplicate.” | For the life of one deliverable, even across sessions. |
| Worker | “Reproduce the timeout with a test receiver and report what it accepted.” | For a bounded assignment, with its evidence available for inspection. |

**Stay with the task agent when you need detail.** It can compare worker reports, verify a claim or redirect an investigation. You can inspect the worker’s original exchange if the summary leaves out a condition that matters.

A worker might discover a separate problem. If you decide to pursue it, start a new task and link the finding. The discovery alone does not change the original assignment.

## What each role needs to remember

The **history** is what you can scroll through. The **context** is what the model receives for its next response. The **work record** says what was requested, what happened and which evidence supports it.

Imagine the partner needs to tell you whether a retry is safe. It can retrieve the test result and the unresolved question. The full debugging conversation stays with the task. You can still open the original messages.

## How context grows over time

Read the charts from left to right. Height represents the amount of input the model receives. A vertical drop marks a context refresh. A square marks the end of an assignment. The shapes illustrate the proposal. They show no measured token counts or fixed thresholds.

### Partner

The history remains continuous. After a refresh, the model starts with the current overview, unresolved decisions and relevant recent exchanges.

```text
Context
           ╱│        ╱│        ╱│
          ╱ │       ╱ │       ╱ │
         ╱  │      ╱  │      ╱  │
 Base ──╱   └─────╱   └─────╱   └───
       ──────────────────────────────► Time
```

### Task agent

Refresh at a useful stopping point. Once you authorize implementation, the agent can start with the design decision and its supporting evidence. During an investigation, keep related evidence together while space permits.

```text
Context
                       ╱│
            ╱│        ╱ │       ╱│
           ╱ │       ╱  │      ╱ │
 Base ────╱  └──────╱   └─────╱  └──
       ──────────────────────────────► Time
        Design    Implementation   Review
```

### Worker

A worker returns a result and stops. A follow-up may benefit from the same worker’s history. Independent reviewers can each start with the assignment and the evidence they need.

```text
Context
                       ╱■
            ╱■        ╱         ╱■
           ╱         ╱         ╱
          ╱         ╱         ╱
       ──────────────────────────────► Time
        Review   Investigation   Tests
```

## What a reset must preserve

**A pending decision stays pending.** Suppose an agent asks to publish a corrected export. A context refresh must preserve the exact question and the fact that you have yet to answer.

1. Save a checkpoint with the objective, current step, decisions, open questions and references to the original exchanges.
2. Check that the last completed step and any outstanding requests are present. If the checkpoint fails, retain the existing context and report the failure.
3. Rebuild the model input from the current instructions, checkpoint and relevant evidence. Keep the earlier messages available to the reader.
4. Before continuing work, check who still owns it and whether any pending request can still receive a reply.

Recovering a discussion and recovering a running process are separate problems. See [what happens after a restart](2026-12-28-continuity-and-coordination.md#after-a-restart).
