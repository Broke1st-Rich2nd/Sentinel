/** Shared number formatting — sub-cent prices must never render as "$0". */

/** Price in USD: $59.05, $1.17, $0.0405, $0.00000187 — never "$0". */
export function formatPriceUsd(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  // Sub-cent: 4 significant digits, e.g. $0.00000187.
  return `$${Number(n.toPrecision(4)).toString()}`;
}

/** Large USD amounts: $2.55B, $17.3M, $254K. */
export function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

export function formatPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "n/a";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}
