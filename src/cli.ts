#!/usr/bin/env node
import { listWork, setArchived, showWork, workspace, type Entry } from "./work-index.js";

const title = "Meanwhile · พลาง";
const help = `${title}

Usage
  meanwhile [list [--archived]]
  meanwhile show <task or conversation ID>
  meanwhile archive <task ID>
  meanwhile restore <task ID>

Use plang for the same commands. Task IDs look like t1 and conversation IDs like c1.
Use -h or --help to show this help without opening the index.`;

// Keep source labels and paths on one terminal line.
function label(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
}

function taskLine(entry: Entry): string {
  return entry.taskId === null ? "Unassigned"
    : `t${entry.taskId}  ${label(entry.task!)}${entry.archived ? "  [archived]" : ""}`;
}

function printList({ rows, hasHidden }: ReturnType<typeof listWork>): void {
  console.log(`${title}\n\nWork index`);
  if (!rows.length) console.log(hasHidden ? "No active work." : "No tracked work yet.");
  let previous: Entry | undefined;
  for (const row of rows) {
    if (previous?.projectId !== row.projectId) {
      console.log(`\np${row.projectId}  ${label(row.project)}`);
      previous = undefined;
    }
    if (previous?.taskId !== row.taskId) console.log(`  ${taskLine(row)}`);
    console.log(`    c${row.conversationId}  ${label(row.conversation)}`);
    previous = row;
  }
  if (hasHidden) console.log("\nUse list --archived to include archived tasks.");
  console.log("\nUse --help to see available commands.");
}

function printDetails(rows: ReturnType<typeof showWork>): void {
  const first = rows[0];
  console.log(`${label(first.project)} / ${taskLine(first)}`);
  if (first.objective) console.log(`Objective  ${label(first.objective)}`);
  let previous;
  for (const row of rows) {
    if (row.conversationId !== previous) {
      console.log(`\nc${row.conversationId}  ${label(row.conversation)}`);
      previous = row.conversationId;
    }
    console.log(`  ${label(row.source)} / ${label(row.sessionId)}`);
    if (row.title) console.log(`    ${label(row.title)}`);
    console.log(`    Source    ${label(row.location)}`);
    if (row.activityAt) console.log(`    Activity  ${label(row.activityAt)}`);
    console.log(`    Checked   ${label(row.checkedAt)}`);
  }
}

function main(args: string[]): number {
  const [command = "list", arg] = args;
  if (args.length === 1 && (command === "--help" || command === "-h")) {
    console.log(help);
    return 0;
  }
  const id = arg?.match(/^([tc])([1-9]\d*)$/);
  const number = Number(id?.[2]);
  const directory = () => workspace(process.env.MEANWHILE_HOME);
  try {
    if (command === "list" && (args.length <= 1 || (args.length === 2 && arg === "--archived"))) {
      printList(listWork(directory(), arg === "--archived"));
      return 0;
    }
    if (args.length === 2 && id && Number.isSafeInteger(number)) {
      if (command === "show") {
        printDetails(showWork(directory(), id[1] === "t" ? "t" : "c", number));
        return 0;
      }
      if (id[1] === "t" && (command === "archive" || command === "restore")) {
        setArchived(directory(), number, command === "archive");
        console.log(`${command === "archive" ? "Archived" : "Restored"} ${arg}.`);
        return 0;
      }
    }
    console.error(`Invalid command or arguments.\n\n${help}`);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? label(error.message) : "Cannot open the work index.");
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
