# TinyScope

**Live Dashboard:** [https://tinyscope.vercel.app](https://tinyscope.vercel.app)

**Live Public Exchange Analytics, Orderbook Microstructure, Automated Canaries & On-Chain Monad Solvency for [Tiny Exchange](https://app.tiny.xyz).**

TinyScope is a lightweight, 100% read-only community analytics terminal built strictly on Tiny Exchange's public APIs and public Monad Mainnet state — requiring zero API keys, zero private credentials, and zero gated endpoints.

---

## Features

- **Protocol Pulse Strip** — Real-time Total Open Interest, `CollateralVault` 1:1 solvency delta, cumulative `feeRecipient` USDC protocol revenue, visible orderbook depth, median spread, and median oracle resolution speed.
- **Markets & Liquidity Explorer** — Live bids, asks, spreads, visible depth, `$50` fee-adjusted market impact, and per-market on-chain OI across Crypto (`2m`, `15m`, `1h`), Oil, NBA, NHL, and NFL.
- **Orderbook Depth Ladder & Execution Impact Simulator** — Click any open market to inspect its live depth ladder and simulate Buy YES / Buy NO sweeps using Tiny's exact integer taker-fee formula (`floor(amount * fee_rate_bps * p * (1 - p) / 1e17) * 10`).
- **Exchange Config & Live Canary Matrix** — Cross-references Silkroad `feeTerms`/`bookParameters` against `feed.tiny.xyz` engine cards (`taker_delay_ms`, `takerDelayFloorMs`, `fee_rate_bps`, `makerRebatePpm`, `tick_size`) and runs 6 live invariant checks (Vault solvency, sports delay parity, crossed books, catalog-feed parity, oracle settlement integrity, and orphaned `APPROVED` markets).
- **Settlement & Oracle Audit Tape** — Verifies recent settled Crypto, Oil, and Sports markets by recomputing exact integer `openPrice` vs `closePrice` (and official game scores) against on-chain payouts, including 50/50 ties.
- **Monad Mainnet Solvency Proof** — Atomic `Multicall3` read (`0xcA11bde05977b3631167028862bE2a173976CA11`) reconciling `USDC.balanceOf(CollateralVault)` against the sum of `getLockedCollateral(marketId)` across all active markets.

---

## Data Sources (100% Public & Read-Only)

| Source | Endpoint / Contract | Usage |
| --- | --- | --- |
| Silkroad Catalog | `https://api.tiny.xyz/v1/silkroad/markets` | Market metadata, `feeTerms`, `bookParameters`, `openPrice`/`closePrice`, settlements |
| Market Feed | `https://feed.tiny.xyz/v1/markets`, `/v1/books` | Live engine cards (`taker_delay_ms`, `fee_rate_bps`) & orderbook depth |
| Venue Status | `https://trade.tiny.xyz/v1/status`, `/v1/time` | Venue health & round-trip latency |
| Monad RPC (Chain 143) | `https://rpc.monad.xyz` (`Multicall3`) | `CollateralVault` USDC, per-market locked OI, `feeRecipient` fees, `TinyExchange.paused()` |

All upstream reads happen server-side behind a 10-second cached `/api/snapshot` endpoint (`Cache-Control: public, s-maxage=10, stale-while-revalidate=30`) with in-flight request deduplication.

---

## Local Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Production Build

```bash
npm run build
npm start
```

## License

MIT
