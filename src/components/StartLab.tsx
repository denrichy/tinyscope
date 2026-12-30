"use client";

import { useMemo, useRef, useState } from "react";
import type { MouseEvent, TouchEvent } from "react";
import { calcTakerFeeMicros, simulateMarketBuy } from "@/lib/tiny-math";
import type { MarketRow, TinyScopeSnapshot } from "@/lib/types";
import { ArtPlate } from "./ArtPlate";
import { ScrollReveal } from "./Reveal";
import { fmtCompactUsd, fmtRelTime, fmtUsd } from "./Formatters";

interface StartLabProps {
  snapshot: TinyScopeSnapshot;
  nowMs: number;
  onJumpToTab?: (tab: "liquidity" | "settlements" | "onchain") => void;
}

type OrderMode = "market" | "limit";
type StrategyKey = "bot" | "sports" | "limit";

interface ScenarioPreset {
  id: string;
  label: string;
  capital: number;
  dailyGoal: number;
  winRate: number;
  riskPct: number;
}

const SCENARIO_PRESETS: ScenarioPreset[] = [
  { id: "discord", label: "$15 → $5/day", capital: 15, dailyGoal: 5, winRate: 52, riskPct: 20 },
  { id: "steady", label: "$50 → $2/day", capital: 50, dailyGoal: 2, winRate: 54, riskPct: 10 },
  { id: "active", label: "$200 → $8/day", capital: 200, dailyGoal: 8, winRate: 55, riskPct: 10 },
  { id: "sized", label: "$500 → $15/day", capital: 500, dailyGoal: 15, winRate: 56, riskPct: 10 },
];

const STRATEGY_MODES: Record<
  StrategyKey,
  {
    label: string;
    verdict: string;
    tone: "alert" | "warn" | "ok";
    dragNote: string;
    summary: string;
    rules: string[];
  }
> = {
  bot: {
    label: "2m Auto-Bot",
    verdict: "Bleeds to fees",
    tone: "alert",
    dragNote: "~1.9¢–3.5¢ drag every trade (3.5% fee + spread)",
    summary:
      "A bot firing 30 trades/day on 2-minute rounds pays $4–$8/day in spread & fees alone. Without real quant edge, automation just loses faster.",
    rules: [
      "No off-the-shelf agent can beat a 3.5% taker fee on coin-flip rounds.",
      "High trade frequency multiplies fee drag faster than small capital can recover.",
      "If anyone sells you a 'guaranteed $5/day' bot, you are the product.",
    ],
  },
  sports: {
    label: "In-Play Sports",
    verdict: "Exit-trap risk",
    tone: "warn",
    dragNote: "4¢–14¢ live spreads · quotes can vanish mid-game",
    summary:
      "Pre-game sports books are tight (1¢–3¢), but live in-play books can widen sharply or drop to 0 bids when scores swing — trapping exits.",
    rules: [
      "Check live book depth before entering — never assume you can exit mid-quarter.",
      "Prefer pre-game entries where spreads sit at 1¢–3¢ with $1k+ depth.",
      "Size every position assuming you may have to hold until final whistle.",
    ],
  },
  limit: {
    label: "Patient Limit",
    verdict: "Best odds on $20",
    tone: "ok",
    dragNote: "$0 taker fee · zero spread crossed",
    summary:
      "Resting limit orders on 15m/1h or pre-game books removes taker fees and spread loss, dropping your break-even win rate from ~53% to ~49%.",
    rules: [
      "Risk 10%–15% of bankroll ($2–$3 on $20) so a 4-loss streak never wipes you.",
      "Take 1–3 clean setups a day instead of forcing trades to hit a daily quota.",
      "Start with tight-spread books (≤3¢) and scale only after tracking 30+ trades.",
    ],
  },
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtCompounded(n: number): string {
  if (!Number.isFinite(n) || n >= 1e9) return "$1B+";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `$${(n / 1e3).toFixed(1)}k`;
  if (n >= 1e3) return `$${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toFixed(0)}`;
}

interface PaperPosition {
  marketTitle: string;
  sideLabel: string;
  orderMode: OrderMode;
  stakeUsd: number;
  shares: number;
  entryCents: number;
  feeUsd: number;
}

export function StartLab({ snapshot, nowMs, onJumpToTab }: StartLabProps) {
  // ── Module 1: Target Reality Check & 30-Day Monte Carlo ────────────────
  const [capital, setCapital] = useState(15);
  const [dailyGoal, setDailyGoal] = useState(5);
  const [winRate, setWinRate] = useState(52);
  const [orderMode, setOrderMode] = useState<OrderMode>("market");
  const [riskPct, setRiskPct] = useState<10 | 20 | 35>(20);
  const [simSeed, setSimSeed] = useState(1);
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // ── Module 2: Live First-Trade Sandbox ─────────────────────────────────
  const featuredMarkets = useMemo(() => {
    const quoted = snapshot.markets.filter(
      (m) =>
        m.bestBidPpm !== null &&
        m.bestAskPpm !== null &&
        m.spreadCents !== null &&
        m.totalBidDepthUsd + m.totalAskDepthUsd >= 50,
    );

    const picks: MarketRow[] = [];
    const seen = new Set<string>();
    const pickBest = (pred: (m: MarketRow) => boolean) => {
      const candidates = quoted
        .filter((m) => !seen.has(m.onchainMarketId) && pred(m))
        .sort(
          (a, b) =>
            (a.spreadCents ?? 99) - (b.spreadCents ?? 99) ||
            b.totalBidDepthUsd + b.totalAskDepthUsd - (a.totalBidDepthUsd + a.totalAskDepthUsd),
        );
      if (candidates[0]) {
        picks.push(candidates[0]);
        seen.add(candidates[0].onchainMarketId);
      }
    };

    pickBest((m) => m.category === "crypto-15m" || m.category === "crypto-1h");
    pickBest((m) => m.category === "nba" || m.category === "nhl" || m.category === "nfl");
    pickBest((m) => m.category === "oil");
    pickBest((m) => m.category === "crypto-2m");

    // Fill up to 4 if any category is absent right now
    for (const m of quoted.sort(
      (a, b) =>
        (a.spreadCents ?? 99) - (b.spreadCents ?? 99) ||
        b.totalBidDepthUsd + b.totalAskDepthUsd - (a.totalBidDepthUsd + a.totalAskDepthUsd),
    )) {
      if (picks.length >= 4) break;
      if (!seen.has(m.onchainMarketId)) {
        picks.push(m);
        seen.add(m.onchainMarketId);
      }
    }
    return picks;
  }, [snapshot.markets]);

  const allSelectableMarkets = useMemo(() => {
    return [...snapshot.markets].sort((a, b) => {
      const aq = a.bestBidPpm !== null && a.bestAskPpm !== null ? 1 : 0;
      const bq = b.bestBidPpm !== null && b.bestAskPpm !== null ? 1 : 0;
      if (bq !== aq) return bq - aq;
      return (a.spreadCents ?? 99) - (b.spreadCents ?? 99);
    });
  }, [snapshot.markets]);

  const [selectedMarketId, setSelectedMarketId] = useState<string>(
    () => featuredMarkets[0]?.onchainMarketId ?? snapshot.markets[0]?.onchainMarketId ?? "",
  );
  const [sandboxSide, setSandboxSide] = useState<"yes" | "no">("yes");
  const [sandboxStake, setSandboxStake] = useState(20);
  const [sandboxOrderMode, setSandboxOrderMode] = useState<OrderMode>("market");
  const [sandboxPulse, setSandboxPulse] = useState(0);

  // Interactive $20 paper wallet so newcomers can actually feel a fill + win/loss/tie
  const [paperBalance, setPaperBalance] = useState(20);
  const [paperTrades, setPaperTrades] = useState(0);
  const [paperPos, setPaperPos] = useState<PaperPosition | null>(null);
  const [lastOutcomeMsg, setLastOutcomeMsg] = useState<string | null>(null);

  // ── Module 3: Fee Parabola + Strategy Stress Test ──────────────────────
  const [feePriceCents, setFeePriceCents] = useState(50);
  const [feeBps, setFeeBps] = useState<350 | 250>(350);
  const [strategyTab, setStrategyTab] = useState<StrategyKey>("bot");

  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  const selectedMarket: MarketRow | null = useMemo(() => {
    return (
      snapshot.markets.find((m) => m.onchainMarketId === selectedMarketId) ??
      featuredMarkets[0] ??
      snapshot.markets[0] ??
      null
    );
  }, [snapshot.markets, selectedMarketId, featuredMarkets]);

  // ── Exact Live Spread & Tiny Parabolic Fee Calculations for Module 1 ───
  const liveMedianSpread = useMemo(() => {
    const raw = snapshot.totals.medianSpreadCents;
    if (raw === null || !Number.isFinite(raw)) return 2.0;
    return Math.max(0.5, Math.min(8.0, raw));
  }, [snapshot.totals.medianSpreadCents]);

  const simAnalytics = useMemo(() => {
    const dailyPct = (dailyGoal / Math.max(1, capital)) * 100;
    const compounded30 = capital * Math.pow(1 + dailyGoal / Math.max(1, capital), 30);
    const linearTarget30 = capital + dailyGoal * 30;

    // Exact Tiny entry price & taker fee at 50c mid
    const halfSpreadUsd = orderMode === "market" ? liveMedianSpread / 200 : 0;
    const entryPriceUsd = Math.min(0.95, 0.5 + halfSpreadUsd);
    const entryPpm = Math.round(entryPriceUsd * 1_000_000);
    const feePerShareUsd =
      orderMode === "market"
        ? Number(calcTakerFeeMicros(1_000_000n, entryPpm, 350, 1)) / 1_000_000
        : 0;
    const allInPriceUsd = entryPriceUsd + feePerShareUsd;
    const breakEvenWinRate = allInPriceUsd * 100;

    // Run 24 deterministic Monte Carlo paths over 30 days (5 trades/day = 150 trades)
    const numPaths = 24;
    const days = 30;
    const tradesPerDay = 5;
    const pWin = winRate / 100;
    const rand = mulberry32(
      simSeed * 9973 +
        Math.round(capital * 13) +
        Math.round(dailyGoal * 29) +
        winRate * 101 +
        riskPct * 37 +
        (orderMode === "market" ? 1 : 2),
    );

    const paths: number[][] = [];
    let bustCount = 0;
    let totalDragSum = 0;
    let hitLinearGoalCount = 0;

    for (let p = 0; p < numPaths; p++) {
      let bal = capital;
      let pathDrag = 0;
      const series: number[] = [bal];

      for (let d = 1; d <= days; d++) {
        for (let t = 0; t < tradesPerDay; t++) {
          if (bal < 1) {
            bal = 0;
            break;
          }
          const bet = Math.min(bal, Math.max(1, (bal * riskPct) / 100));
          const shares = bet / allInPriceUsd;
          // Friction vs fair 50c value
          pathDrag += Math.max(0, bet - shares * 0.5);

          if (rand() < pWin) {
            bal += shares - bet;
          } else {
            bal -= bet;
          }
        }
        series.push(Math.max(0, bal));
      }

      if (bal < 1) bustCount += 1;
      if (bal >= linearTarget30) hitLinearGoalCount += 1;
      totalDragSum += pathDrag;
      paths.push(series);
    }

    // Per-day median, p10, p90, alive%
    const medianSeries: number[] = [];
    const maxSeries: number[] = [];
    const minSeries: number[] = [];
    const aliveSeries: number[] = [];
    let globalMax = Math.max(capital * 2.2, 10);

    for (let d = 0; d <= days; d++) {
      const vals = paths.map((s) => s[d]).sort((a, b) => a - b);
      const med = (vals[Math.floor(numPaths / 2) - 1] + vals[Math.floor(numPaths / 2)]) / 2;
      medianSeries.push(med);
      minSeries.push(vals[0]);
      maxSeries.push(vals[vals.length - 1]);
      aliveSeries.push(Math.round((vals.filter((v) => v >= 1).length / numPaths) * 100));
      if (vals[vals.length - 1] > globalMax) {
        globalMax = vals[vals.length - 1];
      }
    }

    // Cap vertical scale nicely so a single outlier doesn't squash all other paths
    const p90End = paths.map((s) => s[days]).sort((a, b) => a - b)[Math.floor(numPaths * 0.9)];
    const yMax = Math.max(capital * 2.4, p90End * 1.18, 12);

    // Honest verdict tier
    let verdictTag = "Survivable pace";
    let verdictTone: "ok" | "warn" | "alert" = "ok";
    let verdictCopy =
      "A realistic target pace — your real bottleneck is fee drag. Limit orders keep your edge intact.";
    let artIntensity = 0.25;

    if (dailyPct >= 20) {
      verdictTag = "Not realistic";
      verdictTone = "alert";
      verdictCopy = `Making +${dailyPct.toFixed(0)}%/day every day compounds $${capital} into ${fmtCompounded(compounded30)} in 30 days. No bot or trader sustains this without risking a full wipeout.`;
      artIntensity = 0.95;
    } else if (dailyPct >= 7) {
      verdictTag = "High blowup risk";
      verdictTone = "warn";
      verdictCopy = `+${dailyPct.toFixed(1)}%/day forces heavy sizing. On Tiny's ${liveMedianSpread.toFixed(1)}¢ median spread + 3.5% taker fee, one bad afternoon erases a week of gains.`;
      artIntensity = 0.65;
    } else if (winRate < breakEvenWinRate) {
      verdictTag = "Below break-even";
      verdictTone = "warn";
      verdictCopy = `At ${winRate}% win rate, ${orderMode === "market" ? "market orders" : "this setup"} sits below the ${breakEvenWinRate.toFixed(1)}% break-even line. Switch to Limit orders to cut friction immediately.`;
      artIntensity = 0.5;
    }

    return {
      dailyPct,
      compounded30,
      linearTarget30,
      breakEvenWinRate,
      feePerShareCents: feePerShareUsd * 100,
      paths,
      medianSeries,
      minSeries,
      maxSeries,
      aliveSeries,
      yMax,
      bustPct: Math.round((bustCount / numPaths) * 100),
      hitGoalPct: Math.round((hitLinearGoalCount / numPaths) * 100),
      medianEnd: medianSeries[days],
      avgDragUsd: totalDragSum / numPaths,
      verdictTag,
      verdictTone,
      verdictCopy,
      artIntensity,
    };
  }, [capital, dailyGoal, winRate, orderMode, riskPct, simSeed, liveMedianSpread]);

  // ── Module 2: Live Sandbox Math (Exact simulateMarketBuy vs Limit) ─────
  const sandboxCalc = useMemo(() => {
    if (!selectedMarket) return null;
    const feeRateBps = selectedMarket.feeRateBps ?? 0;
    const marketSim = simulateMarketBuy(
      selectedMarket.bids,
      selectedMarket.asks,
      sandboxSide,
      sandboxStake,
      feeRateBps,
      selectedMarket.feeExponent,
    );

    // Limit (maker) resting at top of passive side:
    // Buying YES passively -> rest at bestBid (or mid if no bid); Buying NO -> rest at 1 - bestAsk
    const passivePpm =
      sandboxSide === "yes"
        ? (selectedMarket.bestBidPpm ?? selectedMarket.midPpm ?? 500_000)
        : selectedMarket.bestAskPpm !== null
          ? 1_000_000 - selectedMarket.bestAskPpm
          : selectedMarket.midPpm !== null
            ? 1_000_000 - selectedMarket.midPpm
            : 500_000;

    const clampedPassivePpm = Math.max(10_000, Math.min(990_000, passivePpm));
    const limitPxUsd = clampedPassivePpm / 1_000_000;
    const limitShares = sandboxStake / limitPxUsd;

    const activeShares =
      sandboxOrderMode === "market" ? marketSim.filledShares : limitShares;
    const activeCost =
      sandboxOrderMode === "market" ? marketSim.totalCostUsd : sandboxStake;
    const activeEntryCents =
      sandboxOrderMode === "market"
        ? marketSim.effectivePriceCents
        : clampedPassivePpm / 10_000;
    const activeFeeUsd = sandboxOrderMode === "market" ? marketSim.feeUsd : 0;

    const payoutIfWin = activeShares;
    const netProfitIfWin = Math.max(0, payoutIfWin - activeCost);
    const mult = activeCost > 0 ? payoutIfWin / activeCost : 0;

    const extraSharesLimit =
      marketSim.filledShares > 0 ? Math.max(0, limitShares - marketSim.filledShares) : 0;

    const totalDepth = selectedMarket.totalBidDepthUsd + selectedMarket.totalAskDepthUsd;
    const isEmpty = selectedMarket.bestBidPpm === null || selectedMarket.bestAskPpm === null;
    const isWide = (selectedMarket.spreadCents ?? 99) > 5 || totalDepth < 100;

    let safetyTone: "ok" | "warn" | "alert" = "ok";
    let safetyTitle = "Clean book";
    let safetyText = `Tight ${selectedMarket.spreadCents?.toFixed(1)}¢ spread and ${fmtCompactUsd(totalDepth)} resting depth — safe for a $${sandboxStake} test.`;

    if (isEmpty) {
      safetyTone = "alert";
      safetyTitle = "Quotes pulled (0/0)";
      safetyText =
        "The market maker has no live bids/asks on this book right now. You cannot enter or exit cleanly here.";
    } else if (isWide) {
      safetyTone = "warn";
      safetyTitle = "Wide or thin book";
      safetyText = `Spread is ${selectedMarket.spreadCents?.toFixed(1)}¢ with ${fmtCompactUsd(totalDepth)} depth. Crossing with a market order burns value immediately — use a limit order or pick a tighter market.`;
    }

    const yesProbPct =
      selectedMarket.midPpm !== null ? Math.round(selectedMarket.midPpm / 10_000) : 50;

    return {
      marketSim,
      limitShares,
      limitPriceCents: clampedPassivePpm / 10_000,
      activeShares,
      activeCost,
      activeEntryCents,
      activeFeeUsd,
      payoutIfWin,
      netProfitIfWin,
      mult,
      extraSharesLimit,
      totalDepth,
      isEmpty,
      safetyTone,
      safetyTitle,
      safetyText,
      yesProbPct,
      noProbPct: 100 - yesProbPct,
    };
  }, [selectedMarket, sandboxSide, sandboxStake, sandboxOrderMode]);

  // ── Module 3: Exact Fee Parabola Points ────────────────────────────────
  const feeCurve = useMemo(() => {
    const pts: Array<{ p: number; feeCents: number }> = [];
    let maxFee = 0.001;
    for (let p = 1; p <= 99; p++) {
      const feeUsd = Number(calcTakerFeeMicros(1_000_000n, p * 10_000, feeBps, 1)) / 1_000_000;
      const feeCents = feeUsd * 100;
      if (feeCents > maxFee) maxFee = feeCents;
      pts.push({ p, feeCents });
    }
    const curFeePerShareUsd =
      Number(calcTakerFeeMicros(1_000_000n, feePriceCents * 10_000, feeBps, 1)) / 1_000_000;
    const sharesOn20 = 20 / (feePriceCents / 100 + curFeePerShareUsd);
    const feeOn20 = sharesOn20 * curFeePerShareUsd;
    const mult = 100 / feePriceCents;
    return {
      pts,
      maxFee,
      curFeeCents: curFeePerShareUsd * 100,
      feeOn20,
      mult,
    };
  }, [feePriceCents, feeBps]);

  function handleCopyStartLink() {
    const url = "https://tinyscope.vercel.app/start";
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      });
    }
  }

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleChartPointer(clientX: number) {
    const svg = chartSvgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const padL = 36;
    const padR = 14;
    const relX = ((clientX - rect.left) / rect.width) * 560;
    const frac = Math.max(0, Math.min(1, (relX - padL) / (560 - padL - padR)));
    setHoverDay(Math.round(frac * 30));
  }

  function handleChartMouseMove(e: MouseEvent<SVGSVGElement>) {
    handleChartPointer(e.clientX);
  }

  function handleChartTouchMove(e: TouchEvent<SVGSVGElement>) {
    if (e.touches[0]) handleChartPointer(e.touches[0].clientX);
  }

  function placePaperTrade() {
    if (!selectedMarket || !sandboxCalc || sandboxCalc.activeShares <= 0) return;
    const effectiveStake = Math.min(sandboxStake, paperBalance);
    if (effectiveStake < 1) {
      setLastOutcomeMsg("Practice wallet is below $1 — hit Reset $20 to keep testing.");
      return;
    }
    const scale = effectiveStake / sandboxStake;
    const shares = sandboxCalc.activeShares * scale;
    const entryCents = sandboxCalc.activeEntryCents ?? 50;
    const feeUsd = sandboxCalc.activeFeeUsd * scale;

    setPaperBalance((b) => Math.max(0, b - effectiveStake));
    setPaperPos({
      marketTitle: selectedMarket.title,
      sideLabel: sandboxSide === "yes" ? selectedMarket.yesLabel : selectedMarket.noLabel,
      orderMode: sandboxOrderMode,
      stakeUsd: effectiveStake,
      shares,
      entryCents,
      feeUsd,
    });
    setLastOutcomeMsg(null);
    setSandboxPulse((n) => n + 1);
  }

  function resolvePaperTrade(result: "win" | "loss" | "tie") {
    if (!paperPos) return;
    const payout =
      result === "win" ? paperPos.shares : result === "tie" ? paperPos.shares * 0.5 : 0;
    const pnl = payout - paperPos.stakeUsd;
    setPaperBalance((b) => b + payout);
    setPaperTrades((c) => c + 1);
    setLastOutcomeMsg(
      result === "win"
        ? `Won ${fmtUsd(payout)} (${pnl >= 0 ? "+" : ""}${fmtUsd(pnl)} net after ${fmtUsd(paperPos.feeUsd)} fee)`
        : result === "tie"
          ? `50/50 Tie settled — returned ${fmtUsd(payout)} (${pnl >= 0 ? "+" : ""}${fmtUsd(pnl)})`
          : `Resolved against you — max loss capped at -${fmtUsd(paperPos.stakeUsd)}`,
    );
    setPaperPos(null);
    setSandboxPulse((n) => n + 1);
  }

  const activeDay = hoverDay ?? 30;
  const chartW = 560;
  const chartH = 210;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const xForDay = (d: number) => padL + (d / 30) * plotW;
  const yForVal = (v: number) =>
    padT + plotH - Math.min(1, Math.max(0, v / simAnalytics.yMax)) * plotH;

  const activeStrategy = STRATEGY_MODES[strategyTab];

  return (
    <div className="ts-start-stack">
      {/* ── HERO: Animated Cobalt Petals Art Plate ──────────────────────── */}
      <div className="ts-mount-hero">
        <ArtPlate variant="petals" className="ts-start-hero" intensity={0.7}>
          <div className="ts-start-hero-top">
            <span className="ts-media-eyebrow mono">TINY STARTER LAB</span>
            <button
              id="copy-start-link-btn"
              type="button"
              className="ts-media-refresh-btn"
              onClick={handleCopyStartLink}
            >
              {copiedLink ? "Link copied ✓" : "Share guide"}
            </button>
          </div>

          <div className="ts-start-hero-bottom">
            <h1 className="ts-media-title">Before your first $20.</h1>
            <p className="ts-media-desc">
              Test your daily profit goal, simulate a real live Tiny orderbook with $0 at risk, and
              see what fees actually do.
            </p>
            <div className="ts-start-hero-jumps">
              <button
                type="button"
                className="ts-start-jump-btn"
                onClick={() => scrollToSection("target-reality-lab")}
              >
                Check my target ↓
              </button>
              <button
                type="button"
                className="ts-start-jump-btn ts-start-jump-ghost"
                onClick={() => scrollToSection("live-trade-sandbox")}
              >
                Try a live trade ↓
              </button>
            </div>
          </div>
        </ArtPlate>
      </div>

      {/* ── MODULE 1: Daily Target Reality Check & 30-Day Monte Carlo ──── */}
      <section
        id="target-reality-lab"
        className="ts-card ts-start-section ts-mount-reveal"
        style={{ "--enter-delay": "180ms" } as React.CSSProperties}
      >
        <div className="ts-start-head">
          <div>
            <h2 className="ts-start-h2">Target Reality Check</h2>
            <p className="ts-start-sub">
              Can $15 make $5/day? Drag the sliders to run 24 real 30-day paths using Tiny&apos;s
              exact fee &amp; spread math.
            </p>
          </div>

          <div className="ts-start-presets" role="group" aria-label="Target presets">
            {SCENARIO_PRESETS.map((p) => {
              const active = capital === p.capital && dailyGoal === p.dailyGoal;
              return (
                <button
                  key={p.id}
                  id={`preset-${p.id}`}
                  type="button"
                  className={`ts-cat-pill ${active ? "ts-cat-pill-active" : ""}`}
                  onClick={() => {
                    setCapital(p.capital);
                    setDailyGoal(p.dailyGoal);
                    setWinRate(p.winRate);
                    setRiskPct(p.riskPct as 10 | 20 | 35);
                    setHoverDay(null);
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ts-start-split">
          {/* Left: Interactive Controls */}
          <div className="ts-start-controls">
            <div className="ts-slider-field">
              <div className="ts-slider-top">
                <label htmlFor="start-capital-slider" className="ts-slider-label">
                  Starting capital
                </label>
                <span className="ts-slider-val mono">{fmtUsd(capital, 0)}</span>
              </div>
              <input
                id="start-capital-slider"
                type="range"
                min={5}
                max={1000}
                step={5}
                value={capital}
                onChange={(e) => setCapital(Number(e.target.value))}
                className="ts-range"
              />
            </div>

            <div className="ts-slider-field">
              <div className="ts-slider-top">
                <label htmlFor="start-goal-slider" className="ts-slider-label">
                  Daily profit target
                </label>
                <span className="ts-slider-val mono">{fmtUsd(dailyGoal, 2)}/day</span>
              </div>
              <input
                id="start-goal-slider"
                type="range"
                min={0.5}
                max={100}
                step={0.5}
                value={dailyGoal}
                onChange={(e) => setDailyGoal(Number(e.target.value))}
                className="ts-range"
              />
            </div>

            <div className="ts-slider-field">
              <div className="ts-slider-top">
                <label htmlFor="start-winrate-slider" className="ts-slider-label">
                  Assumed win rate
                </label>
                <span className="ts-slider-val mono">
                  {winRate}%{" "}
                  <span className="ts-slider-hint">
                    {winRate <= 50 ? "coin flip" : winRate <= 54 ? "slight edge" : winRate <= 58 ? "sharp" : "elite"}
                  </span>
                </span>
              </div>
              <input
                id="start-winrate-slider"
                type="range"
                min={45}
                max={68}
                step={1}
                value={winRate}
                onChange={(e) => setWinRate(Number(e.target.value))}
                className="ts-range"
              />
            </div>

            <div className="ts-control-row">
              <div className="ts-control-group">
                <span className="ts-slider-label">Order type</span>
                <div className="ts-seg-control" role="group" aria-label="Order execution mode">
                  <button
                    id="mc-mode-market"
                    type="button"
                    className={`ts-seg-btn ${orderMode === "market" ? "ts-seg-btn-active" : ""}`}
                    onClick={() => setOrderMode("market")}
                  >
                    Market
                  </button>
                  <button
                    id="mc-mode-limit"
                    type="button"
                    className={`ts-seg-btn ${orderMode === "limit" ? "ts-seg-btn-active" : ""}`}
                    onClick={() => setOrderMode("limit")}
                  >
                    Limit ($0 fee)
                  </button>
                </div>
              </div>

              <div className="ts-control-group">
                <span className="ts-slider-label">Risk / trade</span>
                <div className="ts-seg-control" role="group" aria-label="Risk per trade">
                  {([10, 20, 35] as const).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`ts-seg-btn mono ${riskPct === pct ? "ts-seg-btn-active" : ""}`}
                      onClick={() => setRiskPct(pct)}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Animated Asterisk Artwork Verdict Card */}
            <ArtPlate
              variant="asterisk"
              className="ts-verdict-plate"
              intensity={simAnalytics.artIntensity}
            >
              <div className="ts-verdict-top">
                <span className={`ts-verdict-pill ts-verdict-${simAnalytics.verdictTone}`}>
                  {simAnalytics.verdictTag}
                </span>
                <span className="ts-verdict-be mono">
                  BE {simAnalytics.breakEvenWinRate.toFixed(1)}%
                </span>
              </div>

              <div className="ts-verdict-metrics">
                <div>
                  <span className="ts-verdict-k">Daily return</span>
                  <strong className="ts-verdict-v mono">
                    +{simAnalytics.dailyPct.toFixed(1)}%
                  </strong>
                </div>
                <div>
                  <span className="ts-verdict-k">30d compounded</span>
                  <strong className="ts-verdict-v mono">
                    {fmtCompounded(simAnalytics.compounded30)}
                  </strong>
                </div>
              </div>

              <p className="ts-verdict-copy">{simAnalytics.verdictCopy}</p>
            </ArtPlate>
          </div>

          {/* Right: Live Interactive 30-Day Monte Carlo Equity Chart */}
          <div className="ts-mc-panel">
            <div className="ts-mc-head">
              <div>
                <span className="ts-mc-title">30-Day Simulation (24 paths · 5 trades/day)</span>
                <span className="ts-mc-sub mono">
                  Day {activeDay}: Median {fmtUsd(simAnalytics.medianSeries[activeDay], 2)} ·{" "}
                  {simAnalytics.aliveSeries[activeDay]}% still alive
                </span>
              </div>
              <button
                id="mc-rerun-btn"
                type="button"
                className="ts-mini-btn"
                onClick={() => setSimSeed((s) => s + 1)}
              >
                Re-run ↻
              </button>
            </div>

            <div className="ts-mc-chart-wrap">
              <svg
                ref={chartSvgRef}
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="ts-mc-svg"
                role="img"
                aria-label="30-day Monte Carlo bankroll simulation"
                onMouseMove={handleChartMouseMove}
                onMouseLeave={() => setHoverDay(null)}
                onTouchMove={handleChartTouchMove}
              >
                {/* Y-axis reference grid */}
                {[0, 0.5, 1].map((frac) => {
                  const y = padT + plotH * (1 - frac);
                  const val = simAnalytics.yMax * frac;
                  return (
                    <g key={frac}>
                      <line
                        x1={padL}
                        x2={chartW - padR}
                        y1={y}
                        y2={y}
                        className="ts-mc-grid"
                      />
                      <text x={padL - 6} y={y + 3.5} textAnchor="end" className="ts-mc-axis mono">
                        ${val >= 100 ? Math.round(val) : val.toFixed(0)}
                      </text>
                    </g>
                  );
                })}

                {/* Starting capital reference line */}
                <line
                  x1={padL}
                  x2={chartW - padR}
                  y1={yForVal(capital)}
                  y2={yForVal(capital)}
                  className="ts-mc-start-line"
                />

                {/* 24 simulated paths */}
                {simAnalytics.paths.map((series, idx) => {
                  const pts = series
                    .map((v, d) => `${xForDay(d).toFixed(1)},${yForVal(v).toFixed(1)}`)
                    .join(" ");
                  const busted = series[30] < 1;
                  const profitable = series[30] >= capital;
                  return (
                    <polyline
                      key={`${simSeed}-${idx}`}
                      points={pts}
                      fill="none"
                      className={`ts-mc-path ${
                        busted ? "ts-mc-path-bust" : profitable ? "ts-mc-path-up" : "ts-mc-path-down"
                      }`}
                    />
                  );
                })}

                {/* Bold median trajectory */}
                <polyline
                  points={simAnalytics.medianSeries
                    .map((v, d) => `${xForDay(d).toFixed(1)},${yForVal(v).toFixed(1)}`)
                    .join(" ")}
                  fill="none"
                  className="ts-mc-median"
                />

                {/* Interactive scrub crosshair */}
                <line
                  x1={xForDay(activeDay)}
                  x2={xForDay(activeDay)}
                  y1={padT}
                  y2={padT + plotH}
                  className="ts-mc-scrub"
                />
                <circle
                  cx={xForDay(activeDay)}
                  cy={yForVal(simAnalytics.medianSeries[activeDay])}
                  r={4.5}
                  className="ts-mc-dot"
                />

                {/* X-axis day ticks */}
                {[0, 10, 20, 30].map((d) => (
                  <text
                    key={d}
                    x={xForDay(d)}
                    y={chartH - 6}
                    textAnchor={d === 0 ? "start" : d === 30 ? "end" : "middle"}
                    className="ts-mc-axis mono"
                  >
                    {d === 0 ? "Start" : `Day ${d}`}
                  </text>
                ))}
              </svg>
            </div>

            <div className="ts-mc-stats">
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Bust risk (&lt;$1)</span>
                <strong
                  className={`ts-mc-stat-v mono ${
                    simAnalytics.bustPct >= 40 ? "ts-neg" : simAnalytics.bustPct <= 10 ? "ts-pos" : ""
                  }`}
                >
                  {simAnalytics.bustPct}%
                </strong>
              </div>
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Median Day 30</span>
                <strong
                  className={`ts-mc-stat-v mono ${
                    simAnalytics.medianEnd >= capital ? "ts-pos" : "ts-neg"
                  }`}
                >
                  {fmtUsd(simAnalytics.medianEnd, 2)}
                </strong>
              </div>
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Avg fees + spread</span>
                <strong className="ts-mc-stat-v mono">
                  {orderMode === "market" ? fmtUsd(simAnalytics.avgDragUsd, 2) : "$0.00"}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── MODULE 2: Live First-Trade Sandbox (Real Tiny Orderbooks) ──── */}
      <ScrollReveal delayMs={40}>
        <section id="live-trade-sandbox" className="ts-card ts-start-section">
          <ArtPlate
            variant="halftone"
            className="ts-sandbox-banner"
            intensity={0.55}
            pulseKey={sandboxPulse}
          >
            <div className="ts-sandbox-banner-row">
              <div>
                <h2 className="ts-sandbox-title">Live First-Trade Sandbox</h2>
                <p className="ts-sandbox-sub">
                  Wired to live Tiny orderbooks right now. Practice filling a real trade with $0 at
                  risk.
                </p>
              </div>
              <div className="ts-paper-wallet mono">
                <span className="ts-paper-label">Practice wallet</span>
                <strong>{fmtUsd(paperBalance, 2)}</strong>
                {paperTrades > 0 || paperBalance !== 20 ? (
                  <button
                    type="button"
                    className="ts-paper-reset"
                    onClick={() => {
                      setPaperBalance(20);
                      setPaperTrades(0);
                      setPaperPos(null);
                      setLastOutcomeMsg(null);
                    }}
                  >
                    Reset
                  </button>
                ) : null}
              </div>
            </div>
          </ArtPlate>

          {/* Beginner-safe live market picks + full selector */}
          <div className="ts-sandbox-picker">
            <div className="ts-pills-scroll" role="group" aria-label="Featured live markets">
              {featuredMarkets.map((m) => (
                <button
                  key={m.onchainMarketId}
                  type="button"
                  className={`ts-cat-pill ${
                    selectedMarket?.onchainMarketId === m.onchainMarketId
                      ? "ts-cat-pill-active"
                      : ""
                  }`}
                  onClick={() => {
                    setSelectedMarketId(m.onchainMarketId);
                    setSandboxPulse((n) => n + 1);
                  }}
                >
                  {m.seriesLabel}
                  <span className="ts-cat-pill-meta mono">
                    {m.spreadCents !== null ? `${m.spreadCents.toFixed(1)}¢` : "—"}
                  </span>
                </button>
              ))}
            </div>

            <select
              id="sandbox-market-select"
              className="ts-select ts-sandbox-select"
              aria-label="Choose any live Tiny market"
              value={selectedMarket?.onchainMarketId ?? ""}
              onChange={(e) => {
                setSelectedMarketId(e.target.value);
                setSandboxPulse((n) => n + 1);
              }}
            >
              {allSelectableMarkets.slice(0, 60).map((m) => (
                <option key={m.onchainMarketId} value={m.onchainMarketId}>
                  [{m.seriesLabel}] {m.title}
                  {m.spreadCents !== null ? ` (${m.spreadCents.toFixed(1)}¢)` : " (No quotes)"}
                </option>
              ))}
            </select>
          </div>

          {selectedMarket && sandboxCalc ? (
            <div className="ts-start-split">
              {/* Left: Order ticket */}
              <div className="ts-start-controls">
                <div className="ts-sandbox-mkt-info">
                  <div className="ts-sandbox-mkt-title">{selectedMarket.title}</div>
                  <div className="ts-sandbox-mkt-meta mono">
                    {selectedMarket.feeRateBps !== null
                      ? `${(selectedMarket.feeRateBps / 100).toFixed(1)}% taker fee`
                      : "0% fee"}
                    {selectedMarket.plannedTradingEnd
                      ? ` · closes ${fmtRelTime(selectedMarket.plannedTradingEnd, nowMs)}`
                      : ""}
                    {selectedMarket.openPrice ? ` · strike ${selectedMarket.openPrice}` : ""}
                  </div>
                </div>

                {/* YES vs NO big tactile toggle */}
                <div className="ts-side-grid" role="group" aria-label="Choose outcome side">
                  <button
                    id="sandbox-side-yes"
                    type="button"
                    className={`ts-side-card ${sandboxSide === "yes" ? "ts-side-yes-active" : ""}`}
                    onClick={() => setSandboxSide("yes")}
                  >
                    <span className="ts-side-name">{selectedMarket.yesLabel}</span>
                    <strong className="ts-side-prob mono">{sandboxCalc.yesProbPct}%</strong>
                  </button>
                  <button
                    id="sandbox-side-no"
                    type="button"
                    className={`ts-side-card ${sandboxSide === "no" ? "ts-side-no-active" : ""}`}
                    onClick={() => setSandboxSide("no")}
                  >
                    <span className="ts-side-name">{selectedMarket.noLabel}</span>
                    <strong className="ts-side-prob mono">{sandboxCalc.noProbPct}%</strong>
                  </button>
                </div>

                {/* Stake presets + slider */}
                <div className="ts-slider-field">
                  <div className="ts-slider-top">
                    <label htmlFor="sandbox-stake-slider" className="ts-slider-label">
                      Your stake
                    </label>
                    <div className="ts-stake-chips">
                      {[5, 10, 20, 50].map((v) => (
                        <button
                          key={v}
                          type="button"
                          className={`ts-mini-btn mono ${sandboxStake === v ? "ts-mini-btn-active" : ""}`}
                          onClick={() => setSandboxStake(v)}
                        >
                          ${v}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="sandbox-stake-slider"
                    type="range"
                    min={1}
                    max={100}
                    step={1}
                    value={sandboxStake}
                    onChange={(e) => setSandboxStake(Number(e.target.value))}
                    className="ts-range"
                  />
                </div>

                {/* Market vs Limit order toggle */}
                <div className="ts-control-group">
                  <span className="ts-slider-label">How you enter</span>
                  <div className="ts-seg-control" role="group" aria-label="Sandbox execution style">
                    <button
                      id="sandbox-mode-market"
                      type="button"
                      className={`ts-seg-btn ${sandboxOrderMode === "market" ? "ts-seg-btn-active" : ""}`}
                      onClick={() => {
                        setSandboxOrderMode("market");
                        setSandboxPulse((n) => n + 1);
                      }}
                    >
                      Buy now (Market)
                    </button>
                    <button
                      id="sandbox-mode-limit"
                      type="button"
                      className={`ts-seg-btn ${sandboxOrderMode === "limit" ? "ts-seg-btn-active" : ""}`}
                      onClick={() => {
                        setSandboxOrderMode("limit");
                        setSandboxPulse((n) => n + 1);
                      }}
                    >
                      Set price (Limit · $0 fee)
                    </button>
                  </div>
                </div>

                {/* Live Book Safety Check */}
                <div className={`ts-safety-bar ts-safety-${sandboxCalc.safetyTone}`}>
                  <strong>{sandboxCalc.safetyTitle}</strong>
                  <span>{sandboxCalc.safetyText}</span>
                </div>
              </div>

              {/* Right: Plain-English Outcome Receipt & Interactive Paper Trade */}
              <div className="ts-receipt-panel">
                <div className="ts-receipt-outcomes">
                  <div className="ts-receipt-box">
                    <span className="ts-receipt-k">If you&apos;re right</span>
                    <strong className="ts-receipt-big ts-pos mono">
                      {sandboxCalc.activeShares > 0 ? fmtUsd(sandboxCalc.payoutIfWin, 2) : "—"}
                    </strong>
                    <span className="ts-receipt-note mono">
                      {sandboxCalc.activeShares > 0
                        ? `+${fmtUsd(sandboxCalc.netProfitIfWin, 2)} profit (${sandboxCalc.mult.toFixed(2)}x)`
                        : "No liquidity"}
                    </span>
                  </div>

                  <div className="ts-receipt-box">
                    <span className="ts-receipt-k">If you&apos;re wrong</span>
                    <strong className="ts-receipt-big ts-neg mono">
                      -{fmtUsd(sandboxCalc.activeCost || sandboxStake, 2)}
                    </strong>
                    <span className="ts-receipt-note">Max loss · no liquidation</span>
                  </div>
                </div>

                <div className="ts-eq-list">
                  <div className="ts-eq-row">
                    <span>Entry price (all-in)</span>
                    <strong className="mono">
                      {sandboxCalc.activeEntryCents !== null
                        ? `${sandboxCalc.activeEntryCents.toFixed(1)}¢ / share`
                        : "—"}
                    </strong>
                  </div>
                  <div className="ts-eq-row">
                    <span>Shares you receive</span>
                    <strong className="mono">{sandboxCalc.activeShares.toFixed(2)} shares</strong>
                  </div>
                  <div className="ts-eq-row">
                    <span>Tiny fee paid</span>
                    <strong className="mono">
                      {sandboxOrderMode === "limit" ? "$0.00 (Maker)" : fmtUsd(sandboxCalc.activeFeeUsd, 3)}
                    </strong>
                  </div>
                  {sandboxCalc.extraSharesLimit > 0.05 ? (
                    <div className="ts-eq-row">
                      <span>Limit vs Market edge</span>
                      <strong className="mono ts-pos">
                        +{sandboxCalc.extraSharesLimit.toFixed(2)} extra shares (+
                        {fmtUsd(sandboxCalc.extraSharesLimit, 2)} if right)
                      </strong>
                    </div>
                  ) : null}
                </div>

                {/* Interactive Paper Fill / Resolve Box */}
                {paperPos ? (
                  <div className="ts-paper-active">
                    <div className="ts-paper-active-top">
                      <span>
                        Open paper position: <strong>{paperPos.sideLabel}</strong> ({paperPos.shares.toFixed(1)}{" "}
                        shares @ {paperPos.entryCents.toFixed(1)}¢)
                      </span>
                    </div>
                    <div className="ts-paper-actions">
                      <button
                        type="button"
                        className="ts-paper-btn ts-paper-btn-win"
                        onClick={() => resolvePaperTrade("win")}
                      >
                        Resolve: Win
                      </button>
                      <button
                        type="button"
                        className="ts-paper-btn ts-paper-btn-tie"
                        onClick={() => resolvePaperTrade("tie")}
                      >
                        50/50 Tie
                      </button>
                      <button
                        type="button"
                        className="ts-paper-btn ts-paper-btn-loss"
                        onClick={() => resolvePaperTrade("loss")}
                      >
                        Resolve: Loss
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="ts-sandbox-cta-row">
                    <button
                      id="place-paper-trade-btn"
                      type="button"
                      className="ts-subpage-refresh-btn ts-sandbox-primary-cta"
                      disabled={sandboxCalc.isEmpty && sandboxOrderMode === "market"}
                      onClick={placePaperTrade}
                    >
                      Test paper fill (${Math.min(sandboxStake, paperBalance).toFixed(0)})
                    </button>
                    <a
                      href="https://app.tiny.xyz"
                      target="_blank"
                      rel="noreferrer"
                      className="ts-see-more-btn"
                    >
                      Open Tiny ↗
                    </a>
                  </div>
                )}

                {lastOutcomeMsg ? (
                  <div className="ts-paper-toast mono">{lastOutcomeMsg}</div>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>
      </ScrollReveal>

      {/* ── MODULE 3: Interactive Fee Parabola + Bot vs Limit Reality ──── */}
      <div className="ts-start-two-col">
        <ScrollReveal delayMs={40}>
          <section className="ts-card ts-start-section ts-start-compact">
            <div className="ts-start-head-tight">
              <div>
                <h2 className="ts-start-h2">Why 50¢ costs the most</h2>
                <p className="ts-start-sub">
                  Tiny&apos;s taker fee is parabolic: it peaks at 50¢ and shrinks near the edges.
                </p>
              </div>
              <div className="ts-seg-control" role="group" aria-label="Fee schedule">
                <button
                  type="button"
                  className={`ts-seg-btn ${feeBps === 350 ? "ts-seg-btn-active" : ""}`}
                  onClick={() => setFeeBps(350)}
                >
                  Crypto 3.5%
                </button>
                <button
                  type="button"
                  className={`ts-seg-btn ${feeBps === 250 ? "ts-seg-btn-active" : ""}`}
                  onClick={() => setFeeBps(250)}
                >
                  Sports 2.5%
                </button>
              </div>
            </div>

            <div className="ts-fee-svg-wrap">
              <svg viewBox="0 0 360 132" className="ts-fee-svg" role="img" aria-label="Parabolic fee curve">
                <line x1="20" x2="340" y1="108" y2="108" className="ts-mc-grid" />
                <path
                  d={
                    feeCurve.pts
                      .map((pt, i) => {
                        const x = 20 + ((pt.p - 1) / 98) * 320;
                        const y = 108 - (pt.feeCents / feeCurve.maxFee) * 82;
                        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(" ") + " L340,108 L20,108 Z"
                  }
                  className="ts-fee-area"
                />
                <path
                  d={feeCurve.pts
                    .map((pt, i) => {
                      const x = 20 + ((pt.p - 1) / 98) * 320;
                      const y = 108 - (pt.feeCents / feeCurve.maxFee) * 82;
                      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(" ")}
                  fill="none"
                  className="ts-fee-line"
                />
                {(() => {
                  const x = 20 + ((feePriceCents - 1) / 98) * 320;
                  const y = 108 - (feeCurve.curFeeCents / feeCurve.maxFee) * 82;
                  return (
                    <>
                      <line x1={x} x2={x} y1={y} y2={108} className="ts-mc-scrub" />
                      <circle cx={x} cy={y} r={5} className="ts-mc-dot" />
                    </>
                  );
                })()}
                <text x="20" y="125" className="ts-mc-axis mono">
                  1¢
                </text>
                <text x="180" y="125" textAnchor="middle" className="ts-mc-axis mono">
                  50¢ (peak)
                </text>
                <text x="340" y="125" textAnchor="end" className="ts-mc-axis mono">
                  99¢
                </text>
              </svg>
            </div>

            <div className="ts-slider-field">
              <div className="ts-slider-top">
                <label htmlFor="fee-price-slider" className="ts-slider-label">
                  Share price
                </label>
                <span className="ts-slider-val mono">{feePriceCents}¢</span>
              </div>
              <input
                id="fee-price-slider"
                type="range"
                min={2}
                max={98}
                step={1}
                value={feePriceCents}
                onChange={(e) => setFeePriceCents(Number(e.target.value))}
                className="ts-range"
              />
            </div>

            <div className="ts-mc-stats">
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Taker fee / share</span>
                <strong className="ts-mc-stat-v mono">{feeCurve.curFeeCents.toFixed(2)}¢</strong>
              </div>
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Fee on $20</span>
                <strong className="ts-mc-stat-v mono">{fmtUsd(feeCurve.feeOn20, 2)}</strong>
              </div>
              <div className="ts-mc-stat">
                <span className="ts-mc-stat-k">Win payout</span>
                <strong className="ts-mc-stat-v mono">{feeCurve.mult.toFixed(2)}x</strong>
              </div>
            </div>
          </section>
        </ScrollReveal>

        <ScrollReveal delayMs={140}>
          <ArtPlate variant="grain" className="ts-grain-card" intensity={0.6}>
            <div className="ts-grain-head">
              <h2 className="ts-grain-title">Bots vs Discipline on $20</h2>
              <div className="ts-grain-tabs" role="group" aria-label="Compare trading approaches">
                {(Object.keys(STRATEGY_MODES) as StrategyKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`ts-grain-tab ${strategyTab === key ? "ts-grain-tab-active" : ""}`}
                    onClick={() => setStrategyTab(key)}
                  >
                    {STRATEGY_MODES[key].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ts-grain-body">
              <div className="ts-grain-verdict-row">
                <span className={`ts-verdict-pill ts-verdict-${activeStrategy.tone}`}>
                  {activeStrategy.verdict}
                </span>
                <span className="ts-grain-drag mono">{activeStrategy.dragNote}</span>
              </div>

              <p className="ts-grain-summary">{activeStrategy.summary}</p>

              <ul className="ts-grain-rules">
                {activeStrategy.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="ts-grain-proof-row mono">
              <button
                type="button"
                className="ts-grain-proof-btn"
                onClick={() => onJumpToTab?.("onchain")}
              >
                {snapshot.onchain.solvent ? "100% 1:1 Backed" : "Vault Check"} ↗
              </button>
              <button
                type="button"
                className="ts-grain-proof-btn"
                onClick={() => onJumpToTab?.("settlements")}
              >
                {snapshot.totals.verifiedSettlements}/{snapshot.totals.totalSettlements} Oracle
                Verified ↗
              </button>
            </div>
          </ArtPlate>
        </ScrollReveal>
      </div>
    </div>
  );
}
