'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import type { BacktestResult } from '@/lib/types';
import { METRIC_DEFS, fmtMetric } from '@/lib/metrics';
import TimeSeriesChart from '@/components/charts/TimeSeriesChart';
import { SERIES_COLORS, fmtDate } from '@/components/charts/chartUtils';

const MAX_SELECTED = 6;

export default function ComparePage() {
  const backtests = useLiveQuery(() => db.backtests.orderBy('createdAt').reverse().toArray(), []);
  const [selected, setSelected] = useState<number[]>([]);

  const toggle = (id: number) => {
    setSelected((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= MAX_SELECTED ? cur : [...cur, id]
    );
  };

  const chosen = useMemo(
    () => (backtests ?? []).filter((b) => selected.includes(b.id!)).sort((a, b) => selected.indexOf(a.id!) - selected.indexOf(b.id!)),
    [backtests, selected]
  );

  // Normalized equity: % return from initial capital, so different capital bases compare fairly
  const series = useMemo(
    () => chosen.map((b, i) => ({
      name: shortName(b),
      times: b.equity.map((p) => p.time),
      values: b.equity.map((p) => ((p.equity - b.settings.initialCapital) / b.settings.initialCapital) * 100),
      color: SERIES_COLORS[i % SERIES_COLORS.length],
    })),
    [chosen]
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Compare</h1>
          <div className="page-sub">Every backtest run is saved automatically. Select up to {MAX_SELECTED} to compare equity curves and metrics side by side.</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3 className="card-title">Saved backtest runs</h3></div>
        {!backtests || backtests.length === 0 ? (
          <div className="empty">
            <div className="empty-title">No saved runs</div>
            Run a <Link href="/backtest" style={{ color: 'var(--accent)' }}>backtest</Link> first — every run lands here automatically.
          </div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="data">
              <thead>
                <tr><th></th><th>Strategy</th><th>Dataset</th><th>Ran</th><th>Net %</th><th>Max DD</th><th>Sharpe</th><th>Trades</th><th></th></tr>
              </thead>
              <tbody>
                {backtests.map((b) => {
                  const selIdx = selected.indexOf(b.id!);
                  return (
                    <tr key={b.id}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                          <input type="checkbox" checked={selIdx >= 0} onChange={() => toggle(b.id!)} />
                          {selIdx >= 0 && <span style={{ width: 10, height: 10, borderRadius: 3, background: SERIES_COLORS[selIdx % SERIES_COLORS.length], display: 'inline-block' }} />}
                        </span>
                      </td>
                      <td style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{b.strategyName}</td>
                      <td>{b.datasetName}</td>
                      <td>{fmtDate(b.createdAt)}</td>
                      <td className={b.metrics.netProfitPct >= 0 ? 'pos' : 'neg'}>{b.metrics.netProfitPct.toFixed(1)}%</td>
                      <td className="neg">-{Math.abs(b.metrics.maxDrawdownPct).toFixed(1)}%</td>
                      <td>{b.metrics.sharpe.toFixed(2)}</td>
                      <td>{b.metrics.totalTrades}</td>
                      <td>
                        <button className="btn sm danger" onClick={() => {
                          if (confirm('Delete this saved run?')) {
                            setSelected((cur) => cur.filter((x) => x !== b.id));
                            db.backtests.delete(b.id!);
                          }
                        }}>Delete</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {chosen.length >= 1 && (
        <div className="card" style={{ marginTop: 16 }}>
          <TimeSeriesChart
            series={series}
            height={320}
            valueFmt={(v) => `${v.toFixed(1)}%`}
            zeroLine
            title="Equity curves — % return on initial capital"
          />
        </div>
      )}

      {chosen.length >= 2 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h3 className="card-title">Metrics side by side</h3></div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Metric</th>
                  {chosen.map((b, i) => (
                    <th key={b.id}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 9, height: 9, borderRadius: 2, background: SERIES_COLORS[i % SERIES_COLORS.length], display: 'inline-block' }} />
                        {shortName(b)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {METRIC_DEFS.map((d) => {
                  const values = chosen.map((b) => b.metrics[d.key] as number);
                  const finite = values.filter((v) => Number.isFinite(v));
                  const best = finite.length ? (d.goodHigh ? Math.max(...finite) : Math.min(...finite)) : NaN;
                  return (
                    <tr key={d.key}>
                      <td style={{ color: 'var(--text-secondary)' }}>{d.label}</td>
                      {values.map((v, i) => (
                        <td key={i} style={{ fontWeight: v === best && chosen.length > 1 ? 700 : 400, color: v === best && chosen.length > 1 ? 'var(--text-primary)' : undefined }}>
                          {d.key === 'maxDrawdownPct' ? `-${fmtMetric(Math.abs(v), d.fmt)}` : fmtMetric(v, d.fmt)}
                          {v === best && chosen.length > 1 && <span style={{ color: 'var(--up)', marginLeft: 5 }}>★</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>★ marks the best value in each row.</p>
        </div>
      )}
    </div>
  );
}

function shortName(b: BacktestResult): string {
  const d = new Date(b.createdAt);
  return `${b.strategyName} · ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
