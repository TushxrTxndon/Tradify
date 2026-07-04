'use client';

import type {
  ComparisonOp, Condition, ConditionGroup, NumberOrParam, Operand, PriceField, StrategyParameter,
} from '@/lib/types';
import { OPERATOR_LABELS, defaultCondition, emptyGroup, uid } from '@/lib/strategy';
import { INDICATOR_DEFS, PRICE_FIELDS, indicatorDef } from './indicatorDefs';

// ---------- Small controls ----------

function NumOrParamInput({
  value, onChange, params, width = 64,
}: {
  value: NumberOrParam;
  onChange: (v: NumberOrParam) => void;
  params: StrategyParameter[];
  width?: number;
}) {
  const isParam = typeof value === 'string';
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      {params.length > 0 && (
        <select
          className="input compact"
          value={isParam ? (value as string).replace('$', '') : '__num'}
          onChange={(e) => {
            if (e.target.value === '__num') onChange(typeof value === 'string' ? 14 : value);
            else onChange(`$${e.target.value}`);
          }}
          title="Bind to a strategy parameter (used by the optimizer) or type a number"
        >
          <option value="__num">#</option>
          {params.map((p) => <option key={p.key} value={p.key}>{`{${p.key}}`}</option>)}
        </select>
      )}
      {!isParam && (
        <input
          className="input compact num" type="number" step="any" value={value as number}
          style={{ width }}
          onChange={(e) => onChange(e.target.value === '' ? 0 : +e.target.value)}
        />
      )}
    </span>
  );
}

function OperandEditor({
  operand, onChange, params, allowValue = true,
}: {
  operand: Operand;
  onChange: (o: Operand) => void;
  params: StrategyParameter[];
  allowValue?: boolean;
}) {
  const type = operand.type;
  return (
    <span className="operand-box">
      <select
        className="input compact"
        value={type}
        onChange={(e) => {
          const t = e.target.value as Operand['type'];
          if (t === 'price') onChange({ type: 'price', field: 'close', offset: 0 });
          else if (t === 'value') onChange({ type: 'value', value: 0 });
          else if (t === 'param') onChange({ type: 'param', paramKey: params[0]?.key ?? '' });
          else onChange({ type: 'indicator', indicator: { name: 'SMA', source: 'close', params: [20] }, offset: 0 });
        }}
      >
        <option value="price">Price</option>
        <option value="indicator">Indicator</option>
        {allowValue && <option value="value">Number</option>}
        {params.length > 0 && <option value="param">Parameter</option>}
      </select>

      {type === 'price' && (
        <select
          className="input compact"
          value={operand.field ?? 'close'}
          onChange={(e) => onChange({ ...operand, field: e.target.value as PriceField })}
        >
          {PRICE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      )}

      {type === 'value' && (
        <input
          className="input compact num" type="number" step="any"
          value={operand.value ?? 0}
          style={{ width: 84 }}
          onChange={(e) => onChange({ ...operand, value: e.target.value === '' ? 0 : +e.target.value })}
        />
      )}

      {type === 'param' && (
        <select
          className="input compact"
          value={operand.paramKey ?? ''}
          onChange={(e) => onChange({ ...operand, paramKey: e.target.value })}
        >
          {params.map((p) => <option key={p.key} value={p.key}>{p.label} {`{${p.key}}`}</option>)}
        </select>
      )}

      {type === 'indicator' && operand.indicator && (
        <>
          <select
            className="input compact"
            value={operand.indicator.name}
            onChange={(e) => {
              const def = indicatorDef(e.target.value as never);
              onChange({
                ...operand,
                indicator: { name: def.name, source: operand.indicator!.source, params: def.params.map((p) => p.default) },
              });
            }}
          >
            {['Trend', 'Momentum', 'Volatility', 'Channels', 'Volume', 'Crypto'].map((g) => (
              <optgroup key={g} label={g}>
                {INDICATOR_DEFS.filter((d) => d.group === g).map((d) => (
                  <option key={d.name} value={d.name}>{d.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
          {indicatorDef(operand.indicator.name).params.map((pd, pi) => (
            <span key={pd.name} title={pd.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <span className="hint" style={{ fontSize: 11 }}>{pd.name}</span>
              <NumOrParamInput
                value={operand.indicator!.params[pi] ?? pd.default}
                params={params}
                width={58}
                onChange={(v) => {
                  const ps = [...operand.indicator!.params];
                  ps[pi] = v;
                  onChange({ ...operand, indicator: { ...operand.indicator!, params: ps } });
                }}
              />
            </span>
          ))}
          {indicatorDef(operand.indicator.name).usesSource && (
            <span title="Price series fed into the indicator" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <span className="hint" style={{ fontSize: 11 }}>of</span>
              <select
                className="input compact"
                value={operand.indicator.source}
                onChange={(e) => onChange({ ...operand, indicator: { ...operand.indicator!, source: e.target.value as PriceField } })}
              >
                {PRICE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </span>
          )}
        </>
      )}

      {(type === 'price' || type === 'indicator') && (
        <span title="How many bars back to read (0 = current bar)" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <span className="hint" style={{ fontSize: 11 }}>bars ago</span>
          <input
            className="input compact num" type="number" min={0} max={500}
            value={operand.offset ?? 0}
            style={{ width: 52 }}
            onChange={(e) => onChange({ ...operand, offset: Math.max(0, Math.round(+e.target.value || 0)) })}
          />
        </span>
      )}
    </span>
  );
}

// ---------- Condition row ----------

const OPERATORS: ComparisonOp[] = [
  'crosses_above', 'crosses_below', 'greater_than', 'less_than', 'greater_or_equal', 'less_or_equal', 'rising', 'falling',
];

function ConditionRow({
  cond, onChange, onDelete, params,
}: {
  cond: Condition;
  onChange: (c: Condition) => void;
  onDelete: () => void;
  params: StrategyParameter[];
}) {
  const isBars = cond.operator === 'rising' || cond.operator === 'falling';
  return (
    <div className="cond-row">
      <OperandEditor operand={cond.left} onChange={(left) => onChange({ ...cond, left })} params={params} allowValue={false} />
      <select
        className="input compact"
        style={{ fontWeight: 600 }}
        value={cond.operator}
        onChange={(e) => {
          const operator = e.target.value as ComparisonOp;
          let right = cond.right;
          if ((operator === 'rising' || operator === 'falling') && right.type !== 'value') {
            right = { type: 'value', value: 3 };
          }
          onChange({ ...cond, operator, right });
        }}
      >
        {OPERATORS.map((op) => <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>)}
      </select>
      {isBars ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <input
            className="input compact num" type="number" min={1}
            value={cond.right.value ?? 3}
            style={{ width: 56 }}
            onChange={(e) => onChange({ ...cond, right: { type: 'value', value: Math.max(1, Math.round(+e.target.value || 1)) } })}
          />
          <span className="hint">bars</span>
        </span>
      ) : (
        <OperandEditor operand={cond.right} onChange={(right) => onChange({ ...cond, right })} params={params} />
      )}
      <button className="btn ghost sm" style={{ marginLeft: 'auto', color: 'var(--down)' }} onClick={onDelete} title="Remove condition">✕</button>
    </div>
  );
}

// ---------- Group editor (recursive) ----------

export default function GroupEditor({
  group, onChange, params, depth = 0, emptyHint,
}: {
  group: ConditionGroup;
  onChange: (g: ConditionGroup) => void;
  params: StrategyParameter[];
  depth?: number;
  emptyHint?: string;
}) {
  const setChild = (i: number, child: Condition | ConditionGroup) => {
    const children = [...group.children];
    children[i] = child;
    onChange({ ...group, children });
  };
  const removeChild = (i: number) => {
    onChange({ ...group, children: group.children.filter((_, j) => j !== i) });
  };

  return (
    <div className="cond-group">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          className="logic-pill"
          onClick={() => onChange({ ...group, logic: group.logic === 'AND' ? 'OR' : 'AND' })}
          title="Toggle: ALL conditions must match (AND) vs ANY may match (OR)"
        >
          {group.logic === 'AND' ? 'ALL of (AND)' : 'ANY of (OR)'}
        </button>
        <button className="btn ghost sm" onClick={() => onChange({ ...group, children: [...group.children, defaultCondition()] })}>
          + condition
        </button>
        {depth < 2 && (
          <button className="btn ghost sm" onClick={() => onChange({ ...group, children: [...group.children, { ...emptyGroup(), children: [defaultCondition()] }] })}>
            + nested group
          </button>
        )}
      </div>
      <div className="cond-list">
        {group.children.length === 0 && (
          <div className="hint" style={{ padding: '6px 2px' }}>
            {emptyHint ?? 'No conditions — this rule never triggers. Add a condition.'}
          </div>
        )}
        {group.children.map((child, i) => (
          <div key={child.id}>
            {i > 0 && (
              <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: 0.6, margin: '2px 0 4px 4px' }}>
                {group.logic}
              </div>
            )}
            {child.kind === 'condition' ? (
              <ConditionRow
                cond={child}
                params={params}
                onChange={(c) => setChild(i, c)}
                onDelete={() => removeChild(i)}
              />
            ) : (
              <div style={{ position: 'relative' }}>
                <GroupEditor group={child} onChange={(g) => setChild(i, g)} params={params} depth={depth + 1} />
                <button
                  className="btn ghost sm"
                  style={{ position: 'absolute', top: 8, right: 8, color: 'var(--down)' }}
                  onClick={() => removeChild(i)}
                  title="Remove group"
                >
                  ✕
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export { uid };
