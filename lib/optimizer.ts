import type { BacktestSettings, Metrics, OptimizationRun, Strategy, StrategyParameter } from './types';
import type { OHLCV } from './indicators';
import { runBacktest } from './engine';

export interface GridInfo {
  combos: Record<string, number>[];
  keys: string[];
  total: number;
  capped: boolean;
}

export const MAX_COMBOS = 20_000;

export function buildGrid(params: StrategyParameter[]): GridInfo {
  const optimizable = params.filter((p) => p.optimize);
  const keys = optimizable.map((p) => p.key);
  if (optimizable.length === 0) return { combos: [], keys: [], total: 0, capped: false };

  const values: number[][] = optimizable.map((p) => {
    const vals: number[] = [];
    const step = p.step > 0 ? p.step : 1;
    for (let v = p.min; v <= p.max + 1e-9; v += step) vals.push(Math.round(v * 1e6) / 1e6);
    return vals.length ? vals : [p.value];
  });

  let total = values.reduce((a, v) => a * v.length, 1);
  const capped = total > MAX_COMBOS;

  const combos: Record<string, number>[] = [];
  const idx = new Array(values.length).fill(0);
  outer: while (combos.length < Math.min(total, MAX_COMBOS)) {
    const combo: Record<string, number> = {};
    for (let i = 0; i < keys.length; i++) combo[keys[i]] = values[i][idx[i]];
    combos.push(combo);
    // increment odometer
    for (let i = values.length - 1; i >= 0; i--) {
      idx[i] += 1;
      if (idx[i] < values[i].length) continue outer;
      idx[i] = 0;
      if (i === 0) break outer;
    }
  }
  if (capped) total = MAX_COMBOS;
  return { combos, keys, total, capped };
}

/**
 * Runs the grid search cooperatively: processes in chunks and yields to the event
 * loop so the UI can render progress and honor cancellation.
 */
export async function runOptimization(
  strategy: Strategy,
  data: OHLCV,
  settings: BacktestSettings,
  grid: GridInfo,
  onProgress: (done: number, total: number, best: OptimizationRun | null) => void,
  objective: keyof Metrics,
  isCancelled: () => boolean,
  refData?: Record<string, import('./indicators').OHLCV>,
  events?: import('./types').MarketEvent[]
): Promise<OptimizationRun[]> {
  const runs: OptimizationRun[] = [];
  let best: OptimizationRun | null = null;
  const chunk = Math.max(1, Math.min(25, Math.floor(2000 / Math.max(1, data.close.length / 1000))));
  // Shared across all combos: identical indicator series (e.g. the slow MA while the
  // fast MA varies) are computed once, not per combo.
  const sharedCache = new Map<string, Float64Array>();

  for (let i = 0; i < grid.combos.length; i++) {
    if (isCancelled()) break;
    const combo = grid.combos[i];
    try {
      const out = runBacktest(strategy, data, settings, combo, sharedCache, refData, events);
      const run: OptimizationRun = { paramValues: combo, metrics: out.metrics };
      runs.push(run);
      if (!best || scoreOf(run.metrics, objective) > scoreOf(best.metrics, objective)) best = run;
    } catch {
      // combo produced an invalid configuration (e.g. period 0) — skip
    }
    if (i % chunk === chunk - 1 || i === grid.combos.length - 1) {
      onProgress(i + 1, grid.combos.length, best);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return runs;
}

export function scoreOf(m: Metrics, objective: keyof Metrics): number {
  let v = m[objective] as number;
  if (!Number.isFinite(v)) v = v > 0 ? 1e12 : -1e12;
  // Lower-is-better metrics get negated so "max score" is always the goal
  if (objective === 'maxDrawdownPct' || objective === 'maxDrawdownValue' || objective === 'maxConsecLosses' || objective === 'totalCosts') {
    return -v;
  }
  return v;
}

export const OBJECTIVES: { key: keyof Metrics; label: string }[] = [
  { key: 'netProfit', label: 'Net profit' },
  { key: 'sharpe', label: 'Sharpe ratio' },
  { key: 'sortino', label: 'Sortino ratio' },
  { key: 'profitFactor', label: 'Profit factor' },
  { key: 'calmar', label: 'Calmar ratio' },
  { key: 'winRate', label: 'Win rate' },
  { key: 'maxDrawdownPct', label: 'Min drawdown' },
  { key: 'expectancy', label: 'Expectancy' },
];
