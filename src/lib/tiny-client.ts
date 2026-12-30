import { CONTRACTS, MONAD_CHAIN_ID, fetchMonadOnChainState } from "./monad";
import { median, simulateMarketBuy } from "./tiny-math";
import type {
  BookLevel,
  CategoryRollup,
  MarketCategory,
  MarketRow,
  SettlementRow,
  TinyScopeSnapshot,
  VenueSummary,
} from "./types";

const SILKROAD_BASE = "https://api.tiny.xyz/v1/silkroad";
const FEED_BASE = "https://feed.tiny.xyz";
const TRADE_BASE = "https://trade.tiny.xyz";

const CACHE_TTL_MS = 10_000;

interface SilkroadPrice {
  value: string;
  mantissa: string;
  exponent: number;
  priceAt?: string;
  feedUpdatedAt?: string;
  capturedAt?: string;
}

interface ResolutionResultEntry {
  payout?: number;
  provider_status?: string;
  home?: { score?: number; team_id?: number };
  away?: { score?: number; team_id?: number };
}

interface SilkroadMarket {
  id: number;
  questionId?: number;
  slug: string;
  title?: string;
  yesLabel?: string;
  noLabel?: string;
  status?: string;
  onchainMarketId?: string;
  createdAt?: string;
  plannedTradingStart?: string;
  plannedTradingEnd?: string;
  exchangeClosedAt?: string;
  onchainResolvedAt?: string;
  payout?: number;
  openPrice?: SilkroadPrice;
  closePrice?: SilkroadPrice;
  feeTerms?: {
    takerFeeBps?: number;
  };
  resolutionSource?: {
    provider?: string;
    team_id?: number;
    game_id?: number;
  };
  resolutionMetadata?: Record<string, ResolutionResultEntry | undefined>;
}

interface FeedCard {
  market_id: string;
  state: string;
  market_slug?: string;
  tick_size?: number;
  fee_rate_bps?: number;
  fee_exponent?: number;
}

interface FeedBookRaw {
  market_id: string;
  bids?: Array<{ price: number; size: string; orders: number }>;
  asks?: Array<{ price: number; size: string; orders: number }>;
  last_trade_price?: number | null;
}

function classifyMarket(slug: string): { category: MarketCategory; seriesLabel: string } {
  const s = slug.toLowerCase();
  if (s.startsWith("oil-")) {
    const tf = s.split("-")[1] ?? "";
    return { category: "oil", seriesLabel: tf ? `OIL ${tf}` : "OIL" };
  }
  if (s.startsWith("nba-")) return { category: "nba", seriesLabel: "NBA" };
  if (s.startsWith("nhl-")) return { category: "nhl", seriesLabel: "NHL" };
  if (s.startsWith("nfl-")) return { category: "nfl", seriesLabel: "NFL" };

  const parts = s.split("-");
  const asset = (parts[0] ?? "").toUpperCase();
  const tf = parts[1] ?? "";
  if (tf === "2m") return { category: "crypto-2m", seriesLabel: `${asset} 2m` };
  if (tf === "15m") return { category: "crypto-15m", seriesLabel: `${asset} 15m` };
  if (tf === "1h") return { category: "crypto-1h", seriesLabel: `${asset} 1h` };

  return { category: "other", seriesLabel: asset || "OTHER" };
}

const CATEGORY_LABELS: Record<MarketCategory, string> = {
  "crypto-2m": "Crypto 2m",
  "crypto-15m": "Crypto 15m",
  "crypto-1h": "Crypto 1h",
  oil: "Oil",
  nba: "NBA",
  nhl: "NHL",
  nfl: "NFL",
  other: "Other",
};

async function fetchJson<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": "TinyScope/1.0", Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return (await res.json()) as T;
}

async function fetchSilkroadMarkets(
  status: string,
  maxPages = 4,
  extraQuery = "",
): Promise<SilkroadMarket[]> {
  const all: SilkroadMarket[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({ status, pageSize: "100" });
    if (cursor) params.set("cursor", cursor);
    const url = `${SILKROAD_BASE}/markets?${params.toString()}${extraQuery ? `&${extraQuery}` : ""}`;
    const data = await fetchJson<{ markets?: SilkroadMarket[]; nextCursor?: string }>(url);
    if (data.markets) all.push(...data.markets);
    cursor = data.nextCursor;
    if (!cursor) break;
  }
  return all;
}

async function fetchVenueSummary(): Promise<VenueSummary> {
  const started = performance.now();
  try {
    const [statusRes, timeRes] = await Promise.all([
      fetchJson<{ status?: string; trading_enabled?: boolean; paused?: boolean }>(
        `${TRADE_BASE}/v1/status`,
        6_000,
      ).catch(() => null),
      fetchJson<{ server_time?: number; serverTime?: number; timestamp?: number }>(
        `${TRADE_BASE}/v1/time`,
        6_000,
      ).catch(() => null),
    ]);
    const latencyMs = Math.round(performance.now() - started);
    const status = statusRes?.status ?? (timeRes ? "ok" : "degraded");
    const serverTimeMs =
      timeRes?.server_time ?? timeRes?.serverTime ?? timeRes?.timestamp ?? null;
    const paused = Boolean(statusRes?.paused || statusRes?.trading_enabled === false);
    return {
      status,
      healthy: status.toLowerCase() === "ok" || status.toLowerCase() === "healthy",
      serverTimeMs,
      latencyMs,
      paused,
    };
  } catch {
    return {
      status: "unreachable",
      healthy: false,
      serverTimeMs: null,
      latencyMs: null,
      paused: false,
    };
  }
}

async function fetchFeedCards(marketIds: string[]): Promise<Map<string, FeedCard>> {
  const cards = new Map<string, FeedCard>();
  const batchSize = 50; // verified feed.tiny.xyz/v1/markets limit
  const batches: string[][] = [];
  for (let i = 0; i < marketIds.length; i += batchSize) {
    batches.push(marketIds.slice(i, i + batchSize));
  }

  const results = await Promise.all(
    batches.map(async (batch) => {
      const qs = batch.map((id) => `market_id=${encodeURIComponent(id)}`).join("&");
      return fetchJson<{ markets?: FeedCard[] }>(`${FEED_BASE}/v1/markets?${qs}`).catch(() => ({
        markets: [],
      }));
    }),
  );

  for (const r of results) {
    for (const c of r.markets ?? []) {
      cards.set(c.market_id.toLowerCase(), c);
    }
  }
  return cards;
}

async function fetchFeedBooks(marketIds: string[]): Promise<Map<string, FeedBookRaw>> {
  const books = new Map<string, FeedBookRaw>();
  const batchSize = 10; // verified feed.tiny.xyz/v1/books limit
  const batches: string[][] = [];
  for (let i = 0; i < marketIds.length; i += batchSize) {
    batches.push(marketIds.slice(i, i + batchSize));
  }

  const concurrency = 6;
  for (let i = 0; i < batches.length; i += concurrency) {
    const slice = batches.slice(i, i + concurrency);
    const chunkRes = await Promise.all(
      slice.map(async (batch) => {
        const qs = batch.map((id) => `market_id=${encodeURIComponent(id)}`).join("&");
        return fetchJson<{ books?: FeedBookRaw[] }>(`${FEED_BASE}/v1/books?${qs}`).catch(() => ({
          books: [],
        }));
      }),
    );
    for (const r of chunkRes) {
      for (const b of r.books ?? []) {
        books.set(b.market_id.toLowerCase(), b);
      }
    }
  }
  return books;
}

function normalizeLevels(
  raw: Array<{ price: number; size: string; orders: number }> | undefined,
  dir: "asc" | "desc",
): BookLevel[] {
  if (!raw || raw.length === 0) return [];
  const levels: BookLevel[] = [];
  for (const r of raw) {
    const shares = Number(r.size) / 1e6;
    if (!Number.isFinite(shares) || shares <= 0) continue;
    levels.push({ pricePpm: r.price, shares, orders: r.orders });
  }
  levels.sort((a, b) => (dir === "asc" ? a.pricePpm - b.pricePpm : b.pricePpm - a.pricePpm));
  return levels;
}

function compareExactPrice(a: SilkroadPrice, b: SilkroadPrice): number {
  const mA = BigInt(a.mantissa);
  const mB = BigInt(b.mantissa);
  if (a.exponent === b.exponent) {
    return mA === mB ? 0 : mA > mB ? 1 : -1;
  }
  if (a.exponent > b.exponent) {
    const scaledA = mA * 10n ** BigInt(a.exponent - b.exponent);
    return scaledA === mB ? 0 : scaledA > mB ? 1 : -1;
  }
  const scaledB = mB * 10n ** BigInt(b.exponent - a.exponent);
  return mA === scaledB ? 0 : mA > scaledB ? 1 : -1;
}

function verifySettlement(m: SilkroadMarket): {
  verified: boolean;
  moveBps: number | null;
  outcomeLabel: string;
  isTie: boolean;
  scoreSummary: string | null;
} {
  const payout = m.payout ?? 0;
  const isTie = payout === 500_000;

  if (m.openPrice && m.closePrice) {
    const cmp = compareExactPrice(m.closePrice, m.openPrice);
    const oNum = Number(m.openPrice.value);
    const cNum = Number(m.closePrice.value);
    const moveBps =
      Number.isFinite(oNum) && Number.isFinite(cNum) && oNum > 0
        ? Number((((cNum - oNum) / oNum) * 10_000).toFixed(2))
        : null;

    const expectedPayout = cmp > 0 ? 1_000_000 : cmp < 0 ? 0 : 500_000;
    const verified = payout === expectedPayout;
    const outcomeLabel =
      payout === 1_000_000
        ? m.yesLabel || "Up"
        : payout === 0
          ? m.noLabel || "Down"
          : `${(payout / 10_000).toFixed(0)}/${(100 - payout / 10_000).toFixed(0)} Split`;
    return { verified, moveBps, outcomeLabel, isTie, scoreSummary: null };
  }

  // Sports markets — read highest-numbered finalized result entry and align score to yesLabel vs noLabel
  const metaEntries = m.resolutionMetadata
    ? Object.entries(m.resolutionMetadata)
        .filter(
          ([k, v]) =>
            (k === "result" || k.startsWith("result.")) &&
            v?.home?.score !== undefined &&
            v?.away?.score !== undefined,
        )
        .sort(([a], [b]) => {
          const na = a === "result" ? 1 : Number(a.split(".")[1] ?? 0);
          const nb = b === "result" ? 1 : Number(b.split(".")[1] ?? 0);
          return nb - na;
        })
    : [];
  const res = metaEntries[0]?.[1] ?? m.resolutionMetadata?.result;
  const tid = m.resolutionSource?.team_id;
  if (res?.home?.score !== undefined && res?.away?.score !== undefined && tid !== undefined) {
    const hs = Number(res.home.score);
    const as = Number(res.away.score);
    let expected = payout;
    let yesScore = hs;
    let noScore = as;
    if (tid === res.home.team_id) {
      expected = hs > as ? 1_000_000 : hs < as ? 0 : 500_000;
      yesScore = hs;
      noScore = as;
    } else if (tid === res.away.team_id) {
      expected = as > hs ? 1_000_000 : as < hs ? 0 : 500_000;
      yesScore = as;
      noScore = hs;
    }
    const statusSuffix =
      res.provider_status && res.provider_status !== "Final" ? ` (${res.provider_status})` : "";
    const scoreSummary = `${yesScore}–${noScore}${statusSuffix}`;
    const outcomeLabel =
      payout === 1_000_000
        ? m.yesLabel || "Yes"
        : payout === 0
          ? m.noLabel || "No"
          : "50/50 Split";
    return {
      verified: payout === expected,
      moveBps: null,
      outcomeLabel,
      isTie,
      scoreSummary,
    };
  }

  const outcomeLabel =
    payout === 1_000_000
      ? m.yesLabel || "Yes"
      : payout === 0
        ? m.noLabel || "No"
        : `${(payout / 10_000).toFixed(0)}/${(100 - payout / 10_000).toFixed(0)} Split`;
  return { verified: true, moveBps: null, outcomeLabel, isTie, scoreSummary: null };
}

function formatMarketTitle(m: SilkroadMarket, seriesLabel: string): string {
  const raw = m.title ?? m.slug;
  const upDownMatch = raw.match(
    /^Will\s+([A-Za-z0-9]+)\s+go up from\s+.*?(\d{2}:\d{2})\s+UTC\s+to\s+.*?(\d{2}:\d{2})\s+UTC\??$/i,
  );
  if (upDownMatch) {
    return `${upDownMatch[1]} Up/Down · ${upDownMatch[2]}–${upDownMatch[3]} UTC`;
  }
  const sportsMatch = raw.match(/^Will\s+(.+?)\s+beat\s+(.+?)\??$/i);
  if (sportsMatch) {
    return `${sportsMatch[1]} vs ${sportsMatch[2]}`;
  }
  return raw || seriesLabel;
}

function buildSettlementRow(m: SilkroadMarket): SettlementRow {
  const { category, seriesLabel } = classifyMarket(m.slug);
  const v = verifySettlement(m);
  let resolutionDelaySec: number | null = null;
  if (m.plannedTradingEnd && m.onchainResolvedAt) {
    const d = (Date.parse(m.onchainResolvedAt) - Date.parse(m.plannedTradingEnd)) / 1000;
    if (Number.isFinite(d) && d >= -10 && d < 86_400) {
      resolutionDelaySec = Number(d.toFixed(1));
    }
  }
  return {
    slug: m.slug,
    title: formatMarketTitle(m, seriesLabel),
    category,
    seriesLabel,
    onchainMarketId: m.onchainMarketId ?? "",
    openPrice: m.openPrice?.value ?? null,
    closePrice: m.closePrice?.value ?? null,
    moveBps: v.moveBps,
    payoutPpm: m.payout ?? 0,
    outcomeLabel: v.outcomeLabel,
    isTie: v.isTie,
    resolutionDelaySec,
    onchainResolvedAt: m.onchainResolvedAt ?? null,
    plannedTradingEnd: m.plannedTradingEnd ?? null,
    verified: v.verified,
    scoreSummary: v.scoreSummary,
  };
}

function mergeSettlements(
  recentRaw: SilkroadMarket[],
  sportsRaw: SilkroadMarket[],
): SettlementRow[] {
  const byResolvedDesc = (a: SettlementRow, b: SettlementRow) => {
    const ta = a.onchainResolvedAt ? Date.parse(a.onchainResolvedAt) : 0;
    const tb = b.onchainResolvedAt ? Date.parse(b.onchainResolvedAt) : 0;
    return tb - ta;
  };

  const recentRows = recentRaw.map(buildSettlementRow).sort(byResolvedDesc).slice(0, 48);
  const seen = new Set(recentRows.map((r) => r.slug));

  const sportsRows = sportsRaw
    .map(buildSettlementRow)
    .filter((r) => !seen.has(r.slug))
    .sort(byResolvedDesc)
    .slice(0, 16);

  return [...recentRows, ...sportsRows].sort(byResolvedDesc);
}

async function buildFreshSnapshot(): Promise<TinyScopeSnapshot> {
  const t0 = performance.now();

  // Stage 1: Fetch Silkroad catalog (TRADING, recent SETTLED) + venue status in parallel
  const [tradingMarkets, recentSettledRaw, nbaSettledRaw, nhlSettledRaw, venue] =
    await Promise.all([
      fetchSilkroadMarkets("MARKET_STATUS_TRADING", 4),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 1),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 5, "seriesId=100033").catch(() => []),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 5, "seriesId=100036").catch(() => []),
      fetchVenueSummary(),
    ]);

  const marketIds = tradingMarkets
    .map((m) => m.onchainMarketId)
    .filter((id): id is string => Boolean(id));

  // Stage 2: Fetch Feed cards, Feed orderbooks, and Monad Multicall3 on-chain state in parallel
  const [feedCards, feedBooks, onchainRaw] = await Promise.all([
    fetchFeedCards(marketIds),
    fetchFeedBooks(marketIds),
    fetchMonadOnChainState(marketIds),
  ]);

  const markets: MarketRow[] = [];

  for (const m of tradingMarkets) {
    if (!m.onchainMarketId) continue;
    const midLower = m.onchainMarketId.toLowerCase();
    const card = feedCards.get(midLower);
    const book = feedBooks.get(midLower);
    const { category, seriesLabel } = classifyMarket(m.slug);

    const bids = normalizeLevels(book?.bids, "desc");
    const asks = normalizeLevels(book?.asks, "asc");

    const bestBidPpm = bids[0]?.pricePpm ?? null;
    const bestAskPpm = asks[0]?.pricePpm ?? null;
    const midPpm =
      bestBidPpm !== null && bestAskPpm !== null ? Math.round((bestBidPpm + bestAskPpm) / 2) : null;
    const spreadCents =
      bestBidPpm !== null && bestAskPpm !== null
        ? Number(((bestAskPpm - bestBidPpm) / 10_000).toFixed(2))
        : null;

    const topBidUsd = bids[0] ? (bids[0].shares * bids[0].pricePpm) / 1_000_000 : 0;
    const topAskUsd = asks[0] ? (asks[0].shares * asks[0].pricePpm) / 1_000_000 : 0;
    const totalBidDepthUsd = bids.reduce((acc, l) => acc + (l.shares * l.pricePpm) / 1_000_000, 0);
    const totalAskDepthUsd = asks.reduce((acc, l) => acc + (l.shares * l.pricePpm) / 1_000_000, 0);

    const feeRateBps = card?.fee_rate_bps ?? m.feeTerms?.takerFeeBps ?? null;
    const feeExponent = card?.fee_exponent ?? 1;

    const sim10 =
      asks.length > 0 && feeRateBps !== null
        ? simulateMarketBuy(bids, asks, "yes", 10, feeRateBps, feeExponent)
        : null;
    const sim50 =
      asks.length > 0 && feeRateBps !== null
        ? simulateMarketBuy(bids, asks, "yes", 50, feeRateBps, feeExponent)
        : null;
    const sim100 =
      asks.length > 0 && feeRateBps !== null
        ? simulateMarketBuy(bids, asks, "yes", 100, feeRateBps, feeExponent)
        : null;

    const openInterestUsd = onchainRaw.lockedByMarketId.get(midLower) ?? 0;

    markets.push({
      id: m.id,
      slug: m.slug,
      title: formatMarketTitle(m, seriesLabel),
      category,
      seriesLabel,
      yesLabel: m.yesLabel ?? "Yes",
      noLabel: m.noLabel ?? "No",
      onchainMarketId: m.onchainMarketId,
      createdAt: m.createdAt ?? null,
      plannedTradingStart: m.plannedTradingStart ?? null,
      plannedTradingEnd: m.plannedTradingEnd ?? null,
      openPrice: m.openPrice?.value ?? null,
      state: card?.state ?? "open",
      feeRateBps,
      feeExponent,
      tickSizePpm: card?.tick_size ?? null,
      bestBidPpm,
      bestAskPpm,
      midPpm,
      spreadCents,
      lastTradePricePpm: book?.last_trade_price ?? null,
      topBidUsd,
      topAskUsd,
      totalBidDepthUsd,
      totalAskDepthUsd,
      bidLevels: bids.length,
      askLevels: asks.length,
      impactBuy10Cents: sim10?.fullyFilled && sim10.slippageCents !== null ? sim10.slippageCents : null,
      impactBuy50Cents: sim50?.fullyFilled && sim50.slippageCents !== null ? sim50.slippageCents : null,
      impactBuy100Cents: sim100?.fullyFilled && sim100.slippageCents !== null ? sim100.slippageCents : null,
      openInterestUsd,
      bids: bids.slice(0, 8),
      asks: asks.slice(0, 8),
    });
  }

  // Sort default markets: highest OI first, then deepest book, then slug
  markets.sort((a, b) => {
    if (b.openInterestUsd !== a.openInterestUsd) return b.openInterestUsd - a.openInterestUsd;
    const depthDiff =
      b.totalBidDepthUsd + b.totalAskDepthUsd - (a.totalBidDepthUsd + a.totalAskDepthUsd);
    if (depthDiff !== 0) return depthDiff;
    return a.slug.localeCompare(b.slug);
  });

  // Category rollups
  const catOrder: MarketCategory[] = [
    "crypto-2m",
    "crypto-15m",
    "crypto-1h",
    "oil",
    "nba",
    "nhl",
    "nfl",
    "other",
  ];
  const categoryRollups: CategoryRollup[] = [];
  for (const cat of catOrder) {
    const group = markets.filter((m) => m.category === cat);
    if (group.length === 0 && cat === "other") continue;
    const spreads = group
      .map((m) => m.spreadCents)
      .filter((x): x is number => x !== null && x > 0);
    categoryRollups.push({
      category: cat,
      label: CATEGORY_LABELS[cat],
      marketCount: group.length,
      quotedCount: group.filter((m) => m.bestBidPpm !== null && m.bestAskPpm !== null).length,
      totalOiUsd: group.reduce((s, m) => s + m.openInterestUsd, 0),
      totalDepthUsd: group.reduce((s, m) => s + m.totalBidDepthUsd + m.totalAskDepthUsd, 0),
      medianSpreadCents: median(spreads),
    });
  }

  const settlements = mergeSettlements(recentSettledRaw, [...nbaSettledRaw, ...nhlSettledRaw]);
  const verifiedSettlements = settlements.filter((s) => s.verified).length;

  // Totals & on-chain solvency reconciliation
  const totalTradingOiUsd = markets.reduce((s, m) => s + m.openInterestUsd, 0);
  const totalBookDepthUsd = markets.reduce(
    (s, m) => s + m.totalBidDepthUsd + m.totalAskDepthUsd,
    0,
  );
  const solvencyDeltaUsd = onchainRaw.vaultUsdcUsd - totalTradingOiUsd;
  const solvent = onchainRaw.vaultUsdcUsd + 0.001 >= totalTradingOiUsd;

  const allSpreads = markets
    .map((m) => m.spreadCents)
    .filter((x): x is number => x !== null && x > 0);
  const cryptoResDelays = settlements
    .filter(
      (s) =>
        s.resolutionDelaySec !== null &&
        s.category !== "nba" &&
        s.category !== "nhl" &&
        s.category !== "nfl",
    )
    .map((s) => s.resolutionDelaySec as number);

  return {
    generatedAt: new Date().toISOString(),
    fetchMs: Math.round(performance.now() - t0),
    venue,
    onchain: {
      chainName: "Monad",
      chainId: MONAD_CHAIN_ID,
      blockNumber: onchainRaw.blockNumber,
      exchangeAddress: CONTRACTS.EXCHANGE,
      vaultAddress: CONTRACTS.VAULT,
      registryAddress: CONTRACTS.REGISTRY,
      usdcAddress: CONTRACTS.USDC,
      paused: onchainRaw.paused,
      vaultUsdcUsd: onchainRaw.vaultUsdcUsd,
      totalTradingOiUsd,
      solvencyDeltaUsd,
      solvent,
    },
    totals: {
      openMarkets: markets.length,
      quotedMarkets: markets.filter((m) => m.bestBidPpm !== null && m.bestAskPpm !== null).length,
      totalOiUsd: totalTradingOiUsd,
      totalBookDepthUsd,
      medianSpreadCents: median(allSpreads),
      medianResolutionSec: median(cryptoResDelays),
      verifiedSettlements,
      totalSettlements: settlements.length,
    },
    categoryRollups,
    markets,
    settlements,
  };
}

// Short-TTL in-memory cache + in-flight deduplication so bursts share 1 upstream refresh
let cachedSnapshot: { data: TinyScopeSnapshot; expiresAt: number } | null = null;
let inflightPromise: Promise<TinyScopeSnapshot> | null = null;

export async function getTinyScopeSnapshot(force = false): Promise<TinyScopeSnapshot> {
  const now = Date.now();
  if (!force && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.data;
  }
  if (!force && inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = buildFreshSnapshot()
    .then((snap) => {
      cachedSnapshot = { data: snap, expiresAt: Date.now() + CACHE_TTL_MS };
      return snap;
    })
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}
