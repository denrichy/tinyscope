"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { MarketCategory, MarketRow, TinyScopeSnapshot } from "@/lib/types";
import { BookInspector } from "./BookInspector";
import {
  fmtCents,
  fmtCentsFromPpm,
  fmtCompactUsd,
  fmtPriceValue,
  fmtRelTime,
  fmtUsd,
} from "./Formatters";

interface TinyScopeAppProps {
  initialSnapshot: TinyScopeSnapshot;
}

type ActiveTab = "liquidity" | "settlements" | "onchain";
type SortKey = "oi" | "depth" | "spread-asc" | "spread-desc" | "closing";
type SettlementFilter = "all" | "crypto" | "oil" | "sports" | "ties";

const CATEGORY_FILTERS: Array<{ value: "all" | MarketCategory; label: string }> = [
  { value: "all", label: "All" },
  { value: "crypto-2m", label: "Crypto 2m" },
  { value: "crypto-15m", label: "Crypto 15m" },
  { value: "crypto-1h", label: "Crypto 1h" },
  { value: "oil", label: "Oil" },
  { value: "nba", label: "NBA" },
  { value: "nhl", label: "NHL" },
  { value: "nfl", label: "NFL" },
];

export function TinyScopeApp({ initialSnapshot }: TinyScopeAppProps) {
  const [snapshot, setSnapshot] = useState<TinyScopeSnapshot>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<ActiveTab>("liquidity");
  const [categoryFilter, setCategoryFilter] = useState<"all" | MarketCategory>("all");
  const [search, setSearch] = useState("");
  const [quotedOnly, setQuotedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("oi");
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(
    () =>
      initialSnapshot.markets.find((m) => m.bestBidPpm !== null && m.bestAskPpm !== null)
        ?.onchainMarketId ??
      initialSnapshot.markets[0]?.onchainMarketId ??
      null,
  );
  const [settlementFilter, setSettlementFilter] = useState<SettlementFilter>("all");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.parse(initialSnapshot.generatedAt));

  const fetchLatest = useCallback(async (force = false) => {
    setRefreshing(true);
    try {
      const res = await fetch(force ? "/api/snapshot?refresh=1" : "/api/snapshot", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as TinyScopeSnapshot;
      setSnapshot(next);
      setRefreshError(null);
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Periodic live refresh every 15s (pauses cleanly when tab is hidden)
  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchLatest(false);
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchLatest]);

  // 1s local clock tick for relative timestamps & countdowns
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  const filteredMarkets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot.markets.filter((m) => {
      if (categoryFilter !== "all" && m.category !== categoryFilter) return false;
      if (quotedOnly && (m.bestBidPpm === null || m.bestAskPpm === null)) return false;
      if (q) {
        const hay = `${m.slug} ${m.title} ${m.seriesLabel} ${m.onchainMarketId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "oi": {
          const aQuoted = a.bestBidPpm !== null && a.bestAskPpm !== null ? 1 : 0;
          const bQuoted = b.bestBidPpm !== null && b.bestAskPpm !== null ? 1 : 0;
          if (bQuoted !== aQuoted) return bQuoted - aQuoted;
          return (
            b.openInterestUsd - a.openInterestUsd ||
            b.totalBidDepthUsd + b.totalAskDepthUsd - (a.totalBidDepthUsd + a.totalAskDepthUsd) ||
            a.slug.localeCompare(b.slug)
          );
        }
        case "depth":
          return (
            b.totalBidDepthUsd +
            b.totalAskDepthUsd -
            (a.totalBidDepthUsd + a.totalAskDepthUsd)
          );
        case "spread-asc": {
          const sa = a.spreadCents ?? 9999;
          const sb = b.spreadCents ?? 9999;
          return sa - sb || b.openInterestUsd - a.openInterestUsd;
        }
        case "spread-desc": {
          const sa = a.spreadCents ?? -1;
          const sb = b.spreadCents ?? -1;
          return sb - sa || b.openInterestUsd - a.openInterestUsd;
        }
        case "closing": {
          const ta = a.plannedTradingEnd ? Date.parse(a.plannedTradingEnd) : Number.MAX_SAFE_INTEGER;
          const tb = b.plannedTradingEnd ? Date.parse(b.plannedTradingEnd) : Number.MAX_SAFE_INTEGER;
          return ta - tb;
        }
        default:
          return 0;
      }
    });
    return sorted;
  }, [snapshot.markets, categoryFilter, quotedOnly, search, sortBy]);

  const selectedMarket: MarketRow | null = useMemo(() => {
    if (!selectedMarketId) return null;
    return (
      snapshot.markets.find(
        (m) => m.onchainMarketId.toLowerCase() === selectedMarketId.toLowerCase(),
      ) ?? null
    );
  }, [snapshot.markets, selectedMarketId]);

  const filteredSettlements = useMemo(() => {
    return snapshot.settlements.filter((s) => {
      if (settlementFilter === "all") return true;
      if (settlementFilter === "ties") return s.isTie;
      if (settlementFilter === "oil") return s.category === "oil";
      if (settlementFilter === "sports") {
        return s.category === "nba" || s.category === "nhl" || s.category === "nfl";
      }
      if (settlementFilter === "crypto") {
        return (
          s.category === "crypto-2m" ||
          s.category === "crypto-15m" ||
          s.category === "crypto-1h"
        );
      }
      return true;
    });
  }, [snapshot.settlements, settlementFilter]);

  const topOiMarkets = useMemo(() => {
    return [...snapshot.markets]
      .filter((m) => m.openInterestUsd > 0)
      .sort((a, b) => b.openInterestUsd - a.openInterestUsd)
      .slice(0, 12);
  }, [snapshot.markets]);

  return (
    <div className="ts-shell">
      {/* Top Masthead */}
      <header className="ts-header">
        <div className="ts-container ts-header-inner">
          <div className="ts-brand">
            <span className="ts-logo" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <rect x="1.5" y="7.5" width="2.5" height="5" rx="0.6" fill="#10B981" />
                <rect x="5.75" y="4" width="2.5" height="8.5" rx="0.6" fill="#EEF1F7" />
                <rect x="10" y="1.5" width="2.5" height="11" rx="0.6" fill="#38BDF8" />
              </svg>
            </span>
            <h1 className="ts-brand-title">
              TinyScope
              <span className="ts-brand-sub">Tiny Exchange · Liquidity &amp; Solvency</span>
            </h1>
          </div>

          <div className="ts-header-right">
            <span className="ts-status-chip mono" title="trade.tiny.xyz venue status and round-trip">
              <span
                className={`ts-dot ${
                  snapshot.venue.healthy && !snapshot.onchain.paused ? "ts-dot-ok" : "ts-dot-alert"
                }`}
              />
              {snapshot.onchain.paused ? "Paused" : "Venue Live"}
              {snapshot.venue.latencyMs !== null ? ` · ${snapshot.venue.latencyMs}ms` : ""}
            </span>

            <span className="ts-status-chip mono" title="Latest Monad block read via Multicall3">
              Monad #{snapshot.onchain.blockNumber.toLocaleString("en-US")}
            </span>

            <button
              id="toggle-auto-refresh"
              type="button"
              className={`ts-btn mono ${autoRefresh ? "ts-btn-active" : ""}`}
              onClick={() => setAutoRefresh((v) => !v)}
            >
              {autoRefresh ? "Auto 15s: ON" : "Auto 15s: OFF"}
            </button>

            <button
              id="manual-refresh-btn"
              type="button"
              className="ts-btn"
              disabled={refreshing}
              onClick={() => void fetchLatest(true)}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>

            <a
              id="github-repo-link"
              href="https://github.com/denrichy/tinyscope"
              target="_blank"
              rel="noreferrer"
              className="ts-btn"
            >
              GitHub
            </a>
          </div>
        </div>
      </header>

      {/* Protocol Pulse Strip */}
      <section className="ts-pulse-bar" aria-label="Protocol pulse summary">
        <div className="ts-container">
          <div className="ts-pulse-grid">
            <div className="ts-pulse-cell">
              <span className="ts-pulse-label">Visible Book Depth</span>
              <span className="ts-pulse-value mono">
                {fmtCompactUsd(snapshot.totals.totalBookDepthUsd)}
              </span>
              <span className="ts-pulse-sub mono">
                {snapshot.totals.quotedMarkets}/{snapshot.totals.openMarkets} markets two-sided
              </span>
            </div>

            <div className="ts-pulse-cell">
              <span className="ts-pulse-label">Active Markets</span>
              <span className="ts-pulse-value mono">{snapshot.totals.openMarkets}</span>
              <span className="ts-pulse-sub">Crypto · Oil · NBA · NHL · NFL</span>
            </div>

            <div className="ts-pulse-cell">
              <span className="ts-pulse-label">Median Spread</span>
              <span className="ts-pulse-value mono">
                {snapshot.totals.medianSpreadCents !== null
                  ? `${snapshot.totals.medianSpreadCents.toFixed(1)}¢`
                  : "—"}
              </span>
              <span className="ts-pulse-sub">Across live quoted books</span>
            </div>

            <div className="ts-pulse-cell">
              <span className="ts-pulse-label">
                <span>Oracle Finality</span>
                <span className="ts-badge ts-badge-ok mono">
                  {snapshot.totals.verifiedSettlements}/{snapshot.totals.totalSettlements} Verified
                </span>
              </span>
              <span className="ts-pulse-value mono">
                {snapshot.totals.medianResolutionSec !== null
                  ? `${snapshot.totals.medianResolutionSec.toFixed(1)}s`
                  : "—"}
              </span>
              <span className="ts-pulse-sub">Median close → on-chain settle</span>
            </div>

            <div className="ts-pulse-cell">
              <span className="ts-pulse-label">
                <span>Vault Solvency</span>
                <span
                  className={`ts-badge ${
                    snapshot.onchain.solvent ? "ts-badge-ok" : "ts-badge-alert"
                  }`}
                >
                  {Math.abs(snapshot.onchain.solvencyDeltaUsd) < 0.01
                    ? "1:1 Exact"
                    : snapshot.onchain.solvent
                      ? "Solvent"
                      : "Deficit"}
                </span>
              </span>
              <span className="ts-pulse-value mono">
                {snapshot.onchain.solvent ? "100% Backed" : "Check Vault"}
              </span>
              <span className="ts-pulse-sub mono">
                Monad Vault · {snapshot.onchain.solvencyDeltaUsd >= 0 ? "+" : ""}
                {fmtUsd(snapshot.onchain.solvencyDeltaUsd, 2)} delta
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Analytical Workspace */}
      <main className="ts-main">
        <div className="ts-container">
          {/* Interactive Category Rollup Strip */}
          <section className="ts-rollup-strip" aria-label="Liquidity by category">
            {snapshot.categoryRollups.map((r) => {
              const isSelected = categoryFilter === r.category && activeTab === "liquidity";
              return (
                <button
                  key={r.category}
                  id={`rollup-${r.category}`}
                  type="button"
                  className={`ts-rollup-item ${isSelected ? "ts-rollup-item-active" : ""}`}
                  onClick={() => {
                    setActiveTab("liquidity");
                    setCategoryFilter((prev) => (prev === r.category ? "all" : r.category));
                  }}
                >
                  <div className="ts-rollup-top">
                    <span className="ts-rollup-name">{r.label}</span>
                    <span className="ts-rollup-count mono">
                      {r.quotedCount}/{r.marketCount}
                    </span>
                  </div>
                  <div className="ts-rollup-metrics mono">
                    <span>Depth {fmtCompactUsd(r.totalDepthUsd)}</span>
                    <span>
                      {r.medianSpreadCents !== null ? `${r.medianSpreadCents.toFixed(1)}¢` : "—"}
                    </span>
                  </div>
                </button>
              );
            })}
          </section>

          {/* Navigation Tabs */}
          <div className="ts-nav-row">
            <nav className="ts-tabs" role="tablist" aria-label="TinyScope views">
              <button
                id="tab-liquidity"
                type="button"
                role="tab"
                aria-selected={activeTab === "liquidity"}
                className={`ts-tab ${activeTab === "liquidity" ? "ts-tab-active" : ""}`}
                onClick={() => setActiveTab("liquidity")}
              >
                Markets &amp; Liquidity
                <span className="ts-tab-badge mono">{snapshot.totals.openMarkets}</span>
              </button>

              <button
                id="tab-settlements"
                type="button"
                role="tab"
                aria-selected={activeTab === "settlements"}
                className={`ts-tab ${activeTab === "settlements" ? "ts-tab-active" : ""}`}
                onClick={() => setActiveTab("settlements")}
              >
                Settlements &amp; Oracle
                <span className="ts-tab-badge mono">{snapshot.settlements.length}</span>
              </button>

              <button
                id="tab-onchain"
                type="button"
                role="tab"
                aria-selected={activeTab === "onchain"}
                className={`ts-tab ${activeTab === "onchain" ? "ts-tab-active" : ""}`}
                onClick={() => setActiveTab("onchain")}
              >
                On-Chain Solvency
              </button>
            </nav>

            <div className="ts-nav-meta mono">
              {refreshError
                ? `Refresh error: ${refreshError}`
                : `Updated ${fmtRelTime(snapshot.generatedAt, nowMs)} (${snapshot.fetchMs}ms)`}
            </div>
          </div>

          {/* VIEW 1: Markets & Liquidity */}
          {activeTab === "liquidity" ? (
            <>
              <div className="ts-toolbar">
                <div className="ts-toolbar-left">
                  <input
                    id="market-search-input"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search ticker, team, or slug…"
                    className="ts-input"
                    aria-label="Filter markets"
                  />
                  <div className="ts-pills" role="group" aria-label="Category filter">
                    {CATEGORY_FILTERS.map((f) => (
                      <button
                        key={f.value}
                        id={`cat-filter-${f.value}`}
                        type="button"
                        className={`ts-pill ${categoryFilter === f.value ? "ts-pill-active" : ""}`}
                        onClick={() => setCategoryFilter(f.value)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ts-toolbar-right">
                  <button
                    id="toggle-quoted-only"
                    type="button"
                    className={`ts-btn ${quotedOnly ? "ts-btn-active" : ""}`}
                    onClick={() => setQuotedOnly((v) => !v)}
                  >
                    {quotedOnly ? "Quoted only: ON" : "Quoted only"}
                  </button>

                  <select
                    id="market-sort-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="ts-select"
                    aria-label="Sort markets"
                  >
                    <option value="oi">Sort: Open Interest</option>
                    <option value="depth">Sort: Book Depth</option>
                    <option value="spread-asc">Sort: Tightest Spread</option>
                    <option value="spread-desc">Sort: Widest Spread</option>
                    <option value="closing">Sort: Closing Soon</option>
                  </select>
                </div>
              </div>

              <div className={`ts-split ${selectedMarket ? "" : "ts-split-full"}`}>
                <div className="ts-panel">
                  <div className="ts-panel-head">
                    <span className="ts-panel-title">
                      Active Orderbooks ({filteredMarkets.length})
                    </span>
                    <span className="ts-panel-sub">
                      Click any market to inspect depth ladder &amp; fee-adjusted impact
                    </span>
                  </div>
                  <div className="ts-table-wrap">
                    <table className="ts-table">
                      <thead>
                        <tr>
                          <th>Market</th>
                          <th className="ts-num">Bid / Ask (YES)</th>
                          <th className="ts-num">Spread</th>
                          <th className="ts-num">$50 Impact</th>
                          <th className="ts-num">Book Depth</th>
                          <th className="ts-num">On-Chain OI</th>
                          <th className="ts-num">Taker Fee</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMarkets.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="ts-empty">
                              No open markets match the current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredMarkets.map((m) => {
                            const isSelected =
                              selectedMarket?.onchainMarketId.toLowerCase() ===
                              m.onchainMarketId.toLowerCase();
                            const depthTotal = m.totalBidDepthUsd + m.totalAskDepthUsd;
                            return (
                              <tr
                                key={m.onchainMarketId}
                                id={`mkt-row-${m.id}`}
                                className={`ts-row-click ${isSelected ? "ts-row-selected" : ""}`}
                                onClick={() => setSelectedMarketId(m.onchainMarketId)}
                              >
                                <td>
                                  <div className="ts-market-cell">
                                    <div className="ts-market-top">
                                      <span className="ts-series-tag">{m.seriesLabel}</span>
                                      <span className="ts-market-title" title={m.title}>
                                        {m.title}
                                      </span>
                                    </div>
                                    <span className="ts-market-slug mono">
                                      {m.slug}
                                      {m.plannedTradingEnd
                                        ? ` · closes ${fmtRelTime(m.plannedTradingEnd, nowMs)}`
                                        : ""}
                                    </span>
                                  </div>
                                </td>

                                <td className="ts-num mono">
                                  <span className="ts-bid">{fmtCentsFromPpm(m.bestBidPpm)}</span>
                                  <span className="ts-muted"> / </span>
                                  <span className="ts-ask">{fmtCentsFromPpm(m.bestAskPpm)}</span>
                                </td>

                                <td className="ts-num mono">
                                  {m.spreadCents !== null ? (
                                    <span
                                      className={
                                        m.spreadCents <= 4
                                          ? "ts-bid"
                                          : m.spreadCents >= 10
                                            ? "ts-ask"
                                            : ""
                                      }
                                    >
                                      {m.spreadCents.toFixed(1)}¢
                                    </span>
                                  ) : (
                                    <span className="ts-muted">—</span>
                                  )}
                                </td>

                                <td className="ts-num mono">
                                  {m.impactBuy50Cents !== null ? (
                                    fmtCents(m.impactBuy50Cents, true)
                                  ) : (
                                    <span className="ts-muted">Thin</span>
                                  )}
                                </td>

                                <td className="ts-num mono">
                                  {depthTotal > 0 ? fmtCompactUsd(depthTotal) : "—"}
                                </td>

                                <td className="ts-num mono">
                                  {m.openInterestUsd > 0 ? (
                                    <strong>{fmtUsd(m.openInterestUsd)}</strong>
                                  ) : (
                                    <span className="ts-muted">$0.00</span>
                                  )}
                                </td>

                                <td className="ts-num mono">
                                  <span className="ts-badge ts-badge-neutral">
                                    {m.feeRateBps !== null
                                      ? `${(m.feeRateBps / 100).toFixed(1)}%`
                                      : "—"}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {selectedMarket ? (
                  <BookInspector
                    market={selectedMarket}
                    onClose={() => setSelectedMarketId(null)}
                  />
                ) : null}
              </div>
            </>
          ) : null}

          {/* VIEW 2: Settlements & Oracle Tape */}
          {activeTab === "settlements" ? (
            <>
              <div className="ts-toolbar">
                <div className="ts-pills" role="group" aria-label="Settlement filter">
                  {(
                    [
                      ["all", "All Settled"],
                      ["crypto", "Crypto"],
                      ["oil", "Oil"],
                      ["sports", "Sports"],
                      ["ties", "50/50 Ties"],
                    ] as Array<[SettlementFilter, string]>
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      id={`settle-filter-${val}`}
                      type="button"
                      className={`ts-pill ${settlementFilter === val ? "ts-pill-active" : ""}`}
                      onClick={() => setSettlementFilter(val)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <span className="ts-panel-sub mono">
                  Exact integer openPrice/closePrice &amp; official score verification
                </span>
              </div>

              <div className="ts-panel">
                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Market</th>
                        <th className="ts-num">Open → Close / Score</th>
                        <th className="ts-num">Move</th>
                        <th>Outcome</th>
                        <th className="ts-num">Resolve Speed</th>
                        <th>Audit</th>
                        <th className="ts-num">Resolved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSettlements.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="ts-empty">
                            No settled markets match this filter.
                          </td>
                        </tr>
                      ) : (
                        filteredSettlements.map((s) => (
                          <tr key={s.slug}>
                            <td>
                              <div className="ts-market-cell">
                                <div className="ts-market-top">
                                  <span className="ts-series-tag">{s.seriesLabel}</span>
                                  <span className="ts-market-title" title={s.title}>
                                    {s.title}
                                  </span>
                                </div>
                                <span className="ts-market-slug mono">{s.slug}</span>
                              </div>
                            </td>

                            <td className="ts-num mono">
                              {s.openPrice && s.closePrice ? (
                                <>
                                  {fmtPriceValue(s.openPrice)}
                                  <span className="ts-muted"> → </span>
                                  {fmtPriceValue(s.closePrice)}
                                </>
                              ) : s.scoreSummary ? (
                                s.scoreSummary
                              ) : (
                                <span className="ts-muted">—</span>
                              )}
                            </td>

                            <td className="ts-num mono">
                              {s.moveBps !== null ? (
                                <span
                                  className={
                                    s.moveBps > 0 ? "ts-bid" : s.moveBps < 0 ? "ts-ask" : ""
                                  }
                                >
                                  {s.moveBps > 0 ? "+" : ""}
                                  {s.moveBps.toFixed(2)} bp
                                </span>
                              ) : (
                                <span className="ts-muted">—</span>
                              )}
                            </td>

                            <td>
                              <span
                                className={`ts-badge ${
                                  s.isTie
                                    ? "ts-badge-warn"
                                    : s.payoutPpm === 1_000_000
                                      ? "ts-badge-ok"
                                      : "ts-badge-neutral"
                                }`}
                              >
                                {s.outcomeLabel}
                              </span>
                            </td>

                            <td className="ts-num mono">
                              {s.resolutionDelaySec !== null ? `${s.resolutionDelaySec}s` : "—"}
                            </td>

                            <td>
                              <span
                                className={`ts-badge ${
                                  s.verified ? "ts-badge-ok" : "ts-badge-alert"
                                }`}
                              >
                                {s.verified ? "Verified" : "Mismatch"}
                              </span>
                            </td>

                            <td className="ts-num mono ts-muted">
                              {fmtRelTime(s.onchainResolvedAt, nowMs)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}

          {/* VIEW 3: On-Chain Solvency & Contracts */}
          {activeTab === "onchain" ? (
            <>
              <div className="ts-onchain-grid">
                <div className="ts-panel">
                  <div className="ts-panel-head">
                    <span className="ts-panel-title">Monad CollateralVault Proof of Reserves</span>
                    <span
                      className={`ts-badge mono ${
                        snapshot.onchain.solvent ? "ts-badge-ok" : "ts-badge-alert"
                      }`}
                    >
                      Block #{snapshot.onchain.blockNumber.toLocaleString("en-US")}
                    </span>
                  </div>
                  <div className="ts-solvency-box">
                    <div className="ts-eq-row">
                      <span>USDC.balanceOf(CollateralVault)</span>
                      <strong className="mono">{fmtUsd(snapshot.onchain.vaultUsdcUsd, 6)}</strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>
                        Sum of getLockedCollateral ({snapshot.totals.openMarkets} open markets)
                      </span>
                      <strong className="mono">
                        {fmtUsd(snapshot.onchain.totalTradingOiUsd, 6)}
                      </strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>Reserve Delta (Vault − Locked OI)</span>
                      <strong
                        className={`mono ${
                          snapshot.onchain.solvent ? "ts-bid" : "ts-ask"
                        }`}
                      >
                        {snapshot.onchain.solvencyDeltaUsd >= 0 ? "+" : ""}
                        {fmtUsd(snapshot.onchain.solvencyDeltaUsd, 6)}
                      </strong>
                    </div>
                    <div className="ts-eq-row">
                      <span>TinyExchange Contract State</span>
                      <strong
                        className={`mono ${
                          snapshot.onchain.paused ? "ts-ask" : "ts-bid"
                        }`}
                      >
                        {snapshot.onchain.paused ? "Paused" : "Active (1:1 Backed)"}
                      </strong>
                    </div>
                    <p className="ts-canary-detail">
                      Verified live via Monad Mainnet (Chain ID 143) Multicall3 in a single atomic
                      RPC call. Zero API keys or private endpoints are used.
                    </p>
                  </div>
                </div>

                <div className="ts-panel">
                  <div className="ts-panel-head">
                    <span className="ts-panel-title">Top Open Interest Concentration</span>
                    <span className="ts-panel-sub mono">
                      {topOiMarkets.length} markets with OI &gt; $0
                    </span>
                  </div>
                  <div className="ts-oi-bar-list">
                    {topOiMarkets.length === 0 ? (
                      <div className="ts-empty">No open interest locked right now.</div>
                    ) : (
                      topOiMarkets.map((m) => {
                        const sharePct =
                          snapshot.onchain.totalTradingOiUsd > 0
                            ? (m.openInterestUsd / snapshot.onchain.totalTradingOiUsd) * 100
                            : 0;
                        return (
                          <div key={m.onchainMarketId} className="ts-oi-bar-item">
                            <div className="ts-oi-bar-top">
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                                title={m.slug}
                              >
                                <span className="ts-series-tag" style={{ marginRight: 6 }}>
                                  {m.seriesLabel}
                                </span>
                                {m.title}
                              </span>
                              <span className="mono" style={{ flexShrink: 0 }}>
                                {fmtUsd(m.openInterestUsd)} ({sharePct.toFixed(1)}%)
                              </span>
                            </div>
                            <div className="ts-oi-track">
                              <div
                                className="ts-oi-fill"
                                style={{ width: `${Math.max(1.5, Math.min(100, sharePct))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className="ts-panel">
                <div className="ts-panel-head">
                  <span className="ts-panel-title">Monad Mainnet Contract Registry</span>
                  <span className="ts-panel-sub mono">Chain ID {snapshot.onchain.chainId}</span>
                </div>
                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Contract</th>
                        <th>Address</th>
                        <th>Purpose</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        [
                          "TinyExchange (UUPS Proxy)",
                          snapshot.onchain.exchangeAddress,
                          "Order settlement, EIP-712 verification, positions & redemptions",
                        ],
                        [
                          "CollateralVault",
                          snapshot.onchain.vaultAddress,
                          "Pooled USDC backing all open interest across markets",
                        ],
                        [
                          "MarketRegistry",
                          snapshot.onchain.registryAddress,
                          "Canonical market IDs, whitelisted oracles & payouts",
                        ],
                        [
                          "USDC (Collateral)",
                          snapshot.onchain.usdcAddress,
                          "6-decimal ERC-20 settlement collateral",
                        ],
                      ].map(([name, addr, desc]) => (
                        <tr key={name}>
                          <td>
                            <strong>{name}</strong>
                          </td>
                          <td className="mono">
                            <a
                              href={`https://monadvision.com/address/${addr}`}
                              target="_blank"
                              rel="noreferrer"
                              className="ts-addr-link"
                            >
                              {addr}
                            </a>
                          </td>
                          <td className="ts-muted">{desc}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </main>

      <footer className="ts-footer">
        <div className="ts-container ts-footer-inner">
          <span>
            TinyScope — Community-built, 100% read-only analytics using public Tiny APIs
            (api.tiny.xyz, feed.tiny.xyz, trade.tiny.xyz) &amp; Monad RPC.
          </span>
          <span className="mono">
            No API keys · No private endpoints · Cached 10s edge SWR
          </span>
        </div>
      </footer>
    </div>
  );
}
