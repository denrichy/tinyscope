import type { BookLevel } from "./types";

const ONE_PPM = 1_000_000n;

/**
 * Exact Tiny Exchange taker fee formula (micro-dollars):
 *   factor = price_ppm * (1_000_000 - price_ppm) / 1_000_000   (in ppm)
 *   raw    = amount_micros * fee_rate_bps * factor^fee_exponent
 *   fee    = floor(raw / (10 * 10^(4 + 6 * fee_exponent))) * 10
 *
 * For fee_exponent = 1:
 *   fee = floor(amount_micros * fee_rate_bps * price_ppm * (1e6 - price_ppm) / 1e17) * 10
 */
export function calcTakerFeeMicros(
  amountMicros: bigint,
  pricePpm: number,
  feeRateBps: number,
  feeExponent = 1,
): bigint {
  if (amountMicros <= 0n || feeRateBps <= 0 || pricePpm <= 0 || pricePpm >= 1_000_000) {
    return 0n;
  }
  const p = BigInt(pricePpm);
  const q = ONE_PPM - p;
  const bps = BigInt(feeRateBps);

  if (feeExponent === 1) {
    const raw = amountMicros * bps * p * q;
    return (raw / 100_000_000_000_000_000n) * 10n;
  }

  // General integer power for fee_exponent >= 1
  const pq = p * q; // scaled by 1e12
  let factorPow = 1n;
  let denom = 10n * 10_000n; // 10 * 10^4
  for (let i = 0; i < feeExponent; i++) {
    factorPow *= pq;
    denom *= 1_000_000_000_000n; // 10^12 per p*q
  }
  return ((amountMicros * bps * factorPow) / denom) * 10n;
}

export interface SweepSimulation {
  filledShares: number;
  grossCostUsd: number;
  feeUsd: number;
  totalCostUsd: number;
  vwapCents: number | null;
  effectivePriceCents: number | null;
  topPriceCents: number | null;
  slippageCents: number | null;
  unfilledUsd: number;
  fullyFilled: boolean;
  levelsConsumed: number;
}

/**
 * Simulates a market buy of YES or NO for `stakeUsd` against the live book.
 * Buying YES sweeps asks sorted ascending; buying NO sweeps bids sorted descending
 * (where NO price = 1,000,000 - bid.pricePpm).
 */
export function simulateMarketBuy(
  bids: BookLevel[],
  asks: BookLevel[],
  side: "yes" | "no",
  stakeUsd: number,
  feeRateBps: number,
  feeExponent = 1,
): SweepSimulation {
  const levels =
    side === "yes"
      ? asks.map((l) => ({ pricePpm: l.pricePpm, shares: l.shares }))
      : bids.map((l) => ({ pricePpm: 1_000_000 - l.pricePpm, shares: l.shares }));

  if (levels.length === 0 || stakeUsd <= 0) {
    return {
      filledShares: 0,
      grossCostUsd: 0,
      feeUsd: 0,
      totalCostUsd: 0,
      vwapCents: null,
      effectivePriceCents: null,
      topPriceCents: levels[0] ? levels[0].pricePpm / 10_000 : null,
      slippageCents: null,
      unfilledUsd: stakeUsd,
      fullyFilled: false,
      levelsConsumed: 0,
    };
  }

  const topPriceCents = levels[0].pricePpm / 10_000;
  let remainingBudgetUsd = stakeUsd;
  let filledShares = 0;
  let grossCostUsd = 0;
  let feeUsd = 0;
  let levelsConsumed = 0;

  for (const lvl of levels) {
    if (remainingBudgetUsd <= 1e-6) break;
    const px = lvl.pricePpm / 1_000_000;
    if (px <= 0 || px >= 1 || lvl.shares <= 0) continue;

    // Fee per 1 share at this level (exact integer math for 1e6 micro-shares)
    const feePerShareUsd =
      Number(calcTakerFeeMicros(1_000_000n, lvl.pricePpm, feeRateBps, feeExponent)) / 1_000_000;
    const allInPx = px + feePerShareUsd;

    const maxSharesAtLevel = Math.min(lvl.shares, remainingBudgetUsd / allInPx);
    if (maxSharesAtLevel <= 0) break;

    const amtMicros = BigInt(Math.floor(maxSharesAtLevel * 1_000_000));
    const exactFeeUsd =
      Number(calcTakerFeeMicros(amtMicros, lvl.pricePpm, feeRateBps, feeExponent)) / 1_000_000;
    const lvlGrossUsd = maxSharesAtLevel * px;

    filledShares += maxSharesAtLevel;
    grossCostUsd += lvlGrossUsd;
    feeUsd += exactFeeUsd;
    remainingBudgetUsd = Math.max(0, remainingBudgetUsd - (lvlGrossUsd + exactFeeUsd));
    levelsConsumed += 1;
  }

  const totalCostUsd = grossCostUsd + feeUsd;
  const vwapCents = filledShares > 0 ? (grossCostUsd / filledShares) * 100 : null;
  const effectivePriceCents = filledShares > 0 ? (totalCostUsd / filledShares) * 100 : null;
  const fullyFilled = remainingBudgetUsd <= 0.01 && filledShares > 0;
  const slippageCents =
    effectivePriceCents !== null ? effectivePriceCents - topPriceCents : null;

  return {
    filledShares,
    grossCostUsd,
    feeUsd,
    totalCostUsd,
    vwapCents,
    effectivePriceCents,
    topPriceCents,
    slippageCents,
    unfilledUsd: remainingBudgetUsd,
    fullyFilled,
    levelsConsumed,
  };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
