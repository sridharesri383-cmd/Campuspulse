/** Schematic campus map drawn from real coordinates (1 SVG unit = 1 metre). No map tiles needed. */
import { useRef, type PointerEvent } from 'react';
import { centroid, projector } from '../../shared/geo';
import type { Fence, LngLat, Zone } from '../../shared/types';
import { ZONE_STYLE } from './ui';

export interface Dot { id: string; position: LngLat; zone: Zone; label: string }
interface Props {
  fence: Pick<Fence, 'vertices' | 'graceMeters'>; dots?: Dot[]; selected?: string; onSelect?(id: string): void;
  /** Editor mode */
  origin?: LngLat; onMove?(index: number, p: LngLat): void; onInsert?(afterIndex: number, p: LngLat): void; onPick?(p: LngLat): void; activeVertex?: number; onVertex?(i: number): void;
  className?: string;
}
export function CampusMap({ fence, dots = [], selected, onSelect, origin, onMove, onInsert, onPick, activeVertex, onVertex, className = '' }: Props) {
  const o = origin ?? centroid(fence.vertices);
  const { toXY, toLngLat } = projector(o);
  const flip = (p: LngLat): [number, number] => { const [x, y] = toXY(p); return [x, -y]; };
  const ring = fence.vertices.map(flip);
  // The view fits the boundary (plus any nearby dots). The editor keeps a fixed view while dragging.
  const pts = onMove ? [] : [...ring, ...dots.map((d) => flip(d.position)).filter(([x, y]) => Math.hypot(x, y) < 600)];
  const reach = onMove ? 300 : Math.max(120, ...pts.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y)))) + fence.graceMeters + 20;
  const points = ring.map((p) => p.join(',')).join(' ');
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);
  const at = (e: PointerEvent | React.MouseEvent): LngLat => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return toLngLat([p.x, -p.y]);
  };
  const u = reach / 200; // size unit so markers look the same at any zoom
  return (
    <svg ref={svg} viewBox={`${-reach} ${-reach} ${reach * 2} ${reach * 2}`} className={`aspect-square w-full touch-none rounded-xl bg-navy ${className}`} role="img" aria-label={`Campus boundary map with ${fence.vertices.length} boundary points`}
      onPointerMove={(e) => dragging.current !== null && onMove?.(dragging.current, at(e))} onPointerUp={() => (dragging.current = null)} onClick={(e) => onPick?.(at(e))}>
      <defs><pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="var(--color-brand-glow)" strokeOpacity=".12" strokeWidth={u * 0.6} /></pattern></defs>
      <rect x={-reach} y={-reach} width={reach * 2} height={reach * 2} fill="url(#grid)" />
      {/* A round-joined stroke of twice the grace distance is exactly the buffer area. */}
      <polygon points={points} fill="none" stroke="var(--color-status-grace)" strokeOpacity=".28" strokeWidth={fence.graceMeters * 2} strokeLinejoin="round" />
      <polygon points={points} fill="var(--color-brand-hover)" fillOpacity=".72" stroke="var(--color-brand-glow)" strokeWidth={u * 1.8} strokeLinejoin="round" />
      {onMove && ring.map(([x, y], i) => {
        const [nx, ny] = ring[(i + 1) % ring.length];
        return <circle key={`m${i}`} cx={(x + nx) / 2} cy={(y + ny) / 2} r={u * 3} fill="var(--color-ink)" stroke="var(--color-brand-glow)" strokeWidth={u} className="cursor-copy"
          onClick={(e) => { e.stopPropagation(); onInsert?.(i, toLngLat([(x + nx) / 2, -(y + ny) / 2])); }}><title>Add a point here</title></circle>;
      })}
      {onMove && ring.map(([x, y], i) => (
        <g key={i} className="cursor-grab" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => { dragging.current = i; (e.currentTarget.ownerSVGElement!).setPointerCapture(e.pointerId); onVertex?.(i); }}>
          <circle cx={x} cy={y} r={u * 7} fill={activeVertex === i ? 'var(--color-status-grace)' : 'var(--color-brand)'} stroke="var(--color-surface-card)" strokeWidth={u * 1.2} />
          <text x={x} y={y} dy=".35em" textAnchor="middle" fill="var(--color-surface-card)" fontSize={u * 7} fontWeight="700">{i + 1}</text>
        </g>
      ))}
      {dots.map((d) => {
        const [rx, ry] = flip(d.position), far = Math.max(Math.abs(rx), Math.abs(ry)) > reach - u * 8;
        const clamp = (v: number) => Math.max(-reach + u * 8, Math.min(reach - u * 8, v));
        return (
          <g key={d.id} className={onSelect ? 'cursor-pointer' : ''} onClick={onSelect && ((e) => { e.stopPropagation(); onSelect(d.id); })}>
            <title>{d.label}{far ? ' (beyond map edge)' : ''}</title>
            {selected === d.id && <circle cx={clamp(rx)} cy={clamp(ry)} r={u * 11} fill="none" stroke="var(--color-surface-card)" strokeWidth={u * 1.5} />}
            <circle cx={clamp(rx)} cy={clamp(ry)} r={u * 5.5} fill={ZONE_STYLE[d.zone].color} stroke="var(--color-surface-card)" strokeWidth={u * 1.5} strokeDasharray={far ? u * 3 : undefined} />
          </g>
        );
      })}
      <g transform={`translate(${-reach + u * 10} ${reach - u * 12})`} fill="var(--color-border-strong)" fontSize={u * 8}>
        <path d={`M0 0H50`} stroke="var(--color-border-strong)" strokeWidth={u * 1.5} /><text x="0" y={-u * 4}>50 m</text>
      </g>
      <text x={reach - u * 10} y={-reach + u * 14} textAnchor="end" fill="var(--color-border-strong)" fontSize={u * 9} fontWeight="700">N ↑</text>
    </svg>
  );
}
