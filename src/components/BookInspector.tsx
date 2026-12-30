"use client";

import { useEffect, useMemo, useState } from "react";
import { simulateMarketBuy } from "@/lib/tiny-math";
import type { MarketRow } from "@/lib/types";
import {
  fmtCents,
  fmtCentsFromPpm,
  fmtPriceValue,
  fmtShares,
  fmtUsd,
  shortHex,
} from "./Formatters";

interface BookInspectorProps {
  market: MarketRow;
  onClose: () => void;
}

const PRESET_STAKES = [10, 50, 100, 250];

export function BookInspector({ market, onClose }: BookInspectorProps) {
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stakeText, setStakeText] = useState("50");
  const [copied, setCopied] = useState(false);

  // Close on Escape and prevent background scroll while drawer is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const stakeUsd = useMemo(() => {
    const n = Number(stakeText);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [stakeText]);

  const sim = useMemo(() => {
    return simulateMarketBuy(
      market.bids,
      market.asks,
      side,
      stakeUsd,
      market.feeRateBps ?? 0,
      market.feeExponent,
    );
  }, [market.bids, market.asks, side, stakeUsd, market.feeRateBps, market.feeExponent]);

  const asksDisplay = useMemo(() => [...market.asks].slice(0, 5).reverse(), [market.asks]);
  const bidsDisplay = useMemo(() => market.bids.slice(0, 5), [market.bids]);

  const maxLevelUsd = useMemo(() => {
    let max = 1;
    for (const l of asksDisplay) {
      const usd = (l.shares * l.pricePpm) / 1_000_000;
      if (usd > max) max = usd;
    }
    for (const l of bidsDisplay) {
      const usd = (l.shares * l.pricePpm) / 1_000_000;
      if (usd > max) max = usd;
    }
    return max;
  }, [asksDisplay, bidsDisplay]);

  function handleCopyId() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(market.onchainMarketId).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  }

  return (
    <div
      className="ts-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${market.title} Orderbook and Impact Simulator`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="ts-drawer" data-lenis-prevent>
        <div className="ts-drawer-handle-wrap" aria-hidden="true">
          <div className="ts-drawer-handle" />
        </div>

        <div className="ts-inspector-head">
          <div style={{ minWidth: 0 }}>
            <div className="ts-inspector-badges">
              <span className="ts-series-chip">{market.seriesLabel}</span>
              {market.feeRateBps !== null ? (
                <span className="ts-badge ts-badge-neutral mono">
                  {(market.feeRateBps / 100).toFixed(2)}% fee
                </span>
              ) : null}
              {market.spreadCents !== null ? (
                <span
                  className={`ts-badge mono ${
                    market.spreadCents <= 3 ? "ts-badge-ok" : "ts-badge-neutral"
                  }`}
                >
                  {market.spreadCents.toFixed(1)}¢ spread
                </span>
              ) : null}
            </div>
            <div className="ts-inspector-title">{market.title}</div>
            <div className="ts-inspector-slug mono">{market.slug}</div>
          </div>

          <button
            id="inspector-close-btn"
            type="button"
            className="ts-icon-close"
            onClick={onClose}
            aria-label="Close market drawer"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path
                d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="ts-drawer-scroll" data-lenis-prevent>
          <div className="ts-meta-strip">
            <div className="ts-meta-box">
              <span className="ts-meta-k">On-Chain OI</span>
              <span className="ts-meta-v mono">{fmtUsd(market.openInterestUsd)}</span>
            </div>
            <div className="ts-meta-box">
              <span className="ts-meta-k">{market.openPrice ? "Official Open" : "Tick Size"}</span>
              <span className="ts-meta-v mono">
                {market.openPrice
                  ? fmtPriceValue(market.openPrice)
                  : market.tickSizePpm !== null
                    ? `${(market.tickSizePpm / 10_000).toFixed(1)}¢`
                    : "—"}
              </span>
            </div>
            <div className="ts-meta-box">
              <span className="ts-meta-k">Market ID</span>
              <button
                id="inspector-copy-id"
                type="button"
                onClick={handleCopyId}
                className="ts-copy-btn mono"
                title={market.onchainMarketId}
              >
                {copied ? "Copied!" : shortHex(market.onchainMarketId, 4, 3)}
              </button>
            </div>
          </div>

          {/* Exact Tiny Fee & Slippage Sweep Simulator (Immediate Top Visibility!) */}
          <div className="ts-sim">
            <div className="ts-sim-top">
              <span className="ts-sim-title">Impact Simulator</span>
              <span className="ts-sim-tag">Read-only</span>
            </div>

            <div className="ts-seg" role="group" aria-label="Simulation side">
              <button
                id="sim-side-yes"
                type="button"
                className={`ts-seg-btn ${side === "yes" ? "ts-seg-yes" : ""}`}
                onClick={() => setSide("yes")}
              >
                Sim YES
              </button>
              <button
                id="sim-side-no"
                type="button"
                className={`ts-seg-btn ${side === "no" ? "ts-seg-no" : ""}`}
                onClick={() => setSide("no")}
              >
                Sim NO
              </button>
            </div>

            <div className="ts-sim-outcome">
              Simulating <strong>{side === "yes" ? market.yesLabel : market.noLabel}</strong> (
              {side.toUpperCase()} sweep)
            </div>

            <div className="ts-stake-row">
              <div className="ts-stake-wrap">
                <span className="ts-stake-prefix mono">$</span>
                <input
                  id="sim-stake-input"
                  type="number"
                  min="1"
                  step="1"
                  value={stakeText}
                  onChange={(e) => setStakeText(e.target.value)}
                  className="ts-stake-input mono"
                  aria-label="Simulated USD stake"
                />
              </div>
              {PRESET_STAKES.map((amt) => (
                <button
                  key={amt}
                  id={`sim-preset-${amt}`}
                  type="button"
                  className={`ts-preset-btn mono ${Number(stakeText) === amt ? "ts-preset-btn-active" : ""}`}
                  onClick={() => setStakeText(String(amt))}
                >
                  ${amt}
                </button>
              ))}
            </div>

            <div className="ts-sim-grid">
              <div className="ts-sim-kv">
                <span className="ts-sim-k">Effective Breakeven</span>
                <span className="ts-sim-v mono">
                  {sim.effectivePriceCents !== null ? `${sim.effectivePriceCents.toFixed(2)}¢` : "—"}
                </span>
              </div>
              <div className="ts-sim-kv">
                <span className="ts-sim-k">All-In Impact vs Top</span>
                <span
                  className={`ts-sim-v mono ${
                    sim.slippageCents !== null && sim.slippageCents > 2 ? "ts-neg" : ""
                  }`}
                >
                  {fmtCents(sim.slippageCents, true)}
                </span>
              </div>
              <div className="ts-sim-kv">
                <span className="ts-sim-k">Tiny Taker Fee</span>
                <span className="ts-sim-v mono">{fmtUsd(sim.feeUsd, 4)}</span>
              </div>
              <div className="ts-sim-kv">
                <span className="ts-sim-k">Filled Shares</span>
                <span className="ts-sim-v mono">
                  {sim.filledShares > 0 ? fmtShares(sim.filledShares) : "—"}
                </span>
              </div>
            </div>

            {!sim.fullyFilled && stakeUsd > 0 ? (
              <div
                className="ts-badge ts-badge-warn"
                style={{ width: "100%", justifyContent: "space-between", padding: "7px 10px" }}
              >
                <span>Visible book exhausted</span>
                <span className="mono">{fmtUsd(sim.unfilledUsd)} unfilled</span>
              </div>
            ) : null}
          </div>

          {/* Live Orderbook Depth Ladder */}
          <div className="ts-ladder-section">
            <span className="ts-section-label">Live Orderbook Depth</span>
            <div className="ts-ladder">
              <div className="ts-ladder-head">
                <span>YES Price</span>
                <span className="ts-num">Shares</span>
                <span className="ts-num">Notional</span>
              </div>

              {asksDisplay.length === 0 ? (
                <div className="ts-muted" style={{ fontSize: 12, padding: "8px" }}>
                  No resting asks
                </div>
              ) : (
                asksDisplay.map((lvl) => {
                  const usd = (lvl.shares * lvl.pricePpm) / 1_000_000;
                  const pct = Math.min(100, (usd / maxLevelUsd) * 100);
                  return (
                    <div key={`ask-${lvl.pricePpm}`} className="ts-ladder-row mono">
                      <div
                        className="ts-ladder-bar ts-ladder-bar-ask"
                        style={{ width: `${pct.toFixed(1)}%` }}
                      />
                      <span className="ts-ladder-cell ts-neg">{fmtCentsFromPpm(lvl.pricePpm)}</span>
                      <span className="ts-ladder-cell ts-num">{fmtShares(lvl.shares)}</span>
                      <span className="ts-ladder-cell ts-num">{fmtUsd(usd)}</span>
                    </div>
                  );
                })
              )}

              <div className="ts-ladder-mid mono">
                <span>
                  Mid <strong>{fmtCentsFromPpm(market.midPpm)}</strong>
                </span>
                <span>
                  Spread{" "}
                  <strong>
                    {market.spreadCents !== null ? `${market.spreadCents.toFixed(1)}¢` : "—"}
                  </strong>
                </span>
              </div>

              {bidsDisplay.length === 0 ? (
                <div className="ts-muted" style={{ fontSize: 12, padding: "8px" }}>
                  No resting bids
                </div>
              ) : (
                bidsDisplay.map((lvl) => {
                  const usd = (lvl.shares * lvl.pricePpm) / 1_000_000;
                  const pct = Math.min(100, (usd / maxLevelUsd) * 100);
                  return (
                    <div key={`bid-${lvl.pricePpm}`} className="ts-ladder-row mono">
                      <div
                        className="ts-ladder-bar ts-ladder-bar-bid"
                        style={{ width: `${pct.toFixed(1)}%` }}
                      />
                      <span className="ts-ladder-cell ts-pos">{fmtCentsFromPpm(lvl.pricePpm)}</span>
                      <span className="ts-ladder-cell ts-num">{fmtShares(lvl.shares)}</span>
                      <span className="ts-ladder-cell ts-num">{fmtUsd(usd)}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
