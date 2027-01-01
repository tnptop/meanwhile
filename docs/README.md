# Meanwhile · พลาง

**Start with [the mental workplace](vision/2026-12-31-the-mental-workplace.md)** for a day in the life of someone using Meanwhile. The design notes explain what would have to happen behind the scenes.

| Question | Read | Status |
|---|---|---|
| What should it feel like to return from a meeting? | [The mental workplace](vision/2026-12-31-the-mental-workplace.md) | Proposal |
| Why include work I already saw in my morning briefing? | [Bearings · Returning to a train of thought](design/2027-01-01-bearings.md) | Accepted |
| When does a handoff release me from a commitment? | [Accountability and handoffs](design/2027-01-01-accountability.md) | Accepted |
| Which lessons carry over to another workplace? | [How the partner learns from you](design/2027-01-01-partner-learning.md) | Accepted |
| How can I scroll back if the model starts fresh? | [Conversation lifetimes](design/2026-12-28-conversation-lifetimes.md) | Proposal |
| What changes when I ask about another task? | [Continuity and coordination](design/2026-12-28-continuity-and-coordination.md) | Accepted |
| When should independent work come back to the team? | [Working in parallel](design/2026-12-31-working-in-parallel.md) | Proposal |

## Implementation planning

**[M1c](plans/2026-12-31-m1-work-index.md#m1c-inspect-activity-and-execution) is implemented.** M1a added organization and storage. M1b connected local sources. M1c checks recent activity and current execution separately. Bearings comes later.

| Question | Read | Status |
|---|---|---|
| How do tasks, conversations and sessions relate? | [Glossary](../GLOSSARY.md) | Working definitions |
| Who owns the links between them? | [Meanwhile owns the work index](adr/0001-own-the-work-index.md) | Accepted |
| How can the index work offline? | [Architecture](design/2026-12-31-architecture.md) | Proposal |
| How do we test the first executable? | [M0 · Launch an empty workspace](plans/2026-12-31-m0-foundation.md) | Proposal |
| How do I recover selected work after a restart? | [M1 · Work index](plans/2026-12-31-m1-work-index.md) | Proposal |

## How to read these notes

**Dates identify the original discussion.** Each document records when it was last revised. Status describes the design. The [project README](../README.md) describes what is available today.

| Status | Meaning |
|---|---|
| Exploration | A question or an idea worth investigating. |
| Proposal | A suggested direction that still needs agreement. |
| Accepted | A design decision the project has adopted. |
| Superseded | A later decision replaces this one. Follow the link to its replacement. |

An accepted document can include a proposed test or an open question. Those sections keep their own labels.
