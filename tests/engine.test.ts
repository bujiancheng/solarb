import assert from 'node:assert/strict';
import test from 'node:test';
import { computeArbFromPools, computePositionRisk } from '../src/engine.js';

test('computeArbFromPools accurately calculates gross spread, AMM slippage cost, and net spread', () => {
  const opp = computeArbFromPools(
    [
      {
        poolAddress: 'poolBuy',
        dex: 'raydium',
        pairName: 'JUP / SOL',
        symbol: 'JUP',
        mint: 'JUPmint',
        priceUsd: 1.0,
        liquidityUsd: 200_000,
        volume24hUsd: 500_000,
        priceChange1h: 1.2,
      },
      {
        poolAddress: 'poolSell',
        dex: 'orca',
        pairName: 'JUP / USDC',
        symbol: 'JUP',
        mint: 'JUPmint',
        priceUsd: 1.03,
        liquidityUsd: 200_000,
        volume24hUsd: 400_000,
        priceChange1h: 1.5,
      },
    ],
    1000
  );
  assert.ok(opp);
  assert.equal(opp.buyDex, 'raydium');
  assert.equal(opp.sellDex, 'orca');
  assert.equal(opp.grossSpreadPct, 3);
  assert.equal(opp.estimatedCostPct, 1.5); // 0.5% buy impact + 0.5% sell impact + 0.5% DEX fee
  assert.equal(opp.netSpreadPct, 1.5);
  assert.equal(opp.executable, true);
});

test('computePositionRisk caps position size by risk budget and thin pool liquidity', () => {
  const plan = computePositionRisk({
    mint: 'TestMint',
    symbol: 'TEST',
    priceUsd: 0.5,
    topDex: 'pumpswap',
    topPoolLiquidityUsd: 20_000,
    closes: [0.5, 0.55, 0.48, 0.52, 0.44, 0.5],
    capitalUsd: 5000,
    maxRiskPct: 2,
  });
  assert.equal(plan.riskBudgetUsd, 100);
  // Capped at 5% of $20,000 liquidity = $1,000
  assert.ok(plan.recommendedPositionUsd <= 1000);
  assert.ok(plan.warnings.length > 0);
});
