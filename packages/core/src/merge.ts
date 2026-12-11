/**
 * Merge a finished run into agent state — pure function, shared by the
 * headless CLI and the browser UI so both keep the same history shape.
 */
import type { ActivityEvent, AgentState, Memo, RunResult } from "./types.js";

const MAX_MEMOS = 200;
const MAX_ACTIVITY = 500;

export function mergeRunIntoState(state: AgentState, result: RunResult): AgentState {
  const memos: Memo[] = [...result.memos, ...state.memos].slice(0, MAX_MEMOS);
  const activity: ActivityEvent[] = [...state.activity, ...result.activity].slice(-MAX_ACTIVITY);
  return {
    runCount: state.runCount + 1,
    lastRunAt: result.finishedAt,
    lastRunId: result.runId,
    portfolio: result.portfolio,
    memos,
    activity,
  };
}

export function emptyState(): AgentState {
  return {
    runCount: 0,
    lastRunAt: null,
    lastRunId: null,
    portfolio: {
      cashUsd: 1000,
      startingCashUsd: 1000,
      positions: [],
      trades: [],
      updatedAt: new Date().toISOString(),
    },
    memos: [],
    activity: [],
  };
}
