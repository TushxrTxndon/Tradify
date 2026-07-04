'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { BacktestSettings, MarketEvent, Metrics, OptimizationRun, Strategy } from './types';
import type { OHLCV } from './indicators';
import type { EngineOutput } from './engine';
import type { MonteCarloConfig, MonteCarloResult } from './montecarlo';
import type { WorkerRequest, WorkerResponse } from './backtest.worker';

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (done: number, total: number) => void;
}

// Distributes Omit across the union so each variant keeps its discriminant-specific fields.
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type JobRequest = Exclude<DistributiveOmit<WorkerRequest, 'id'>, { type: 'cancel' }>;

export interface OptimizeResult {
  runs: OptimizationRun[];
  keys: string[];
  total: number;
  capped: boolean;
}

/**
 * Hook exposing the compute worker as promise-returning methods. The worker keeps
 * heavy backtests/optimizations off the main thread so the UI stays responsive.
 * Falls back to synchronous execution if Web Workers are unavailable.
 */
export function useEngine() {
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, Pending>());
  const nextId = useRef(1);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('./backtest.worker.ts', import.meta.url));
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      const p = pending.current.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress') p.onProgress?.(msg.done, msg.total);
      else if (msg.type === 'result') { pending.current.delete(msg.id); p.resolve(msg.payload); }
      else if (msg.type === 'error') { pending.current.delete(msg.id); p.reject(new Error(msg.message)); }
    };
    workerRef.current = worker;
    return () => { worker.terminate(); workerRef.current = null; pending.current.clear(); };
  }, []);

  const send = useCallback(<T>(req: JobRequest, onProgress?: (d: number, t: number) => void): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      const worker = workerRef.current;
      const id = nextId.current++;
      if (!worker) {
        // Synchronous fallback (SSR / no-worker environments)
        import('./engine').then(async ({ runBacktest }) => {
          try {
            if (req.type === 'backtest') resolve(runBacktest(req.strategy, req.bars, req.settings, undefined, undefined, req.refData, req.events) as T);
            else if (req.type === 'optimize') {
              const { buildGrid, runOptimization, scoreOf } = await import('./optimizer');
              const grid = buildGrid(req.strategy.parameters);
              const runs = await runOptimization(req.strategy, req.bars, req.settings, grid, onProgress ?? (() => {}), req.objective, () => false, req.refData, req.events);
              runs.sort((a, b) => scoreOf(b.metrics, req.objective) - scoreOf(a.metrics, req.objective));
              resolve({ runs, keys: grid.keys, total: grid.total, capped: grid.capped } as T);
            } else if (req.type === 'montecarlo') {
              const { monteCarlo } = await import('./montecarlo');
              resolve(monteCarlo(req.pnlPct, req.config) as T);
            }
          } catch (err) { reject(err instanceof Error ? err : new Error(String(err))); }
        });
        return;
      }
      pending.current.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      worker.postMessage({ ...req, id } as WorkerRequest);
    });
  }, []);

  const backtest = useCallback(
    (strategy: Strategy, bars: OHLCV, settings: BacktestSettings, refData?: Record<string, OHLCV>, events?: MarketEvent[]) =>
      send<EngineOutput>({ type: 'backtest', strategy, bars, settings, refData, events }),
    [send]
  );

  const optimize = useCallback(
    (strategy: Strategy, bars: OHLCV, settings: BacktestSettings, objective: keyof Metrics, onProgress?: (d: number, t: number) => void, refData?: Record<string, OHLCV>, events?: MarketEvent[]) =>
      send<OptimizeResult>({ type: 'optimize', strategy, bars, settings, objective, refData, events }, onProgress),
    [send]
  );

  const montecarlo = useCallback(
    (pnlPct: number[], config: MonteCarloConfig) =>
      send<MonteCarloResult>({ type: 'montecarlo', pnlPct, config }),
    [send]
  );

  const cancel = useCallback((_: number) => {
    // Broadcast cancel to the worker for all in-flight jobs (we track one at a time per page).
    const worker = workerRef.current;
    if (worker) {
      for (const id of pending.current.keys()) worker.postMessage({ type: 'cancel', id } as WorkerRequest);
    }
  }, []);

  return { backtest, optimize, montecarlo, cancel };
}
