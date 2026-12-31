import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { openStore, transaction } from "./store.js";
import { workspace } from "./work-index.js";

type Session = {
  source: string;
  sessionId: string;
  location: string;
  title?: string;
  activityAt?: string;
};

// One confirmation can group multiple discussions under one task or leave them
// all unassigned. Numbers refer to existing records. Names never serve as keys.
export type Selection = {
  project: number | string;
  task: number | { title: string; objective: string } | null;
  conversations: { conversation: number | string; sessions: Session[] }[];
};

function resolve(db: DatabaseSync, selection: Selection) {
  const lookup = db.prepare("SELECT conversation_id FROM sessions WHERE source = ? AND session_id = ?");
  const owner = db.prepare("SELECT project_id, task_id FROM conversations WHERE id = ?");
  const seen = new Set<string>();
  let { project, task } = selection;
  if (typeof project === "string" && !project.trim()) throw new Error("Enter a project name.");
  if (task !== null && typeof task === "object" && (!task.title.trim() || !task.objective.trim())) {
    throw new Error("Enter a task title and objective.");
  }
  if (!selection.conversations.length) throw new Error("Select at least one conversation.");

  const conversations = selection.conversations.map(group => {
    let { conversation } = group;
    if (typeof conversation === "string" && !conversation.trim()) {
      throw new Error("Enter a conversation title.");
    }
    if (!group.sessions.length) throw new Error("Select at least one session per conversation.");
    const sessions = group.sessions.map(session => {
      const { source, sessionId, location } = session;
      if (!source.trim() || !sessionId.trim() || !location.trim()) {
        throw new Error("Each session needs a source, identifier and evidence location.");
      }
      const key = JSON.stringify([source, sessionId]);
      if (seen.has(key)) throw new Error("Select each session only once.");
      seen.add(key);

      const linked = lookup.get(source, sessionId)?.conversation_id as number | undefined;
      if (linked !== undefined) {
        if (typeof conversation === "number" && conversation !== linked) {
          throw new Error(`Session already belongs to c${linked}. Review the grouping.`);
        }
        conversation = linked;
      }
      return { ...session, linked };
    });

    // Reuse the confirmed destination on a retry, even if a source's title changed.
    if (typeof conversation === "number") {
      const row = owner.get(conversation);
      if (!row) throw new Error(`Unknown conversation c${conversation}.`);
      if (typeof project === "number" && project !== row.project_id) {
        throw new Error(`Conversation c${conversation} belongs to another project.`);
      }
      if (typeof task === "number" ? task !== row.task_id : (task === null) !== (row.task_id === null)) {
        throw new Error(`Conversation c${conversation} has a different task assignment.`);
      }
      project = row.project_id as number;
      task = row.task_id as number | null;
    }
    return { conversation, sessions };
  });

  if (typeof project === "number" && !db.prepare("SELECT 1 FROM projects WHERE id = ?").get(project)) {
    throw new Error(`Unknown project p${project}.`);
  }
  if (typeof task === "number" && (typeof project !== "number" ||
      !db.prepare("SELECT 1 FROM tasks WHERE project_id = ? AND id = ?").get(project, task))) {
    throw new Error(`Task t${task} does not belong to the selected project.`);
  }
  return { project, task, conversations };
}

type Preview = ReturnType<typeof resolve>;

function save(db: DatabaseSync, plan: Preview, checkedAt: string) {
  const projectId = typeof plan.project === "number" ? plan.project : Number(
    db.prepare("INSERT INTO projects (name) VALUES (?)").run(plan.project).lastInsertRowid
  );
  const taskId = plan.task === null || typeof plan.task === "number" ? plan.task : Number(
    db.prepare("INSERT INTO tasks (project_id, title, objective) VALUES (?, ?, ?)")
      .run(projectId, plan.task.title, plan.task.objective).lastInsertRowid
  );

  const add = db.prepare("INSERT INTO conversations (project_id, task_id, title) VALUES (?, ?, ?)");
  const record = db.prepare(`
    INSERT INTO sessions (conversation_id, source, session_id, location, title, activity_at, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, session_id) DO UPDATE SET location = excluded.location,
      title = COALESCE(excluded.title, sessions.title),
      activity_at = COALESCE(excluded.activity_at, sessions.activity_at),
      checked_at = excluded.checked_at
    WHERE excluded.checked_at >= sessions.checked_at`);

  const conversationIds = plan.conversations.map(({ conversation, sessions }) => {
    const id = typeof conversation === "number" ? conversation
      : Number(add.run(projectId, taskId, conversation).lastInsertRowid);
    for (const s of sessions) {
      record.run(id, s.source, s.sessionId, s.location, s.title ?? null, s.activityAt ?? null, checkedAt);
    }
    return id;
  });
  return { projectId, taskId, conversationIds };
}

// Release the read connection before a person reviews the preview. Recheck the
// links under the write lock so a concurrent import cannot change the decision.
export function previewImport(directory: string, selection: Selection) {
  const input = structuredClone(selection);
  using db = openStore(workspace(directory));
  const plan = resolve(db, input);
  const checkedAt = new Date().toISOString();
  let pending = true;
  return {
    plan: structuredClone(plan),
    cancel() { pending = false; },
    confirm() {
      if (!pending) throw new Error("This preview is no longer active.");
      pending = false;
      using writer = openStore(directory, true);
      return transaction(writer, () => {
        if (!isDeepStrictEqual(resolve(writer, input), plan)) {
          throw new Error("Session links changed. Review the selection again.");
        }
        return save(writer, plan, checkedAt);
      });
    },
  };
}
