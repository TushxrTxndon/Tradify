'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, loadBars } from '@/lib/db';
import { DEFAULT_SETTINGS } from '@/lib/engine';
import { alignBars } from '@/lib/align';
import type { OHLCV } from '@/lib/indicators';
import { useEngine } from '@/lib/useEngine';
import { MAX_COMBOS, OBJECTIVES, buildGrid, scoreOf } from '@/lib/optimizer';
import type { Metrics, OptimizationRun, Strategy } from '@/lib/types';
import { fmtMoney, fmtNum, fmtPct } from '@/lib/metrics';
import { divergingColor, inkFor } from '@/components/charts/chartUtils';

export default function OptimizePage() {
  const engine = useEngine();
  const strategies = useLiveQuery(() => db.strategies.orderBy('updatedAt').reverse().toArray(), []);
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);

  const [strategyId, setStrategyId] = useState<number | null>(null);
  const [datasetId, setDatasetId] = useState<number | null>(null);
  const [objective, setObjective] = useState<keyof Metrics>('sharpe');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [runs, setRuns] = useState<OptimizationRun[] | null>(null);
  const [ranStrategy, setRanStrategy] = useState<Strategy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (strategies && strategies.length > 0 && strategyId === null) setStrategyId(strategies[0].id!);
  }, [strategies, strategyId]);
  useEffect(() => {
    if (datasets && datasets.length > 0 && datasetId === null) setDatasetId(datasets[0].id!);
  }, [datasets, datasetId]);

  const selectedStrategy = useMemo(
    () => strategies?.find((s) => s.id === strategyId) ?? null,
    [strategies, strategyId]
  );

  const gridPreview = useMemo(
    () => (selectedStrategy ? buildGrid(selectedStrategy.parameters) : null),
    [selectedStrategy]
  );

  const start = async () => {
    setError(null);
    if (strategyId == null || datasetId == null) return;
    const strategy = await db.strategies.get(strategyId);
    const bars = await loadBars(datasetId);
    const meta = await db.datasets.get(datasetId);
    if (!strategy || !bars || !meta) { setError('Strategy or dataset not found.'); return; }
    const grid = buildGrid(strategy.parameters);
    if (grid.total === 0) {
      setError('No parameters are marked for optimization. Open the strategy and tick “Opt” on at least one parameter.');
      return;
    }
    cancelRef.current = false;
    setRunning(true);
    setRuns(null);
    setProgress({ done: 0, total: grid.total });
    try {
      let refData: Record<string, OHLCV> | undefined;
      if (strategy.references && strategy.references.length > 0) {
        refData = {};
        for (const ref of strategy.references) {
          const rb = await loadBars(ref.datasetId);
          if (rb) refData[ref.alias] = alignBars(bars.time, rb);
        }
      }
      const { runs: results } = await engine.optimize(
        strategy, bars, DEFAULT_SETTINGS, objective,
        (done, total) => setProgress({ done, total }), refData
      );
      setRuns(results);
      setRanStrategy(strategy);
      await db.optimizations.add({
        strategyId, strategyName: strategy.name,
        datasetId, datasetName: meta.name,
        createdAt: Date.now(), objective,
        paramKeys: grid.keys,
        runs: results.slice(0, 500),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const applyParams = async (values: Record<string, number>) => {
    if (!ranStrategy?.id) return;
    const s = await db.strategies.get(ranStrategy.id);
    if (!s) return;
    s.parameters = s.parameters.map((p) => (values[p.key] !== undefined ? { ...p, value: values[p.key] } : p));
    s.updatedAt = Date.now();
    await db.strategies.put(s);
    alert(`Applied ${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(', ')} to "${s.name}".`);
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Optimize</h1>
          <div className="page-sub">Grid-search a strategy&apos;s parameters to find robust settings. Beware overfitting — prefer wide plateaus of good results over single sharp peaks.</div>
        </div>
      </div>

      <div className="card">
        <div className="form-row">
          <div style={{ minWidth: 220, flex: 1 }}>
            <label className="field">Strategy</label>
            <select className="input" value={strategyId ?? ''} onChange={(e) => setStrategyId(e.target.value ? +e.target.value : null)}>
              <option value="">Select…</option>
              {strategies?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 220, flex: 1 }}>
            <label className="field">Dataset</label>
            <select className="input" value={datasetId ?? ''} onChange={(e) => setDatasetId(e.target.value ? +e.target.value : null)}>
              <option value="">Select…</option>
              {datasets?.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.barCount.toLocaleString()} bars)</option>)}
            </select>
          </div>
          <div>
            <label className="field">Objective (maximize)</label>
            <select className="input" value={objective} onChange={(e) => setObjective(e.target.value as keyof Metrics)}>
              {OBJECTIVES.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </div>
          {!running ? (
            <button className="btn primary" onClick={start} disabled={!gridPreview || gridPreview.total === 0} style={{ minWidth: 120 }}>◎ Optimize</button>
          ) : (
            <button className="btn danger" onClick={() => { cancelRef.current = true; engine.cancel(0); }}>Stop</button>
          )}
        </div>

        {selectedStrategy && gridPreview && (
          <div style={{ marginTop: 12 }}>
            {gridPreview.total === 0 ? (
              <p className="hint">
                No optimizable parameters on this strategy. <Link href={`/strategies/${selectedStrategy.id}`} style={{ color: 'var(--accent)' }}>Open it in the builder</Link> and tick “Opt” next to the parameters you want to sweep.
              </p>
            ) : (
              <p className="hint">
                Sweeping <strong style={{ color: 'var(--text-primary)' }}>{gridPreview.keys.join(', ')}</strong> — {gridPreview.total.toLocaleString()} combinations
                {gridPreview.capped && <span style={{ color: 'var(--warning)' }}> (capped at {MAX_COMBOS.toLocaleString()}; narrow your ranges)</span>}
              </p>
            )}
          </div>
        )}

        {progress && running && (
          <div style={{ marginTop: 12 }}>
            <div className="progress-track"><div className="progress-fill" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></div>
            <div className="hint num" style={{ marginTop: 5 }}>{progress.done.toLocaleString()} / {progress.total.toLocaleString()} combinations tested</div>
          </div>
        )}
      </div>

      {error && (
        <div className="card" style={{ marginTop: 16, borderColor: 'rgba(208,59,59,0.4)' }}>
          <span style={{ color: 'var(--down)' }}>{error}</span>
        </div>
      )}

      {runs && runs.length > 0 && (
        <ResultsView runs={runs} objective={objective} onApply={applyParams} strategyId={ranStrategy?.id ?? null} />
      )}
      {runs && runs.length === 0 && (
        <div className="empty" style={{ marginTop: 16 }}>
          <div className="empty-title">No valid results</div>
          Every combination failed or was cancelled before completing.
        </div>
      )}
    </div>
  );
}

function ResultsView({ runs, objective, onApply, strategyId }: {
  runs: OptimizationRun[];
  objective: keyof Metrics;
  onApply: (v: Record<string, number>) => void;
  strategyId: number | null;
}) {
  const keys = Object.keys(runs[0].paramValues);
  const twoParam = keys.length === 2;
  const objLabel = OBJECTIVES.find((o) => o.key === objective)?.label ?? objective;

  return (
    <>
      {twoParam && <ParamHeatmap runs={runs} keys={keys} objective={objective} objLabel={objLabel} />}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h3 className="card-title">Results — best first by {objLabel}</h3>
          <span className="hint">{runs.length.toLocaleString()} runs</span>
        </div>
        <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                {keys.map((k) => <th key={k}>{`{${k}}`}</th>)}
                <th>Net profit</th><th>CAGR</th><th>Max DD</th><th>Sharpe</th><th>PF</th><th>Win rate</th><th>Trades</th><th></th>
              </tr>
            </thead>
            <tbody>
              {runs.slice(0, 300).map((r, i) => (
                <tr key={i} style={i === 0 ? { background: 'var(--accent-dim)' } : undefined}>
                  <td>{i + 1}</td>
                  {keys.map((k) => <td key={k} style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{r.paramValues[k]}</td>)}
                  <td className={r.metrics.netProfit >= 0 ? 'pos' : 'neg'}>{fmtMoney(r.metrics.netProfit)}</td>
                  <td className={r.metrics.cagr >= 0 ? 'pos' : 'neg'}>{fmtPct(r.metrics.cagr, 1)}</td>
                  <td className="neg">-{fmtPct(Math.abs(r.metrics.maxDrawdownPct), 1)}</td>
                  <td>{fmtNum(r.metrics.sharpe)}</td>
                  <td>{fmtNum(r.metrics.profitFactor)}</td>
                  <td>{fmtPct(r.metrics.winRate, 1)}</td>
                  <td>{r.metrics.totalTrades}</td>
                  <td>
                    <button className="btn sm" onClick={() => onApply(r.paramValues)} disabled={strategyId == null} title="Set these values on the strategy">
                      Apply
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {runs.length > 300 && <p className="hint" style={{ marginTop: 8 }}>Showing top 300 of {runs.length.toLocaleString()}.</p>}
      </div>
    </>
  );
}

function ParamHeatmap({ runs, keys, objective, objLabel }: {
  runs: OptimizationRun[];
  keys: string[];
  objective: keyof Metrics;
  objLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const { xs, ys, byKey, maxAbs } = useMemo(() => {
    const xsSet = new Set<number>();
    const ysSet = new Set<number>();
    const byKey = new Map<string, number>();
    let maxAbs = 0;
    for (const r of runs) {
      const x = r.paramValues[keys[0]];
      const y = r.paramValues[keys[1]];
      xsSet.add(x); ysSet.add(y);
      const score = scoreOf(r.metrics, objective);
      byKey.set(`${x}|${y}`, score);
      if (Number.isFinite(score) && Math.abs(score) > maxAbs) maxAbs = Math.abs(score);
    }
    return { xs: [...xsSet].sort((a, b) => a - b), ys: [...ysSet].sort((a, b) => a - b), byKey, maxAbs };
  }, [runs, keys, objective]);

  if (xs.length < 2 || ys.length < 2 || xs.length * ys.length > 3000) return null;

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <h3 className="card-title">Parameter surface — {objLabel}</h3>
        <span className="hint">look for broad bright regions, not lone bright cells</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 2 }}>
          <thead>
            <tr>
              <th style={{ fontSize: 11, color: 'var(--text-muted)', padding: 4 }}>{`{${keys[1]}}`} \ {`{${keys[0]}}`}</th>
              {xs.map((x) => <th key={x} style={{ fontSize: 11, color: 'var(--text-muted)', padding: 4, fontVariantNumeric: 'tabular-nums' }}>{x}</th>)}
            </tr>
          </thead>
          <tbody>
            {ys.map((y) => (
              <tr key={y}>
                <td style={{ fontSize: 11, color: 'var(--text-muted)', padding: 4, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{y}</td>
                {xs.map((x) => {
                  const v = byKey.get(`${x}|${y}`);
                  if (v === undefined) return <td key={x} />;
                  const bg = divergingColor(v, maxAbs);
                  const label = Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}K` : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2);
                  return (
                    <td
                      key={x}
                      title={`${keys[0]}=${x}, ${keys[1]}=${y}: ${v.toFixed(3)}`}
                      style={{ background: bg, color: inkFor(bg), fontSize: 10.5, padding: '5px 7px', textAlign: 'center', borderRadius: 3, minWidth: 40, fontVariantNumeric: 'tabular-nums', cursor: 'default', outline: hover === `${x}|${y}` ? '2px solid #fff' : 'none' }}
                      onMouseEnter={() => setHover(`${x}|${y}`)}
                      onMouseLeave={() => setHover(null)}
                    >
                      {label}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
