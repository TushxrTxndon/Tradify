'use client';

import { useMemo, useState } from 'react';
import { CHART, fmtAxis, niceTicks } from './chartUtils';

interface Props {
  values: number[]; // e.g. trade P&L %
  bins?: number;
  height?: number;
  title?: string;
  xSuffix?: string;
}

const PAD = { top: 12, right: 16, bottom: 26, left: 44 };
const W = 900;

/** Distribution histogram. Bars left of zero use the loss color, right of zero the win color. */
export default function Histogram({ values, bins = 31, height = 220, title, xSuffix = '%' }: Props) {
  const [hover, setHover] = useState<{ i: number; x: number } | null>(null);
  const H = height;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;

  const { counts, edges, maxCount } = useMemo(() => {
    if (values.length === 0) return { counts: [] as number[], edges: [] as number[], maxCount: 0 };
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (lo === hi) { lo -= 1; hi += 1; }
    // symmetric-ish around zero reads better for P&L
    const span = hi - lo;
    lo -= span * 0.02; hi += span * 0.02;
    const w = (hi - lo) / bins;
    const counts = new Array(bins).fill(0);
    for (const v of values) {
      const b = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / w)));
      counts[b] += 1;
    }
    const edges = Array.from({ length: bins + 1 }, (_, i) => lo + i * w);
    return { counts, edges, maxCount: Math.max(...counts) };
  }, [values, bins]);

  if (values.length === 0) return <div className="hint">No trades to plot.</div>;

  const x = (v: number) => PAD.left + ((v - edges[0]) / (edges[edges.length - 1] - edges[0])) * iw;
  const y = (c: number) => PAD.top + (1 - c / (maxCount || 1)) * ih;
  const yTicks = niceTicks(0, maxCount, 4);
  const xTicks = niceTicks(edges[0], edges[edges.length - 1], 7);

  return (
    <div className="chart-box">
      {title && <div className="chart-title">{title}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} onMouseLeave={() => setHover(null)} role="img" aria-label={title || 'histogram'}>
        {yTicks.map((tv) => (
          <g key={tv}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tv)} y2={y(tv)} stroke={CHART.grid} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tv) + 3.5} fontSize={10.5} fill={CHART.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>{tv}</text>
          </g>
        ))}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ih} y2={PAD.top + ih} stroke={CHART.baseline} strokeWidth={1} />
        {xTicks.map((tv) => (
          <text key={tv} x={x(tv)} y={H - 8} fontSize={10.5} fill={CHART.muted} textAnchor="middle" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {fmtAxis(tv)}{xSuffix}
          </text>
        ))}
        {edges[0] < 0 && edges[edges.length - 1] > 0 && (
          <line x1={x(0)} x2={x(0)} y1={PAD.top} y2={PAD.top + ih} stroke={CHART.baseline} strokeWidth={1} />
        )}
        {counts.map((c, i) => {
          if (c === 0) return null;
          const bx0 = x(edges[i]) + 1; // 2px surface gap between adjacent bars
          const bx1 = x(edges[i + 1]) - 1;
          const mid = (edges[i] + edges[i + 1]) / 2;
          const color = mid >= 0 ? CHART.up : CHART.down;
          const by = y(c);
          const bh = PAD.top + ih - by;
          const bw = Math.max(1, bx1 - bx0);
          return (
            <path
              key={i}
              d={roundedTopRect(bx0, by, bw, bh, Math.min(4, bw / 2, bh))}
              fill={color}
              opacity={hover && hover.i === i ? 1 : 0.85}
              onMouseEnter={() => setHover({ i, x: (bx0 + bx1) / 2 })}
            />
          );
        })}
      </svg>
      {hover && (
        <div className="viz-tooltip" style={{ left: `${(hover.x / W) * 100}%`, top: 8, transform: hover.x / W > 0.75 ? 'translateX(-105%)' : 'translateX(12px)' }}>
          <div className="tt-title">{fmtAxis(edges[hover.i])}{xSuffix} to {fmtAxis(edges[hover.i + 1])}{xSuffix}</div>
          <div className="tt-row"><span>Trades</span><span>{counts[hover.i]}</span></div>
        </div>
      )}
    </div>
  );
}

/** Bar with 4px rounded data-end (top), square at the baseline. */
function roundedTopRect(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}
