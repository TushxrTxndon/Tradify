/// <reference lib="webworker" />
// Off-main-thread compute: backtests, optimizations, Monte Carlo, portfolio runs.
// Keeps the UI responsive during heavy work. Imports only pure-lib code (no DOM).

import type { BacktestSettings, MarketEvent, Metrics, Strategy } from './types';
import type { OHLCV } from './indicators';
import { runBacktest } from './engine';
import { buildGrid, runOptimization, scoreOf } from './optimizer';
import { monteCarlo, type MonteCarloConfig } from './montecarlo';

export type WorkerRequest =
  | { type: 'backtest'; id: number; strategy: Strategy; bars: OHLCV; settings: BacktestSettings; refData?: Record<string, OHLCV>; events?: MarketEvent[] }
  | { type: 'optimize'; id: number; strategy: Strategy; bars: OHLCV; settings: BacktestSettings; objective: keyof Metrics; refData?: Record<string, OHLCV>; events?: MarketEvent[] }
  | { type: 'montecarlo'; id: number; pnlPct: number[]; config: MonteCarloConfig }
  | { type: 'cancel'; id: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'result'; id: number; payload: unknown }
  | { type: 'error'; id: number; message: string };

const cancelled = new Set<number>();

const ctx = self as unknown as Worker;

ctx.addEventListener('message', async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.id);
    return;
  }
  const post = (r: WorkerResponse) => ctx.postMessage(r);
  try {
    if (msg.type === 'backtest') {
      const out = runBacktest(msg.strategy, msg.bars, msg.settings, undefined, undefined, msg.refData, msg.events);
      post({ type: 'result', id: msg.id, payload: out });
    } else if (msg.type === 'optimize') {
      const grid = buildGrid(msg.strategy.parameters);
      const runs = await runOptimization(
        msg.strategy, msg.bars, msg.settings, grid,
        (done, total) => post({ type: 'progress', id: msg.id, done, total }),
        msg.objective,
        () => cancelled.has(msg.id),
        msg.refData,
        msg.events
      );
      runs.sort((a, b) => scoreOf(b.metrics, msg.objective) - scoreOf(a.metrics, msg.objective));
      post({ type: 'result', id: msg.id, payload: { runs, keys: grid.keys, total: grid.total, capped: grid.capped } });
    } else if (msg.type === 'montecarlo') {
      const res = monteCarlo(msg.pnlPct, msg.config);
      post({ type: 'result', id: msg.id, payload: res });
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(msg.id);
  }
});
