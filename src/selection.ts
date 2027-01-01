import type { Discovery, SearchResult, Work } from "./discover.js";
import type { Selection } from "./import.js";
import { projectResolver } from "./projects.js";
import type { Candidate } from "./sources.js";

type Group = SearchResult["groups"][number];
type Destination = Discovery["rows"][number];
type Decision = { conversation?: number; project?: number | "new" };
type Proposal =
  | { kind: "conversation"; choices: Destination[] }
  | { kind: "project"; name: string; choices: number[] }
  | { kind: "unknown-project" }
  | { kind: "ready"; selection: Selection };

// Return unresolved decisions to the caller. A matching name never authorizes
// a link, and a confirmed task takes precedence over the note's objective.
export function proposeImport(data: Discovery, work: Work, decision: Decision = {}): Proposal {
  const destinations = new Map<number, Destination>();
  for (const session of work.sessions) {
    const { current, standalone } = data.lookup(session);
    for (const row of [current, standalone]) {
      if (row) destinations.set(row.id, row);
    }
  }
  const reassign = destinations.size > 1;
  let saved = destinations.values().next().value;
  if (reassign) {
    saved = decision.conversation === undefined ? undefined : destinations.get(decision.conversation);
    if (!saved) return { kind: "conversation", choices: [...destinations.values()] };
  }

  const name = data.display(work.project);
  let project: Selection["project"] = saved?.projectId ?? name;
  if (!saved) {
    if (work.project === "Unknown project") return { kind: "unknown-project" };
    const matches = new Set(data.rows.filter(r => r.name === name).map(r => r.projectId));
    if (matches.size && decision.project !== "new") {
      if (decision.project === undefined || !matches.has(decision.project)) {
        return { kind: "project", name, choices: [...matches] };
      }
      project = decision.project;
    }
  }

  const task = saved?.taskId ?? (work.note?.objective
    ? { title: saved?.title ?? work.title, objective: work.note.objective }
    : null);
  const selection: Selection = {
    project, task, reassign,
    conversations: [{ conversation: saved?.id ?? work.title, sessions: work.sessions }],
  };
  if (typeof project === "string") selection.newProjectKey = work.project;
  return { kind: "ready", selection };
}

export function suggestedProject(selected: Candidate[], names: Map<string, string>, anchor?: Work["note"]) {
  const projects = projectResolver(anchor?.sessions ?? selected, names);
  const keys = new Set(selected.map(projects.sessionProject));
  const key = anchor ? projects.laneProject(anchor.project, anchor.sessions)
    : keys.size === 1 ? projects.sessionProject(selected[0]) : undefined;
  return key && key !== "Unknown project" ? projects.display(key) : "";
}

// A session has one owner. Require an explicit choice only for shared links.
export async function resolveOverlaps(groups: Group[], choose: (session: Candidate, groups: Group[]) => Promise<Group>) {
  const links = groups.flatMap(group => group.sessions.map(session => ({ group, session })));
  const claims = Map.groupBy(links, ({ session }) => JSON.stringify([session.source, session.sessionId]));
  const excluded = new Set<Candidate>();
  for (const matches of claims.values()) {
    if (matches.length < 2) continue;
    const owners = matches.map(m => m.group);
    const selected = await choose(matches[0].session, owners);
    if (!owners.includes(selected)) throw new Error("Choose a group that contains the shared session.");
    for (const match of matches) {
      if (match.group !== selected) excluded.add(match.session);
    }
  }
  if (!excluded.size) return groups;
  return groups.flatMap(group => {
    const sessions = group.sessions.filter(s => !excluded.has(s));
    if (!sessions.length) return [];
    if (sessions.length === group.sessions.length) return [group];
    const title = sessions.some(s => s.title === group.title || s.linkedTitle === group.title)
      ? group.title : sessions.at(-1)?.title || group.note.objective || group.note.name;
    return [{ ...group, title, sessions, note: { ...group.note, sessions } }];
  });
}
