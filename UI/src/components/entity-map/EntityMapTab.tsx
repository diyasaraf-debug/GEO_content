import { useState, useEffect, useCallback, useRef } from 'react';
import { ChevronDown, ChevronRight, Network, Table2 } from 'lucide-react';
import ForceGraph2D from 'react-force-graph-2d';
import { fetchEntities as apiFetchEntities, fetchBrandMatrix } from '../../lib/api';
import type { ToastMessage } from '../../types';
import Toast from '../shared/Toast';

const BRANDS = ['Mamaearth', "Dr. Sheth's", 'The Derma Co', 'Aqualogica'];

const brandColors: Record<string, string> = {
  Mamaearth: 'text-emerald-700',
  "Dr. Sheth's": 'text-blue-600',
  'The Derma Co': 'text-violet-600',
  Aqualogica: 'text-sky-600',
};

const NODE_COLORS: Record<string, string> = {
  entity: '#1B2A4A',
  intent_stage: '#8B3A3A',
  sub_entity: '#D97706',
};

interface ResearchRow {
  id: number;
  entity: string;
  sub_entity: string;
  intent_stage: string;
  exact_user_question: string;
  brand?: string;
}

type ViewMode = 'matrix' | 'graph';

// ── Build hierarchy: entity → intent_stage → sub_entity ──

interface SubEntityData {
  name: string;
  count: number;
  brandCounts: Record<string, number>;
}

interface IntentStageData {
  stage: string;
  subEntities: SubEntityData[];
  total: number;
}

interface EntityGroup {
  entity: string;
  stages: IntentStageData[];
  total: number;
  brandCounts: Record<string, number>;
}

type BrandRow = { entity: string; intent_stage: string; sub_entity: string; brand: string; count: number };

function buildHierarchyFromMatrix(brandData: BrandRow[], rows: ResearchRow[]): EntityGroup[] {
  // Count research rows per entity/stage/sub for totals
  const rowCounts = new Map<string, number>();
  for (const r of rows) {
    const eKey = r.entity;
    rowCounts.set(eKey, (rowCounts.get(eKey) || 0) + 1);
  }

  // Group brand data
  const entities = new Map<string, { stages: Map<string, Map<string, Record<string, number>>> }>();

  for (const b of brandData) {
    if (!entities.has(b.entity)) entities.set(b.entity, { stages: new Map() });
    const stages = entities.get(b.entity)!.stages;
    if (!stages.has(b.intent_stage)) stages.set(b.intent_stage, new Map());
    const subs = stages.get(b.intent_stage)!;
    if (!subs.has(b.sub_entity)) {
      const bc: Record<string, number> = {};
      for (const br of BRANDS) bc[br] = 0;
      subs.set(b.sub_entity, bc);
    }
    const bc = subs.get(b.sub_entity)!;
    if (bc[b.brand] !== undefined) bc[b.brand] += b.count;
  }

  return Array.from(entities.entries()).map(([entity, { stages: stageMap }]) => {
    const entityBrands: Record<string, number> = {};
    for (const b of BRANDS) entityBrands[b] = 0;
    let entityTotal = 0;

    const stages: IntentStageData[] = Array.from(stageMap.entries()).map(([stage, subMap]) => {
      const subEntities: SubEntityData[] = Array.from(subMap.entries()).map(([name, bc]) => {
        const count = Object.values(bc).reduce((a, c) => a + c, 0);
        for (const b of BRANDS) entityBrands[b] += bc[b];
        entityTotal += count;
        return { name, count, brandCounts: bc };
      }).sort((a, b) => b.count - a.count);

      return { stage, subEntities, total: subEntities.reduce((a, s) => a + s.count, 0) };
    }).sort((a, b) => b.total - a.total);

    return { entity, stages, total: entityTotal, brandCounts: entityBrands };
  }).sort((a, b) => b.total - a.total);
}

function buildHierarchy(rows: ResearchRow[]): EntityGroup[] {
  const byEntity = new Map<string, ResearchRow[]>();
  for (const r of rows) {
    if (!byEntity.has(r.entity)) byEntity.set(r.entity, []);
    byEntity.get(r.entity)!.push(r);
  }

  return Array.from(byEntity.entries()).map(([entity, eRows]) => {
    const entityBrands: Record<string, number> = {};
    for (const b of BRANDS) entityBrands[b] = 0;

    const byStage = new Map<string, ResearchRow[]>();
    for (const r of eRows) {
      const stage = r.intent_stage || 'Other';
      if (!byStage.has(stage)) byStage.set(stage, []);
      byStage.get(stage)!.push(r);
      if (r.brand && entityBrands[r.brand] !== undefined) entityBrands[r.brand]++;
    }

    const stages: IntentStageData[] = Array.from(byStage.entries()).map(([stage, sRows]) => {
      const bySub = new Map<string, ResearchRow[]>();
      for (const r of sRows) {
        const sub = r.sub_entity || 'general';
        if (!bySub.has(sub)) bySub.set(sub, []);
        bySub.get(sub)!.push(r);
      }

      const subEntities: SubEntityData[] = Array.from(bySub.entries()).map(([name, subRows]) => {
        const bc: Record<string, number> = {};
        for (const b of BRANDS) bc[b] = 0;
        for (const r of subRows) {
          if (r.brand && bc[r.brand] !== undefined) bc[r.brand]++;
        }
        return { name, count: subRows.length, brandCounts: bc };
      }).sort((a, b) => b.count - a.count);

      return { stage, subEntities, total: sRows.length };
    }).sort((a, b) => b.total - a.total);

    return { entity, stages, total: eRows.length, brandCounts: entityBrands };
  }).sort((a, b) => b.total - a.total);
}


export default function EntityMapTab() {
  const [hierarchy, setHierarchy] = useState<EntityGroup[]>([]);
  const [allRows, setAllRows] = useState<ResearchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<ViewMode>('matrix');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, type, message }]);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    Promise.all([apiFetchEntities(), fetchBrandMatrix()])
      .then(([data, brandData]) => {
        // Build research rows with brand from matrix
        const brandLookup = new Map<string, string>();
        for (const b of brandData) {
          // Store highest-count brand per research row key
          const key = `${b.entity}|${b.intent_stage}|${b.sub_entity}`;
          brandLookup.set(key, b.brand);
        }

        const rows: ResearchRow[] = data.map((r: any) => ({
          id: r.id, entity: r.entity || '', sub_entity: r.sub_entity || '',
          intent_stage: r.intent_stage || '', exact_user_question: r.exact_user_question || '',
          brand: r.brand || r.brand_owner || '',
        }));
        setAllRows(rows);

        // Build hierarchy using brand matrix data directly
        setHierarchy(buildHierarchyFromMatrix(brandData, rows));
      })
      .catch(() => addToast('error', 'Failed to load'))
      .finally(() => setLoading(false));
  }, [addToast]);

  if (loading) return <div className="py-16 text-center text-editorial-muted text-sm">Loading...</div>;

  return (
    <div className="px-8 py-10" style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className="flex items-start justify-between mb-6">
        <div>
          <p className="section-label mb-1">Entity Map</p>
          <h2 className="editorial-heading text-2xl">Coverage Matrix</h2>
          <p className="text-sm text-editorial-muted mt-1">
            {hierarchy.length} entities &middot; {allRows.length} queries
          </p>
        </div>
        <div className="flex border border-cream-border rounded overflow-hidden">
          <button onClick={() => setView('matrix')}
            className={`px-3 py-2 text-xs flex items-center gap-1.5 ${view === 'matrix' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            <Table2 size={12} /> Matrix
          </button>
          <button onClick={() => setView('graph')}
            className={`px-3 py-2 text-xs flex items-center gap-1.5 ${view === 'graph' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            <Network size={12} /> Graph
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        {view === 'matrix' ? <MatrixView hierarchy={hierarchy} /> : <GraphView hierarchy={hierarchy} />}
      </div>

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}


// ── Matrix View: Entity → Intent Stage → Sub-entity with brand counts ────

function MatrixView({ hierarchy }: { hierarchy: EntityGroup[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });

  return (
    <div className="border border-cream-border rounded overflow-auto h-full">
      <table className="w-full text-left">
        <thead className="sticky top-0 z-10">
          <tr className="bg-cream-dark border-b border-cream-border">
            <th className="px-4 py-2.5 text-2xs font-semibold text-editorial-muted uppercase tracking-wider" style={{ width: 350 }}>
              Entity / Intent Stage / Sub-entity
            </th>
            {BRANDS.map((b) => (
              <th key={b} className="px-2 py-2.5 text-center" style={{ width: 90 }}>
                <span className={`text-2xs font-semibold ${brandColors[b]}`}>{b}</span>
              </th>
            ))}
            <th className="px-2 py-2.5 text-center text-2xs font-semibold text-editorial-muted" style={{ width: 45 }}>N</th>
          </tr>
        </thead>
        <tbody>
          {hierarchy.map((group) => {
            const eKey = group.entity;
            const eOpen = expanded.has(eKey);
            return (
              <>
                {/* Entity row */}
                <tr key={eKey} className="bg-cream-dark/50 border-b border-cream-border cursor-pointer hover:bg-cream-dark/70"
                  onClick={() => toggle(eKey)}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      {eOpen ? <ChevronDown size={13} className="text-editorial-muted" /> : <ChevronRight size={13} className="text-editorial-muted" />}
                      <span className="text-sm font-serif font-bold text-navy uppercase">{group.entity}</span>
                    </div>
                  </td>
                  {BRANDS.map((b) => (
                    <td key={b} className="px-2 py-2.5 text-center">
                      <BrandCount count={group.brandCounts[b]} />
                    </td>
                  ))}
                  <td className="px-2 py-2.5 text-center">
                    <span className="text-xs font-semibold text-navy">{group.total}</span>
                  </td>
                </tr>

                {/* Intent stage rows */}
                {eOpen && group.stages.map((stage, si) => {
                  const sKey = `${eKey}:${stage.stage}`;
                  const sOpen = expanded.has(sKey);
                  return (
                    <>
                      <tr key={sKey} className="border-b border-cream-border/40 hover:bg-cream-dark/10 cursor-pointer"
                        onClick={() => toggle(sKey)}>
                        <td className="pl-10 pr-4 py-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-editorial-muted text-2xs font-mono">{si === group.stages.length - 1 ? '└' : '├'}</span>
                            {sOpen ? <ChevronDown size={11} className="text-rust" /> : <ChevronRight size={11} className="text-rust" />}
                            <span className="text-xs font-medium text-rust">{stage.stage}</span>
                            <span className="text-2xs text-editorial-muted ml-1">{stage.subEntities.length} sub-entities</span>
                          </div>
                        </td>
                        <td colSpan={4}></td>
                        <td className="px-2 py-2 text-center"><span className="text-2xs text-editorial-muted">{stage.total}</span></td>
                      </tr>

                      {/* Sub-entity rows */}
                      {sOpen && stage.subEntities.map((sub, subi) => (
                        <tr key={`${sKey}:${sub.name}`} className="border-b border-cream-border/20 hover:bg-cream-dark/10">
                          <td className="pl-20 pr-4 py-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-editorial-muted text-2xs font-mono">{subi === stage.subEntities.length - 1 ? '└' : '├'}</span>
                              <span className="text-2xs text-editorial-text">{sub.name}</span>
                            </div>
                          </td>
                          {BRANDS.map((b) => (
                            <td key={b} className="px-2 py-1.5 text-center">
                              <BrandCount count={sub.brandCounts[b]} />
                            </td>
                          ))}
                          <td className="px-2 py-1.5 text-center"><span className="text-2xs text-editorial-muted">{sub.count}</span></td>
                        </tr>
                      ))}
                    </>
                  );
                })}
              </>
            );
          })}
          {hierarchy.length === 0 && (
            <tr><td colSpan={6} className="py-16 text-center text-editorial-muted text-sm">No data</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function BrandCount({ count }: { count: number }) {
  if (!count) return <span className="text-2xs text-editorial-muted/25">-</span>;
  return <span className={`text-xs font-medium ${count >= 3 ? 'text-emerald-700' : count >= 2 ? 'text-navy' : 'text-amber-600'}`}>{count}</span>;
}


// ── Graph View: Entity → Intent Stage → Sub-entity, full viewport ────────

function GraphView({ hierarchy }: { hierarchy: EntityGroup[] }) {
  const fgRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedNode, setSelectedNode] = useState<any>(null);
  const [dimensions, setDimensions] = useState({ w: 900, h: 600 });

  // Track container size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      setDimensions({ w: el.clientWidth, h: el.clientHeight });
    });
    obs.observe(el);
    setDimensions({ w: el.clientWidth, h: el.clientHeight });
    return () => obs.disconnect();
  }, []);

  // Build graph: entity → intent_stage → sub_entity
  const nodes: any[] = [];
  const links: any[] = [];
  const seen = new Set<string>();

  for (const group of hierarchy) {
    const eId = `e:${group.entity}`;
    if (!seen.has(eId)) {
      nodes.push({ id: eId, label: group.entity, type: 'entity', val: 24, color: NODE_COLORS.entity, count: group.total });
      seen.add(eId);
    }

    for (const stage of group.stages) {
      const sId = `s:${group.entity}:${stage.stage}`;
      if (!seen.has(sId)) {
        nodes.push({ id: sId, label: stage.stage, type: 'intent_stage', val: 12, color: NODE_COLORS.intent_stage, count: stage.total });
        links.push({ source: eId, target: sId });
        seen.add(sId);
      }

      for (const sub of stage.subEntities) {
        const subId = `sub:${group.entity}:${stage.stage}:${sub.name}`;
        nodes.push({ id: subId, label: sub.name, type: 'sub_entity', val: 5, color: NODE_COLORS.sub_entity, count: sub.count, brands: sub.brandCounts });
        links.push({ source: sId, target: subId });
      }
    }
  }

  const paintNode = useCallback((node: any, ctx: CanvasRenderingContext2D) => {
    const r = Math.sqrt(node.val) * 2.2;
    const isSelected = selectedNode?.id === node.id;

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = node.color;
    ctx.globalAlpha = isSelected ? 1 : 0.85;
    ctx.fill();
    if (isSelected) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.globalAlpha = 1;

    const fontSize = node.type === 'entity' ? 11 : node.type === 'intent_stage' ? 8 : 6;
    const label = node.label.length > 22 ? node.label.slice(0, 21) + '...' : node.label;
    ctx.font = `${node.type === 'entity' ? 'bold ' : ''}${fontSize}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#1B2A4A';
    ctx.fillText(label, node.x, node.y + r + 2);
  }, [selectedNode]);

  return (
    <div className="flex h-full gap-0">
      <div className="flex-1 border border-cream-border rounded-l overflow-hidden relative" ref={containerRef}>
        {/* Legend */}
        <div className="absolute top-3 left-3 z-10 bg-white/90 border border-cream-border rounded px-3 py-2 flex flex-col gap-1">
          {Object.entries(NODE_COLORS).map(([type, color]) => (
            <span key={type} className="flex items-center gap-1.5 text-2xs text-editorial-muted">
              <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
              {type.replace('_', ' ')}
            </span>
          ))}
        </div>
        <button onClick={() => { fgRef.current?.zoomToFit(400, 40); setSelectedNode(null); }}
          className="absolute top-3 right-3 z-10 bg-white/90 border border-cream-border rounded px-2 py-1 text-2xs text-editorial-muted hover:text-navy">
          Reset
        </button>

        <ForceGraph2D
          ref={fgRef}
          graphData={{ nodes, links }}
          width={dimensions.w}
          height={dimensions.h}
          backgroundColor="#FAF8F5"
          nodeCanvasObject={paintNode}
          nodePointerAreaPaint={(node: any, color: string, ctx: CanvasRenderingContext2D) => {
            ctx.beginPath(); ctx.arc(node.x, node.y, Math.sqrt(node.val) * 2.2 + 4, 0, 2 * Math.PI);
            ctx.fillStyle = color; ctx.fill();
          }}
          linkColor={() => 'rgba(27,42,74,0.15)'}
          linkWidth={(link: any) => {
            const s = typeof link.source === 'object' ? link.source : nodes.find((n) => n.id === link.source);
            return s?.type === 'entity' ? 2 : 1;
          }}
          linkDirectionalArrowLength={3}
          linkDirectionalArrowRelPos={0.9}
          onNodeClick={(node: any) => {
            setSelectedNode(node);
            fgRef.current?.centerAt(node.x, node.y, 400);
            fgRef.current?.zoom(2.5, 400);
          }}
          onBackgroundClick={() => setSelectedNode(null)}
          cooldownTicks={80}
          d3AlphaDecay={0.03}
          d3VelocityDecay={0.25}
        />
      </div>

      {/* Detail panel */}
      <div className="w-56 border border-cream-border border-l-0 rounded-r bg-white overflow-y-auto shrink-0">
        {selectedNode ? (
          <div className="p-4">
            <span className="inline-block w-3 h-3 rounded-full mb-2" style={{ backgroundColor: selectedNode.color }} />
            <p className="text-2xs uppercase tracking-wider text-editorial-muted font-semibold">{selectedNode.type.replace('_', ' ')}</p>
            <h3 className="text-sm font-serif font-bold text-navy mb-1">{selectedNode.label}</h3>
            <p className="text-xs text-editorial-muted mb-3">{selectedNode.count} queries</p>

            {/* Brand breakdown */}
            {selectedNode.brands && (
              <>
                <p className="text-2xs uppercase tracking-wider text-editorial-muted font-semibold mb-2">Brands</p>
                <div className="space-y-1 mb-3">
                  {BRANDS.map((b) => {
                    const c = selectedNode.brands[b] || 0;
                    return (
                      <div key={b} className="flex items-center justify-between text-2xs">
                        <span className={brandColors[b]}>{b}</span>
                        <span className={c > 0 ? 'font-medium text-navy' : 'text-editorial-muted/40'}>{c || '-'}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <p className="text-2xs uppercase tracking-wider text-editorial-muted font-semibold mb-2">Relations</p>
            {links.filter((l) => {
              const sid = typeof l.source === 'object' ? l.source.id : l.source;
              const tid = typeof l.target === 'object' ? l.target.id : l.target;
              return sid === selectedNode.id || tid === selectedNode.id;
            }).map((l, i) => {
              const sid = typeof l.source === 'object' ? l.source.id : l.source;
              const tid = typeof l.target === 'object' ? l.target.id : l.target;
              const otherId = sid === selectedNode.id ? tid : sid;
              const other = nodes.find((n) => n.id === otherId);
              if (!other) return null;
              return (
                <div key={i} className="flex items-center gap-1.5 py-1 border-t border-cream-border/20 cursor-pointer hover:bg-cream-dark/20"
                  onClick={() => {
                    setSelectedNode(other);
                    const gn = fgRef.current?.graphData().nodes.find((nn: any) => nn.id === other.id);
                    if (gn) fgRef.current?.centerAt(gn.x, gn.y, 400);
                  }}>
                  <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: other.color }} />
                  <span className="text-2xs text-editorial-text truncate flex-1">{other.label}</span>
                  <span className="text-2xs text-editorial-muted">{other.count}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-4">
            <p className="section-label text-2xs mb-1">Graph</p>
            <p className="text-xs text-editorial-muted leading-relaxed">
              Entity → Intent Stage → Sub-entity. Click a node to see brand breakdown.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
