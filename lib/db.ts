import Dexie, { type EntityTable } from 'dexie';
import type { BacktestResult, Dataset, MarketEvent, OptimizationResult, Strategy } from './types';

export interface StoredBars {
  datasetId: number;
  time: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}

const db = new Dexie('QuantForgeDB') as Dexie & {
  datasets: EntityTable<Dataset, 'id'>;
  bars: EntityTable<StoredBars, 'datasetId'>;
  strategies: EntityTable<Strategy, 'id'>;
  backtests: EntityTable<BacktestResult, 'id'>;
  optimizations: EntityTable<OptimizationResult, 'id'>;
  events: EntityTable<MarketEvent, 'id'>;
};

db.version(1).stores({
  datasets: '++id, name, symbol',
  bars: 'datasetId',
  strategies: '++id, name, updatedAt',
  backtests: '++id, strategyId, datasetId, createdAt',
  optimizations: '++id, strategyId, createdAt',
});

// v2: crypto asset metadata + events table for the event engine.
db.version(2).stores({
  datasets: '++id, name, symbol, assetType',
  events: '++id, time, type',
}).upgrade(async (tx) => {
  await tx.table('datasets').toCollection().modify((d: Dataset) => {
    if (d.assetType === undefined) d.assetType = 'other';
    if (d.source === undefined) d.source = 'csv';
  });
});

export { db };

export async function saveDataset(
  meta: Omit<Dataset, 'id'>,
  bars: Omit<StoredBars, 'datasetId'>
): Promise<number> {
  return db.transaction('rw', db.datasets, db.bars, async () => {
    const id = (await db.datasets.add(meta as Dataset)) as number;
    await db.bars.add({ ...bars, datasetId: id });
    return id;
  });
}

export async function deleteDataset(id: number): Promise<void> {
  await db.transaction('rw', db.datasets, db.bars, async () => {
    await db.datasets.delete(id);
    await db.bars.delete(id);
  });
}

export async function loadBars(datasetId: number): Promise<StoredBars | undefined> {
  return db.bars.get(datasetId);
}

export interface FloatBars {
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

/** Convert stored number[] columns to Float64Arrays for the engine (faster indexing, transferable to workers). */
export function toFloatBars(b: { time: number[]; open: number[]; high: number[]; low: number[]; close: number[]; volume: number[] }): FloatBars {
  return {
    time: Float64Array.from(b.time),
    open: Float64Array.from(b.open),
    high: Float64Array.from(b.high),
    low: Float64Array.from(b.low),
    close: Float64Array.from(b.close),
    volume: Float64Array.from(b.volume),
  };
}

export async function loadFloatBars(datasetId: number): Promise<FloatBars | undefined> {
  const b = await db.bars.get(datasetId);
  return b ? toFloatBars(b) : undefined;
}
