/**
 * Sentinel core — shared types for the agent loop.
 *
 * Every memo figure carries its source endpoint, so a judge can check
 * any number in a memo against the live API response.
 */

export type CgMode = "analyst" | "demo";
export type Verdict = "WATCH" | "INVESTIGATE" | "IGNORE";
export type EventKind = "sharp_move" | "volume_spike" | "new_pool" | "category_rotation";

export interface MarketCoin {
  id: string;
  symbol: string;
  name: string;
  priceUsd: number;
  change1hPct: number | null;
  change24hPct: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  lastUpdated: string;
  /** True when this coin is a Solana-ecosystem token (not just SOL itself). */
  solanaNative: boolean;
}

export interface TrendingCoin {
  id: string;
  symbol: string;
  name: string;
  marketCapRank: number | null;
  priceBtc: number | null;
}

export interface CategoryStat {
  id: string;
  name: string;
  marketCapUsd: number | null;
  marketCapChange24hPct: number | null;
  volume24hUsd: number | null;
  updatedAt: string;
}

export interface NewPool {
  address: string;
  name: string;
  baseTokenMint: string | null;
  baseTokenSymbol: string | null;
  quoteTokenSymbol: string | null;
  dexId: string | null;
  createdAt: string;
  fdvUsd: number | null;
  reserveUsd: number | null;
  priceUsd: number | null;
  change5mPct: number | null;
  change1hPct: number | null;
  volume5mUsd: number | null;
  volume1hUsd: number | null;
  txns5mBuys: number | null;
  txns5mSells: number | null;
  /** Dexscreener cross-check, when the lookup succeeded (never invented). */
  dexCrossCheck: DexPoolSnap | null;
}

export interface DexPoolSnap {
  pairAddress: string;
  dexId: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  txns24hBuys: number | null;
  txns24hSells: number | null;
  url: string;
}

export interface Figure {
  label: string;
  value: string;
  /** Exact source endpoint, e.g. "GET /coins/markets?ids=solana (api.coingecko.com)". */
  source: string;
}

export interface AgentEvent {
  kind: EventKind;
  subject: string;
  summary: string;
  figures: Figure[];
  /** What the detector measured, for the memo's "why". */
  evidence: string[];
  /** Verdict the detector proposes; the memo may only restate it, never invent one. */
  verdict: Verdict;
  verdictReasons: string[];
  dataGaps: string[];
}

export interface Memo {
  id: string;
  createdAt: string;
  kind: EventKind;
  subject: string;
  title: string;
  figures: Figure[];
  why: string[];
  verdict: Verdict;
  verdictReasons: string[];
  dataGaps: string[];
  sources: string[];
}

export interface PaperTrade {
  id: string;
  createdAt: string;
  memoId: string;
  symbol: string;
  coinId: string;
  side: "BUY" | "SELL";
  usdAmount: number;
  units: number;
  priceUsd: number;
  ruleId: string;
  reason: string;
}

export interface PaperPosition {
  coinId: string;
  symbol: string;
  units: number;
  entryPriceUsd: number;
  entryAt: string;
  memoId: string;
}

export interface Portfolio {
  cashUsd: number;
  startingCashUsd: number;
  positions: PaperPosition[];
  trades: PaperTrade[];
  updatedAt: string;
}

export interface ActivityEvent {
  at: string;
  type:
    | "run_started"
    | "watch_fetched"
    | "event_detected"
    | "memo_written"
    | "paper_trade"
    | "warning"
    | "run_finished";
  message: string;
  detail?: Record<string, unknown>;
}

export interface WatchSnapshot {
  fetchedAt: string;
  mode: CgMode;
  markets: MarketCoin[];
  trending: TrendingCoin[];
  categories: CategoryStat[];
  newPools: NewPool[];
  solUsdcPool: DexPoolSnap | null;
  /** Endpoints that failed this run (401/429/network), so memos can say so. */
  failedEndpoints: string[];
}

export interface RunResult {
  runId: string;
  startedAt: string;
  finishedAt: string;
  mode: CgMode;
  watch: WatchSnapshot;
  events: AgentEvent[];
  memos: Memo[];
  trades: PaperTrade[];
  portfolio: Portfolio;
  activity: ActivityEvent[];
}

export interface AgentState {
  runCount: number;
  lastRunAt: string | null;
  lastRunId: string | null;
  portfolio: Portfolio;
  memos: Memo[];
  activity: ActivityEvent[];
}
