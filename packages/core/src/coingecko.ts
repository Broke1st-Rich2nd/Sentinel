/**
 * CoinGecko client — the CORE data feed. Every memo figure comes from here.
 *
 * Modes (labelled honestly in the UI and in every run log):
 *   - "analyst": COINGECKO_API_KEY present, Pro API host with the
 *     `x-cg-pro-api-key` header (the public host rejects this key on
 *     onchain endpoints with 401 — verified live Dec 11, 2026).
 *   - "demo":    no key, public endpoints, no header, lower limits.
 *
 * Demo-mode limits verified live Dec 9, 2026 from this machine:
 *   - WORKS: /coins/markets, /search/trending, /coins/categories,
 *     /coins/{id}/market_chart.
 *   - 401 WITHOUT A KEY: all /onchain/... endpoints — new_pools,
 *     trending_pools, and single-pool lookups. NOTE: new_pools returned
 *     real data on the first two probes of the day (~10:00 WIB) and
 *     then flipped to a consistent 401 (~13:06 WIB, 3/3 probes) — demo
 *     onchain access is at best intermittent, so the agent treats it
 *     as key-gated: skipped in demo mode, recorded as a data gap, and
 *     fully live once the Analyst key is set. Never faked.
 *   - Binance public API returns 451 (geo-blocked) from this machine,
 *     so 1h history comes from CoinGecko market_chart, not Binance.
 *
 * Call budget per run (rate-limit care — demo tier is 5–10 calls/min):
 *   1 markets + 1 trending + 1 categories + 1 new_pools + at most 3
 *   market_chart volume checks = at most 7 calls, spaced 1s apart.
 * A 429 on any endpoint is recorded as a failed endpoint and the run
 * continues with what it has; it never retries in a tight loop.
 */
import {
  CG_BASE,
  CG_CALL_SPACING_MS,
  CG_PRO_BASE,
  THRESHOLDS,
  TRACKED_CATEGORIES,
  WATCHLIST,
} from "./config.js";
import type {
  CategoryStat,
  CgMode,
  MarketCoin,
  NewPool,
  TrendingCoin,
} from "./types.js";

export class CgError extends Error {
  status: number | null;
  endpoint: string;
  constructor(endpoint: string, status: number | null, message: string) {
    super(message);
    this.endpoint = endpoint;
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export interface CgClient {
  mode: CgMode;
  fetchMarkets(): Promise<MarketCoin[]>;
  fetchTrending(): Promise<TrendingCoin[]>;
  fetchCategories(): Promise<CategoryStat[]>;
  fetchNewPools(): Promise<NewPool[]>;
  /** Last-24h volume / mean prior-6-day daily volume; null when data is thin. */
  fetchVolumeRatio(coinId: string): Promise<number | null>;
}

export function createCgClient(apiKey: string): CgClient {
  const key = apiKey.trim();
  const mode: CgMode = key ? "analyst" : "demo";
  const base = key ? CG_PRO_BASE : CG_BASE;
  const headers: Record<string, string> = key ? { "x-cg-pro-api-key": key } : {};
  let lastCallAt = 0;

  async function pacedFetch(url: string, endpoint: string): Promise<unknown> {
    const wait = CG_CALL_SPACING_MS - (Date.now() - lastCallAt);
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
      });
    } catch (e) {
      throw new CgError(endpoint, null, e instanceof Error ? e.message : String(e));
    }
    // One retry after 45s on a 429: the egress IP is shared, so the quota
    // may be someone else's traffic. Then report it, never retry forever.
    if (res.status === 429) {
      await sleep(45_000);
      lastCallAt = Date.now();
      try {
        res = await fetch(url, {
          headers,
        });
      } catch (e) {
        throw new CgError(endpoint, null, e instanceof Error ? e.message : String(e));
      }
    }
    if (!res.ok) {
      throw new CgError(endpoint, res.status, `CoinGecko ${res.status} on ${endpoint}`);
    }
    return (await res.json()) as unknown;
  }

  async function fetchMarkets(): Promise<MarketCoin[]> {
    const ids = WATCHLIST.map((w) => w.id).join(",");
    const endpoint = `/coins/markets?ids=${ids}`;
    const url = `${base}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids)}&price_change_percentage=1h,24h`;
    const rows = (await pacedFetch(url, endpoint)) as unknown[];
    if (!Array.isArray(rows)) throw new CgError(endpoint, null, "unexpected response");
    const out: MarketCoin[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = String(r.id ?? "");
      const watch = WATCHLIST.find((w) => w.id === id);
      if (!watch) continue;
      const price = num(r.current_price);
      if (price === null || price <= 0) continue;
      out.push({
        id,
        symbol: watch.symbol,
        name: String(r.name ?? watch.symbol),
        priceUsd: price,
        change1hPct: num(r.price_change_percentage_1h_in_currency),
        change24hPct: num(r.price_change_percentage_24h_in_currency),
        high24hUsd: num(r.high_24h),
        low24hUsd: num(r.low_24h),
        marketCapUsd: num(r.market_cap),
        volume24hUsd: num(r.total_volume),
        lastUpdated: String(r.last_updated ?? ""),
        solanaNative: watch.solanaNative,
      });
    }
    return out;
  }

  async function fetchTrending(): Promise<TrendingCoin[]> {
    const endpoint = "/search/trending";
    const body = (await pacedFetch(`${base}/search/trending`, endpoint)) as {
      coins?: Array<{ item?: Record<string, unknown> }>;
    };
    const out: TrendingCoin[] = [];
    for (const c of body.coins ?? []) {
      const it = c.item ?? {};
      const id = String(it.id ?? "");
      if (!id) continue;
      out.push({
        id,
        symbol: String(it.symbol ?? "").toUpperCase(),
        name: String(it.name ?? id),
        marketCapRank: num(it.market_cap_rank),
        priceBtc: num((it.data as Record<string, unknown> | undefined)?.price_btc),
      });
    }
    return out;
  }

  async function fetchCategories(): Promise<CategoryStat[]> {
    const endpoint = "/coins/categories";
    const rows = (await pacedFetch(
      `${base}/coins/categories?order=market_cap_desc`,
      endpoint,
    )) as unknown[];
    if (!Array.isArray(rows)) throw new CgError(endpoint, null, "unexpected response");
    const out: CategoryStat[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = String(r.id ?? "");
      if (!TRACKED_CATEGORIES.includes(id)) continue;
      out.push({
        id,
        name: String(r.name ?? id),
        marketCapUsd: num(r.market_cap),
        marketCapChange24hPct: num(r.market_cap_change_24h),
        volume24hUsd: num(r.volume_24h),
        updatedAt: String(r.updated_at ?? ""),
      });
    }
    return out;
  }

  async function fetchNewPools(): Promise<NewPool[]> {
    const endpoint = "/onchain/networks/solana/new_pools";
    const body = (await pacedFetch(
      `${base}/onchain/networks/solana/new_pools`,
      endpoint,
    )) as { data?: Array<Record<string, unknown>> };
    const out: NewPool[] = [];
    for (const p of body.data ?? []) {
      const a = (p.attributes ?? {}) as Record<string, unknown>;
      const chg = (a.price_change_percentage ?? {}) as Record<string, unknown>;
      const vol = (a.volume_usd ?? {}) as Record<string, unknown>;
      const tx = (a.transactions ?? {}) as Record<string, unknown>;
      const tx5 = (tx.m5 ?? {}) as Record<string, unknown>;
      const baseId = String(
        ((p.relationships as Record<string, unknown> | undefined)?.base_token as
          | { data?: { id?: unknown } }
          | undefined)?.data?.id ?? "",
      );
      const mint = baseId.startsWith("solana_") ? baseId.slice("solana_".length) : null;
      out.push({
        address: String(a.address ?? ""),
        name: String(a.name ?? "unknown pool"),
        baseTokenMint: mint,
        baseTokenSymbol: null,
        quoteTokenSymbol: null,
        dexId: String(
          ((p.relationships as Record<string, unknown> | undefined)?.dex as
            | { data?: { id?: unknown } }
            | undefined)?.data?.id ?? "",
        ) || null,
        createdAt: String(a.pool_created_at ?? ""),
        fdvUsd: num(a.fdv_usd),
        reserveUsd: num(a.reserve_in_usd),
        priceUsd: num(a.base_token_price_usd),
        change5mPct: num(chg.m5),
        change1hPct: num(chg.h1),
        volume5mUsd: num(vol.m5),
        volume1hUsd: num(vol.h1),
        txns5mBuys: num(tx5.buys),
        txns5mSells: num(tx5.sells),
        dexCrossCheck: null,
      });
    }
    return out;
  }

  async function fetchVolumeRatio(coinId: string): Promise<number | null> {
    const endpoint = `/coins/${coinId}/market_chart?days=7`;
    const body = (await pacedFetch(
      `${base}/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=7`,
      endpoint,
    )) as { total_volumes?: Array<[number, number]> };
    const points = (body.total_volumes ?? []).filter(
      ([ts, v]) => Number.isFinite(ts) && Number.isFinite(v),
    );
    if (points.length < 100) return null;
    const now = points[points.length - 1][0];
    const dayMs = 24 * 60 * 60 * 1000;
    let last24 = 0;
    let prior = 0;
    let priorDays = 0;
    for (const [ts, v] of points) {
      if (ts >= now - dayMs) last24 += v;
      else prior += v;
    }
    // Prior window covers ~6 days of hourly points; mean daily volume:
    priorDays = Math.max(1, Math.round((now - dayMs - points[0][0]) / dayMs));
    const priorMeanDaily = prior / priorDays;
    if (!(priorMeanDaily > 0) || !(last24 > 0)) return null;
    return last24 / priorMeanDaily;
  }

  return { mode, fetchMarkets, fetchTrending, fetchCategories, fetchNewPools, fetchVolumeRatio };
}

export { THRESHOLDS };
