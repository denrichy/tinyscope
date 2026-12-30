import { CONTRACTS, MONAD_CHAIN_ID, fetchMonadOnChainState } from "./monad";
import { median, simulateMarketBuy } from "./tiny-math";
import type {
  BookLevel,
  CanaryCheck,
  CategoryRollup,
  ConfigGroup,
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
    feeCategory?: string;
    takerFeeBps?: number;
    makerRebatePpm?: number;
  };
  bookParameters?: {
    tickStep?: number;
    takerDelayFloorMs?: number;
  };
  resolutionSource?: {
    provider?: string;
    team_id?: number;
    game_id?: number;
  };
  resolutionMetadata?: {
    result?: {
      hold?: string;
      payout?: number;
      provider_status?: string;
      home?: { score?: number; team_id?: number };
      away?: { score?: number; team_id?: number };
    };
    [key: string]:
      | {
          hold?: string;
          payout?: number;
          provider_status?: string;
          home?: { score?: number; team_id?: number };
          away?: { score?: number; team_id?: number };
        }
      | undefined;
  };
}

interface FeedCard {
  market_id: string;
  state: string;
  market_slug?: string;
  shard?: number;
  trading_mode?: string;
  tick_size?: number;
  fee_rate_bps?: number;
  fee_exponent?: number;
  taker_delay_ms?: number;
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
      fetchJson<{ server_time_ms?: string | number; time_ms?: string | number; ts?: number }>(
        `${TRADE_BASE}/v1/time`,
        6_000,
      ).catch(() => null),
    ]);
    const latencyMs = Math.round(performance.now() - started);
    const statusStr = statusRes?.status ?? (statusRes ? "ok" : "degraded");
    const rawTime = timeRes?.server_time_ms ?? timeRes?.time_ms ?? timeRes?.ts ?? null;
    const serverTimeMs = rawTime !== null ? Number(rawTime) : null;
    const paused = Boolean(statusRes?.paused || statusRes?.trading_enabled === false);

    return {
      status: statusStr,
      healthy: !paused && statusStr !== "degraded",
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

async function fetchFeedCards(
  marketIds: string[],
): Promise<{ cards: Map<string, FeedCard>; unproven: string[] }> {
  const cards = new Map<string, FeedCard>();
  const unproven: string[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < marketIds.length; i += 50) {
    chunks.push(marketIds.slice(i, i + 50));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      fetchJson<{ data?: FeedCard[]; unproven?: string[] }>(
        `${FEED_BASE}/v1/markets?market_id=${chunk.join(",")}`,
      ).catch(() => ({ data: [], unproven: [] })),
    ),
  );

  for (const r of results) {
    for (const c of r.data ?? []) {
      cards.set(c.market_id.toLowerCase(), c);
    }
    if (r.unproven) unproven.push(...r.unproven);
  }

  return { cards, unproven };
}

async function fetchFeedBooks(marketIds: string[]): Promise<Map<string, FeedBookRaw>> {
  const books = new Map<string, FeedBookRaw>();
  const chunks: string[][] = [];
  for (let i = 0; i < marketIds.length; i += 10) {
    chunks.push(marketIds.slice(i, i + 10));
  }

  // Run chunks in parallel with modest concurrency
  const results = await Promise.all(
    chunks.map((chunk) =>
      fetchJson<{ data?: FeedBookRaw[] }>(
        `${FEED_BASE}/v1/books?market_id=${chunk.join(",")}`,
      ).catch(() => ({ data: [] })),
    ),
  );

  for (const r of results) {
    for (const b of r.data ?? []) {
      books.set(b.market_id.toLowerCase(), b);
    }
  }

  return books;
}

function normalizeLevels(
  raw: Array<{ price: number; size: string; orders: number }> | undefined,
  sortDir: "asc" | "desc",
): BookLevel[] {
  if (!raw || raw.length === 0) return [];
  const parsed: BookLevel[] = [];
  for (const item of raw) {
    const shares = Number(item.size) / 1_000_000;
    if (shares > 0 && item.price > 0 && item.price < 1_000_000) {
      parsed.push({
        pricePpm: item.price,
        shares,
        orders: item.orders,
      });
    }
  }
  parsed.sort((a, b) => (sortDir === "asc" ? a.pricePpm - b.pricePpm : b.pricePpm - a.pricePpm));
  return parsed;
}

function verifySettlement(m: SilkroadMarket): {
  verified: boolean;
  moveBps: number | null;
  outcomeLabel: string;
  isTie: boolean;
  scoreSummary: string | null;
} {
  const payout = m.payout ?? 0;
  const isTie = payout > 0 && payout < 1_000_000;

  // Price-based markets (crypto / oil)
  if (m.openPrice && m.closePrice) {
    const op = m.openPrice;
    const cp = m.closePrice;
    let cmp = 0;
    if (op.exponent === cp.exponent) {
      const om = BigInt(op.mantissa);
      const cm = BigInt(cp.mantissa);
      cmp = cm > om ? 1 : cm < om ? -1 : 0;
    } else {
      const ov = Number(op.value);
      const cv = Number(cp.value);
      cmp = cv > ov ? 1 : cv < ov ? -1 : 0;
    }
    const ovNum = Number(op.value);
    const cvNum = Number(cp.value);
    const moveBps = ovNum > 0 ? ((cvNum - ovNum) / ovNum) * 10_000 : null;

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

  // Sports markets — pick the highest-numbered result entry (e.g. result.2 after a score_inconsistent hold)
  const metaEntries = m.resolutionMetadata
    ? Object.entries(m.resolutionMetadata)
        .filter(([k, v]) => (k === "result" || k.startsWith("result.")) && v?.home?.score !== undefined && v?.away?.score !== undefined)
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

async function buildFreshSnapshot(): Promise<TinyScopeSnapshot> {
  const t0 = performance.now();
  const nowMs = Date.now();

  // Stage 1: Fetch Silkroad catalog (TRADING, APPROVED, recent SETTLED) + venue status in parallel
  const [tradingMarkets, approvedMarkets, recentSettledRaw, nbaSettledRaw, nhlSettledRaw, venue] =
    await Promise.all([
      fetchSilkroadMarkets("MARKET_STATUS_TRADING", 4),
      fetchSilkroadMarkets("MARKET_STATUS_APPROVED", 2),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 1),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 5, "seriesId=100033").catch(() => []),
      fetchSilkroadMarkets("MARKET_STATUS_SETTLED", 5, "seriesId=100036").catch(() => []),
      fetchVenueSummary(),
    ]);

  const marketIds = tradingMarkets
    .map((m) => m.onchainMarketId)
    .filter((id): id is string => Boolean(id));

  // Stage 2: Fetch Feed cards, Feed full orderbooks, and Monad Multicall3 on-chain state in parallel
  const [feedCardsRes, feedBooks, onchainRaw] = await Promise.all([
    fetchFeedCards(marketIds),
    fetchFeedBooks(marketIds),
    fetchMonadOnChainState(marketIds),
  ]);

  const { cards: feedCards, unproven } = feedCardsRes;

  // Build enriched market rows
  const markets: MarketRow[] = [];
  let missingInFeedCount = 0;
  let nonNormalStateCount = 0;
  let crossedBookCount = 0;

  for (const m of tradingMarkets) {
    if (!m.onchainMarketId) continue;
    const midLower = m.onchainMarketId.toLowerCase();
    const card = feedCards.get(midLower);
    const book = feedBooks.get(midLower);
    const { category, seriesLabel } = classifyMarket(m.slug);

    if (!card) missingInFeedCount++;
    const state = card?.state ?? "missing";
    const tradingMode = card?.trading_mode ?? "unknown";
    if (card && (state !== "open" || tradingMode !== "normal")) {
      nonNormalStateCount++;
    }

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
    const crossed = bestBidPpm !== null && bestAskPpm !== null && bestBidPpm >= bestAskPpm;
    if (crossed) crossedBookCount++;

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
      state,
      tradingMode,
      takerDelayMs: card?.taker_delay_ms ?? null,
      takerDelayFloorMs: m.bookParameters?.takerDelayFloorMs ?? 0,
      feeRateBps,
      feeExponent,
      makerRebatePpm: m.feeTerms?.makerRebatePpm ?? null,
      tickSizePpm: card?.tick_size ?? null,
      feeCategory: m.feeTerms?.feeCategory ?? (category === "oil" ? "commodities" : "unknown"),
      shard: card?.shard ?? null,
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
      crossed,
      openInterestUsd,
      bids: bids.slice(0, 8),
      asks: asks.slice(0, 8),
    });
  }

  // Sort default markets: highest OI first, then active quoted spreads, then slug
  markets.sort((a, b) => {
    if (b.openInterestUsd !== a.openInterestUsd) return b.openInterestUsd - a.openInterestUsd;
    const aQuoted = a.spreadCents !== null ? 1 : 0;
    const bQuoted = b.spreadCents !== null ? 1 : 0;
    if (bQuoted !== aQuoted) return bQuoted - aQuoted;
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

  // Config & Delay Matrix grouping
  const groupMap = new Map<
    string,
    {
      groupLabel: string;
      feeCategory: string;
      takerDelayMs: number | null;
      takerDelayFloorMs: number;
      feeRateBps: number | null;
      feeExponent: number;
      makerRebatePpm: number | null;
      tickSizePpm: number | null;
      markets: MarketRow[];
    }
  >();

  for (const m of markets) {
    const groupLabel =
      m.category === "nba"
        ? "NBA"
        : m.category === "nhl"
          ? "NHL"
          : m.category === "nfl"
            ? "NFL"
            : m.category === "oil"
              ? "Oil (2m / 15m / 1h)"
              : m.category.startsWith("crypto-")
                ? `Crypto ${m.category.replace("crypto-", "")}`
                : "Other";

    const key = [
      groupLabel,
      m.takerDelayMs ?? "null",
      m.takerDelayFloorMs,
      m.feeRateBps ?? "null",
      m.feeExponent,
      m.makerRebatePpm ?? "null",
      m.tickSizePpm ?? "null",
    ].join("|");

    const existing = groupMap.get(key);
    if (existing) {
      existing.markets.push(m);
    } else {
      groupMap.set(key, {
        groupLabel,
        feeCategory: m.feeCategory,
        takerDelayMs: m.takerDelayMs,
        takerDelayFloorMs: m.takerDelayFloorMs,
        feeRateBps: m.feeRateBps,
        feeExponent: m.feeExponent,
        makerRebatePpm: m.makerRebatePpm,
        tickSizePpm: m.tickSizePpm,
        markets: [m],
      });
    }
  }

  // Detect label groups that have multiple distinct takerDelayMs configs
  const delaysByLabel = new Map<string, Set<number | null>>();
  for (const g of groupMap.values()) {
    const set = delaysByLabel.get(g.groupLabel) ?? new Set<number | null>();
    set.add(g.takerDelayMs);
    delaysByLabel.set(g.groupLabel, set);
  }

  const configGroups: ConfigGroup[] = Array.from(groupMap.entries())
    .map(([key, g]) => {
      const spreads = g.markets
        .map((m) => m.spreadCents)
        .filter((x): x is number => x !== null && x > 0);
      const avgSpread =
        spreads.length > 0 ? spreads.reduce((a, b) => a + b, 0) / spreads.length : null;
      return {
        key,
        groupLabel: g.groupLabel,
        feeCategory: g.feeCategory,
        takerDelayMs: g.takerDelayMs,
        takerDelayFloorMs: g.takerDelayFloorMs,
        feeRateBps: g.feeRateBps,
        feeExponent: g.feeExponent,
        makerRebatePpm: g.makerRebatePpm,
        tickSizePpm: g.tickSizePpm,
        marketCount: g.markets.length,
        totalOiUsd: g.markets.reduce((s, m) => s + m.openInterestUsd, 0),
        avgSpreadCents: avgSpread,
        sampleSlugs: g.markets.slice(0, 3).map((m) => m.slug),
        hasDelaySplit: (delaysByLabel.get(g.groupLabel)?.size ?? 0) > 1,
      };
    })
    .sort((a, b) => a.groupLabel.localeCompare(b.groupLabel) || (a.takerDelayMs ?? 0) - (b.takerDelayMs ?? 0));

function formatMarketTitle(m: SilkroadMarket, seriesLabel: string): string {
  const raw = m.title ?? m.slug;
  // Turn verbose "Will BTC go up from Dec 30, 2026, 00:02 UTC to Dec 30, 2026, 00:04 UTC?"
  // into crisp "BTC Up/Down · 00:02–00:04 UTC"
  const upDownMatch = raw.match(
    /^Will\s+([A-Za-z0-9]+)\s+go up from\s+.*?(\d{2}:\d{2})\s+UTC\s+to\s+.*?(\d{2}:\d{2})\s+UTC\??$/i,
  );
  if (upDownMatch) {
    return `${upDownMatch[1]} Up/Down · ${upDownMatch[2]}–${upDownMatch[3]} UTC`;
  }
  // Turn "Will Memphis Grizzlies beat San Antonio Spurs?" into "Memphis Grizzlies vs San Antonio Spurs"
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
    hadHold: Boolean(m.resolutionMetadata?.result?.hold),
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

  const settlements = mergeSettlements(recentSettledRaw, [...nbaSettledRaw, ...nhlSettledRaw]);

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
    .filter((s) => s.resolutionDelaySec !== null && s.category !== "nba" && s.category !== "nhl" && s.category !== "nfl")
    .map((s) => s.resolutionDelaySec as number);

  // Orphaned APPROVED markets check
  const orphanedApproved = approvedMarkets.filter(
    (m) => m.plannedTradingStart && Date.parse(m.plannedTradingStart) < nowMs - 5 * 60_000,
  );

  // Sports delay uniformity canary
  const sportsMarkets = markets.filter(
    (m) => m.category === "nba" || m.category === "nhl" || m.category === "nfl",
  );
  const sportsDelayCounts = new Map<number, number>();
  for (const sm of sportsMarkets) {
    if (sm.takerDelayMs !== null) {
      sportsDelayCounts.set(sm.takerDelayMs, (sportsDelayCounts.get(sm.takerDelayMs) ?? 0) + 1);
    }
  }
  const sportsDelayEntries = Array.from(sportsDelayCounts.entries()).sort((a, b) => a[0] - b[0]);

  const unverifiedSettlements = settlements.filter((s) => !s.verified);

  // Automated Canary Checks
  const canaries: CanaryCheck[] = [
    {
      id: "vault_solvency",
      label: "CollateralVault Solvency",
      severity: !solvent ? "alert" : Math.abs(solvencyDeltaUsd) > 5 ? "warn" : "ok",
      summary:
        Math.abs(solvencyDeltaUsd) < 0.01
          ? "Exact 1:1 Match ($0.00 delta)"
          : solvent
            ? `+$${solvencyDeltaUsd.toFixed(2)} Vault Surplus`
            : `-$${Math.abs(solvencyDeltaUsd).toFixed(2)} Deficit`,
      detail: `Vault holds $${onchainRaw.vaultUsdcUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC against $${totalTradingOiUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} locked OI across ${markets.length} open markets (Monad block #${onchainRaw.blockNumber.toLocaleString("en-US")}).`,
    },
    {
      id: "sports_delay_uniformity",
      label: "Sports Taker-Delay Parity",
      severity:
        sportsDelayEntries.length > 1
          ? "warn"
          : sportsDelayEntries.some(([ms]) => ms < 150)
            ? "warn"
            : "ok",
      summary:
        sportsDelayEntries.length === 0
          ? "No open sports markets"
          : sportsDelayEntries.length === 1
            ? `Uniform ${sportsDelayEntries[0][0]}ms (${sportsDelayEntries[0][1]} markets)`
            : `Split: ${sportsDelayEntries.map(([ms, cnt]) => `${cnt} @ ${ms}ms`).join(" vs ")}`,
      detail:
        sportsDelayEntries.length > 1
          ? `Active sports markets are running two different taker delays (${sportsDelayEntries.map(([ms, cnt]) => `${cnt} at ${ms}ms`).join(", ")}). Older pre-rollout slates remain on legacy delay settings.`
          : "All active sports markets share a uniform taker_delay_ms setting on feed.tiny.xyz.",
    },
    {
      id: "crossed_books",
      label: "Orderbook Integrity",
      severity: crossedBookCount > 0 ? "alert" : "ok",
      summary:
        crossedBookCount === 0
          ? `0 Crossed Books (${markets.filter((m) => m.spreadCents !== null).length} quoted)`
          : `${crossedBookCount} Crossed Book${crossedBookCount === 1 ? "" : "s"}`,
      detail:
        crossedBookCount === 0
          ? "Every quoted book on feed.tiny.xyz satisfies strict best_bid < best_ask with clean depth."
          : "One or more open books reported best_bid >= best_ask.",
    },
    {
      id: "feed_catalog_parity",
      label: "Silkroad ↔ Feed Parity",
      severity:
        missingInFeedCount > 0 || unproven.length > 0
          ? "alert"
          : nonNormalStateCount > 0
            ? "warn"
            : "ok",
      summary:
        missingInFeedCount === 0 && unproven.length === 0 && nonNormalStateCount === 0
          ? `${markets.length}/${markets.length} Synced`
          : `${missingInFeedCount} missing · ${unproven.length} unproven · ${nonNormalStateCount} non-normal`,
      detail:
        "Verifies every Silkroad MARKET_STATUS_TRADING market exists as open/normal on feed.tiny.xyz.",
    },
    {
      id: "settlement_integrity",
      label: "Oracle Settlement Audit",
      severity: unverifiedSettlements.length > 0 ? "alert" : "ok",
      summary:
        unverifiedSettlements.length === 0
          ? `${settlements.length}/${settlements.length} Verified`
          : `${unverifiedSettlements.length} Payout Mismatch`,
      detail: `Re-computed exact integer openPrice vs closePrice (and sports final scores) against on-chain payout across the last ${settlements.length} settled markets.`,
    },
    {
      id: "orphaned_approved",
      label: "Catalog Lifecycle Hygiene",
      severity: orphanedApproved.length > 0 ? "warn" : "ok",
      summary:
        orphanedApproved.length === 0
          ? "0 Stale Approved Markets"
          : `${orphanedApproved.length} Orphaned Approved Markets`,
      detail:
        orphanedApproved.length > 0
          ? `${orphanedApproved.length} markets remain in MARKET_STATUS_APPROVED past plannedTradingStart (e.g. ${orphanedApproved.slice(0, 2).map((m) => m.slug).join(", ")}).`
          : "All approved markets have valid future start windows.",
    },
  ];

  const canaryAlertCount = canaries.filter((c) => c.severity === "alert").length;
  const canaryWarnCount = canaries.filter((c) => c.severity === "warn").length;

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
      feeRecipientAddress: onchainRaw.feeRecipientAddress,
      ownerAddress: onchainRaw.ownerAddress,
      paused: onchainRaw.paused,
      vaultUsdcUsd: onchainRaw.vaultUsdcUsd,
      totalTradingOiUsd,
      solvencyDeltaUsd,
      solvent,
      cumulativeFeesUsd: onchainRaw.cumulativeFeesUsd,
    },
    totals: {
      openMarkets: markets.length,
      quotedMarkets: markets.filter((m) => m.bestBidPpm !== null && m.bestAskPpm !== null).length,
      totalOiUsd: totalTradingOiUsd,
      totalBookDepthUsd,
      medianSpreadCents: median(allSpreads),
      medianResolutionSec: median(cryptoResDelays),
      orphanedApprovedCount: orphanedApproved.length,
      canaryAlertCount,
      canaryWarnCount,
    },
    categoryRollups,
    markets,
    configGroups,
    canaries,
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
