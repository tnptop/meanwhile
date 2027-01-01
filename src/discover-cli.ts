import { harness } from "./catalog.js";
import type { SearchResult, Work } from "./discover.js";
import { count, label } from "./terminal.js";

export type Options = { query: string; details: boolean; anchorsOnly: boolean; sessionsOnly: boolean; all: boolean };

function short(text: string) {
  const chars = [...label(text).trim().replace(/\s+/g, " ")];
  return chars.length <= 60 ? chars.join("") : chars.slice(0, 59).join("") + "…";
}

export function renderDiscovery(result: SearchResult, { details, all }: Options, interactive = false) {
  const { projects, warnings, sourceWarnings, totals, sessionsOnly, anchorsOnly } = result;
  const limit = <T>(rows: T[], count: number) => all || anchorsOnly ? rows : rows.slice(0, count);
  const choices: Work[] = [];
  function number(work: Work) {
    if (!interactive || !work.sessions.length) return "";
    choices.push(work);
    return choices.length + "  ";
  }
  console.log(interactive ? "Meanwhile · Import" : "Meanwhile · Discover");
  console.log([count(totals.projects, "project"), count(totals.anchors, "anchor"), count(totals.sessions, "session")].join(" · "));
  if (!totals.matches) console.log("No matches.");
  let shown = 0;
  for (const { key, name, repositories, current, parked, individual: unlinked } of limit(projects, 4)) {
    console.log(`\n${label(name)}`);
    if (details) {
      if (typeof key === "number") console.log(`  Saved project · p${key}`);
      for (const repo of repositories) {
        console.log(label(`  Repository · ${repo.name} · ${repo.path}`));
      }
    }
    for (const group of [current, parked]) {
      if (group === parked && group.length) console.log(`  Parked (${group.length})`);
      for (const row of limit(group, group === parked ? 1 : 4)) {
        const { note, title } = row;
        shown++;
        const gap = !note.sessions.length ? " · history unavailable" : note.unresolved ? " · partial history" : "";
        const count = note.sessions.length > 1 ? ` · ${note.sessions.length} sessions` : "";
        const state = note.state === "UNKNOWN" ? " · state unknown" : "";
        const prefix = number(row);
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
    for (const row of limit(unlinked, Math.max(1, 4 - current.length))) {
      shown++;
      const { session } = row;
      const title = session.title || session.linkedTitle ? row.title : "Untitled";
      const prefix = number(row);
      console.log(`    ${prefix}${short(title)} · ${session.activityAt?.slice(0, 10) ?? "unknown date"}`);
      if (details) console.log(label(`      ${harness(session.source)} · ${session.sessionId}`));
    }
  }
  if (interactive && totals.matches && !choices.length) {
    console.log("No linked history in this view. Try import --sessions for individual sessions.");
  }
  if (!interactive && shown < totals.matches) console.log("See more · discover <search> or --all");
  for (const warning of sourceWarnings) console.log(label(warning));
  if (warnings.length) {
    if (!details) console.log(`${count(warnings.length, "source issue")} · use --details`);
    if (details) for (const warning of warnings) console.log(label(warning));
  }
  return choices;
}
