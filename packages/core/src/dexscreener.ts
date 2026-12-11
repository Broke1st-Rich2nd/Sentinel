/**
 * Dexscreener client — the ON-CHAIN cross-check.
 *
 * Dexscreener indexes Solana DEX pool state from the chain (no key,
 * CORS-open). It is used two ways:
 *   1. The Raydium SOL/USDC pool, cross-checked against the CoinGecko
 *      SOL price (refused if >5% apart, same rule as the Trading
 *      track terminal — the public Solana RPC 403s browser Origin
 *      headers and every no-key RPC tried from this machine was
 *      unreachable or key-gated, so a raw-RPC read cannot serve a
 *      judge; Dexscreener reads the same on-chain pool state).
 *   2. New-pool cross-checks: a pool found by CoinGecko's new_pools
 *      feed is looked up by its base token mint, so the memo can cite
 *      independent on-chain volume and trade counts.
 *
 * Dexscreener numbers are never mixed into CoinGecko figures: a memo
 * cites each figure with its own source.
 */
import { DEX_BASE, SOL_USDC_PAIR } from "./config.js";
import type { DexPoolSnap } from "./types.js";

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toSnap(p: Record<string, unknown>): DexPoolSnap | null {
  const price = num(p.priceUsd);
  if (price === null || price <= 0) return null;
  const liq = (p.liquidity as { usd?: unknown } | undefined)?.usd;
  const vol = (p.volume as { h24?: unknown } | undefined)?.h24;
  const chg = (p.priceChange as { h24?: unknown } | undefined)?.h24;
  const tx = (p.txns as { h24?: { buys?: unknown; sells?: unknown } } | undefined)?.h24;
  return {
    pairAddress: String(p.pairAddress ?? ""),
    dexId: String(p.dexId ?? ""),
    priceUsd: price,
    liquidityUsd: num(liq),
    volume24hUsd: num(vol),
    change24hPct: num(chg),
    txns24hBuys: num(tx?.buys),
    txns24hSells: num(tx?.sells),
    url: String(p.url ?? ""),
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Dexscreener ${res.status}`);
  return (await res.json()) as unknown;
}

/** Raydium SOL/USDC pool, cross-checked against the CoinGecko SOL price. */
export async function fetchSolUsdcPool(cgSolPrice: number): Promise<DexPoolSnap | null> {
  try {
    const body = (await fetchJson(`${DEX_BASE}/pairs/solana/${SOL_USDC_PAIR}`)) as {
      pairs?: unknown[];
    };
    const pairs = body.pairs ?? [];
    if (pairs.length === 0) return null;
    const snap = toSnap(pairs[0] as Record<string, unknown>);
    if (!snap || snap.priceUsd === null) return null;
    // Cross-check: refuse the pool price if it disagrees with CoinGecko.
    if (Number.isFinite(cgSolPrice) && cgSolPrice > 0) {
      if (Math.abs(snap.priceUsd / cgSolPrice - 1) > 0.05) return null;
    }
    return snap;
  } catch {
    return null;
  }
}

/**
 * Cross-check a new pool's base token: best Solana pair Dexscreener
 * knows for that mint, if any. Returns null when Dexscreener has no
 * pair yet (common in the first minutes of a pool's life) — the memo
 * then says the cross-check was unavailable instead of inventing one.
 */
export async function fetchTokenPair(mint: string): Promise<DexPoolSnap | null> {
  try {
    const body = (await fetchJson(
      `${DEX_BASE}/tokens/${encodeURIComponent(mint)}`,
    )) as { pairs?: unknown[] };
    const pairs = (body.pairs ?? []).filter(
      (p) => (p as Record<string, unknown>).chainId === "solana",
    );
    if (pairs.length === 0) return null;
    // Prefer the pair with the most 24h volume (the liquid market).
    let best: DexPoolSnap | null = null;
    for (const p of pairs) {
      const snap = toSnap(p as Record<string, unknown>);
      if (!snap) continue;
      if (!best || (snap.volume24hUsd ?? 0) > (best.volume24hUsd ?? 0)) best = snap;
    }
    return best;
  } catch {
    return null;
  }
}
