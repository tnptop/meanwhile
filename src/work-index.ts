import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { openStore } from "./store.js";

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
  const all = db.prepare(`SELECT ${columns} ${entries}
    ORDER BY p.id, t.id IS NULL, t.id, c.id`).all() as Entry[];
  const rows = includeArchived ? all : all.filter(row => !row.archived);
  return { rows, hasHidden: rows.length < all.length };
}

export function showWork(directory: string, kind: "t" | "c", id: number) {
  using db = openStore(directory);
  const result = db.prepare(`
    SELECT ${columns}, t.objective, s.source, s.session_id AS sessionId,
           s.location, s.title, s.activity_at AS activityAt, s.checked_at AS checkedAt,
           s.linked_location AS linkedLocation, s.anchor_path AS anchorPath
    ${entries}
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
