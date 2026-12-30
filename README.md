# TinyScope

**Live Dashboard:** [https://tinyscope.vercel.app](https://tinyscope.vercel.app)

**Live Public Liquidity, Execution Impact Simulator, Verified Oracle Settlements & Monad 1:1 Solvency for [Tiny Exchange](https://app.tiny.xyz).**

TinyScope is a lightweight, 100% read-only community analytics terminal built strictly on Tiny Exchange's public APIs and public Monad Mainnet state — requiring zero API keys, zero private credentials, and zero gated endpoints.

---

## Features

- **Protocol Pulse Strip** — Real-time visible orderbook depth, active market count, median spread, median oracle resolution speed, and Monad `CollateralVault` 1:1 solvency status.
- **Markets & Liquidity Explorer** — Live bids, asks, spreads, `$50` fee-adjusted market impact, visible orderbook depth, on-chain open interest, and taker fee tier across Crypto (`2m`, `15m`, `1h`), Oil, NBA, NHL, and NFL.
- **Orderbook Depth Ladder & Read-Only Impact Simulator** — Click any open market to inspect its live depth ladder and simulate YES / NO market sweeps using Tiny's exact integer taker-fee formula (`floor(amount * fee_rate_bps * p * (1 - p) / 1e17) * 10`).
- **Settlements & Oracle Verification** — Verifies recent settled Crypto, Oil, NBA, and NHL markets by recomputing exact integer `openPrice` vs `closePrice` (and official game scores) against on-chain payouts, including 50/50 ties.
- **Monad Mainnet Proof of Reserves** — Atomic `Multicall3` read (`0xcA11bde05977b3631167028862bE2a173976CA11`) reconciling `USDC.balanceOf(CollateralVault)` against the sum of `getLockedCollateral(marketId)` across all active markets.

---

## Data Sources (100% Public & Read-Only)

| Source | Endpoint / Contract | Usage |
| --- | --- | --- |
| Silkroad Catalog | `https://api.tiny.xyz/v1/silkroad/markets` | Open & settled market metadata, `openPrice`/`closePrice`, official sports scores |
| Market Feed | `https://feed.tiny.xyz/v1/markets`, `/v1/books` | Live fee/tick metadata & orderbook depth |
| Venue Status | `https://trade.tiny.xyz/v1/status`, `/v1/time` | Venue health & round-trip latency |
| Monad RPC (Chain 143) | `https://rpc.monad.xyz` (`Multicall3`) | `CollateralVault` USDC balance, per-market locked OI, `TinyExchange.paused()` |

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
