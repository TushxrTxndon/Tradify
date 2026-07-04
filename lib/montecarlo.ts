// Monte Carlo forward projection via bootstrap resampling of historical trade returns.
// Given the per-trade P&L% sequence, we resample (with replacement) many random
// orderings/selections of trades and compound them forward to build an outcome
// distribution — percentile equity bands, risk of ruin, drawdown distribution, Kelly.

export interface MonteCarloConfig {
  paths: number; // number of simulated equity paths (e.g. 1000)
  horizon: number; // trades per path (default: historical trade count)
  startEquity: number;
  ruinDrawdownPct: number; // a path "ruins" if it draws down more than this from its peak (e.g. 50)
  seed?: number;
}

export interface MonteCarloResult {
  steps: number; // horizon
  // percentile bands over equity at each step (index 0..horizon). Each is length horizon+1.
  p5: number[]; p25: number[]; p50: number[]; p75: number[]; p95: number[];
  finalP5: number; finalP50: number; finalP95: number;
  finalMeanReturnPct: number;
  riskOfRuinPct: number; // % of paths that hit the ruin drawdown
  maxDrawdownP50: number; // median of per-path max drawdown %
  maxDrawdownP95: number; // 95th percentile (bad case) max drawdown %
  kellyFraction: number; // from win rate & payoff of the input trades
  tradesUsed: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function monteCarlo(pnlPct: number[], config: MonteCarloConfig): MonteCarloResult {
  const rand = mulberry32(config.seed ?? 123456789);
  const trades = pnlPct.filter((v) => Number.isFinite(v));
  const horizon = Math.max(1, Math.round(config.horizon));
  const paths = Math.max(1, Math.round(config.paths));
  const start = config.startEquity;

  // Kelly from the historical trades (fraction of bankroll)
  const wins = trades.filter((t) => t > 0);
  const losses = trades.filter((t) => t <= 0);
  const winRate = trades.length ? wins.length / trades.length : 0;
  const avgWin = wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a, b) => a + b, 0) / losses.length) : 0;
  const payoff = avgLoss > 0 ? avgWin / avgLoss : 0;
  const kelly = payoff > 0 ? winRate - (1 - winRate) / payoff : 0;

  if (trades.length === 0) {
    const flat = new Array(horizon + 1).fill(start);
    return {
      steps: horizon, p5: flat, p25: flat, p50: flat, p75: flat, p95: flat,
      finalP5: start, finalP50: start, finalP95: start, finalMeanReturnPct: 0,
      riskOfRuinPct: 0, maxDrawdownP50: 0, maxDrawdownP95: 0, kellyFraction: 0, tradesUsed: 0,
    };
  }

  // equityAtStep[step] = array of `paths` equity values (for percentile bands)
  const equityAtStep: Float64Array[] = Array.from({ length: horizon + 1 }, () => new Float64Array(paths));
  const finals: number[] = new Array(paths);
  const maxDDs: number[] = new Array(paths);
  let ruinCount = 0;

  for (let p = 0; p < paths; p++) {
    let equity = start;
    let peak = start;
    let maxDD = 0;
    let ruined = false;
    equityAtStep[0][p] = start;
    for (let s = 1; s <= horizon; s++) {
      const pick = trades[Math.floor(rand() * trades.length)];
      equity = equity * (1 + pick / 100);
      if (equity <= 0) equity = 0;
      if (equity > peak) peak = equity;
      const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      if (dd > maxDD) maxDD = dd;
      if (!ruined && dd >= config.ruinDrawdownPct) ruined = true;
      equityAtStep[s][p] = equity;
    }
    finals[p] = equity;
    maxDDs[p] = maxDD;
    if (ruined) ruinCount += 1;
  }

  const band = (pct: number): number[] => {
    const out: number[] = new Array(horizon + 1);
    for (let s = 0; s <= horizon; s++) {
      const col = Array.from(equityAtStep[s]).sort((a, b) => a - b);
      out[s] = percentile(col, pct);
    }
    return out;
  };

  const finalsSorted = [...finals].sort((a, b) => a - b);
  const ddSorted = [...maxDDs].sort((a, b) => a - b);
  const meanFinal = finals.reduce((a, b) => a + b, 0) / finals.length;

  return {
    steps: horizon,
    p5: band(5), p25: band(25), p50: band(50), p75: band(75), p95: band(95),
    finalP5: percentile(finalsSorted, 5),
    finalP50: percentile(finalsSorted, 50),
    finalP95: percentile(finalsSorted, 95),
    finalMeanReturnPct: ((meanFinal - start) / start) * 100,
    riskOfRuinPct: (ruinCount / paths) * 100,
    maxDrawdownP50: percentile(ddSorted, 50),
    maxDrawdownP95: percentile(ddSorted, 95),
    kellyFraction: kelly,
    tradesUsed: trades.length,
  };
}
