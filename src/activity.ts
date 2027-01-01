/// <reference lib="esnext.temporal" />
import { readNotes } from "./anchors.js";
import { latestExchange, readHistory } from "./history.js";
import type { Detail } from "./work-index.js";
import type { History } from "./sources.js";

type Times = {
  user?: Temporal.Instant;
  assistant?: Temporal.Instant;
  undated: number;
};

function include(times: Times, role: "user" | "assistant", time: Temporal.Instant) {
  const previous = times[role];
  if (!previous || Temporal.Instant.compare(time, previous) > 0) times[role] = time;
}

// Compare instants across sessions. Neither the order of import nor the time
// the harness last wrote a file establishes when a person or agent spoke.
export function* visibleEvents(messages: History["messages"]) {
  for (const message of messages) {
    let time: Temporal.Instant | undefined;
    try { if (message.time) time = Temporal.Instant.from(message.time); }
    catch { /* Keep the message, but do not guess a time. */ }
    yield { role: message.role, time, text: message.text };
  }
}

function visibleTimes(messages: History["messages"]) {
  const times: Times = { undated: 0 };
  for (const { role, time } of visibleEvents(messages)) {
    if (time) include(times, role, time);
    else times.undated++;
  }
  return times;
}

function checkpointOrder(times: Times, date: string | undefined, zone: string) {
  if (!date) return;
  let checkpoint;
  try { checkpoint = Temporal.PlainDate.from(date); }
  catch { return; }
  const days = [times.user, times.assistant].flatMap(time =>
    time ? [Temporal.PlainDate.compare(time.toZonedDateTimeISO(zone).toPlainDate(), checkpoint)] : []);
  if (days.some(day => day > 0)) return "after";
  if (days.includes(0)) return "same-day";
  if (days.length) return "before";
}

export async function inspectConversation(rows: Detail[], { exchanges = false, all = false, linked = false } = {}) {
  if (!rows.length || rows.some(row => row.conversationId !== rows[0].conversationId)) {
    throw new Error("Select the sessions of one conversation.");
  }
  const notes = readNotes(rows);
  const zone = Temporal.Now.timeZoneId();
  const times: Times = { undated: 0 };
  const sessions = [];
  for (const row of rows) {
    if (row.sessionId === null) continue;
    const result = await readHistory(row, { all: true, linked });
    const messages = result.kind === "history" ? result.messages : [];
    const observed = visibleTimes(messages);
    if (observed.user) include(times, "user", observed.user);
    if (observed.assistant) include(times, "assistant", observed.assistant);
    times.undated += observed.undated;
    // Only conversation inspection needs message bodies. Keep the timestamp
    // evidence even when the latest exchange starts with an unanswered prompt.
    let history = result;
    if (result.kind === "history" && !exchanges) history = { ...result, messages: [] };
    else if (result.kind === "history" && !all) history = { ...result, ...latestExchange(messages) };
    sessions.push({ row, times: observed, history });
  }

  const incomplete = !!times.undated || sessions.some(({ history }) =>
    history.kind !== "history" || history.warnings.length > 0);
  const path = rows[0].anchorPath;
  const note = path && rows.every(row => row.anchorPath === path) ? notes.get(path) : undefined;
  const checkpointDate = note?.next || note?.progress ? note.date : undefined;
  const order = checkpointOrder(times, checkpointDate, zone);
  return { notes, sessions, times, zone, order, incomplete };
}

export type Inspection = Awaited<ReturnType<typeof inspectConversation>>;
