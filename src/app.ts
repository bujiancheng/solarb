import cors from 'cors';
import express from 'express';
import {
  getCoinGeckoTier,
  getLivePositionRisk,
  scanCrossDexSpreads,
} from './engine.js';
import { INDEX_HTML } from './ui.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.use((_req, res, next) => {
    res.setHeader('X-Data-Provider', 'CoinGecko API');
    next();
  });

  app.get(['/', '/index.html'], (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(INDEX_HTML);
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'solarb',
      coingeckoTier: getCoinGeckoTier(),
      attribution: 'Powered by CoinGecko API',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/arb/scan', async (req, res) => {
    try {
      const tradeSizeUsd = Number(req.query.tradeSizeUsd || 1000);
      const opportunities = await scanCrossDexSpreads(tradeSizeUsd);
      res.json({
        count: opportunities.length,
        tradeSizeUsd,
        opportunities,
        attribution: 'Powered by CoinGecko API',
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to scan Solana cross-DEX spreads',
        detail: (err as Error).message,
      });
    }
  });

  app.get('/api/risk/position', async (req, res) => {
    try {
      const mint = String(req.query.mint || '').trim();
      const capitalUsd = Number(req.query.capitalUsd || 1000);
      const maxRiskPct = Number(req.query.maxRiskPct || 2);
      const customStopLossPct = req.query.stopLossPct ? Number(req.query.stopLossPct) : undefined;
      if (!mint || mint.length < 32) {
        res.status(400).json({ error: 'Valid Solana token mint is required.' });
        return;
      }
      const plan = await getLivePositionRisk({
        mint,
        capitalUsd,
        maxRiskPct,
        customStopLossPct,
      });
      res.json(plan);
    } catch (err) {
      res.status(400).json({
        error: 'Failed to compute position risk plan',
        detail: (err as Error).message,
      });
    }
  });

  return app;
}

export default createApp();
