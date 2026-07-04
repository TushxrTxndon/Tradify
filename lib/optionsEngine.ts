// Options backtest: recurring option structure on an underlying, priced synthetically
// (Black-Scholes with realized-vol IV) and marked to model each bar. Exits on expiry,
// DTE roll, profit target, or stop. Reuses the shared metrics for the equity curve.

import type { EquityPoint, Metrics, Trade } from './types';
import type { OHLCV } from './indicators';
import { computeMetrics } from './metrics';
import { structureByKey } from './optionsTemplates';
import {
  aggregateGreeks, expiryValue, maxLossAtExpiry, netCost, type OpenLeg,
} from './options';

export interface OptionsConfig {
  structureKey: string;
  dte: number; // days to expiry at entry
  ivMultiplier: number; // IV = realized vol × this
  ivPeriod: number; // realized-vol window (bars)
  riskFreePct: number;
  entryMode: 'recurring' | 'iv_rank';
  ivRankMin: number;
  profitTargetPct: number; // close at this % of entry premium captured (0 = disabled)
  stopLossPct: number; // close at this % adverse vs max loss (0 = disabled)
  minDTEexit: number; // roll when remaining DTE ≤ this
  riskPerTradePct: number;
  feePerContract: number;
  initialCapital: number;
}

export const DEFAULT_OPTIONS: OptionsConfig = {
  structureKey: 'iron_condor', dte: 30, ivMultiplier: 1, ivPeriod: 20, riskFreePct: 0,
  entryMode: 'recurring', ivRankMin: 50, profitTargetPct: 50, stopLossPct: 200, minDTEexit: 5,
  riskPerTradePct: 5, feePerContract: 0.5, initialCapital: 100_000,
};

export interface OptionsResult {
  equity: EquityPoint[];
  trades: Trade[];
  metrics: Metrics;
  avgTheta: number;
  maxAbsDelta: number;
  maxAbsVega: number;
  ivSeries: { time: number[]; iv: number[]; ivRank: number[] };
  structureName: string;
}

function realizedVol(close: Float64Array | number[], period: number): Float64Array {
  const n = close.length;
  const iv = new Float64Array(n).fill(NaN);
  const lr = new Float64Array(n);
  for (let i = 1; i < n; i++) lr[i] = close[i - 1] > 0 ? Math.log(close[i] / close[i - 1]) : 0;
  let sum = 0; let sumSq = 0;
  for (let i = 1; i < n; i++) {
    sum += lr[i]; sumSq += lr[i] * lr[i];
    if (i > period) { sum -= lr[i - period]; sumSq -= lr[i - period] * lr[i - period]; }
    if (i >= period) {
      const mean = sum / period;
      const varr = Math.max(0, sumSq / period - mean * mean);
      iv[i] = Math.sqrt(varr) * Math.sqrt(365);
    }
  }
  return iv;
}

function rankSeries(iv: Float64Array, win: number): Float64Array {
  const n = iv.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(iv[i])) continue;
    let mn = Infinity; let mx = -Infinity;
    for (let j = Math.max(0, i - win + 1); j <= i; j++) { const v = iv[j]; if (Number.isNaN(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
    out[i] = mx > mn ? ((iv[i] - mn) / (mx - mn)) * 100 : 50;
  }
  return out;
}

export function runOptionsBacktest(data: OHLCV, cfg: OptionsConfig): OptionsResult {
  const n = data.close.length;
  const struct = structureByKey(cfg.structureKey);
  const r = cfg.riskFreePct / 100;
  const iv = realizedVol(data.close, cfg.ivPeriod);
  const ivRank = rankSeries(iv, Math.min(365, n));

  // bar spacing in days → convert DTE and time decay
  const barDays = n >= 3 ? (data.time[n - 1] - data.time[0]) / (n - 1) / (24 * 3600 * 1000) : 1;
  const dteBars = Math.max(1, Math.round(cfg.dte / Math.max(0.0001, barDays)));

  let cash = cfg.initialCapital;
  const trades: Trade[] = [];
  const equity: EquityPoint[] = [];
  let peak = cfg.initialCapital;

  let open: { legs: OpenLeg[]; entryValue: number; entryIndex: number; entrySpot: number; entryCredit: number; maxLoss: number; entryFees: number } | null = null;
  let thetaSum = 0; let thetaCount = 0; let maxAbsDelta = 0; let maxAbsVega = 0;

  const legsValue = (legs: OpenLeg[], S: number, Tyears: number, sigma: number): number =>
    aggregateGreeks(legs, S, Tyears, r, sigma).price;

  for (let i = 0; i < n; i++) {
    const S = data.close[i];
    const sigma = Number.isFinite(iv[i]) ? Math.max(0.05, iv[i] * cfg.ivMultiplier) : NaN;

    if (open) {
      const barsHeld = i - open.entryIndex;
      const remBars = dteBars - barsHeld;
      const Tyears = Math.max(0, (remBars * barDays) / 365);
      const value = Tyears <= 0 || Number.isNaN(sigma) ? expiryValue(open.legs, S) : legsValue(open.legs, S, Tyears, sigma);
      const pnl = value - open.entryValue;

      // greeks tracking
      if (Tyears > 0 && !Number.isNaN(sigma)) {
        const g = aggregateGreeks(open.legs, S, Tyears, r, sigma);
        thetaSum += g.theta; thetaCount += 1;
        if (Math.abs(g.delta) > maxAbsDelta) maxAbsDelta = Math.abs(g.delta);
        if (Math.abs(g.vega) > maxAbsVega) maxAbsVega = Math.abs(g.vega);
      }

      // exit rules
      const isCredit = open.entryCredit > 0;
      // Profit target: for credit, close when we've captured X% of the credit received.
      // captured = entryCredit − currentCost, where currentCost = value (debit to close).
      // pnl = value − entryValue. For a credit, "capture X% of credit" ⇒ pnl ≥ X%·credit.
      // For a debit, "gain X% of premium" ⇒ pnl ≥ X%·debit.
      const basis = isCredit ? open.entryCredit : Math.max(open.entryValue, 1e-9);
      let hitProfit = false; let hitStop = false;
      if (cfg.profitTargetPct > 0) hitProfit = pnl >= (cfg.profitTargetPct / 100) * basis;
      if (cfg.stopLossPct > 0) hitStop = pnl <= -(cfg.stopLossPct / 100) * basis;
      const expired = remBars <= cfg.minDTEexit || Tyears <= 0;

      if (expired || hitProfit || hitStop) {
        const exitValue = Tyears <= 0 ? expiryValue(open.legs, S) : value;
        const fees = open.legs.length * cfg.feePerContract * open.legs[0].qty;
        cash += exitValue - fees;
        const tradePnl = (exitValue - open.entryValue) - fees - open.entryFees;
        const risk = open.maxLoss || Math.abs(open.entryValue) || 1;
        trades.push({
          id: trades.length + 1, direction: 'long',
          entryTime: data.time[open.entryIndex], entryPrice: open.entrySpot,
          exitTime: data.time[i], exitPrice: S,
          units: open.legs[0].qty, pnl: tradePnl, pnlPct: (tradePnl / risk) * 100,
          costs: fees + open.entryFees, funding: 0, bars: barsHeld,
          exitReason: expired ? 'max_bars' : hitProfit ? 'take_profit' : 'stop_loss',
          equityAfter: cash, runup: 0, drawdown: 0, orderType: 'market',
        });
        open = null;
      }
    }

    // entry
    if (!open && !Number.isNaN(sigma) && i < n - cfg.minDTEexit - 1) {
      const canEnter = cfg.entryMode === 'recurring' || (Number.isFinite(ivRank[i]) && ivRank[i] >= cfg.ivRankMin);
      if (canEnter) {
        const Tyears = (dteBars * barDays) / 365;
        const legs: OpenLeg[] = struct.legs.map((l) => {
          const strike = S * (1 + l.strikePct / 100);
          const price = aggregateGreeks([{ ...l, strike, entryPrice: 0 }], S, Tyears, r, sigma).price / (l.side === 'long' ? 1 : -1) / l.qty;
          return { ...l, strike, entryPrice: Math.max(0, price) };
        });
        const unitEntry = netCost(legs.map((l) => ({ side: l.side, qty: l.qty, price: l.entryPrice })));
        const unitMaxLoss = maxLossAtExpiry(legs, S);
        // size contracts to risk riskPerTradePct of equity
        const riskCap = cash * (cfg.riskPerTradePct / 100);
        const perUnitRisk = unitMaxLoss > 1e-6 ? unitMaxLoss : Math.abs(unitEntry) > 1e-6 ? Math.abs(unitEntry) : S * 0.1;
        const contracts = Math.max(1, Math.floor(riskCap / perUnitRisk));
        const sized: OpenLeg[] = legs.map((l) => ({ ...l, qty: l.qty * contracts }));
        const entryValue = netCost(sized.map((l) => ({ side: l.side, qty: l.qty, price: l.entryPrice })));
        const fees = sized.length * cfg.feePerContract * contracts;
        cash -= entryValue + fees;
        open = {
          legs: sized, entryValue, entryIndex: i, entrySpot: S,
          entryCredit: entryValue < 0 ? -entryValue : 0,
          maxLoss: maxLossAtExpiry(sized, S), entryFees: fees,
        };
      }
    }

    // mark to market
    let markValue = 0;
    if (open) {
      const barsHeld = i - open.entryIndex;
      const Tyears = Math.max(0, ((dteBars - barsHeld) * barDays) / 365);
      markValue = Tyears <= 0 || Number.isNaN(sigma) ? expiryValue(open.legs, S) : legsValue(open.legs, S, Tyears, sigma);
    }
    const eq = cash + markValue;
    if (eq > peak) peak = eq;
    equity.push({ time: data.time[i], equity: eq, drawdownPct: peak > 0 ? ((eq - peak) / peak) * 100 : 0 });
  }

  const hodl = n > 1 && data.close[0] > 0 ? ((data.close[n - 1] - data.close[0]) / data.close[0]) * 100 : 0;
  const metrics = computeMetrics(trades, equity, cfg.initialCapital, trades.length, n, hodl);
  return {
    equity, trades, metrics,
    avgTheta: thetaCount ? thetaSum / thetaCount : 0,
    maxAbsDelta, maxAbsVega,
    ivSeries: { time: Array.from(data.time), iv: Array.from(iv, (v) => v * 100), ivRank: Array.from(ivRank) },
    structureName: struct.name,
  };
}
