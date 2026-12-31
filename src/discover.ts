import { scanAnchors } from "./anchors.js";
import { catalog, harness } from "./catalog.js";
import { projectResolver } from "./projects.js";
import type { Candidate } from "./sources.js";
import { inventory, projectNames, sessionLookup, setProjectName } from "./work-index.js";
import { label } from "./terminal.js";

export function count(n: number, noun: string) {
  return `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
}

function short(text: string) {
  const chars = [...label(text).trim().replace(/\s+/g, " ")];
  return chars.length <= 60 ? chars.join("") : chars.slice(0, 59).join("") + "…";
}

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
  if (!name || label(name) !== name) throw new Error("Enter a project name on one line.");
  const { claude, anchors, other, repository, display, sessionProject } = collect(directory);
  const keys = new Set([...anchors.map(a => a.project), ...other.map(sessionProject)]);
  const matches = keys.has(target) ? [target]
    : [...keys].filter(key => target === repository(key) || target === display(key));
  if (!matches.length) throw new Error("No matching project. Try discover.");
  if (matches.length > 1) throw new Error("Several projects match. Use the full key from discover --details.");
  setProjectName(directory, claude, matches[0], name);
  console.log(label(`Discovery name saved · ${repository(matches[0])} → ${name}`));
}

export type Options = { query: string; details: boolean; anchorsOnly: boolean; sessionsOnly: boolean; all: boolean };

export function discovery(directory: string, sessionsOnly = false) {
  const rows = inventory(directory);
  return { ...collect(directory, sessionsOnly), rows, lookup: sessionLookup(rows) };
}

export type Discovery = ReturnType<typeof discovery>;
export type Work = {
  project: string;
  title: string;
  note?: Discovery["anchors"][number];
  sessions: Candidate[];
};

export function renderDiscovery(data: Discovery, { query, details, anchorsOnly, sessionsOnly, all }: Options, interactive = false) {
  const { anchors, other, warnings, sourceWarnings, repository, display, sessionProject, lookup } = data;
  const choices: Work[] = [];
  function number(work: Work) {
    if (!interactive || !work.sessions.length) return "";
    choices.push(work);
    return choices.length + "  ";
  }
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
    matches.push({ project: note.project, saved, note, title: hit || options[0], observed });
  }

  if (!anchorsOnly) {
    for (const session of other) {
      const project = sessionProject(session);
      const title = [session.title, session.linkedTitle].find(t => t && contains(t));
      const saved = assigned(session);
      if (!title && !(sessionsOnly && contains(session.sessionId)) && !projectMatches(project) && !(saved && contains(saved.name))) continue;
      matches.push({ project, saved, session, title: title || session.title || session.linkedTitle || "Untitled",
        observed: session.activityAt ?? "" });
    }
  }
  matches.sort((a, b) => b.observed.localeCompare(a.observed));
  // Numeric IDs identify saved projects. A name or checkout can span multiple IDs.
  const projects = [...Map.groupBy(matches, row => row.saved?.projectId ?? row.project)];
  const limit = <T>(rows: T[], count: number) => all || anchorsOnly ? rows : rows.slice(0, count);
  const visible = limit(projects, 4);
  // Count source identities before truncating the view. A note can span saved
  // projects, and several logs can refer to the same session.
  const notes = new Set<string>();
  const sessions = new Set<string>();
  for (const row of matches) {
    if (row.note?.path) notes.add(row.note.path);
    for (const s of row.note ? row.note.sessions : [row.session]) {
      sessions.add(JSON.stringify([s.source, s.sessionId]));
    }
  }
  console.log(interactive ? "Meanwhile · Import" : "Meanwhile · Discover");
  console.log([count(projects.length, "project"), count(notes.size, "anchor"), count(sessions.size, "session")].join(" · "));
  if (!matches.length) console.log("No matches.");
  let shown = 0;
  for (const [key, rows] of visible) {
    console.log(`\n${label(rows[0].saved?.name ?? display(rows[0].project))}`);
    if (details) {
      if (typeof key === "number") console.log(`  Saved project · p${key}`);
      for (const path of new Set(rows.map(row => row.project))) {
        console.log(label(`  Repository · ${repository(path)} · ${path}`));
      }
    }
    const lanes = rows.filter(row => row.note !== undefined);
    const current = lanes.filter(row => row.note.state !== "PARKED");
    const parked = lanes.filter(row => row.note.state === "PARKED");
    const unlinked = rows.filter(row => row.session !== undefined);
    for (const group of [current, parked]) {
      if (group === parked && group.length) console.log(`  Parked (${group.length})`);
      for (const { note, title } of limit(group, group === parked ? 1 : 4)) {
        shown++;
        const gap = !note.sessions.length ? " · history unavailable" : note.unresolved ? " · partial history" : "";
        const count = note.sessions.length > 1 ? ` · ${note.sessions.length} sessions` : "";
        const state = note.state === "UNKNOWN" ? " · state unknown" : "";
        const prefix = number({ project: note.project, title, note, sessions: note.sessions });
        console.log(`    ${prefix}${short(title)}${count}${state}${gap}`);
        if (details) {
          if (note.objective && note.objective !== title) console.log(label(`      ${note.objective}`));
          if (note.progress) console.log(label(`      Progress · ${note.progress}`));
          console.log(label(`      ${note.date || "Unknown date"} · ${note.next || "No next action recorded"}`));
          console.log(label(`      ${note.path ? "Anchor" : "Lane"} · ${note.name}`));
          if (note.unresolved) console.log(`      ${note.unresolved} missing or ambiguous links`);
          for (const s of note.sessions) {
            const title = s.title ? s.title + " · " : "";
            console.log(label(`      ${harness(s.source)} · ${title}${s.sessionId}`));
          }
        }
      }
    }
    if (unlinked.length) console.log(`  ${sessionsOnly ? "Sessions" : "Unlinked sessions"} (${unlinked.length})`);
    for (const { project, session, title } of limit(unlinked, Math.max(1, 4 - current.length))) {
      shown++;
      const prefix = number({ project, title: session.title || session.linkedTitle ? title : session.sessionId, sessions: [session] });
      console.log(`    ${prefix}${short(title)} · ${session.activityAt?.slice(0, 10) ?? "unknown date"}`);
      if (details) console.log(label(`      ${harness(session.source)} · ${session.sessionId}`));
    }
  }
  if (interactive && matches.length && !choices.length) {
    console.log("No linked history in this view. Try import --sessions for individual sessions.");
  }
  if (!interactive && shown < matches.length) console.log("See more · discover <search> or --all");
  for (const warning of sourceWarnings) console.log(label(warning));
  if (warnings.length) {
    if (!details) console.log(`${count(warnings.length, "source issue")} · use --details`);
    if (details) for (const warning of warnings) console.log(label(warning));
  }
  // Select from the complete search, independently of the visible row numbers.
  const groupsWithHistory = matches.flatMap(({ project, title, note }) =>
    note?.sessions.length ? [{ project, title, note, sessions: note.sessions }] : []);
  const unlinked = matches.filter(row => row.session).length;
  return { choices, groups: groupsWithHistory, unlinked, unavailable: matches.length - groupsWithHistory.length - unlinked };
}
