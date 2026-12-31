# Meanwhile owns the work index

**Accepted** · 2026-12-31 · [Design index](../README.md)

**Give each project, task and conversation its own identity in Meanwhile.** A terminal tab can disappear, a coding tool can start a new session and a project can move. Those events should leave the [work index](../../GLOSSARY.md#work) intact.

## Why

Using a harness session as the task would save a step during import. It would also split one investigation every time the engineer started a fresh session. Using the ticket as the task would combine independent deliverables that share a ticket.

The engineer chooses which sessions belong together. Meanwhile records those choices and keeps references to the original evidence. Replacing the source adapter must preserve the choices.

## Consequences

- A user can start with a few conversations. They need no prior system for organizing agents.
- A user can remove an optional source of task notes and retain the objectives they confirmed in Meanwhile.
- If a transcript disappears, its association can survive while its contents become unavailable. The index must show that gap.
- A model can interpret the index later. Reading the index itself must still work when the model is unavailable.

The [architecture proposal](../design/2026-12-31-architecture.md) describes the first implementation of this decision.
