/**
 * Detectors — pure deterministic functions. No LLM, no randomness, no
 * hidden state: same watch snapshot in, same events out. Every event
 * carries the figures and evidence the memo will cite.
 *
 * Thresholds live in config.ts (THRESHOLDS). Verdict logic:
 *   - INVESTIGATE: a sharp move confirmed by a volume spike, or a new
 *     pool above all thresholds with strong early buys.
 *   - WATCH: a sharp move on its own, a volume spike on its own, a new
 *     pool above thresholds, or a category rotation touching the
 *     watchlist (Solana ecosystem).
 *   - IGNORE: below-threshold noise — still logged as an activity
 *     event, but no memo is written for it.
 */
import { THRESHOLDS } from "./config.js";
import { formatPct, formatPriceUsd, formatUsd } from "./format.js";
import type {
  AgentEvent,
  CategoryStat,
  MarketCoin,
  NewPool,
  Verdict,
} from "./types.js";

const fmtUsd = formatUsd;
const fmtPct = formatPct;

const MARKETS_SRC = "GET /coins/markets?price_change_percentage=1h,24h (api.coingecko.com)";
const CHART_SRC = (id: string) =>
  `GET /coins/${id}/market_chart?days=7 (api.coingecko.com)`;
const TRENDING_SRC = "GET /search/trending (api.coingecko.com)";
const CATEGORIES_SRC = "GET /coins/categories (api.coingecko.com)";
const NEW_POOLS_SRC = "GET /onchain/networks/solana/new_pools (api.coingecko.com)";
const DEX_SRC = "GET api.dexscreener.com/latest/dex (Dexscreener)";

/**
 * Sharp-move + volume-spike detection for one coin.
 * volumeRatio is null when the market_chart check was skipped or thin.
 */
export function detectCoinMove(
  coin: MarketCoin,
  volumeRatio: number | null,
  isTrending: boolean,
): AgentEvent | null {
  const ch1 = coin.change1hPct;
  const ch24 = coin.change24hPct;
  const sharp =
    (ch1 !== null && Math.abs(ch1) >= THRESHOLDS.sharpMove1hPct) ||
    (ch24 !== null && Math.abs(ch24) >= THRESHOLDS.sharpMove24hPct);
  const spike = volumeRatio !== null && volumeRatio >= THRESHOLDS.volumeSpikeRatio;
  if (!sharp && !spike) return null;

  const figures = [
    {
      label: `${coin.symbol} price`,
      value: formatPriceUsd(coin.priceUsd),
      source: MARKETS_SRC,
    },
    {
      label: `${coin.symbol} 1h change`,
      value: ch1 === null ? "n/a" : fmtPct(ch1),
      source: MARKETS_SRC,
    },
    {
      label: `${coin.symbol} 24h change`,
      value: ch24 === null ? "n/a" : fmtPct(ch24),
      source: MARKETS_SRC,
    },
    {
      label: `${coin.symbol} 24h volume`,
      value: coin.volume24hUsd === null ? "n/a" : fmtUsd(coin.volume24hUsd),
      source: MARKETS_SRC,
    },
  ];
  const evidence: string[] = [];
  if (ch1 !== null && Math.abs(ch1) >= THRESHOLDS.sharpMove1hPct) {
    evidence.push(
      `${coin.symbol} moved ${fmtPct(ch1)} in 1h, at/above the ${THRESHOLDS.sharpMove1hPct}% sharp-move threshold.`,
    );
  }
  if (ch24 !== null && Math.abs(ch24) >= THRESHOLDS.sharpMove24hPct) {
    evidence.push(
      `${coin.symbol} moved ${fmtPct(ch24)} in 24h, at/above the ${THRESHOLDS.sharpMove24hPct}% sharp-move threshold.`,
    );
  }
  if (volumeRatio !== null) {
    figures.push({
      label: `${coin.symbol} volume ratio (24h vs prior 6-day daily mean)`,
      value: `${volumeRatio.toFixed(2)}x`,
      source: CHART_SRC(coin.id),
    });
    evidence.push(
      volumeRatio >= THRESHOLDS.volumeSpikeRatio
        ? `${coin.symbol} 24h volume is ${volumeRatio.toFixed(2)}x its prior 6-day daily mean — a volume spike (threshold ${THRESHOLDS.volumeSpikeRatio}x).`
        : `${coin.symbol} 24h volume is ${volumeRatio.toFixed(2)}x its prior 6-day daily mean — below the ${THRESHOLDS.volumeSpikeRatio}x spike threshold.`,
    );
  }
  if (isTrending) {
    evidence.push(`${coin.symbol} is in CoinGecko's trending top 7 right now.`);
  }

  const verdict: Verdict = sharp && spike ? "INVESTIGATE" : "WATCH";
  const verdictReasons =
    verdict === "INVESTIGATE"
      ? [
          "Sharp move AND volume spike together — price action is backed by real trading interest, not a thin-book wobble.",
          "Worth a closer look before any paper trade; the memo's paper rule only acts on INVESTIGATE.",
        ]
      : [
          "One signal fired without the other, so this is worth watching, not acting on.",
          "A second confirming signal (move + volume together) would lift it to INVESTIGATE.",
        ];
  const dataGaps: string[] = [];
  if (volumeRatio === null) {
    dataGaps.push(
      "Volume-spike check unavailable for this coin (market_chart data too thin or the call failed) — verdict rests on the price move alone.",
    );
  }
  if (ch1 === null) dataGaps.push("1h change was not returned by CoinGecko for this coin.");

  return {
    kind: spike && !sharp ? "volume_spike" : "sharp_move",
    subject: coin.symbol,
    summary: `${coin.symbol} ${sharp ? `sharp move (${ch1 !== null ? fmtPct(ch1) : ""}${ch1 !== null && ch24 !== null ? " / " : ""}${ch24 !== null ? fmtPct(ch24) : ""})` : ""}${sharp && spike ? " + " : ""}${spike ? "volume spike" : ""}`,
    figures,
    evidence,
    verdict,
    verdictReasons,
    dataGaps,
  };
}

/** New Solana pool detection, from CoinGecko's new_pools feed. */
export function detectNewPool(pool: NewPool): AgentEvent | null {
  const reserve = pool.reserveUsd ?? 0;
  const vol5 = pool.volume5mUsd ?? 0;
  const buys = pool.txns5mBuys ?? 0;
  const above =
    reserve >= THRESHOLDS.newPoolMinReserveUsd &&
    vol5 >= THRESHOLDS.newPoolMinVolume5mUsd &&
    buys >= THRESHOLDS.newPoolMinBuys5m;
  if (!above) return null;

  const figures = [
    {
      label: "Pool reserve",
      value: fmtUsd(reserve),
      source: NEW_POOLS_SRC,
    },
    {
      label: "5m volume",
      value: fmtUsd(vol5),
      source: NEW_POOLS_SRC,
    },
    {
      label: "5m buys / sells",
      value: `${buys} / ${pool.txns5mSells ?? "n/a"}`,
      source: NEW_POOLS_SRC,
    },
    {
      label: "Pool created",
      value: pool.createdAt || "unknown",
      source: NEW_POOLS_SRC,
    },
  ];
  if (pool.fdvUsd !== null) {
    figures.push({ label: "Fully diluted valuation", value: fmtUsd(pool.fdvUsd), source: NEW_POOLS_SRC });
  }
  const evidence = [
    `New Solana pool ${pool.name} (DEX: ${pool.dexId ?? "unknown"}) cleared all three new-pool thresholds: reserve ${fmtUsd(reserve)} (min ${fmtUsd(THRESHOLDS.newPoolMinReserveUsd)}), 5m volume ${fmtUsd(vol5)} (min ${fmtUsd(THRESHOLDS.newPoolMinVolume5mUsd)}), ${buys} buys in 5m (min ${THRESHOLDS.newPoolMinBuys5m}).`,
  ];
  const dataGaps: string[] = [];
  if (pool.dexCrossCheck) {
    const d = pool.dexCrossCheck;
    figures.push({
      label: "Dexscreener cross-check: 24h volume",
      value: d.volume24hUsd === null ? "n/a" : fmtUsd(d.volume24hUsd),
      source: DEX_SRC,
    });
    figures.push({
      label: "Dexscreener cross-check: liquidity",
      value: d.liquidityUsd === null ? "n/a" : fmtUsd(d.liquidityUsd),
      source: DEX_SRC,
    });
    evidence.push(
      `Dexscreener independently shows this token trading (24h volume ${d.volume24hUsd === null ? "n/a" : fmtUsd(d.volume24hUsd)}, liquidity ${d.liquidityUsd === null ? "n/a" : fmtUsd(d.liquidityUsd)}) — the CoinGecko new-pool signal is corroborated on-chain.`,
    );
  } else {
    dataGaps.push(
      "Dexscreener cross-check unavailable for this token (no pair indexed yet) — the new-pool signal is CoinGecko-only.",
    );
  }
  const strongBuys = buys >= 50 || vol5 >= 10_000;
  const verdict: Verdict = strongBuys ? "INVESTIGATE" : "WATCH";
  const verdictReasons =
    verdict === "INVESTIGATE"
      ? [
          "Early buy flow is strong (50+ buys in 5m or $10k+ 5m volume) — a new pool gaining real traction fast.",
          "New pools are the long tail: most fade within the hour, so this one is worth a closer look now, not later.",
        ]
      : [
          "Pool cleared the minimum thresholds, but early flow is modest — worth watching in case it builds.",
          "No paper trade: new-pool INVESTIGATE needs strong early buys, and this pool does not have them yet.",
        ];
  return {
    kind: "new_pool",
    subject: pool.name,
    summary: `New Solana pool ${pool.name}: ${fmtUsd(reserve)} reserve, ${fmtUsd(vol5)} in 5m, ${buys} buys`,
    figures,
    evidence,
    verdict,
    verdictReasons,
    dataGaps,
  };
}

/** Category rotation: a tracked category moving >= threshold in 24h. */
export function detectCategoryRotation(
  categories: CategoryStat[],
  solCoins: MarketCoin[],
): AgentEvent | null {
  const solCat = categories.find((c) => c.id === "solana-ecosystem");
  if (!solCat || solCat.marketCapChange24hPct === null) return null;
  if (Math.abs(solCat.marketCapChange24hPct) < THRESHOLDS.categoryRotationPct) return null;
  const dir = solCat.marketCapChange24hPct >= 0 ? "up" : "down";
  const figures = [
    {
      label: "Solana ecosystem category 24h market-cap change",
      value: fmtPct(solCat.marketCapChange24hPct),
      source: CATEGORIES_SRC,
    },
    {
      label: "Solana ecosystem category market cap",
      value: solCat.marketCapUsd === null ? "n/a" : fmtUsd(solCat.marketCapUsd),
      source: CATEGORIES_SRC,
    },
  ];
  const movers = solCoins
    .filter((c) => c.change24hPct !== null)
    .sort((a, b) => Math.abs(b.change24hPct ?? 0) - Math.abs(a.change24hPct ?? 0))
    .slice(0, 3);
  const evidence = [
    `The Solana ecosystem category moved ${fmtPct(solCat.marketCapChange24hPct)} in 24h — at/above the ${THRESHOLDS.categoryRotationPct}% rotation threshold.`,
  ];
  if (movers.length > 0) {
    evidence.push(
      `Largest watchlist movers inside the category: ${movers
        .map((m) => `${m.symbol} ${fmtPct(m.change24hPct ?? 0)}`)
        .join(", ")} (source: ${MARKETS_SRC}).`,
    );
  }
  return {
    kind: "category_rotation",
    subject: "solana-ecosystem",
    summary: `Solana ecosystem category ${dir} ${fmtPct(Math.abs(solCat.marketCapChange24hPct))} in 24h`,
    figures,
    evidence,
    verdict: "WATCH",
    verdictReasons: [
      "A category-wide move says the driver is sector rotation, not one token's news — the right response is to watch the watchlist, not chase a single coin.",
      "No paper trade on a rotation signal alone; trades need a token-level INVESTIGATE.",
    ],
    dataGaps: [],
  };
}

export { MARKETS_SRC, TRENDING_SRC, CATEGORIES_SRC, NEW_POOLS_SRC };
