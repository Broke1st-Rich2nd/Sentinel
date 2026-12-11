#!/usr/bin/env node
/**
 * Sentinel headless agent — one cycle per invocation.
 *
 *   npm run agent            one cycle now (demo mode unless a key is set)
 *   npm run agent -- --watch  keep running: one cycle every 15 minutes
 *
 * The CoinGecko key (when Harry claims it) goes in <repo>/.env as
 * COINGECKO_API_KEY — never committed, never printed. Without it the
 * agent runs in DEMO mode on public endpoints and says so.
 *
 * Exit 0 when the cycle completed (even with failed endpoints — those
 * are recorded in the run log). Exit 1 only on a fatal error.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { portfolioValue, runCycle } from "@sentinel/core";
import { DATA_DIR, REPO_ROOT, loadState, mergeResult, saveState } from "./state.js";

/** Minimal .env parser (no dependency): KEY=VALUE lines, # comments. */
function loadDotEnv(): void {
  const path = join(REPO_ROOT, ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || m[1].startsWith("#")) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function oneCycle(runNo: number): Promise<void> {
  const state = loadState();
  const runId = `run-${new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14)}-${runNo}`;
  const apiKey = (process.env.COINGECKO_API_KEY ?? "").trim();
  const result = await runCycle({
    apiKey,
    portfolio: state.portfolio,
    runId,
    previousMemos: state.memos,
  });
  const next = mergeResult(state, result);
  saveState(next, result);

  const value = portfolioValue(result.portfolio, result.watch.markets);
  console.log(`\n=== Sentinel ${runId} (${result.mode} mode) ===`);
  console.log(`Markets: ${result.watch.markets.map((m) => `${m.symbol} $${m.priceUsd}`).join(" · ")}`);
  console.log(`Events: ${result.events.length} · Memos: ${result.memos.length} · Paper trades: ${result.trades.length}`);
  for (const memo of result.memos) {
    console.log(`  [${memo.verdict}] ${memo.title}`);
  }
  for (const t of result.trades) {
    console.log(`  TRADE ${t.side} ${t.symbol} $${t.usdAmount.toFixed(2)} (${t.ruleId})`);
  }
  if (result.watch.failedEndpoints.length > 0) {
    console.log(`Failed endpoints: ${result.watch.failedEndpoints.join(", ")}`);
  }
  console.log(`Paper portfolio: $${value.toFixed(2)} (cash $${result.portfolio.cashUsd.toFixed(2)}, ${result.portfolio.positions.length} open)`);
  console.log(`State saved to ${DATA_DIR}`);
}

async function main(): Promise<void> {
  loadDotEnv();
  const watch = process.argv.includes("--watch");
  let n = 1;
  await oneCycle(n++);
  if (watch) {
    console.log("Watch mode: next cycle in 15 minutes (Ctrl+C to stop).");
    for (;;) {
      await sleep(15 * 60 * 1000);
      await oneCycle(n++);
    }
  }
}

main().catch((e) => {
  console.error("Sentinel agent failed:", e instanceof Error ? e.message : String(e));
  process.exit(1);
});
