'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { builtinTemplates } from '@/lib/templates';
import { downloadText } from '@/lib/csv';
import type { Strategy } from '@/lib/types';
import { fmtDate } from '@/components/charts/chartUtils';

export default function StrategiesPage() {
  const router = useRouter();
  const strategies = useLiveQuery(() => db.strategies.orderBy('updatedAt').reverse().toArray(), []);
  const templates = builtinTemplates();

  const useTemplate = async (t: Strategy) => {
    const copy: Strategy = { ...structuredClone(t), isTemplate: false, createdAt: Date.now(), updatedAt: Date.now() };
    delete copy.id;
    const id = await db.strategies.add(copy);
    router.push(`/strategies/${id}`);
  };

  const duplicate = async (s: Strategy) => {
    const copy: Strategy = { ...structuredClone(s), name: `${s.name} (copy)`, createdAt: Date.now(), updatedAt: Date.now() };
    delete copy.id;
    await db.strategies.add(copy);
  };

  const exportJson = (s: Strategy) => {
    const clean = { ...s };
    delete clean.id;
    downloadText(`${s.name.replace(/[^\w-]+/g, '_')}.strategy.json`, JSON.stringify(clean, null, 2), 'application/json');
  };

  const importJson = async (file: File) => {
    try {
      const s = JSON.parse(await file.text()) as Strategy;
      if (!s.name || !s.entryLong || !s.exitLong) throw new Error('bad shape');
      delete s.id;
      s.createdAt = Date.now();
      s.updatedAt = Date.now();
      s.entryShort = s.entryShort ?? { kind: 'group', id: 'is', logic: 'AND', children: [] };
      s.exitShort = s.exitShort ?? { kind: 'group', id: 'xs', logic: 'AND', children: [] };
      const id = await db.strategies.add(s);
      router.push(`/strategies/${id}`);
    } catch {
      alert('Could not import: not a valid strategy JSON file.');
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Strategies</h1>
          <div className="page-sub">Build trading rules visually — no code. Save them, reuse them as templates, export them as files.</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => document.getElementById('import-strategy')?.click()}>Import JSON</button>
          <input id="import-strategy" type="file" accept=".json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ''; }} />
          <Link href="/strategies/new" className="btn primary">+ New strategy</Link>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3 className="card-title">My strategies</h3></div>
        {!strategies || strategies.length === 0 ? (
          <div className="empty">
            <div className="empty-title">No strategies yet</div>
            Start from a template below, or build one from scratch.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>Name</th><th>Direction</th><th>Parameters</th><th>Risk</th><th>Updated</th><th></th></tr>
              </thead>
              <tbody>
                {strategies.map((s) => (
                  <tr key={s.id}>
                    <td style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                      <Link href={`/strategies/${s.id}`} style={{ color: 'inherit' }}>{s.name}</Link>
                      {s.description && <div className="hint" style={{ whiteSpace: 'normal', maxWidth: 380 }}>{s.description}</div>}
                    </td>
                    <td><span className={`badge ${s.direction === 'short' ? 'short' : s.direction === 'long' ? 'long' : 'accent'}`}>{s.direction}</span></td>
                    <td>{s.parameters.length ? s.parameters.map((p) => `${p.key}=${p.value}`).join(', ') : '—'}</td>
                    <td>
                      {[
                        s.risk.stopLossPct != null ? `SL ${s.risk.stopLossPct}%` : null,
                        s.risk.takeProfitPct != null ? `TP ${s.risk.takeProfitPct}%` : null,
                        s.risk.trailingStopPct != null ? `Trail ${s.risk.trailingStopPct}%` : null,
                      ].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td>{fmtDate(s.updatedAt)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Link className="btn sm" href={`/strategies/${s.id}`}>Edit</Link>
                        <Link className="btn sm" href={`/backtest?strategy=${s.id}`}>Backtest</Link>
                        <button className="btn sm ghost" onClick={() => duplicate(s)}>Duplicate</button>
                        <button className="btn sm ghost" onClick={() => exportJson(s)}>Export</button>
                        <button className="btn sm danger" onClick={() => { if (confirm(`Delete "${s.name}"?`)) db.strategies.delete(s.id!); }}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h3 className="card-title">Template library</h3>
          <span className="hint">Proven starting points — click “Use” to get an editable copy</span>
        </div>
        <div className="grid grid-3">
          {templates.map((t) => (
            <div key={t.name} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600 }}>{t.name}</div>
              <div className="hint" style={{ flex: 1 }}>{t.description}</div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className={`badge ${t.direction === 'both' ? 'accent' : t.direction}`}>{t.direction}</span>
                <span className="badge">{t.parameters.filter((p) => p.optimize).length} optimizable params</span>
                <button className="btn sm primary" style={{ marginLeft: 'auto' }} onClick={() => useTemplate(t)}>Use</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
