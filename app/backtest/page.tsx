'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, loadBars, type StoredBars } from '@/lib/db';
import { DEFAULT_SETTINGS, type EngineOutput } from '@/lib/engine';
import { alignBars } from '@/lib/align';
import { bundledCalendar } from '@/lib/events-calendar';
import type { OHLCV } from '@/lib/indicators';
import { useEngine } from '@/lib/useEngine';
import type { BacktestResult, BacktestSettings, Trade } from '@/lib/types';
import { METRIC_DEFS, fmtMetric, fmtMoney, fmtPct } from '@/lib/metrics';
import { exportTradesCsv, downloadText } from '@/lib/csv';
import StatTiles, { metricTiles } from '@/components/StatTiles';
import TimeSeriesChart from '@/components/charts/TimeSeriesChart';
import PriceChart from '@/components/charts/PriceChart';
import MonthlyHeatmap from '@/components/charts/MonthlyHeatmap';
import Histogram from '@/components/charts/Histogram';
import ProjectionsTab from '@/components/ProjectionsTab';
import { downsample, fmtAxis, fmtDate } from '@/components/charts/chartUtils';

export default function BacktestPage() {
  return (
    <Suspense fallback={<div className="hint">Loading…</div>}>
      <BacktestInner />
    </Suspense>
  );
}

function BacktestInner() {
  const search = useSearchParams();
  const strategies = useLiveQuery(() => db.strategies.orderBy('updatedAt').reverse().toArray(), []);
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);

  const engine = useEngine();
  const [strategyId, setStrategyId] = useState<number | null>(null);
  const [datasetId, setDatasetId] = useState<number | null>(null);
  const [settings, setSettings] = useState<BacktestSettings>(DEFAULT_SETTINGS);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState<{ out: EngineOutput; bars: StoredBars; strategyName: string; datasetName: string; savedId: number | null } | null>(null);
  const [tab, setTab] = useState<'overview' | 'chart' | 'trades' | 'analytics' | 'projections' | 'report'>('overview');

  // Preselect from URL / defaults
  useEffect(() => {
    const fromUrl = search.get('strategy');
    if (fromUrl && strategyId === null) setStrategyId(parseInt(fromUrl, 10));
    else if (strategies && strategies.length > 0 && strategyId === null && !fromUrl) setStrategyId(strategies[0].id!);
  }, [search, strategies, strategyId]);
  useEffect(() => {
    if (datasets && datasets.length > 0 && datasetId === null) setDatasetId(datasets[0].id!);
  }, [datasets, datasetId]);
  // Prefill funding rate from the selected dataset (crypto downloads carry avg funding).
  useEffect(() => {
    const ds = datasets?.find((d) => d.id === datasetId);
    if (ds?.avgFundingPct8h != null) setSettings((s) => ({ ...s, fundingRatePct8h: +ds.avgFundingPct8h!.toFixed(4) }));
  }, [datasetId, datasets]);

  const run = async () => {
    setError(null);
    if (strategyId == null || datasetId == null) return;
    setRunning(true);
    try {
      const strategy = await db.strategies.get(strategyId);
      const meta = await db.datasets.get(datasetId);
      const bars = await loadBars(datasetId);
      if (!strategy || !bars || !meta) throw new Error('Strategy or dataset not found.');
      const hasEntry = (strategy.direction !== 'short' && strategy.entryLong.children.length > 0)
        || (strategy.direction !== 'long' && strategy.entryShort.children.length > 0);
      if (!hasEntry) throw new Error('This strategy has no entry conditions for its trade direction — open it in the builder and add at least one.');

      // Multi-asset: load & align referenced datasets to the primary bar timestamps.
      let refData: Record<string, OHLCV> | undefined;
      if (strategy.references && strategy.references.length > 0) {
        refData = {};
        for (const ref of strategy.references) {
          const rb = await loadBars(ref.datasetId);
          if (rb) refData[ref.alias] = alignBars(bars.time, rb);
        }
      }

      // Events: bundled calendar + any imported/custom events, for event-conditioned graphs.
      const usesEvents = strategy.graph?.nodes.some((nd) =>
        (nd.kind === 'source' && nd.source?.kind === 'event') || (nd.kind === 'filter' && nd.filter?.eventType));
      const events = usesEvents ? [...bundledCalendar(), ...await db.events.toArray()] : undefined;

      const out = await engine.backtest(strategy, bars, settings, refData, events);

      // Persist (downsample equity for storage)
      const eqDs = downsample(out.equity.map((p) => p.time), out.equity.map((p) => p.equity), 3000);
      const ddDs = downsample(out.equity.map((p) => p.time), out.equity.map((p) => p.drawdownPct), 3000);
      const stored: BacktestResult = {
        name: `${strategy.name} · ${meta.name} · ${new Date().toLocaleString()}`,
        strategyId,
        strategyName: strategy.name,
        strategySnapshot: structuredClone(strategy),
        datasetId,
        datasetName: meta.name,
        settings: { ...settings },
        createdAt: Date.now(),
        metrics: out.metrics,
        trades: out.trades,
        equity: eqDs.t.map((t, i) => ({ time: t, equity: eqDs.v[i], drawdownPct: ddDs.v[i] ?? 0 })),
        monthly: out.monthly,
      };
      const savedId = (await db.backtests.add(stored)) as number;
      setOutput({ out, bars, strategyName: strategy.name, datasetName: meta.name, savedId });
      setTab('overview');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOutput(null);
    } finally {
      setRunning(false);
    }
  };

  const canRun = strategyId != null && datasetId != null && !running;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Backtest</h1>
          <div className="page-sub">Run a strategy against historical data with realistic fills, commission and slippage. Every run is saved for comparison.</div>
        </div>
      </div>

      <div className="card no-print">
        <div className="form-row">
          <div style={{ minWidth: 220, flex: 1 }}>
            <label className="field">Strategy</label>
            <select className="input" value={strategyId ?? ''} onChange={(e) => setStrategyId(e.target.value ? +e.target.value : null)}>
              <option value="">Select a strategy…</option>
              {strategies?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 220, flex: 1 }}>
            <label className="field">Dataset</label>
            <select className="input" value={datasetId ?? ''} onChange={(e) => setDatasetId(e.target.value ? +e.target.value : null)}>
              <option value="">Select data…</option>
              {datasets?.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.barCount.toLocaleString()} bars)</option>)}
            </select>
          </div>
          <div>
            <label className="field">Initial capital $</label>
            <input className="input num" type="number" min={100} style={{ width: 110 }} value={settings.initialCapital}
              onChange={(e) => setSettings({ ...settings, initialCapital: +e.target.value || 100000 })} />
          </div>
          <div>
            <label className="field" title="Fee for orders that cross the book (market/stop)">Taker fee %</label>
            <input className="input num" type="number" step={0.01} min={0} style={{ width: 84 }} value={settings.takerFeePct ?? settings.commissionPct}
              onChange={(e) => setSettings({ ...settings, takerFeePct: Math.max(0, +e.target.value || 0), commissionPct: Math.max(0, +e.target.value || 0) })} />
          </div>
          <div>
            <label className="field" title="Fee for resting orders that add liquidity (limit/post-only)">Maker fee %</label>
            <input className="input num" type="number" step={0.01} min={0} style={{ width: 84 }} value={settings.makerFeePct ?? settings.commissionPct}
              onChange={(e) => setSettings({ ...settings, makerFeePct: Math.max(0, +e.target.value || 0) })} />
          </div>
          <div>
            <label className="field" title="Adverse price movement applied to each fill">Slippage %/side</label>
            <input className="input num" type="number" step={0.01} min={0} style={{ width: 90 }} value={settings.slippagePct}
              onChange={(e) => setSettings({ ...settings, slippagePct: Math.max(0, +e.target.value || 0) })} />
          </div>
          <div>
            <label className="field" title="Perp funding cost per 8h, % of notional (charged only for perpetual strategies)">Funding %/8h</label>
            <input className="input num" type="number" step={0.001} style={{ width: 90 }} value={settings.fundingRatePct8h ?? 0.01}
              onChange={(e) => setSettings({ ...settings, fundingRatePct8h: +e.target.value || 0 })} />
          </div>
          <div>
            <label className="field" title="When signal fires on a bar close, when does the order fill?">Fill timing</label>
            <select className="input" value={settings.fillMode} onChange={(e) => setSettings({ ...settings, fillMode: e.target.value as BacktestSettings['fillMode'] })}>
              <option value="next_open">Next bar open (realistic)</option>
              <option value="close">Same bar close (optimistic)</option>
            </select>
          </div>
          <button className="btn primary" disabled={!canRun} onClick={run} style={{ minWidth: 130 }}>
            {running ? 'Running…' : '▶ Run backtest'}
          </button>
        </div>
        {(!strategies || strategies.length === 0) && (
          <p className="hint" style={{ marginTop: 10 }}>No strategies yet — <Link href="/strategies" style={{ color: 'var(--accent)' }}>create one first</Link>.</p>
        )}
        {(!datasets || datasets.length === 0) && (
          <p className="hint" style={{ marginTop: 6 }}>No market data yet — <Link href="/data" style={{ color: 'var(--accent)' }}>import or generate some</Link>.</p>
        )}
      </div>

      {error && (
        <div className="card" style={{ marginTop: 16, borderColor: 'rgba(208,59,59,0.4)' }}>
          <span style={{ color: 'var(--down)' }}>{error}</span>
        </div>
      )}

      {output && <Results output={output} settings={settings} tab={tab} setTab={setTab} />}
    </div>
  );
}

// ---------- Results ----------

function Results({ output, settings, tab, setTab }: {
  output: { out: EngineOutput; bars: StoredBars; strategyName: string; datasetName: string; savedId: number | null };
  settings: BacktestSettings;
  tab: string;
  setTab: (t: 'overview' | 'chart' | 'trades' | 'analytics' | 'projections' | 'report') => void;
}) {
  const { out, bars } = output;
  const m = out.metrics;

  const eqSeries = useMemo(() => {
    const times = out.equity.map((p) => p.time);
    const series = [{
      name: 'Strategy',
      times,
      values: out.equity.map((p) => p.equity),
      color: '#3987e5',
      area: false,
    }];
    // Buy & hold benchmark aligned to equity bars (same index → same time).
    if (bars.close.length === out.equity.length && bars.close[0] > 0) {
      const base = settings.initialCapital / bars.close[0];
      series.push({
        name: 'Buy & hold',
        times,
        values: bars.close.map((c) => c * base),
        color: '#c98500',
        area: false,
      });
    }
    return series;
  }, [out, bars, settings.initialCapital]);

  const ddSeries = useMemo(() => [{
    name: 'Drawdown',
    times: out.equity.map((p) => p.time),
    values: out.equity.map((p) => p.drawdownPct),
    color: '#e66767',
    area: true,
  }], [out]);

  return (
    <div style={{ marginTop: 18 }}>
      <div className="card-head">
        <h3 className="card-title" style={{ fontSize: 16 }}>
          {output.strategyName} <span className="hint">on</span> {output.datasetName}
        </h3>
        <div style={{ display: 'flex', gap: 8 }} className="no-print">
          <button className="btn sm" onClick={() => downloadText('trades.csv', exportTradesCsv(out.trades), 'text/csv')}>Export trades CSV</button>
          <button className="btn sm" onClick={() => window.print()}>Print report</button>
          <Link className="btn sm" href="/compare">Compare runs ⇄</Link>
        </div>
      </div>

      <StatTiles tiles={metricTiles(m)} />

      <div className="tabs no-print" style={{ marginTop: 18 }}>
        {([['overview', 'Overview'], ['chart', 'Price & trades'], ['trades', `Trades (${out.trades.length})`], ['analytics', 'Analytics'], ['projections', 'Projections'], ['report', 'Full report']] as const).map(([k, label]) => (
          <button key={k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <>
          <div className="card">
            <TimeSeriesChart series={eqSeries} height={280} valueFmt={(v) => `$${fmtAxis(v)}`} title="Equity curve" />
          </div>
          <div className="card">
            <TimeSeriesChart series={ddSeries} height={180} valueFmt={(v) => `${v.toFixed(1)}%`} title="Drawdown from peak" zeroLine />
          </div>
        </>
      )}

      {tab === 'chart' && (
        <div className="card">
          <PriceChart
            time={bars.time} open={bars.open} high={bars.high} low={bars.low} close={bars.close}
            trades={out.trades}
            title="Price with trade entries and exits — zoom in for candles"
          />
        </div>
      )}

      {tab === 'trades' && <TradesTable trades={out.trades} />}

      {tab === 'analytics' && (
        <>
          <div className="card">
            <div className="card-head"><h3 className="card-title">Monthly returns</h3></div>
            <MonthlyHeatmap monthly={out.monthly} />
          </div>
          <div className="card">
            <Histogram values={out.trades.map((t) => t.pnlPct)} title="Trade P&L distribution (%)" />
          </div>
        </>
      )}

      {tab === 'projections' && <ProjectionsTab trades={out.trades} initialCapital={settings.initialCapital} />}

      {tab === 'report' && <FullReport output={output} settings={settings} />}
    </div>
  );
}

// ---------- Trades table ----------

type SortKey = keyof Pick<Trade, 'id' | 'entryTime' | 'pnl' | 'pnlPct' | 'bars' | 'drawdown' | 'runup'>;

function TradesTable({ trades }: { trades: Trade[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('id');
  const [asc, setAsc] = useState(true);
  const [filter, setFilter] = useState<'all' | 'wins' | 'losses' | 'long' | 'short'>('all');

  const sorted = useMemo(() => {
    let list = trades;
    if (filter === 'wins') list = list.filter((t) => t.pnl > 0);
    else if (filter === 'losses') list = list.filter((t) => t.pnl <= 0);
    else if (filter === 'long') list = list.filter((t) => t.direction === 'long');
    else if (filter === 'short') list = list.filter((t) => t.direction === 'short');
    return [...list].sort((a, b) => ((a[sortKey] as number) - (b[sortKey] as number)) * (asc ? 1 : -1));
  }, [trades, sortKey, asc, filter]);

  const th = (key: SortKey, label: string) => (
    <th className="sortable" onClick={() => { if (sortKey === key) setAsc(!asc); else { setSortKey(key); setAsc(true); } }}>
      {label}{sortKey === key ? (asc ? ' ↑' : ' ↓') : ''}
    </th>
  );

  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Trade log</h3>
        <div style={{ display: 'flex', gap: 6 }} className="no-print">
          {(['all', 'wins', 'losses', 'long', 'short'] as const).map((f) => (
            <button key={f} className={`btn sm${filter === f ? ' primary' : ' ghost'}`} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
      </div>
      <div className="table-wrap" style={{ maxHeight: 480, overflowY: 'auto' }}>
        <table className="data">
          <thead>
            <tr>
              {th('id', '#')}
              <th>Dir</th>
              {th('entryTime', 'Entry')}
              <th>Entry price</th>
              <th>Exit</th>
              <th>Exit price</th>
              {th('pnl', 'P&L $')}
              {th('pnlPct', 'P&L %')}
              {th('runup', 'Run-up %')}
              {th('drawdown', 'Adverse %')}
              {th('bars', 'Bars')}
              <th>Exit reason</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, 1000).map((t) => (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td><span className={`badge ${t.direction}`}>{t.direction}</span></td>
                <td>{fmtDate(t.entryTime, true)}</td>
                <td>{t.entryPrice.toFixed(2)}</td>
                <td>{fmtDate(t.exitTime, true)}</td>
                <td>{t.exitPrice.toFixed(2)}</td>
                <td className={t.pnl >= 0 ? 'pos' : 'neg'}>{fmtMoney(t.pnl)}</td>
                <td className={t.pnlPct >= 0 ? 'pos' : 'neg'}>{fmtPct(t.pnlPct)}</td>
                <td>{fmtPct(t.runup, 1)}</td>
                <td>{fmtPct(t.drawdown, 1)}</td>
                <td>{t.bars}</td>
                <td>{t.exitReason.replace('_', ' ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > 1000 && <p className="hint" style={{ marginTop: 8 }}>Showing first 1,000 of {sorted.length.toLocaleString()} — filter or export CSV for the full set.</p>}
    </div>
  );
}

// ---------- Full report ----------

function FullReport({ output, settings }: {
  output: { out: EngineOutput; strategyName: string; datasetName: string };
  settings: BacktestSettings;
}) {
  const m = output.out.metrics;
  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="card-head"><h3 className="card-title">Performance metrics</h3></div>
        <div className="table-wrap">
          <table className="data">
            <tbody>
              {METRIC_DEFS.map((d) => {
                const v = m[d.key] as number;
                const isGoodSide = d.goodHigh ? v > 0 : false;
                return (
                  <tr key={d.key}>
                    <td style={{ color: 'var(--text-secondary)' }}>{d.label}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }} className={d.key === 'netProfit' || d.key === 'netProfitPct' || d.key === 'cagr' || d.key === 'expectancy' ? (v >= 0 ? 'pos' : 'neg') : isGoodSide ? '' : ''}>
                      {d.key === 'maxDrawdownPct' ? `-${fmtMetric(Math.abs(v), d.fmt)}` : fmtMetric(v, d.fmt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <div className="card">
          <div className="card-head"><h3 className="card-title">Long vs short</h3></div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th></th><th>Trades</th><th>Net profit</th></tr></thead>
              <tbody>
                <tr><td>Long</td><td>{m.longTrades}</td><td className={m.longNetProfit >= 0 ? 'pos' : 'neg'}>{fmtMoney(m.longNetProfit)}</td></tr>
                <tr><td>Short</td><td>{m.shortTrades}</td><td className={m.shortNetProfit >= 0 ? 'pos' : 'neg'}>{fmtMoney(m.shortNetProfit)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3 className="card-title">Simulation settings</h3></div>
          <div className="table-wrap">
            <table className="data">
              <tbody>
                <tr><td>Strategy</td><td style={{ textAlign: 'right' }}>{output.strategyName}</td></tr>
                <tr><td>Dataset</td><td style={{ textAlign: 'right' }}>{output.datasetName}</td></tr>
                <tr><td>Initial capital</td><td style={{ textAlign: 'right' }}>{fmtMoney(settings.initialCapital)}</td></tr>
                <tr><td>Commission</td><td style={{ textAlign: 'right' }}>{settings.commissionPct}% per side</td></tr>
                <tr><td>Slippage</td><td style={{ textAlign: 'right' }}>{settings.slippagePct}% per side</td></tr>
                <tr><td>Fill timing</td><td style={{ textAlign: 'right' }}>{settings.fillMode === 'next_open' ? 'Next bar open' : 'Same bar close'}</td></tr>
                <tr><td>Gross profit / loss</td><td style={{ textAlign: 'right' }}>{fmtMoney(m.grossProfit)} / -{fmtMoney(m.grossLoss)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
