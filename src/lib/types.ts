export type MarketCategory =
  | "crypto-2m"
  | "crypto-15m"
  | "crypto-1h"
  | "oil"
  | "nba"
  | "nhl"
  | "nfl"
  | "other";

export interface BookLevel {
  /** YES price in parts-per-million (1,000 = 0.1c, 500,000 = 50.0c). */
  pricePpm: number;
  /** Size in whole shares (float derived from micro-shares). */
  shares: number;
  /** Number of resting orders at this price level. */
  orders: number;
}

export interface MarketRow {
  id: number;
  slug: string;
  title: string;
  category: MarketCategory;
  seriesLabel: string;
  yesLabel: string;
  noLabel: string;
  onchainMarketId: string;
  createdAt: string | null;
  plannedTradingStart: string | null;
  plannedTradingEnd: string | null;
  openPrice: string | null;
  state: string;
  tradingMode: string;
  takerDelayMs: number | null;
  takerDelayFloorMs: number;
  feeRateBps: number | null;
  feeExponent: number;
  makerRebatePpm: number | null;
  tickSizePpm: number | null;
  feeCategory: string;
  shard: number | null;
  bestBidPpm: number | null;
  bestAskPpm: number | null;
  midPpm: number | null;
  spreadCents: number | null;
  lastTradePricePpm: number | null;
  topBidUsd: number;
  topAskUsd: number;
  totalBidDepthUsd: number;
  totalAskDepthUsd: number;
  bidLevels: number;
  askLevels: number;
  /** Extra cents above best ask + Tiny taker fee to market-buy $10 / $50 / $100 of YES. */
  impactBuy10Cents: number | null;
  impactBuy50Cents: number | null;
  impactBuy100Cents: number | null;
  crossed: boolean;
  openInterestUsd: number;
  bids: BookLevel[];
  asks: BookLevel[];
}

export interface ConfigGroup {
  key: string;
  groupLabel: string;
  feeCategory: string;
  takerDelayMs: number | null;
  takerDelayFloorMs: number;
  feeRateBps: number | null;
  feeExponent: number;
  makerRebatePpm: number | null;
  tickSizePpm: number | null;
  marketCount: number;
  totalOiUsd: number;
  avgSpreadCents: number | null;
  sampleSlugs: string[];
  hasDelaySplit: boolean;
}

export type CanarySeverity = "ok" | "warn" | "alert";

export interface CanaryCheck {
  id: string;
  label: string;
  severity: CanarySeverity;
  summary: string;
  detail: string;
}

export interface SettlementRow {
  slug: string;
  title: string;
  category: MarketCategory;
  seriesLabel: string;
  onchainMarketId: string;
  openPrice: string | null;
  closePrice: string | null;
  moveBps: number | null;
  payoutPpm: number;
  outcomeLabel: string;
  isTie: boolean;
  resolutionDelaySec: number | null;
  onchainResolvedAt: string | null;
  plannedTradingEnd: string | null;
  verified: boolean;
  scoreSummary: string | null;
  hadHold: boolean;
}

export interface OnChainSummary {
  chainName: string;
  chainId: number;
  blockNumber: number;
  exchangeAddress: string;
  vaultAddress: string;
  registryAddress: string;
  usdcAddress: string;
  feeRecipientAddress: string;
  ownerAddress: string;
  paused: boolean;
  vaultUsdcUsd: number;
  totalTradingOiUsd: number;
  solvencyDeltaUsd: number;
  solvent: boolean;
  cumulativeFeesUsd: number;
}

export interface VenueSummary {
  status: string;
  healthy: boolean;
  serverTimeMs: number | null;
  latencyMs: number | null;
  paused: boolean;
}

export interface CategoryRollup {
  category: MarketCategory;
  label: string;
  marketCount: number;
  quotedCount: number;
  totalOiUsd: number;
  totalDepthUsd: number;
  medianSpreadCents: number | null;
}

export interface TinyScopeSnapshot {
  generatedAt: string;
  fetchMs: number;
  venue: VenueSummary;
  onchain: OnChainSummary;
  totals: {
    openMarkets: number;
    quotedMarkets: number;
    totalOiUsd: number;
    totalBookDepthUsd: number;
    medianSpreadCents: number | null;
    medianResolutionSec: number | null;
    orphanedApprovedCount: number;
    canaryAlertCount: number;
    canaryWarnCount: number;
  };
  categoryRollups: CategoryRollup[];
  markets: MarketRow[];
  configGroups: ConfigGroup[];
  canaries: CanaryCheck[];
  settlements: SettlementRow[];
}
