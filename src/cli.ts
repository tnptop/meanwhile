#!/usr/bin/env node
import { listWork } from "./work-index.js";

const title = "Meanwhile · พลาง";
const help = `${title}

Usage
  meanwhile [list]
  plang [list]

  list        Show the work index (default).
  -h, --help  Show this help without opening the index.`;

function main(args: string[]): number {
  const command = args[0] ?? "list";
  if (args.length === 1 && (command === "--help" || command === "-h")) {
    console.log(help);
    return 0;
  }
  if (command !== "list" || args.length > 1) {
    console.error(`Unknown command or extra arguments.\n\n${help}`);
    return 2;
  }

  try {
    const entries = listWork(process.env.MEANWHILE_HOME);
    console.log(`${title}\n\nWork index`);
    console.log(entries.length ? entries.join("\n") : "No tracked work yet.");
    console.log("\nUse --help to see available commands.");
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Cannot open the work index.");
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
