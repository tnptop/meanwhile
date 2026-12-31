# The mental workplace

**Proposal** · Last revised 2026-12-31 · [Design index](../README.md)

**You should be able to concentrate on one problem while the rest of your team keeps working.** When you return, you should know what changed, what needs your judgment and where you left off.

That is the experience Meanwhile aims to provide. The following day is fictional.

## Before the first meeting

Yesterday you spent an hour tracking down duplicate notifications. You remember two possible fixes. You have forgotten why the simpler one worried you.

You ask **Bearings · ตั้งหลัก** what needs attention. One review is still waiting on a colleague. Another change passed verification and unblocked the reporting team. The design discussion ended with a question you recognize.

> If the receiver accepts the notification but our request times out, how can we tell whether a retry would send it twice?

You open that exchange. The few lines before it bring back the reasoning. The rest of the conversation is there if you need it.

**Sometimes you already have a theory.** You can ask “I thought we ruled out retries yesterday. Did we?” The answer should point to the original discussion and show which options you actually rejected.

## Working with a colleague

A colleague brings a trace from the notification service. You ask your task agent to prepare one message you can show them. It includes the retry question, the two relevant log entries and the assumption you want to check together.

Your colleague spots the difference. Their trace starts when the receiver accepts the message. Yours starts when the sender gets an answer. You can now explain the gap to both agents without sharing either conversation in full.

## While you focus

The team decides that repeat orders from different stores must count separately. You share the meeting notes with the project and explain what that means for the dashboard. You forget that a scheduled export uses the same counting rule.

In the longer-term design, the partner could find the export through its saved inputs. It could flag the change for the task agent, even if you never mentioned the export. A task agent that resumes later could check the decision against its current plan.

**Finding a connection is only the first step.** The export agent needs to establish whether its file combines orders across stores. Another task uses the word “repeat” for a chart label and needs no change.

## When you return

Imagine the export agent has checked the file. You see one decision.

> **Orders export · Decision needed before noon**
>
> The file combines orders from different stores. The release owner can replace it before noon or hold delivery until 13:45. No one has requested either action yet.

You can inspect the conflicting rows, read the meeting decision or ask why the deadline matters. The choice to request a replacement still belongs to you.

The distinction between **done and finished** matters here. A corrected file can pass every check while the reporting team still waits for it. You need to know which result the team received and whether it met their need.

## Before closing the laptop

You want to stop for the day with work still open. Save the retry question, leave the review with its owner and check for any work that depends on the laptop staying awake.

**An old message saying “finished” cannot prove that every process has stopped.** If Meanwhile cannot reach an agent, it should show the last confirmed state and the gap. You can then decide what to check before closing the lid.

## What comes first

**The first proposal is a read-only briefing.** It should help you recover your bearings after a meeting, a long investigation or a restart. You keep using your existing tools to make changes.

Automatic discovery, coordination between agents and interruption rules need separate tests. The first question is whether you can [recover your bearings in 30 seconds](../design/2026-12-28-continuity-and-coordination.md#proposed-test-for-bearings).
