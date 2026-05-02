import { useState, useEffect, useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  fetchResearch, updateResearch, fetchResearchEntities,
  fetchResearchWithQueries, updateQuery, approveQuery, rejectQuery,
  fetchAllSources,
} from '../../lib/api';
import type { ToastMessage } from '../../types';
import Toast from '../shared/Toast';
import ApprovalProgressBar from '../shared/ApprovalProgressBar';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

type ActiveTable = 'research' | 'queries' | 'sources';

export default function RawDataTab() {
  const [activeTable, setActiveTable] = useState<ActiveTable>('research');
  const [researchData, setResearchData] = useState<{ total: number; rows: any[] }>({ total: 0, rows: [] });
  const [queryData, setQueryData] = useState<{ total: number; rows: any[] }>({ total: 0, rows: [] });
  const [sourceData, setSourceData] = useState<{ total: number; rows: any[] }>({ total: 0, rows: [] });
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [entities, setEntities] = useState<string[]>([]);
  const [filterEntity, setFilterEntity] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const pageSize = activeTable === 'queries' ? 20 : 100;

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, type, message }]);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load entity list once
  useEffect(() => {
    fetchResearchEntities().then(setEntities).catch(() => {});
  }, []);

  const filters = { entity: filterEntity || undefined, date_from: filterDateFrom || undefined, date_to: filterDateTo || undefined };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTable === 'research') {
        const d = await fetchResearch({ ...filters, limit: pageSize, offset: page * pageSize });
        setResearchData({ total: d.total, rows: d.rows.filter((r: any) => r.can_answer) });
      } else if (activeTable === 'queries') {
        const d = await fetchResearchWithQueries({ ...filters, limit: pageSize, offset: page * pageSize });
        setQueryData(d);
      } else {
        const d = await fetchAllSources(pageSize, page * pageSize);
        setSourceData(d);
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, [activeTable, page, filterEntity, filterDateFrom, filterDateTo]);

  useEffect(() => { setPage(0); }, [activeTable, filterEntity, filterDateFrom, filterDateTo]);
  useEffect(() => { load(); }, [load]);

  const data = activeTable === 'research' ? researchData : activeTable === 'queries' ? queryData : sourceData;
  const totalPages = Math.ceil(data.total / pageSize) || 1;

  return (
    <div className="max-w-full mx-auto px-6 py-10">
      <div className="flex items-start justify-between mb-5">
        <div>
          <p className="section-label mb-1">Raw Data</p>
          <h2 className="editorial-heading text-2xl">Research & Queries</h2>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-editorial-muted">
            {data.total} {activeTable === 'queries' ? 'research rows' : 'rows'}
          </span>
          <div className="flex items-center gap-1.5">
            <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0}
              className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30">
              <ChevronLeft size={14} />
            </button>
            <span className="text-xs text-editorial-muted w-20 text-center">
              Page {page + 1} of {totalPages}
            </span>
            <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1}
              className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30">
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {activeTable === 'queries' && <ApprovalProgressBar kind="query" />}

      <div className="flex gap-0 mb-4 border-b border-cream-border">
        {(['research', 'queries', 'sources'] as const).map((tab) => (
          <button key={tab} onClick={() => setActiveTable(tab)}
            className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
              activeTable === tab ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'}`}>
            {{ research: 'Research Classification', queries: 'Generated Queries', sources: 'Research Sources' }[tab]}
          </button>
        ))}
      </div>

      {/* Filters — shown for research + queries tabs */}
      {activeTable !== 'sources' && (
        <div className="flex items-center gap-3 mb-4">
          <select value={filterEntity} onChange={(e) => setFilterEntity(e.target.value)}
            className="text-xs px-2.5 py-1.5 border border-cream-border rounded bg-cream focus:outline-none">
            <option value="">All entities</option>
            {entities.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
          <div className="flex items-center gap-1.5">
            <span className="text-2xs text-editorial-muted">From</span>
            <input type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)}
              className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream focus:outline-none" />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-2xs text-editorial-muted">To</span>
            <input type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)}
              className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream focus:outline-none" />
          </div>
          {(filterEntity || filterDateFrom || filterDateTo) && (
            <button onClick={() => { setFilterEntity(''); setFilterDateFrom(''); setFilterDateTo(''); }}
              className="text-2xs text-rust hover:underline">Clear filters</button>
          )}
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-editorial-muted text-sm">Loading...</div>
      ) : data.rows.length === 0 ? (
        <div className="py-16 text-center text-editorial-muted border border-cream-border rounded text-sm">No data.</div>
      ) : activeTable === 'research' ? (
        <ResearchTable rows={researchData.rows} setRows={(rows) => setResearchData((p) => ({ ...p, rows }))} addToast={addToast} />
      ) : activeTable === 'queries' ? (
        <QueryTable rows={queryData.rows} setRows={(rows) => setQueryData((p) => ({ ...p, rows }))} addToast={addToast} />
      ) : (
        <SourcesTable rows={sourceData.rows} />
      )}

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}


// ── Research Table ────────────────────────────────────────────────────────

function ResearchTable({ rows, setRows, addToast }: {
  rows: any[]; setRows: (r: any[]) => void;
  addToast: (t: 'success' | 'error', m: string) => void;
}) {
  const save = async (idx: number, field: string, value: string) => {
    const row = rows[idx];
    if (row[field] === value) return;
    try {
      await updateResearch(row.id, { [field]: value });
      const u = [...rows]; u[idx] = { ...row, [field]: value }; setRows(u);
    } catch (e: any) { addToast('error', e.message); }
  };

  return (
    <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 240px)' }}>
      <table className="text-left text-xs border-collapse w-full">
        <thead className="sticky top-0 z-10">
          <tr className="bg-cream-dark">
            <TH w={40}>ID</TH>
            <TH w={90}>Entity</TH>
            <TH w={140}>Sub-entity</TH>
            <TH w={100}>Intent Stage</TH>
            <TH w={100}>Intent Type</TH>
            <TH w={300}>Exact User Question</TH>
            <TH w={200}>Keywords User Mentioned</TH>
            <TH w={250}>What User Expects</TH>
            <TH w={90} last>Created</TH>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={row.id} className="hover:bg-cream-dark/15">
              <TD><span className="px-2 py-1 text-editorial-muted">{row.id}</span></TD>
              <TD><Cell value={row.entity || ''} onSave={(v) => save(idx, 'entity', v)} className="font-medium text-navy" /></TD>
              <TD><Cell value={row.sub_entity || ''} onSave={(v) => save(idx, 'sub_entity', v)} /></TD>
              <TD><Cell value={row.intent_stage || ''} onSave={(v) => save(idx, 'intent_stage', v)} /></TD>
              <TD><Cell value={row.intent_type || ''} onSave={(v) => save(idx, 'intent_type', v)} /></TD>
              <TD><Cell value={row.exact_user_question || ''} onSave={(v) => save(idx, 'exact_user_question', v)} /></TD>
              <TD><Cell value={row.key_things_mentioned || ''} onSave={(v) => save(idx, 'key_things_mentioned', v)} /></TD>
              <TD><Cell value={row.user_expects || ''} onSave={(v) => save(idx, 'user_expects', v)} /></TD>
              <TD last><span className="px-2 py-1 text-editorial-muted">{formatDate(row.created_at)}</span></TD>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


// ── Query Table ───────────────────────────────────────────────────────────

function QueryTable({ rows, setRows, addToast }: {
  rows: any[]; setRows: (r: any[]) => void;
  addToast: (t: 'success' | 'error', m: string) => void;
}) {
  const handleStatus = async (rIdx: number, qIdx: number, newStatus: string) => {
    const row = rows[rIdx];
    const q = row.queries[qIdx];
    if (newStatus === 'rejected') {
      if (!window.confirm(`Reject query: "${q.en?.slice(0, 60)}..."?`)) return;
    }
    try {
      if (newStatus === 'approved') await approveQuery(q.id);
      else if (newStatus === 'rejected') await rejectQuery(q.id);
      const u = [...rows];
      const uq = [...u[rIdx].queries];
      uq[qIdx] = { ...q, status: newStatus };
      u[rIdx] = { ...row, queries: uq };
      setRows(u);
    } catch (e: any) { addToast('error', e.message); }
  };

  const saveQuery = async (rIdx: number, qIdx: number, field: string, value: string) => {
    const row = rows[rIdx];
    const q = row.queries[qIdx];
    if (q[field] === value) return;
    try {
      await updateQuery(q.id, { [field]: value });
      const u = [...rows];
      const uq = [...u[rIdx].queries];
      uq[qIdx] = { ...q, [field]: value };
      u[rIdx] = { ...row, queries: uq };
      setRows(u);
    } catch (e: any) { addToast('error', e.message); }
  };

  const typeColors: Record<string, string> = {
    main: 'bg-navy/10 text-navy',
    personalized: 'bg-violet-100 text-violet-700',
    comparison: 'bg-amber-100 text-amber-700',
    freshness: 'bg-sky-100 text-sky-700',
    follow_up: 'bg-emerald-100 text-emerald-700',
  };

  const statusColors: Record<string, string> = {
    pending: 'text-gray-500 bg-gray-50',
    approved: 'text-emerald-700 bg-emerald-50',
    rejected: 'text-red-600 bg-red-50',
  };

  return (
    <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 240px)' }}>
      <table className="text-left text-xs border-collapse">
        <thead className="sticky top-0 z-20">
          <tr className="bg-cream-dark">
            {/* Frozen columns */}
            <TH w={36} sticky={0}>ID</TH>
            <TH w={80} sticky={36}>Entity</TH>
            <TH w={250} sticky={116}>Exact User Question</TH>
            {/* Scrollable columns */}
            <TH w={140}>Keywords</TH>
            <TH w={160}>User Expects</TH>
            <TH w={80}>Status</TH>
            <TH w={80}>Type</TH>
            <TH w={300}>Query EN</TH>
            <TH w={300}>Query Hinglish</TH>
            <TH w={100}>Brand</TH>
            <TH w={180}>Modifiers</TH>
            <TH w={90} last>Created</TH>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rIdx) => {
            const queries = row.queries || [];
            if (queries.length === 0) return null;
            const bg = rIdx % 2 === 0 ? '' : 'bg-cream-dark/[0.04]';
            return queries.map((q: any, qIdx: number) => {
              const isFirst = qIdx === 0;
              const span = queries.length;
              const mods = Array.isArray(q.modifiers_json) ? q.modifiers_json : [];
              const dimmed = q.status === 'rejected' ? 'opacity-30' : '';
              return (
                <tr key={`${row.id}-${q.id}`} className={`hover:bg-cream-dark/15 ${bg} ${dimmed}`}>
                  {/* Frozen: ID */}
                  {isFirst && (
                    <td rowSpan={span}
                      className="px-2 py-1 border-b border-r border-cream-border text-2xs text-editorial-muted text-center align-top sticky left-0 z-10 bg-white"
                      style={{ minWidth: 36 }}>
                      {row.id}
                    </td>
                  )}
                  {/* Frozen: Entity */}
                  {isFirst && (
                    <td rowSpan={span}
                      className="px-2 py-1.5 border-b border-r border-cream-border text-2xs font-medium text-navy align-top sticky left-[36px] z-10 bg-white"
                      style={{ minWidth: 80 }}>
                      {row.entity || '—'}
                    </td>
                  )}
                  {/* Frozen: Question */}
                  {isFirst && (
                    <td rowSpan={span}
                      className="px-2 py-1.5 border-b border-r border-cream-border text-2xs text-navy align-top sticky left-[116px] z-10 bg-white"
                      style={{ minWidth: 250, maxWidth: 250 }}>
                      <div className="leading-snug">{row.exact_user_question || '—'}</div>
                    </td>
                  )}
                  {/* Keywords */}
                  {isFirst && (
                    <td rowSpan={span} className="px-2 py-1 border-b border-r border-cream-border/50 text-2xs text-editorial-muted align-top" style={{ minWidth: 140 }}>
                      <div className="leading-snug">{row.key_things_mentioned || '—'}</div>
                    </td>
                  )}
                  {/* User expects */}
                  {isFirst && (
                    <td rowSpan={span} className="px-2 py-1 border-b border-r border-cream-border/50 text-2xs text-editorial-muted align-top" style={{ minWidth: 160 }}>
                      <div className="leading-snug">{row.user_expects || '—'}</div>
                    </td>
                  )}
                  {/* Status dropdown */}
                  <td className="px-1 py-1 border-b border-r border-cream-border/50" style={{ minWidth: 80 }}>
                    <select value={q.status || 'pending'}
                      onChange={(e) => handleStatus(rIdx, qIdx, e.target.value)}
                      className={`text-2xs px-1 py-0.5 rounded border border-cream-border cursor-pointer focus:outline-none w-full ${statusColors[q.status || 'pending'] || ''}`}>
                      <option value="pending">pending</option>
                      <option value="approved">approved</option>
                      <option value="rejected">rejected</option>
                    </select>
                  </td>
                  {/* Type */}
                  <td className="px-1 py-1 border-b border-r border-cream-border/50" style={{ minWidth: 80 }}>
                    <span className={`text-2xs px-1 py-0.5 rounded whitespace-nowrap ${typeColors[q.query_type] || 'bg-gray-100 text-gray-600'}`}>
                      {(q.query_type || '').replace('_', ' ')}
                    </span>
                  </td>
                  {/* Editable: EN */}
                  <td className="px-0 py-0 border-b border-r border-cream-border/50" style={{ minWidth: 300 }}>
                    <Cell value={q.en || ''} onSave={(v) => saveQuery(rIdx, qIdx, 'en', v)} />
                  </td>
                  {/* Editable: Hinglish */}
                  <td className="px-0 py-0 border-b border-r border-cream-border/50" style={{ minWidth: 300 }}>
                    <Cell value={q.hinglish || ''} onSave={(v) => saveQuery(rIdx, qIdx, 'hinglish', v)} className="text-editorial-muted" />
                  </td>
                  {/* Editable: Brand */}
                  <td className="px-0 py-0 border-b border-r border-cream-border/50" style={{ minWidth: 100 }}>
                    <Cell value={q.brand || ''} onSave={(v) => saveQuery(rIdx, qIdx, 'brand', v)} className="font-medium text-blue-600" />
                  </td>
                  {/* Modifiers */}
                  <td className="px-2 py-1 border-b border-r border-cream-border/50 text-2xs text-editorial-muted align-top" style={{ minWidth: 180 }}>
                    {mods.length > 0 ? mods.join(', ') : '—'}
                  </td>
                  {/* Created */}
                  <td className="px-2 py-1 border-b border-cream-border/50 text-2xs text-editorial-muted align-top" style={{ minWidth: 90 }}>
                    {formatDate(q.created_at)}
                  </td>
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
}


// ── Sources Table (empty placeholder with correct columns) ────────────────

function SourcesTable({ rows }: { rows: any[] }) {
  const tierColors: Record<string, string> = {
    tier1: 'bg-emerald-100 text-emerald-700',
    tier2: 'bg-blue-100 text-blue-700',
    tier3: 'bg-gray-100 text-gray-600',
  };

  return (
    <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 240px)' }}>
      <table className="text-left text-xs border-collapse w-full">
        <thead className="sticky top-0 z-10">
          <tr className="bg-cream-dark">
            <TH w={36}>ID</TH>
            <TH w={50}>Res. ID</TH>
            <TH w={65}>Tier</TH>
            <TH w={80}>Type</TH>
            <TH w={200}>Title</TH>
            <TH w={180}>URL</TH>
            <TH w={200}>Research Query</TH>
            <TH w={280}>Key Claims</TH>
            <TH w={220}>Expert Quotes</TH>
            <TH w={180} last>Indian Relevance</TH>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={10} className="px-4 py-12 text-center text-sm text-editorial-muted border-b border-cream-border">
                No sources yet. Run source research on approved queries to populate this table.
              </td>
            </tr>
          ) : rows.map((row, idx) => {
            const notes = typeof row.notes === 'object' ? row.notes : {};
            const claims = notes.key_claims || [];
            const quotes = notes.expert_quotes || [];
            const indian = notes.indian_relevance || '';
            return (
              <tr key={idx} className="hover:bg-cream-dark/15 align-top">
                <TD><span className="px-2 py-1 text-editorial-muted">{row.id}</span></TD>
                <TD><span className="px-2 py-1 text-editorial-muted">{row.research_id || '—'}</span></TD>
                <TD>
                  <span className={`mx-2 text-2xs px-1 py-0.5 rounded ${tierColors[row.authority_level] || 'bg-gray-100'}`}>
                    {row.authority_level || '—'}
                  </span>
                </TD>
                <TD><span className="px-2 py-1">{row.source_type || '—'}</span></TD>
                <TD><span className="px-2 py-1 font-medium text-navy">{row.title || '—'}</span></TD>
                <TD>
                  {row.url ? (
                    // Backend computes display_as_link via source_filters.should_link:
                    // brand_page from a non-own brand renders as plain text so we
                    // don't editorially endorse competitor sites.
                    row.display_as_link === false ? (
                      <span
                        className="px-2 py-1 text-editorial-muted block truncate"
                        title={`${row.url}\n\nNot linked: ${row.source_type === 'brand_page' ? 'competitor brand page' : 'denylisted host'}`}
                      >
                        {row.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 35)}...
                      </span>
                    ) : (
                      <a href={row.url} target="_blank" rel="noopener noreferrer" className="px-2 py-1 text-blue-600 hover:underline block truncate">
                        {row.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 35)}...
                      </a>
                    )
                  ) : (
                    <span className="px-2 py-1">—</span>
                  )}
                </TD>
                <TD><span className="px-2 py-1 text-editorial-muted">{row.exact_user_question ? row.exact_user_question.slice(0, 60) + '...' : '—'}</span></TD>
                <TD>
                  {claims.length > 0 ? (
                    <ul className="list-disc pl-5 py-1 space-y-0.5">
                      {claims.slice(0, 3).map((c: string, i: number) => <li key={i}>{c.slice(0, 80)}{c.length > 80 ? '...' : ''}</li>)}
                      {claims.length > 3 && <li className="text-editorial-muted">+{claims.length - 3} more</li>}
                    </ul>
                  ) : <span className="px-2 py-1">—</span>}
                </TD>
                <TD>
                  {quotes.length > 0 ? (
                    <div className="px-2 py-1 space-y-0.5">
                      {quotes.slice(0, 2).map((q: string, i: number) => <p key={i} className="italic">{q.slice(0, 80)}{q.length > 80 ? '...' : ''}</p>)}
                    </div>
                  ) : <span className="px-2 py-1">—</span>}
                </TD>
                <TD last><span className="px-2 py-1 text-editorial-muted">{indian ? indian.slice(0, 100) + (indian.length > 100 ? '...' : '') : '—'}</span></TD>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}


// ── Shared table cell components ──────────────────────────────────────────

function TH({ children, w, sticky, last }: { children: React.ReactNode; w: number; sticky?: number; last?: boolean }) {
  return (
    <th style={{ minWidth: w, width: w, ...(sticky !== undefined ? { left: sticky } : {}) }}
      className={`px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider border-b border-cream-border whitespace-nowrap
        ${!last ? 'border-r' : ''} ${sticky !== undefined ? 'sticky z-20 bg-cream-dark' : ''}`}>
      {children}
    </th>
  );
}

function TD({ children, last }: { children: React.ReactNode; last?: boolean }) {
  return (
    <td className={`px-0 py-0 border-b border-cream-border/50 align-top text-2xs ${!last ? 'border-r' : ''}`}>
      {children}
    </td>
  );
}

function Cell({ value, onSave, className = '' }: {
  value: string; onSave: (v: string) => void; className?: string;
}) {
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (ref.current) { ref.current.style.height = 'auto'; ref.current.style.height = ref.current.scrollHeight + 'px'; }
  }, [value]);

  const autoSize = (el: HTMLTextAreaElement) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };

  return (
    <textarea ref={ref} defaultValue={value}
      onFocus={(e) => { setFocused(true); autoSize(e.target); }}
      onBlur={(e) => { onSave(e.target.value); setFocused(false); }}
      onInput={(e) => autoSize(e.target as HTMLTextAreaElement)}
      placeholder="—" rows={1}
      className={`w-full px-2 py-1 text-2xs leading-snug bg-transparent border-none outline-none resize-none overflow-hidden placeholder:text-editorial-muted/40 ${className} ${focused ? 'bg-blue-50/40 ring-2 ring-blue-400/40' : ''}`}
    />
  );
}
