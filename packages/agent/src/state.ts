/**
 * Sentinel agent state — JSON files under <repo>/data/ (gitignored).
 *
 *   data/state.json     — run count, last run, portfolio, memos, activity
 *   data/memos.json     — all memos, newest first (the UI reads this)
 *   data/portfolio.json — current paper portfolio
 *   data/activity.jsonl — append-only activity log, one JSON event per line
 *   data/last-run.json  — the full last RunResult (for debugging)
 *
 * After every run the agent also copies a snapshot into
 * packages/ui/public/data/ so `npm run preview` serves the latest
 * memos/portfolio with the static UI.
 */
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentState, RunResult } from "@sentinel/core";
import { emptyPortfolio, mergeRunIntoState } from "@sentinel/core";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DATA_DIR = join(REPO_ROOT, "data");
export const UI_DATA_DIR = join(REPO_ROOT, "packages", "ui", "public", "data");

const MAX_MEMOS = 200;

export function loadState(): AgentState {
  try {
    const raw = readFileSync(join(DATA_DIR, "state.json"), "utf-8");
    const parsed = JSON.parse(raw) as AgentState;
    if (parsed && typeof parsed.runCount === "number" && parsed.portfolio) return parsed;
  } catch {
    // No state yet — start fresh.
  }
  return {
    runCount: 0,
    lastRunAt: null,
    lastRunId: null,
    portfolio: emptyPortfolio(),
    memos: [],
    activity: [],
  };
}

export function saveState(state: AgentState, result: RunResult): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(join(DATA_DIR, "state.json"), JSON.stringify(state, null, 2));
  writeFileSync(
    join(DATA_DIR, "memos.json"),
    JSON.stringify(state.memos.slice(0, MAX_MEMOS), null, 2),
  );
  writeFileSync(join(DATA_DIR, "portfolio.json"), JSON.stringify(state.portfolio, null, 2));
  writeFileSync(join(DATA_DIR, "last-run.json"), JSON.stringify(result, null, 2));
  const logPath = join(DATA_DIR, "activity.jsonl");
  for (const ev of result.activity) {
    appendFileSync(logPath, JSON.stringify(ev) + "\n");
  }
  // Snapshot for the static UI.
  mkdirSync(UI_DATA_DIR, { recursive: true });
  for (const f of ["state.json", "memos.json", "portfolio.json", "last-run.json"]) {
    const src = join(DATA_DIR, f);
    if (existsSync(src)) cpSync(src, join(UI_DATA_DIR, f));
  }
}

export function mergeResult(state: AgentState, result: RunResult): AgentState {
  return mergeRunIntoState(state, result);
}
