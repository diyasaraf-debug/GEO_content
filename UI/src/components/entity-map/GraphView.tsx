import { useEffect, useState, useRef, useCallback } from 'react';
import ForceGraph2D from 'react-force-graph-2d';
import { fetchEntityGraph } from '../../lib/api';

const nodeColors: Record<string, string> = {
  entity: '#1B2A4A',
  slot: '#8B3A3A',
  brand: '#D97706',
  answer: '#059669',
};

const groupColors: Record<string, string> = {
  Mamaearth: '#059669',
  "Dr. Sheth's": '#3B82F6',
  'The Derma Co': '#7C3AED',
  Aqualogica: '#0891B2',
  en: '#059669',
  hinglish: '#7C3AED',
  entity: '#1B2A4A',
  brand: '#D97706',
};

interface GraphData {
  nodes: any[];
  links: any[];
}

interface Props {
  entities: any[];
}

export default function GraphView({ entities: _ }: Props) {
  const [graphData, setGraphData] = useState<GraphData>({ nodes: [], links: [] });
  const [loading, setLoading] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<any>(null);

  useEffect(() => {
    fetchEntityGraph()
      .then((data) => {
        setGraphData({
          nodes: data.nodes.map((n: any) => ({
            ...n,
            color: nodeColors[n.type] || '#9B8E7E',
            val: n.type === 'entity' ? 8 : n.type === 'brand' ? 6 : n.type === 'slot' ? 4 : 2,
          })),
          links: data.edges.map((e: any) => ({
            source: e.source,
            target: e.target,
            type: e.type,
          })),
        });
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const handleNodeClick = useCallback((node: any) => {
    if (fgRef.current) {
      fgRef.current.centerAt(node.x, node.y, 500);
      fgRef.current.zoom(2.5, 500);
    }
  }, []);

  const paintNode = useCallback((node: any, ctx: CanvasRenderingContext2D) => {
    const r = node.type === 'entity' ? 12 : node.type === 'brand' ? 10 : node.type === 'slot' ? 7 : 5;
    const color = groupColors[node.brand] || groupColors[node.group] || nodeColors[node.type] || '#9B8E7E';

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();

    if (node.type === 'entity' || node.type === 'brand') {
      ctx.strokeStyle = '#FAF8F5';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Label
    const label = node.label || '';
    const fontSize = node.type === 'entity' ? 11 : node.type === 'brand' ? 10 : 8;
    ctx.font = `${node.type === 'entity' || node.type === 'brand' ? 'bold ' : ''}${fontSize}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#1B2A4A';
    ctx.fillText(label.length > 25 ? label.slice(0, 24) + '…' : label, node.x, node.y + r + 3);
  }, []);

  if (loading) {
    return <div className="py-16 text-center text-editorial-muted text-sm">Loading graph...</div>;
  }

  if (graphData.nodes.length === 0) {
    return (
      <div className="border border-cream-border rounded py-16 text-center text-editorial-muted text-sm bg-white">
        No entities to visualize. Run the pipeline first.
      </div>
    );
  }

  return (
    <div className="border border-cream-border rounded overflow-hidden bg-white" ref={containerRef}>
      <div className="px-5 py-3 border-b border-cream-border bg-cream-dark flex items-center gap-4">
        <span className="section-label text-2xs">Knowledge Graph</span>
        <div className="flex items-center gap-4 ml-4">
          {[
            { label: 'Entity', color: nodeColors.entity },
            { label: 'Slot', color: nodeColors.slot },
            { label: 'Brand', color: nodeColors.brand },
            { label: 'Answer', color: nodeColors.answer },
          ].map(({ label, color }) => (
            <span key={label} className="flex items-center gap-1.5 text-xs text-editorial-muted">
              <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
              {label}
            </span>
          ))}
        </div>
      </div>
      <ForceGraph2D
        ref={fgRef}
        graphData={graphData}
        width={containerRef.current?.clientWidth || 880}
        height={500}
        backgroundColor="#FAF8F5"
        nodeCanvasObject={paintNode}
        nodePointerAreaPaint={(node: any, color: string, ctx: CanvasRenderingContext2D) => {
          const r = node.type === 'entity' ? 12 : 8;
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 4, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        linkColor={() => '#DDD5C8'}
        linkWidth={1}
        linkDirectionalArrowLength={4}
        linkDirectionalArrowRelPos={0.9}
        onNodeClick={handleNodeClick}
        cooldownTicks={60}
        d3AlphaDecay={0.04}
        d3VelocityDecay={0.3}
      />
    </div>
  );
}
