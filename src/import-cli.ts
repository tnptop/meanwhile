import { createInterface } from "node:readline";
import { discoverAnchors } from "./anchors.js";
import { catalog, harness } from "./catalog.js";
import { previewImport, type Selection } from "./import.js";
import { inventory } from "./work-index.js";
import type { Candidate } from "./sources.js";
import { label } from "./terminal.js";

type Ask = (prompt: string) => Promise<string>;
class Cancelled extends Error {}

function describe(s: Candidate) {
  return `${harness(s.source)} · ${s.title || s.sessionId} · ${s.activityAt ?? "time unknown"} · ${s.sessionId}`;
}

async function pick<T>(ask: Ask, items: T[], describeItem: (item: T) => string, multiple: boolean) {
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
    const input = await ask(multiple ? "Session numbers (e.g. 1,3) " : "Anchor number ");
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
  const find = (s: Candidate) => rows.find(r => (r.source === s.source && r.sessionId === s.sessionId) ||
    (s.linkedLocation && s.linkedLocation === r.location));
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
      `${a.name} · ${a.sessions.length} sessions · ${a.date} · ${a.project}`, false);
    choices = anchor.sessions;
    console.log(label(`Note · ${anchor.path}`));
    if (anchor.objective) console.log(label(`Suggested objective · ${anchor.objective}`));
    console.log(label(`Checkpoint · ${anchor.date} · ${anchor.next}`));
  } else if (path && path !== "sessions") throw new Error("Choose sessions or anchors.");

  const selected = await pick(ask, choices, s => {
    const current = find(s);
    return describe(s) + (current ? ` → c${current.id}` : "");
  }, true);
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
  let task: Selection["task"];
  if (existing) {
    project = existing.projectId;
    task = existing.taskId;
  } else {
    const name = required(await ask("Project name or ID (e.g. p1) "));
    project = /^p[1-9]\d*$/.test(name) ? Number(name.slice(1)) : name;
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
    : [{ conversation: existing?.id ?? anchor?.name ?? title(selected[0]), sessions: selected }];
  const preview = previewImport(directory, { project, task, conversations, reassign: !!target });
  displayPreview(preview.plan, rows);
  const answer = await ask(`Type ${preview.action} to save [cancel] `);
  if (answer !== preview.action) {
    preview.cancel();
    throw new Cancelled();
  }
  const result = preview.confirm(answer);
  console.log(`Saved · ${[...new Set(result.conversationIds)].map(id => `c${id}`).join(", ")}`);
}

function displayPreview(plan: ReturnType<typeof previewImport>["plan"], rows: ReturnType<typeof inventory>) {
  const destinations = new Map(rows.map(r => [r.id, r]));
  const p = plan.project;
  const t = plan.task;
  const saved = rows.find(r => r.taskId === t);
  console.log("\nImport preview");
  console.log(label(`Project   ${typeof p === "number" ? `p${p} ${rows.find(r => r.projectId === p)?.name}` : p}`));
  console.log(label(`Task      ${typeof t === "number" ? `t${t} ${saved?.task}${saved?.archived ? " [archived]" : ""}` : t?.title ?? "Unassigned"}`));
  if (t) console.log(label(`Objective ${typeof t === "number" ? saved?.objective : t.objective}`));

  for (const { conversation, sessions } of plan.conversations) {
    console.log(label(typeof conversation === "number"
      ? `  c${conversation}  ${destinations.get(conversation)?.title}` : `  New  ${conversation}`));
    for (const s of sessions) {
      console.log(label(`    ${s.linked ? "Refresh" : "Link"} · ${describe(s)}`));
      console.log(label(`    ${s.location}`));
      if (s.linkedLocation) console.log(label(`    Linked Claude transcript · ${s.linkedLocation}`));
      else if (s.linkedClaudeId) console.log("    Linked Claude transcript missing or outside selected sources.");
      if (s.previous !== undefined) {
        console.log(`    Replace the standalone Claude Code link in c${s.previous} with this OpenCode session.`);
      }
      if (s.linked && s.linked !== conversation) {
        console.log(`    Move this session from c${s.linked} to c${conversation}.`);
      }
    }
  }
}

export async function importWork(directory: string) {
  console.log("Meanwhile · Import selected work   (q to cancel)");
  const input = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  const ask: Ask = async prompt => {
    process.stdout.write(prompt);
    const line = await lines.next();
    if (line.done || line.value.trim() === "q") throw new Cancelled();
    return line.value.trim();
  };
  try {
    await choose(ask, directory);
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error;
    console.log("Cancelled. No changes saved.");
  } finally {
    input.close();
  }
}
