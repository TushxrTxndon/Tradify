'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, loadBars } from '@/lib/db';
import {
  runAllocationPortfolio, runStrategyPortfolio,
  type AllocationConfig, type PortfolioAsset, type PortfolioResult, type WeightScheme, type RebalanceRule,
} from '@/lib/portfolio';
import { DEFAULT_SETTINGS } from '@/lib/engine';
import StatTiles, { metricTiles } from '@/components/StatTiles';
import TimeSeriesChart from '@/components/charts/TimeSeriesChart';
import { SERIES_COLORS, divergingColor, fmtAxis, inkFor } from '@/components/charts/chartUtils';
import { fmtPct } from '@/lib/metrics';

const SCHEMES: { v: WeightScheme; label: string; hint: string }[] = [
  { v: 'equal', label: 'Equal weight', hint: 'Same allocation to every asset.' },
  { v: 'fixed', label: 'Fixed weights', hint: 'Custom weights you set per asset.' },
  { v: 'risk_parity', label: 'Risk parity', hint: 'Inverse-volatility weights — each asset contributes equal risk.' },
  { v: 'kelly', label: 'Kelly', hint: 'Weight by rolling return/variance (long-only, capped).' },
  { v: 'momentum', label: 'Momentum', hint: 'Weight by positive rate-of-change; goes to cash when nothing trends up.' },
];
const REBALANCES: { v: RebalanceRule; label: string }[] = [
  { v: 'none', label: 'Buy & hold (no rebalance)' },
  { v: 'weekly', label: 'Weekly' },
  { v: 'monthly', label: 'Monthly' },
  { v: 'quarterly', label: 'Quarterly' },
  { v: 'threshold', label: 'On drift threshold' },
];

export default function PortfolioPage() {
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);
  const strategies = useLiveQuery(() => db.strategies.orderBy('updatedAt').reverse().toArray(), []);

  const [mode, setMode] = useState<'allocation' | 'strategy'>('allocation');
  const [selected, setSelected] = useState<number[]>([]);
  const [scheme, setScheme] = useState<WeightScheme>('equal');
  const [rebalance, setRebalance] = useState<RebalanceRule>('monthly');
  const [lookback, setLookback] = useState(30);
  const [threshold, setThreshold] = useState(5);
  const [fee, setFee] = useState(0.05);
  const [fixedWeights, setFixedWeights] = useState<Record<number, number>>({});
  const [strategyId, setStrategyId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ res: PortfolioResult; initial: number } | null>(null);

  useEffect(() => {
    if (datasets && selected.length === 0 && datasets.length >= 2) setSelected(datasets.slice(0, Math.min(4, datasets.length)).map((d) => d.id!));
  }, [datasets, selected.length]);
  useEffect(() => {
    if (strategies && strategies.length && strategyId === null) setStrategyId(strategies[0].id!);
  }, [strategies, strategyId]);

  const toggle = (id: number) => setSelected((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const run = async () => {
    setError(null);
    if (selected.length < 2) { setError('Select at least two assets.'); return; }
    setRunning(true);
    try {
      await new Promise((r) => setTimeout(r, 20));
      const assets: PortfolioAsset[] = [];
      for (const id of selected) {
        const bars = await loadBars(id);
        const meta = datasets?.find((d) => d.id === id);
        if (bars && meta) assets.push({ name: meta.name, bars, fixedWeight: fixedWeights[id] ?? 1 });
      }
      if (assets.length < 2) throw new Error('Could not load the selected datasets.');
      const initial = DEFAULT_SETTINGS.initialCapital;
      let res: PortfolioResult;
      if (mode === 'allocation') {
        const cfg: AllocationConfig = { scheme, rebalance, lookback, thresholdPct: threshold, initialCapital: initial, feePct: fee };
        res = runAllocationPortfolio(assets, cfg);
      } else {
        const strat = await db.strategies.get(strategyId!);
        if (!strat) throw new Error('Select a strategy.');
        res = runStrategyPortfolio(assets, strat, { ...DEFAULT_SETTINGS, initialCapital: initial });
      }
      setResult({ res, initial });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResult(null);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Portfolio</h1>
          <div className="page-sub">Backtest a basket of assets — allocation schemes with rebalancing, or one strategy run across many markets sharing capital.</div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', gap: 4, border: '1px solid var(--border)', borderRadius: 6, padding: 2, width: 'fit-content', marginBottom: 14 }}>
          <button className={`btn sm${mode === 'allocation' ? ' primary' : ' ghost'}`} onClick={() => setMode('allocation')}>Allocation</button>
          <button className={`btn sm${mode === 'strategy' ? ' primary' : ' ghost'}`} onClick={() => setMode('strategy')}>Strategy across assets</button>
        </div>

        <label className="field">Assets ({selected.length} selected)</label>
        {!datasets || datasets.length < 2 ? (
          <p className="hint">Need at least two datasets. <Link href="/data" style={{ color: 'var(--accent)' }}>Add market data</Link>.</p>
        ) : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            {datasets.map((d, i) => {
              const on = selected.includes(d.id!);
              const idx = selected.indexOf(d.id!);
              return (
                <button key={d.id} className={`btn sm${on ? '' : ' ghost'}`} onClick={() => toggle(d.id!)}
                  style={on ? { borderColor: SERIES_COLORS[idx % 8], color: 'var(--text-primary)' } : undefined}>
                  {on && <span style={{ width: 8, height: 8, borderRadius: 2, background: SERIES_COLORS[idx % 8], display: 'inline-block', marginRight: 6 }} />}
                  {d.name}
                </button>
              );
            })}
          </div>
        )}

        {mode === 'allocation' ? (
          <div className="form-row">
            <div style={{ minWidth: 180 }}>
              <label className="field">Weighting scheme</label>
              <select className="input" value={scheme} onChange={(e) => setScheme(e.target.value as WeightScheme)}>
                {SCHEMES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
              </select>
            </div>
            <div style={{ minWidth: 180 }}>
              <label className="field">Rebalance</label>
              <select className="input" value={rebalance} onChange={(e) => setRebalance(e.target.value as RebalanceRule)}>
                {REBALANCES.map((r) => <option key={r.v} value={r.v}>{r.label}</option>)}
              </select>
            </div>
            {(scheme === 'risk_parity' || scheme === 'kelly' || scheme === 'momentum') && (
              <div><label className="field">Lookback (bars)</label>
                <input className="input num" type="number" min={5} max={365} style={{ width: 90 }} value={lookback} onChange={(e) => setLookback(Math.max(5, +e.target.value || 30))} /></div>
            )}
            {rebalance === 'threshold' && (
              <div><label className="field">Drift %</label>
                <input className="input num" type="number" min={1} max={50} style={{ width: 80 }} value={threshold} onChange={(e) => setThreshold(Math.max(1, +e.target.value || 5))} /></div>
            )}
            <div><label className="field">Rebalance fee %</label>
              <input className="input num" type="number" step={0.01} min={0} style={{ width: 90 }} value={fee} onChange={(e) => setFee(Math.max(0, +e.target.value || 0))} /></div>
            <button className="btn primary" onClick={run} disabled={running || selected.length < 2} style={{ minWidth: 120 }}>{running ? 'Running…' : '◱ Run portfolio'}</button>
          </div>
        ) : (
          <div className="form-row">
            <div style={{ minWidth: 220, flex: 1 }}>
              <label className="field">Strategy</label>
              <select className="input" value={strategyId ?? ''} onChange={(e) => setStrategyId(e.target.value ? +e.target.value : null)}>
                {strategies?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <button className="btn primary" onClick={run} disabled={running || selected.length < 2} style={{ minWidth: 120 }}>{running ? 'Running…' : '◱ Run portfolio'}</button>
          </div>
        )}

        {scheme === 'fixed' && mode === 'allocation' && selected.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <label className="field">Fixed weights (relative)</label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {selected.map((id) => {
                const meta = datasets?.find((d) => d.id === id);
                return (
                  <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span className="hint">{meta?.name}</span>
                    <input className="input compact num" type="number" min={0} step={0.1} style={{ width: 64 }} value={fixedWeights[id] ?? 1}
                      onChange={(e) => setFixedWeights((w) => ({ ...w, [id]: Math.max(0, +e.target.value || 0) }))} />
                  </span>
                );
              })}
            </div>
          </div>
        )}
        <p className="hint" style={{ marginTop: 10 }}>{mode === 'allocation' ? SCHEMES.find((s) => s.v === scheme)?.hint : 'Runs the chosen strategy independently on each asset with an equal capital slice, then sums the equity curves.'}</p>
      </div>

      {error && <div className="card" style={{ marginTop: 16, borderColor: 'rgba(208,59,59,0.4)' }}><span style={{ color: 'var(--down)' }}>{error}</span></div>}

      {result && <PortfolioResults result={result.res} initial={result.initial} mode={mode} />}
    </div>
  );
}

function PortfolioResults({ result, initial, mode }: { result: PortfolioResult; initial: number; mode: string }) {
  const equitySeries = useMemo(() => [
    { name: 'Portfolio', times: result.time, values: result.equity.map((p) => p.equity), color: '#3987e5' },
    { name: 'Equal-weight buy & hold', times: result.time, values: result.benchmarkEquity, color: '#c98500' },
  ], [result]);

  const weightSeries = useMemo(() => result.weights.map((w, i) => ({
    name: w.name, times: result.time, values: w.series.map((v) => v * 100), color: SERIES_COLORS[i % 8],
  })), [result]);

  const maxAbsCorr = 1;
  return (
    <div style={{ marginTop: 18 }}>
      <StatTiles tiles={metricTiles(result.metrics)} />
      <div className="card" style={{ marginTop: 16 }}>
        <TimeSeriesChart series={equitySeries} height={300} valueFmt={(v) => `$${fmtAxis(v)}`} title="Portfolio equity vs equal-weight buy & hold" />
        <p className="hint" style={{ marginTop: 6 }}>
          Alpha vs buy &amp; hold: <strong className={result.metrics.alphaVsHodl >= 0 ? 'pos' : 'neg'}>{fmtPct(result.metrics.alphaVsHodl)}</strong>
          {result.rebalances > 0 && <> · {result.rebalances} rebalances</>}
        </p>
      </div>

      {mode === 'allocation' && (
        <div className="card">
          <TimeSeriesChart series={weightSeries} height={220} valueFmt={(v) => `${v.toFixed(0)}%`} title="Allocation weights over time" />
        </div>
      )}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h3 className="card-title">Asset correlation (returns)</h3></div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 2 }}>
              <thead><tr><th></th>{result.assetNames.map((n) => <th key={n} style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: 4, maxWidth: 70, overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.slice(0, 8)}</th>)}</tr></thead>
            <tbody>
              {result.correlation.map((row, a) => (
                <tr key={a}>
                  <td style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: 4, textAlign: 'right', whiteSpace: 'nowrap' }}>{result.assetNames[a].slice(0, 8)}</td>
                  {row.map((v, b) => {
                    const bg = divergingColor(v, maxAbsCorr);
                    return <td key={b} style={{ background: bg, color: inkFor(bg), fontSize: 10.5, padding: '5px 7px', textAlign: 'center', borderRadius: 3, minWidth: 42, fontVariantNumeric: 'tabular-nums' }}>{v.toFixed(2)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>Lower correlations mean more diversification benefit.</p>
        </div>

        <div className="card">
          <div className="card-head"><h3 className="card-title">Final allocation</h3></div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Asset</th><th>Weight</th></tr></thead>
              <tbody>
                {result.weights.map((w, i) => (
                  <tr key={w.name}>
                    <td><span style={{ width: 9, height: 9, borderRadius: 2, background: SERIES_COLORS[i % 8], display: 'inline-block', marginRight: 8 }} />{w.name}</td>
                    <td>{(w.series[w.series.length - 1] * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
