'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position,
  useNodesState, useEdgesState, addEdge, type Node, type Edge, type Connection, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { AssetReference, GraphNode, StrategyGraph, StrategyParameter } from '@/lib/types';
import { uid } from '@/lib/strategy';
import { INDICATOR_DEFS, PRICE_FIELDS, indicatorDef } from './indicatorDefs';
import { OPERATOR_LABELS } from '@/lib/strategy';
import { EVENT_TYPE_LABELS } from '@/lib/events-calendar';
import type { EventType } from '@/lib/types';

// ---------- Model ⇄ ReactFlow conversion ----------

interface NodeData extends Record<string, unknown> {
  cfg: GraphNode;
  params: StrategyParameter[];
  references: AssetReference[];
  update: (id: string, patch: Partial<GraphNode>) => void;
  remove: (id: string) => void;
}

function toRF(graph: StrategyGraph, params: StrategyParameter[], references: AssetReference[], update: NodeData['update'], remove: NodeData['remove']): { nodes: Node<NodeData>[]; edges: Edge[] } {
  const nodes = graph.nodes.map((n) => ({
    id: n.id,
    type: n.kind,
    position: { x: n.x, y: n.y },
    data: { cfg: n, params, references, update, remove },
  }));
  const edges = graph.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    targetHandle: e.toPort ?? 'in',
    style: { stroke: '#5598e7', strokeWidth: 2 },
  }));
  return { nodes, edges };
}

const OPERATORS = ['crosses_above', 'crosses_below', 'greater_than', 'less_than', 'greater_or_equal', 'less_or_equal', 'rising', 'falling'] as const;

// ---------- Node shell ----------

function Shell({ id, title, color, remove, children, inputs = [], output = true }: {
  id: string; title: string; color: string; remove: (id: string) => void;
  children: React.ReactNode; inputs?: { port: string; label: string; top: number }[]; output?: boolean;
}) {
  return (
    <div style={{ background: 'var(--surface-2)', border: `1px solid ${color}`, borderRadius: 8, minWidth: 180, fontSize: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 8px', background: color, borderRadius: '7px 7px 0 0', color: '#fff', fontWeight: 600, fontSize: 11.5 }}>
        <span>{title}</span>
        <span onClick={() => remove(id)} style={{ cursor: 'pointer', opacity: 0.85 }} title="Delete node" className="nodrag">✕</span>
      </div>
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }} className="nodrag nowheel">{children}</div>
      {inputs.map((inp) => (
        <Handle key={inp.port} type="target" position={Position.Left} id={inp.port} style={{ top: inp.top, background: color, width: 9, height: 9 }} />
      ))}
      {output && <Handle type="source" position={Position.Right} style={{ background: color, width: 9, height: 9 }} />}
    </div>
  );
}

const sel = { className: 'input compact', style: { width: '100%' } } as const;

function SymbolRefPicker({ references, value, onChange }: { references: AssetReference[]; value?: string; onChange: (v: string | undefined) => void }) {
  if (references.length === 0) return null;
  return (
    <select {...sel} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} title="Which asset this reads from">
      <option value="">This asset</option>
      {references.map((r) => <option key={r.alias} value={r.alias}>{r.alias}</option>)}
    </select>
  );
}

// ---------- Concrete nodes ----------

function SourceNode({ id, data }: NodeProps<Node<NodeData>>) {
  const s = data.cfg.source ?? { kind: 'price' as const, field: 'close' as const };
  const up = (patch: Partial<NonNullable<GraphNode['source']>>) => data.update(id, { source: { ...s, ...patch } });
  return (
    <Shell id={id} title="Source" color="#199e70" remove={data.remove} inputs={[]}>
      <select {...sel} value={s.kind} onChange={(e) => up({ kind: e.target.value as 'price' | 'const' | 'param' })}>
        <option value="price">Price</option>
        <option value="const">Number</option>
        {data.params.length > 0 && <option value="param">Parameter</option>}
      </select>
      {s.kind === 'price' && (
        <select {...sel} value={s.field ?? 'close'} onChange={(e) => up({ field: e.target.value as never })}>
          {PRICE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      )}
      {s.kind === 'const' && (
        <input className="input compact num" type="number" step="any" value={s.value ?? 0} onChange={(e) => up({ value: +e.target.value || 0 })} />
      )}
      {s.kind === 'param' && (
        <select {...sel} value={s.paramKey ?? ''} onChange={(e) => up({ paramKey: e.target.value })}>
          {data.params.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      )}
      {s.kind === 'price' && (
        <>
          <SymbolRefPicker references={data.references} value={s.symbolRef} onChange={(v) => up({ symbolRef: v })} />
          <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>bars ago
            <input className="input compact num" type="number" min={0} style={{ width: 50 }} value={s.offset ?? 0} onChange={(e) => up({ offset: Math.max(0, Math.round(+e.target.value || 0)) })} />
          </label>
        </>
      )}
    </Shell>
  );
}

function IndicatorNode({ id, data }: NodeProps<Node<NodeData>>) {
  const spec = data.cfg.indicator ?? { name: 'SMA' as const, source: 'close' as const, params: [20] };
  const def = indicatorDef(spec.name);
  const up = (patch: Partial<NonNullable<GraphNode['indicator']>>) => data.update(id, { indicator: { ...spec, ...patch } });
  return (
    <Shell id={id} title="Indicator" color="#3987e5" remove={data.remove} inputs={[]}>
      <select {...sel} value={spec.name} onChange={(e) => { const d = indicatorDef(e.target.value as never); up({ name: d.name, params: d.params.map((p) => p.default) }); }}>
        {['Trend', 'Momentum', 'Volatility', 'Channels', 'Volume', 'Crypto'].map((g) => (
          <optgroup key={g} label={g}>
            {INDICATOR_DEFS.filter((d) => d.group === g).map((d) => <option key={d.name} value={d.name}>{d.label}</option>)}
          </optgroup>
        ))}
      </select>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {def.params.map((pd, pi) => (
          <input key={pd.name} className="input compact num" title={pd.name} type="number" step="any" style={{ width: 56 }}
            value={typeof spec.params[pi] === 'number' ? (spec.params[pi] as number) : pd.default}
            onChange={(e) => { const ps = [...spec.params]; ps[pi] = +e.target.value || 0; up({ params: ps }); }} />
        ))}
      </div>
      {def.usesSource && (
        <select {...sel} value={spec.source} onChange={(e) => up({ source: e.target.value as never })}>
          {PRICE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      )}
      <SymbolRefPicker references={data.references} value={spec.symbolRef} onChange={(v) => up({ symbolRef: v })} />
      <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>bars ago
        <input className="input compact num" type="number" min={0} style={{ width: 50 }} value={spec.offset ?? 0} onChange={(e) => up({ offset: Math.max(0, Math.round(+e.target.value || 0)) })} />
      </label>
    </Shell>
  );
}

function CompareNode({ id, data }: NodeProps<Node<NodeData>>) {
  const c = data.cfg.compare ?? { operator: 'crosses_above' as const };
  const isBars = c.operator === 'rising' || c.operator === 'falling';
  return (
    <Shell id={id} title="Compare" color="#9085e9" remove={data.remove}
      inputs={isBars ? [{ port: 'left', label: 'in', top: 42 }] : [{ port: 'left', label: 'left', top: 40 }, { port: 'right', label: 'right', top: 66 }]}>
      <div className="hint" style={{ fontSize: 10 }}>◀ left{!isBars && ' / right'}</div>
      <select {...sel} value={c.operator} onChange={(e) => data.update(id, { compare: { ...c, operator: e.target.value as never } })}>
        {OPERATORS.map((op) => <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>)}
      </select>
      {isBars && (
        <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>over N bars
          <input className="input compact num" type="number" min={1} style={{ width: 50 }} value={c.rightConst ?? 3} onChange={(e) => data.update(id, { compare: { ...c, rightConst: Math.max(1, Math.round(+e.target.value || 1)) } })} />
        </label>
      )}
      {!isBars && (
        <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }} title="Used when the right port is not wired">right =
          <input className="input compact num" type="number" step="any" style={{ width: 60 }} value={c.rightConst ?? 0} onChange={(e) => data.update(id, { compare: { ...c, rightConst: +e.target.value || 0 } })} />
        </label>
      )}
    </Shell>
  );
}

function LogicNode({ id, data }: NodeProps<Node<NodeData>>) {
  const l = data.cfg.logic ?? { op: 'AND' as const };
  return (
    <Shell id={id} title="Logic" color="#c98500" remove={data.remove} inputs={[{ port: 'in', label: 'in', top: 42 }]}>
      <select {...sel} value={l.op} onChange={(e) => data.update(id, { logic: { ...l, op: e.target.value as never } })}>
        <option value="AND">ALL (AND)</option>
        <option value="OR">ANY (OR)</option>
        <option value="NOT">NOT</option>
        <option value="NOF">N-of-M</option>
      </select>
      {l.op === 'NOF' && (
        <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>at least
          <input className="input compact num" type="number" min={1} style={{ width: 46 }} value={l.n ?? 1} onChange={(e) => data.update(id, { logic: { ...l, n: Math.max(1, Math.round(+e.target.value || 1)) } })} />
        </label>
      )}
    </Shell>
  );
}

function ActionNode({ id, data }: NodeProps<Node<NodeData>>) {
  const a = data.cfg.action ?? { action: 'enter_long' as const };
  return (
    <Shell id={id} title="Action" color="#e66767" remove={data.remove} inputs={[{ port: 'in', label: 'in', top: 42 }]} output={false}>
      <select {...sel} value={a.action} onChange={(e) => data.update(id, { action: { ...a, action: e.target.value as never } })}>
        <option value="enter_long">Enter long</option>
        <option value="exit_long">Exit long</option>
        <option value="enter_short">Enter short</option>
        <option value="exit_short">Exit short</option>
      </select>
    </Shell>
  );
}

function FilterNode({ id, data }: NodeProps<Node<NodeData>>) {
  const f = data.cfg.filter ?? { eventType: 'FOMC' as EventType, withinBars: 5 };
  const up = (patch: Partial<NonNullable<GraphNode['filter']>>) => data.update(id, { filter: { ...f, ...patch } });
  return (
    <Shell id={id} title="Event filter" color="#d95926" remove={data.remove} inputs={[{ port: 'in', label: 'in', top: 42 }]}>
      <select {...sel} value={f.eventType ?? 'FOMC'} onChange={(e) => up({ eventType: e.target.value as EventType })}>
        {(Object.keys(EVENT_TYPE_LABELS) as EventType[]).map((t) => <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>)}
      </select>
      <label className="hint" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>within
        <input className="input compact num" type="number" min={0} style={{ width: 50 }} value={f.withinBars ?? 5} onChange={(e) => up({ withinBars: Math.max(0, Math.round(+e.target.value || 0)) })} /> bars
      </label>
    </Shell>
  );
}

const nodeTypes = { source: SourceNode, indicator: IndicatorNode, compare: CompareNode, logic: LogicNode, action: ActionNode, filter: FilterNode };

// ---------- Canvas ----------

function CanvasInner({ graph, params, references, onChange }: { graph: StrategyGraph; params: StrategyParameter[]; references: AssetReference[]; onChange: (g: StrategyGraph) => void }) {
  const graphRef = useRef(graph);
  graphRef.current = graph;

  const update = useCallback((nodeId: string, patch: Partial<GraphNode>) => {
    const g = graphRef.current;
    onChange({ ...g, nodes: g.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)) });
  }, [onChange]);

  const remove = useCallback((nodeId: string) => {
    const g = graphRef.current;
    onChange({ nodes: g.nodes.filter((n) => n.id !== nodeId), edges: g.edges.filter((e) => e.from !== nodeId && e.to !== nodeId) });
  }, [onChange]);

  const rf = useMemo(() => toRF(graph, params, references, update, remove), [graph, params, references, update, remove]);
  const [nodes, setNodes, onNodesChange] = useNodesState(rf.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(rf.edges);

  // Re-sync when the graph identity changes (external edits, node add/remove).
  useEffect(() => { setNodes(rf.nodes); setEdges(rf.edges); }, [rf.nodes, rf.edges, setNodes, setEdges]);

  const onConnect = useCallback((c: Connection) => {
    const g = graphRef.current;
    // prevent duplicate identical edges
    const exists = g.edges.some((e) => e.from === c.source && e.to === c.target && (e.toPort ?? 'in') === (c.targetHandle ?? 'in'));
    if (exists || !c.source || !c.target) return;
    onChange({ ...g, edges: [...g.edges, { id: uid(), from: c.source, to: c.target, toPort: c.targetHandle ?? 'in' }] });
  }, [onChange]);

  // Persist node drags back to the model (position only) on drag stop.
  const onNodeDragStop = useCallback((_: unknown, node: Node) => {
    const g = graphRef.current;
    onChange({ ...g, nodes: g.nodes.map((n) => (n.id === node.id ? { ...n, x: node.position.x, y: node.position.y } : n)) });
  }, [onChange]);

  const onEdgesDelete = useCallback((deleted: Edge[]) => {
    const g = graphRef.current;
    const ids = new Set(deleted.map((e) => e.id));
    onChange({ ...g, edges: g.edges.filter((e) => !ids.has(e.id)) });
  }, [onChange]);

  const addNode = (kind: GraphNode['kind']) => {
    const g = graphRef.current;
    const base: GraphNode = { id: uid(), kind, x: 40 + Math.random() * 80, y: 40 + Math.random() * 80 };
    if (kind === 'source') base.source = { kind: 'price', field: 'close' };
    if (kind === 'indicator') base.indicator = { name: 'SMA', source: 'close', params: [20] };
    if (kind === 'compare') base.compare = { operator: 'crosses_above' };
    if (kind === 'logic') base.logic = { op: 'AND' };
    if (kind === 'filter') base.filter = { eventType: 'FOMC', withinBars: 5 };
    if (kind === 'action') base.action = { action: 'enter_long' };
    onChange({ ...g, nodes: [...g.nodes, base] });
  };

  return (
    <div style={{ height: 560, border: '1px solid var(--border)', borderRadius: 8, position: 'relative', background: 'var(--surface-1)' }}>
      <div style={{ position: 'absolute', zIndex: 5, top: 10, left: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(['source', 'indicator', 'compare', 'logic', 'filter', 'action'] as const).map((k) => (
          <button key={k} className="btn sm" onClick={() => addNode(k)}>+ {k === 'filter' ? 'event' : k}</button>
        ))}
      </div>
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
        onConnect={onConnect} onNodeDragStop={onNodeDragStop} onEdgesDelete={onEdgesDelete}
        fitView proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ style: { stroke: '#5598e7', strokeWidth: 2 } }}
      >
        <Background color="#2c2c2a" gap={18} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export default function GraphCanvas(props: { graph: StrategyGraph; params: StrategyParameter[]; references: AssetReference[]; onChange: (g: StrategyGraph) => void }) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
