import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { Candidate, History } from "./sources.js";

function open(path: string) {
  // A closed WAL database can otherwise create sidecars even on a read-only open.
  // A live database needs its journal and normal SQLite locking for recent records.
  const wal = existsSync(path + "-wal");
  const shm = existsSync(path + "-shm");
  if (wal !== shm) throw new Error("Incomplete OpenCode database.");
  const url = pathToFileURL(path);
  if (!wal && !existsSync(path + "-journal")) url.searchParams.set("immutable", "1");
  return new DatabaseSync(url.href, { readOnly: true, timeout: 1000 });
}

function hasTable(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name);
}

function timestamp(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(new Date(value).getTime())) return undefined;
  return new Date(value).toISOString();
}

function record(value: unknown): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(value instanceof Uint8Array ? new TextDecoder().decode(value) : String(value));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // A broken record should not hide other readable messages or sessions.
  }
}

function attachLinks(db: DatabaseSync, sessions: Candidate[], warnings: string[]) {
  if (!hasTable(db, "kv")) return;
  const index = new Map(sessions.map(s => [s.sessionId, s]));
  const ambiguous = new Set<string>();
  for (const row of db.prepare("SELECT key, value FROM kv WHERE instr(key, ':sessions/') > 0").iterate()) {
    const key = String(row.key);
    const id = key.slice(key.lastIndexOf(":sessions/") + ":sessions/".length);
    const session = index.get(id);
    if (!session || ambiguous.has(id)) continue;
    const linked = record(row.value)?.claudeSessionID;
    if (typeof linked !== "string" || !/^[\w-]+$/.test(linked)) {
      warnings.push("An OpenCode transcript mapping is unreadable.");
    } else if (session.linkedClaudeId && session.linkedClaudeId !== linked) {
      delete session.linkedClaudeId;
      ambiguous.add(id);
      warnings.push("Conflicting OpenCode transcript mappings. Check the source before importing.");
    } else {
      session.linkedClaudeId = linked;
    }
  }
}

export function discoverOpenCode(dbPath: string, source: string) {
  const sessions: Candidate[] = [];
  const warnings: string[] = [];
  try {
    const location = resolve(dbPath);
    using db = open(location);
    db.exec("BEGIN");
    const table = hasTable(db, "session_v2") ? "session_v2" : "session";
    const rows = db.prepare(`SELECT id, directory, title, time_updated FROM ${table}
      ORDER BY time_updated DESC, id`);
    for (const row of rows.iterate()) {
      if (typeof row.id !== "string" || !row.id) continue;
      sessions.push({
        source, sessionId: row.id, location,
        directory: typeof row.directory === "string" ? row.directory : undefined,
        title: typeof row.title === "string" && row.title ? row.title : undefined,
        activityAt: timestamp(row.time_updated),
      });
    }
    attachLinks(db, sessions, warnings);
  } catch {
    warnings.push("OpenCode database unavailable or unsupported. Check its path and format.");
  }
  return { sessions, warnings: [...new Set(warnings)] };
}

function isText(part: unknown): part is { text: string } {
  return !!part && typeof part === "object" && "type" in part && part.type === "text" &&
    "text" in part && typeof part.text === "string" &&
    !("synthetic" in part && part.synthetic) && !("ignored" in part && part.ignored);
}

export async function readOpenCode(dbPath: string, sessionId: string): Promise<History> {
  const messages: History["messages"] = [];
  const warnings = new Set<string>();
  try {
    using db = open(resolve(dbPath));
    db.exec("BEGIN");
    const current = hasTable(db, "session_v2");
    const table = current ? "session_v2" : "session";
    if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(sessionId)) {
      return { messages, warnings: ["The selected OpenCode session is missing."] };
    }
    const entries = db.prepare(current
      ? "SELECT id, type, time_created, data FROM session_message WHERE session_id = ? AND type IN ('user','assistant') ORDER BY seq"
      : "SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id");
    const parts = db.prepare(current
      ? "SELECT data FROM session_part WHERE session_id = ? AND message_id = ? AND type = 'text' ORDER BY ordinal"
      : "SELECT data FROM part WHERE session_id = ? AND message_id = ? ORDER BY id");
    for (const row of entries.iterate(sessionId)) {
      const message = record(row.data);
      if (!message) {
        warnings.add("An OpenCode message was unreadable.");
        continue;
      }
      const role = current ? row.type : message.role;
      if ((role !== "user" && role !== "assistant") || message.synthetic || message.summary || message.ignored) continue;
      const texts: string[] = [];
      for (const part of parts.iterate(sessionId, row.id)) {
        const data = record(part.data);
        if (!data) warnings.add("An OpenCode message part was unreadable.");
        if (isText(data)) texts.push(data.text);
      }
      // v2 stores user prompts directly and some assistant turns inline.
      if (!texts.length && typeof message.text === "string") texts.push(message.text);
      if (!texts.length && Array.isArray(message.content)) {
        for (const item of message.content) if (isText(item)) texts.push(item.text);
      }
      const text = texts.join("\n");
      if (text.trim()) messages.push({ role, text, time: timestamp(row.time_created) });
    }
  } catch {
    warnings.add("OpenCode history unavailable or unsupported. Check the database path and format.");
  }
  return { messages, warnings: [...warnings] };
}
