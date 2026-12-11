/**
 * The agent loop — one cycle: WATCH → DETECT → MEMO → ACT.
 *
 * Shared by the headless CLI and the browser UI (both have a global
 * fetch). Persistence is the caller's job: the CLI writes JSON files,
 * the UI keeps the result in memory + localStorage.
 *
 * The cycle never throws for a single failed endpoint: failures are
 * recorded in watch.failedEndpoints and surfaced as data gaps in the
 * memos, so a run with a 401 or 429 still produces an honest result.
 */
import { CgError, createCgClient } from "./coingecko.js";
import { THRESHOLDS } from "./config.js";
import { detectCategoryRotation, detectCoinMove, detectNewPool } from "./detect.js";
import { fetchSolUsdcPool, fetchTokenPair } from "./dexscreener.js";
import { buildMemo } from "./memo.js";
import { applyVerdicts, emptyPortfolio } from "./paper.js";
import type {
  ActivityEvent,
  AgentEvent,
  CgMode,
  Memo,
  Portfolio,
  RunResult,
  WatchSnapshot,
} from "./types.js";

export interface CycleInput {
  apiKey: string;
  portfolio: Portfolio;
  runId: string;
  /** Previous memos, for dedup: the same event does not re-memo every run. */
  previousMemos: Memo[];
}

const DEDUP_WINDOW_MS = 60 * 60 * 1000; // same subject+kind within 1h = same event

function isDuplicate(memo: Memo, previous: Memo[], nowMs: number): boolean {
  return previous.some(
    (p) =>
      p.kind === memo.kind &&
      p.subject === memo.subject &&
      nowMs - new Date(p.createdAt).getTime() < DEDUP_WINDOW_MS,
  );
}

export async function runCycle(input: CycleInput): Promise<RunResult> {
  const startedAt = new Date().toISOString();
  const cg = createCgClient(input.apiKey);
  const mode: CgMode = cg.mode;
  const activity: ActivityEvent[] = [];
  const failedEndpoints: string[] = [];
  const log = (type: ActivityEvent["type"], message: string, detail?: Record<string, unknown>) => {
    activity.push({ at: new Date().toISOString(), type, message, detail });
  };

  log("run_started", `Sentinel run ${input.runId} started (mode: ${mode}).`);

  // ---- WATCH ----
  let markets: WatchSnapshot["markets"] = [];
  let trending: WatchSnapshot["trending"] = [];
  let categories: WatchSnapshot["categories"] = [];
  let newPools: WatchSnapshot["newPools"] = [];
  try {
    markets = await cg.fetchMarkets();
    log("watch_fetched", `Fetched /coins/markets: ${markets.length} coins.`, {
      coins: markets.map((m) => m.symbol),
    });
  } catch (e) {
    const msg = e instanceof CgError ? e.message : String(e);
    failedEndpoints.push("/coins/markets");
    log("warning", `Markets fetch failed: ${msg}. Run continues with no prices.`);
  }
  try {
    trending = await cg.fetchTrending();
  } catch (e) {
    failedEndpoints.push("/search/trending");
    log("warning", `Trending fetch failed: ${e instanceof Error ? e.message : String(e)}.`);
  }
  try {
    categories = await cg.fetchCategories();
  } catch (e) {
    failedEndpoints.push("/coins/categories");
    log("warning", `Categories fetch failed: ${e instanceof Error ? e.message : String(e)}.`);
  }
  try {
    newPools = await cg.fetchNewPools();
    log("watch_fetched", `Fetched /onchain/networks/solana/new_pools: ${newPools.length} pools.`);
  } catch (e) {
    failedEndpoints.push("/onchain/networks/solana/new_pools");
    log("warning", `New-pools fetch failed: ${e instanceof Error ? e.message : String(e)}.`);
  }

  const solCoin = markets.find((m) => m.id === "solana");
  const solUsdcPool =
    solCoin && solCoin.priceUsd > 0 ? await fetchSolUsdcPool(solCoin.priceUsd) : null;

  const watch: WatchSnapshot = {
    fetchedAt: new Date().toISOString(),
    mode,
    markets,
    trending,
    categories,
    newPools,
    solUsdcPool,
    failedEndpoints,
  };

  // ---- DETECT ----
  const events: AgentEvent[] = [];
  const trendingIds = new Set(trending.map((t) => t.id));

  // Volume checks only for coins that already moved sharply (rate-limit care).
  const sharpCandidates = markets.filter((m) => {
    const ch1 = m.change1hPct;
    const ch24 = m.change24hPct;
    return (
      (ch1 !== null && Math.abs(ch1) >= THRESHOLDS.sharpMove1hPct) ||
      (ch24 !== null && Math.abs(ch24) >= THRESHOLDS.sharpMove24hPct)
    );
  });
  const volumeRatios = new Map<string, number | null>();
  for (const coin of sharpCandidates.slice(0, THRESHOLDS.maxVolumeChecksPerRun)) {
    try {
      volumeRatios.set(coin.id, await cg.fetchVolumeRatio(coin.id));
    } catch (e) {
      volumeRatios.set(coin.id, null);
      failedEndpoints.push(`/coins/${coin.id}/market_chart`);
      log("warning", `Volume check failed for ${coin.symbol}: ${e instanceof Error ? e.message : String(e)}.`);
    }
  }

  for (const coin of markets) {
    const ev = detectCoinMove(coin, volumeRatios.get(coin.id) ?? null, trendingIds.has(coin.id));
    if (ev) events.push(ev);
  }

  // New pools: cross-check the top few via Dexscreener before detecting.
  const poolCandidates = newPools.slice(0, 5);
  for (const pool of poolCandidates) {
    if (pool.baseTokenMint) {
      pool.dexCrossCheck = await fetchTokenPair(pool.baseTokenMint);
    }
    const ev = detectNewPool(pool);
    if (ev) events.push(ev);
  }

  const rotation = detectCategoryRotation(
    categories,
    markets.filter((m) => m.solanaNative),
  );
  if (rotation) events.push(rotation);

  for (const ev of events) {
    log("event_detected", `${ev.kind} — ${ev.subject}: ${ev.summary} (verdict ${ev.verdict}).`);
  }
  if (events.length === 0) {
    log("event_detected", "No event cleared a threshold this run. Nothing to memo.");
  }

  // ---- MEMO (dedup: same subject+kind within 1h is the same event) ----
  const nowMs = Date.now();
  const memos: Memo[] = [];
  let seq = 1;
  for (const ev of events) {
    const memo = buildMemo(ev, input.runId, seq++);
    if (isDuplicate(memo, input.previousMemos, nowMs)) {
      log("memo_written", `Skipped duplicate memo for ${ev.subject} (${ev.kind}) — already memoed within the hour.`);
      continue;
    }
    memos.push(memo);
    log("memo_written", `Memo ${memo.id} written: ${memo.title} (verdict ${memo.verdict}).`);
  }

  // ---- ACT ----
  const portfolio = input.portfolio ?? emptyPortfolio();
  const { portfolio: nextPortfolio, trades } = applyVerdicts(portfolio, memos, markets);
  for (const t of trades) {
    log("paper_trade", `Paper ${t.side} ${t.symbol}: $${t.usdAmount.toFixed(2)} @ $${t.priceUsd} (${t.ruleId}).`, {
      tradeId: t.id,
      memoId: t.memoId,
    });
  }

  const finishedAt = new Date().toISOString();
  log(
    "run_finished",
    `Run ${input.runId} finished: ${events.length} event(s), ${memos.length} memo(s), ${trades.length} paper trade(s), ${failedEndpoints.length} failed endpoint(s).`,
  );

  return {
    runId: input.runId,
    startedAt,
    finishedAt,
    mode,
    watch,
    events,
    memos,
    trades,
    portfolio: nextPortfolio,
    activity,
  };
}
