export interface PoolQuote {
  poolAddress: string;
  dex: string;
  pairName: string;
  symbol: string;
  mint: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
  priceChange1h: number;
}

export interface ArbOpportunity {
  mint: string;
  symbol: string;
  buyDex: string;
  buyPool: string;
  buyPriceUsd: number;
  buyLiquidityUsd: number;
  sellDex: string;
  sellPool: string;
  sellPriceUsd: number;
  sellLiquidityUsd: number;
  grossSpreadPct: number;
  estimatedCostPct: number; // AMM slippage + 0.50% DEX fees
  netSpreadPct: number;
  estimatedNetProfitUsd: number;
  tradeSizeUsd: number;
  executable: boolean;
  poolCount: number;
}

export interface PositionRiskPlan {
  mint: string;
  symbol: string;
  priceUsd: number;
  topDex: string;
  topPoolLiquidityUsd: number;
  capitalUsd: number;
  maxRiskPct: number;
  riskBudgetUsd: number;
  hourlyVolatilityPct: number;
  dailyVolatilityPct: number;
  maxDrawdown24hPct: number;
  suggestedStopLossPct: number;
  stopLossPriceUsd: number;
  takeProfitPriceUsd: number;
  recommendedPositionUsd: number;
  recommendedTokens: number;
  estimatedSlippagePct: number;
  riskTier: 'CONSERVATIVE' | 'MODERATE' | 'AGGRESSIVE';
  warnings: string[];
  attribution: string;
  computedAt: string;
}

const cache = new Map<string, { value: unknown; expiresAt: number }>();

function getCache<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCache(key: string, value: unknown, ttlSec = 45): void {
  cache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

export function getCoinGeckoTier(): 'analyst-pro' | 'demo' | 'public-fallback' {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) return 'public-fallback';
  return (process.env.COINGECKO_API_TIER || 'pro').toLowerCase() === 'demo'
    ? 'demo'
    : 'analyst-pro';
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 140)}`);
  }
  return (await res.json()) as T;
}

async function fetchCgOnchain<T>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  const tier = getCoinGeckoTier();

  if (key && tier === 'analyst-pro') {
    try {
      return await fetchJson<T>(`https://pro-api.coingecko.com/api/v3/onchain${path}`, {
        'x-cg-pro-api-key': key,
      });
    } catch {
      // fallback
    }
  } else if (key && tier === 'demo') {
    try {
      return await fetchJson<T>(`https://api.coingecko.com/api/v3/onchain${path}`, {
        'x-cg-demo-api-key': key,
      });
    } catch {
      // fallback
    }
  }

  return fetchJson<T>(`https://api.geckoterminal.com/api/v2${path}`);
}

export function computeArbFromPools(pools: PoolQuote[], tradeSizeUsd: number): ArbOpportunity | null {
  const liquid = pools.filter((p) => p.priceUsd > 0 && p.liquidityUsd >= 5_000 && p.volume24hUsd >= 500);
  if (liquid.length < 2) return null;

  // Anchor against the deepest pool's price to filter out stale/broken outlier pools (>3x off)
  const anchor = liquid.slice().sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
  const valid = liquid.filter(
    (p) => p.priceUsd >= anchor.priceUsd * 0.33 && p.priceUsd <= anchor.priceUsd * 3.0
  );
  if (valid.length < 2) return null;

  const sorted = valid.slice().sort((a, b) => a.priceUsd - b.priceUsd);
  const buy = sorted[0];
  const sell = sorted[sorted.length - 1];
  if (buy.poolAddress === sell.poolAddress) return null;

  const grossSpreadPct = ((sell.priceUsd - buy.priceUsd) / buy.priceUsd) * 100;
  // Constant-product AMM round-trip impact estimate + 0.50% combined DEX swap fees
  const buyImpact = (tradeSizeUsd / Math.max(1, buy.liquidityUsd)) * 100;
  const sellImpact = (tradeSizeUsd / Math.max(1, sell.liquidityUsd)) * 100;
  const dexFeesPct = 0.5;
  const estimatedCostPct = Number((buyImpact + sellImpact + dexFeesPct).toFixed(2));
  const netSpreadPct = Number((grossSpreadPct - estimatedCostPct).toFixed(2));
  const estimatedNetProfitUsd = Number(((tradeSizeUsd * netSpreadPct) / 100).toFixed(2));

  return {
    mint: buy.mint,
    symbol: buy.symbol,
    buyDex: buy.dex,
    buyPool: buy.poolAddress,
    buyPriceUsd: buy.priceUsd,
    buyLiquidityUsd: buy.liquidityUsd,
    sellDex: sell.dex,
    sellPool: sell.poolAddress,
    sellPriceUsd: sell.priceUsd,
    sellLiquidityUsd: sell.liquidityUsd,
    grossSpreadPct: Number(grossSpreadPct.toFixed(2)),
    estimatedCostPct,
    netSpreadPct,
    estimatedNetProfitUsd,
    tradeSizeUsd,
    executable: netSpreadPct > 0.15 && buy.liquidityUsd >= 15_000 && sell.liquidityUsd >= 15_000,
    poolCount: valid.length,
  };
}

export function computePositionRisk(params: {
  mint: string;
  symbol: string;
  priceUsd: number;
  topDex: string;
  topPoolLiquidityUsd: number;
  closes: number[];
  capitalUsd: number;
  maxRiskPct: number;
  customStopLossPct?: number;
}): PositionRiskPlan {
  const capitalUsd = Math.max(10, params.capitalUsd);
  const maxRiskPct = Math.max(0.25, Math.min(20, params.maxRiskPct));
  const riskBudgetUsd = Number(((capitalUsd * maxRiskPct) / 100).toFixed(2));

  // Compute realized hourly log-return volatility from CoinGecko 24h OHLCV
  const returns: number[] = [];
  for (let i = 1; i < params.closes.length; i++) {
    const prev = params.closes[i - 1];
    const curr = params.closes[i];
    if (prev > 0 && curr > 0) {
      returns.push(Math.log(curr / prev));
    }
  }

  let hourlyVol = 0.035; // 3.5% fallback if sparse candles
  if (returns.length >= 3) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance =
      returns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (returns.length - 1);
    hourlyVol = Math.max(0.005, Math.sqrt(variance));
  }

  const hourlyVolatilityPct = Number((hourlyVol * 100).toFixed(2));
  const dailyVolatilityPct = Number((hourlyVol * Math.sqrt(24) * 100).toFixed(2));

  // 24h peak-to-trough max drawdown
  let peak = 0;
  let maxDd = 0;
  for (const c of params.closes) {
    if (c > peak) peak = c;
    if (peak > 0) {
      const dd = (peak - c) / peak;
      if (dd > maxDd) maxDd = dd;
    }
  }
  const maxDrawdown24hPct = Number((maxDd * 100).toFixed(2));

  // Volatility-adjusted stop loss: 2x 4-hour expected move, clamped [3%, 25%]
  const autoStop = Math.max(3, Math.min(25, Number((hourlyVolatilityPct * 2.2).toFixed(1))));
  const suggestedStopLossPct =
    params.customStopLossPct && params.customStopLossPct > 0
      ? Math.max(1, Math.min(50, params.customStopLossPct))
      : autoStop;

  // Position sizing: cap by both risk budget and 5% of pool liquidity (avoid self-slippage)
  const rawPosUsd = riskBudgetUsd / (suggestedStopLossPct / 100);
  const liqCapUsd = params.topPoolLiquidityUsd > 0 ? params.topPoolLiquidityUsd * 0.05 : capitalUsd;
  const recommendedPositionUsd = Number(Math.min(capitalUsd, rawPosUsd, liqCapUsd).toFixed(2));
  const recommendedTokens =
    params.priceUsd > 0 ? Number((recommendedPositionUsd / params.priceUsd).toFixed(4)) : 0;

  const estimatedSlippagePct =
    params.topPoolLiquidityUsd > 0
      ? Number(((recommendedPositionUsd / params.topPoolLiquidityUsd) * 100 * 2).toFixed(2))
      : 5.0;

  const stopLossPriceUsd = Number(
    (params.priceUsd * (1 - suggestedStopLossPct / 100)).toPrecision(5)
  );
  const takeProfitPriceUsd = Number(
    (params.priceUsd * (1 + (suggestedStopLossPct * 2) / 100)).toPrecision(5)
  );

  const warnings: string[] = [];
  if (params.topPoolLiquidityUsd < 30_000) {
    warnings.push('Thin pool liquidity (<$30k): position capped to prevent severe exit slippage.');
  }
  if (dailyVolatilityPct >= 35) {
    warnings.push(`Extreme 24h volatility (${dailyVolatilityPct}%): use wide stops and smaller sizing.`);
  }
  if (estimatedSlippagePct >= 1.5) {
    warnings.push(`High round-trip slippage estimate (${estimatedSlippagePct}%): split orders via Jupiter.`);
  }

  let riskTier: 'CONSERVATIVE' | 'MODERATE' | 'AGGRESSIVE' = 'MODERATE';
  if (maxRiskPct <= 1.5 && dailyVolatilityPct < 20 && params.topPoolLiquidityUsd >= 100_000) {
    riskTier = 'CONSERVATIVE';
  } else if (maxRiskPct >= 4 || dailyVolatilityPct >= 35 || params.topPoolLiquidityUsd < 30_000) {
    riskTier = 'AGGRESSIVE';
  }

  return {
    mint: params.mint,
    symbol: params.symbol,
    priceUsd: params.priceUsd,
    topDex: params.topDex,
    topPoolLiquidityUsd: params.topPoolLiquidityUsd,
    capitalUsd,
    maxRiskPct,
    riskBudgetUsd,
    hourlyVolatilityPct,
    dailyVolatilityPct,
    maxDrawdown24hPct,
    suggestedStopLossPct,
    stopLossPriceUsd,
    takeProfitPriceUsd,
    recommendedPositionUsd,
    recommendedTokens,
    estimatedSlippagePct,
    riskTier,
    warnings,
    attribution: 'Powered by CoinGecko API',
    computedAt: new Date().toISOString(),
  };
}

interface RawPool {
  id: string;
  attributes?: {
    address?: string;
    name?: string;
    base_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    volume_usd?: { h24?: string | null };
    price_change_percentage?: { h1?: string | null };
  };
  relationships?: {
    dex?: { data?: { id?: string } };
    base_token?: { data?: { id?: string } };
  };
}

function toPoolQuote(p: RawPool): PoolQuote | null {
  const mint = (p.relationships?.base_token?.data?.id || '').replace(/^solana_/, '');
  const priceUsd = Number(p.attributes?.base_token_price_usd || 0);
  if (!mint || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const pairName = p.attributes?.name || 'TOKEN / SOL';
  return {
    poolAddress: p.attributes?.address || p.id.replace(/^solana_/, ''),
    dex: p.relationships?.dex?.data?.id || 'solana-dex',
    pairName,
    symbol: pairName.split('/')[0].trim(),
    mint,
    priceUsd,
    liquidityUsd: Number(p.attributes?.reserve_in_usd || 0) || 0,
    volume24hUsd: Number(p.attributes?.volume_usd?.h24 || 0) || 0,
    priceChange1h: Number(p.attributes?.price_change_percentage?.h1 || 0) || 0,
  };
}

export async function scanCrossDexSpreads(tradeSizeUsd = 1000): Promise<ArbOpportunity[]> {
  const safeSize = Math.max(50, Math.min(100_000, tradeSizeUsd));
  const cacheKey = `arb:${safeSize}`;
  const cached = getCache<ArbOpportunity[]>(cacheKey);
  if (cached) return cached;

  const trending = await fetchCgOnchain<{ data?: RawPool[] }>(
    '/networks/solana/trending_pools?page=1'
  );
  const topQuotes = (trending.data || [])
    .map(toPoolQuote)
    .filter((q): q is PoolQuote => Boolean(q));

  // Take top 8 unique liquid mints and inspect all their DEX pools in parallel
  const uniqueMints: string[] = [];
  const seen = new Set<string>();
  for (const q of topQuotes) {
    if (q.liquidityUsd < 10_000 || seen.has(q.mint)) continue;
    seen.add(q.mint);
    uniqueMints.push(q.mint);
    if (uniqueMints.length >= 8) break;
  }

  // Always include JUP and BONK for reliable multi-DEX reference pairs
  for (const ref of [
    'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  ]) {
    if (!seen.has(ref)) {
      seen.add(ref);
      uniqueMints.push(ref);
    }
  }

  const perMintPools = await Promise.all(
    uniqueMints.map((mint) =>
      fetchCgOnchain<{ data?: RawPool[] }>(
        `/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`
      )
        .then((r) => (r.data || []).map(toPoolQuote).filter((q): q is PoolQuote => Boolean(q)))
        .catch(() => [] as PoolQuote[])
    )
  );

  const opps: ArbOpportunity[] = [];
  for (const pools of perMintPools) {
    const arb = computeArbFromPools(pools, safeSize);
    if (arb) opps.push(arb);
  }

  opps.sort((a, b) => b.netSpreadPct - a.netSpreadPct);
  setCache(cacheKey, opps, 45);
  return opps;
}

export async function getLivePositionRisk(params: {
  mint: string;
  capitalUsd: number;
  maxRiskPct: number;
  customStopLossPct?: number;
}): Promise<PositionRiskPlan> {
  const cleanMint = params.mint.trim();
  const poolsRes = await fetchCgOnchain<{ data?: RawPool[] }>(
    `/networks/solana/tokens/${encodeURIComponent(cleanMint)}/pools?page=1`
  );
  const pools = (poolsRes.data || [])
    .map(toPoolQuote)
    .filter((q): q is PoolQuote => Boolean(q));
  const topPool = pools.sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
  if (!topPool) {
    throw new Error('No active Solana liquidity pools found for this token.');
  }

  const ohlcv = await fetchCgOnchain<{
    data?: { attributes?: { ohlcv_list?: Array<[number, number, number, number, number, number]> } };
  }>(`/networks/solana/pools/${encodeURIComponent(topPool.poolAddress)}/ohlcv/hour?aggregate=1&limit=24`).catch(
    () => ({ data: undefined })
  );

  const closes = (ohlcv.data?.attributes?.ohlcv_list || [])
    .map((r) => ({ ts: r[0], c: Number(r[4]) }))
    .filter((r) => Number.isFinite(r.c) && r.c > 0)
    .sort((a, b) => a.ts - b.ts)
    .map((r) => r.c);

  return computePositionRisk({
    mint: cleanMint,
    symbol: topPool.symbol,
    priceUsd: topPool.priceUsd,
    topDex: topPool.dex,
    topPoolLiquidityUsd: topPool.liquidityUsd,
    closes,
    capitalUsd: params.capitalUsd,
    maxRiskPct: params.maxRiskPct,
    customStopLossPct: params.customStopLossPct,
  });
}
