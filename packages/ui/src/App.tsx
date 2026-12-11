import { useEffect, useMemo, useState } from "react";
import {
  emptyState,
  formatPriceUsd,
  formatUsd,
  mergeRunIntoState,
  portfolioValue,
  runCycle,
  type AgentState,
  type RunResult,
} from "@sentinel/core";
import "./index.css";

const LS_KEY = "sentinel-ui-state-v1";
const LS_LAST_RUN = "sentinel-ui-last-run-v1";

function loadLocal<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function fmtUsd(n: number): string {
  return n >= 1000 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `$${n.toFixed(2)}`;
}

function fmtPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "n/a";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

const VERDICT_CLASS: Record<string, string> = {
  INVESTIGATE: "verdict-investigate",
  WATCH: "verdict-watch",
  IGNORE: "verdict-ignore",
};

export default function App() {
  const [state, setState] = useState<AgentState>(() => loadLocal<AgentState>(LS_KEY) ?? emptyState());
  const [lastRun, setLastRun] = useState<RunResult | null>(() => loadLocal<RunResult>(LS_LAST_RUN));
  const [snapshotNote, setSnapshotNote] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  // Load the headless agent's snapshot (data/ copied into public/data/).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/data/state.json");
        if (!res.ok) return;
        const snap = (await res.json()) as AgentState;
        if (cancelled) return;
        setSnapshotNote(
          `Snapshot from headless agent run ${snap.lastRunId ?? "?"} (${timeAgo(snap.lastRunAt)}).`,
        );
        setState((cur) => (cur.runCount === 0 && snap.runCount > 0 ? snap : cur));
        const lr = await fetch("/data/last-run.json");
        if (lr.ok) {
          const run = (await lr.json()) as RunResult;
          if (!cancelled) setLastRun((cur) => cur ?? run);
        }
      } catch {
        // No snapshot yet — the UI still works via Run now.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const portfolioVal = useMemo(
    () => (lastRun ? portfolioValue(state.portfolio, lastRun.watch.markets) : state.portfolio.cashUsd),
    [state.portfolio, lastRun],
  );
  const pnl = portfolioVal - state.portfolio.startingCashUsd;

  async function runNow() {
    setRunning(true);
    setRunError(null);
    try {
      const apiKey = (import.meta.env.VITE_COINGECKO_API_KEY ?? "").trim();
      const runId = `ui-${new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14)}`;
      const result = await runCycle({
        apiKey,
        portfolio: state.portfolio,
        runId,
        previousMemos: state.memos,
      });
      const next = mergeRunIntoState(state, result);
      setState(next);
      setLastRun(result);
      localStorage.setItem(LS_KEY, JSON.stringify(next));
      localStorage.setItem(LS_LAST_RUN, JSON.stringify(result));
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const mode = lastRun?.mode ?? "demo";
  const markets = lastRun?.watch.markets ?? [];

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>Sentinel</h1>
          <p className="sub">
            Autonomous Solana market-watch agent — watches, detects, memos, paper-trades. No
            human in the loop; you just read the memos.
          </p>
        </div>
        <div className="header-right">
          <span className={`mode-badge mode-${mode}`}>
            {mode === "analyst" ? "ANALYST mode" : "DEMO mode"}
          </span>
          <button onClick={runNow} disabled={running} className="run-btn">
            {running ? "Running…" : "Run now"}
          </button>
        </div>
      </header>

      <p className="meta">
        Runs: {state.runCount} · Last run: {state.lastRunAt ? `${new Date(state.lastRunAt).toLocaleString()} (${timeAgo(state.lastRunAt)})` : "never"}
        {snapshotNote ? ` · ${snapshotNote}` : ""}
      </p>
      {mode === "demo" && (
        <p className="demo-note">
          Demo mode: no CoinGecko key set — public endpoints only. Onchain pool-detail endpoints
          return 401 without a key and are skipped with a note in the memo. Add
          VITE_COINGECKO_API_KEY to .env and rebuild for Analyst mode.
        </p>
      )}
      {runError && <p className="error">Run failed: {runError}</p>}

      <section>
        <h2>Watchlist — live prices (CoinGecko)</h2>
        {markets.length === 0 ? (
          <p className="empty">No market data yet — press Run now.</p>
        ) : (
          <table className="watch">
            <thead>
              <tr>
                <th>Coin</th>
                <th>Price</th>
                <th>1h</th>
                <th>24h</th>
                <th>24h volume</th>
              </tr>
            </thead>
            <tbody>
              {markets.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.symbol} {m.solanaNative && <span className="sol-tag">SOL</span>}
                  </td>
                  <td>{formatPriceUsd(m.priceUsd)}</td>
                  <td className={m.change1hPct !== null && m.change1hPct < 0 ? "neg" : "pos"}>
                    {fmtPct(m.change1hPct)}
                  </td>
                  <td className={m.change24hPct !== null && m.change24hPct < 0 ? "neg" : "pos"}>
                    {fmtPct(m.change24hPct)}
                  </td>
                  <td>{m.volume24hUsd === null ? "n/a" : formatUsd(m.volume24hUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {lastRun?.watch.solUsdcPool && (
          <p className="pool-note">
            On-chain cross-check (Dexscreener, Raydium SOL/USDC): price{" "}
            {formatPriceUsd(lastRun.watch.solUsdcPool.priceUsd ?? 0)}, liquidity{" "}
            {formatUsd(lastRun.watch.solUsdcPool.liquidityUsd ?? 0)}, 24h volume{" "}
            {formatUsd(lastRun.watch.solUsdcPool.volume24hUsd ?? 0)}.
          </p>
        )}
      </section>

      <section>
        <h2>Paper portfolio — the agent trades its own verdicts</h2>
        <div className="portfolio-cards">
          <div className="card">
            <div className="card-label">Value</div>
            <div className="card-value">{fmtUsd(portfolioVal)}</div>
          </div>
          <div className="card">
            <div className="card-label">Cash</div>
            <div className="card-value">{fmtUsd(state.portfolio.cashUsd)}</div>
          </div>
          <div className="card">
            <div className="card-label">P&amp;L</div>
            <div className={`card-value ${pnl < 0 ? "neg" : "pos"}`}>
              {pnl >= 0 ? "+" : ""}
              {fmtUsd(pnl)}
            </div>
          </div>
          <div className="card">
            <div className="card-label">Open positions</div>
            <div className="card-value">{state.portfolio.positions.length}</div>
          </div>
        </div>
        {state.portfolio.positions.length > 0 && (
          <table className="watch">
            <thead>
              <tr>
                <th>Token</th>
                <th>Units</th>
                <th>Entry</th>
                <th>From memo</th>
              </tr>
            </thead>
            <tbody>
              {state.portfolio.positions.map((p) => (
                <tr key={p.coinId}>
                  <td>{p.symbol}</td>
                  <td>{p.units.toFixed(4)}</td>
                  <td>{formatPriceUsd(p.entryPriceUsd)}</td>
                  <td className="mono">{p.memoId || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {state.portfolio.trades.length > 0 && (
          <>
            <h3>Recent paper trades</h3>
            <ul className="trades">
              {[...state.portfolio.trades].slice(-8).reverse().map((t) => (
                <li key={t.id}>
                  <b>{t.side}</b> {t.symbol} — {fmtUsd(t.usdAmount)} @ {formatPriceUsd(t.priceUsd)} ·{" "}
                  {t.ruleId} · {new Date(t.createdAt).toLocaleTimeString()}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="fineprint">
          Paper-only: no wallet, no real funds, no mainnet transactions. Rules: INVESTIGATE +
          up-move buys $100 (max 3 positions); INVESTIGATE + down-move exits; any position
          down 15% from entry is stopped out. New-pool verdicts never trade.
        </p>
      </section>

      <section>
        <h2>Memo feed — grounded, every figure cited</h2>
        {state.memos.length === 0 ? (
          <p className="empty">No memos yet — press Run now and Sentinel will watch, detect, and write.</p>
        ) : (
          state.memos.map((memo) => (
            <article key={memo.id} className="memo">
              <div className="memo-head">
                <h3>{memo.title}</h3>
                <span className={`verdict ${VERDICT_CLASS[memo.verdict]}`}>{memo.verdict}</span>
              </div>
              <p className="memo-meta">
                {new Date(memo.createdAt).toLocaleString()} · {memo.kind} · {memo.id}
              </p>
              <ul className="figures">
                {memo.figures.map((f, i) => (
                  <li key={i}>
                    <b>{f.label}:</b> {f.value} <span className="src">— {f.source}</span>
                  </li>
                ))}
              </ul>
              <p className="why">{memo.why.join(" ")}</p>
              <p className="why-reasons">
                <b>Why this verdict:</b> {memo.verdictReasons.join(" ")}
              </p>
              {memo.dataGaps.length > 0 && (
                <p className="gaps">
                  <b>Data gaps:</b> {memo.dataGaps.join(" ")}
                </p>
              )}
            </article>
          ))
        )}
      </section>

      <section>
        <h2>Activity log — the agent acting on its own</h2>
        {state.activity.length === 0 ? (
          <p className="empty">No activity yet.</p>
        ) : (
          <ul className="activity">
            {[...state.activity].slice(-30).reverse().map((a, i) => (
              <li key={`${a.at}-${i}`}>
                <span className="mono">{new Date(a.at).toLocaleTimeString()}</span>{" "}
                <span className={`act-${a.type}`}>{a.type}</span> — {a.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer>
        Market data:{" "}
        <a href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
          CoinGecko API
        </a>{" "}
        · On-chain pool data:{" "}
        <a href="https://dexscreener.com/" target="_blank" rel="noreferrer">
          Dexscreener
        </a>
        . Sentinel is a deterministic agent — no LLM, no invented numbers. Built Dec 9–15, 2026
        for the Long Tail AI Agents track.
      </footer>
    </div>
  );
}
