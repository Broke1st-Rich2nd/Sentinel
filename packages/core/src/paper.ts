/**
 * Paper portfolio — the agent trades its OWN verdicts, with paper money.
 *
 * Rules (also in config.ts PAPER_RULES; a trade always cites its rule):
 *   - PAPER-BUY-1: INVESTIGATE + upward sharp move → paper-buy $100 of
 *     the token, if cash allows, fewer than 3 open positions, and no
 *     open position in that token.
 *   - PAPER-SELL-1: INVESTIGATE + downward sharp move → sell the full
 *     open position in that token, if one is held.
 *   - PAPER-SELL-2: stop-loss — any open position down 15% from entry
 *     is sold at the current price, whatever the verdict.
 *   - WATCH / IGNORE never trade.
 *   - New-pool INVESTIGATE verdicts do NOT trade: a pool has no
 *     CoinGecko coin id to price a position against, and chasing a
 *     minutes-old pool with paper money would be theatre, not a rule.
 *
 * Paper-only: no wallet, no real funds, no mainnet transactions.
 * Positions are marked to the CoinGecko price each run.
 */
import { PAPER_RULES, RULE_IDS } from "./config.js";
import type {
  MarketCoin,
  Memo,
  PaperPosition,
  PaperTrade,
  Portfolio,
} from "./types.js";

export function emptyPortfolio(): Portfolio {
  return {
    cashUsd: PAPER_RULES.startingCashUsd,
    startingCashUsd: PAPER_RULES.startingCashUsd,
    positions: [],
    trades: [],
    updatedAt: new Date().toISOString(),
  };
}

function priceOf(markets: MarketCoin[], coinId: string): number | null {
  const m = markets.find((x) => x.id === coinId);
  return m ? m.priceUsd : null;
}

function coinIdForSymbol(markets: MarketCoin[], symbol: string): string | null {
  const m = markets.find((x) => x.symbol === symbol);
  return m ? m.id : null;
}

export function applyVerdicts(
  portfolio: Portfolio,
  memos: Memo[],
  markets: MarketCoin[],
): { portfolio: Portfolio; trades: PaperTrade[] } {
  const next: Portfolio = {
    ...portfolio,
    positions: portfolio.positions.map((p) => ({ ...p })),
    trades: [...portfolio.trades],
  };
  const trades: PaperTrade[] = [];
  const now = new Date().toISOString();
  let seq = next.trades.length + 1;

  const recordTrade = (t: Omit<PaperTrade, "id" | "createdAt">): PaperTrade => {
    const trade: PaperTrade = {
      ...t,
      id: `trade-${now.replace(/[-:T.]/g, "").slice(0, 14)}-${seq++}`,
      createdAt: now,
    };
    trades.push(trade);
    next.trades.push(trade);
    return trade;
  };

  // 1. Stop-loss first: any position down >= 15% from entry is sold.
  for (const pos of [...next.positions]) {
    const price = priceOf(markets, pos.coinId);
    if (price === null) continue;
    if (price <= pos.entryPriceUsd * (1 - PAPER_RULES.stopLossPct / 100)) {
      const usd = pos.units * price;
      next.cashUsd += usd;
      next.positions = next.positions.filter((p) => p !== pos);
      recordTrade({
        memoId: "",
        symbol: pos.symbol,
        coinId: pos.coinId,
        side: "SELL",
        usdAmount: usd,
        units: pos.units,
        priceUsd: price,
        ruleId: RULE_IDS.stopLoss,
        reason: `Stop-loss: ${pos.symbol} fell ${(((pos.entryPriceUsd - price) / pos.entryPriceUsd) * 100).toFixed(1)}% below entry $${pos.entryPriceUsd}.`,
      });
    }
  }

  // 2. Verdict-driven trades, in memo order.
  for (let i = 0; i < memos.length; i++) {
    const memo = memos[i];
    if (memo.verdict !== "INVESTIGATE") continue;
    if (memo.kind !== "sharp_move" && memo.kind !== "volume_spike") continue;
    const coinId = coinIdForSymbol(markets, memo.subject);
    if (!coinId) continue;
    const price = priceOf(markets, coinId);
    if (price === null) continue;
    const coin = markets.find((m) => m.id === coinId);
    const up =
      (coin?.change1hPct !== null && (coin?.change1hPct ?? 0) > 0) ||
      (coin?.change24hPct !== null && (coin?.change24hPct ?? 0) > 0);
    const held = next.positions.find((p) => p.coinId === coinId);

    if (up && !held) {
      if (next.cashUsd < PAPER_RULES.buySizeUsd) continue;
      if (next.positions.length >= PAPER_RULES.maxOpenPositions) continue;
      const units = PAPER_RULES.buySizeUsd / price;
      next.cashUsd -= PAPER_RULES.buySizeUsd;
      const pos: PaperPosition = {
        coinId,
        symbol: memo.subject,
        units,
        entryPriceUsd: price,
        entryAt: now,
        memoId: memo.id,
      };
      next.positions.push(pos);
      recordTrade({
        memoId: memo.id,
        symbol: memo.subject,
        coinId,
        side: "BUY",
        usdAmount: PAPER_RULES.buySizeUsd,
        units,
        priceUsd: price,
        ruleId: RULE_IDS.buyInvestigateUp,
        reason: `INVESTIGATE up-move on ${memo.subject} (${memo.title}); paper-buy $${PAPER_RULES.buySizeUsd}.`,
      });
    } else if (!up && held) {
      const usd = held.units * price;
      next.cashUsd += usd;
      next.positions = next.positions.filter((p) => p !== held);
      recordTrade({
        memoId: memo.id,
        symbol: memo.subject,
        coinId,
        side: "SELL",
        usdAmount: usd,
        units: held.units,
        priceUsd: price,
        ruleId: RULE_IDS.sellInvestigateDown,
        reason: `INVESTIGATE down-move on ${memo.subject} (${memo.title}); exiting paper position.`,
      });
    }
  }

  next.updatedAt = now;
  return { portfolio: next, trades };
}

export function portfolioValue(portfolio: Portfolio, markets: MarketCoin[]): number {
  let total = portfolio.cashUsd;
  for (const p of portfolio.positions) {
    const price = priceOf(markets, p.coinId);
    if (price !== null) total += p.units * price;
  }
  return total;
}
