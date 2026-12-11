# Sentinel — autonomous Solana market-watch agent

**Long Tail hackathon, AI Agents track (CoinGecko API × Superteam). Built Dec 9–15, 2026 — a brand-new project, not an adaptation of another entry.**

Sentinel is an agent, not a dashboard. It runs on its own schedule (plus an on-demand trigger) and does real work: it watches tokens, decides what matters, writes grounded memos, and paper-trades its own verdicts — with a full reasoning trace for every action. The human only reads the memos.

Each run follows one loop:

1. **WATCH** — CoinGecko public REST (demo mode first): `/coins/markets` for a 10-coin watchlist, `/search/trending`, `/coins/categories`, and the onchain `/networks/solana/new_pools` feed. Solana pool data is cross-checked against the Dexscreener public API.
2. **DETECT** — notable events against explicit thresholds (in `packages/core/src/config.ts`): sharp move (≥5% in 1h or ≥10% in 24h), volume spike (last-24h volume ≥2× the prior 6-day daily mean), new Solana pool with meaningful liquidity, category rotation (≥5% in 24h).
3. **MEMO** — for each event, a grounded memo: every figure cites its source endpoint, a "why" assembled from category moves + pool activity + volume, and a verdict (**WATCH / INVESTIGATE / IGNORE**) with stated reasons. Deterministic reasoning only — **no LLM dependency for core decisions**, so the agent is reproducible and never invents numbers. If data is missing, the memo says so.
4. **ACT** — a paper portfolio follows the agent's own verdicts under simple documented rules (paper-only, no wallet, no real funds, no mainnet transactions). Every paper trade links to the memo + verdict + rule that caused it. An append-only activity log shows the agent acting on its own.
5. **SHOW** — a small web UI (Vite + React + TS): live memo feed, agent activity log, paper portfolio, and a **Run now** button that runs the same agent core in the browser. The agent also runs headless from the CLI / a scheduler.

## Screenshots

<!-- Screenshots are taken from the live UI after real agent runs (demo mode). -->

![Sentinel memo feed](docs/screenshots/01-memo-feed.png)

![Sentinel paper portfolio and activity log](docs/screenshots/02-portfolio-activity.png)

![Sentinel watchlist and on-chain cross-check](docs/screenshots/03-watchlist.png)

## Quick start

```bash
npm install
npm run build        # core + agent + UI
npm run agent        # one headless cycle now (demo mode unless a key is set)
npm run agent -- --watch   # keep running: one cycle every 15 minutes
npm run dev          # UI on http://localhost:5173 (Run now works in-browser)
npm run preview      # serve the production UI with the latest agent snapshot
```

State lives in `data/` (gitignored): `state.json`, `memos.json`, `portfolio.json`, `activity.jsonl`, `last-run.json`. After every headless run the agent copies a snapshot into `packages/ui/public/data/` so the static UI shows the latest memos.

## Environment — the CoinGecko key drops in with zero code change

No key is required: without one, Sentinel runs in **DEMO mode** on CoinGecko's public endpoints and says so in the UI and in every run log.

When the free Long Tail Analyst key is claimed (Superteam Earn listing form, by Dec 12 23:59 UTC), paste it into `.env` — copy `.env.example` first:

```bash
cp .env.example .env
# COINGECKO_API_KEY=...        (headless agent)
# VITE_COINGECKO_API_KEY=...   (browser UI — rebuild after adding)
```

The agent then runs in **ANALYST mode** (Pro API host with the `x-cg-pro-api-key` header, higher limits, onchain pool-detail endpoints unlock). **Never commit `.env` with a real key — it is gitignored, and no key value appears in any file, log, or report in this repo.**

## How CoinGecko API is used

CoinGecko is the **core** data feed — every figure in every memo comes from it:

| Endpoint | What it feeds | Demo mode |
|---|---|---|
| `GET /coins/markets?ids=…&price_change_percentage=1h,24h` | Watchlist prices, 1h/24h moves, volume, market cap — one batched call for 10 coins | ✅ works |
| `GET /search/trending` | Trending context (a watchlist coin in the top 7 strengthens an event) | ✅ works |
| `GET /coins/categories` | Category rotation (solana-ecosystem, layer-1, DeFi, meme, AI) | ✅ works |
| `GET /coins/{id}/market_chart?days=7` | Volume-spike check: last-24h volume vs prior 6-day daily mean (only for coins that already moved sharply, max 3 per run) | ✅ works |
| `GET /onchain/networks/solana/new_pools` | New Solana pools — the long tail, minutes after creation | ⚠️ key-gated: returned real data on the first probes of the day, then flipped to a consistent 401 in demo mode — needs the Analyst key; skipped with a data-gap note until then |
| `GET /onchain/networks/solana/trending_pools`, single-pool lookup | Pool detail / OHLCV | ❌ 401 without a key — skipped in demo mode, recorded as a data gap |

Call budget per run: at most 7 calls (1 markets + 1 trending + 1 categories + 1 new_pools + ≤3 market_chart), spaced 1s apart. A 429 gets one retry after 45s (the egress IP is shared), then is recorded as a failed endpoint — the run continues with what it has.

## How Solana is used

- **Onchain data is Solana data.** The new-pools feed is `networks/solana`; every new-pool memo is a Solana pool (pump.fun, Raydium, Meteora, Orca) with reserve, 5-minute volume, and buy/sell counts from the chain via CoinGecko's onchain index.
- **Dexscreener cross-check.** Each candidate new pool is looked up by token mint on Dexscreener, and the Raydium SOL/USDC pool is cross-checked against the CoinGecko SOL price (refused if >5% apart). Dexscreener indexes the same on-chain pool state.
- **Watchlist weight.** 8 of the 10 watched coins are Solana-native (SOL, JUP, RAY, BONK, WIF, PYTH, JTO, ORCA); BTC/ETH are macro context only. The `solana-ecosystem` category move is the rotation signal.
- **Why not a raw RPC read:** public Solana RPCs block browser `Origin` headers (403) and every no-key RPC tried from this environment was unreachable or key-gated, so a raw-RPC read cannot serve a judge. Dexscreener reads the same on-chain pool state and also exposes real 24h volume and trade counts. (Verified Dec 9, 2026; see the Trading-track terminal's `solanaPools.ts` for the full note.)

## Paper-trading rules

Paper-only: virtual $1,000 starting cash, no wallet, no real funds.

| Rule | Action |
|---|---|
| `PAPER-BUY-1` | INVESTIGATE + upward sharp move → paper-buy $100 (max 3 open positions, one per token) |
| `PAPER-SELL-1` | INVESTIGATE + downward sharp move → sell the full open position |
| `PAPER-SELL-2` | Stop-loss — any position down 15% from entry is sold |
| — | WATCH / IGNORE never trade. New-pool INVESTIGATE verdicts never trade (a minutes-old pool has no CoinGecko coin id to price a position against). |

Positions are marked to the CoinGecko price each run.

## Design decisions (and what the second opinion said)

- **Deterministic, no LLM — by design.** Gemini (second opinion, Dec 9) argued an AI Agents track entry needs an LLM to synthesize memos. We kept deterministic reasoning: the task requires reproducible decisions with no invented numbers, and an LLM-written memo can hallucinate figures. The agent's "intelligence" is explicit thresholds + cited evidence + a traceable verdict, not prose. An LLM narrative layer was considered and rejected for this reason.
- **Rate limits are handled, not hoped away.** Gemini flagged the demo tier; the agent caps calls at 7/run, spaces them, checks volume only for candidates (max 3), and retries a 429 once after 45s.
- **Solana depth comes from the new-pools feed + Dexscreener**, not from a raw RPC (blocked, see above). The new-pool bar was calibrated from the live feed on Dec 9 (~19 of 20 new pools are dust; the bar keeps roughly 1 in 20).

## Verified live (Dec 9, 2026, demo mode, no key)

- Production build passes (`npm run build`: core + agent + UI).
- Headless agent runs end-to-end on real live data: 10/10 watchlist coins returned (BTC $47,033 · ETH $1,414.60 · SOL $59.12 · JUP $0.1947 · PYTH $0.0406 · RAY $1.17 · BONK $0.00000187 · WIF $0.1178 · JTO $0.1515 · ORCA $1.03 at ~13:06 WIB); Dexscreener Raydium SOL/USDC cross-check $58.43 vs CoinGecko $59.12 (1.2% apart). The onchain `new_pools` feed returned 20 real pools per run on the first probes, then flipped to a consistent 401 in demo mode — the agent records the failure and continues; new-pool memos need the Analyst key.
- Full cycle proven on live data: a real memo is in the UI right now — "New Solana pool: Deg / SOL" (WATCH), written by run `run-20261209031328-1` at 03:13:32 WIB from live feed data (reserve $2.9K, 5m volume $1.3K, 17 buys in 5m, Dexscreener cross-check 24h volume $7.7K). An earlier run also produced a real sharp-move memo (JUP +13.16% in 1h → WATCH) from live CoinGecko numbers. The decision chain (sharp move + volume spike → INVESTIGATE → paper BUY → stop-loss) is covered by 20/20 deterministic checks in `/tmp/sentinel-verify.mjs` (kept out of the repo; re-run with `node /tmp/sentinel-verify.mjs`).
- Morning runs were quiet (0 events — a flat market is the correct output, not a failure). A 429 on `new_pools` was observed once and recovered by the retry rule; later the same endpoint began returning 401 consistently in demo mode (see above).
- Watchlist ids were corrected against the live API: the CoinGecko id `jupiter` is a micro-cap "Jupiter Project", not the aggregator — the real ids are `jupiter-exchange-solana` (JUP), `dogwifcoin` (WIF), `jito-governance-token` (JTO). A sub-cent price formatting bug ("$0" for BONK) was found by the live run and fixed.
- Known limits: Binance public API returns 451 (geo-blocked) from this machine, so 1h history comes from CoinGecko `market_chart`, not Binance. Onchain pool-detail endpoints need the Analyst key (401 in demo).

## Project layout

```
sentinel/
  packages/core/     # pure TS agent logic: watch, detect, memo, paper, cycle
  packages/agent/    # headless CLI: one cycle, JSON state in data/
  packages/ui/       # Vite + React UI: memos, activity, portfolio, Run now
  data/              # generated agent state (gitignored)
  docs/screenshots/  # README screenshots
```

## Attribution

Market data: [CoinGecko API](https://www.coingecko.com/). On-chain pool data: [Dexscreener](https://dexscreener.com/). CoinGecko data is shown with attribution wherever it appears in the UI.
