'use client';

import { useMemo, useState } from 'react';
import type { MonthlyReturn } from '@/lib/types';
import { divergingColor, inkFor } from './chartUtils';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function MonthlyHeatmap({ monthly }: { monthly: MonthlyReturn[] }) {
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const { years, byKey, maxAbs, yearTotals } = useMemo(() => {
    const byKey = new Map<string, number>();
    const yearsSet = new Set<number>();
    let maxAbs = 0;
    const yearTotals = new Map<number, number>();
    for (const m of monthly) {
      byKey.set(`${m.year}-${m.month}`, m.returnPct);
      yearsSet.add(m.year);
      if (Math.abs(m.returnPct) > maxAbs) maxAbs = Math.abs(m.returnPct);
      yearTotals.set(m.year, ((yearTotals.get(m.year) ?? 100) / 100) * (1 + m.returnPct / 100) * 100);
    }
    // yearTotals above compounded from 100 baseline → convert to %
    const totals = new Map<number, number>();
    for (const [y, v] of yearTotals) totals.set(y, v - 100);
    return { years: [...yearsSet].sort(), byKey, maxAbs, yearTotals: totals };
  }, [monthly]);

  if (monthly.length === 0) return <div className="hint">No monthly data.</div>;

  return (
    <div className="chart-box" style={{ position: 'relative' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 2, width: '100%', minWidth: 640 }}>
          <thead>
            <tr>
              <th style={hStyle}>Year</th>
              {MONTH_LABELS.map((m) => <th key={m} style={hStyle}>{m}</th>)}
              <th style={hStyle}>Total</th>
            </tr>
          </thead>
          <tbody>
            {years.map((yr) => (
              <tr key={yr}>
                <td style={{ ...hStyle, textAlign: 'left', paddingRight: 8 }}>{yr}</td>
                {MONTH_LABELS.map((_, mi) => {
                  const v = byKey.get(`${yr}-${mi}`);
                  if (v === undefined) return <td key={mi} style={{ ...cellStyle, background: 'transparent' }} />;
                  const bg = divergingColor(v, maxAbs);
                  return (
                    <td
                      key={mi}
                      style={{ ...cellStyle, background: bg, color: inkFor(bg) }}
                      onMouseEnter={(e) => {
                        const r = (e.target as HTMLElement).getBoundingClientRect();
                        const box = (e.currentTarget.closest('.chart-box') as HTMLElement).getBoundingClientRect();
                        setHover({ x: r.left - box.left + r.width / 2, y: r.top - box.top - 6, text: `${MONTH_LABELS[mi]} ${yr}: ${v >= 0 ? '+' : ''}${v.toFixed(2)}%` });
                      }}
                      onMouseLeave={() => setHover(null)}
                    >
                      {Math.abs(v) >= 0.05 ? v.toFixed(1) : '0.0'}
                    </td>
                  );
                })}
                <td style={{ ...cellStyle, background: 'transparent', fontWeight: 600, color: (yearTotals.get(yr) ?? 0) >= 0 ? 'var(--up)' : 'var(--down)' }}>
                  {(yearTotals.get(yr) ?? 0) >= 0 ? '+' : ''}{(yearTotals.get(yr) ?? 0).toFixed(1)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hover && (
        <div className="viz-tooltip" style={{ left: hover.x, top: hover.y, transform: 'translate(-50%, -100%)' }}>
          {hover.text}
        </div>
      )}
      <div className="legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: divergingColor(1, 1), height: 10, width: 10, borderRadius: 2 }} /> positive month</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: divergingColor(-1, 1), height: 10, width: 10, borderRadius: 2 }} /> negative month</span>
        <span className="legend-item hint">cell value = monthly return %</span>
      </div>
    </div>
  );
}

const hStyle: React.CSSProperties = {
  fontSize: 11,
  color: 'var(--text-muted)',
  fontWeight: 600,
  textAlign: 'center',
  padding: '2px 4px',
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

const cellStyle: React.CSSProperties = {
  fontSize: 11.5,
  textAlign: 'center',
  padding: '5px 4px',
  borderRadius: 4,
  minWidth: 44,
  fontVariantNumeric: 'tabular-nums',
  cursor: 'default',
};
