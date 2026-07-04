'use client';

import { useMemo, useState } from 'react';
import type { MonteCarloResult } from '@/lib/montecarlo';
import { CHART, fmtAxis, niceTicks } from './chartUtils';

const PAD = { top: 12, right: 16, bottom: 28, left: 58 };
const W = 900;

/**
 * Monte Carlo fan chart: nested percentile bands (5–95, 25–75) in one sequential
 * blue hue at stepped opacities, with the median as a solid line. Reads as "the
 * cone of likely outcomes widening with the horizon".
 */
export default function FanChart({ result, startEquity, height = 300 }: { result: MonteCarloResult; startEquity: number; height?: number }) {
  const [hover, setHover] = useState<{ step: number; px: number } | null>(null);
  const H = height;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const steps = result.steps;

  const { lo, hi } = useMemo(() => {
    let lo = Infinity; let hi = -Infinity;
    for (const v of result.p5) if (v < lo) lo = v;
    for (const v of result.p95) if (v > hi) hi = v;
    lo = Math.min(lo, startEquity); hi = Math.max(hi, startEquity);
    const pad = (hi - lo) * 0.06 || 1;
    return { lo: Math.max(0, lo - pad), hi: hi + pad };
  }, [result, startEquity]);

  const x = (s: number) => PAD.left + (s / Math.max(1, steps)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * ih;

  const bandPath = (upper: number[], lower: number[]) => {
    let d = `M${x(0).toFixed(1)},${y(upper[0]).toFixed(1)}`;
    for (let s = 1; s <= steps; s++) d += `L${x(s).toFixed(1)},${y(upper[s]).toFixed(1)}`;
    for (let s = steps; s >= 0; s--) d += `L${x(s).toFixed(1)},${y(lower[s]).toFixed(1)}`;
    return d + 'Z';
  };
  const linePath = (arr: number[]) => {
    let d = '';
    for (let s = 0; s <= steps; s++) d += `${s === 0 ? 'M' : 'L'}${x(s).toFixed(1)},${y(arr[s]).toFixed(1)}`;
    return d;
  };

  const yTicks = niceTicks(lo, hi, 5);
  const outer = useMemo(() => bandPath(result.p95, result.p5), [result]); // eslint-disable-line
  const inner = useMemo(() => bandPath(result.p75, result.p25), [result]); // eslint-disable-line
  const median = useMemo(() => linePath(result.p50), [result]); // eslint-disable-line

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    if (px < PAD.left || px > W - PAD.right) { setHover(null); return; }
    const s = Math.round(((px - PAD.left) / iw) * steps);
    setHover({ step: Math.max(0, Math.min(steps, s)), px: x(Math.max(0, Math.min(steps, s))) });
  };

  return (
    <div className="chart-box">
      <div className="chart-title">Projected equity — {result.steps} future trades, {result.tradesUsed} historical trades resampled</div>
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Monte Carlo projection">
        {yTicks.map((tv) => (
          <g key={tv}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tv)} y2={y(tv)} stroke={CHART.grid} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tv) + 3.5} fontSize={10.5} fill={CHART.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>${fmtAxis(tv)}</text>
          </g>
        ))}
        <path d={outer} fill="#3987e5" opacity={0.14} />
        <path d={inner} fill="#3987e5" opacity={0.22} />
        <path d={median} fill="none" stroke="#3987e5" strokeWidth={2} strokeLinejoin="round" />
        <line x1={PAD.left} x2={W - PAD.right} y1={y(startEquity)} y2={y(startEquity)} stroke={CHART.baseline} strokeWidth={1} strokeDasharray="4 4" />
        <text x={W - PAD.right} y={y(startEquity) - 4} fontSize={10} fill={CHART.muted} textAnchor="end">start</text>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={f} x={PAD.left + f * iw} y={H - 9} fontSize={10.5} fill={CHART.muted} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>
            {Math.round(f * steps)}
          </text>
        ))}
        {hover && (
          <g>
            <line x1={hover.px} x2={hover.px} y1={PAD.top} y2={PAD.top + ih} stroke={CHART.muted} strokeWidth={1} opacity={0.5} />
            {[result.p95, result.p75, result.p50, result.p25, result.p5].map((arr, k) => (
              <circle key={k} cx={hover.px} cy={y(arr[hover.step])} r={3} fill="#3987e5" stroke={CHART.surface} strokeWidth={1.5} />
            ))}
          </g>
        )}
      </svg>
      {hover && (
        <div className="viz-tooltip" style={{ left: `${Math.min(80, (hover.px / W) * 100)}%`, top: 8, transform: hover.px / W > 0.72 ? 'translateX(-105%)' : 'translateX(12px)' }}>
          <div className="tt-title">After {hover.step} trades</div>
          <div className="tt-row"><span>95th pct</span><span>${fmtAxis(result.p95[hover.step])}</span></div>
          <div className="tt-row"><span>75th pct</span><span>${fmtAxis(result.p75[hover.step])}</span></div>
          <div className="tt-row"><span>Median</span><span>${fmtAxis(result.p50[hover.step])}</span></div>
          <div className="tt-row"><span>25th pct</span><span>${fmtAxis(result.p25[hover.step])}</span></div>
          <div className="tt-row"><span>5th pct</span><span>${fmtAxis(result.p5[hover.step])}</span></div>
        </div>
      )}
      <div className="legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#3987e5', opacity: 0.5, width: 10, height: 10, borderRadius: 2 }} /> 5–95th percentile</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#3987e5', opacity: 0.8, width: 10, height: 10, borderRadius: 2 }} /> 25–75th percentile</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#3987e5' }} /> median path</span>
      </div>
    </div>
  );
}
