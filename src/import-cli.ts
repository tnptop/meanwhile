import { createInterface } from "node:readline";
import { count, discovery, renderDiscovery, type Discovery, type Options, type Work } from "./discover.js";
import { discoverAnchors } from "./anchors.js";
import { catalog, harness } from "./catalog.js";
import { previewBatch, previewImport, type Selection } from "./import.js";
import { projectResolver } from "./projects.js";
import { inventory, projectNames, sessionLookup } from "./work-index.js";
import type { Candidate } from "./sources.js";
import { label } from "./terminal.js";

type Ask = (prompt: string) => Promise<string>;
type Preview = ReturnType<typeof previewImport>;
class Cancelled extends Error {}

function describe(s: Candidate) {
  return `${harness(s.source)} · ${s.title || s.sessionId} · ${s.activityAt ?? "time unknown"} · ${s.sessionId}`;
}

async function pick<T>(ask: Ask, items: T[], describeItem: (item: T) => string, multiple: boolean, allByDefault = false) {
  let page = 0;
  let filter = "";
  const size = 12;
  while (true) {
    const matches = items.filter(item => describeItem(item).toLowerCase().includes(filter));
    const start = page * size;
    for (const [i, item] of matches.slice(start, start + size).entries()) {
      console.log(`  ${start + i + 1}  ${label(describeItem(item))}`);
    }
    console.log(`${matches.length} matches · /filter · / clears · n/p pages · q cancels`);
    const input = await ask(allByDefault ? "Session numbers [Enter selects all matches] " :
      multiple ? "Session numbers (e.g. 1,3) " : "Anchor number ");
    if (allByDefault && !input && matches.length) return matches;
    if (input.startsWith("/")) {
      filter = input.slice(1).trim().toLowerCase();
      page = 0;
    } else if (input === "n" && start + size < matches.length) page++;
    else if (input === "p" && page) page--;
    else {
      const numbers = [...new Set(input.split(/[,\s]+/).map(Number))];
      if ((multiple || numbers.length === 1) &&
          numbers.every(n => Number.isInteger(n) && n > 0 && n <= matches.length)) {
        return numbers.map(n => matches[n - 1]);
      }
      console.log("Choose a number from the list.");
    }
  }
}

function required(text: string) {
  if (!text) throw new Error("A name or identifier is required. Nothing saved.");
  return text;
}

async function choose(ask: Ask, directory: string) {
  const scope = (await ask("Sources [both / claude / opencode] ")) || "both";
  if (scope !== "both" && scope !== "claude" && scope !== "opencode") {
    throw new Error("Choose both, claude or opencode.");
  }
  const { sessions, warnings, claude, db } = catalog(scope);
  if (scope !== "opencode") console.log(`Claude Code · ${label(claude)}`);
  if (scope !== "claude") console.log(`OpenCode · ${label(db)}`);
  for (const warning of warnings) console.error(label(warning));
  const rows = inventory(directory);
  const lookup = sessionLookup(rows);
  const available = sessions.filter(s => !s.source.startsWith("claude:") ||
    !rows.some(r => r.linkedLocation === s.location));
  if (!available.length) throw new Error("No sessions available in the selected sources.");

  const path = await ask("Select [sessions / anchors] ");
  let choices = available;
  let anchor;
  if (path === "anchors") {
    const notes = discoverAnchors(claude, available);
    for (const warning of notes.warnings) console.error(label(warning));
    if (!notes.anchors.length) throw new Error("No anchors with usable links. Try individual sessions.");
    [anchor] = await pick(ask, notes.anchors, a =>
      `${a.name} · ${a.sessions.length} sessions · ${a.date || "Unknown date"} · ${a.project}`, false);
    choices = anchor.sessions;
    if (anchor.path) console.log(label(`Note · ${anchor.path}`));
    else console.log("Lane links only · task state unknown.");
    if (anchor.objective) console.log(label(`Suggested objective · ${anchor.objective}`));
    if (anchor.progress) console.log(label(`Progress · ${anchor.progress}`));
    if (anchor.next) console.log(label(`Checkpoint · ${anchor.date || "Unknown date"} · ${anchor.next}`));
  } else if (path && path !== "sessions") throw new Error("Choose sessions or anchors.");

  const selected = await pickSessions(ask, choices, lookup);
  const projects = projectResolver(anchor?.sessions ?? selected, projectNames(directory, claude));
  const keys = new Set(selected.map(projects.sessionProject));
  const key = anchor ? projects.laneProject(anchor.project, anchor.sessions)
    : keys.size === 1 ? projects.sessionProject(selected[0]) : undefined;
  const suggestion = key && key !== "Unknown project" ? projects.display(key) : "";
  const selection = await configure(ask, rows, selected, suggestion, anchor);
  const preview = previewImport(directory, selection);
  displayPreview(preview.plan, rows);
  await confirm(ask, preview);
}

function pickSessions(ask: Ask, choices: Candidate[], lookup: Discovery["lookup"], allByDefault = false) {
  return pick(ask, choices, s => {
    const { current, standalone } = lookup(s);
    const conflict = standalone && standalone.id !== current?.id
      ? ` · standalone Claude link in c${standalone.id}` : "";
    return describe(s) + (current ? ` → c${current.id}` : "") + conflict;
  }, true, allByDefault);
}

async function configure(ask: Ask, rows: Discovery["rows"], selected: Candidate[], suggested: string,
                         anchor?: Work["note"], titleOverride?: string): Promise<Selection> {
  const lookup = sessionLookup(rows);
  const find = (s: Candidate) => lookup(s).current;
  const known = selected.map(find).find(Boolean);
  const destinations = new Map(rows.map(r => [r.id, r]));
  for (const r of destinations.values()) {
    console.log(label(`p${r.projectId} ${r.name} / ${r.taskId ? `t${r.taskId} ${r.task}` : "Unassigned"} / c${r.id} ${r.title}${r.archived ? " [archived]" : ""}`));
  }
  const grouping = await ask(`Group [${anchor ? "together / separate" : "separate / together"} / conversation ID (e.g. c1)] `)
    || (anchor ? "together" : "separate");
  const target = /^c[1-9]\d*$/.test(grouping) ? destinations.get(Number(grouping.slice(1))) : undefined;
  if (!target && grouping !== "together" && grouping !== "separate") {
    throw new Error("Choose together, separate or an existing conversation ID.");
  }

  const existing = target ?? known;
  let project: Selection["project"];
  let task: Selection["task"] = existing?.taskId ?? null;
  if (existing) {
    project = existing.projectId;
  } else {
    // A shared display name alone cannot select an existing project.
    const fallback = rows.some(r => r.name === suggested) ? "" : suggested;
    const name = await ask(`Project name or ID (e.g. p1)${fallback ? " [" + label(fallback) + "]" : ""} `);
    project = /^p[1-9]\d*$/.test(name) ? Number(name.slice(1)) : required(name || fallback);
  }
  if (!existing || (anchor && titleOverride && !existing.taskId)) {
    const work = await ask("Task name or ID (e.g. t1) [unassigned] ");
    if (!work) task = null;
    else if (/^t[1-9]\d*$/.test(work)) task = Number(work.slice(1));
    else {
      const suggestion = anchor?.objective || "";
      const objective = await ask(suggestion ? "Objective [use suggested objective] " : "Objective ");
      task = { title: work, objective: required(objective || suggestion) };
    }
  }

  const title = (s: Candidate) => s.title || s.sessionId;
  const conversations = grouping === "separate"
    ? selected.map(s => ({ conversation: find(s)?.id ?? title(s), sessions: [s] }))
    : [{ conversation: existing?.id ?? titleOverride ?? anchor?.name ?? title(selected[0]), sessions: selected }];
  return { project, task, conversations, reassign: !!target };
}

async function confirm(ask: Ask, preview: Preview | ReturnType<typeof previewBatch>, details?: () => void) {
  const bulk = "plans" in preview;
  const answers: string[] = [];
  for (const action of preview.actions) {
    const step = answers.length + 1 === preview.actions.length ? "save" : "continue";
    let answer;
    do {
      const choices = bulk ? "Import groups [yes / details / cancel] " : "Import [yes / edit / details / cancel] ";
      const prompt = action === "yes" && details ? choices : `Type ${action} to ${step} [cancel] `;
      answer = await ask(prompt);
      if (details && (answer === "details" || answer === "d")) details();
      else break;
    } while (true);
    if (details && !bulk && answer === "edit") {
      preview.cancel();
      return "edit";
    }
    if (answer !== action) {
      preview.cancel();
      throw new Cancelled();
    }
    answers.push(answer);
  }
  const result = preview.confirm(...answers);
  const ids = new Set(Array.isArray(result) ? result.flatMap(r => r.conversationIds) : result.conversationIds);
  const description = bulk && ids.size > 5 ? count(ids.size, "conversation") : [...ids].map(id => `c${id}`).join(", ");
  console.log(`${details ? "Imported" : "Saved"} · ${description}`);
}

function printDestination({ project, task }: Preview["plan"], rows: Discovery["rows"]) {
  const projectName = typeof project === "number" ? `p${project} ${rows.find(r => r.projectId === project)?.name}` : project;
  console.log(label(`Project       ${projectName}`));
  if (!task) return;
  if (typeof task === "number") {
    const saved = rows.find(r => r.taskId === task);
    console.log(label(`Task          t${task} ${saved?.task}${saved?.archived ? " [archived]" : ""}`));
    console.log(label(`Objective     ${saved?.objective}`));
  } else {
    console.log(label(`Task          ${task.title}`));
    console.log(label(`Objective     ${task.objective}`));
  }
}

function displayPreview(plan: Preview["plan"], rows: Discovery["rows"]) {
  const destinations = new Map(rows.map(r => [r.id, r]));
  console.log("\nImport preview");
  printDestination(plan, rows);
  if (!plan.task) console.log("Task          Unassigned");

  for (const { conversation, sessions } of plan.conversations) {
    console.log(label(typeof conversation === "number"
      ? `  c${conversation}  ${destinations.get(conversation)?.title}` : `  New  ${conversation}`));
    for (const s of sessions) {
      console.log(label(`    ${s.linked ? "Refresh" : "Link"} · ${describe(s)}`));
      console.log(label(`    ${s.location}`));
      if (s.changesTranscript) {
        console.log(label(`    Current Claude transcript · ${s.savedLocation}`));
        console.log(label(`    Proposed Claude transcript · ${s.linkedLocation}`));
      } else if (s.linkedLocation) console.log(label(`    Linked Claude transcript · ${s.linkedLocation}`));
      else if (s.savedLocation) console.log(label(`    Keep saved Claude transcript · ${s.savedLocation}`));
      else if (s.linkedClaudeId) console.log("    Linked Claude transcript missing or outside selected sources.");
      if (s.previous !== undefined) {
        console.log(`    Replace the standalone Claude Code link in c${s.previous} with this OpenCode session.`);
      }
      if (s.previous !== undefined && s.previous !== s.linked && s.previous !== conversation) {
        console.log(`    Move the Claude transcript from c${s.previous} to c${conversation}.`);
      }
      if (s.linked && s.linked !== conversation) {
        console.log(`    Move this session from c${s.linked} to c${conversation}.`);
      }
    }
  }
}

async function selectWork(ask: Ask, data: Discovery, options: Options) {
  while (true) {
    const view = renderDiscovery(data, options, true);
    const { choices, groups } = view;
    const star = groups.length ? " · * select all groups" : "";
    const expand = options.anchorsOnly ? "" : options.all ? " · a show fewer" : " · a show all";
    const detail = options.details ? "d hide details" : "d details";
    const answer = await ask(`Select work${star} · /search · ${detail}${expand} · q cancel  `);
    if (answer === "cancel") throw new Cancelled();
    if (answer === "*" && groups.length) return view;
    if (answer.startsWith("/")) options.query = answer.slice(1);
    else if (answer === "d" || answer === "details") options.details = !options.details;
    else if (answer === "a" && !options.anchorsOnly) options.all = !options.all;
    else if (/^[1-9]\d*$/.test(answer) && choices[Number(answer) - 1]) return choices[Number(answer) - 1];
    else console.log("Choose a numbered item or search with /text.");
  }
}

async function propose(ask: Ask, work: Work, data: Discovery, projects?: Map<string, Selection["project"]>): Promise<Selection | undefined> {
  const destinations = new Map<string, Discovery["rows"][number]>();
  for (const session of work.sessions) {
    const { current, standalone } = data.lookup(session);
    for (const row of [current, standalone]) {
      if (row) destinations.set(`c${row.id}`, row);
    }
  }
  let saved = destinations.values().next().value;
  if (destinations.size > 1) {
    console.log(label(`Conflicting links · ${work.title}`));
    for (const [id, row] of destinations) {
      console.log(label(`  ${id}  ${row.title} · p${row.projectId} ${row.name}${row.task ? " · " + row.task : ""}`));
    }
    const answer = await ask(projects ? "Conversation ID [cancel] " : "Conversation ID [edit / cancel] ");
    if (answer === "edit") return;
    saved = destinations.get(answer);
    if (!saved) throw new Cancelled();
  }
  const name = data.display(work.project);
  let project = saved?.projectId ?? projects?.get(work.project) ?? name;
  if (!saved && !projects?.has(work.project)) {
    if (work.project === "Unknown project") return;
    const matches = new Map(data.rows.filter(r => r.name === name).map(r => [`p${r.projectId}`, r.projectId]));
    if (matches.size) {
      console.log(label(`Projects with the same name · ${work.project}`));
      for (const id of matches.keys()) console.log(label(`  ${id} ${name}`));
      const answer = await ask(projects ? "Project ID [new / cancel] " : "Project ID [new / edit / cancel] ");
      if (answer === "edit") return;
      if (answer !== "new") {
        const id = matches.get(answer);
        if (!id) throw new Cancelled();
        project = id;
      }
    }
    projects?.set(work.project, project);
  }
  const task = saved?.taskId ?? (work.note?.objective
    ? { title: saved?.title ?? work.title, objective: work.note.objective }
    : null);
  return {
    project, task, reassign: destinations.size > 1,
    conversations: [{ conversation: saved?.id ?? work.title, sessions: work.sessions }],
  };
}

type Group = ReturnType<typeof renderDiscovery>["groups"][number];

// A session has one owner in the index. Never let log order decide between
// competing groups, and keep the remaining sessions in their original order.
async function resolveOverlaps(ask: Ask, data: Discovery, groups: Group[]) {
  const links = groups.flatMap(group => group.sessions.map(session => ({ group, session })));
  const claims = Map.groupBy(links, ({ session }) => JSON.stringify([session.source, session.sessionId]));
  const excluded = new Set<Candidate>();
  for (const matches of claims.values()) {
    if (matches.length < 2) continue;
    console.log(label(`Several groups include ${describe(matches[0].session)}`));
    for (const [i, { group }] of matches.entries()) {
      console.log(label(`  ${i + 1}  ${data.display(group.project)} · ${group.note.name}`));
    }
    const answer = await ask("Keep this session in group number [cancel] ");
    const selected = matches[Number(answer) - 1];
    if (!selected) throw new Cancelled();
    for (const match of matches) {
      if (match !== selected) excluded.add(match.session);
    }
  }
  if (!excluded.size) return groups;
  return groups.flatMap(group => {
    const sessions = group.sessions.filter(s => !excluded.has(s));
    if (!sessions.length) return [];
    if (sessions.length === group.sessions.length) return [group];
    const title = sessions.some(s => s.title === group.title || s.linkedTitle === group.title)
      ? group.title : sessions.at(-1)?.title || group.note.objective || group.note.name;
    return [{ ...group, title, sessions }];
  });
}

async function importGroups(ask: Ask, directory: string, data: Discovery,
                            view: ReturnType<typeof renderDiscovery>, detailed: boolean) {
  const { unlinked, unavailable } = view;
  const groups = await resolveOverlaps(ask, data, view.groups);
  const projects = new Map<string, Selection["project"]>();
  const selections: Selection[] = [];
  for (const work of groups) {
    const next = await propose(ask, work, data, projects);
    if (!next) throw new Cancelled();
    // Share a project by directory while keeping one task proposal per group.
    if (typeof next.project === "string") next.newProjectKey = work.project;
    selections.push(next);
  }
  const preview = previewBatch(directory, selections);
  const parked = groups.filter(w => w.note.state === "PARKED").length;
  const total = groups.reduce((n, w) => n + w.sessions.length, 0);
  const missing = groups.reduce((n, w) => n + w.note.unresolved, 0);
  console.log(`\n${count(groups.length, "group")} · ${parked} parked · ${count(total, "session")}`);
  const byProject = Map.groupBy(preview.plans, plan =>
    typeof plan.project === "number" ? plan.project : plan.newProjectKey);
  for (const plans of byProject.values()) {
    const { project } = plans[0];
    const name = typeof project === "number" ? `p${project} ${data.rows.find(r => r.projectId === project)?.name}` : project;
    const conversations = plans.flatMap(p => p.conversations);
    const fresh = conversations.filter(g => typeof g.conversation === "string").length;
    const existing = new Set(conversations.map(g => g.conversation).filter(id => typeof id === "number"));
    const tasks = plans.filter(p => p.task && typeof p.task === "object").length;
    const unassigned = plans.filter(p => p.task === null).length;
    const extra = unassigned ? ` · ${unassigned} unassigned` : "";
    console.log(label(`  ${name} · ${count(tasks, "new task")} · ${count(fresh, "new conversation")} · ${existing.size} existing${extra}`));
  }
  if (unlinked || unavailable) console.log(`Excluded · ${count(unlinked, "unlinked session")} · ${unavailable} without history`);
  if (groups.length < view.groups.length) {
    console.log(`No sessions left after resolving shared history · ${count(view.groups.length - groups.length, "group")}`);
  }
  if (missing) console.log(`Partial history · ${missing} missing or ambiguous links skipped`);
  const details = () => {
    for (const plan of preview.plans) displayPreview(plan, data.rows);
  };
  if (detailed || preview.actions[0] !== "yes") details();
  await confirm(ask, preview, details);
}

async function browse(ask: Ask, directory: string, options: Options) {
  const data = discovery(directory, options.sessionsOnly);
  const work = await selectWork(ask, data, options);
  if ("groups" in work) return importGroups(ask, directory, data, work, options.details);
  let selection = await propose(ask, work, data);
  while (true) {
    if (!selection) {
      const selected = work.sessions.length > 1 ? await pickSessions(ask, work.sessions, data.lookup, true) : work.sessions;
      if (work.note?.objective) console.log(label(`Suggested objective · ${work.note.objective}`));
      const name = work.project === "Unknown project" ? "" : data.display(work.project);
      selection = await configure(ask, data.rows, selected, name, work.note, work.title);
    }
    const preview = previewImport(directory, selection);
    const details = () => {
      const note = work.note;
      if (note?.path) console.log(label(`Note · ${note.path}`));
      if (note?.objective) console.log(label(`Suggested objective · ${note.objective}`));
      if (note?.progress) console.log(label(`Progress · ${note.progress}`));
      if (note?.next) console.log(label(`Checkpoint · ${note.date} · ${note.next}`));
      displayPreview(preview.plan, data.rows);
    };
    if (options.details || preview.actions[0] !== "yes") details();
    else summary(preview.plan, work, data.rows);
    if (await confirm(ask, preview, details) !== "edit") return;
    selection = undefined;
  }
}

function summary(plan: Preview["plan"], work: Work, rows: Discovery["rows"]) {
  console.log();
  printDestination(plan, rows);
  if (!plan.task && work.note) {
    const reason = work.note.objective ? "" : " · no recorded objective";
    console.log(`Task          Unassigned${reason}`);
  }
  for (const { conversation, sessions } of plan.conversations) {
    const title = typeof conversation === "number" ? "c" + conversation + " " + rows.find(r => r.id === conversation)?.title : conversation;
    const history = [...Map.groupBy(sessions, s => harness(s.source))]
      .map(([source, group]) => `${group.length} ${source} session${group.length === 1 ? "" : "s"}`).join(" · ");
    const linked = sessions.filter(s => s.linked !== undefined).length;
    console.log(label(`Conversation  ${title}`));
    console.log(`History       ${history}${linked ? " · " + (sessions.length - linked) + " new · " + linked + " already linked" : ""}`);
  }
  if (work.note?.unresolved) console.log(`Partial history · ${work.note.unresolved} missing or ambiguous links skipped`);
  if (work.note?.next) {
    console.log(`\nLast checkpoint · ${work.note.date}`);
    console.log(label(`  ${work.note.next}`));
  }
}

export async function importWork(directory: string, options?: Options) {
  if (!options) console.log("Meanwhile · Import selected work   (q to cancel)");
  const input = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  const ask: Ask = async prompt => {
    process.stdout.write(prompt);
    const line = await lines.next();
    if (line.done || line.value.trim() === "q") throw new Cancelled();
    return line.value.trim();
  };
  try {
    if (options) await browse(ask, directory, options);
    else await choose(ask, directory);
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error;
    console.log("Cancelled. No changes saved.");
  } finally {
    input.close();
  }
}
