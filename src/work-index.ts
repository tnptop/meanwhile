import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { readNotes } from "./anchors.js";
import type { Candidate } from "./sources.js";
import { openStore, transaction } from "./store.js";

export function workspace(directory = join(homedir(), ".meanwhile")): string {
  if (!isAbsolute(directory)) {
    throw new Error("MEANWHILE_HOME must be an absolute directory path.");
  }
  return directory;
}

export type Entry = {
  projectId: number;
  project: string;
  taskId: number | null;
  task: string | null;
  archived: number | null;
  conversationId: number;
  conversation: string;
};

export type Evidence = {
  source: string;
  sessionId: string;
  location: string;
  title: string | null;
  activityAt: string | null;
  checkedAt: string;
  linkedLocation: string | null;
  anchorPath: string | null;
};

// Moving the last session preserves the original conversation and its task.
export type Detail = Entry & { objective: string | null } &
  (Evidence | Record<keyof Evidence, null>);

// An unassigned conversation still belongs to a project.
const columns = `
  p.id AS projectId, p.name AS project,
  t.id AS taskId, t.title AS task, t.archived,
  c.id AS conversationId, c.title AS conversation`;
const entries = `
  FROM conversations c
  JOIN projects p ON p.id = c.project_id
  LEFT JOIN tasks t ON t.id = c.task_id`;

export function listWork(directory: string, includeArchived = false) {
  using db = openStore(directory);
  // A conversation with mixed or missing anchor references has no single
  // source for its parked state.
  const all = db.prepare(`SELECT ${columns},
      CASE WHEN COUNT(s.anchor_path) = COUNT(*) AND MIN(s.anchor_path) = MAX(s.anchor_path)
        THEN MIN(s.anchor_path) END AS anchorPath
    ${entries} LEFT JOIN sessions s ON s.conversation_id = c.id
    GROUP BY c.id ORDER BY p.id, t.id IS NULL, t.id, c.id`).all() as (Entry & { anchorPath: string | null })[];
  const visible = includeArchived ? all : all.filter(row => !row.archived);
  const notes = readNotes(visible);
  const rows = visible.map(row => ({
    ...row, anchorState: row.anchorPath ? notes.get(row.anchorPath)?.state ?? "UNKNOWN" : undefined,
  }));
  return { rows, hasHidden: rows.length < all.length };
}

const sessionQuery = `SELECT ${columns}, t.objective, s.source, s.session_id AS sessionId,
           s.location, s.title, s.activity_at AS activityAt, s.checked_at AS checkedAt,
           s.linked_location AS linkedLocation, s.anchor_path AS anchorPath
    ${entries}`;

export function trackedSessions(directory: string, includeArchived = false) {
  using db = openStore(directory, "preview");
  return db.prepare(`${sessionQuery}
    JOIN sessions s ON s.conversation_id = c.id
    WHERE ? OR t.archived IS NOT 1
    ORDER BY c.id, s.rowid`).all(Number(includeArchived)) as (Entry & Evidence)[];
}

export function showWork(directory: string, kind: "t" | "c", id: number) {
  using db = openStore(directory);
  const result = db.prepare(`
    ${sessionQuery}
    LEFT JOIN sessions s ON s.conversation_id = c.id
    WHERE ${kind === "t" ? "t.id" : "c.id"} = ?
    ORDER BY c.id, s.rowid`).all(id) as Detail[];
  if (!result.length) throw new Error(`No work found for ${kind}${id}. Try list --archived.`);
  return result;
}

export function setArchived(directory: string, id: number, archived: boolean) {
  using db = openStore(directory, true);
  const result = db.prepare("UPDATE tasks SET archived = ? WHERE id = ?").run(Number(archived), id);
  if (!result.changes) throw new Error(`No task found for t${id}. Try list --archived.`);
}

export function inventory(directory: string) {
  using db = openStore(directory, "preview");
  return db.prepare(`SELECT p.id AS projectId, p.name, t.id AS taskId, t.title AS task,
    t.objective, t.archived, c.id, c.title, s.source, s.session_id AS sessionId,
    s.location, s.linked_location AS linkedLocation
    FROM projects p JOIN conversations c ON c.project_id = p.id
    LEFT JOIN tasks t ON c.task_id = t.id LEFT JOIN sessions s ON s.conversation_id = c.id
    ORDER BY p.id, t.id, c.id`).all() as {
      projectId: number; name: string; taskId: number | null; task: string | null;
      objective: string | null; archived: number | null; id: number; title: string;
      source: string | null; sessionId: string | null; location: string | null; linkedLocation: string | null;
    }[];
}

// The native session is authoritative. A matching standalone transcript can
// supply a fallback destination, but it never hides a conflicting assignment.
export function sessionLookup(rows: ReturnType<typeof inventory>) {
  const bySession = new Map(rows.map(r => [JSON.stringify([r.source, r.sessionId]), r]));
  const byFile = new Map(rows.filter(r => r.source?.startsWith("claude:")).map(r => [r.location, r]));
  return (s: Candidate) => {
    const native = bySession.get(JSON.stringify([s.source, s.sessionId]));
    const standalone = s.linkedLocation ? byFile.get(s.linkedLocation) : undefined;
    return { current: native ?? standalone, standalone };
  };
}

// Discovery labels are optional preferences. They never rename an imported project.
// Only an explicit naming command adds the table to an existing version 3 index.
export function projectNames(directory: string, profile: string) {
  using db = openStore(directory, "preview");
  const names = new Map<string, string>();
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='discovery_names'").get()) {
    for (const row of db.prepare("SELECT repository, name FROM discovery_names WHERE profile = ?").iterate(profile)) {
      names.set(String(row.repository), String(row.name));
    }
  }
  return names;
}

export function setProjectName(directory: string, profile: string, repository: string, name: string) {
  using db = openStore(directory, true);
  transaction(db, () => {
    db.exec(`CREATE TABLE IF NOT EXISTS discovery_names (
      profile TEXT NOT NULL, repository TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (profile, repository)
    ) STRICT`);
    db.prepare(`INSERT INTO discovery_names (profile, repository, name) VALUES (?, ?, ?)
      ON CONFLICT(profile, repository) DO UPDATE SET name = excluded.name`).run(profile, repository, name);
  });
}
