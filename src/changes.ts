import { readNotes } from "./anchors.js";
import { visibleEvents } from "./activity.js";
import { readHistory } from "./history.js";
import { trackedSessions, type Entry, type Evidence } from "./work-index.js";

type Session = Entry & Evidence;
type Message = { row: Session; role: "user" | "assistant"; excerpt?: string };
type Event = Message & { time: Temporal.Instant };

export class InvalidCutoff extends Error {}

function cutoff(value: string, zone: string) {
  const inclusive = /^\d{4}-\d\d-\d\d$/.test(value);
  try {
    const time = inclusive
      ? Temporal.PlainDate.from(value).toZonedDateTime(zone).toInstant()
      : Temporal.Instant.from(value);
    return { time, inclusive };
  } catch {
    throw new InvalidCutoff("Use --since YYYY-MM-DD or a timestamp with an offset, such as 2026-12-20T09:00:00+07:00.");
  }
}

function taskActivity(events: Event[], sessions: Session[]) {
  const latest = new Map<number, Event>();
  for (const event of events.toReversed()) {
    if (!latest.has(event.row.conversationId)) latest.set(event.row.conversationId, event);
  }
  // A later session can lack the note that was linked before a reset.
  const conversations = Map.groupBy(sessions, row => row.conversationId);
  return Array.from(latest, ([id, event]) => {
    const rows = conversations.get(id)!;
    const notes = readNotes(rows);
    const path = rows[0].anchorPath;
    const parked = !!path && rows.every(row => row.anchorPath === path) && notes.get(path)?.state === "PARKED";
    return { ...event, notes, parked };
  });
}

export async function changesSince(directory: string, since: string,
  { excerpts = false, includeArchived = false, tasks = false } = {}) {
  const zone = Temporal.Now.timeZoneId();
  const start = cutoff(since, zone);
  const sessions = trackedSessions(directory, includeArchived);
  const events: Event[] = [];
  const undated: Message[] = [];
  const gaps: { row: Session; warnings: string[] }[] = [];
  for (const row of sessions) {
    const history = await readHistory(row, { all: true });
    if (history.kind !== "history") {
      gaps.push({ row, warnings: ["Unsupported session source."] });
      continue;
    }
    if (history.warnings.length) gaps.push({ row, warnings: history.warnings });
    for (const { role, time, text } of visibleEvents(history.messages)) {
      if (time) {
        const order = Temporal.Instant.compare(time, start.time);
        if (order < 0 || (order === 0 && !start.inclusive)) continue;
      }
      const message: Message = { row, role };
      if (excerpts) message.excerpt = text.length > 160 ? text.slice(0, 159) + "…" : text;
      if (time) events.push({ ...message, time });
      else undated.push(message);
    }
  }
  events.sort((a, b) => Temporal.Instant.compare(a.time, b.time));
  const activity = tasks ? taskActivity(events, sessions) : [];
  return { zone, start, sessions: sessions.length, events, undated, gaps, activity };
}

export type Changes = Awaited<ReturnType<typeof changesSince>>;
