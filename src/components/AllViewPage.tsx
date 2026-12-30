"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { getCachedSnapshot, setCachedSnapshot } from "@/lib/snapshot-store";
import type { MarketCategory, TinyScopeSnapshot } from "@/lib/types";
import {
  TinyScopeApp,
  type SettlementFilter,
  type SortKey,
} from "./TinyScopeApp";

interface AllViewPageProps {
  mode: "all-markets" | "all-settlements" | "start";
}

const VALID_CATEGORIES = new Set<MarketCategory>([
  "crypto-2m",
  "crypto-15m",
  "crypto-1h",
  "oil",
  "nba",
  "nhl",
  "nfl",
  "other",
]);

const VALID_SORTS = new Set<SortKey>([
  "oi",
  "depth",
  "spread-asc",
  "spread-desc",
  "closing",
]);

const VALID_SETTLEMENT_FILTERS = new Set<SettlementFilter>([
  "all",
  "crypto",
  "oil",
  "sports",
  "ties",
]);

export function AllViewSkeleton({ mode }: AllViewPageProps) {
  const isMarkets = mode === "all-markets";
  const isStart = mode === "start";
  return (
    <div className="ts-shell">
      <header className="ts-topbar">
        <div className="ts-container ts-topbar-inner">
          <div className="ts-brand-wrap">
            <Link href="/" className="ts-wordmark">
              TinyScope
            </Link>
            <span className="ts-brand-meta mono">Loading live snapshot…</span>
          </div>
        </div>
      </header>
      <main className="ts-main">
        <div className="ts-container ts-stack">
          {!isStart ? (
            <section className="ts-subpage-bar">
              <div className="ts-subpage-left">
                <Link href="/" className="ts-back-icon-btn" aria-label="Back">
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
                  {isMarkets ? "All markets" : "All settlements"}
                </h1>
              </div>
            </section>
          ) : (
            <div className="ts-skeleton-hero" aria-busy="true" />
          )}

          <div className="ts-card ts-skeleton-card" aria-busy="true">
            {Array.from({ length: isStart ? 6 : 10 }).map((_, idx) => (
              <div key={idx} className="ts-skeleton-row" />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

export function AllViewPage({ mode }: AllViewPageProps) {
  const searchParams = useSearchParams();
  const [snapshot, setSnapshot] = useState<TinyScopeSnapshot | null>(() => getCachedSnapshot());
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Sync saved theme on cold load so direct visits to /markets match dark/light mode immediately
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("tinyscope-theme");
      if (saved === "dark" || saved === "light") {
        document.documentElement.dataset.theme = saved;
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    if (snapshot) return;
    let cancelled = false;

    fetch("/api/snapshot", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<TinyScopeSnapshot>;
      })
      .then((next) => {
        if (cancelled) return;
        setCachedSnapshot(next);
        setSnapshot(next);
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load TinyScope snapshot");
      });

    return () => {
      cancelled = true;
    };
  }, [snapshot, retryNonce]);

  if (!snapshot) {
    if (error) {
      return (
        <div className="ts-shell">
          <header className="ts-topbar">
            <div className="ts-container ts-topbar-inner">
              <Link href="/" className="ts-wordmark">
                TinyScope
              </Link>
            </div>
          </header>
          <main className="ts-main">
            <div className="ts-container ts-stack">
              <div className="ts-card ts-table-more-bar">
                <span className="ts-table-more-meta mono">Unable to load live snapshot ({error})</span>
                <button
                  type="button"
                  className="ts-see-more-btn"
                  onClick={() => {
                    setError(null);
                    setRetryNonce((n) => n + 1);
                  }}
                >
                  Retry
                </button>
              </div>
            </div>
          </main>
        </div>
      );
    }
    return <AllViewSkeleton mode={mode} />;
  }

  const rawCategory = searchParams.get("category");
  const initialCategory: "all" | MarketCategory =
    rawCategory && VALID_CATEGORIES.has(rawCategory as MarketCategory)
      ? (rawCategory as MarketCategory)
      : "all";

  const initialSearch = searchParams.get("q") ?? "";
  const initialQuotedOnly = searchParams.get("quoted") === "1";

  const rawSort = searchParams.get("sort");
  const initialSort: SortKey =
    rawSort && VALID_SORTS.has(rawSort as SortKey) ? (rawSort as SortKey) : "oi";

  const rawFilter = searchParams.get("filter");
  const initialSettlementFilter: SettlementFilter =
    rawFilter && VALID_SETTLEMENT_FILTERS.has(rawFilter as SettlementFilter)
      ? (rawFilter as SettlementFilter)
      : "all";

  return (
    <TinyScopeApp
      initialSnapshot={snapshot}
      view={mode}
      initialCategory={initialCategory}
      initialSearch={initialSearch}
      initialQuotedOnly={initialQuotedOnly}
      initialSort={initialSort}
      initialSettlementFilter={initialSettlementFilter}
    />
  );
}
