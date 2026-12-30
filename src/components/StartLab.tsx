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
  riskPct: 10 | 20 | 35;
}

const SCENARIO_PRESETS: ScenarioPreset[] = [
  { id: "discord", label: "$15 → $5/d", capital: 15, dailyGoal: 5, winRate: 52, riskPct: 20 },
  { id: "steady", label: "$50 → $2/d", capital: 50, dailyGoal: 2, winRate: 54, riskPct: 10 },
  { id: "active", label: "$200 → $8/d", capital: 200, dailyGoal: 8, winRate: 55, riskPct: 10 },
  { id: "sized", label: "$500 → $15/d", capital: 500, dailyGoal: 15, winRate: 56, riskPct: 10 },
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
    label: "2m Bot",
    verdict: "Bleeds to fees",
    tone: "alert",
    dragNote: "~1.9¢–3.5¢ drag / trade",
    summary:
      "30 rapid market orders a day on 2m rounds bleed $4–$8/day in spread & fees. Without genuine alpha, a bot just loses faster.",
    rules: [
      "No plug-and-play agent beats a 3.5% taker fee on coin-flip rounds.",
      "Anyone selling a guaranteed '$5/day bot' is selling hope, not edge.",
    ],
  },
  sports: {
    label: "Sports",
    verdict: "Exit-trap risk",
    tone: "warn",
    dragNote: "4¢–14¢ live spreads",
    summary:
      "Pre-game sports books are tight (1¢–3¢), but live in-play quotes can widen or drop to 0 bids during scoring runs — trapping exits.",
    rules: [
      "Check resting depth before entering; never assume instant mid-game exit.",
      "Size every live sports entry assuming you may hold to final whistle.",
    ],
  },
  limit: {
    label: "Limit",
    verdict: "Best odds on $20",
    tone: "ok",
    dragNote: "$0 taker fee · no spread cross",
    summary:
      "Resting limit orders on 15m/1h or pre-game books cuts taker fees to $0, dropping your break-even win rate from ~53% to ~49%.",
    rules: [
      "Risk 10%–15% per trade ($2–$3 on $20) so a cold streak never wipes you.",
      "Take 1–3 clean spots a day instead of forcing trades to hit a quota.",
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
  sideLabel: string;
  stakeUsd: number;
  shares: number;
  entryCents: number;
  feeUsd: number;
}

export function StartLab({ snapshot, nowMs, onJumpToTab }: StartLabProps) {
  // ── Module 1: Target Reality Check ──────────────────────────────────────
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

  const [paperBalance, setPaperBalance] = useState(20);
  const [paperTrades, setPaperTrades] = useState(0);
  const [paperPos, setPaperPos] = useState<PaperPosition | null>(null);
  const [lastOutcomeMsg, setLastOutcomeMsg] = useState<string | null>(null);

  // ── Module 3: Fee Parabola + Bots vs Discipline ────────────────────────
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

  const liveMedianSpread = useMemo(() => {
    const raw = snapshot.totals.medianSpreadCents;
    if (raw === null || !Number.isFinite(raw)) return 2.0;
    return Math.max(0.5, Math.min(8.0, raw));
  }, [snapshot.totals.medianSpreadCents]);

  const simAnalytics = useMemo(() => {
    const dailyPct = (dailyGoal / Math.max(1, capital)) * 100;
    const compounded30 = capital * Math.pow(1 + dailyGoal / Math.max(1, capital), 30);

    const halfSpreadUsd = orderMode === "market" ? liveMedianSpread / 200 : 0;
    const entryPriceUsd = Math.min(0.95, 0.5 + halfSpreadUsd);
    const entryPpm = Math.round(entryPriceUsd * 1_000_000);
    const feePerShareUsd =
      orderMode === "market"
        ? Number(calcTakerFeeMicros(1_000_000n, entryPpm, 350, 1)) / 1_000_000
        : 0;
    const allInPriceUsd = entryPriceUsd + feePerShareUsd;
    const breakEvenWinRate = allInPriceUsd * 100;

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
      totalDragSum += pathDrag;
      paths.push(series);
    }

    const medianSeries: number[] = [];
    const aliveSeries: number[] = [];

    for (let d = 0; d <= days; d++) {
      const vals = paths.map((s) => s[d]).sort((a, b) => a - b);
      const med = (vals[Math.floor(numPaths / 2) - 1] + vals[Math.floor(numPaths / 2)]) / 2;
      medianSeries.push(med);
      aliveSeries.push(Math.round((vals.filter((v) => v >= 1).length / numPaths) * 100));
    }

    const p90End = paths.map((s) => s[days]).sort((a, b) => a - b)[Math.floor(numPaths * 0.9)];
    const yMax = Math.max(capital * 2.4, p90End * 1.18, 12);

    let verdictTag = "Survivable";
    let verdictTone: "ok" | "warn" | "alert" = "ok";
    let verdictCopy =
      "Realistic pace — limit orders keep your edge intact instead of bleeding it to spread and fees.";
    let artIntensity = 0.25;

    if (dailyPct >= 20) {
      verdictTag = "Not realistic";
      verdictTone = "alert";
      verdictCopy = `+${dailyPct.toFixed(0)}%/day compounds $${capital} into ${fmtCompounded(compounded30)} in 30 days. No bot or trader sustains this without risking a full wipeout.`;
      artIntensity = 0.95;
    } else if (dailyPct >= 7) {
      verdictTag = "High blowup risk";
      verdictTone = "warn";
      verdictCopy = `+${dailyPct.toFixed(1)}%/day demands oversized bets. On Tiny's ${liveMedianSpread.toFixed(1)}¢ median spread + 3.5% fee, one cold streak wipes a week of gains.`;
      artIntensity = 0.65;
    } else if (winRate < breakEvenWinRate) {
      verdictTag = "Below break-even";
      verdictTone = "warn";
      verdictCopy = `${winRate}% sits below the ${breakEvenWinRate.toFixed(1)}% break-even bar. Flip to Limit orders to remove taker fees immediately.`;
      artIntensity = 0.5;
    }

    return {
      dailyPct,
      compounded30,
      breakEvenWinRate,
      paths,
      medianSeries,
      aliveSeries,
      yMax,
      bustPct: Math.round((bustCount / numPaths) * 100),
      medianEnd: medianSeries[days],
      avgDragUsd: totalDragSum / numPaths,
      verdictTag,
      verdictTone,
      verdictCopy,
      artIntensity,
    };
  }, [capital, dailyGoal, winRate, orderMode, riskPct, simSeed, liveMedianSpread]);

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

    const passivePpm =
      sandboxSide === "yes"
        ? (selectedMarket.bestBidPpm ?? selectedMarket.midPpm ?? 500_000)
        : selectedMarket.bestAskPpm !== null
          ? 1_000_000 - selectedMarket.bestAskPpm
          : selectedMarket.midPpm !== null
            ? 1_000_000 - selectedMarket.midPpm
            : 500_000;

    const clampedPassivePpm = Math.max(10_000, Math.min(990_000, passivePpm));
    const limitShares = sandboxStake / (clampedPassivePpm / 1_000_000);

    const activeShares = sandboxOrderMode === "market" ? marketSim.filledShares : limitShares;
    const activeCost = sandboxOrderMode === "market" ? marketSim.totalCostUsd : sandboxStake;
    const activeEntryCents =
      sandboxOrderMode === "market" ? marketSim.effectivePriceCents : clampedPassivePpm / 10_000;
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
    let safetyLine = `Clean book · ${selectedMarket.spreadCents?.toFixed(1)}¢ spread · ${fmtCompactUsd(totalDepth)} depth`;

    if (isEmpty) {
      safetyTone = "alert";
      safetyLine = "Quotes pulled (0/0) · no live bids or asks right now";
    } else if (isWide) {
      safetyTone = "warn";
      safetyLine = `Wide/thin · ${selectedMarket.spreadCents?.toFixed(1)}¢ spread · ${fmtCompactUsd(totalDepth)} depth — use Limit`;
    }

    const yesProbPct =
      selectedMarket.midPpm !== null ? Math.round(selectedMarket.midPpm / 10_000) : 50;

    return {
      activeShares,
      activeCost,
      activeEntryCents,
      activeFeeUsd,
      payoutIfWin,
      netProfitIfWin,
      mult,
      extraSharesLimit,
      isEmpty,
      safetyTone,
      safetyLine,
      yesProbPct,
      noProbPct: 100 - yesProbPct,
    };
  }, [selectedMarket, sandboxSide, sandboxStake, sandboxOrderMode]);

  const feeCurve = useMemo(() => {
    const pts: Array<{ p: number; feeCents: number }> = [];
    let maxFee = 0.001;
    for (let p = 1; p <= 99; p++) {
      const feeCents =
        (Number(calcTakerFeeMicros(1_000_000n, p * 10_000, feeBps, 1)) / 1_000_000) * 100;
      if (feeCents > maxFee) maxFee = feeCents;
      pts.push({ p, feeCents });
    }
    const curFeePerShareUsd =
      Number(calcTakerFeeMicros(1_000_000n, feePriceCents * 10_000, feeBps, 1)) / 1_000_000;
    const sharesOn20 = 20 / (feePriceCents / 100 + curFeePerShareUsd);
    return {
      pts,
      maxFee,
      curFeeCents: curFeePerShareUsd * 100,
      feeOn20: sharesOn20 * curFeePerShareUsd,
      mult: 100 / feePriceCents,
    };
  }, [feePriceCents, feeBps]);

  function handleCopyStartLink() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText("https://tinyscope.vercel.app/start").then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      });
    }
  }

  function handleChartPointer(clientX: number) {
    const svg = chartSvgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * 560;
    const frac = Math.max(0, Math.min(1, (relX - 34) / (560 - 34 - 12)));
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
      setLastOutcomeMsg("Wallet below $1 — tap Reset to reload $20.");
      return;
    }
    const scale = effectiveStake / sandboxStake;
    setPaperBalance((b) => Math.max(0, b - effectiveStake));
    setPaperPos({
      sideLabel: sandboxSide === "yes" ? selectedMarket.yesLabel : selectedMarket.noLabel,
      stakeUsd: effectiveStake,
      shares: sandboxCalc.activeShares * scale,
      entryCents: sandboxCalc.activeEntryCents ?? 50,
      feeUsd: sandboxCalc.activeFeeUsd * scale,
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
        ? `Won ${fmtUsd(payout)} (${pnl >= 0 ? "+" : ""}${fmtUsd(pnl)} net)`
        : result === "tie"
          ? `50/50 Tie · returned ${fmtUsd(payout)}`
          : `Lost -${fmtUsd(paperPos.stakeUsd)} (max loss)`,
    );
    setPaperPos(null);
    setSandboxPulse((n) => n + 1);
  }

  const activeDay = hoverDay ?? 30;
  const chartW = 560;
  const chartH = 200;
  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const xForDay = (d: number) => padL + (d / 30) * plotW;
  const yForVal = (v: number) =>
    padT + plotH - Math.min(1, Math.max(0, v / simAnalytics.yMax)) * plotH;

  const activeStrategy = STRATEGY_MODES[strategyTab];

  return (
    <div className="ts-start-stack">
      {/* ── HERO: Clean Cobalt Petals Plate ─────────────────────────────── */}
      <div className="ts-mount-hero">
        <ArtPlate variant="petals" className="ts-start-hero" intensity={0.7}>
          <div className="ts-start-hero-top">
            <span className="ts-media-eyebrow mono">START</span>
            <button
              id="copy-start-link-btn"
              type="button"
              className="ts-media-refresh-btn"
              onClick={handleCopyStartLink}
            >
              {copiedLink ? "Copied ✓" : "Share"}
            </button>
          </div>

          <div className="ts-start-hero-bottom">
            <h1 className="ts-media-title">Before your first $20.</h1>
            <p className="ts-media-desc">
              Test daily profit targets, live Tiny orderbooks, and real fee drag with $0 at risk.
            </p>
          </div>
        </ArtPlate>
      </div>

      {/* ── MODULE 1: Target Reality Check (Flat Card + Full-Bleed Asterisk Verdict) */}
      <section
        id="target-reality-lab"
        className="ts-card ts-lab-card ts-mount-reveal"
        style={{ "--enter-delay": "180ms" } as React.CSSProperties}
      >
        <div className="ts-lab-head">
          <h2 className="ts-start-h2">Target reality check</h2>
          <div className="ts-preset-grid" role="group" aria-label="Target presets">
            {SCENARIO_PRESETS.map((p) => {
              const active = capital === p.capital && dailyGoal === p.dailyGoal;
              return (
                <button
                  key={p.id}
                  id={`preset-${p.id}`}
                  type="button"
                  className={`ts-preset-btn mono ${active ? "ts-preset-btn-active" : ""}`}
                  onClick={() => {
                    setCapital(p.capital);
                    setDailyGoal(p.dailyGoal);
                    setWinRate(p.winRate);
                    setRiskPct(p.riskPct);
                    setHoverDay(null);
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ts-lab-split">
          {/* Left: Sliders & Full-Width Aligned Segmented Controls */}
          <div className="ts-lab-pane">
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
                  Win rate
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

            <div className="ts-lab-toggles">
              <div className="ts-control-group">
                <span className="ts-slider-label">Execution</span>
                <div className="ts-seg-grid ts-seg-2" role="group" aria-label="Order execution">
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
                <span className="ts-slider-label">Risk per trade</span>
                <div className="ts-seg-grid ts-seg-3" role="group" aria-label="Risk per trade">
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
          </div>

          {/* Right: Flat Monte Carlo Canvas + Aligned Hairline Strip */}
          <div className="ts-lab-pane ts-lab-pane-div">
            <div className="ts-mc-head">
              <div>
                <span className="ts-mc-title">30-day simulation · 24 paths</span>
                <span className="ts-mc-sub mono">
                  Day {activeDay} · Med {fmtUsd(simAnalytics.medianSeries[activeDay], 2)} ·{" "}
                  {simAnalytics.aliveSeries[activeDay]}% alive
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
              {[0, 0.5, 1].map((frac) => {
                const y = padT + plotH * (1 - frac);
                const val = simAnalytics.yMax * frac;
                return (
                  <g key={frac}>
                    <line x1={padL} x2={chartW - padR} y1={y} y2={y} className="ts-mc-grid" />
                    <text x={padL - 6} y={y + 3.5} textAnchor="end" className="ts-mc-axis mono">
                      ${val >= 100 ? Math.round(val) : val.toFixed(0)}
                    </text>
                  </g>
                );
              })}

              <line
                x1={padL}
                x2={chartW - padR}
                y1={yForVal(capital)}
                y2={yForVal(capital)}
                className="ts-mc-start-line"
              />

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

              <polyline
                points={simAnalytics.medianSeries
                  .map((v, d) => `${xForDay(d).toFixed(1)},${yForVal(v).toFixed(1)}`)
                  .join(" ")}
                fill="none"
                className="ts-mc-median"
              />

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

              {[0, 10, 20, 30].map((d) => (
                <text
                  key={d}
                  x={xForDay(d)}
                  y={chartH - 5}
                  textAnchor={d === 0 ? "start" : d === 30 ? "end" : "middle"}
                  className="ts-mc-axis mono"
                >
                  {d === 0 ? "Start" : `Day ${d}`}
                </text>
              ))}
            </svg>

            <div className="ts-flat-strip ts-strip-3">
              <div className="ts-flat-cell">
                <span className="ts-flat-k">Bust risk</span>
                <strong
                  className={`ts-flat-v mono ${
                    simAnalytics.bustPct >= 40 ? "ts-neg" : simAnalytics.bustPct <= 10 ? "ts-pos" : ""
                  }`}
                >
                  {simAnalytics.bustPct}%
                </strong>
              </div>
              <div className="ts-flat-cell">
                <span className="ts-flat-k">Day 30 med.</span>
                <strong
                  className={`ts-flat-v mono ${
                    simAnalytics.medianEnd >= capital ? "ts-pos" : "ts-neg"
                  }`}
                >
                  {fmtUsd(simAnalytics.medianEnd, 2)}
                </strong>
              </div>
              <div className="ts-flat-cell">
                <span className="ts-flat-k">Fee drag</span>
                <strong className="ts-flat-v mono">
                  {orderMode === "market" ? fmtUsd(simAnalytics.avgDragUsd, 2) : "$0.00"}
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Bleed Animated Asterisk Verdict Anchor */}
        <ArtPlate
          variant="asterisk"
          className="ts-verdict-band"
          intensity={simAnalytics.artIntensity}
        >
          <div className="ts-verdict-band-grid">
            <div className="ts-verdict-band-copy">
              <span className={`ts-verdict-pill ts-verdict-${simAnalytics.verdictTone}`}>
                {simAnalytics.verdictTag}
              </span>
              <p className="ts-verdict-copy">{simAnalytics.verdictCopy}</p>
            </div>

            <div className="ts-verdict-band-nums">
              <div>
                <span className="ts-verdict-k">Daily</span>
                <strong className="ts-verdict-v mono">+{simAnalytics.dailyPct.toFixed(1)}%</strong>
              </div>
              <div>
                <span className="ts-verdict-k">30d compound</span>
                <strong className="ts-verdict-v mono">
                  {fmtCompounded(simAnalytics.compounded30)}
                </strong>
              </div>
              <div>
                <span className="ts-verdict-k">Break-even</span>
                <strong className="ts-verdict-v mono">
                  {simAnalytics.breakEvenWinRate.toFixed(1)}%
                </strong>
              </div>
            </div>
          </div>
        </ArtPlate>
      </section>

      {/* ── MODULE 2: Live First-Trade Sandbox (Full-Bleed Halftone Header + Flat Split) */}
      <ScrollReveal delayMs={40}>
        <section id="live-trade-sandbox" className="ts-card ts-lab-card">
          <ArtPlate
            variant="halftone"
            className="ts-sandbox-band"
            intensity={0.55}
            pulseKey={sandboxPulse}
          >
            <div className="ts-sandbox-band-row">
              <h2 className="ts-sandbox-title">Live trade sandbox</h2>
              <div className="ts-paper-wallet mono">
                <span className="ts-paper-label">Wallet</span>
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

          <div className="ts-sandbox-bar">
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
            <div className="ts-lab-split">
              {/* Left: Order ticket */}
              <div className="ts-lab-pane">
                <div className="ts-sandbox-mkt-info">
                  <div className="ts-sandbox-mkt-title">{selectedMarket.title}</div>
                  <div className="ts-sandbox-mkt-meta mono">
                    {selectedMarket.feeRateBps !== null
                      ? `${(selectedMarket.feeRateBps / 100).toFixed(1)}% fee`
                      : "0% fee"}
                    {selectedMarket.plannedTradingEnd
                      ? ` · closes ${fmtRelTime(selectedMarket.plannedTradingEnd, nowMs)}`
                      : ""}
                    {selectedMarket.openPrice ? ` · strike ${selectedMarket.openPrice}` : ""}
                  </div>
                </div>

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

                <div className="ts-slider-field">
                  <div className="ts-slider-top">
                    <label htmlFor="sandbox-stake-slider" className="ts-slider-label">
                      Stake · <span className="mono">{fmtUsd(sandboxStake, 0)}</span>
                    </label>
                    <div className="ts-stake-grid">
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

                <div className="ts-control-group">
                  <span className="ts-slider-label">Execution</span>
                  <div className="ts-seg-grid ts-seg-2" role="group" aria-label="Sandbox execution">
                    <button
                      id="sandbox-mode-market"
                      type="button"
                      className={`ts-seg-btn ${sandboxOrderMode === "market" ? "ts-seg-btn-active" : ""}`}
                      onClick={() => {
                        setSandboxOrderMode("market");
                        setSandboxPulse((n) => n + 1);
                      }}
                    >
                      Market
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
                      Limit ($0 fee)
                    </button>
                  </div>
                </div>

                <div className={`ts-safety-inline ts-safety-${sandboxCalc.safetyTone}`}>
                  <span className="ts-safety-dot" aria-hidden="true" />
                  <span>{sandboxCalc.safetyLine}</span>
                </div>
              </div>

              {/* Right: Flat Outcome Strip, Breakdown & Aligned CTA Grid */}
              <div className="ts-lab-pane ts-lab-pane-div ts-lab-pane-between">
                <div className="ts-lab-pane-top">
                  <div className="ts-flat-strip ts-strip-2 ts-strip-top-none">
                    <div className="ts-flat-cell">
                      <span className="ts-flat-k">If right</span>
                      <strong className="ts-outcome-big ts-pos mono">
                        {sandboxCalc.activeShares > 0 ? fmtUsd(sandboxCalc.payoutIfWin, 2) : "—"}
                      </strong>
                      <span className="ts-flat-sub mono">
                        {sandboxCalc.activeShares > 0
                          ? `+${fmtUsd(sandboxCalc.netProfitIfWin, 2)} (${sandboxCalc.mult.toFixed(2)}x)`
                          : "No liquidity"}
                      </span>
                    </div>
                    <div className="ts-flat-cell">
                      <span className="ts-flat-k">If wrong</span>
                      <strong className="ts-outcome-big ts-neg mono">
                        -{fmtUsd(sandboxCalc.activeCost || sandboxStake, 2)}
                      </strong>
                      <span className="ts-flat-sub">Max loss · no liquidation</span>
                    </div>
                  </div>

                  <div className="ts-eq-list">
                    <div className="ts-eq-row">
                      <span>All-in entry</span>
                      <strong className="mono">
                        {sandboxCalc.activeEntryCents !== null
                          ? `${sandboxCalc.activeEntryCents.toFixed(1)}¢ / share`
                          : "—"}
                      </strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>Shares</span>
                      <strong className="mono">{sandboxCalc.activeShares.toFixed(2)}</strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>Fee</span>
                      <strong className="mono">
                        {sandboxOrderMode === "limit" ? "$0.00" : fmtUsd(sandboxCalc.activeFeeUsd, 3)}
                      </strong>
                    </div>
                    {sandboxCalc.extraSharesLimit > 0.05 ? (
                      <div className="ts-eq-row">
                        <span>Limit savings</span>
                        <strong className="mono ts-pos">
                          +{sandboxCalc.extraSharesLimit.toFixed(2)} sh (+
                          {fmtUsd(sandboxCalc.extraSharesLimit, 2)})
                        </strong>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="ts-lab-pane-foot">
                  {paperPos ? (
                    <div className="ts-paper-resolve-wrap">
                      <div className="ts-paper-active-top mono">
                        Open: <strong>{paperPos.sideLabel}</strong> · {paperPos.shares.toFixed(1)} sh
                        @ {paperPos.entryCents.toFixed(1)}¢
                      </div>
                      <div className="ts-paper-actions">
                        <button
                          type="button"
                          className="ts-paper-btn ts-paper-btn-win"
                          onClick={() => resolvePaperTrade("win")}
                        >
                          Win
                        </button>
                        <button
                          type="button"
                          className="ts-paper-btn ts-paper-btn-tie"
                          onClick={() => resolvePaperTrade("tie")}
                        >
                          Tie (50/50)
                        </button>
                        <button
                          type="button"
                          className="ts-paper-btn ts-paper-btn-loss"
                          onClick={() => resolvePaperTrade("loss")}
                        >
                          Loss
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="ts-cta-grid">
                      <button
                        id="place-paper-trade-btn"
                        type="button"
                        className="ts-cta-primary"
                        disabled={sandboxCalc.isEmpty && sandboxOrderMode === "market"}
                        onClick={placePaperTrade}
                      >
                        Paper fill (${Math.min(sandboxStake, paperBalance).toFixed(0)})
                      </button>
                      <a
                        href="https://app.tiny.xyz"
                        target="_blank"
                        rel="noreferrer"
                        className="ts-cta-secondary"
                      >
                        Open Tiny ↗
                      </a>
                    </div>
                  )}

                  {lastOutcomeMsg ? <div className="ts-paper-note mono">{lastOutcomeMsg}</div> : null}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      </ScrollReveal>

      {/* ── MODULE 3: Fee Parabola + Animated Grain Bots vs Discipline ──── */}
      <div className="ts-start-two-col">
        <ScrollReveal delayMs={40}>
          <section className="ts-card ts-lab-card ts-fee-card">
            <div className="ts-lab-head ts-lab-head-inline">
              <h2 className="ts-start-h2">Fee curve</h2>
              <div className="ts-seg-grid ts-seg-2 ts-seg-compact" role="group" aria-label="Fee schedule">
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

            <div className="ts-fee-body">
              <svg viewBox="0 0 360 124" className="ts-fee-svg" role="img" aria-label="Parabolic fee curve">
                <line x1="18" x2="342" y1="100" y2="100" className="ts-mc-grid" />
                <path
                  d={
                    feeCurve.pts
                      .map((pt, i) => {
                        const x = 18 + ((pt.p - 1) / 98) * 324;
                        const y = 100 - (pt.feeCents / feeCurve.maxFee) * 78;
                        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(" ") + " L342,100 L18,100 Z"
                  }
                  className="ts-fee-area"
                />
                <path
                  d={feeCurve.pts
                    .map((pt, i) => {
                      const x = 18 + ((pt.p - 1) / 98) * 324;
                      const y = 100 - (pt.feeCents / feeCurve.maxFee) * 78;
                      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(" ")}
                  fill="none"
                  className="ts-fee-line"
                />
                {(() => {
                  const x = 18 + ((feePriceCents - 1) / 98) * 324;
                  const y = 100 - (feeCurve.curFeeCents / feeCurve.maxFee) * 78;
                  return (
                    <>
                      <line x1={x} x2={x} y1={y} y2={100} className="ts-mc-scrub" />
                      <circle cx={x} cy={y} r={5} className="ts-mc-dot" />
                    </>
                  );
                })()}
                <text x="18" y="117" className="ts-mc-axis mono">
                  1¢
                </text>
                <text x="180" y="117" textAnchor="middle" className="ts-mc-axis mono">
                  50¢ peak
                </text>
                <text x="342" y="117" textAnchor="end" className="ts-mc-axis mono">
                  99¢
                </text>
              </svg>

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

              <div className="ts-flat-strip ts-strip-3">
                <div className="ts-flat-cell">
                  <span className="ts-flat-k">Fee / share</span>
                  <strong className="ts-flat-v mono">{feeCurve.curFeeCents.toFixed(2)}¢</strong>
                </div>
                <div className="ts-flat-cell">
                  <span className="ts-flat-k">Fee on $20</span>
                  <strong className="ts-flat-v mono">{fmtUsd(feeCurve.feeOn20, 2)}</strong>
                </div>
                <div className="ts-flat-cell">
                  <span className="ts-flat-k">Win payout</span>
                  <strong className="ts-flat-v mono">{feeCurve.mult.toFixed(2)}x</strong>
                </div>
              </div>
            </div>
          </section>
        </ScrollReveal>

        <ScrollReveal delayMs={140}>
          <ArtPlate variant="grain" className="ts-grain-card" intensity={0.6}>
            <div className="ts-grain-head">
              <h2 className="ts-grain-title">Bots vs discipline</h2>
              <div className="ts-grain-seg" role="group" aria-label="Compare trading approaches">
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

            <div className="ts-grain-proof-grid mono">
              <button
                type="button"
                className="ts-grain-proof-btn"
                onClick={() => onJumpToTab?.("onchain")}
              >
                {snapshot.onchain.solvent ? "100% Backed" : "Vault Check"} ↗
              </button>
              <button
                type="button"
                className="ts-grain-proof-btn"
                onClick={() => onJumpToTab?.("settlements")}
              >
                {snapshot.totals.verifiedSettlements}/{snapshot.totals.totalSettlements} Verified ↗
              </button>
            </div>
          </ArtPlate>
        </ScrollReveal>
      </div>
    </div>
  );
}
