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
type ThemeMode = "light" | "dark";

const HERO_COPY: Record<ActiveTab, { title: string; subtitle: string }> = {
  liquidity: {
    title: "Live market liquidity.",
    subtitle: "Real-time orderbooks, spreads, and fee-adjusted impact across Tiny Exchange.",
  },
  settlements: {
    title: "Verified oracle settlements.",
    subtitle: "Every recent outcome recomputed from raw oracle prices and official final scores.",
  },
  onchain: {
    title: "On-chain proof of reserves.",
    subtitle: "Atomic Monad Mainnet CollateralVault reconciliation via Multicall3.",
  },
};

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
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [copiedAddr, setCopiedAddr] = useState<string | null>(null);

  // Sync saved theme preference cleanly after hydration
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("tinyscope-theme");
      if (saved === "dark" || saved === "light") {
        document.documentElement.dataset.theme = saved;
        if (saved === "dark") {
          window.requestAnimationFrame(() => setTheme("dark"));
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      try {
        window.localStorage.setItem("tinyscope-theme", next);
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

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

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchLatest(false);
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchLatest]);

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

  const maxMarketDepthUsd = useMemo(() => {
    let max = 1;
    for (const m of filteredMarkets) {
      const d = m.totalBidDepthUsd + m.totalAskDepthUsd;
      if (d > max) max = d;
    }
    return max;
  }, [filteredMarkets]);

  const tightestSpread = useMemo(() => {
    let min: number | null = null;
    for (const m of snapshot.markets) {
      if (m.spreadCents !== null && m.spreadCents > 0) {
        if (min === null || m.spreadCents < min) min = m.spreadCents;
      }
    }
    return min;
  }, [snapshot.markets]);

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
      .slice(0, 10);
  }, [snapshot.markets]);

  function copyAddress(addr: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(addr).then(() => {
        setCopiedAddr(addr);
        setTimeout(() => setCopiedAddr(null), 1500);
      });
    }
  }

  const hero = HERO_COPY[activeTab];

  return (
    <div className="ts-layout">
      {/* Desktop Left Sidebar */}
      <aside className="ts-sidebar" aria-label="TinyScope Navigation">
        <div className="ts-brand">
          <div className="ts-brand-left">
            <span className="ts-brand-mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.4" opacity="0.35" />
                <path
                  d="M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
                <circle cx="8" cy="8" r="2" fill="#1CD87A" />
              </svg>
            </span>
            <span className="ts-brand-name">TinyScope</span>
          </div>
          <span className="ts-brand-tag">Public</span>
        </div>

        <button
          id="manual-refresh-btn"
          type="button"
          className="ts-cta-pill"
          disabled={refreshing}
          onClick={() => void fetchLatest(true)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={refreshing ? { opacity: 0.7 } : undefined}
          >
            <path
              d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {refreshing ? "Refreshing…" : "Refresh live"}
        </button>

        <div className="ts-cta-meta mono">
          {refreshError
            ? `Error: ${refreshError}`
            : `Updated ${fmtRelTime(snapshot.generatedAt, nowMs)}`}
        </div>

        <nav className="ts-nav" role="tablist" aria-label="TinyScope views">
          <button
            id="tab-liquidity"
            type="button"
            role="tab"
            aria-selected={activeTab === "liquidity"}
            className={`ts-nav-item ${activeTab === "liquidity" ? "ts-nav-item-active" : ""}`}
            onClick={() => setActiveTab("liquidity")}
          >
            <span className="ts-nav-item-left">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.5 11.5L6 8L8.5 10.5L13.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Markets
            </span>
            <span className="ts-nav-count mono">{snapshot.totals.openMarkets}</span>
          </button>

          <button
            id="tab-settlements"
            type="button"
            role="tab"
            aria-selected={activeTab === "settlements"}
            className={`ts-nav-item ${activeTab === "settlements" ? "ts-nav-item-active" : ""}`}
            onClick={() => setActiveTab("settlements")}
          >
            <span className="ts-nav-item-left">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3 8.2L6.3 11.5L13 4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Settlements
            </span>
            <span className="ts-nav-count mono">{snapshot.settlements.length}</span>
          </button>

          <button
            id="tab-onchain"
            type="button"
            role="tab"
            aria-selected={activeTab === "onchain"}
            className={`ts-nav-item ${activeTab === "onchain" ? "ts-nav-item-active" : ""}`}
            onClick={() => setActiveTab("onchain")}
          >
            <span className="ts-nav-item-left">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 2L13 4.2V7.8C13 11.1 10.9 13.4 8 14.3C5.1 13.4 3 11.1 3 7.8V4.2L8 2Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
              Solvency
            </span>
            <span className="ts-nav-pill-ok mono">
              {snapshot.onchain.solvent ? "1:1" : "!"}
            </span>
          </button>
        </nav>

        <div className="ts-sidebar-spacer" />

        <div className="ts-venue-card">
          <div className="ts-venue-row">
            <span className="ts-venue-status">
              <span
                className={`ts-dot ${
                  snapshot.venue.healthy && !snapshot.onchain.paused ? "ts-dot-ok" : "ts-dot-alert"
                }`}
              />
              {snapshot.onchain.paused ? "Paused" : "Venue Live"}
            </span>
            <span className="mono ts-muted">
              {snapshot.venue.latencyMs !== null ? `${snapshot.venue.latencyMs}ms` : "—"}
            </span>
          </div>
          <div className="ts-venue-row mono ts-muted">
            <span>Monad</span>
            <span>#{snapshot.onchain.blockNumber.toLocaleString("en-US")}</span>
          </div>
        </div>

        <div className="ts-sidebar-controls">
          <button
            id="toggle-theme-btn"
            type="button"
            className="ts-mini-btn"
            onClick={toggleTheme}
            aria-label="Toggle light and dark theme"
          >
            {theme === "light" ? (
              <>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M13.2 9.6A5.5 5.5 0 1 1 6.4 2.8a4.3 4.3 0 0 0 6.8 6.8Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
                Dark
              </>
            ) : (
              <>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M8 1.5V3M8 13V14.5M1.5 8H3M13 8H14.5M3.4 3.4L4.5 4.5M11.5 11.5L12.6 12.6M12.6 3.4L11.5 4.5M4.5 11.5L3.4 12.6"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
                Light
              </>
            )}
          </button>

          <button
            id="toggle-auto-refresh"
            type="button"
            className={`ts-mini-btn mono ${autoRefresh ? "ts-mini-btn-active" : ""}`}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            {autoRefresh ? "15s: ON" : "15s: OFF"}
          </button>
        </div>

        <div className="ts-sidebar-links">
          <a
            id="github-repo-link"
            href="https://github.com/denrichy/tinyscope"
            target="_blank"
            rel="noreferrer"
          >
            GitHub ↗
          </a>
          <a href="https://tiny.xyz" target="_blank" rel="noreferrer">
            tiny.xyz ↗
          </a>
          <span>Read-only</span>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="ts-mobile-bar">
        <div className="ts-mobile-top">
          <div className="ts-brand-left">
            <span className="ts-brand-mark" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.4" opacity="0.35" />
                <circle cx="8" cy="8" r="2" fill="#1CD87A" />
              </svg>
            </span>
            <span className="ts-brand-name">TinyScope</span>
          </div>
          <div className="ts-mobile-actions">
            <button type="button" className="ts-mini-btn" onClick={toggleTheme}>
              {theme === "light" ? "Dark" : "Light"}
            </button>
            <button
              type="button"
              className="ts-mini-btn"
              disabled={refreshing}
              onClick={() => void fetchLatest(true)}
            >
              {refreshing ? "…" : "Refresh"}
            </button>
          </div>
        </div>
        <div className="ts-mobile-tabs">
          {(
            [
              ["liquidity", `Markets (${snapshot.totals.openMarkets})`],
              ["settlements", `Settlements (${snapshot.settlements.length})`],
              ["onchain", "Solvency (1:1)"],
            ] as Array<[ActiveTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              className={`ts-cat-pill ${activeTab === tab ? "ts-cat-pill-active" : ""}`}
              onClick={() => setActiveTab(tab)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Gallery Workspace */}
      <main className="ts-workspace">
        <div className="ts-workspace-inner">
          {/* Editorial Hero Header */}
          <section className="ts-hero">
            <div>
              <h1 className="ts-hero-title">{hero.title}</h1>
              <p className="ts-hero-sub">{hero.subtitle}</p>
            </div>

            {activeTab === "liquidity" ? (
              <div className="ts-search-wrap">
                <span className="ts-search-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                    <circle cx="7.2" cy="7.2" r="4.8" stroke="currentColor" strokeWidth="1.5" />
                    <path
                      d="M11 11L14 14"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                <input
                  id="market-search-input"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ticker, team, or slug…"
                  className="ts-search-input"
                  aria-label="Filter markets"
                />
              </div>
            ) : null}
          </section>

          {/* 4 Spacious Bento Metric Cards */}
          <section className="ts-bento-grid" aria-label="Exchange summary">
            <div className="ts-stat-card">
              <div className="ts-stat-top">
                <span className="ts-stat-label">Visible Book Depth</span>
                <span className="ts-badge ts-badge-neutral mono">
                  {snapshot.totals.quotedMarkets}/{snapshot.totals.openMarkets} live
                </span>
              </div>
              <div className="ts-stat-value mono">
                {fmtCompactUsd(snapshot.totals.totalBookDepthUsd)}
              </div>
              <div className="ts-stat-sub">Resting two-sided orderbook depth</div>
            </div>

            <div className="ts-stat-card">
              <div className="ts-stat-top">
                <span className="ts-stat-label">Median Spread</span>
                {tightestSpread !== null ? (
                  <span className="ts-badge ts-badge-ok mono">
                    Min {tightestSpread.toFixed(1)}¢
                  </span>
                ) : null}
              </div>
              <div className="ts-stat-value mono">
                {snapshot.totals.medianSpreadCents !== null
                  ? `${snapshot.totals.medianSpreadCents.toFixed(1)}¢`
                  : "—"}
              </div>
              <div className="ts-stat-sub">Across Crypto, Oil, NBA, NHL &amp; NFL</div>
            </div>

            <div className="ts-stat-card">
              <div className="ts-stat-top">
                <span className="ts-stat-label">Oracle Finality</span>
                <span className="ts-badge ts-badge-ok mono">
                  {snapshot.totals.verifiedSettlements}/{snapshot.totals.totalSettlements} Verified
                </span>
              </div>
              <div className="ts-stat-value mono">
                {snapshot.totals.medianResolutionSec !== null
                  ? `${snapshot.totals.medianResolutionSec.toFixed(1)}s`
                  : "—"}
              </div>
              <div className="ts-stat-sub">Median close to on-chain settlement</div>
            </div>

            <div className="ts-stat-card">
              <div className="ts-stat-top">
                <span className="ts-stat-label">Vault Solvency</span>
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
              </div>
              <div className="ts-stat-value">
                {snapshot.onchain.solvent ? "100% Backed" : "Check Vault"}
              </div>
              <div className="ts-stat-sub mono">
                Monad Vault · {snapshot.onchain.solvencyDeltaUsd >= 0 ? "+" : ""}
                {fmtUsd(snapshot.onchain.solvencyDeltaUsd, 2)} delta
              </div>
            </div>
          </section>

          {/* VIEW 1: Markets & Liquidity */}
          {activeTab === "liquidity" ? (
            <>
              {/* Single Unified Category Filter + Sort Bar */}
              <div className="ts-controls-row">
                <div className="ts-pills-scroll" role="group" aria-label="Category filter">
                  <button
                    id="cat-filter-all"
                    type="button"
                    className={`ts-cat-pill ${categoryFilter === "all" ? "ts-cat-pill-active" : ""}`}
                    onClick={() => setCategoryFilter("all")}
                  >
                    All
                    <span className="ts-cat-pill-meta mono">{snapshot.totals.openMarkets}</span>
                  </button>

                  {snapshot.categoryRollups.map((r) => (
                    <button
                      key={r.category}
                      id={`cat-filter-${r.category}`}
                      type="button"
                      className={`ts-cat-pill ${
                        categoryFilter === r.category ? "ts-cat-pill-active" : ""
                      }`}
                      onClick={() =>
                        setCategoryFilter((prev) => (prev === r.category ? "all" : r.category))
                      }
                    >
                      {r.label}
                      <span className="ts-cat-pill-meta mono">
                        {r.totalDepthUsd > 0 ? fmtCompactUsd(r.totalDepthUsd) : r.marketCount}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="ts-controls-right">
                  <button
                    id="toggle-quoted-only"
                    type="button"
                    className={`ts-chip-toggle ${quotedOnly ? "ts-chip-toggle-active" : ""}`}
                    onClick={() => setQuotedOnly((v) => !v)}
                  >
                    {quotedOnly ? "Live books: ON" : "Live books only"}
                  </button>

                  <select
                    id="market-sort-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="ts-select"
                    aria-label="Sort markets"
                  >
                    <option value="oi">Sort: Active &amp; OI</option>
                    <option value="depth">Sort: Book Depth</option>
                    <option value="spread-asc">Sort: Tightest Spread</option>
                    <option value="spread-desc">Sort: Widest Spread</option>
                    <option value="closing">Sort: Closing Soon</option>
                  </select>
                </div>
              </div>

              <div className={`ts-split ${selectedMarket ? "" : "ts-split-full"}`}>
                <div className="ts-card">
                  <div className="ts-card-head">
                    <span className="ts-card-title">
                      Active Orderbooks ({filteredMarkets.length})
                    </span>
                    <span className="ts-card-sub">
                      Select any market to inspect depth ladder &amp; slippage
                    </span>
                  </div>

                  <div className="ts-table-wrap">
                    <table className="ts-table">
                      <thead>
                        <tr>
                          <th>Market</th>
                          <th className="ts-num">Bid / Ask</th>
                          <th className="ts-num">Spread</th>
                          <th className="ts-num">$50 Impact</th>
                          <th className="ts-num">Book Depth</th>
                          <th className="ts-num">Open Interest</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMarkets.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="ts-empty">
                              No open markets match the current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredMarkets.map((m) => {
                            const isSelected =
                              selectedMarket?.onchainMarketId.toLowerCase() ===
                              m.onchainMarketId.toLowerCase();
                            const depthTotal = m.totalBidDepthUsd + m.totalAskDepthUsd;
                            const depthPct = Math.min(
                              100,
                              Math.max(4, (depthTotal / maxMarketDepthUsd) * 100),
                            );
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
                                      <span className="ts-series-chip">{m.seriesLabel}</span>
                                      <span className="ts-market-title" title={m.title}>
                                        {m.title}
                                      </span>
                                    </div>
                                    <div className="ts-market-sub mono">
                                      {m.feeRateBps !== null ? (
                                        <span>{(m.feeRateBps / 100).toFixed(1)}% fee</span>
                                      ) : null}
                                      {m.plannedTradingEnd ? (
                                        <span>· closes {fmtRelTime(m.plannedTradingEnd, nowMs)}</span>
                                      ) : null}
                                    </div>
                                  </div>
                                </td>

                                <td className="ts-num mono">
                                  <span className="ts-pos">{fmtCentsFromPpm(m.bestBidPpm)}</span>
                                  <span className="ts-muted"> / </span>
                                  <span className="ts-neg">{fmtCentsFromPpm(m.bestAskPpm)}</span>
                                </td>

                                <td className="ts-num mono">
                                  {m.spreadCents !== null ? (
                                    <span
                                      className={`ts-badge ${
                                        m.spreadCents <= 3
                                          ? "ts-badge-ok"
                                          : m.spreadCents >= 10
                                            ? "ts-badge-alert"
                                            : "ts-badge-neutral"
                                      }`}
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
                                  {depthTotal > 0 ? (
                                    <div className="ts-depth-cell">
                                      <span>{fmtCompactUsd(depthTotal)}</span>
                                      <div className="ts-depth-track">
                                        <div
                                          className="ts-depth-fill"
                                          style={{ width: `${depthPct.toFixed(0)}%` }}
                                        />
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="ts-muted">—</span>
                                  )}
                                </td>

                                <td className="ts-num mono">
                                  {m.openInterestUsd > 0 ? (
                                    <strong>{fmtUsd(m.openInterestUsd)}</strong>
                                  ) : (
                                    <span className="ts-muted">$0.00</span>
                                  )}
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

          {/* VIEW 2: Settlements & Oracle Verification */}
          {activeTab === "settlements" ? (
            <>
              <div className="ts-controls-row">
                <div className="ts-pills-scroll" role="group" aria-label="Settlement filter">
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
                      className={`ts-cat-pill ${
                        settlementFilter === val ? "ts-cat-pill-active" : ""
                      }`}
                      onClick={() => setSettlementFilter(val)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <span className="ts-card-sub mono">
                  Recomputed from integer openPrice/closePrice &amp; official scores
                </span>
              </div>

              <div className="ts-card">
                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Market</th>
                        <th className="ts-num">Open → Close / Score</th>
                        <th className="ts-num">Move</th>
                        <th>Outcome</th>
                        <th className="ts-num">Finality</th>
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
                                  <span className="ts-series-chip">{s.seriesLabel}</span>
                                  <span className="ts-market-title" title={s.title}>
                                    {s.title}
                                  </span>
                                </div>
                                <div className="ts-market-sub mono">{s.slug}</div>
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
                                <strong>{s.scoreSummary}</strong>
                              ) : (
                                <span className="ts-muted">—</span>
                              )}
                            </td>

                            <td className="ts-num mono">
                              {s.moveBps !== null ? (
                                <span
                                  className={
                                    s.moveBps > 0 ? "ts-pos" : s.moveBps < 0 ? "ts-neg" : ""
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
                                {s.verified ? "✓ Verified" : "Mismatch"}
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
              <div className="ts-solvency-grid">
                <div className="ts-card">
                  <div className="ts-card-head">
                    <span className="ts-card-title">Monad CollateralVault Proof of Reserves</span>
                    <span className="ts-badge ts-badge-neutral mono">
                      Block #{snapshot.onchain.blockNumber.toLocaleString("en-US")}
                    </span>
                  </div>
                  <div className="ts-solvency-body">
                    <div
                      className={`ts-reserve-banner ${
                        snapshot.onchain.solvent ? "" : "ts-reserve-banner-alert"
                      }`}
                    >
                      <div>
                        <div className="ts-stat-label">Collateral Coverage</div>
                        <div className="ts-reserve-big">
                          {snapshot.onchain.solvent ? "100.00% · 1:1 Backed" : "Reserve Deficit"}
                        </div>
                      </div>
                      <span
                        className={`ts-badge ${
                          snapshot.onchain.paused ? "ts-badge-alert" : "ts-badge-ok"
                        }`}
                      >
                        {snapshot.onchain.paused ? "Paused" : "Exchange Active"}
                      </span>
                    </div>

                    <div className="ts-eq-list">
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
                          className={`mono ${snapshot.onchain.solvent ? "ts-pos" : "ts-neg"}`}
                        >
                          {snapshot.onchain.solvencyDeltaUsd >= 0 ? "+" : ""}
                          {fmtUsd(snapshot.onchain.solvencyDeltaUsd, 6)}
                        </strong>
                      </div>
                    </div>

                    <p className="ts-footnote">
                      Reconciled live on Monad Mainnet (Chain ID 143) via a single atomic Multicall3
                      batch. Independent community viewer — no API keys or private endpoints used.
                    </p>
                  </div>
                </div>

                <div className="ts-card">
                  <div className="ts-card-head">
                    <span className="ts-card-title">Open Interest Breakdown</span>
                    <span className="ts-card-sub mono">
                      Top {topOiMarkets.length} active markets
                    </span>
                  </div>
                  <div className="ts-oi-list">
                    {topOiMarkets.length === 0 ? (
                      <div className="ts-empty">No open interest locked right now.</div>
                    ) : (
                      topOiMarkets.map((m) => {
                        const sharePct =
                          snapshot.onchain.totalTradingOiUsd > 0
                            ? (m.openInterestUsd / snapshot.onchain.totalTradingOiUsd) * 100
                            : 0;
                        return (
                          <div key={m.onchainMarketId} className="ts-oi-item">
                            <div className="ts-oi-top">
                              <span className="ts-oi-name" title={m.slug}>
                                <span className="ts-series-chip">{m.seriesLabel}</span>
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                                  {m.title}
                                </span>
                              </span>
                              <span className="mono" style={{ flexShrink: 0 }}>
                                {fmtUsd(m.openInterestUsd)} ({sharePct.toFixed(1)}%)
                              </span>
                            </div>
                            <div className="ts-oi-track">
                              <div
                                className="ts-oi-fill"
                                style={{ width: `${Math.max(2, Math.min(100, sharePct))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className="ts-card">
                <div className="ts-card-head">
                  <span className="ts-card-title">Monad Mainnet Contract Registry</span>
                  <span className="ts-card-sub mono">Chain ID {snapshot.onchain.chainId}</span>
                </div>
                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Contract</th>
                        <th>Address</th>
                        <th>Purpose</th>
                        <th className="ts-num">Copy</th>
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
                          <td className="ts-num">
                            <button
                              type="button"
                              className="ts-mini-btn mono"
                              onClick={() => copyAddress(addr)}
                            >
                              {copiedAddr === addr ? "Copied" : "Copy"}
                            </button>
                          </td>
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
    </div>
  );
}
