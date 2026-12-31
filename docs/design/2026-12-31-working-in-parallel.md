# Working in parallel

**Proposal** · 2026-12-31 · [Design index](../README.md)

**Let people and agents work independently on the plan they agreed to.** Bring them back together when evidence calls that agreement into question. This proposal describes future coordination. [M1](../plans/2026-12-31-m1-work-index.md) only records and displays evidence.

## What stays separate

Two engineers are working on the same report. One is checking how the team counts repeat orders. The other is improving export speed. They share a project and a definition of a repeat order. Each needs room to explore ideas without the other discussion filling their context.

| Question | What answers it |
|---|---|
| Which discussion am I continuing? | The conversation and its linked sessions. |
| Where can I change files independently? | A dedicated Git worktree when the work needs one. |
| Which session has claimed this work? | The source's ownership record and the last check of that claim. |
| Is anyone still working on it? | A current execution check tied to that session. |

A review may need a separate checkout to inspect a particular revision. A planning discussion may use the existing checkout. Either conversation can outlive its checkout and continue in another session.

Separate worktrees protect local edits. Both changes can still pass their own tests and combine into a report that counts orders incorrectly. That risk is why the team agrees on the counting rule during planning and checks the combined result at integration.

## What the team agreed to

**Keep the brief and the engineering plan distinct.** The [brief](../../GLOSSARY.md#work) records the outcome, scope, assumptions, constraints and acceptance criteria agreed during planning. The engineering plan records how to deliver and verify that outcome. A technical choice can itself be an agreed constraint.

Start implementation once the proposed approach and the agreed intent align. When evidence changes, check which decision it affects.

| Discovery | Response |
|---|---|
| A faster query produces the same counts and meets the agreed constraints. | The task agent can use it if the change falls within its authority. Verify the result. |
| A faster query needs a service the team explicitly ruled out. | Pause that change. Explain the constraint and seek a decision from its owner. |
| The sample data contradicts the agreed counting rule. | Present the discrepancy as a hypothesis. Ask the relevant engineer, product owner or business representative to validate it. Preserve the current rule until the team resolves it. |

## What other conversations need to know

**Make related work discoverable.** A task agent can find another conversation's purpose and inspect a relevant original exchange when needed. Keep unrelated drafts and reasoning out of its default context.

Suppose a meeting confirms that order numbers can repeat across stores. The engineer makes the notes available to both discussions but only thinks to flag the counting task. The export also groups by order number.

1. **Find the other affected task.** Compare the new evidence with the assumptions in the export brief. Link to the meeting decision and the relevant part of the query.
2. **Reconcile within the agreement.** If the brief already requires separate counts per store, the export agent can adjust the query within its authority and verify both results. The engineer already knows the meeting decision.
3. **Surface possible misalignment.** If the brief explicitly combines stores, pause the affected change. Show the conflicting statements, who can clarify them and what depends on the answer. Follow the user's interruption preferences.

The partner can help identify who has relevant experience and prepare the question. Familiarity alone grants no approval authority. Contacting someone or changing a shared ticket requires permission for that action.

**A useful test for a future partner** — Give it the meeting notes and flag only the counting task. Can it discover the effect on the export, cite the evidence and distinguish a permitted correction from a change that needs a decision?
