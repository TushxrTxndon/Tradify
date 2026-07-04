'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { fmtDate } from '@/components/charts/chartUtils';
import { fmtMoney } from '@/lib/metrics';

export default function Dashboard() {
  const datasets = useLiveQuery(() => db.datasets.toArray(), []);
  const strategies = useLiveQuery(() => db.strategies.count(), []);
  const backtests = useLiveQuery(() => db.backtests.orderBy('createdAt').reverse().limit(8).toArray(), []);
  const backtestCount = useLiveQuery(() => db.backtests.count(), []);

  const totalBars = (datasets ?? []).reduce((s, d) => s + d.barCount, 0);
  const best = (backtests ?? []).reduce<import('@/lib/types').BacktestResult | null>(
    (acc, b) => (acc === null || b.metrics.netProfitPct > acc.metrics.netProfitPct ? b : acc),
    null
  );

  const steps = [
    { done: (datasets?.length ?? 0) > 0, label: 'Add market data', desc: 'Import a CSV or generate sample data', href: '/data' },
    { done: (strategies ?? 0) > 0, label: 'Build a strategy', desc: 'Start from a template or from scratch — no code', href: '/strategies' },
    { done: (backtestCount ?? 0) > 0, label: 'Run a backtest', desc: 'Simulate it with realistic costs', href: '/backtest' },
    { done: false, label: 'Optimize & compare', desc: 'Sweep parameters, compare runs side by side', href: '/optimize' },
  ];
  const firstUndone = steps.findIndex((s) => !s.done);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <div className="page-sub">Your local quant lab — build, test, optimize and compare trading strategies without writing code.</div>
        </div>
      </div>

      <div className="tiles">
        <div className="tile">
          <div className="t-label">Datasets</div>
          <div className="t-value">{datasets?.length ?? 0}</div>
          <div className="t-delta">{totalBars.toLocaleString()} bars total</div>
        </div>
        <div className="tile">
          <div className="t-label">Strategies</div>
          <div className="t-value">{strategies ?? 0}</div>
          <div className="t-delta">6 templates available</div>
        </div>
        <div className="tile">
          <div className="t-label">Backtests run</div>
          <div className="t-value">{backtestCount ?? 0}</div>
          <div className="t-delta">saved for comparison</div>
        </div>
        <div className="tile">
          <div className="t-label">Best recent run</div>
          <div className={`t-value ${best && best.metrics.netProfit >= 0 ? 'pos' : best ? 'neg' : ''}`}>
            {best ? `${best.metrics.netProfitPct.toFixed(1)}%` : '—'}
          </div>
          <div className="t-delta">{best ? best.strategyName : 'no runs yet'}</div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16, alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h3 className="card-title">Getting started</h3></div>
          {steps.map((s, i) => (
            <Link key={s.label} href={s.href} style={{ textDecoration: 'none', color: 'inherit' }}>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '10px 10px',
                borderRadius: 8, marginBottom: 4,
                background: i === firstUndone ? 'var(--accent-dim)' : 'transparent',
              }}>
                <span style={{
                  width: 24, height: 24, borderRadius: 12, flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 700,
                  background: s.done ? 'var(--up)' : 'var(--surface-3)',
                  color: s.done ? '#fff' : 'var(--text-muted)',
                }}>{s.done ? '✓' : i + 1}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: s.done ? 'var(--text-muted)' : 'var(--text-primary)', textDecoration: s.done ? 'line-through' : 'none' }}>{s.label}</div>
                  <div className="hint">{s.desc}</div>
                </div>
                <span style={{ color: 'var(--text-muted)' }}>→</span>
              </div>
            </Link>
          ))}
        </div>

        <div className="card">
          <div className="card-head">
            <h3 className="card-title">Recent backtests</h3>
            <Link href="/compare" className="btn sm ghost">Compare ⇄</Link>
          </div>
          {!backtests || backtests.length === 0 ? (
            <div className="empty">
              <div className="empty-title">Nothing here yet</div>
              Results will appear as soon as you run your first backtest.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr><th>Strategy</th><th>Dataset</th><th>Net P&L</th><th>Max DD</th><th>Ran</th></tr>
                </thead>
                <tbody>
                  {backtests.map((b) => (
                    <tr key={b.id}>
                      <td style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{b.strategyName}</td>
                      <td>{b.datasetName}</td>
                      <td className={b.metrics.netProfit >= 0 ? 'pos' : 'neg'}>{fmtMoney(b.metrics.netProfit)} ({b.metrics.netProfitPct.toFixed(1)}%)</td>
                      <td className="neg">-{Math.abs(b.metrics.maxDrawdownPct).toFixed(1)}%</td>
                      <td>{fmtDate(b.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h3 className="card-title">How results are simulated</h3></div>
        <div className="grid grid-3">
          <div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Realistic fills</div>
            <p className="hint">Signals are evaluated on bar close and filled at the next bar&apos;s open by default. Stops and targets trigger intrabar against the high/low, with worst-case ordering when both are touched.</p>
          </div>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Costs included</div>
            <p className="hint">Commission and slippage are charged on every entry and exit, so results reflect what execution friction actually does to an edge.</p>
          </div>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Overfitting warning</div>
            <p className="hint">Optimized parameters fit the past, not the future. Prefer broad stable regions on the parameter surface, and re-test on data the optimizer never saw.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
