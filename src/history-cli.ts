import { harness } from "./catalog.js";
import { inspectConversation, type Inspection } from "./activity.js";
import { label, body, count, localTime } from "./terminal.js";
import type { Detail } from "./work-index.js";

function printNotes(notes: Inspection["notes"], details: boolean) {
  for (const [path, note] of notes) {
    if (!note) {
      console.log(label(`  Anchor note unavailable${details ? " · " + path : ""}`));
      continue;
    }
    if (details) {
      console.log(label(`  Anchor · ${note.date || "Unknown date"} · ${path}`));
      if (note.objective) console.log(label(`  Note · ${note.objective}`));
      if (note.progress) console.log(label(`  Progress · ${note.progress}`));
      if (note.next) console.log(label(`  Checkpoint · ${note.next}`));
    } else if (note.next || note.progress) {
      console.log(label(`  Checkpoint · ${note.date || "Unknown date"}`));
      console.log(label(`    ${note.next || note.progress}`));
    }
  }
}

function printActivity({ times, zone, order, incomplete }: Inspection) {
  const local = (time?: Temporal.Instant) => time ? localTime(time, zone) : "Unknown";
  if (incomplete) console.log("  Incomplete activity · showing known times only");
  console.log(`  Last user      ${local(times.user)}`);
  console.log(`  Last response  ${local(times.assistant)}`);
  if (order === "before") console.log("  Latest dated message predates checkpoint");
  if (order === "after") console.log("  Conversation continued after checkpoint");
  if (times.undated) console.log(`  ${count(times.undated, "message")} without a usable time`);
}

function printSource({ row, times }: Inspection["sessions"][number]) {
  console.log(`  ${label(harness(row.source))} / ${label(row.sessionId)}`);
  if (row.title) console.log(`    ${label(row.title)}`);
  console.log(`    Source    ${label(row.location)}`);
  if (row.activityAt) {
    const kind = row.source.startsWith("claude:") ? "File modified" : "Session updated";
    console.log(`    ${kind}  ${label(row.activityAt)}`);
  }
  console.log(`    Imported  ${label(row.checkedAt)}`);
  if (times.user) console.log(`    Last user      ${times.user}`);
  if (times.assistant) console.log(`    Last response  ${times.assistant}`);
}

export async function printConversations(rows: Detail[], exchanges: boolean, flags: string[]) {
  const details = flags.includes("--details");
  const linked = flags.includes("--linked");
  const conversations = Map.groupBy(rows, row => row.conversationId);
  for (const [id, group] of conversations) {
    const view = await inspectConversation(group, { exchanges, all: flags.includes("--all"), linked });
    const { sessions, notes, zone } = view;
    const name = group[0].conversation;
    if (!sessions.length) {
      console.log(`\nc${id}  ${label(name)}\n  No linked sessions.`);
      continue;
    }
    const title = conversations.size === 1 && name === group[0].task && !details ? "" : label(name) + " · ";
    const sources = linked ? "Linked Claude transcript" : [...new Set(sessions.map(s => harness(s.row.source)))].join(" + ");
    console.log(`\nc${id}  ${title}${label(sources)} · ${count(sessions.length, "session")} · ${label(zone)}`);
    printNotes(notes, details);
    if (notes.size) console.log();
    printActivity(view);
    for (const [i, session] of sessions.entries()) {
      const { row, history } = session;
      if (details) printSource(session);
      else if (exchanges && sessions.length > 1) console.log(`\n  Session ${i + 1} · ${label(harness(row.source))}`);
      if (history.kind === "unsupported") continue;
      if (history.kind === "no-link") {
        console.log("    No linked Claude transcript recorded for this session.");
        continue;
      }
      if (linked && details) console.log(label(`    Linked Claude transcript · ${row.linkedLocation}`));
      if (history.linkedAvailable !== undefined && exchanges) {
        console.log(history.linkedAvailable
          ? "    Linked Claude transcript available with --linked."
          : "    Linked Claude transcript unavailable.");
      }
      for (const warning of history.warnings) console.log(`    ${label(warning)}`);
      if (!exchanges) continue;
      if (!history.messages.length && !history.warnings.length) console.log("    No readable exchanges.");
      if (history.hasEarlier) console.log("    Earlier messages available with --all.");
      for (const m of history.messages) {
        console.log(`\n${m.role === "user" ? "You" : "Assistant"}${m.time ? " · " + label(m.time) : ""}`);
        console.log(body(m.text));
      }
    }
  }
}
