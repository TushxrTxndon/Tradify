'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import type { Condition, ConditionGroup, RiskUnit, Strategy, StrategyGraph, StrategyParameter } from '@/lib/types';
import { blankStrategy, describeCondition, normalizeStrategy } from '@/lib/strategy';
import { treeToGraph, validateGraph } from '@/lib/graph';
import GroupEditor from '@/components/builder/ConditionBuilder';
import { downloadText } from '@/lib/csv';

const GraphCanvas = dynamic(() => import('@/components/builder/GraphCanvas'), {
  ssr: false,
  loading: () => <div className="hint" style={{ padding: 40, textAlign: 'center' }}>Loading graph editor…</div>,
});

export default function StrategyEditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const isNew = params.id === 'new';
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (isNew) {
      setStrategy(blankStrategy());
      return;
    }
    const id = parseInt(params.id, 10);
    if (Number.isNaN(id)) { setNotFound(true); return; }
    db.strategies.get(id).then((s) => {
      if (s) setStrategy(normalizeStrategy(s));
      else setNotFound(true);
    });
  }, [params.id, isNew]);

  const save = async () => {
    if (!strategy) return;
    const s = { ...strategy, updatedAt: Date.now() };
    if (s.id == null) {
      const id = await db.strategies.add(s);
      setStrategy({ ...s, id: id as number });
      router.replace(`/strategies/${id}`);
    } else {
      await db.strategies.put(s);
      setStrategy(s);
    }
    setSavedAt(Date.now());
  };

  if (notFound) {
    return (
      <div className="empty" style={{ marginTop: 60 }}>
        <div className="empty-title">Strategy not found</div>
        <Link className="btn" href="/strategies" style={{ marginTop: 10 }}>Back to strategies</Link>
      </div>
    );
  }
  if (!strategy) return <div className="hint">Loading…</div>;

  const set = (patch: Partial<Strategy>) => setStrategy({ ...strategy, ...patch });
  const showShort = strategy.direction === 'short' || strategy.direction === 'both';
  const showLong = strategy.direction === 'long' || strategy.direction === 'both';
  const graphMode = !!strategy.graph && strategy.graph.nodes.length > 0;
  const graphIssues = strategy.graph ? validateGraph(strategy.graph) : [];
  const toGraph = () => { if (!graphMode) set({ graph: treeToGraph(strategy) }); };
  const toSimple = () => { if (graphMode && confirm('Switch to the simple builder? The node graph will be discarded and the condition lists used instead.')) set({ graph: undefined }); };

  return (
    <div>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 300 }}>
          <input
            className="input"
            style={{ fontSize: 19, fontWeight: 700, background: 'transparent', border: 'none', padding: '2px 0', borderBottom: '1px solid transparent' }}
            value={strategy.name}
            placeholder="Strategy name"
            onChange={(e) => set({ name: e.target.value })}
            onFocus={(e) => (e.target.style.borderBottomColor = 'var(--accent)')}
            onBlur={(e) => (e.target.style.borderBottomColor = 'transparent')}
          />
          <input
            className="input"
            style={{ background: 'transparent', border: 'none', padding: '2px 0', color: 'var(--text-muted)', fontSize: 13 }}
            value={strategy.description}
            placeholder="Describe what this strategy does…"
            onChange={(e) => set({ description: e.target.value })}
          />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {savedAt && <span className="hint">Saved ✓</span>}
          <button className="btn ghost" onClick={() => {
            const clean = { ...strategy }; delete clean.id;
            downloadText(`${strategy.name.replace(/[^\w-]+/g, '_')}.strategy.json`, JSON.stringify(clean, null, 2), 'application/json');
          }}>Export JSON</button>
          {strategy.id != null && <Link className="btn" href={`/backtest?strategy=${strategy.id}`}>Backtest ▶</Link>}
          <button className="btn primary" onClick={save}>Save strategy</button>
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div>
          {/* Direction + builder mode */}
          <div className="card">
            <div className="card-head">
              <h3 className="card-title">Trade direction</h3>
              <div style={{ display: 'flex', gap: 4, border: '1px solid var(--border)', borderRadius: 6, padding: 2 }}>
                <button className={`btn sm${!graphMode ? ' primary' : ' ghost'}`} onClick={toSimple}>Simple</button>
                <button className={`btn sm${graphMode ? ' primary' : ' ghost'}`} onClick={toGraph}>Graph</button>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['long', 'short', 'both'] as const).map((d) => (
                <button
                  key={d}
                  className={`btn${strategy.direction === d ? ' primary' : ''}`}
                  onClick={() => set({ direction: d })}
                >
                  {d === 'long' ? 'Long only' : d === 'short' ? 'Short only' : 'Long + Short'}
                </button>
              ))}
            </div>
          </div>

          {graphMode && strategy.graph && (
            <div className="card">
              <div className="card-head">
                <h3 className="card-title">Strategy graph</h3>
                <span className="hint">drag from a node&apos;s right dot to another&apos;s left dot to connect</span>
              </div>
              <GraphCanvas graph={strategy.graph} params={strategy.parameters} references={strategy.references ?? []} onChange={(g: StrategyGraph) => set({ graph: g })} />
              {graphIssues.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  {graphIssues.map((iss, k) => <div key={k} className="hint" style={{ color: 'var(--warning)' }}>⚠ {iss}</div>)}
                </div>
              )}
              <p className="hint" style={{ marginTop: 8 }}>Wire Source/Indicator → Compare → Logic → Action. The Action node&apos;s incoming condition decides when it fires.</p>
            </div>
          )}

          {!graphMode && showLong && (
            <>
              <div className="card">
                <div className="card-head">
                  <h3 className="card-title" style={{ color: 'var(--series-2)' }}>Long entry — buy when…</h3>
                </div>
                <GroupEditor
                  group={strategy.entryLong}
                  onChange={(g) => set({ entryLong: g })}
                  params={strategy.parameters}
                  emptyHint="No entry conditions — the strategy will never buy. Add a condition."
                />
              </div>
              <div className="card">
                <div className="card-head">
                  <h3 className="card-title" style={{ color: 'var(--series-2)' }}>Long exit — sell when…</h3>
                  <span className="hint">Stops &amp; targets below also close trades</span>
                </div>
                <GroupEditor
                  group={strategy.exitLong}
                  onChange={(g) => set({ exitLong: g })}
                  params={strategy.parameters}
                  emptyHint="No signal exit — trades close only via stop loss / take profit / trailing / max bars."
                />
              </div>
            </>
          )}

          {!graphMode && showShort && (
            <>
              <div className="card">
                <div className="card-head">
                  <h3 className="card-title" style={{ color: 'var(--series-6)' }}>Short entry — sell short when…</h3>
                </div>
                <GroupEditor
                  group={strategy.entryShort}
                  onChange={(g) => set({ entryShort: g })}
                  params={strategy.parameters}
                  emptyHint="No entry conditions — the strategy will never short. Add a condition."
                />
              </div>
              <div className="card">
                <div className="card-head">
                  <h3 className="card-title" style={{ color: 'var(--series-6)' }}>Short exit — cover when…</h3>
                </div>
                <GroupEditor
                  group={strategy.exitShort}
                  onChange={(g) => set({ exitShort: g })}
                  params={strategy.parameters}
                  emptyHint="No signal exit — trades close only via stop loss / take profit / trailing / max bars."
                />
              </div>
            </>
          )}

          {!graphMode && <PlainEnglish strategy={strategy} />}
        </div>

        <div>
          <MarketCard strategy={strategy} onChange={set} />
          <OrderCard strategy={strategy} onChange={set} />
          <ReferencesCard strategy={strategy} onChange={set} />
          <ParamsCard strategy={strategy} onChange={set} />
          <RiskCard strategy={strategy} onChange={set} />
          <SizingCard strategy={strategy} onChange={set} />
          <SessionCard strategy={strategy} onChange={set} />
        </div>
      </div>
    </div>
  );
}

// ---------- Parameters ----------

function ParamsCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const setParam = (i: number, patch: Partial<StrategyParameter>) => {
    const parameters = strategy.parameters.map((p, j) => (j === i ? { ...p, ...patch } : p));
    onChange({ parameters });
  };
  const addParam = () => {
    let n = strategy.parameters.length + 1;
    let key = `p${n}`;
    while (strategy.parameters.some((p) => p.key === key)) { n += 1; key = `p${n}`; }
    onChange({
      parameters: [...strategy.parameters, { key, label: `Parameter ${n}`, value: 14, min: 5, max: 50, step: 5, optimize: true }],
    });
  };
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Parameters</h3>
        <button className="btn sm" onClick={addParam}>+ Add</button>
      </div>
      <p className="hint" style={{ marginBottom: 10 }}>
        Named values you can reference inside conditions (shown as <code>{'{key}'}</code>) and sweep in the optimizer via min / max / step.
      </p>
      {strategy.parameters.length === 0 ? (
        <div className="hint">No parameters. Conditions can still use plain numbers.</div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr><th>Key</th><th>Label</th><th>Value</th><th>Min</th><th>Max</th><th>Step</th><th title="Include in optimizer sweeps">Opt</th><th></th></tr>
            </thead>
            <tbody>
              {strategy.parameters.map((p, i) => (
                <tr key={i}>
                  <td><input className="input compact" style={{ width: 74 }} value={p.key}
                    onChange={(e) => setParam(i, { key: e.target.value.replace(/[^\w]/g, '') })} /></td>
                  <td><input className="input compact" style={{ width: 120 }} value={p.label} onChange={(e) => setParam(i, { label: e.target.value })} /></td>
                  <td><input className="input compact num" type="number" step="any" style={{ width: 68 }} value={p.value} onChange={(e) => setParam(i, { value: +e.target.value || 0 })} /></td>
                  <td><input className="input compact num" type="number" step="any" style={{ width: 64 }} value={p.min} onChange={(e) => setParam(i, { min: +e.target.value || 0 })} /></td>
                  <td><input className="input compact num" type="number" step="any" style={{ width: 64 }} value={p.max} onChange={(e) => setParam(i, { max: +e.target.value || 0 })} /></td>
                  <td><input className="input compact num" type="number" step="any" style={{ width: 60 }} value={p.step} onChange={(e) => setParam(i, { step: +e.target.value || 1 })} /></td>
                  <td><input type="checkbox" checked={p.optimize} onChange={(e) => setParam(i, { optimize: e.target.checked })} /></td>
                  <td><button className="btn ghost sm" style={{ color: 'var(--down)' }} onClick={() => onChange({ parameters: strategy.parameters.filter((_, j) => j !== i) })}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- Market (spot / perp) ----------

function MarketCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const m = strategy.market ?? { type: 'spot' as const, leverage: 1 };
  const isPerp = m.type === 'perp';
  const liqDist = m.leverage > 1 ? (100 / m.leverage - 0.5).toFixed(1) : null;
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Market</h3></div>
      <div style={{ display: 'flex', gap: 8, marginBottom: isPerp ? 12 : 0 }}>
        <button className={`btn${!isPerp ? ' primary' : ''}`} onClick={() => onChange({ market: { type: 'spot', leverage: 1 } })}>Spot</button>
        <button className={`btn${isPerp ? ' primary' : ''}`} onClick={() => onChange({ market: { type: 'perp', leverage: Math.max(2, m.leverage) } })}>Perpetual futures</button>
      </div>
      {isPerp && (
        <div>
          <label className="field">Leverage: <strong style={{ color: 'var(--text-primary)' }}>{m.leverage}×</strong>
            {liqDist && <span className="hint"> · liquidation ≈ {liqDist}% adverse move</span>}
          </label>
          <input type="range" min={1} max={25} step={1} value={m.leverage}
            onChange={(e) => onChange({ market: { type: 'perp', leverage: +e.target.value } })}
            style={{ width: '100%', accentColor: 'var(--accent)' }} />
          <p className="hint" style={{ marginTop: 6 }}>Funding cost is charged per bar (set the rate on the Backtest page). Positions are liquidated if losses consume the margin.</p>
        </div>
      )}
    </div>
  );
}

// ---------- Risk ----------

function NullableNum({ label, value, onChange, suffix, hint, unit, onUnit }: {
  label: string; value: number | null; onChange: (v: number | null) => void; suffix?: string; hint?: string;
  unit?: RiskUnit; onUnit?: (u: RiskUnit) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
      <input type="checkbox" checked={value != null} onChange={(e) => onChange(e.target.checked ? 5 : null)} />
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, color: value != null ? 'var(--text-primary)' : 'var(--text-muted)' }}>{label}</div>
        {hint && <div className="hint" style={{ fontSize: 11.5 }}>{hint}</div>}
      </div>
      {value != null && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <input className="input compact num" type="number" step="any" min={0} style={{ width: 68 }} value={value}
            onChange={(e) => onChange(+e.target.value || 0)} />
          {onUnit ? (
            <select className="input compact" value={unit ?? 'pct'} onChange={(e) => onUnit(e.target.value as RiskUnit)} title="Percent of entry price, or a multiple of ATR at entry">
              <option value="pct">%</option>
              <option value="atr">×ATR</option>
            </select>
          ) : (suffix && <span className="hint">{suffix}</span>)}
        </span>
      )}
    </div>
  );
}

function RiskCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const r = strategy.risk;
  const setRisk = (patch: Partial<Strategy['risk']>) => onChange({ risk: { ...r, ...patch } });
  const usesAtr = r.stopLossUnit === 'atr' || r.takeProfitUnit === 'atr' || r.trailingUnit === 'atr';
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Risk management</h3></div>
      <NullableNum label="Stop loss" hint="Close if price moves against you" value={r.stopLossPct}
        onChange={(v) => setRisk({ stopLossPct: v })} unit={r.stopLossUnit} onUnit={(u) => setRisk({ stopLossUnit: u })} />
      <NullableNum label="Take profit" hint="Lock in gains at a fixed target" value={r.takeProfitPct}
        onChange={(v) => setRisk({ takeProfitPct: v })} unit={r.takeProfitUnit} onUnit={(u) => setRisk({ takeProfitUnit: u })} />
      <NullableNum label="Trailing stop" hint="Follows the best price; exits on a pullback" value={r.trailingStopPct}
        onChange={(v) => setRisk({ trailingStopPct: v })} unit={r.trailingUnit} onUnit={(u) => setRisk({ trailingUnit: u })} />
      <NullableNum label="Time exit" hint="Close after this many bars regardless of price" suffix="bars"
        value={r.maxBarsInTrade} onChange={(v) => setRisk({ maxBarsInTrade: v == null ? null : Math.round(v) })} />
      {usesAtr && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 10 }}>
          <span className="hint">ATR period for ×ATR stops</span>
          <input className="input compact num" type="number" min={2} max={100} style={{ width: 64 }} value={r.atrPeriod ?? 14}
            onChange={(e) => setRisk({ atrPeriod: Math.max(2, Math.round(+e.target.value || 14)) })} />
        </div>
      )}
    </div>
  );
}

// ---------- Entry order type ----------

const ORDER_KINDS: { kind: import('@/lib/types').OrderKind; label: string; hint: string; hasOffset: boolean; hasSlice: boolean }[] = [
  { kind: 'market', label: 'Market', hint: 'Fill at the next bar open (taker fee).', hasOffset: false, hasSlice: false },
  { kind: 'limit', label: 'Limit', hint: 'Rest an order at an offset better than signal; fills only if price reaches it (maker fee).', hasOffset: true, hasSlice: true },
  { kind: 'stop', label: 'Stop / breakout', hint: 'Fill only if price breaks out past the offset (taker fee).', hasOffset: true, hasSlice: true },
  { kind: 'post_only', label: 'Post-only', hint: 'Like limit but never crosses the book — always maker fee.', hasOffset: true, hasSlice: true },
  { kind: 'twap', label: 'TWAP', hint: 'Fill at the average close over N bars — models slicing a large order.', hasOffset: false, hasSlice: true },
  { kind: 'vwap', label: 'VWAP', hint: 'Fill at the volume-weighted average over N bars.', hasOffset: false, hasSlice: true },
  { kind: 'iceberg', label: 'Iceberg', hint: 'Sliced like TWAP, hiding size across N bars.', hasOffset: false, hasSlice: true },
];

function OrderCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const o = strategy.entryOrder ?? { kind: 'market' as const };
  const def = ORDER_KINDS.find((k) => k.kind === o.kind) ?? ORDER_KINDS[0];
  const setOrder = (patch: Partial<NonNullable<Strategy['entryOrder']>>) => onChange({ entryOrder: { ...o, ...patch } });
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Entry order type</h3></div>
      <div className="form-row">
        <div style={{ flex: 1 }}>
          <label className="field">Order</label>
          <select className="input" value={o.kind} onChange={(e) => setOrder({ kind: e.target.value as never })}>
            {ORDER_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </div>
        {def.hasOffset && (
          <div>
            <label className="field">Offset %</label>
            <input className="input num" type="number" step={0.1} min={0} style={{ width: 84 }} value={o.offsetPct ?? 0.5}
              onChange={(e) => setOrder({ offsetPct: Math.max(0, +e.target.value || 0) })} />
          </div>
        )}
        {def.hasSlice && (
          <div>
            <label className="field" title="Bars a resting order stays valid, or the TWAP/VWAP horizon">{o.kind === 'limit' || o.kind === 'stop' || o.kind === 'post_only' ? 'Valid bars' : 'Slice bars'}</label>
            <input className="input num" type="number" min={1} max={100} style={{ width: 84 }} value={o.sliceBars ?? 5}
              onChange={(e) => setOrder({ sliceBars: Math.max(1, Math.round(+e.target.value || 5)) })} />
          </div>
        )}
      </div>
      <p className="hint" style={{ marginTop: 8 }}>{def.hint}</p>
    </div>
  );
}

// ---------- Multi-asset references ----------

function ReferencesCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);
  const refs = strategy.references ?? [];
  const setRefs = (r: typeof refs) => onChange({ references: r });
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Reference assets</h3>
        <button className="btn sm" onClick={() => setRefs([...refs, { alias: refs.length ? `SYM${refs.length + 1}` : 'BTC', datasetId: datasets?.[0]?.id ?? 0 }])} disabled={!datasets?.length}>+ Add</button>
      </div>
      <p className="hint" style={{ marginBottom: 10 }}>
        Reference other markets in your conditions (e.g. only long ETH while <code>BTC</code> is above its EMA200). Each alias is aligned to your traded data by last-known value. Use the alias on Source/Indicator nodes in the graph builder.
      </p>
      {refs.length === 0 ? (
        <div className="hint">No references. Add one to build cross-asset conditions.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {refs.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input className="input compact" style={{ width: 90 }} value={r.alias} placeholder="alias"
                onChange={(e) => setRefs(refs.map((x, j) => (j === i ? { ...x, alias: e.target.value.replace(/[^\w]/g, '') } : x)))} />
              <select className="input compact" style={{ flex: 1 }} value={r.datasetId}
                onChange={(e) => setRefs(refs.map((x, j) => (j === i ? { ...x, datasetId: +e.target.value } : x)))}>
                {datasets?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <button className="btn ghost sm" style={{ color: 'var(--down)' }} onClick={() => setRefs(refs.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Session filters ----------

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function SessionCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const f = strategy.filters ?? {};
  const hoursOn = !!f.hours;
  const days = f.daysOfWeek ?? [];
  const setFilters = (patch: Partial<NonNullable<Strategy['filters']>>) => onChange({ filters: { ...f, ...patch } });
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Session filters (UTC)</h3></div>
      <p className="hint" style={{ marginBottom: 10 }}>Only allow entries during chosen hours/days — crypto trades 24/7 but liquidity and behaviour vary by session.</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <input type="checkbox" checked={hoursOn} onChange={(e) => setFilters({ hours: e.target.checked ? [8, 20] : undefined })} />
        <span style={{ fontSize: 13, color: hoursOn ? 'var(--text-primary)' : 'var(--text-muted)' }}>Trading hours</span>
        {hoursOn && f.hours && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}>
            <input className="input compact num" type="number" min={0} max={23} style={{ width: 56 }} value={f.hours[0]}
              onChange={(e) => setFilters({ hours: [Math.max(0, Math.min(23, +e.target.value || 0)), f.hours![1]] })} />
            <span className="hint">to</span>
            <input className="input compact num" type="number" min={1} max={24} style={{ width: 56 }} value={f.hours[1]}
              onChange={(e) => setFilters({ hours: [f.hours![0], Math.max(1, Math.min(24, +e.target.value || 24))] })} />
          </span>
        )}
      </div>
      <div>
        <div className="hint" style={{ marginBottom: 6 }}>Days of week (none selected = all days)</div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {DAYS.map((d, i) => {
            const on = days.includes(i);
            return (
              <button key={d} className={`btn sm${on ? ' primary' : ' ghost'}`}
                onClick={() => setFilters({ daysOfWeek: on ? days.filter((x) => x !== i) : [...days, i] })}>{d}</button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------- Sizing ----------

function SizingCard({ strategy, onChange }: { strategy: Strategy; onChange: (p: Partial<Strategy>) => void }) {
  const s = strategy.sizing;
  const modes = [
    { mode: 'pct_equity', label: '% of equity', hint: 'Invest this percentage of current equity in each trade', suffix: '% of equity' },
    { mode: 'fixed_amount', label: 'Fixed amount', hint: 'Invest the same dollar amount every trade', suffix: '$ per trade' },
    { mode: 'fixed_units', label: 'Fixed units', hint: 'Buy the same number of shares/contracts every trade', suffix: 'units' },
    { mode: 'risk_pct', label: 'Risk-based', hint: 'Size so the stop loss risks this % of equity (needs a stop loss)', suffix: '% risk per trade' },
  ] as const;
  const cur = modes.find((m) => m.mode === s.mode) ?? modes[0];
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Position sizing</h3></div>
      <div className="form-row">
        <div style={{ flex: 1 }}>
          <label className="field">Method</label>
          <select className="input" value={s.mode} onChange={(e) => onChange({ sizing: { ...s, mode: e.target.value as Strategy['sizing']['mode'] } })}>
            {modes.map((m) => <option key={m.mode} value={m.mode}>{m.label}</option>)}
          </select>
        </div>
        <div>
          <label className="field">{cur.suffix}</label>
          <input className="input num" type="number" step="any" min={0} style={{ width: 110 }} value={s.value}
            onChange={(e) => onChange({ sizing: { ...s, value: +e.target.value || 0 } })} />
        </div>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>{cur.hint}. No leverage is modeled — positions are capped at available equity.</p>
    </div>
  );
}

// ---------- Plain-English summary ----------

function PlainEnglish({ strategy }: { strategy: Strategy }) {
  const lines = useMemo(() => {
    const out: { head: string; items: string[] }[] = [];
    const describe = (g: ConditionGroup, indent = 0): string[] =>
      g.children.flatMap((ch, i) => {
        const prefix = `${'  '.repeat(indent)}${i > 0 ? `${g.logic.toLowerCase()} ` : ''}`;
        if (ch.kind === 'condition') return [`${prefix}${describeCondition(ch as Condition)}`];
        return [`${prefix}(${(ch as ConditionGroup).logic === 'AND' ? 'all' : 'any'} of:)`, ...describe(ch as ConditionGroup, indent + 1)];
      });
    const showLong = strategy.direction !== 'short';
    const showShort = strategy.direction !== 'long';
    if (showLong && strategy.entryLong.children.length) out.push({ head: 'Buy when', items: describe(strategy.entryLong) });
    if (showLong && strategy.exitLong.children.length) out.push({ head: 'Sell when', items: describe(strategy.exitLong) });
    if (showShort && strategy.entryShort.children.length) out.push({ head: 'Short when', items: describe(strategy.entryShort) });
    if (showShort && strategy.exitShort.children.length) out.push({ head: 'Cover when', items: describe(strategy.exitShort) });
    const risk: string[] = [];
    if (strategy.risk.stopLossPct != null) risk.push(`stop loss at ${strategy.risk.stopLossPct}%`);
    if (strategy.risk.takeProfitPct != null) risk.push(`take profit at ${strategy.risk.takeProfitPct}%`);
    if (strategy.risk.trailingStopPct != null) risk.push(`trailing stop ${strategy.risk.trailingStopPct}%`);
    if (strategy.risk.maxBarsInTrade != null) risk.push(`exit after ${strategy.risk.maxBarsInTrade} bars`);
    if (risk.length) out.push({ head: 'Always', items: risk });
    return out;
  }, [strategy]);

  if (lines.length === 0) return null;
  return (
    <div className="card">
      <div className="card-head"><h3 className="card-title">Rules in plain English</h3></div>
      {lines.map((l) => (
        <div key={l.head} style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: 0.5 }}>{l.head}</div>
          {l.items.map((it, i) => (
            <div key={i} className="num" style={{ fontSize: 12.5, color: 'var(--text-secondary)', whiteSpace: 'pre', overflowX: 'auto' }}>{it}</div>
          ))}
        </div>
      ))}
    </div>
  );
}
