import { basename } from "node:path";
import { harness } from "./catalog.js";
import type { Execution } from "./execution.js";
import { count, label } from "./terminal.js";
import type { Entry } from "./work-index.js";

type Listed = Execution["sessions"][number];

function work(row: Entry) {
  const task = row.taskId ? `t${row.taskId}  ` : "";
  return `${task}c${row.conversationId}  ${row.conversation}${row.archived ? " [archived]" : ""}`;
}

function title(session: Listed) {
  if (session.row) return work(session.row);
  const folder = session.cwd && basename(session.cwd);
  const fallback = session.jobId || session.sessionId?.slice(0, 8) || (session.pid && `PID ${session.pid}`);
  return [folder, session.name || (session.state !== "blocked" && fallback)].filter(Boolean).join(" · ") || "Unnamed session";
}

export function printExecution(result: Execution, details: boolean) {
  const { checkedAt, available, indexAvailable, outsideProfile, sessions, gaps } = result;
  console.log("Meanwhile · Execution");
  console.log(`Claude Code · active profile · checked ${checkedAt}`);
  const states = ["running", "waiting", "idle", "unknown"] as const;
  const groups = Map.groupBy(sessions, session => session.state);
  if (!available) console.log("Live session list unavailable. Check claude agents --json.");
  else if (!sessions.length) console.log("Claude Code reported no sessions.");
  else console.log(states.map(state => `${groups.get(state)?.length ?? 0} ${state}`).join(" · "));

  if (!indexAvailable) console.log("Work index unavailable. Project and task labels could not be checked.");
  const ordered = states.flatMap(state => groups.get(state) ?? []);
  for (const project of Map.groupBy(ordered, session => session.row?.projectId).values()) {
    console.log("\n" + label(project[0].row?.project ?? (indexAvailable ? "Not imported" : "Claude Code")));
    for (const item of project) {
      const state = item.state[0].toUpperCase() + item.state.slice(1);
      const note = item.state === "unknown" ? item.reason : item.betweenSteps ? "between steps" : "";
      console.log(label(`  ${state.padEnd(8)} ${title(item)}${note ? " · " + note : ""}`));
      if (details) {
        const identifiers = [item.sessionId, item.jobId, item.pid && `PID ${item.pid}`].filter(Boolean);
        if (item.state !== "unknown") identifiers.push(item.reason);
        if (identifiers.length) console.log(label("    " + identifiers.join(" · ")));
      }
    }
  }

  const blocked = groups.get("blocked");
  if (blocked) {
    const heading = count(blocked.length, "blocked background job") + " without a process";
    console.log(`\n${heading}${details ? "" : " · --details"}`);
    if (details) {
      for (const job of blocked) {
        const project = job.row ? job.row.project + " / " : "";
        const ids = [job.jobId, job.sessionId].filter(Boolean);
        console.log(label("  " + [project + title(job), ...ids].join(" · ")));
      }
    }
  }
  if (outsideProfile) console.log(`\nOutside the active profile · ${count(outsideProfile, "imported session")}`);
  if (details && gaps.length) {
    console.log("\nImported sessions outside this check");
    for (const { row, reason } of gaps) {
      console.log(label(`  ${row.project} / ${work(row)} · ${harness(row.source)} / ${row.sessionId} · ${reason}`));
    }
  }
  console.log("\nOpenCode and other harnesses are not checked.");
}
