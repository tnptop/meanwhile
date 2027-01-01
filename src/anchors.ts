import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { configured } from "./catalog.js";
import type { Candidate } from "./sources.js";

function readNote(path: string): string[] {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Invalid task note.");
  return readFileSync(path, "utf8").split(/\r?\n/);
}

export function readAnchor(path: string) {
  const [header, ...lines] = readNote(path);
  const fields = header.trim().split(/\s*\|\s*/);
  if (!/^STATE\b/i.test(fields[0])) throw new Error("Unrecognized task note.");
  const date = fields[0].match(/^STATE\s+(\d{4}-\d\d-\d\d)\b/i)?.[1] ?? "";
  const state = fields[1]?.match(/^(ACTIVE|PARKED|CLOSED)\b/i)?.[1].toUpperCase() ?? "UNKNOWN";
  // Some writers include a progress report before "next:" on the same line.
  const text = fields.slice(2).join(" | ").replace(/\s*\|\s*step\b.*$/i, "");
  const marker = /\bnext\s*:\s*/i.exec(text);
  const progress = text.slice(0, marker?.index).replace(/\s*\|\s*$/, "").trim();
  const next = marker ? text.slice(marker.index + marker[0].length).trim() : "";
  const objective = lines.find(line => line.trim() && !/^(owner|heartbeat|pid|worktree|last_session):/.test(line));
  return { state, date, progress, next, objective: objective?.trim(), path };
}

// Preserve unavailable references so clients can distinguish a missing note
// from a session that never had one. Read each linked note at most once.
export function readNotes(rows: { anchorPath: string | null }[]) {
  const notes = new Map<string, ReturnType<typeof readAnchor> | null>();
  for (const { anchorPath: path } of rows) {
    if (!path || notes.has(path)) continue;
    try { notes.set(path, readAnchor(path)); }
    catch { notes.set(path, null); }
  }
  return notes;
}

function children(path: string, warnings: string[]) {
  try {
    if (!lstatSync(path).isDirectory()) throw new Error();
    return readdirSync(path, { withFileTypes: true });
  } catch {
    warnings.push(`Directory unavailable · ${path}`);
    return [];
  }
}

// Resolve paths only against the catalog. Never open paths supplied by logs.
function readLanes(root: string, sessions: Candidate[], warnings: string[]) {
  const references = new Map<string, Candidate | null>();
  const add = (key: string, session: Candidate) => {
    references.set(key, references.has(key) ? null : session);
  };
  for (const s of sessions) {
    add(`${s.sessionId}\t${s.location}`, s);
    if (s.linkedClaudeId && s.linkedLocation) add(`${s.linkedClaudeId}\t${s.linkedLocation}`, s);
  }
  const closed = new Set<Candidate>();
  const logs = new Map<string, { group: Set<Candidate>; unresolved: number }>();
  for (const project of children(root, warnings)) {
    if (!project.isDirectory()) continue;
    const folder = join(root, project.name);
    for (const lane of children(folder, warnings)) {
      if (!lane.isDirectory()) continue;
      let lines;
      try { lines = readNote(join(folder, lane.name, "log")); }
      catch { continue; }
      const group = new Set<Candidate>();
      let unresolved = 0;
      for (const line of lines) {
        if (!line.trim()) continue;
        if (line.startsWith("closed:")) {
          for (const s of group) closed.add(s);
          group.clear();
          unresolved = 0;
          continue;
        }
        const session = references.get(line);
        if (session) group.add(session);
        else unresolved++;
      }
      logs.set(join(project.name, lane.name), { group, unresolved });
    }
  }
  return { logs, closed };
}

export function scanAnchors(profile: string, sessions: Candidate[]) {
  const root = configured(process.env.MEANWHILE_ANCHORS, join(profile, "task-anchors"));
  const lanes = configured(process.env.LANES_ROOT, join(profile, "lanes"));
  const warnings: string[] = [];
  const { logs, closed } = readLanes(lanes, sessions, warnings);
  const notes = new Map<string, ReturnType<typeof readAnchor>>();
  for (const project of children(root, warnings)) {
    if (!project.isDirectory()) continue;
    const folder = join(root, project.name);
    for (const file of children(folder, warnings)) {
      if (!file.isFile() || !file.name.endsWith(".md") || file.name === "INDEX.md") continue;
      const name = file.name.slice(0, -3);
      if (!name || name === "." || name === "..") continue;
      const key = join(project.name, name);
      try { notes.set(key, readAnchor(join(folder, file.name))); }
      catch {
        if (!logs.get(key)?.group.size) warnings.push(`${name} · task note unavailable.`);
      }
    }
  }

  // A log supplies membership independently. Only a note supplies task state.
  const anchors = [];
  const linked = new Set<Candidate>();
  for (const key of new Set([...notes.keys(), ...logs.keys()])) {
    const note = notes.get(key);
    const lane = logs.get(key);
    const group = [...(lane?.group ?? [])];
    if (!note && !group.length) continue;
    if (note?.state === "CLOSED") {
      for (const session of group) closed.add(session);
      continue;
    }
    for (const session of group) linked.add(session);
    anchors.push({
      name: basename(key), project: dirname(key), unresolved: lane?.unresolved ?? 0,
      state: note?.state ?? "UNKNOWN", date: note?.date ?? "", path: note?.path,
      progress: note?.progress, next: note?.next, objective: note?.objective,
      sessions: group.map(s => ({ ...s, anchorPath: note?.path })),
    });
  }
  anchors.sort((a, b) => b.date.localeCompare(a.date));
  const other = sessions.filter(s => !linked.has(s) && !closed.has(s));
  return { anchors, warnings, other };
}

// A note still identifies work even when there is nothing to import.
export function discoverAnchors(profile: string, sessions: Candidate[]) {
  const { anchors, warnings } = scanAnchors(profile, sessions);
  for (const { name, unresolved, sessions } of anchors) {
    if (unresolved) warnings.push(`${name} · ${unresolved} missing or ambiguous links skipped.`);
    if (!sessions.length) warnings.push(`${name} · no confirmed session links. Try individual sessions.`);
  }
  return { anchors: anchors.filter(a => a.sessions.length), warnings };
}
