#!/usr/bin/env node
import { InvalidCutoff } from "./changes.js";
import { printChanges } from "./changes-cli.js";
import { discovery, nameProject, searchWork } from "./discover.js";
import { renderDiscovery } from "./discover-cli.js";
import { checkExecution } from "./execution.js";
import { printExecution } from "./execution-cli.js";
import { printConversations } from "./history-cli.js";
import { importWork } from "./import-cli.js";
import { label } from "./terminal.js";
import { listWork, setArchived, showWork, workspace, type Entry } from "./work-index.js";

const title = "Meanwhile · พลาง";
const help = `${title}

Usage
  meanwhile [list [--archived]]
  meanwhile discover [search] [--anchors | --all] [--details]
  meanwhile name-project <repository> <display name>
  meanwhile import [search] [--anchors | --all] [--details]
  meanwhile import [search] --sessions [--all] [--details]
  meanwhile import --manual
  meanwhile show <task ID> [--details]
  meanwhile show <conversation ID> [--details] [--all] [--linked]
  meanwhile changes --since <date or timestamp> [--tasks | --details] [--archived]
  meanwhile running [--details]
  meanwhile archive <task ID>
  meanwhile restore <task ID>

Use plang for the same commands. Task IDs look like t1 and conversation IDs like c1.
Use -h or --help to show this help without opening the index.`;

function taskLine(entry: Entry): string {
  return entry.taskId === null ? "Unassigned"
    : `t${entry.taskId}  ${label(entry.task!)}${entry.archived ? "  [archived]" : ""}`;
}

function printList({ rows, hasHidden }: ReturnType<typeof listWork>): void {
  console.log(`${title}\n\nWork index`);
  if (!rows.length) console.log(hasHidden ? "No active work." : "No tracked work yet.");
  const isParked = (row: typeof rows[number]) => row.anchorState === "PARKED";

  for (const [id, project] of Map.groupBy(rows, row => row.projectId)) {
    console.log(`\np${id}  ${label(project[0].project)}`);
    const tasks = [...Map.groupBy(project, row => row.taskId).values()];
    const sections = Map.groupBy(tasks, task => task.every(isParked));
    for (const held of [false, true]) {
      const groups = sections.get(held);
      if (!groups) continue;
      if (held) console.log("  Parked");
      const indent = held ? "    " : "  ";
      for (const group of groups) {
        const first = group[0];
        if (group.length === 1 && first.task === first.conversation) {
          const archived = first.archived ? "  [archived]" : "";
          console.log(`${indent}t${first.taskId}  c${first.conversationId}  ${label(first.conversation)}${archived}`);
          continue;
        }
        console.log(indent + taskLine(first));
        for (const row of group) {
          const state = !held && isParked(row) ? "  [parked]" : "";
          console.log(`${indent}  c${row.conversationId}  ${label(row.conversation)}${state}`);
        }
      }
    }
  }
  if (hasHidden) console.log("\nUse list --archived to include archived tasks.");
  console.log("\nUse --help to see available commands.");
}

async function printDetails(rows: ReturnType<typeof showWork>, conversation: boolean, args: string[]) {
  const first = rows[0];
  console.log(`${label(first.project)} / ${taskLine(first)}`);
  if (first.objective) console.log(`Objective  ${label(first.objective)}`);
  await printConversations(rows, conversation, args);
}

async function main(args: string[]): Promise<number> {
  const [command = "list", arg] = args;
  if (args.length === 1 && (command === "--help" || command === "-h")) {
    console.log(help);
    return 0;
  }
  const id = arg?.match(/^([tc])([1-9]\d*)$/);
  const number = Number(id?.[2]);
  const directory = () => workspace(process.env.MEANWHILE_HOME);
  try {
    if (command === "name-project" && args.length === 3) {
      const { repository, name } = nameProject(directory(), arg, args[2]);
      console.log(label(`Discovery name saved · ${repository} → ${name}`));
      return 0;
    }
    if (command === "import" && args.length === 2 && arg === "--manual") {
      await importWork(directory());
      return 0;
    }
    if (command === "discover" || command === "import") {
      const flags = args.slice(1).filter(s => s.startsWith("--"));
      const terms = args.slice(1).filter(s => !s.startsWith("--"));
      const allowed = ["--anchors", "--all", "--details"];
      if (command === "import") allowed.push("--sessions");
      const anchorsOnly = flags.includes("--anchors");
      const sessionsOnly = flags.includes("--sessions");
      const all = flags.includes("--all");
      if (terms.length <= 1 && flags.every(f => allowed.includes(f))
          && new Set(flags).size === flags.length && !(anchorsOnly && (all || sessionsOnly))) {
        const options = {
          query: terms[0] ?? "", details: flags.includes("--details"),
          anchorsOnly, sessionsOnly, all,
        };
        if (command === "discover") renderDiscovery(searchWork(discovery(directory()), options), options);
        else await importWork(directory(), options);
        return 0;
      }
    }
    if (command === "changes" && arg === "--since" && args[2] && !args[2].startsWith("--")) {
      const flags = args.slice(3);
      const tasks = flags.includes("--tasks");
      const details = flags.includes("--details");
      if (flags.every(f => ["--tasks", "--details", "--archived"].includes(f))
          && new Set(flags).size === flags.length && !(tasks && details)) {
        await printChanges(directory(), args[2], { tasks, details, includeArchived: flags.includes("--archived") });
        return 0;
      }
    }
    if (command === "running" && (args.length === 1 || (args.length === 2 && arg === "--details"))) {
      printExecution(await checkExecution(directory()), arg === "--details");
      return 0;
    }
    if (command === "list" && (args.length <= 1 || (args.length === 2 && arg === "--archived"))) {
      printList(listWork(directory(), arg === "--archived"));
      return 0;
    }
    if (id && Number.isSafeInteger(number)) {
      const flags = args.slice(2);
      const kind = id[1] === "t" ? "t" : "c";
      if (command === "show" && flags.every(f => f === "--details" || (kind === "c" && (f === "--all" || f === "--linked")))
          && new Set(flags).size === flags.length) {
        await printDetails(showWork(directory(), kind, number), kind === "c", flags);
        return 0;
      }
      if (!flags.length && kind === "t" && (command === "archive" || command === "restore")) {
        setArchived(directory(), number, command === "archive");
        console.log(`${command === "archive" ? "Archived" : "Restored"} ${arg}.`);
        return 0;
      }
    }
    console.error(`Invalid command or arguments.\n\n${help}`);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? label(error.message) : "Cannot open the work index.");
    return error instanceof InvalidCutoff ? 2 : 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
