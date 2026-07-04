// Strategy Graph Engine — a node DAG that compiles to the same per-bar signal
// interface the tree evaluator produces. Nodes: Source/Indicator (numbers),
// Compare/Logic/Filter/Action (booleans). This generalizes the linear tree:
// shared sub-expressions, NOT, and N-of-M become expressible.

import type {
  ComparisonOp, Condition, ConditionGroup, GraphEdge, GraphNode, Operand, Strategy, StrategyGraph,
} from './types';
import { SeriesCache, uid } from './strategy';
import type { EventBarsSince } from './events';

export interface Signals {
  entryLong(i: number): boolean;
  exitLong(i: number): boolean;
  entryShort(i: number): boolean;
  exitShort(i: number): boolean;
}

export function hasGraph(s: Strategy): boolean {
  return !!s.graph && s.graph.nodes.some((n) => n.kind === 'action');
}

/** Build the per-bar Signals interface from a compiled graph. */
export function compileGraphSignals(graph: StrategyGraph, cache: SeriesCache, params: Record<string, number>, eventBarsSince?: EventBarsSince): Signals {
  const eventActive = (type: string | undefined, i: number, within: number): boolean => {
    if (!type) return true;
    const arr = eventBarsSince?.[type];
    if (!arr) return false;
    return arr[i] <= Math.max(0, within);
  };
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  // inputs[nodeId] = edges arriving at nodeId
  const incoming = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to)!.push(e);
  }

  const inputsByPort = (id: string, port: string): GraphNode[] =>
    (incoming.get(id) ?? []).filter((e) => (e.toPort ?? 'in') === port).map((e) => nodeById.get(e.from)!).filter(Boolean);
  const allInputs = (id: string): GraphNode[] =>
    (incoming.get(id) ?? []).map((e) => nodeById.get(e.from)!).filter(Boolean);

  // memo per (nodeId, barShift) — barShift is 0 (current) or 1 (previous), for cross detection
  const evalNumber = (node: GraphNode, i: number): number => {
    if (i < 0) return Number.NaN;
    if (node.kind === 'source') {
      const s = node.source!;
      if (s.kind === 'const') return s.value ?? 0;
      if (s.kind === 'param') return params[s.paramKey ?? ''] ?? Number.NaN;
      if (s.kind === 'event') return eventActive(s.eventType, i, s.withinBars ?? 0) ? 1 : 0;
      const idx = i - (s.offset ?? 0);
      if (idx < 0) return Number.NaN;
      return cache.price(s.field ?? 'close', s.symbolRef)[idx];
    }
    if (node.kind === 'indicator') {
      const idx = i - (node.indicator!.offset ?? 0);
      if (idx < 0) return Number.NaN;
      return cache.indicator(node.indicator!, node.indicator!.symbolRef)[idx];
    }
    return Number.NaN;
  };

  const evalBool = (node: GraphNode, i: number): boolean => {
    switch (node.kind) {
      case 'compare': {
        const op = node.compare!.operator;
        const leftNode = inputsByPort(node.id, 'left')[0];
        const rightNode = inputsByPort(node.id, 'right')[0];
        if (!leftNode) return false;
        const l = evalNumber(leftNode, i);
        if (Number.isNaN(l)) return false;
        if (op === 'rising' || op === 'falling') {
          const bars = Math.max(1, Math.round(node.compare!.rightConst ?? 1));
          const prev = evalNumber(leftNode, i - bars);
          if (Number.isNaN(prev)) return false;
          return op === 'rising' ? l > prev : l < prev;
        }
        const r = rightNode ? evalNumber(rightNode, i) : (node.compare!.rightConst ?? 0);
        if (Number.isNaN(r)) return false;
        return applyCompare(op, l, r,
          () => (leftNode ? evalNumber(leftNode, i - 1) : Number.NaN),
          () => (rightNode ? evalNumber(rightNode, i - 1) : (node.compare!.rightConst ?? 0)));
      }
      case 'logic': {
        const op = node.logic!.op;
        const ins = allInputs(node.id);
        if (op === 'NOT') return ins.length ? !evalBool(ins[0], i) : false;
        if (ins.length === 0) return false;
        if (op === 'AND') return ins.every((n) => evalBool(n, i));
        if (op === 'OR') return ins.some((n) => evalBool(n, i));
        // NOF — at least n true
        const need = Math.max(1, Math.round(node.logic!.n ?? 1));
        let count = 0;
        for (const n of ins) if (evalBool(n, i)) count += 1;
        return count >= need;
      }
      case 'filter': {
        const ins = allInputs(node.id);
        const base = ins.length ? ins.every((n) => evalBool(n, i)) : true;
        if (!base) return false;
        const f = node.filter;
        if (f?.eventType) return eventActive(f.eventType, i, f.withinBars ?? 0);
        return true;
      }
      case 'action':
        return allInputs(node.id).every((n) => evalBool(n, i));
      default:
        return false;
    }
  };

  const actionsOf = (action: string): GraphNode[] =>
    graph.nodes.filter((n) => n.kind === 'action' && n.action?.action === action);

  const fire = (action: string, i: number): boolean => {
    const nodes = actionsOf(action);
    if (nodes.length === 0) return false;
    return nodes.some((n) => {
      const ins = allInputs(n.id);
      return ins.length > 0 && ins.every((inp) => evalBool(inp, i));
    });
  };

  return {
    entryLong: (i) => fire('enter_long', i),
    exitLong: (i) => fire('exit_long', i),
    entryShort: (i) => fire('enter_short', i),
    exitShort: (i) => fire('exit_short', i),
  };
}

function applyCompare(op: ComparisonOp, l: number, r: number, lPrev: () => number, rPrev: () => number): boolean {
  switch (op) {
    case 'greater_than': return l > r;
    case 'less_than': return l < r;
    case 'greater_or_equal': return l >= r;
    case 'less_or_equal': return l <= r;
    case 'crosses_above': {
      const lp = lPrev(); const rp = rPrev();
      if (Number.isNaN(lp) || Number.isNaN(rp)) return false;
      return lp <= rp && l > r;
    }
    case 'crosses_below': {
      const lp = lPrev(); const rp = rPrev();
      if (Number.isNaN(lp) || Number.isNaN(rp)) return false;
      return lp >= rp && l < r;
    }
    default: return false;
  }
}

// ---------- Tree ⇄ Graph conversion ----------

const COL = 230;
const ROW = 96;

/**
 * Convert a strategy's four condition trees into an equivalent graph for the
 * canvas. Runs when a tree strategy is first opened in graph mode; produces the
 * same signals (verified by the regression harness).
 */
export function treeToGraph(strategy: Strategy): StrategyGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  let rowCursor = 0;

  const addNode = (n: Omit<GraphNode, 'x' | 'y'> & { x?: number; y?: number }): GraphNode => {
    const node = { x: 0, y: 0, ...n } as GraphNode;
    nodes.push(node);
    return node;
  };
  const connect = (from: string, to: string, toPort?: string) => {
    edges.push({ id: uid(), from, to, toPort });
  };

  // operand → a source/indicator node, returns node id
  const operandNode = (op: Operand, depthX: number): string => {
    const y = rowCursor++ * ROW;
    if (op.type === 'indicator' && op.indicator) {
      const n = addNode({ id: uid(), kind: 'indicator', x: depthX, y, indicator: { ...op.indicator, offset: op.offset ?? 0 } });
      return n.id;
    }
    const src: GraphNode['source'] = op.type === 'price' ? { kind: 'price', field: op.field ?? 'close', offset: op.offset ?? 0 }
      : op.type === 'value' ? { kind: 'const', value: op.value ?? 0 }
      : op.type === 'param' ? { kind: 'param', paramKey: op.paramKey ?? '' }
      : { kind: 'price', field: 'close' };
    const n = addNode({ id: uid(), kind: 'source', x: depthX, y, source: src });
    return n.id;
  };

  const condNode = (c: Condition, depthX: number): string => {
    const leftId = operandNode(c.left, depthX);
    let rightId: string | null = null;
    let rightConst: number | undefined;
    if (c.operator === 'rising' || c.operator === 'falling') {
      rightConst = c.right.value ?? 3;
    } else {
      rightId = operandNode(c.right, depthX);
    }
    const cmp = addNode({ id: uid(), kind: 'compare', x: depthX + COL, y: rowCursor * ROW, compare: { operator: c.operator, rightConst } });
    connect(leftId, cmp.id, 'left');
    if (rightId) connect(rightId, cmp.id, 'right');
    return cmp.id;
  };

  const groupNode = (g: ConditionGroup, depthX: number): string | null => {
    if (g.children.length === 0) return null;
    const childIds: string[] = [];
    for (const ch of g.children) {
      const id = ch.kind === 'condition' ? condNode(ch, depthX) : groupNode(ch, depthX + COL);
      if (id) childIds.push(id);
    }
    if (childIds.length === 0) return null;
    if (childIds.length === 1 && g.logic === 'AND') return childIds[0];
    const logic = addNode({ id: uid(), kind: 'logic', x: depthX + COL * 2, y: rowCursor * ROW, logic: { op: g.logic } });
    for (const id of childIds) connect(id, logic.id);
    return logic.id;
  };

  type ActionKind = 'enter_long' | 'exit_long' | 'enter_short' | 'exit_short';
  const buildAction = (g: ConditionGroup, action: ActionKind) => {
    const rootId = groupNode(g, 0);
    if (!rootId) return;
    const act = addNode({ id: uid(), kind: 'action', x: COL * 4, y: rowCursor * ROW, action: { action } });
    connect(rootId, act.id);
    rowCursor += 1;
  };

  buildAction(strategy.entryLong, 'enter_long');
  buildAction(strategy.exitLong, 'exit_long');
  if (strategy.direction !== 'long') {
    buildAction(strategy.entryShort, 'enter_short');
    buildAction(strategy.exitShort, 'exit_short');
  }

  return { nodes, edges };
}

/** Basic validation for the canvas UI — surfaces disconnected/incomplete nodes. */
export function validateGraph(graph: StrategyGraph): string[] {
  const issues: string[] = [];
  const incoming = new Map<string, number>();
  for (const e of graph.edges) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  const actions = graph.nodes.filter((n) => n.kind === 'action');
  if (actions.length === 0) issues.push('No action node — add an Enter/Exit node so the strategy can trade.');
  for (const n of graph.nodes) {
    if (n.kind === 'compare' && (incoming.get(n.id) ?? 0) < 1) issues.push('A compare node has no inputs wired.');
    if (n.kind === 'action' && (incoming.get(n.id) ?? 0) < 1) issues.push(`The "${n.action?.action.replace('_', ' ')}" node has no condition wired into it.`);
    if (n.kind === 'logic' && (incoming.get(n.id) ?? 0) < 1) issues.push('A logic node has no inputs.');
  }
  return [...new Set(issues)];
}
