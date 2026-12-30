export function fmtUsd(n: number, decimals = 2): string {
  const eps = 10 ** -(decimals + 1);
  const clean = Math.abs(n) < eps ? 0 : n;
  const sign = clean < 0 ? "-" : "";
  return (
    sign +
    "$" +
    Math.abs(clean).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

export function fmtSignedUsd(n: number, decimals = 2): string {
  const eps = 10 ** -(decimals + 1);
  const clean = Math.abs(n) < eps ? 0 : n;
  const sign = clean < 0 ? "-" : "+";
  return (
    sign +
    "$" +
    Math.abs(clean).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

export function fmtCompactUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return fmtUsd(n, 2);
}

export function fmtCentsFromPpm(ppm: number | null): string {
  if (ppm === null) return "—";
  return `${(ppm / 10_000).toFixed(1)}¢`;
}

export function fmtCents(c: number | null, signed = false): string {
  if (c === null) return "—";
  const prefix = signed && c > 0 ? "+" : "";
  return `${prefix}${c.toFixed(2)}¢`;
}

export function fmtShares(s: number): string {
  if (s >= 1_000) return `${(s / 1_000).toFixed(2)}k`;
  return s.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function shortHex(hex: string, head = 6, tail = 4): string {
  if (!hex || hex.length <= head + tail + 2) return hex;
  return `${hex.slice(0, head + 2)}…${hex.slice(-tail)}`;
}

export function fmtRelTime(iso: string | null, nowMs: number): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.round((nowMs - ts) / 1000);
  if (diffSec < 0) {
    const abs = Math.abs(diffSec);
    if (abs < 60) return `in ${abs}s`;
    if (abs < 3600) return `in ${Math.floor(abs / 60)}m ${abs % 60}s`;
    const hrs = Math.floor(abs / 3600);
    const mins = Math.floor((abs % 3600) / 60);
    return `in ${hrs}h ${mins}m`;
  }
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function fmtPriceValue(val: string | null): string {
  if (!val) return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return val;
  if (num >= 1000) return num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (num >= 10) return num.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  return num.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 5 });
}
