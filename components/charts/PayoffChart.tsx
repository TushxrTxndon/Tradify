'use client';

import { useMemo } from 'react';
import type { PayoffPoint } from '@/lib/options';
import { CHART, fmtAxis, niceTicks } from './chartUtils';

const PAD = { top: 12, right: 16, bottom: 26, left: 56 };
const W = 900;

/** Option payoff diagram: P&L at expiry (solid) and current mark (dashed) vs price. */
export default function PayoffChart({ curve, spot, height = 260 }: { curve: PayoffPoint[]; spot: number; height?: number }) {
  const H = height;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;

  const { xLo, xHi, yLo, yHi } = useMemo(() => {
    let yl = Infinity; let yh = -Infinity;
    for (const p of curve) { yl = Math.min(yl, p.expiry, p.mark); yh = Math.max(yh, p.expiry, p.mark); }
    const padY = (yh - yl) * 0.08 || 1;
    return { xLo: curve[0]?.S ?? 0, xHi: curve[curve.length - 1]?.S ?? 1, yLo: yl - padY, yHi: yh + padY };
  }, [curve]);

  const x = (s: number) => PAD.left + ((s - xLo) / (xHi - xLo || 1)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - yLo) / (yHi - yLo || 1)) * ih;
  const path = (key: 'expiry' | 'mark') => curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.S).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
  const yTicks = niceTicks(yLo, yHi, 5);
  const xTicks = niceTicks(xLo, xHi, 6);

  return (
    <div className="chart-box">
      <div className="chart-title">Payoff at expiry vs current mark</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="option payoff">
        {yTicks.map((tv) => (
          <g key={tv}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tv)} y2={y(tv)} stroke={CHART.grid} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tv) + 3.5} fontSize={10.5} fill={CHART.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>{tv >= 0 ? '' : '-'}${fmtAxis(Math.abs(tv))}</text>
          </g>
        ))}
        {yLo < 0 && yHi > 0 && <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke={CHART.baseline} strokeWidth={1} />}
        {xTicks.map((tv) => (
          <text key={tv} x={x(tv)} y={H - 8} fontSize={10.5} fill={CHART.muted} textAnchor="middle" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtAxis(tv)}</text>
        ))}
        {/* spot marker */}
        <line x1={x(spot)} x2={x(spot)} y1={PAD.top} y2={PAD.top + ih} stroke={CHART.muted} strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />
        <text x={x(spot)} y={PAD.top + 10} fontSize={10} fill={CHART.muted} textAnchor="middle">spot</text>
        <path d={path('mark')} fill="none" stroke="#9085e9" strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />
        <path d={path('expiry')} fill="none" stroke="#3987e5" strokeWidth={2} strokeLinejoin="round" />
      </svg>
      <div className="legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#3987e5' }} /> P&amp;L at expiry</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#9085e9' }} /> current mark</span>
      </div>
    </div>
  );
}
