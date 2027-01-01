import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { configured } from "./catalog.js";
import { trackedSessions } from "./work-index.js";

type Session = ReturnType<typeof trackedSessions>[number];
type State = "running" | "waiting" | "idle" | "unknown" | "blocked";
type Observation = { state: State; reason: string; betweenSteps?: boolean };
const unknown = (reason: string): Observation => ({ state: "unknown", reason });

function live(pid: unknown) {
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

function claudeState(record: Record<string, unknown>): Observation {
  // A managed job can remain active between turns, even without a worker process.
  if (record.kind === "background") {
    if (record.pid !== undefined && !live(record.pid)) return unknown("Background process no longer verified");
    if (record.state === "blocked") {
      return record.pid === undefined
        ? { state: "blocked", reason: "Blocked background job without a process" }
        : { state: "waiting", reason: "Background session blocked" };
    }
    if (record.state === "working") {
      return { state: "running", reason: "Background work in progress", betweenSteps: record.pid === undefined };
    }
    if (record.state === "done" && record.status === "idle" && record.pid !== undefined) {
      return { state: "idle", reason: "Background session idle" };
    }
    return unknown("No current background state");
  }
  if (record.kind !== "interactive" || !live(record.pid)) return unknown("No verified live process");
  if (record.status === "waiting") return { state: "waiting", reason: "Waiting for input" };
  if (record.status === "busy") return { state: "running", reason: "Interactive session busy" };
  if (record.status === "idle") return { state: "idle", reason: "Interactive session idle" };
  return unknown("Unrecognized session status");
}

async function claudeSessions(profile: string) {
  // Use the installed CLI and the active profile. Never run commands from a saved workspace.
  const path = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
  if (!path) return;
  try {
    const { stdout } = await promisify(execFile)("claude", ["agents", "--json"], {
      cwd: homedir(), env: { ...process.env, PATH: path, CLAUDE_CONFIG_DIR: profile },
      timeout: 3000, maxBuffer: 4 * 1024 * 1024, killSignal: "SIGKILL",
    });
    const records: unknown = JSON.parse(stdout);
    if (Array.isArray(records)) return records as unknown[];
  } catch { /* Diagnostics may contain unselected session data. */ }
}

type Listed = Observation & {
  row?: Session;
  sessionId?: string;
  name?: string;
  cwd?: string;
  jobId?: string;
  pid?: number;
};

function field(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export async function checkExecution(directory: string) {
  const profile = configured(process.env.CLAUDE_CONFIG_DIR, join(homedir(), ".claude"));
  const source = "claude:" + profile;
  const records = await claudeSessions(profile);
  const checkedAt = new Date().toISOString();
  // The index supplies names. Failure to read it must not hide live work.
  let tracked: Session[] = [];
  let indexAvailable = true;
  try { tracked = trackedSessions(directory, true); }
  catch { indexAvailable = false; }
  const byId = new Map(tracked.filter(row => row.source === source).map(row => [row.sessionId, row]));
  const sessions: Listed[] = [];
  const seen = new Map<string, number>();
  for (const value of records ?? []) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      sessions.push(unknown("Invalid session record"));
      continue;
    }
    const record = value as Record<string, unknown>;
    const sessionId = field(record.sessionId);
    // Keep records without IDs distinct. A duplicate ID cannot identify one process.
    const row = sessionId ? byId.get(sessionId) : undefined;
    if (sessionId) {
      const previous = seen.get(sessionId);
      if (previous !== undefined) {
        sessions[previous] = { row, sessionId, ...unknown("Multiple session matches") };
        continue;
      }
      seen.set(sessionId, sessions.length);
    }
    sessions.push({
      ...claudeState(record), row, sessionId,
      name: field(record.name), cwd: field(record.cwd), jobId: field(record.id),
      pid: typeof record.pid === "number" && Number.isSafeInteger(record.pid) && record.pid > 0
        ? record.pid : undefined,
    });
  }

  const outsideProfile = tracked.filter(row => row.source.startsWith("claude:") && row.source !== source).length;
  const gaps = tracked.filter(row => row.source !== source || !seen.has(row.sessionId)).map(row => {
    if (row.source.startsWith("opencode:")) return { row, reason: "No live server check" };
    if (row.source !== source) return { row, reason: "Outside the active profile" };
    return { row, reason: records ? "No live session match" : "Live session list unavailable" };
  });
  return { checkedAt, available: records !== undefined, indexAvailable, outsideProfile, sessions, gaps };
}

export type Execution = Awaited<ReturnType<typeof checkExecution>>;
