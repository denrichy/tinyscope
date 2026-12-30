"use client";

import { useMemo, useState } from "react";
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

  const asksDisplay = useMemo(() => [...market.asks].slice(0, 6).reverse(), [market.asks]);
  const bidsDisplay = useMemo(() => market.bids.slice(0, 6), [market.bids]);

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
    <aside className="ts-inspector" aria-label="Orderbook and Execution Simulator">
      <div className="ts-inspector-head">
        <div style={{ minWidth: 0 }}>
          <div className="ts-market-top" style={{ marginBottom: 4 }}>
            <span className="ts-series-tag">{market.seriesLabel}</span>
            <span className="ts-badge ts-badge-neutral mono">
              {market.takerDelayMs !== null ? `${market.takerDelayMs}ms` : "—"}
            </span>
            {market.feeRateBps !== null ? (
              <span className="ts-badge ts-badge-neutral mono">
                {(market.feeRateBps / 100).toFixed(2)}% fee
              </span>
            ) : null}
          </div>
          <div className="ts-inspector-title">{market.title}</div>
          <div className="ts-inspector-slug mono">{market.slug}</div>
        </div>
        <button
          id="inspector-close-btn"
          type="button"
          className="ts-btn"
          onClick={onClose}
          aria-label="Close inspector"
        >
          Close
        </button>
      </div>

      <div className="ts-inspector-meta">
        <div className="ts-meta-cell">
          <span className="ts-meta-label">On-Chain OI</span>
          <span className="ts-meta-val mono">{fmtUsd(market.openInterestUsd)}</span>
        </div>
        <div className="ts-meta-cell">
          <span className="ts-meta-label">
            {market.openPrice ? "Official Open" : "Maker Rebate"}
          </span>
          <span className="ts-meta-val mono">
            {market.openPrice
              ? fmtPriceValue(market.openPrice)
              : market.makerRebatePpm !== null
                ? `${(market.makerRebatePpm / 10_000).toFixed(1)}%`
                : "—"}
          </span>
        </div>
        <div className="ts-meta-cell">
          <span className="ts-meta-label">Market ID</span>
          <button
            id="inspector-copy-id"
            type="button"
            onClick={handleCopyId}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              textAlign: "left",
              cursor: "pointer",
            }}
            className="ts-meta-val mono ts-addr-link"
            title={market.onchainMarketId}
          >
            {copied ? "Copied" : shortHex(market.onchainMarketId, 5, 4)}
          </button>
        </div>
      </div>

      {/* Live Orderbook Depth Ladder */}
      <div className="ts-ladder">
        <div className="ts-ladder-head">
          <span>YES Price</span>
          <span className="ts-num">Shares</span>
          <span className="ts-num">Notional</span>
        </div>

        {asksDisplay.length === 0 ? (
          <div className="ts-muted" style={{ fontSize: 12, padding: "6px 0" }}>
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
                <span className="ts-ladder-cell ts-ask">{fmtCentsFromPpm(lvl.pricePpm)}</span>
                <span className="ts-ladder-cell ts-num">{fmtShares(lvl.shares)}</span>
                <span className="ts-ladder-cell ts-num">{fmtUsd(usd)}</span>
              </div>
            );
          })
        )}

        <div className="ts-ladder-mid mono">
          <span>
            Mid: <strong>{fmtCentsFromPpm(market.midPpm)}</strong>
          </span>
          <span>
            Spread: <strong>{market.spreadCents !== null ? `${market.spreadCents.toFixed(1)}¢` : "—"}</strong>
          </span>
        </div>

        {bidsDisplay.length === 0 ? (
          <div className="ts-muted" style={{ fontSize: 12, padding: "6px 0" }}>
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
                <span className="ts-ladder-cell ts-bid">{fmtCentsFromPpm(lvl.pricePpm)}</span>
                <span className="ts-ladder-cell ts-num">{fmtShares(lvl.shares)}</span>
                <span className="ts-ladder-cell ts-num">{fmtUsd(usd)}</span>
              </div>
            );
          })
        )}
      </div>

      {/* Exact Tiny Fee & Slippage Sweep Simulator */}
      <div className="ts-sim">
        <div className="ts-sim-head">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="ts-panel-title">Impact Simulator</span>
            <span className="ts-badge ts-badge-neutral" style={{ fontSize: 10.5 }}>
              Read-only
            </span>
          </div>
          <div className="ts-seg" role="group" aria-label="Simulation side">
            <button
              id="sim-side-yes"
              type="button"
              className={`ts-seg-btn ${side === "yes" ? "ts-seg-btn-yes" : ""}`}
              onClick={() => setSide("yes")}
            >
              Sim YES
            </button>
            <button
              id="sim-side-no"
              type="button"
              className={`ts-seg-btn ${side === "no" ? "ts-seg-btn-no" : ""}`}
              onClick={() => setSide("no")}
            >
              Sim NO
            </button>
          </div>
        </div>

        <div className="ts-panel-sub" style={{ marginTop: -4 }}>
          Simulating{" "}
          <strong style={{ color: "var(--ink-primary)" }}>
            {side === "yes" ? market.yesLabel : market.noLabel}
          </strong>{" "}
          ({side.toUpperCase()} sweep)
        </div>

        <div className="ts-stake-row">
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
          {PRESET_STAKES.map((amt) => (
            <button
              key={amt}
              id={`sim-preset-${amt}`}
              type="button"
              className={`ts-btn mono ${Number(stakeText) === amt ? "ts-btn-active" : ""}`}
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
                sim.slippageCents !== null && sim.slippageCents > 2 ? "ts-ask" : ""
              }`}
            >
              {fmtCents(sim.slippageCents, true)}
            </span>
          </div>
          <div className="ts-sim-kv">
            <span className="ts-sim-k">Exact Tiny Taker Fee</span>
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
            style={{ width: "100%", justifyContent: "space-between", padding: "6px 8px" }}
          >
            <span>Visible book exhausted (top 8 levels)</span>
            <span className="mono">{fmtUsd(sim.unfilledUsd)} unfilled</span>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
