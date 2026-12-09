# SolArb — Solana Cross-DEX Spread Scanner & Volatility-Adjusted Position Risk Terminal

> Built for the **CoinGecko × Superteam Long Tail Hackathon (Trading & Financial Markets Track)** — Dec 2026.  
> **Data powered by [CoinGecko API](https://www.coingecko.com/en/api).**

SolArb solves the two biggest mistakes long-tail Solana traders make: chasing fake cross-DEX spreads that evaporate after AMM slippage, and oversizing positions without accounting for realized token volatility.

## Live Demo
- **Live Terminal:** https://solarb-web.vercel.app
- **Health Check:** https://solarb-web.vercel.app/api/health

## How CoinGecko API Is Used
- **Cross-DEX Pool Discovery (`/onchain/networks/solana/trending_pools` & `/tokens/{mint}/pools`):** Compares live quotes across Raydium, Orca, Meteora, and PumpSwap for the same Solana mint, subtracting constant-product AMM slippage and 0.50% DEX fees to calculate true **Net Spread %**.
- **24h Realized Volatility & Drawdown (`/onchain/networks/solana/pools/{pool}/ohlcv/hour`):** Computes hourly and 24-hour log-return standard deviation and peak-to-trough drawdown to auto-calculate volatility-adjusted stop-loss levels and liquidity-capped position sizes.

## How Solana Is Used
- Live multi-DEX Solana pool comparison across Solana AMMs (Raydium, Orca, Meteora, PumpSwap), Phantom/Solflare wallet connection, and one-click Jupiter Aggregator execution handoff.

## Local Setup
```bash
cp .env.example .env
# Add COINGECKO_API_KEY (Analyst/Pro) to .env — NEVER commit .env!
npm install
npm run typecheck && npm run build && npm test
npm run dev
```
