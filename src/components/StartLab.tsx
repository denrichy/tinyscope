"use client";

import { useMemo, useState } from "react";
import { simulateMarketBuy } from "@/lib/tiny-math";
import type { MarketRow, TinyScopeSnapshot } from "@/lib/types";
import { ArtPlate } from "./ArtPlate";
import { ScrollReveal } from "./Reveal";
import { fmtRelTime, fmtUsd } from "./Formatters";

interface StartLabProps {
  snapshot: TinyScopeSnapshot;
  nowMs: number;
  onJumpToTab?: (tab: "liquidity" | "settlements" | "onchain") => void;
}

type OrderMode = "market" | "limit";
type TrapKey = "bots" | "sizing" | "sports";

interface PriceExample {
  cents: 25 | 50 | 75;
  label: string;
  oddsLabel: string;
  note: string;
}

const PRICE_EXAMPLES: PriceExample[] = [
  {
    cents: 25,
    label: "25¢ Underdog",
    oddsLabel: "25% implied chance",
    note: "Cheaper shares pay 4x if you're right — one win covers three losses, though you'll lose more often.",
  },
  {
    cents: 50,
    label: "50¢ Coin-flip",
    oddsLabel: "50% implied chance",
    note: "You double your money when you're right. To profit over time, you need to win more than half your bets.",
  },
  {
    cents: 75,
    label: "75¢ Favorite",
    oddsLabel: "75% implied chance",
    note: "Wins more often, but the payout is smaller — one loss wipes out three wins, so never go all-in on a 'sure thing.'",
  },
];

const BUDGET_CHOICES = [15, 20, 50, 100] as const;
const GOAL_CHOICES = [1, 2, 5, 10] as const;
const DEMO_STAKES = [5, 10, 20, 50] as const;
const SANDBOX_STAKES = [5, 10, 15, 20] as const;

const BEGINNER_TRAPS: Record<
  TrapKey,
  {
    tabLabel: string;
    badge: string;
    tone: "alert" | "warn";
    body: string;
    rules: [string, string];
    badLabel: string;
    badValue: string;
    badNote: string;
    goodLabel: string;
    goodValue: string;
    goodNote: string;
  }
> = {
  bots: {
    tabLabel: "1. Chasing bots",
    badge: "Fee trap",
    tone: "alert",
    body: "Clicking 'Buy instantly' on 2-minute crypto rounds costs up to 3.5% in fees plus spread every single time. A bot trading 30 times a day doesn't create edge — it just pays fees 30 times faster.",
    rules: [
      "Skip anyone selling a '$5/day Tiny bot' — no plug-and-play bot beats coin-flip fees.",
      "Trade calmer 15m or 1h markets and use 'Set my price' (Limit) to pay $0 in fees.",
    ],
    badLabel: "20 instant $5 bets",
    badValue: "~$3.50 in fees",
    badNote: "Paid before you even win or lose",
    goodLabel: "20 limit orders",
    goodValue: "$0.00 in fees",
    goodNote: "Keep 100% of every winning call",
  },
  sizing: {
    tabLabel: "2. Betting too big",
    badge: "Sizing trap",
    tone: "warn",
    body: "Even sharp traders lose 3 or 4 calls in a row. If you put $10 on one trade out of a $20 wallet, two unlucky minutes wipe you out before you even learn how prices move.",
    rules: [
      "Keep each trade around 10% of your balance ($2 on a $20 wallet).",
      "Never double your next bet to win back a loss — take a breather instead.",
    ],
    badLabel: "$10 bets on $20",
    badValue: "2 losses = $0",
    badNote: "Account gone in 10 minutes",
    goodLabel: "$2 bets on $20",
    goodValue: "10 real tries",
    goodNote: "Easy to survive a cold streak",
  },
  sports: {
    tabLabel: "3. Live sports",
    badge: "Exit trap",
    tone: "warn",
    body: "Before kickoff, Tiny's sports books usually have plenty of buyers and sellers. Once a game is live, market makers can pull their bids during big plays — leaving you unable to cash out early.",
    rules: [
      "Check the Markets tab for active Bid and Ask depth before you enter.",
      "Only put into a live match what you're comfortable holding to the final whistle.",
    ],
    badLabel: "Mid-game swing",
    badValue: "Can hit 0 bids",
    badNote: "You may have to wait for final score",
    goodLabel: "Pre-game entry",
    goodValue: "1¢–3¢ spread",
    goodNote: "Cleaner entry & far easier exit",
  },
};

function fmtCompoundedShort(n: number): string {
  if (!Number.isFinite(n) || n >= 1e9) return "$1B+";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `$${(n / 1e3).toFixed(0)}k`;
  if (n >= 1e3) return `$${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toFixed(0)}`;
}

interface PracticeBet {
  sideLabel: string;
  stakeUsd: number;
  shares: number;
  entryCents: number;
}

export function StartLab({ snapshot, nowMs, onJumpToTab }: StartLabProps) {
  const [copiedLink, setCopiedLink] = useState(false);

  // ── Step 01: How a trade works ─────────────────────────────────────────
  const [demoPriceCents, setDemoPriceCents] = useState<25 | 50 | 75>(50);
  const [demoStake, setDemoStake] = useState<number>(10);

  // ── Step 02: Is my daily goal realistic? ───────────────────────────────
  const [budget, setBudget] = useState<number>(15);
  const [dailyGoal, setDailyGoal] = useState<number>(5);

  // ── Step 03: Try a risk-free live trade ────────────────────────────────
  const quickMarkets = useMemo(() => {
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
    pickBest((m) => m.category === "nba" || m.category === "nhl" || m.category === "nfl" || m.category === "oil");
    pickBest((m) => m.category === "crypto-2m");

    for (const m of quoted.sort(
      (a, b) =>
        (a.spreadCents ?? 99) - (b.spreadCents ?? 99) ||
        b.totalBidDepthUsd + b.totalAskDepthUsd - (a.totalBidDepthUsd + a.totalAskDepthUsd),
    )) {
      if (picks.length >= 3) break;
      if (!seen.has(m.onchainMarketId)) {
        picks.push(m);
        seen.add(m.onchainMarketId);
      }
    }

    if (picks.length === 0) {
      return snapshot.markets.slice(0, 3);
    }
    return picks;
  }, [snapshot.markets]);

  const [selectedMarketId, setSelectedMarketId] = useState<string>(
    () => quickMarkets[0]?.onchainMarketId ?? "",
  );
  const [sandboxSide, setSandboxSide] = useState<"yes" | "no">("yes");
  const [sandboxStake, setSandboxStake] = useState<number>(10);
  const [sandboxOrderMode, setSandboxOrderMode] = useState<OrderMode>("market");
  const [sandboxPulse, setSandboxPulse] = useState(0);

  const [practiceBalance, setPracticeBalance] = useState<number>(20);
  const [practiceCount, setPracticeCount] = useState<number>(0);
  const [openBet, setOpenBet] = useState<PracticeBet | null>(null);
  const [practiceResultMsg, setPracticeResultMsg] = useState<string | null>(null);

  // ── Step 04: 3 beginner traps ──────────────────────────────────────────
  const [activeTrap, setActiveTrap] = useState<TrapKey>("bots");

  // ── Derived calculations for Step 01 ───────────────────────────────────
  const demoInfo = PRICE_EXAMPLES.find((p) => p.cents === demoPriceCents) ?? PRICE_EXAMPLES[1];
  const demoShares = demoStake / (demoPriceCents / 100);
  const demoPayout = demoShares; // Each winning share pays $1.00
  const demoProfit = demoPayout - demoStake;
  const demoMult = demoPayout / demoStake;

  // ── Derived calculations for Step 02 ───────────────────────────────────
  const goalCheck = useMemo(() => {
    const dailyPct = (dailyGoal / budget) * 100;
    const compounded30 = budget * Math.pow(1 + dailyGoal / budget, 30);
    const safeBet = Math.max(1, Number((budget * 0.1).toFixed(2)));
    const winsNeeded = Math.max(1, Math.ceil(dailyGoal / safeBet));
    const realisticLow = Math.max(0.5, Number((budget * 0.03).toFixed(2)));
    const realisticHigh = Math.max(1, Number((budget * 0.08).toFixed(2)));
    // Bar width comparing user's daily % target to a 5% realistic ceiling
    const targetBarPct = Math.min(100, Math.max(12, (dailyPct / 35) * 100));
    const realisticBarPct = Math.min(100, (5 / 35) * 100);

    let badge = "Realistic pace";
    let tone: "ok" | "warn" | "alert" = "ok";
    let intensity = 0.28;
    let copy = `Aiming for +${dailyPct.toFixed(1)}%/day is reasonable. Keep bets around ${fmtUsd(safeBet, 2)}, use 'Set my price' ($0 fee), and take 1–2 clean spots a day.`;

    if (dailyPct >= 20) {
      badge = "Almost guaranteed blowup";
      tone = "alert";
      intensity = 0.92;
      copy = `Asking ${fmtUsd(budget, 0)} to make ${fmtUsd(dailyGoal, 0)}/day means +${dailyPct.toFixed(0)}% every single day — trying to turn ${fmtUsd(budget, 0)} into ${fmtCompoundedShort(compounded30)} in 30 days. No trader or bot sustains that. Start with ${fmtUsd(safeBet, 2)} bets and learn first.`;
    } else if (dailyPct >= 8) {
      badge = "Very aggressive";
      tone = "warn";
      intensity = 0.62;
      copy = `+${dailyPct.toFixed(0)}%/day sounds small, but it means trying to double your money every week. One cold streak wipes days of gains. Drop the daily quota and only trade clean setups.`;
    }

    return {
      dailyPct,
      safeBet,
      winsNeeded,
      realisticLow,
      realisticHigh,
      targetBarPct,
      realisticBarPct,
      badge,
      tone,
      intensity,
      copy,
    };
  }, [budget, dailyGoal]);

  // ── Derived calculations for Step 03 ───────────────────────────────────
  const selectedMarket: MarketRow | null = useMemo(() => {
    return (
      quickMarkets.find((m) => m.onchainMarketId === selectedMarketId) ??
      quickMarkets[0] ??
      null
    );
  }, [quickMarkets, selectedMarketId]);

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
    const extraProfitLimit =
      marketSim.filledShares > 0 ? Math.max(0, limitShares - marketSim.filledShares) : 0;

    const totalDepth = selectedMarket.totalBidDepthUsd + selectedMarket.totalAskDepthUsd;
    const isEmpty = selectedMarket.bestBidPpm === null || selectedMarket.bestAskPpm === null;
    const isThin = (selectedMarket.spreadCents ?? 99) > 5 || totalDepth < 100;

    let safetyTone: "ok" | "warn" | "alert" = "ok";
    let safetyLine = "Healthy live market — easy to buy in and cash out right now.";
    if (isEmpty) {
      safetyTone = "alert";
      safetyLine = "No live buyers or sellers right now — skip this market.";
    } else if (isThin) {
      safetyTone = "warn";
      safetyLine = "Wide price gap right now — safer to use 'Set my price ($0 fee)'.";
    }

    const yesCents =
      selectedMarket.midPpm !== null ? Math.round(selectedMarket.midPpm / 10_000) : 50;

    return {
      activeShares,
      activeCost,
      activeEntryCents,
      activeFeeUsd,
      payoutIfWin,
      netProfitIfWin,
      extraProfitLimit,
      isEmpty,
      safetyTone,
      safetyLine,
      yesCents,
      noCents: 100 - yesCents,
    };
  }, [selectedMarket, sandboxSide, sandboxStake, sandboxOrderMode]);

  function handleCopyStartLink() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText("https://tinyscope.vercel.app/start").then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      });
    }
  }

  function handlePlacePracticeBet() {
    if (!selectedMarket || !sandboxCalc || sandboxCalc.activeShares <= 0) return;
    const stake = Math.min(sandboxStake, practiceBalance);
    if (stake < 1) {
      setPracticeResultMsg("Practice wallet is empty — tap Reset above for a fresh $20.");
      return;
    }
    const scale = stake / sandboxStake;
    setPracticeBalance((b) => Math.max(0, b - stake));
    setOpenBet({
      sideLabel: sandboxSide === "yes" ? selectedMarket.yesLabel : selectedMarket.noLabel,
      stakeUsd: stake,
      shares: sandboxCalc.activeShares * scale,
      entryCents: sandboxCalc.activeEntryCents ?? 50,
    });
    setPracticeResultMsg(null);
    setSandboxPulse((n) => n + 1);
  }

  function handleResolvePracticeBet(won: boolean) {
    if (!openBet) return;
    const payout = won ? openBet.shares : 0;
    const nextBalance = practiceBalance + payout;
    const net = payout - openBet.stakeUsd;
    setPracticeBalance(nextBalance);
    setPracticeCount((c) => c + 1);
    setPracticeResultMsg(
      won
        ? `You won ${fmtUsd(payout, 2)} (+${fmtUsd(net, 2)} profit). Practice wallet is now ${fmtUsd(nextBalance, 2)}.`
        : `You lost ${fmtUsd(openBet.stakeUsd, 2)} — never more. Practice wallet is now ${fmtUsd(nextBalance, 2)}.`,
    );
    setOpenBet(null);
    setSandboxPulse((n) => n + 1);
  }

  const trap = BEGINNER_TRAPS[activeTrap];

  return (
    <div className="ts-start-stack">
      {/* ── HERO: Cobalt Petals Artwork Plate ──────────────────────────── */}
      <div className="ts-mount-hero">
        <ArtPlate variant="petals" className="ts-start-hero" intensity={0.68}>
          <div className="ts-start-hero-top">
            <span className="ts-media-eyebrow mono">START HERE</span>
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
            <h1 className="ts-media-title">Learn Tiny in 60 seconds.</h1>
            <p className="ts-media-desc">
              No jargon. See how shares pay out, check your daily goal, and test a fake trade with
              real live prices.
            </p>
          </div>
        </ArtPlate>
      </div>

      {/* ── STEP 01: How a Tiny trade actually works ───────────────────── */}
      <section
        id="step-how-it-works"
        className="ts-card ts-lab-card ts-mount-reveal"
        style={{ "--enter-delay": "160ms" } as React.CSSProperties}
      >
        <div className="ts-lab-head">
          <div className="ts-step-heading">
            <span className="ts-step-num mono">01</span>
            <h2 className="ts-start-h2">How a trade works</h2>
          </div>

          <div
            className="ts-seg-grid ts-seg-3 ts-seg-compact"
            role="group"
            aria-label="Pick a share price example"
          >
            {PRICE_EXAMPLES.map((ex) => (
              <button
                key={ex.cents}
                id={`demo-price-${ex.cents}`}
                type="button"
                className={`ts-seg-btn ${demoPriceCents === ex.cents ? "ts-seg-btn-active" : ""}`}
                onClick={() => setDemoPriceCents(ex.cents)}
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        <div className="ts-lab-split">
          {/* Left: Plain-English rule + Stake buttons */}
          <div className="ts-lab-pane">
            <p className="ts-guide-lead">
              You pick <strong>Yes</strong> or <strong>No</strong> on a short event (like whether
              Bitcoin goes up in 15 minutes). Shares cost between <strong>1¢ and 99¢</strong> — and
              every winning share pays exactly <strong>$1.00</strong>.
            </p>

            <div className="ts-control-group">
              <span className="ts-slider-label">Tap a bet amount to see the math</span>
              <div className="ts-choice-grid" role="group" aria-label="Example bet amount">
                {DEMO_STAKES.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={`ts-choice-btn mono ${demoStake === amt ? "ts-choice-btn-active" : ""}`}
                    onClick={() => setDemoStake(amt)}
                  >
                    ${amt}
                  </button>
                ))}
              </div>
            </div>

            <div className="ts-eq-list">
              <div className="ts-eq-row">
                <span>Shares you buy at {demoPriceCents}¢</span>
                <strong className="mono">{demoShares.toFixed(1)} shares</strong>
              </div>
              <div className="ts-eq-row">
                <span>What {demoPriceCents}¢ means</span>
                <strong className="mono">{demoInfo.oddsLabel}</strong>
              </div>
              <div className="ts-eq-row">
                <span>Can you get liquidated?</span>
                <strong>No — max loss is your ${demoStake}</strong>
              </div>
            </div>
          </div>

          {/* Right: Big impossible-to-misread Win vs Lose outcome */}
          <div className="ts-lab-pane ts-lab-pane-div ts-lab-pane-between">
            <div className="ts-lab-pane-top">
              <div className="ts-flat-strip ts-strip-2 ts-strip-top-none">
                <div className="ts-flat-cell">
                  <span className="ts-flat-k">If you&apos;re right</span>
                  <strong className="ts-outcome-big ts-pos mono">{fmtUsd(demoPayout, 2)}</strong>
                  <span className="ts-flat-sub mono">
                    +{fmtUsd(demoProfit, 2)} profit ({demoMult.toFixed(2)}x)
                  </span>
                </div>
                <div className="ts-flat-cell">
                  <span className="ts-flat-k">If you&apos;re wrong</span>
                  <strong className="ts-outcome-big ts-neg mono">-{fmtUsd(demoStake, 2)}</strong>
                  <span className="ts-flat-sub">You never lose more than this</span>
                </div>
              </div>

              <div className="ts-guide-bar-block">
                <div className="ts-guide-bar-labels">
                  <span>Your ${demoStake} in</span>
                  <span className="mono ts-pos">
                    {fmtUsd(demoPayout, 2)} back if right
                  </span>
                </div>
                <div className="ts-guide-bar-track" aria-hidden="true">
                  <div
                    className="ts-guide-bar-stake"
                    style={{ width: `${Math.round((demoStake / demoPayout) * 100)}%` }}
                  />
                  <div className="ts-guide-bar-profit" />
                </div>
              </div>
            </div>

            <p className="ts-guide-note">{demoInfo.note}</p>
          </div>
        </div>
      </section>

      {/* ── STEP 02: Is my daily goal realistic? (Full-Bleed Asterisk Verdict) */}
      <ScrollReveal delayMs={40}>
        <section id="step-goal-check" className="ts-card ts-lab-card">
          <div className="ts-lab-head">
            <div className="ts-step-heading">
              <span className="ts-step-num mono">02</span>
              <h2 className="ts-start-h2">Is my daily goal realistic?</h2>
            </div>
            <span className="ts-step-caption">Tap your budget and target</span>
          </div>

          <div className="ts-lab-split">
            {/* Left: Just 2 clean tap pickers */}
            <div className="ts-lab-pane">
              <div className="ts-control-group">
                <span className="ts-slider-label">How much are you starting with?</span>
                <div className="ts-choice-grid" role="group" aria-label="Starting budget">
                  {BUDGET_CHOICES.map((amt) => (
                    <button
                      key={amt}
                      id={`budget-${amt}`}
                      type="button"
                      className={`ts-choice-btn mono ${budget === amt ? "ts-choice-btn-active" : ""}`}
                      onClick={() => setBudget(amt)}
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ts-control-group">
                <span className="ts-slider-label">How much do you want per day?</span>
                <div className="ts-choice-grid" role="group" aria-label="Daily profit goal">
                  {GOAL_CHOICES.map((amt) => (
                    <button
                      key={amt}
                      id={`goal-${amt}`}
                      type="button"
                      className={`ts-choice-btn mono ${dailyGoal === amt ? "ts-choice-btn-active" : ""}`}
                      onClick={() => setDailyGoal(amt)}
                    >
                      ${amt}/day
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right: Visual Reality Meter + 3 Plain-English Facts */}
            <div className="ts-lab-pane ts-lab-pane-div ts-lab-pane-between">
              <div className="ts-pace-compare">
                <div className="ts-pace-row">
                  <div className="ts-pace-top">
                    <span>Your goal (${budget} → +${dailyGoal}/day)</span>
                    <strong
                      className={`mono ${
                        goalCheck.tone === "alert"
                          ? "ts-neg"
                          : goalCheck.tone === "warn"
                            ? ""
                            : "ts-pos"
                      }`}
                    >
                      +{goalCheck.dailyPct.toFixed(0)}%/day
                    </strong>
                  </div>
                  <div className="ts-pace-track">
                    <div
                      className={`ts-pace-fill ts-pace-fill-${goalCheck.tone}`}
                      style={{ width: `${goalCheck.targetBarPct}%` }}
                    />
                  </div>
                </div>

                <div className="ts-pace-row">
                  <div className="ts-pace-top">
                    <span>Steady small-account pace</span>
                    <strong className="mono ts-pos">~3%–5%/day</strong>
                  </div>
                  <div className="ts-pace-track">
                    <div
                      className="ts-pace-fill ts-pace-fill-ok"
                      style={{ width: `${goalCheck.realisticBarPct}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="ts-eq-list">
                <div className="ts-eq-row">
                  <span>Safe bet size (10% of ${budget})</span>
                  <strong className="mono">{fmtUsd(goalCheck.safeBet, 2)} / bet</strong>
                </div>
                <div className="ts-eq-row">
                  <span>Straight wins needed on safe bets</span>
                  <strong className="mono">{goalCheck.winsNeeded} wins in a row</strong>
                </div>
                <div className="ts-eq-row">
                  <span>Realistic daily target on ${budget}</span>
                  <strong className="mono ts-pos">
                    {fmtUsd(goalCheck.realisticLow, 2)} – {fmtUsd(goalCheck.realisticHigh, 2)}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Full-Bleed Animated Asterisk Verdict Band */}
          <ArtPlate
            variant="asterisk"
            className="ts-verdict-band"
            intensity={goalCheck.intensity}
          >
            <div className="ts-verdict-band-grid">
              <div className="ts-verdict-band-copy">
                <span className={`ts-verdict-pill ts-verdict-${goalCheck.tone}`}>
                  {goalCheck.badge}
                </span>
                <p className="ts-verdict-copy">{goalCheck.copy}</p>
              </div>

              <div className="ts-verdict-band-nums ts-verdict-2">
                <div>
                  <span className="ts-verdict-k">Daily growth needed</span>
                  <strong className="ts-verdict-v mono">+{goalCheck.dailyPct.toFixed(0)}%</strong>
                </div>
                <div>
                  <span className="ts-verdict-k">Safe bet size</span>
                  <strong className="ts-verdict-v mono">{fmtUsd(goalCheck.safeBet, 2)}</strong>
                </div>
              </div>
            </div>
          </ArtPlate>
        </section>
      </ScrollReveal>

      {/* ── STEP 03: Try 1 fake trade with live Tiny prices ────────────── */}
      <ScrollReveal delayMs={40}>
        <section id="step-practice-trade" className="ts-card ts-lab-card">
          <ArtPlate
            variant="halftone"
            className="ts-sandbox-band"
            intensity={0.55}
            pulseKey={sandboxPulse}
          >
            <div className="ts-sandbox-band-row">
              <div className="ts-step-heading">
                <span className="ts-step-num ts-step-num-light mono">03</span>
                <h2 className="ts-sandbox-title">Try a risk-free trade</h2>
              </div>
              <div className="ts-paper-wallet mono">
                <span className="ts-paper-label">Practice wallet</span>
                <strong>{fmtUsd(practiceBalance, 2)}</strong>
                {practiceCount > 0 || practiceBalance !== 20 ? (
                  <button
                    type="button"
                    className="ts-paper-reset"
                    onClick={() => {
                      setPracticeBalance(20);
                      setPracticeCount(0);
                      setOpenBet(null);
                      setPracticeResultMsg(null);
                    }}
                  >
                    Reset
                  </button>
                ) : null}
              </div>
            </div>
          </ArtPlate>

          {/* Clean 3-market picker — no 60-slug dropdown */}
          <div className="ts-market-bar" role="group" aria-label="Pick a live Tiny market">
            {quickMarkets.map((m) => {
              const active = selectedMarket?.onchainMarketId === m.onchainMarketId;
              const priceCents = m.midPpm !== null ? Math.round(m.midPpm / 10_000) : null;
              return (
                <button
                  key={m.onchainMarketId}
                  type="button"
                  className={`ts-market-pick ${active ? "ts-market-pick-active" : ""}`}
                  onClick={() => {
                    setSelectedMarketId(m.onchainMarketId);
                    setOpenBet(null);
                    setPracticeResultMsg(null);
                    setSandboxPulse((n) => n + 1);
                  }}
                >
                  <span className="ts-market-pick-name">{m.seriesLabel}</span>
                  <span className="ts-market-pick-price mono">
                    {priceCents !== null ? `${priceCents}¢` : "Live"}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedMarket && sandboxCalc ? (
            <div className="ts-lab-split">
              {/* Left: Plain-English guided ticket */}
              <div className="ts-lab-pane">
                <div className="ts-sandbox-mkt-info">
                  <div className="ts-sandbox-mkt-title">{selectedMarket.title}</div>
                  <div className="ts-sandbox-mkt-meta mono">
                    Live Tiny price
                    {selectedMarket.plannedTradingEnd
                      ? ` · ends ${fmtRelTime(selectedMarket.plannedTradingEnd, nowMs)}`
                      : ""}
                  </div>
                </div>

                <div className="ts-control-group">
                  <span className="ts-slider-label">1. Pick a side</span>
                  <div className="ts-side-grid" role="group" aria-label="Pick outcome side">
                    <button
                      id="sandbox-side-yes"
                      type="button"
                      className={`ts-side-card ${sandboxSide === "yes" ? "ts-side-yes-active" : ""}`}
                      onClick={() => setSandboxSide("yes")}
                    >
                      <span className="ts-side-name">{selectedMarket.yesLabel}</span>
                      <strong className="ts-side-prob mono">{sandboxCalc.yesCents}¢</strong>
                    </button>
                    <button
                      id="sandbox-side-no"
                      type="button"
                      className={`ts-side-card ${sandboxSide === "no" ? "ts-side-no-active" : ""}`}
                      onClick={() => setSandboxSide("no")}
                    >
                      <span className="ts-side-name">{selectedMarket.noLabel}</span>
                      <strong className="ts-side-prob mono">{sandboxCalc.noCents}¢</strong>
                    </button>
                  </div>
                </div>

                <div className="ts-control-group">
                  <span className="ts-slider-label">2. Pick your fake bet</span>
                  <div className="ts-choice-grid" role="group" aria-label="Practice bet amount">
                    {SANDBOX_STAKES.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        className={`ts-choice-btn mono ${sandboxStake === amt ? "ts-choice-btn-active" : ""}`}
                        onClick={() => setSandboxStake(amt)}
                      >
                        ${amt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ts-control-group">
                  <span className="ts-slider-label">3. How do you want to buy?</span>
                  <div className="ts-seg-grid ts-seg-2" role="group" aria-label="How to buy">
                    <button
                      id="sandbox-mode-market"
                      type="button"
                      className={`ts-seg-btn ${sandboxOrderMode === "market" ? "ts-seg-btn-active" : ""}`}
                      onClick={() => {
                        setSandboxOrderMode("market");
                        setSandboxPulse((n) => n + 1);
                      }}
                    >
                      Buy instantly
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
                      Set my price ($0 fee)
                    </button>
                  </div>
                </div>

                <div className={`ts-safety-inline ts-safety-${sandboxCalc.safetyTone}`}>
                  <span className="ts-safety-dot" aria-hidden="true" />
                  <span>{sandboxCalc.safetyLine}</span>
                </div>
              </div>

              {/* Right: Plain outcome + Win/Lose interactive resolution */}
              <div className="ts-lab-pane ts-lab-pane-div ts-lab-pane-between">
                <div className="ts-lab-pane-top">
                  <div className="ts-flat-strip ts-strip-2 ts-strip-top-none">
                    <div className="ts-flat-cell">
                      <span className="ts-flat-k">If you&apos;re right</span>
                      <strong className="ts-outcome-big ts-pos mono">
                        {sandboxCalc.activeShares > 0 ? fmtUsd(sandboxCalc.payoutIfWin, 2) : "—"}
                      </strong>
                      <span className="ts-flat-sub mono">
                        {sandboxCalc.activeShares > 0
                          ? `+${fmtUsd(sandboxCalc.netProfitIfWin, 2)} profit`
                          : "No live quotes"}
                      </span>
                    </div>
                    <div className="ts-flat-cell">
                      <span className="ts-flat-k">If you&apos;re wrong</span>
                      <strong className="ts-outcome-big ts-neg mono">
                        -{fmtUsd(sandboxCalc.activeCost || sandboxStake, 2)}
                      </strong>
                      <span className="ts-flat-sub">Max you can lose</span>
                    </div>
                  </div>

                  <div className="ts-eq-list">
                    <div className="ts-eq-row">
                      <span>Shares you get</span>
                      <strong className="mono">
                        {sandboxCalc.activeShares.toFixed(1)} shares
                        {sandboxCalc.activeEntryCents !== null
                          ? ` @ ${sandboxCalc.activeEntryCents.toFixed(1)}¢`
                          : ""}
                      </strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>Trading fee</span>
                      <strong className={`mono ${sandboxOrderMode === "limit" ? "ts-pos" : ""}`}>
                        {sandboxOrderMode === "limit"
                          ? "$0.00 (no fee)"
                          : fmtUsd(sandboxCalc.activeFeeUsd, 2)}
                      </strong>
                    </div>
                    {sandboxCalc.extraProfitLimit > 0.05 ? (
                      <div className="ts-eq-row">
                        <span>
                          {sandboxOrderMode === "market"
                            ? "Using 'Set my price' saves"
                            : "Saved vs buying instantly"}
                        </span>
                        <strong className="mono ts-pos">
                          +{fmtUsd(sandboxCalc.extraProfitLimit, 2)} if you win
                        </strong>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="ts-lab-pane-foot">
                  {openBet ? (
                    <div className="ts-paper-resolve-wrap">
                      <div className="ts-paper-active-top">
                        Fake bet placed on <strong>{openBet.sideLabel}</strong> ({fmtUsd(openBet.stakeUsd, 0)}). Now test the result:
                      </div>
                      <div className="ts-cta-grid">
                        <button
                          type="button"
                          className="ts-paper-btn ts-paper-btn-win"
                          onClick={() => handleResolvePracticeBet(true)}
                        >
                          I won (+{fmtUsd(Math.max(0, openBet.shares - openBet.stakeUsd), 2)})
                        </button>
                        <button
                          type="button"
                          className="ts-paper-btn ts-paper-btn-loss"
                          onClick={() => handleResolvePracticeBet(false)}
                        >
                          I lost (-{fmtUsd(openBet.stakeUsd, 2)})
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
                        onClick={handlePlacePracticeBet}
                      >
                        Place ${Math.min(sandboxStake, practiceBalance).toFixed(0)} fake bet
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

                  {practiceResultMsg ? (
                    <div className="ts-paper-note">{practiceResultMsg}</div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      </ScrollReveal>

      {/* ── STEP 04: 3 mistakes that wipe out new accounts (Full-Width Grain Card) */}
      <ScrollReveal delayMs={40}>
        <ArtPlate variant="grain" className="ts-grain-card ts-grain-full" intensity={0.6}>
          <div className="ts-grain-head-row">
            <div className="ts-step-heading">
              <span className="ts-step-num ts-step-num-light mono">04</span>
              <h2 className="ts-grain-title">3 mistakes that wipe out new accounts</h2>
            </div>

            <div className="ts-grain-seg" role="group" aria-label="Beginner mistakes">
              {(Object.keys(BEGINNER_TRAPS) as TrapKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`ts-grain-tab ${activeTrap === key ? "ts-grain-tab-active" : ""}`}
                  onClick={() => setActiveTrap(key)}
                >
                  {BEGINNER_TRAPS[key].tabLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="ts-trap-split">
            <div className="ts-grain-body">
              <div className="ts-grain-verdict-row">
                <span className={`ts-verdict-pill ts-verdict-${trap.tone}`}>{trap.badge}</span>
              </div>
              <p className="ts-grain-summary">{trap.body}</p>
              <ul className="ts-grain-rules">
                {trap.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="ts-trap-compare">
              <div className="ts-trap-box ts-trap-box-bad">
                <span className="ts-trap-k">{trap.badLabel}</span>
                <strong className="ts-trap-v mono">{trap.badValue}</strong>
                <span className="ts-trap-sub">{trap.badNote}</span>
              </div>
              <div className="ts-trap-box ts-trap-box-good">
                <span className="ts-trap-k">{trap.goodLabel}</span>
                <strong className="ts-trap-v mono">{trap.goodValue}</strong>
                <span className="ts-trap-sub">{trap.goodNote}</span>
              </div>
            </div>
          </div>

          <div className="ts-grain-proof-grid">
            <button
              type="button"
              className="ts-grain-proof-btn"
              onClick={() => onJumpToTab?.("liquidity")}
            >
              Live markets →
            </button>
            <button
              type="button"
              className="ts-grain-proof-btn"
              onClick={() => onJumpToTab?.("onchain")}
            >
              {snapshot.onchain.solvent ? "Vault safety (100%)" : "Check vault safety"} →
            </button>
          </div>
        </ArtPlate>
      </ScrollReveal>
    </div>
  );
}
