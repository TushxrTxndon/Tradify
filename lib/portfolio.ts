// Portfolio backtesting. Two modes:
//  1. Allocation — hold N assets by a weighting scheme (equal / fixed / risk-parity /
//     Kelly / momentum), rebalanced periodically or on drift. No entry signals.
//  2. Strategy — run one strategy across N assets sharing an equal capital split.
// Assets are aligned onto a common union timestamp grid by forward fill.

import type { EquityPoint, Metrics, Strategy, BacktestSettings } from './types';
import type { RawBars } from './align';
import { computeMetrics } from './metrics';
import { runBacktest } from './engine';

export type WeightScheme = 'equal' | 'fixed' | 'risk_parity' | 'kelly' | 'momentum';
export type RebalanceRule = 'none' | 'weekly' | 'monthly' | 'quarterly' | 'threshold';

export interface PortfolioAsset {
  name: string;
  bars: RawBars;
  fixedWeight?: number; // for 'fixed' scheme
}

export interface AllocationConfig {
  scheme: WeightScheme;
  rebalance: RebalanceRule;
  lookback: number; // window for vol / kelly / momentum, in bars
  thresholdPct: number; // drift trigger for 'threshold'
  initialCapital: number;
  feePct: number; // charged on turnover per rebalance
}

export interface PortfolioResult {
  time: number[];
  equity: EquityPoint[];
  benchmarkEquity: number[]; // equal-weight buy & hold
  weights: { name: string; series: number[] }[];
  assetNames: string[];
  metrics: Metrics;
  correlation: number[][];
  rebalances: number;
}

interface Aligned {
  time: number[];
  closes: Float64Array[]; // per asset, forward-filled onto the union grid
  names: string[];
}

/** Build a union timestamp grid across all assets and forward-fill each close series. */
export function alignPortfolio(assets: PortfolioAsset[]): Aligned {
  const set = new Set<number>();
  for (const a of assets) for (const t of a.bars.time) set.add(t);
  const time = [...set].sort((x, y) => x - y);
  const idxOf = new Map(time.map((t, i) => [t, i]));
  const closes = assets.map((a) => {
    const arr = new Float64Array(time.length).fill(NaN);
    for (let j = 0; j < a.bars.time.length; j++) {
      const i = idxOf.get(a.bars.time[j]);
      if (i !== undefined) arr[i] = a.bars.close[j];
    }
    // forward fill
    let last = NaN;
    for (let i = 0; i < arr.length; i++) { if (!Number.isNaN(arr[i])) last = arr[i]; else arr[i] = last; }
    // back fill leading NaNs with first known value so the asset starts flat
    let first = NaN;
    for (let i = 0; i < arr.length; i++) { if (!Number.isNaN(arr[i])) { first = arr[i]; break; } }
    for (let i = 0; i < arr.length; i++) { if (Number.isNaN(arr[i])) arr[i] = first; }
    return arr;
  });
  return { time, closes, names: assets.map((a) => a.name) };
}

function returnsOf(close: Float64Array): Float64Array {
  const n = close.length;
  const r = new Float64Array(n);
  for (let i = 1; i < n; i++) r[i] = close[i - 1] > 0 ? close[i] / close[i - 1] - 1 : 0;
  return r;
}

function targetWeights(cfg: AllocationConfig, closes: Float64Array[], rets: Float64Array[], fixed: number[], t: number): number[] {
  const N = closes.length;
  const lb = cfg.lookback;
  const w = new Array(N).fill(0);
  if (cfg.scheme === 'equal') return w.map(() => 1 / N);
  if (cfg.scheme === 'fixed') {
    const sum = fixed.reduce((a, b) => a + b, 0) || 1;
    return fixed.map((x) => x / sum);
  }
  if (cfg.scheme === 'risk_parity') {
    const inv = closes.map((_, a) => {
      let sum = 0; let sumSq = 0; let cnt = 0;
      for (let i = Math.max(1, t - lb + 1); i <= t; i++) { sum += rets[a][i]; sumSq += rets[a][i] * rets[a][i]; cnt++; }
      const mean = cnt ? sum / cnt : 0;
      const varr = cnt ? Math.max(1e-12, sumSq / cnt - mean * mean) : 1;
      return 1 / Math.sqrt(varr);
    });
    const s = inv.reduce((a, b) => a + b, 0) || 1;
    return inv.map((x) => x / s);
  }
  if (cfg.scheme === 'kelly') {
    const k = closes.map((_, a) => {
      let sum = 0; let sumSq = 0; let cnt = 0;
      for (let i = Math.max(1, t - lb + 1); i <= t; i++) { sum += rets[a][i]; sumSq += rets[a][i] * rets[a][i]; cnt++; }
      const mean = cnt ? sum / cnt : 0;
      const varr = cnt ? Math.max(1e-9, sumSq / cnt - mean * mean) : 1;
      return Math.max(0, mean / varr); // long-only Kelly, capped at 0
    });
    const s = k.reduce((a, b) => a + b, 0);
    return s > 0 ? k.map((x) => x / s) : w.map(() => 1 / N);
  }
  // momentum — weight by positive rate of change over the lookback
  const roc = closes.map((c) => {
    const past = c[Math.max(0, t - lb)];
    return past > 0 ? Math.max(0, c[t] / past - 1) : 0;
  });
  const s = roc.reduce((a, b) => a + b, 0);
  return s > 0 ? roc.map((x) => x / s) : w; // all cash if nothing has positive momentum
}

function isRebalanceBar(rule: RebalanceRule, time: number[], t: number): boolean {
  if (t === 0) return true;
  if (rule === 'none') return false;
  const prev = new Date(time[t - 1]);
  const cur = new Date(time[t]);
  if (rule === 'weekly') return getWeek(cur) !== getWeek(prev);
  if (rule === 'monthly') return cur.getUTCMonth() !== prev.getUTCMonth() || cur.getUTCFullYear() !== prev.getUTCFullYear();
  if (rule === 'quarterly') return Math.floor(cur.getUTCMonth() / 3) !== Math.floor(prev.getUTCMonth() / 3) || cur.getUTCFullYear() !== prev.getUTCFullYear();
  return false; // threshold handled separately
}

function getWeek(d: Date): number {
  return Math.floor(d.getTime() / (7 * 24 * 3600 * 1000));
}

export function runAllocationPortfolio(assets: PortfolioAsset[], cfg: AllocationConfig): PortfolioResult {
  const { time, closes, names } = alignPortfolio(assets);
  const T = time.length;
  const N = closes.length;
  const rets = closes.map(returnsOf);
  const fixed = assets.map((a) => a.fixedWeight ?? 1);

  let cash = cfg.initialCapital;
  const units = new Array(N).fill(0);
  const equity: EquityPoint[] = [];
  const weightSeries: number[][] = Array.from({ length: N }, () => new Array(T).fill(0));
  let peak = cfg.initialCapital;
  let rebalances = 0;
  const feeRate = cfg.feePct / 100;

  const portValue = (t: number) => cash + units.reduce((s, u, a) => s + u * closes[a][t], 0);

  for (let t = 0; t < T; t++) {
    const value = portValue(t);
    // Decide rebalance
    let doRebal = isRebalanceBar(cfg.rebalance, time, t);
    if (cfg.rebalance === 'threshold' && !doRebal && value > 0) {
      const target = targetWeights(cfg, closes, rets, fixed, t);
      for (let a = 0; a < N; a++) {
        const curW = (units[a] * closes[a][t]) / value;
        if (Math.abs(curW - target[a]) > cfg.thresholdPct / 100) { doRebal = true; break; }
      }
    }
    if (doRebal && value > 0) {
      const target = targetWeights(cfg, closes, rets, fixed, t);
      let turnover = 0;
      for (let a = 0; a < N; a++) {
        const curVal = units[a] * closes[a][t];
        const tgtVal = value * target[a];
        turnover += Math.abs(tgtVal - curVal);
      }
      const fee = turnover * feeRate;
      const investable = value - fee;
      cash = 0;
      for (let a = 0; a < N; a++) {
        const tgtVal = investable * target[a];
        units[a] = closes[a][t] > 0 ? tgtVal / closes[a][t] : 0;
      }
      cash += investable * Math.max(0, 1 - target.reduce((s, x) => s + x, 0)); // uninvested (momentum all-cash)
      rebalances += 1;
    }
    const eq = portValue(t);
    for (let a = 0; a < N; a++) weightSeries[a][t] = eq > 0 ? (units[a] * closes[a][t]) / eq : 0;
    if (eq > peak) peak = eq;
    equity.push({ time: time[t], equity: eq, drawdownPct: peak > 0 ? ((eq - peak) / peak) * 100 : 0 });
  }

  // Equal-weight buy & hold benchmark
  const benchUnits = closes.map((c) => (cfg.initialCapital / N) / (c[0] || 1));
  const benchmarkEquity = time.map((_, t) => benchUnits.reduce((s, u, a) => s + u * closes[a][t], 0));

  const finalHodl = closes.length ? ((benchmarkEquity[T - 1] - cfg.initialCapital) / cfg.initialCapital) * 100 : 0;
  const metrics = computeMetrics([], equity, cfg.initialCapital, T, T, finalHodl);

  return {
    time, equity, benchmarkEquity,
    weights: names.map((name, a) => ({ name, series: weightSeries[a] })),
    assetNames: names, metrics,
    correlation: correlationMatrix(rets),
    rebalances,
  };
}

/** Run one strategy across N assets, each funded with an equal capital slice; sum equity. */
export function runStrategyPortfolio(assets: PortfolioAsset[], strategy: Strategy, settings: BacktestSettings): PortfolioResult {
  const { time, closes, names } = alignPortfolio(assets);
  const T = time.length;
  const N = assets.length;
  const slice = settings.initialCapital / N;
  const perAsset = assets.map((a) => {
    const bars = { time: a.bars.time, open: a.bars.open, high: a.bars.high, low: a.bars.low, close: a.bars.close, volume: a.bars.volume };
    return runBacktest(strategy, bars, { ...settings, initialCapital: slice });
  });
  // Align each asset's equity to the union grid by forward fill
  const eqSeries = perAsset.map((out) => {
    const arr = new Float64Array(T).fill(NaN);
    const idxOf = new Map(time.map((t, i) => [t, i]));
    for (const p of out.equity) { const i = idxOf.get(p.time); if (i !== undefined) arr[i] = p.equity; }
    let last = slice;
    for (let i = 0; i < T; i++) { if (Number.isNaN(arr[i])) arr[i] = last; else last = arr[i]; }
    return arr;
  });
  const equity: EquityPoint[] = [];
  let peak = settings.initialCapital;
  for (let t = 0; t < T; t++) {
    const eq = eqSeries.reduce((s, e) => s + e[t], 0);
    if (eq > peak) peak = eq;
    equity.push({ time: time[t], equity: eq, drawdownPct: peak > 0 ? ((eq - peak) / peak) * 100 : 0 });
  }
  const benchUnits = closes.map((c) => (settings.initialCapital / N) / (c[0] || 1));
  const benchmarkEquity = time.map((_, t) => benchUnits.reduce((s, u, a) => s + u * closes[a][t], 0));
  const finalHodl = ((benchmarkEquity[T - 1] - settings.initialCapital) / settings.initialCapital) * 100;
  const allTrades = perAsset.flatMap((p) => p.trades);
  const metrics = computeMetrics(allTrades, equity, settings.initialCapital, T, T, finalHodl);
  return {
    time, equity, benchmarkEquity,
    weights: names.map((name, a) => ({ name, series: Array.from(eqSeries[a], (e, t) => (equity[t].equity > 0 ? e / equity[t].equity : 0)) })),
    assetNames: names, metrics,
    correlation: correlationMatrix(closes.map(returnsOf)),
    rebalances: 0,
  };
}

function correlationMatrix(rets: Float64Array[]): number[][] {
  const N = rets.length;
  const M = Array.from({ length: N }, () => new Array(N).fill(0));
  const means = rets.map((r) => { let s = 0; for (let i = 1; i < r.length; i++) s += r[i]; return s / Math.max(1, r.length - 1); });
  for (let a = 0; a < N; a++) {
    for (let b = a; b < N; b++) {
      let cov = 0; let va = 0; let vb = 0;
      for (let i = 1; i < rets[a].length; i++) {
        const da = rets[a][i] - means[a];
        const db = rets[b][i] - means[b];
        cov += da * db; va += da * da; vb += db * db;
      }
      const corr = va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
      M[a][b] = corr; M[b][a] = corr;
    }
  }
  return M;
}
