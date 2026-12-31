import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { openStore, transaction } from "./store.js";
import { workspace } from "./work-index.js";
import type { Candidate } from "./sources.js";

// One confirmation can group multiple discussions under one task or leave them
// all unassigned. Numbers refer to existing records. Names never serve as keys.
export type Selection = {
  project: number | string;
  // Only for sharing a newly created project within this batch.
  newProjectKey?: string;
  task: number | { title: string; objective: string } | null;
  conversations: { conversation: number | string; sessions: Candidate[] }[];
  reassign?: boolean;
};

function resolveBatch(db: DatabaseSync, selections: Selection[]) {
  if (!selections.length) throw new Error("Select at least one group.");
  // Two groups can refer to the same session or transcript, even across projects.
  const seen = new Set<string>();
  const transcripts = new Set<string>();
  const plans = selections.map(selection => resolve(db, selection, seen, transcripts));
  const assigning = new Set<number>();
  for (const plan of plans) {
    for (const { conversation, assignTask } of plan.conversations) {
      if (!assignTask || typeof conversation !== "number") continue;
      if (assigning.has(conversation)) {
        throw new Error(`Several groups propose a task for c${conversation}. Import one group first.`);
      }
      assigning.add(conversation);
    }
  }
  return plans;
}

function resolve(db: DatabaseSync, selection: Selection, seen: Set<string>, transcripts: Set<string>) {
  const lookup = db.prepare("SELECT conversation_id, linked_location FROM sessions WHERE source = ? AND session_id = ?");
  const standalone = db.prepare("SELECT conversation_id FROM sessions WHERE location = ? AND source LIKE 'claude:%'");
  const managed = db.prepare(`SELECT conversation_id FROM sessions
    WHERE linked_location = ? AND (source <> ? OR session_id <> ?)`);
  const owner = db.prepare("SELECT project_id, task_id FROM conversations WHERE id = ?");
  let { project, task } = selection;
  if (typeof project === "string" && !project.trim()) throw new Error("Enter a project name.");
  if (task !== null && typeof task === "object" && (!task.title.trim() || !task.objective.trim())) {
    throw new Error("Enter a task title and objective.");
  }
  if (!selection.conversations.length) throw new Error("Select at least one conversation.");

  const conversations = selection.conversations.map(group => {
    let { conversation } = group;
    let assignTask = false;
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

      const standaloneClaude = source.startsWith("claude:");
      const transcript = standaloneClaude ? location : session.linkedLocation;
      if (transcript) {
        if (transcripts.has(transcript)) throw new Error("Two selections reference the same Claude transcript.");
        transcripts.add(transcript);
        const owner = managed.get(transcript, source, sessionId);
        if (owner) {
          if (standaloneClaude) throw new Error("OpenCode already owns this transcript. Select its OpenCode session.");
          throw new Error(`Claude transcript already linked to another OpenCode session in c${owner.conversation_id}. No changes saved.`);
        }
      }
      const current = lookup.get(source, sessionId);
      const original = current?.conversation_id as number | undefined;
      const savedLocation = current?.linked_location as string | null | undefined;
      const changesTranscript = !!(savedLocation && session.linkedLocation && savedLocation !== session.linkedLocation);
      const previous = session.linkedLocation
        ? standalone.get(session.linkedLocation)?.conversation_id as number | undefined : undefined;
      if (previous !== undefined && original !== undefined && previous !== original && !selection.reassign) {
        throw new Error(`Conflicting links in c${previous} and c${original}. No changes saved.`);
      }
      const linked = original ?? previous;
      if (linked !== undefined && !selection.reassign) {
        if (typeof conversation === "number" && conversation !== linked) {
          throw new Error(`Session already belongs to c${linked}. Review the grouping.`);
        }
        conversation = linked;
      }
      if (selection.reassign && typeof conversation !== "number") {
        throw new Error("Choose an existing conversation to reassign a session.");
      }
      return { ...session, linked, previous, savedLocation, changesTranscript };
    });

    // Reuse the confirmed destination on a retry, even if a source's title changed.
    if (typeof conversation === "number") {
      const row = owner.get(conversation);
      if (!row) throw new Error(`Unknown conversation c${conversation}.`);
      if (typeof project === "number" && project !== row.project_id) {
        throw new Error(`Conversation c${conversation} belongs to another project.`);
      }
      project = row.project_id as number;
      if (row.task_id === null) {
        assignTask = task !== null;
      } else {
        if (task === null || (typeof task === "number" && task !== row.task_id)) {
          throw new Error(`Conversation c${conversation} has a different task assignment.`);
        }
        // A fresh suggestion cannot replace a confirmed assignment.
        task = row.task_id as number;
      }
    }
    return { conversation, sessions, assignTask };
  });

  if (typeof project === "number" && !db.prepare("SELECT 1 FROM projects WHERE id = ?").get(project)) {
    throw new Error(`Unknown project p${project}.`);
  }
  if (typeof task === "number" && (typeof project !== "number" ||
      !db.prepare("SELECT 1 FROM tasks WHERE project_id = ? AND id = ?").get(project, task))) {
    throw new Error(`Task t${task} does not belong to the selected project.`);
  }
  return { project, newProjectKey: selection.newProjectKey, task, conversations };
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
    INSERT INTO sessions (conversation_id, source, session_id, location, title, activity_at, checked_at,
                          linked_location, anchor_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, session_id) DO UPDATE SET location = excluded.location,
      conversation_id = excluded.conversation_id,
      title = COALESCE(excluded.title, sessions.title),
      activity_at = COALESCE(excluded.activity_at, sessions.activity_at),
      linked_location = COALESCE(excluded.linked_location, sessions.linked_location),
      anchor_path = COALESCE(excluded.anchor_path, sessions.anchor_path),
      checked_at = excluded.checked_at
    WHERE excluded.checked_at >= sessions.checked_at`);

  const conversationIds = plan.conversations.map(({ conversation, sessions, assignTask }) => {
    const id = typeof conversation === "number" ? conversation
      : Number(add.run(projectId, taskId, conversation).lastInsertRowid);
    if (assignTask) {
      const result = db.prepare("UPDATE conversations SET task_id = ? WHERE id = ? AND task_id IS NULL").run(taskId, id);
      if (!result.changes) throw new Error("Task assignment changed. Review the selection again.");
    }
    for (const s of sessions) {
      if (s.previous !== undefined) {
        // The confirmed OpenCode link replaces only the index reference.
        db.prepare("DELETE FROM sessions WHERE conversation_id = ? AND location = ? AND source LIKE 'claude:%'")
          .run(s.previous, s.linkedLocation!);
      }
      const result = record.run(id, s.source, s.sessionId, s.location, s.title ?? null, s.activityAt ?? null,
        checkedAt, s.linkedLocation ?? null, s.anchorPath ?? null);
      if (!result.changes) throw new Error("A newer observation exists. Review the selection again.");
    }
    return id;
  });
  return { projectId, taskId, conversationIds };
}

// Release the read connection before a person reviews the preview. Recheck the
// links under the write lock so a concurrent import cannot change the decision.
export function previewBatch(directory: string, selections: Selection[]) {
  const input = structuredClone(selections);
  using db = openStore(workspace(directory), "preview");
  const plans = resolveBatch(db, input);
  const conversations = plans.flatMap(plan => plan.conversations);
  const moving = conversations.some(group =>
    group.sessions.some(s => (s.linked !== undefined && s.linked !== group.conversation) ||
      (s.previous !== undefined && s.previous !== group.conversation)));
  const replacing = conversations.some(group => group.sessions.some(s => s.previous !== undefined || s.changesTranscript));
  const actions: string[] = [];
  if (moving) actions.push("move");
  if (replacing) actions.push("replace");
  if (!actions.length) actions.push("yes");
  const checkedAt = new Date().toISOString();
  let pending = true;
  return {
    plans: structuredClone(plans),
    actions: [...actions],
    cancel() { pending = false; },
    confirm(answer = "yes", ...rest: string[]) {
      if (!pending) throw new Error("This preview is no longer active.");
      if (!isDeepStrictEqual([answer, ...rest], actions)) {
        throw new Error(`Type ${actions.join(" then ")} to confirm this selection.`);
      }
      pending = false;
      using writer = openStore(directory, true);
      return transaction(writer, () => {
        if (!isDeepStrictEqual(resolveBatch(writer, input), plans)) {
          throw new Error("Session links changed. Review the selection again.");
        }
        const projects = new Map<string, number>();
        return plans.map(plan => {
          const key = typeof plan.project === "string" ? plan.newProjectKey : undefined;
          const project = key ? projects.get(key) ?? plan.project : plan.project;
          const result = save(writer, { ...plan, project }, checkedAt);
          if (key) projects.set(key, result.projectId);
          return result;
        });
      });
    },
  };
}

export function previewImport(directory: string, selection: Selection) {
  const batch = previewBatch(directory, [selection]);
  return {
    plan: batch.plans[0],
    actions: batch.actions,
    cancel: batch.cancel,
    confirm: (...answers: string[]) => batch.confirm(...answers)[0],
  };
}
