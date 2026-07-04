'use client';

import { useEffect, useState } from 'react';
import { useEngine } from '@/lib/useEngine';
import type { MonteCarloResult } from '@/lib/montecarlo';
import type { Trade } from '@/lib/types';
import { fmtMoney, fmtPct, fmtNum } from '@/lib/metrics';
import FanChart from '@/components/charts/FanChart';
import StatTiles from '@/components/StatTiles';

/**
 * Monte Carlo forward projection. Resamples the backtest's per-trade returns to
 * project a distribution of future equity paths. Runs in the compute worker.
 */
export default function ProjectionsTab({ trades, initialCapital }: { trades: Trade[]; initialCapital: number }) {
  const engine = useEngine();
  const [result, setResult] = useState<MonteCarloResult | null>(null);
  const [running, setRunning] = useState(false);
  const [horizon, setHorizon] = useState(Math.max(20, trades.length));
  const [ruin, setRuin] = useState(50);
  const [paths] = useState(1000);

  const run = async () => {
    if (trades.length < 2) return;
    setRunning(true);
    try {
      const res = await engine.montecarlo(
        trades.map((t) => t.pnlPct),
        { paths, horizon, startEquity: initialCapital, ruinDrawdownPct: ruin, seed: 987654321 }
      );
      setResult(res);
    } finally {
      setRunning(false);
    }
  };

  // Auto-run once on mount
  useEffect(() => { run(); /* eslint-disable-next-line */ }, []);

  if (trades.length < 2) {
    return <div className="empty" style={{ marginTop: 16 }}><div className="empty-title">Not enough trades</div>At least 2 trades are needed to project outcomes.</div>;
  }

  return (
    <>
      <div className="card no-print">
        <div className="form-row">
          <div>
            <label className="field">Projection horizon (trades)</label>
            <input className="input num" type="number" min={5} max={5000} style={{ width: 120 }} value={horizon}
              onChange={(e) => setHorizon(Math.max(5, Math.min(5000, +e.target.value || 20)))} />
          </div>
          <div>
            <label className="field">Ruin threshold (drawdown %)</label>
            <input className="input num" type="number" min={10} max={95} style={{ width: 120 }} value={ruin}
              onChange={(e) => setRuin(Math.max(10, Math.min(95, +e.target.value || 50)))} />
          </div>
          <button className="btn primary" onClick={run} disabled={running}>{running ? 'Simulating…' : `Run ${paths.toLocaleString()} paths`}</button>
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          Bootstrap resampling of your {trades.length} historical trades. <strong>Projections assume future trades resemble the past</strong> — they do not predict regime changes.
        </p>
      </div>

      {result && (
        <>
          <div className="card">
            <StatTiles tiles={[
              { label: 'Median outcome', value: fmtMoney(result.finalP50), tone: result.finalP50 >= initialCapital ? 'pos' : 'neg', sub: `${fmtPct(((result.finalP50 - initialCapital) / initialCapital) * 100, 0)} return` },
              { label: '95th percentile', value: fmtMoney(result.finalP95), tone: 'pos', sub: 'optimistic case' },
              { label: '5th percentile', value: fmtMoney(result.finalP5), tone: result.finalP5 >= initialCapital ? 'pos' : 'neg', sub: 'pessimistic case' },
              { label: 'Risk of ruin', value: fmtPct(result.riskOfRuinPct, 1), tone: result.riskOfRuinPct > 10 ? 'neg' : '', sub: `>${ruin}% drawdown` },
              { label: 'Median max DD', value: fmtPct(result.maxDrawdownP50, 1), tone: 'neg', sub: `95th: ${fmtPct(result.maxDrawdownP95, 1)}` },
              { label: 'Kelly fraction', value: fmtPct(result.kellyFraction * 100, 1), tone: result.kellyFraction > 0 ? '' : 'neg', sub: 'suggested max risk' },
            ]} />
          </div>
          <div className="card">
            <FanChart result={result} startEquity={initialCapital} />
          </div>
          <div className="card">
            <div className="card-head"><h3 className="card-title">Reading this</h3></div>
            <p className="hint">
              The median path ends near <strong style={{ color: 'var(--text-primary)' }}>{fmtMoney(result.finalP50)}</strong>. In the worst 5% of resampled futures you end at or below {fmtMoney(result.finalP5)}, with a {fmtPct(result.riskOfRuinPct, 1)} chance of a &gt;{ruin}% drawdown along the way.
              {result.kellyFraction <= 0 && ' A non-positive Kelly fraction means this edge is negative after costs — sizing up would accelerate losses.'}
              {result.kellyFraction > 0 && ` Full Kelly (${fmtNum(result.kellyFraction * 100, 0)}%) is aggressive; half-Kelly is the common practical choice.`}
            </p>
          </div>
        </>
      )}
    </>
  );
}
