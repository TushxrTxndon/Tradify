'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, deleteDataset, loadBars, saveDataset, type StoredBars } from '@/lib/db';
import { generateSampleData, parseEventsCsv, parseOhlcvCsv } from '@/lib/csv';
import { bundledCalendar } from '@/lib/events-calendar';
import { COMMON_PAIRS, INTERVALS, fetchBinanceFunding, fetchOHLCV, type ExchangeId, type IntervalLabel } from '@/lib/exchange';
import PriceChart from '@/components/charts/PriceChart';
import { fmtDate } from '@/components/charts/chartUtils';

export default function DataPage() {
  const datasets = useLiveQuery(() => db.datasets.orderBy('id').reverse().toArray(), []);
  const [drag, setDrag] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [importName, setImportName] = useState('');
  const [importTf, setImportTf] = useState('1D');
  const [pendingCsv, setPendingCsv] = useState<{ fileName: string; bars: Omit<StoredBars, 'datasetId'>; skipped: number } | null>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [previewBars, setPreviewBars] = useState<StoredBars | null>(null);

  // sample generator form
  const [genSymbol, setGenSymbol] = useState('DEMO');
  const [genYears, setGenYears] = useState(10);
  const [genTf, setGenTf] = useState<'daily' | 'hourly'>('daily');
  const [genSeed, setGenSeed] = useState(42);

  // exchange fetch form
  const [exchange, setExchange] = useState<ExchangeId>('binance');
  const [exSymbol, setExSymbol] = useState('BTCUSDT');
  const [exInterval, setExInterval] = useState<IntervalLabel>('1h');
  const [exYears, setExYears] = useState(2);
  const [fetching, setFetching] = useState(false);
  const [fetchProgress, setFetchProgress] = useState<{ done: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    if (previewId === null) { setPreviewBars(null); return; }
    loadBars(previewId).then((b) => { if (live) setPreviewBars(b ?? null); });
    return () => { live = false; };
  }, [previewId]);

  const handleFile = useCallback(async (file: File) => {
    setStatus(null);
    const text = await file.text();
    const parsed = parseOhlcvCsv(text);
    if (parsed.errors.length > 0 || parsed.bars.time.length === 0) {
      setStatus({ kind: 'err', text: parsed.errors[0] ?? 'No rows parsed.' });
      setPendingCsv(null);
      return;
    }
    setPendingCsv({ fileName: file.name, bars: parsed.bars, skipped: parsed.skipped });
    setImportName(file.name.replace(/\.[^.]+$/, ''));
  }, []);

  const confirmImport = async () => {
    if (!pendingCsv) return;
    const b = pendingCsv.bars;
    const id = await saveDataset(
      {
        name: importName || pendingCsv.fileName,
        symbol: importName || pendingCsv.fileName,
        timeframe: importTf,
        createdAt: Date.now(),
        barCount: b.time.length,
        firstBar: b.time[0],
        lastBar: b.time[b.time.length - 1],
        assetType: 'other',
        source: 'csv',
      },
      b
    );
    setStatus({ kind: 'ok', text: `Imported ${b.time.length.toLocaleString()} bars${pendingCsv.skipped ? ` (${pendingCsv.skipped} rows skipped)` : ''}.` });
    setPendingCsv(null);
    setPreviewId(id);
  };

  const fetchFromExchange = async () => {
    setStatus(null);
    setFetching(true);
    setFetchProgress({ done: 0, total: 1 });
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const endTime = Date.now();
      const startTime = endTime - exYears * 365.25 * 24 * 3600 * 1000;
      const { bars } = await fetchOHLCV({
        exchange, symbol: exSymbol, interval: exInterval, startTime, endTime,
        onProgress: (done, total) => setFetchProgress({ done, total }),
        signal: ctrl.signal,
      });
      // Best-effort funding rate (Binance perps only); ignored on failure.
      const avgFundingPct8h = exchange === 'binance'
        ? await fetchBinanceFunding(exSymbol, startTime, endTime, ctrl.signal)
        : undefined;
      const id = await saveDataset(
        {
          name: `${exSymbol} ${exInterval} · ${exchange}`,
          symbol: exSymbol,
          timeframe: exInterval.toUpperCase(),
          createdAt: Date.now(),
          barCount: bars.time.length,
          firstBar: bars.time[0],
          lastBar: bars.time[bars.time.length - 1],
          assetType: 'crypto',
          source: exchange,
          avgFundingPct8h,
        },
        bars
      );
      setStatus({ kind: 'ok', text: `Downloaded ${bars.time.length.toLocaleString()} ${exSymbol} bars from ${exchange}${avgFundingPct8h !== undefined ? ` · avg funding ${avgFundingPct8h.toFixed(4)}%/8h` : ''}.` });
      setPreviewId(id);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setStatus({ kind: 'err', text: 'Download cancelled.' });
      else setStatus({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setFetching(false);
      setFetchProgress(null);
      abortRef.current = null;
    }
  };

  const generate = async () => {
    const bars = generateSampleData({ symbol: genSymbol, years: genYears, timeframe: genTf, startPrice: 100, seed: genSeed });
    const id = await saveDataset(
      {
        name: `${genSymbol} (sample ${genYears}y ${genTf})`,
        symbol: genSymbol,
        timeframe: genTf === 'daily' ? '1D' : '1H',
        createdAt: Date.now(),
        barCount: bars.time.length,
        firstBar: bars.time[0],
        lastBar: bars.time[bars.time.length - 1],
        assetType: 'other',
        source: 'sample',
      },
      bars
    );
    setStatus({ kind: 'ok', text: `Generated ${bars.time.length.toLocaleString()} bars of sample data.` });
    setPreviewId(id);
  };

  const previewMeta = useMemo(
    () => datasets?.find((d) => d.id === previewId) ?? null,
    [datasets, previewId]
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Market Data</h1>
          <div className="page-sub">Download crypto history from an exchange, import a CSV, or generate sample data. Everything is stored in this browser, on this machine — offline after import.</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16, borderColor: 'rgba(57,135,229,0.35)' }}>
        <div className="card-head">
          <h3 className="card-title">⭑ Download from exchange</h3>
          <span className="hint">Public data · no API key · Binance &amp; Bybit</span>
        </div>
        <div className="form-row">
          <div>
            <label className="field">Exchange</label>
            <select className="input" value={exchange} onChange={(e) => setExchange(e.target.value as ExchangeId)} disabled={fetching}>
              <option value="binance">Binance</option>
              <option value="bybit">Bybit</option>
            </select>
          </div>
          <div>
            <label className="field">Symbol</label>
            <input className="input" list="common-pairs" value={exSymbol} onChange={(e) => setExSymbol(e.target.value.toUpperCase())} style={{ width: 130 }} disabled={fetching} />
            <datalist id="common-pairs">{COMMON_PAIRS.map((p) => <option key={p} value={p} />)}</datalist>
          </div>
          <div>
            <label className="field">Interval</label>
            <select className="input" value={exInterval} onChange={(e) => setExInterval(e.target.value as IntervalLabel)} disabled={fetching}>
              {INTERVALS.map((i) => <option key={i} value={i}>{i}</option>)}
            </select>
          </div>
          <div>
            <label className="field">History (years)</label>
            <input className="input num" type="number" min={0.1} max={12} step={0.5} value={exYears} onChange={(e) => setExYears(Math.max(0.1, Math.min(12, +e.target.value || 1)))} style={{ width: 90 }} disabled={fetching} />
          </div>
          {!fetching ? (
            <button className="btn primary" onClick={fetchFromExchange} style={{ minWidth: 120 }}>↓ Download</button>
          ) : (
            <button className="btn danger" onClick={() => abortRef.current?.abort()}>Cancel</button>
          )}
        </div>
        <div className="quick-pairs" style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
          {COMMON_PAIRS.slice(0, 8).map((p) => (
            <button key={p} className="btn sm ghost" disabled={fetching} onClick={() => setExSymbol(p)} style={exSymbol === p ? { color: 'var(--accent)', borderColor: 'rgba(57,135,229,0.5)' } : undefined}>{p}</button>
          ))}
        </div>
        {fetching && fetchProgress && (
          <div style={{ marginTop: 12 }}>
            <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, (fetchProgress.done / Math.max(1, fetchProgress.total)) * 100)}%` }} /></div>
            <div className="hint num" style={{ marginTop: 5 }}>{fetchProgress.done.toLocaleString()} bars fetched…</div>
          </div>
        )}
        <p className="hint" style={{ marginTop: 10 }}>
          High-resolution intervals over long ranges pull a lot of data (1h × 2y ≈ 17,500 bars). Binance also fetches average funding rate to prefill perp costs. Requests go directly to the exchange from your browser.
        </p>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head"><h3 className="card-title">Import CSV</h3></div>
          <div
            className={`dropzone${drag ? ' drag' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault(); setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            onClick={() => document.getElementById('csv-input')?.click()}
          >
            <div style={{ fontSize: 26, marginBottom: 6 }}>⛁</div>
            <div><strong>Drop a CSV file here</strong> or click to browse</div>
            <div className="hint" style={{ marginTop: 6 }}>
              Needs columns: date/time, open, high, low, close — volume optional.<br />
              Column order and naming are flexible; dates can be ISO or unix timestamps.
            </div>
            <input
              id="csv-input" type="file" accept=".csv,.txt" style={{ display: 'none' }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ''; }}
            />
          </div>

          {pendingCsv && (
            <div style={{ marginTop: 14 }}>
              <div className="hint" style={{ marginBottom: 8 }}>
                Parsed <strong style={{ color: 'var(--text-primary)' }}>{pendingCsv.bars.time.length.toLocaleString()}</strong> bars
                {' '}from {fmtDate(pendingCsv.bars.time[0])} to {fmtDate(pendingCsv.bars.time[pendingCsv.bars.time.length - 1])}
                {pendingCsv.skipped > 0 && <> · {pendingCsv.skipped} rows skipped</>}
              </div>
              <div className="form-row">
                <div style={{ flex: 1 }}>
                  <label className="field">Dataset name</label>
                  <input className="input" value={importName} onChange={(e) => setImportName(e.target.value)} />
                </div>
                <div>
                  <label className="field">Timeframe label</label>
                  <select className="input" value={importTf} onChange={(e) => setImportTf(e.target.value)}>
                    {['1m', '5m', '15m', '30m', '1H', '4H', '1D', '1W'].map((tf) => <option key={tf}>{tf}</option>)}
                  </select>
                </div>
                <button className="btn primary" onClick={confirmImport}>Import</button>
                <button className="btn ghost" onClick={() => setPendingCsv(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h3 className="card-title">Generate sample data</h3></div>
          <p className="hint" style={{ marginBottom: 12 }}>
            A regime-switching synthetic market (bull / bear / sideways phases) — useful for trying the platform before importing real history. Same seed always produces the same series.
          </p>
          <div className="form-row">
            <div>
              <label className="field">Symbol</label>
              <input className="input" value={genSymbol} onChange={(e) => setGenSymbol(e.target.value.toUpperCase())} style={{ width: 100 }} />
            </div>
            <div>
              <label className="field">Years</label>
              <input className="input" type="number" min={1} max={30} value={genYears} onChange={(e) => setGenYears(Math.max(1, Math.min(30, +e.target.value || 1)))} style={{ width: 80 }} />
            </div>
            <div>
              <label className="field">Timeframe</label>
              <select className="input" value={genTf} onChange={(e) => setGenTf(e.target.value as 'daily' | 'hourly')}>
                <option value="daily">Daily</option>
                <option value="hourly">Hourly</option>
              </select>
            </div>
            <div>
              <label className="field">Seed</label>
              <input className="input" type="number" value={genSeed} onChange={(e) => setGenSeed(+e.target.value || 0)} style={{ width: 90 }} />
            </div>
            <button className="btn primary" onClick={generate}>Generate</button>
          </div>
        </div>
      </div>

      {status && (
        <div className="card" style={{ marginTop: 16, borderColor: status.kind === 'ok' ? 'rgba(12,163,12,0.4)' : 'rgba(208,59,59,0.4)' }}>
          <span style={{ color: status.kind === 'ok' ? 'var(--up)' : 'var(--down)' }}>{status.text}</span>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h3 className="card-title">Datasets</h3></div>
        {!datasets || datasets.length === 0 ? (
          <div className="empty">
            <div className="empty-title">No datasets yet</div>
            Import a CSV or generate sample data above to get started.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th><th>Timeframe</th><th>Bars</th><th>From</th><th>To</th><th>Imported</th><th></th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.id}>
                    <td style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                      {d.name}
                      {d.assetType === 'crypto' && <span className="badge accent" style={{ marginLeft: 8 }}>crypto</span>}
                    </td>
                    <td><span className="badge">{d.timeframe}</span></td>
                    <td>{d.barCount.toLocaleString()}</td>
                    <td>{fmtDate(d.firstBar)}</td>
                    <td>{fmtDate(d.lastBar)}</td>
                    <td>{fmtDate(d.createdAt)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn sm" onClick={() => setPreviewId(d.id!)}>Preview</button>
                        <button
                          className="btn sm danger"
                          onClick={() => {
                            if (confirm(`Delete dataset "${d.name}"? Backtests that used it keep their results.`)) {
                              if (previewId === d.id) setPreviewId(null);
                              deleteDataset(d.id!);
                            }
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <EventsCard />

      {previewBars && previewMeta && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head">
            <h3 className="card-title">{previewMeta.name}</h3>
            <button className="btn ghost sm" onClick={() => setPreviewId(null)}>Close preview</button>
          </div>
          <PriceChart
            time={previewBars.time} open={previewBars.open} high={previewBars.high}
            low={previewBars.low} close={previewBars.close}
          />
        </div>
      )}
    </div>
  );
}

function EventsCard() {
  const custom = useLiveQuery(() => db.events.orderBy('time').reverse().toArray(), []);
  const calendar = useMemo(() => bundledCalendar(), []);
  const [msg, setMsg] = useState<string | null>(null);

  const importEvents = async (file: File) => {
    const { events, errors } = parseEventsCsv(await file.text());
    if (errors.length && events.length === 0) { setMsg(errors[0]); return; }
    await db.events.bulkAdd(events as never);
    setMsg(`Imported ${events.length} events.`);
  };

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <h3 className="card-title">Event calendar</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn sm" onClick={() => document.getElementById('events-input')?.click()}>Import events CSV</button>
          <input id="events-input" type="file" accept=".csv,.txt" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importEvents(f); e.target.value = ''; }} />
        </div>
      </div>
      <p className="hint" style={{ marginBottom: 10 }}>
        Condition strategies on events (FOMC, CPI, ETF approvals, halvings) using an <strong>Event filter</strong> node in the graph builder. {calendar.length} historical events are bundled; volatility &amp; volume spikes are detected automatically at backtest time. Import more via CSV (<code>date, type, label</code>).
      </p>
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        <div className="hint">Bundled: <strong style={{ color: 'var(--text-secondary)' }}>{calendar.length}</strong> events (halvings, ETF approvals, FOMC, market shocks)</div>
        <div className="hint">Imported: <strong style={{ color: 'var(--text-secondary)' }}>{custom?.length ?? 0}</strong> custom events</div>
        {(custom?.length ?? 0) > 0 && <button className="btn sm danger" onClick={() => { if (confirm('Delete all imported events?')) db.events.clear(); }}>Clear imported</button>}
      </div>
      {msg && <div className="hint" style={{ marginTop: 8, color: 'var(--up)' }}>{msg}</div>}
    </div>
  );
}
