# Meanwhile · พลาง

**Focus on one conversation. Come back to the rest without losing your place.**

You leave for a meeting with several AI agents working on different tasks. When you return, one needs a decision, a fix has passed verification, and you’ve lost your place in a design discussion. Which conversation do you open first?

Meanwhile is a personal workspace for answering that question across projects and coding tools.

**Status** — Design phase. The examples below describe the planned experience. There’s no release to install yet.

[Explore the vision and design](docs/README.md)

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
