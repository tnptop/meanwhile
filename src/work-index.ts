import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { ensureStore } from "./store.js";

export function listWork(directory = join(homedir(), ".meanwhile")): readonly string[] {
  if (!isAbsolute(directory)) {
    throw new Error("MEANWHILE_HOME must be an absolute directory path.");
  }
  ensureStore(directory);
  // Schema 1 records the workspace identity and version only.
  return [];
}
