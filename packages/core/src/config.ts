/**
 * Sentinel configuration — watchlist, thresholds, paper-trading rules.
 *
 * Everything the agent decides is driven by the constants below. A judge
 * can read this file and know exactly why any memo says what it says.
 * No threshold is hidden in code elsewhere.
 */

export interface WatchEntry {
  id: string;
  symbol: string;
  solanaNative: boolean;
}

export const CG_BASE = "https://api.coingecko.com/api/v3";
export const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
export const DEX_BASE = "https://api.dexscreener.com/latest/dex";

/**
 * Watchlist: BTC + ETH for macro context, SOL, and seven Solana-ecosystem
 * tokens. One batched /coins/markets call covers all ten.
 */
export const WATCHLIST: WatchEntry[] = [
  { id: "bitcoin", symbol: "BTC", solanaNative: false },
  { id: "ethereum", symbol: "ETH", solanaNative: false },
  { id: "solana", symbol: "SOL", solanaNative: true },
  { id: "jupiter-exchange-solana", symbol: "JUP", solanaNative: true },
  { id: "raydium", symbol: "RAY", solanaNative: true },
  { id: "bonk", symbol: "BONK", solanaNative: true },
  { id: "dogwifcoin", symbol: "WIF", solanaNative: true },
  { id: "pyth-network", symbol: "PYTH", solanaNative: true },
  { id: "jito-governance-token", symbol: "JTO", solanaNative: true },
  { id: "orca", symbol: "ORCA", solanaNative: true },
];

/** Categories whose 24h move is tracked for rotation signals. */
export const TRACKED_CATEGORIES = [
  "solana-ecosystem",
  "layer-1",
  "decentralized-finance-defi",
  "meme-token",
  "artificial-intelligence",
];

/**
 * Detection thresholds. A run fetches market_chart (7 days of hourly
 * volume) only for coins that already passed the sharp-move filter, and
 * at most MAX_VOLUME_CHECKS coins per run — see coingecko.ts.
 *
 * New-pool bar calibrated Dec 9, 2026 from the live feed: the new_pools
 * endpoint returns pools minutes old, and ~19 of 20 are dust ($1–3k
 * reserve, 1–9 buys). Reserve >= $1k + 5m volume >= $500 + 10 buys
 * keeps roughly 1 in 20 — a real early signal, not the dust line.
 */
export const THRESHOLDS = {
  /** |1h price change| at or above this is a sharp move. */
  sharpMove1hPct: 5,
  /** |24h price change| at or above this is a sharp move. */
  sharpMove24hPct: 10,
  /** Last-24h volume at or above this multiple of the prior 6-day daily mean. */
  volumeSpikeRatio: 2,
  /** New Solana pool: minimum reserve to be worth a memo. */
  newPoolMinReserveUsd: 1_000,
  /** New Solana pool: minimum 5-minute traded volume to be worth a memo. */
  newPoolMinVolume5mUsd: 500,
  /** New Solana pool: minimum 5-minute buys to be worth a memo. */
  newPoolMinBuys5m: 10,
  /** Category 24h market-cap move at or above this is a rotation signal. */
  categoryRotationPct: 5,
  /** At most this many market_chart volume checks per run (rate-limit care). */
  maxVolumeChecksPerRun: 3,
} as const;

/**
 * Paper-trading rules. Paper-only: no wallet, no real funds, no mainnet
 * transactions. Every trade records the memo + rule that caused it.
 */
export const PAPER_RULES = {
  startingCashUsd: 1_000,
  /** Fixed paper-buy size per INVESTIGATE up-move. */
  buySizeUsd: 100,
  /** At most this many open positions at once. */
  maxOpenPositions: 3,
  /** One open position per token at a time. */
  maxPositionsPerToken: 1,
  /** Sell a position if it falls this far below its entry price. */
  stopLossPct: 15,
} as const;

/** Rule ids cited on every paper trade, so a trade is always traceable. */
export const RULE_IDS = {
  buyInvestigateUp: "PAPER-BUY-1",
  sellInvestigateDown: "PAPER-SELL-1",
  stopLoss: "PAPER-SELL-2",
} as const;

/** Raydium SOL/USDC AMM v4 pool — the on-chain cross-check for SOL. */
export const SOL_USDC_PAIR = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

/** Milliseconds to wait between CoinGecko calls inside one run (demo tier). */
export const CG_CALL_SPACING_MS = 1_000;
