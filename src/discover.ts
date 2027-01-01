import { scanAnchors } from "./anchors.js";
import { catalog } from "./catalog.js";
import { projectResolver } from "./projects.js";
import type { Candidate } from "./sources.js";
import { inventory, projectNames, sessionLookup, setProjectName } from "./work-index.js";

function collect(directory: string, sessionsOnly = false) {
  const { claude, sessions, warnings: sourceWarnings } = catalog("both");
  const { anchors, warnings, other } = sessionsOnly
    ? { anchors: [], warnings: [], other: sessions } : scanAnchors(claude, sessions);
  const projects = projectResolver(sessions, projectNames(directory, claude));
  for (const a of anchors) a.project = projects.laneProject(a.project, a.sessions);
  return { claude, anchors, other, warnings, sourceWarnings, ...projects };
}

export function nameProject(directory: string, target: string, value: string) {
  const name = value.trim();
  if (!name || /[\p{Cc}\u2028\u2029]/u.test(name)) throw new Error("Enter a project name on one line.");
  const { claude, anchors, other, repository, display, sessionProject } = collect(directory);
  const keys = new Set([...anchors.map(a => a.project), ...other.map(sessionProject)]);
  const matches = keys.has(target) ? [target]
    : [...keys].filter(key => target === repository(key) || target === display(key));
  if (!matches.length) throw new Error("No matching project. Try discover.");
  if (matches.length > 1) throw new Error("Several projects match. Use the full key from discover --details.");
  setProjectName(directory, claude, matches[0], name);
  return { repository: repository(matches[0]), name };
}

export function discovery(directory: string, sessionsOnly = false) {
  const rows = inventory(directory);
  return { ...collect(directory, sessionsOnly), sessionsOnly, rows, lookup: sessionLookup(rows) };
}

export type Discovery = ReturnType<typeof discovery>;
export type Work = {
  project: string;
  title: string;
  note?: Discovery["anchors"][number];
  sessions: Candidate[];
};

// Search the full snapshot. Clients decide how much of it to display.
export function searchWork(data: Discovery, { query = "", anchorsOnly = false } = {}) {
  const { anchors, other, warnings, sourceWarnings, repository, display, sessionProject, lookup, sessionsOnly } = data;
  const assigned = (s: Candidate) => lookup(s).current;
  const search = query.trim().toLowerCase();
  const contains = (text: string) => text.toLowerCase().includes(search);
  const projectMatches = (key: string) => contains(repository(key)) || contains(display(key));
  // A lane suggests one conversation until the user has split its sessions.
  // Leave unconfirmed sessions together rather than choosing between saved projects.
  const groups = anchors.flatMap(note => {
    const parts = Map.groupBy(note.sessions, s => assigned(s)?.projectId);
    const ids = [...parts.keys()].filter(id => id !== undefined);
    if (ids.length <= 1) return [{ note, saved: note.sessions.map(assigned).find(r => r !== undefined) }];
    return [...parts.values()].map(sessions => ({ note: { ...note, sessions }, saved: assigned(sessions[0]) }));
  });
  const matches = [];
  for (const { note, saved } of groups) {
    const titles = note.sessions.flatMap(s => [s.linkedTitle, s.title]).filter(t => !!t);
    const options = [...titles.reverse(), note.objective, note.name].filter(t => t !== undefined);
    const hit = options.find(contains);
    if (!hit && !projectMatches(note.project) && !(saved && contains(saved.name))) continue;
    // Recency only orders the view. A touched file does not establish a live claim.
    const observed = note.sessions.reduce((latest, s) =>
      s.activityAt && s.activityAt > latest ? s.activityAt : latest, note.date);
    matches.push({ project: note.project, saved, note, sessions: note.sessions, title: hit || options[0], observed });
  }

  if (!anchorsOnly) {
    for (const session of other) {
      const project = sessionProject(session);
      const title = [session.title, session.linkedTitle].find(t => t && contains(t));
      const saved = assigned(session);
      if (!title && !(sessionsOnly && contains(session.sessionId)) && !projectMatches(project) && !(saved && contains(saved.name))) continue;
      matches.push({ project, saved, session, sessions: [session], title: title || session.title || session.linkedTitle || session.sessionId,
        observed: session.activityAt ?? "" });
    }
  }
  matches.sort((a, b) => b.observed.localeCompare(a.observed));
  // Numeric IDs identify saved projects. A name or checkout can span multiple IDs.
  const projects = [...Map.groupBy(matches, row => row.saved?.projectId ?? row.project)].map(([key, rows]) => {
    const lanes = rows.filter(row => row.note !== undefined);
    return {
      key, name: rows[0].saved?.name ?? display(rows[0].project),
      repositories: [...new Set(rows.map(row => row.project))].map(path => ({ path, name: repository(path) })),
      current: lanes.filter(row => row.note.state !== "PARKED"),
      parked: lanes.filter(row => row.note.state === "PARKED"),
      individual: rows.filter(row => row.session !== undefined),
    };
  });
  // Count source identities before truncating the view. A note can span saved
  // projects, and several logs can refer to the same session.
  const notes = new Set<string>();
  const sessions = new Set<string>();
  for (const row of matches) {
    if (row.note?.path) notes.add(row.note.path);
    for (const s of row.sessions) {
      sessions.add(JSON.stringify([s.source, s.sessionId]));
    }
  }
  // Select from the complete search, independently of the visible row numbers.
  const groupsWithHistory = matches.filter(row => row.note !== undefined).filter(row => row.sessions.length);
  const unlinked = matches.filter(row => row.session).length;
  return {
    projects, warnings, sourceWarnings, sessionsOnly, anchorsOnly,
    totals: { projects: projects.length, anchors: notes.size, sessions: sessions.size, matches: matches.length },
    groups: groupsWithHistory, unlinked, unavailable: matches.length - groupsWithHistory.length - unlinked,
  };
}

export type SearchResult = ReturnType<typeof searchWork>;
