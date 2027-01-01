import { harness } from "./catalog.js";
import { changesSince, type Changes } from "./changes.js";
import { count, label, localTime } from "./terminal.js";
import type { Entry } from "./work-index.js";

function work(row: Entry) {
  const task = row.taskId ? `t${row.taskId}  ` : "";
  return label(`${row.project} / ${task}c${row.conversationId}  ${row.conversation}${row.archived ? " [archived]" : ""}`);
}

function printMessage({ row, role, excerpt }: Changes["undated"][number], time?: Temporal.Instant) {
  const source = label(`${harness(row.source)} / ${row.sessionId}`);
  console.log(`${time ? time.toString() + "  " : ""}${work(row)} · ${source}`);
  console.log(`  ${role === "user" ? "You" : "Assistant"} · ${label(excerpt ?? "")}`);
}

function printTasks(activity: Changes["activity"], zone: string) {
  for (const project of Map.groupBy(activity, event => event.row.projectId).values()) {
    console.log(label(project[0].row.project));
    const groups = Map.groupBy(project, ({ row }) => row.taskId ?? `c${row.conversationId}`);
    for (const group of groups.values()) {
      const first = group[0].row;
      const compact = group.length === 1 && first.task === first.conversation;
      const archived = first.archived ? "  [archived]" : "";
      if (first.taskId && !compact) console.log(`  t${first.taskId}  ${label(first.task!)}${archived}`);
      for (const { row, notes, parked, role, time } of group) {
        const title = compact ? `t${row.taskId}  ${row.task}${archived}` : `c${row.conversationId}  ${row.conversation}`;
        const indent = row.taskId && !compact ? "    " : "  ";
        console.log(`${indent}${label(title)}${parked ? "  [Parked]" : ""}`);
        const speaker = role === "user" ? "Last user    " : "Last response";
        console.log(`${indent}    ${speaker} · ${localTime(time, zone)}`);
        for (const note of notes.values()) {
          if (!note) console.log(`${indent}    Anchor note unavailable`);
          else if (note.next || note.progress) {
            console.log(label(`${indent}    Checkpoint    · ${note.date || "Unknown date"} · ${note.next || note.progress}`));
          }
        }
      }
      console.log();
    }
  }
}

export async function printChanges(directory: string, since: string,
  { tasks = false, details = false, includeArchived = false } = {}) {
  const { zone, start, sessions, events, undated, gaps, activity } =
    await changesSince(directory, since, { excerpts: details, includeArchived, tasks });
  console.log("Meanwhile · Changes");
  const boundary = start.inclusive
    ? "From " + localTime(start.time, zone)
    : "After " + start.time.toZonedDateTimeISO(zone).toString({ timeZoneName: "never" }).replace("T", " ");
  console.log(`${boundary} · ${label(zone)} · ${count(sessions, "session")}${includeArchived ? " including archived work" : ""}\n`);
  if (!sessions) {
    console.log("No tracked sessions in this view.");
    if (!includeArchived) console.log("Add --archived to include archived tasks.");
    return;
  }
  if (!events.length) {
    console.log(gaps.length || undated.length ? "No dated matches." : "No messages in this period.");
  } else if (tasks) {
    printTasks(activity, zone);
  } else if (details) {
    console.log("Messages in time order · UTC");
    for (const event of events) printMessage(event, event.time);
  } else {
    console.log("Latest message per conversation");
    const groups = Map.groupBy(events.toReversed(), event => event.row.conversationId);
    for (const group of groups.values()) {
      const { row, role, time } = group[0];
      const author = role === "user" ? "You" : "Assistant";
      console.log(`${localTime(time, zone)}  ${work(row)} · ${count(group.length, "message")} · ${author} · ${label(harness(row.source))}`);
    }
  }
  if (undated.length) {
    console.log("\nUnknown time · may fall outside this period");
    if (details) {
      for (const message of undated) printMessage(message);
    } else {
      const groups = Map.groupBy(undated, ({ row }) => tasks ? row.conversationId : row);
      for (const group of groups.values()) {
        const sources = new Set(group.map(({ row }) => harness(row.source)));
        console.log(`  ${work(group[0].row)} · ${count(group.length, "message")} · ${label([...sources].join(" + "))}`);
      }
    }
  }
  if (gaps.length) {
    console.log("\nIncomplete coverage");
    for (const { row, warnings } of gaps) {
      console.log(`  ${work(row)} · ${label(harness(row.source))}`);
      if (details) console.log(label(`    ${row.sessionId} · ${row.location}`));
      for (const warning of warnings) console.log(`    ${label(warning)}`);
      console.log(`    Last import · ${label(row.checkedAt)}`);
    }
  }
}
