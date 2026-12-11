/**
 * Memos — the agent's written output. A memo is a grounded record: every
 * figure cites its source endpoint, the "why" is assembled from the
 * detector's evidence (never invented), and missing data is stated as a
 * gap instead of being papered over. The verdict is the detector's
 * verdict, restated — the memo writer never upgrades or downgrades one.
 */
import type { AgentEvent, Memo } from "./types.js";

export function buildMemo(event: AgentEvent, runId: string, seq: number): Memo {
  const stamp = new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14);
  const slug = event.subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const id = `memo-${stamp}-${slug}-${seq}`;
  const title =
    event.kind === "sharp_move" || event.kind === "volume_spike"
      ? `${event.subject}: ${event.summary}`
      : event.kind === "new_pool"
        ? `New Solana pool: ${event.subject}`
        : `Category rotation: ${event.subject}`;
  const sources = [...new Set(event.figures.map((f) => f.source))];
  return {
    id,
    createdAt: new Date().toISOString(),
    kind: event.kind,
    subject: event.subject,
    title,
    figures: event.figures,
    why: event.evidence,
    verdict: event.verdict,
    verdictReasons: event.verdictReasons,
    dataGaps: event.dataGaps,
    sources,
  };
}

export function renderMemoMarkdown(memo: Memo): string {
  const lines: string[] = [
    `# ${memo.title}`,
    ``,
    `**Verdict: ${memo.verdict}** — ${memo.verdictReasons.join(" ")}`,
    ``,
    `## Figures (all from CoinGecko / Dexscreener, cited)`,
    ``,
  ];
  for (const f of memo.figures) {
    lines.push(`- **${f.label}:** ${f.value} — _${f.source}_`);
  }
  lines.push(``, `## Why this matters`, ``);
  for (const w of memo.why) lines.push(`- ${w}`);
  if (memo.dataGaps.length > 0) {
    lines.push(``, `## Data gaps (stated, not hidden)`, ``);
    for (const g of memo.dataGaps) lines.push(`- ${g}`);
  }
  lines.push(``, `## Sources`, ``);
  for (const s of memo.sources) lines.push(`- ${s}`);
  lines.push(``, `_Memo ${memo.id} · run ${memo.createdAt} · Sentinel (deterministic agent — no LLM)._`);
  return lines.join("\n");
}
