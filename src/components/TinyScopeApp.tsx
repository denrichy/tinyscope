"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { setCachedSnapshot } from "@/lib/snapshot-store";
import type { MarketCategory, MarketRow, TinyScopeSnapshot } from "@/lib/types";
import { BookInspector } from "./BookInspector";
import { HalftoneHeroCard } from "./HalftoneHeroCard";
import { ScrollReveal, useRowScrollReveal } from "./Reveal";
import {
  SmoothScroll,
  refreshSmoothScroll,
  smoothScrollToTop,
  stopSmoothScrollInertia,
} from "./SmoothScroll";
import { StartLab } from "./StartLab";
import {
  fmtCents,
  fmtCentsFromPpm,
  fmtCompactUsd,
  fmtPriceValue,
  fmtRelTime,
  fmtSignedUsd,
  fmtUsd,
} from "./Formatters";

export type TinyScopeView = "home" | "all-markets" | "all-settlements" | "start";
export type ActiveTab = "liquidity" | "settlements" | "onchain" | "start";
export type SortKey = "oi" | "depth" | "spread-asc" | "spread-desc" | "closing";
export type SettlementFilter = "all" | "crypto" | "oil" | "sports" | "ties";
type ThemeMode = "light" | "dark";

interface TinyScopeAppProps {
  initialSnapshot: TinyScopeSnapshot;
  view?: TinyScopeView;
  initialTab?: ActiveTab;
  initialCategory?: "all" | MarketCategory;
  initialSearch?: string;
  initialQuotedOnly?: boolean;
  initialSort?: SortKey;
  initialSettlementFilter?: SettlementFilter;
}

const MARKET_PAGE_SIZE = 15;
const SETTLEMENT_PAGE_SIZE = 15;

type HeroTab = "liquidity" | "settlements" | "onchain";

const HERO_COPY: Record<
  HeroTab,
  { title: string; subtitle: string; eyebrow: string }
> = {
  liquidity: {
    title: "Live market liquidity.",
    subtitle: "Real-time orderbooks, spreads, and fee-adjusted impact across Tiny Exchange.",
    eyebrow: "PUBLIC MICROSTRUCTURE",
  },
  settlements: {
    title: "Verified oracle settlements.",
    subtitle: "Every recent outcome recomputed from raw oracle prices and official final scores.",
    eyebrow: "ORACLE VERIFICATION",
  },
  onchain: {
    title: "On-chain proof of reserves.",
    subtitle: "Atomic Monad Mainnet CollateralVault reconciliation via Multicall3.",
    eyebrow: "MONAD MAINNET (CHAIN 143)",
  },
};

export function TinyScopeApp({
  initialSnapshot,
  view = "home",
  initialTab = "liquidity",
  initialCategory = "all",
  initialSearch = "",
  initialQuotedOnly = false,
  initialSort = "oi",
  initialSettlementFilter = "all",
}: TinyScopeAppProps) {
  const router = useRouter();
  const isAllMarkets = view === "all-markets";
  const isAllSettlements = view === "all-settlements";
  const isStartPage = view === "start";
  const isDirectorySubpage = isAllMarkets || isAllSettlements;
  const isSubpage = view !== "home";

  const [snapshot, setSnapshot] = useState<TinyScopeSnapshot>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    isAllMarkets
      ? "liquidity"
      : isAllSettlements
        ? "settlements"
        : isStartPage
          ? "start"
          : initialTab,
  );
  const [categoryFilter, setCategoryFilter] = useState<"all" | MarketCategory>(initialCategory);
  const [search, setSearch] = useState(initialSearch);
  const [quotedOnly, setQuotedOnly] = useState(initialQuotedOnly);
  const [sortBy, setSortBy] = useState<SortKey>(initialSort);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [settlementFilter, setSettlementFilter] =
    useState<SettlementFilter>(initialSettlementFilter);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.parse(initialSnapshot.generatedAt));
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [copiedAddr, setCopiedAddr] = useState<string | null>(null);

  const marketsBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const settlementsBodyRef = useRef<HTMLTableSectionElement | null>(null);

  const currentTab: ActiveTab = isAllMarkets
    ? "liquidity"
    : isAllSettlements
      ? "settlements"
      : isStartPage
        ? "start"
        : activeTab;

  // Keep client snapshot store updated so navigating to /markets or /settlements is instant
  useEffect(() => {
    setCachedSnapshot(snapshot);
  }, [snapshot]);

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
      setCachedSnapshot(next);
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

  const visibleMarkets = useMemo(
    () => (isAllMarkets ? filteredMarkets : filteredMarkets.slice(0, MARKET_PAGE_SIZE)),
    [filteredMarkets, isAllMarkets],
  );

  const visibleSettlements = useMemo(
    () =>
      isAllSettlements ? filteredSettlements : filteredSettlements.slice(0, SETTLEMENT_PAGE_SIZE),
    [filteredSettlements, isAllSettlements],
  );

  const visibleMarketsKey = useMemo(
    () => `${view}:${currentTab}:${visibleMarkets.map((m) => m.onchainMarketId).join(",")}`,
    [view, currentTab, visibleMarkets],
  );

  const visibleSettlementsKey = useMemo(
    () => `${view}:${currentTab}:${visibleSettlements.map((s) => s.slug).join(",")}`,
    [view, currentTab, visibleSettlements],
  );

  useRowScrollReveal(marketsBodyRef, visibleMarketsKey);
  useRowScrollReveal(settlementsBodyRef, visibleSettlementsKey);

  // Keep smooth scroll dimensions fresh whenever table size or active tab changes
  useEffect(() => {
    const id = window.requestAnimationFrame(() => refreshSmoothScroll());
    return () => window.cancelAnimationFrame(id);
  }, [visibleMarketsKey, visibleSettlementsKey, currentTab]);

  const allMarketsHref = useMemo(() => {
    const params = new URLSearchParams();
    if (categoryFilter !== "all") params.set("category", categoryFilter);
    if (search.trim()) params.set("q", search.trim());
    if (quotedOnly) params.set("quoted", "1");
    if (sortBy !== "oi") params.set("sort", sortBy);
    const qs = params.toString();
    return qs ? `/markets?${qs}` : "/markets";
  }, [categoryFilter, search, quotedOnly, sortBy]);

  const allSettlementsHref = useMemo(() => {
    if (settlementFilter === "all") return "/settlements";
    return `/settlements?filter=${encodeURIComponent(settlementFilter)}`;
  }, [settlementFilter]);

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

  const heroTab: HeroTab = currentTab === "start" ? "liquidity" : currentTab;
  const hero = HERO_COPY[heroTab];

  return (
    <div className="ts-shell">
      <SmoothScroll paused={Boolean(selectedMarket)} />
      {/* Slim Sticky Top Bar — Pure Wordmark + Status + Aesthetic Sliding Theme Switch */}
      <header className="ts-topbar">
        <div className="ts-container ts-topbar-inner">
          <div className="ts-brand-wrap">
            {isSubpage ? (
              <Link
                href="/"
                className="ts-wordmark"
                onClick={() => {
                  setCachedSnapshot(snapshot);
                  stopSmoothScrollInertia();
                }}
              >
                TinyScope
              </Link>
            ) : (
              <button
                type="button"
                className="ts-wordmark ts-wordmark-btn"
                onClick={() => smoothScrollToTop()}
              >
                TinyScope
              </button>
            )}
            <span className="ts-brand-meta mono">
              Monad #{snapshot.onchain.blockNumber.toLocaleString("en-US")}
            </span>
          </div>

          <div className="ts-topbar-right">
            <span className="ts-live-chip mono" title="Live Tiny venue status">
              <span
                className={`ts-dot ${
                  snapshot.venue.healthy && !snapshot.onchain.paused ? "ts-dot-ok" : "ts-dot-alert"
                }`}
              />
              {snapshot.onchain.paused ? "Paused" : "Live"}
              {snapshot.venue.latencyMs !== null ? ` · ${snapshot.venue.latencyMs}ms` : ""}
            </span>

            <a
              id="github-repo-link"
              href="https://github.com/denrichy/tinyscope"
              target="_blank"
              rel="noreferrer"
              className="ts-top-link"
            >
              GitHub ↗
            </a>

            {/* Aesthetic Sliding Light/Dark Toggle Switch */}
            <button
              id="toggle-theme-btn"
              type="button"
              role="switch"
              aria-checked={theme === "dark"}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              className="ts-theme-switch"
              onClick={toggleTheme}
            >
              <span className="ts-switch-track-icons" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="2.8" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M8 1.8V3.1M8 12.9V14.2M1.8 8H3.1M12.9 8H14.2M3.6 3.6L4.5 4.5M11.5 11.5L12.4 12.4M12.4 3.6L11.5 4.5M4.5 11.5L3.6 12.4"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M13.2 9.6A5.5 5.5 0 1 1 6.4 2.8a4.3 4.3 0 0 0 6.8 6.8Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>

              <span className="ts-switch-thumb" aria-hidden="true">
                {theme === "light" ? (
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="2.8" stroke="currentColor" strokeWidth="1.5" />
                    <path
                      d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M13.2 9.6A5.5 5.5 0 1 1 6.4 2.8a4.3 4.3 0 0 0 6.8 6.8Z"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="ts-main">
        <div className="ts-container ts-stack">
          {isDirectorySubpage ? (
            /* Minimal Single-Row Subpage Header (/markets or /settlements) */
            <section
              className="ts-subpage-bar ts-mount-reveal"
              style={{ "--enter-delay": "0ms" } as CSSProperties}
              aria-label={isAllMarkets ? "All markets" : "All settlements"}
            >
              <div className="ts-subpage-left">
                <Link
                  id="subpage-back-link"
                  href={isAllSettlements ? "/?tab=settlements" : "/"}
                  className="ts-back-icon-btn"
                  aria-label="Back"
                  onClick={() => {
                    setCachedSnapshot(snapshot);
                    stopSmoothScrollInertia();
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M12.5 8H3.5M7.25 4.25L3.5 8L7.25 11.75"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </Link>
                <h1 className="ts-subpage-title">
                  {isAllMarkets ? "All markets" : "All settlements"}
                </h1>
              </div>

              <button
                id="manual-refresh-btn"
                type="button"
                className="ts-subpage-refresh-btn"
                disabled={refreshing}
                title={refreshError ?? `Updated ${fmtRelTime(snapshot.generatedAt, nowMs)}`}
                onClick={() => void fetchLatest(true)}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  className={refreshing ? "ts-spinning" : ""}
                  aria-hidden="true"
                >
                  <path
                    d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {refreshing ? "Refreshing" : "Refresh"}
              </button>
            </section>
          ) : currentTab === "start" ? null : (
            <>
              {/* Merged Tall Halftone WebGL Hero Card (Title + Description + Refresh) */}
              <div className="ts-mount-hero">
                <HalftoneHeroCard
                  mood={heroTab}
                  eyebrow={hero.eyebrow}
                  title={hero.title}
                  description={hero.subtitle}
                  autoRefresh={autoRefresh}
                  refreshing={refreshing}
                  refreshError={refreshError}
                  updatedLabel={fmtRelTime(snapshot.generatedAt, nowMs)}
                  onToggleAuto={() => setAutoRefresh((v) => !v)}
                  onRefresh={() => void fetchLatest(true)}
                />
              </div>

              {/* 4 Bento Metric Cards (4x1 Desktop, Compact 2x2 Mobile) */}
              <section className="ts-bento-grid" aria-label="Exchange summary">
                <div
                  className="ts-stat-card ts-mount-reveal"
                  style={{ "--enter-delay": "140ms" } as CSSProperties}
                >
                  <div className="ts-stat-top">
                    <span className="ts-stat-label">Book Depth</span>
                    <span className="ts-badge ts-badge-neutral mono">
                      {snapshot.totals.quotedMarkets}/{snapshot.totals.openMarkets}
                    </span>
                  </div>
                  <div className="ts-stat-value mono">
                    {fmtCompactUsd(snapshot.totals.totalBookDepthUsd)}
                  </div>
                  <div className="ts-stat-sub">Two-sided resting depth</div>
                </div>

                <div
                  className="ts-stat-card ts-mount-reveal"
                  style={{ "--enter-delay": "250ms" } as CSSProperties}
                >
                  <div className="ts-stat-top">
                    <span className="ts-stat-label">Spread</span>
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
                  <div className="ts-stat-sub">Median · Crypto, Oil, Sports</div>
                </div>

                <div
                  className="ts-stat-card ts-mount-reveal"
                  style={{ "--enter-delay": "360ms" } as CSSProperties}
                >
                  <div className="ts-stat-top">
                    <span className="ts-stat-label">Oracle Finality</span>
                    <span className="ts-badge ts-badge-ok mono">
                      {snapshot.totals.verifiedSettlements}/{snapshot.totals.totalSettlements}
                    </span>
                  </div>
                  <div className="ts-stat-value mono">
                    {snapshot.totals.medianResolutionSec !== null
                      ? `${snapshot.totals.medianResolutionSec.toFixed(1)}s`
                      : "—"}
                  </div>
                  <div className="ts-stat-sub">Verified on-chain settle</div>
                </div>

                <div
                  className="ts-stat-card ts-mount-reveal"
                  style={{ "--enter-delay": "470ms" } as CSSProperties}
                >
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
                    Vault · {fmtSignedUsd(snapshot.onchain.solvencyDeltaUsd, 2)} delta
                  </div>
                </div>
              </section>
            </>
          )}

          {/* VIEW 1: Markets & Liquidity (100% Full Width; Click Any Row Opens Distinct Drawer!) */}
          {currentTab === "liquidity" ? (
            <div key={`tab-liquidity-${view}`} className="ts-tab-stage">
              <div
                className="ts-toolbar ts-mount-reveal"
                style={{ "--enter-delay": isSubpage ? "160ms" : "420ms" } as CSSProperties}
              >
                <div className="ts-toolbar-top">
                  <div className="ts-search-wrap">
                    <span className="ts-search-icon" aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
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

                  <div className="ts-toolbar-right">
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
              </div>

              <div
                className="ts-card ts-mount-reveal"
                style={{ "--enter-delay": isSubpage ? "240ms" : "540ms" } as CSSProperties}
              >
                {!isAllMarkets ? (
                  <div className="ts-card-head">
                    <span className="ts-card-title">
                      Active Orderbooks ({filteredMarkets.length})
                    </span>
                    <span className="ts-card-sub">
                      Tap any market to open its live depth ladder &amp; impact simulator
                    </span>
                  </div>
                ) : null}

                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Market</th>
                        <th className="ts-center">Bid / Ask</th>
                        <th className="ts-center">Spread</th>
                        <th className="ts-num">$50 Impact</th>
                        <th className="ts-num">Book Depth</th>
                        <th className="ts-num">On-Chain OI</th>
                        <th className="ts-center">Action</th>
                      </tr>
                    </thead>
                    <tbody ref={marketsBodyRef}>
                      {visibleMarkets.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="ts-empty">
                            No open markets match the current filter.
                          </td>
                        </tr>
                      ) : (
                        visibleMarkets.map((m) => {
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
                              data-row-reveal=""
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

                              <td className="ts-center mono">
                                <span className="ts-quote-pair">
                                  <span className="ts-pos ts-quote-bid">
                                    {fmtCentsFromPpm(m.bestBidPpm)}
                                  </span>
                                  <span className="ts-muted ts-quote-sep">/</span>
                                  <span className="ts-neg ts-quote-ask">
                                    {fmtCentsFromPpm(m.bestAskPpm)}
                                  </span>
                                </span>
                              </td>

                              <td className="ts-center mono">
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

                              <td className="ts-center">
                                <span className="ts-inspect-cue">Simulate ›</span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {!isAllMarkets && filteredMarkets.length > MARKET_PAGE_SIZE ? (
                  <div className="ts-table-more-bar">
                    <span className="ts-table-more-meta mono">
                      Showing {visibleMarkets.length} of {filteredMarkets.length} markets
                    </span>
                    <Link
                      id="markets-view-all-link"
                      href={allMarketsHref}
                      className="ts-see-more-btn"
                      onClick={() => {
                        setCachedSnapshot(snapshot);
                        stopSmoothScrollInertia();
                      }}
                    >
                      View all markets
                      <span className="ts-see-more-count mono">{filteredMarkets.length}</span>
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M3.5 8H12.5M8.75 4.25L12.5 8L8.75 11.75"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </Link>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* VIEW 2: Settlements & Oracle Verification */}
          {currentTab === "settlements" ? (
            <div key={`tab-settlements-${view}`} className="ts-tab-stage">
              <div
                className="ts-toolbar-top ts-mount-reveal"
                style={{ "--enter-delay": isSubpage ? "160ms" : "360ms" } as CSSProperties}
              >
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
                {!isAllSettlements ? (
                  <span className="ts-card-sub mono">
                    Recomputed from integer openPrice/closePrice &amp; official scores
                  </span>
                ) : null}
              </div>

              <div
                className="ts-card ts-mount-reveal"
                style={{ "--enter-delay": isSubpage ? "240ms" : "480ms" } as CSSProperties}
              >
                <div className="ts-table-wrap">
                  <table className="ts-table">
                    <thead>
                      <tr>
                        <th>Market</th>
                        <th className="ts-center">Open → Close / Score</th>
                        <th className="ts-num">Move</th>
                        <th className="ts-center">Outcome</th>
                        <th className="ts-num">Finality</th>
                        <th className="ts-center">Audit</th>
                        <th className="ts-num">Resolved</th>
                      </tr>
                    </thead>
                    <tbody ref={settlementsBodyRef}>
                      {visibleSettlements.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="ts-empty">
                            No settled markets match this filter.
                          </td>
                        </tr>
                      ) : (
                        visibleSettlements.map((s) => (
                          <tr key={s.slug} data-row-reveal="">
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

                            <td className="ts-center mono">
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

                            <td className="ts-center">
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

                            <td className="ts-center">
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

                {!isAllSettlements && filteredSettlements.length > SETTLEMENT_PAGE_SIZE ? (
                  <div className="ts-table-more-bar">
                    <span className="ts-table-more-meta mono">
                      Showing {visibleSettlements.length} of {filteredSettlements.length} settlements
                    </span>
                    <Link
                      id="settlements-view-all-link"
                      href={allSettlementsHref}
                      className="ts-see-more-btn"
                      onClick={() => {
                        setCachedSnapshot(snapshot);
                        stopSmoothScrollInertia();
                      }}
                    >
                      View all settlements
                      <span className="ts-see-more-count mono">{filteredSettlements.length}</span>
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M3.5 8H12.5M8.75 4.25L12.5 8L8.75 11.75"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </Link>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* VIEW 3: On-Chain Solvency & Contracts */}
          {currentTab === "onchain" ? (
            <div key="tab-onchain" className="ts-tab-stage">
              <div className="ts-solvency-grid">
                <ScrollReveal delayMs={0}>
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
                            {fmtSignedUsd(snapshot.onchain.solvencyDeltaUsd, 6)}
                          </strong>
                        </div>
                      </div>

                      <p className="ts-footnote">
                        Reconciled live on Monad Mainnet (Chain ID 143) via a single atomic Multicall3
                        batch. Any positive delta reflects unclaimed winning payouts safely held in
                        the vault until redeemed.
                      </p>
                    </div>
                  </div>
                </ScrollReveal>

                <ScrollReveal delayMs={160}>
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
                </ScrollReveal>
              </div>

              <ScrollReveal delayMs={120}>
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
                          <th className="ts-center">Copy</th>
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
                            <td className="ts-center">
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
              </ScrollReveal>
            </div>
          ) : null}

          {/* VIEW 4: Interactive Beginner Start Lab (/start & 04 Start Tab) */}
          {currentTab === "start" ? (
            <div key={`tab-start-${view}`} className="ts-tab-stage">
              <StartLab
                snapshot={snapshot}
                nowMs={nowMs}
                onJumpToTab={(target) => {
                  setCachedSnapshot(snapshot);
                  if (isSubpage) {
                    stopSmoothScrollInertia();
                    router.push(target === "liquidity" ? "/" : `/?tab=${target}`);
                  } else {
                    setActiveTab(target);
                    smoothScrollToTop();
                  }
                }}
              />
            </div>
          ) : null}
        </div>
      </main>

      {/* Floating Bottom Pill Navigation Dock */}
      <div className="ts-dock-wrap">
        <nav className="ts-dock" role="tablist" aria-label="TinyScope sections">
          {isSubpage && !isAllMarkets ? (
            <Link
              id="tab-liquidity"
              href={isStartPage ? "/" : "/markets"}
              className="ts-dock-btn"
              onClick={() => {
                setCachedSnapshot(snapshot);
                stopSmoothScrollInertia();
              }}
            >
              <span className="ts-dock-num mono">01</span>
              Markets
            </Link>
          ) : (
            <button
              id="tab-liquidity"
              type="button"
              role="tab"
              aria-selected={currentTab === "liquidity"}
              className={`ts-dock-btn ${currentTab === "liquidity" ? "ts-dock-btn-active" : ""}`}
              onClick={() => {
                if (!isSubpage) setActiveTab("liquidity");
                smoothScrollToTop();
              }}
            >
              <span className="ts-dock-num mono">01</span>
              Markets
            </button>
          )}

          {isSubpage && !isAllSettlements ? (
            <Link
              id="tab-settlements"
              href={isStartPage ? "/?tab=settlements" : "/settlements"}
              className="ts-dock-btn"
              onClick={() => {
                setCachedSnapshot(snapshot);
                stopSmoothScrollInertia();
              }}
            >
              <span className="ts-dock-num mono">02</span>
              Settlements
            </Link>
          ) : (
            <button
              id="tab-settlements"
              type="button"
              role="tab"
              aria-selected={currentTab === "settlements"}
              className={`ts-dock-btn ${currentTab === "settlements" ? "ts-dock-btn-active" : ""}`}
              onClick={() => {
                if (!isSubpage) setActiveTab("settlements");
                smoothScrollToTop();
              }}
            >
              <span className="ts-dock-num mono">02</span>
              Settlements
            </button>
          )}

          {isSubpage ? (
            <Link
              id="tab-onchain"
              href="/?tab=onchain"
              className="ts-dock-btn"
              onClick={() => {
                setCachedSnapshot(snapshot);
                stopSmoothScrollInertia();
              }}
            >
              <span className="ts-dock-num mono">03</span>
              Solvency
              {snapshot.onchain.solvent ? <span className="ts-dock-dot" aria-hidden="true" /> : null}
            </Link>
          ) : (
            <button
              id="tab-onchain"
              type="button"
              role="tab"
              aria-selected={currentTab === "onchain"}
              className={`ts-dock-btn ${currentTab === "onchain" ? "ts-dock-btn-active" : ""}`}
              onClick={() => {
                setActiveTab("onchain");
                smoothScrollToTop();
              }}
            >
              <span className="ts-dock-num mono">03</span>
              Solvency
              {snapshot.onchain.solvent ? <span className="ts-dock-dot" aria-hidden="true" /> : null}
            </button>
          )}

          {isSubpage && !isStartPage ? (
            <Link
              id="tab-start"
              href="/start"
              className="ts-dock-btn"
              onClick={() => {
                setCachedSnapshot(snapshot);
                stopSmoothScrollInertia();
              }}
            >
              <span className="ts-dock-num mono">04</span>
              Start
            </Link>
          ) : (
            <button
              id="tab-start"
              type="button"
              role="tab"
              aria-selected={currentTab === "start"}
              className={`ts-dock-btn ${currentTab === "start" ? "ts-dock-btn-active" : ""}`}
              onClick={() => {
                if (!isSubpage) setActiveTab("start");
                smoothScrollToTop();
              }}
            >
              <span className="ts-dock-num mono">04</span>
              Start
            </button>
          )}
        </nav>
      </div>

      {/* Distinct On-Click Orderbook & Impact Simulator Sheet (Per Market) */}
      {selectedMarket ? (
        <BookInspector market={selectedMarket} onClose={() => setSelectedMarketId(null)} />
      ) : null}
    </div>
  );
}
