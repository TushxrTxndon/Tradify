'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, loadBars } from '@/lib/db';
import { OPTION_STRUCTURES, structureByKey } from '@/lib/optionsTemplates';
import { aggregateGreeks, maxLossAtExpiry, netCost, payoffCurve, type OpenLeg } from '@/lib/options';
import { runOptionsBacktest, DEFAULT_OPTIONS, type OptionsConfig, type OptionsResult } from '@/lib/optionsEngine';
import StatTiles, { metricTiles } from '@/components/StatTiles';
import TimeSeriesChart from '@/components/charts/TimeSeriesChart';
import PayoffChart from '@/components/charts/PayoffChart';
import { fmtAxis } from '@/components/charts/chartUtils';
import { fmtNum } from '@/lib/metrics';

export default function OptionsPage() {
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);
  const [datasetId, setDatasetId] = useState<number | null>(null);
  const [cfg, setCfg] = useState<OptionsConfig>(DEFAULT_OPTIONS);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptionsResult | null>(null);
  const [spot, setSpot] = useState(100);
  const [ivPct, setIvPct] = useState(60);

  useEffect(() => {
    if (datasets && datasets.length && datasetId === null) setDatasetId(datasets[0].id!);
  }, [datasets, datasetId]);

  const struct = structureByKey(cfg.structureKey);

  // Illustrative payoff at the given spot & IV
  const { curve, greeks, entryCost, maxLoss } = useMemo(() => {
    const T = cfg.dte / 365;
    const sigma = ivPct / 100;
    const legs: OpenLeg[] = struct.legs.map((l) => {
      const strike = spot * (1 + l.strikePct / 100);
      const price = aggregateGreeks([{ ...l, strike, entryPrice: 0 }], spot, T, cfg.riskFreePct / 100, sigma).price / (l.side === 'long' ? 1 : -1) / l.qty;
      return { ...l, strike, entryPrice: Math.max(0, price) };
    });
    return {
      curve: payoffCurve(legs, spot, T, cfg.riskFreePct / 100, sigma),
      greeks: aggregateGreeks(legs, spot, T, cfg.riskFreePct / 100, sigma),
      entryCost: netCost(legs.map((l) => ({ side: l.side, qty: l.qty, price: l.entryPrice }))),
      maxLoss: maxLossAtExpiry(legs, spot),
    };
  }, [struct, spot, ivPct, cfg.dte, cfg.riskFreePct]);

  const run = async () => {
    setError(null);
    if (datasetId == null) { setError('Select an underlying dataset.'); return; }
    setRunning(true);
    try {
      await new Promise((r) => setTimeout(r, 20));
      const bars = await loadBars(datasetId);
      if (!bars) throw new Error('Dataset not found.');
      setSpot(Math.round(bars.close[bars.close.length - 1] * 100) / 100);
      setResult(runOptionsBacktest(bars, cfg));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const setC = (patch: Partial<OptionsConfig>) => setCfg((c) => ({ ...c, ...patch }));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Options</h1>
          <div className="page-sub">Build and backtest option structures. Priced synthetically with Black-Scholes from the underlying &amp; a volatility input — models structure and vol regimes, not exact chains.</div>
        </div>
      </div>

      <div className="card" style={{ borderColor: 'rgba(250,178,25,0.35)' }}>
        <span className="hint" style={{ color: 'var(--warning)' }}>⚠ Synthetic pricing:</span>
        <span className="hint"> historical option-chain data isn&apos;t available locally, so premiums come from Black-Scholes using realized volatility. Treat results as structural/vol-regime estimates, not live-market fills.</span>
      </div>

      <div className="grid grid-2" style={{ alignItems: 'start', marginTop: 16 }}>
        <div className="card">
          <div className="card-head"><h3 className="card-title">Structure</h3></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            {OPTION_STRUCTURES.map((s) => (
              <button key={s.key} className={`btn sm${cfg.structureKey === s.key ? ' primary' : ' ghost'}`} style={{ justifyContent: 'flex-start' }}
                onClick={() => setC({ structureKey: s.key, dte: s.defaultDTE })}>{s.name}</button>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 10 }}>{struct.description}</p>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data">
              <thead><tr><th>Leg</th><th>Type</th><th>Side</th><th>Strike</th></tr></thead>
              <tbody>
                {struct.legs.map((l, i) => (
                  <tr key={i}>
                    <td>{i + 1}{l.qty > 1 ? ` ×${l.qty}` : ''}</td>
                    <td>{l.type}</td>
                    <td><span className={`badge ${l.side === 'long' ? 'long' : 'short'}`}>{l.side}</span></td>
                    <td>{l.strikePct === 0 ? 'ATM' : `${l.strikePct > 0 ? '+' : ''}${l.strikePct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3 className="card-title">Preview (spot ${fmtAxis(spot)}, IV {ivPct}%)</h3></div>
          <PayoffChart curve={curve} spot={spot} />
          <div className="tiles" style={{ marginTop: 12 }}>
            <div className="tile"><div className="t-label">Net {entryCost >= 0 ? 'debit' : 'credit'}</div><div className="t-value">${fmtAxis(Math.abs(entryCost))}</div></div>
            <div className="tile"><div className="t-label">Max loss (expiry)</div><div className="t-value neg">${fmtAxis(maxLoss)}</div></div>
            <div className="tile"><div className="t-label">Delta</div><div className="t-value">{fmtNum(greeks.delta, 2)}</div></div>
            <div className="tile"><div className="t-label">Theta / day</div><div className="t-value">{fmtNum(greeks.theta, 3)}</div></div>
            <div className="tile"><div className="t-label">Vega</div><div className="t-value">{fmtNum(greeks.vega, 3)}</div></div>
            <div className="tile"><div className="t-label">Gamma</div><div className="t-value">{fmtNum(greeks.gamma, 4)}</div></div>
          </div>
          <div className="form-row" style={{ marginTop: 12 }}>
            <div><label className="field">Preview IV %</label><input className="input num" type="number" min={5} max={300} style={{ width: 90 }} value={ivPct} onChange={(e) => setIvPct(Math.max(5, +e.target.value || 60))} /></div>
            <div><label className="field">Preview spot</label><input className="input num" type="number" min={1} style={{ width: 100 }} value={spot} onChange={(e) => setSpot(Math.max(1, +e.target.value || 100))} /></div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h3 className="card-title">Backtest</h3></div>
        <div className="form-row">
          <div style={{ minWidth: 200, flex: 1 }}>
            <label className="field">Underlying</label>
            <select className="input" value={datasetId ?? ''} onChange={(e) => setDatasetId(e.target.value ? +e.target.value : null)}>
              <option value="">Select…</option>
              {datasets?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div><label className="field">DTE (days)</label><input className="input num" type="number" min={1} max={365} style={{ width: 84 }} value={cfg.dte} onChange={(e) => setC({ dte: Math.max(1, +e.target.value || 30) })} /></div>
          <div><label className="field" title="IV = realized vol × this">IV mult</label><input className="input num" type="number" step={0.1} min={0.1} style={{ width: 78 }} value={cfg.ivMultiplier} onChange={(e) => setC({ ivMultiplier: Math.max(0.1, +e.target.value || 1) })} /></div>
          <div>
            <label className="field">Entry</label>
            <select className="input" value={cfg.entryMode} onChange={(e) => setC({ entryMode: e.target.value as 'recurring' | 'iv_rank' })}>
              <option value="recurring">Recurring (when flat)</option>
              <option value="iv_rank">When IV rank ≥</option>
            </select>
          </div>
          {cfg.entryMode === 'iv_rank' && <div><label className="field">IV rank ≥</label><input className="input num" type="number" min={0} max={100} style={{ width: 74 }} value={cfg.ivRankMin} onChange={(e) => setC({ ivRankMin: +e.target.value || 0 })} /></div>}
          <div><label className="field" title="Close at this % of premium captured">Profit %</label><input className="input num" type="number" min={0} style={{ width: 74 }} value={cfg.profitTargetPct} onChange={(e) => setC({ profitTargetPct: +e.target.value || 0 })} /></div>
          <div><label className="field" title="Close at this % adverse vs premium">Stop %</label><input className="input num" type="number" min={0} style={{ width: 74 }} value={cfg.stopLossPct} onChange={(e) => setC({ stopLossPct: +e.target.value || 0 })} /></div>
          <div><label className="field">Risk %/trade</label><input className="input num" type="number" min={0.5} max={100} style={{ width: 84 }} value={cfg.riskPerTradePct} onChange={(e) => setC({ riskPerTradePct: Math.max(0.5, +e.target.value || 5) })} /></div>
          <button className="btn primary" onClick={run} disabled={running || datasetId == null} style={{ minWidth: 120 }}>{running ? 'Running…' : '▶ Backtest'}</button>
        </div>
        {(!datasets || datasets.length === 0) && <p className="hint" style={{ marginTop: 10 }}>No data — <Link href="/data" style={{ color: 'var(--accent)' }}>add an underlying</Link>.</p>}
      </div>

      {error && <div className="card" style={{ marginTop: 16, borderColor: 'rgba(208,59,59,0.4)' }}><span style={{ color: 'var(--down)' }}>{error}</span></div>}

      {result && (
        <div style={{ marginTop: 16 }}>
          <StatTiles tiles={[
            ...metricTiles(result.metrics).slice(0, 6),
            { label: 'Avg theta collected', value: fmtNum(result.avgTheta, 2), tone: result.avgTheta >= 0 ? 'pos' : '' as const },
            { label: 'Max |delta| / |vega|', value: `${fmtNum(result.maxAbsDelta, 0)} / ${fmtNum(result.maxAbsVega, 0)}`, tone: '' as const },
          ]} />
          <div className="card" style={{ marginTop: 16 }}>
            <TimeSeriesChart series={[{ name: result.structureName, times: result.equity.map((p) => p.time), values: result.equity.map((p) => p.equity), color: '#3987e5' }]} height={280} valueFmt={(v) => `$${fmtAxis(v)}`} title={`${result.structureName} equity — ${result.trades.length} trades`} />
          </div>
          <div className="card">
            <TimeSeriesChart
              series={[
                { name: 'IV %', times: result.ivSeries.time, values: result.ivSeries.iv, color: '#c98500' },
                { name: 'IV rank', times: result.ivSeries.time, values: result.ivSeries.ivRank, color: '#199e70' },
              ]}
              height={200} valueFmt={(v) => `${v.toFixed(0)}`} title="Implied volatility & IV rank"
            />
          </div>
        </div>
      )}
    </div>
  );
}
