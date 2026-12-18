'use client';

/**
 * 2D plan of a virtual warehouse: SVG in meters with pan (drag), zoom (wheel, pinch and buttons) and
 * clickable zones. Vector drawing, so it stays sharp at any zoom level.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Group, Tooltip } from '@mantine/core';
import { IconFocusCentered, IconZoomIn, IconZoomOut } from '@tabler/icons-react';
import type { RouteType } from '../../lib/virtual-warehouse/constants';
import { boundsOf, panViewBox, polygonCentroid, svgPoints, viewBoxFor, zoomViewBox, type Point, type ViewBox } from '../../lib/virtual-warehouse/geometry';
import type { WarehouseDetail } from '../../lib/virtual-warehouse/rules';

export interface PlanView2DProps {
  warehouse: WarehouseDetail;
  visibleRouteTypes: ReadonlySet<RouteType>;
  selectedZoneId: number | null;
  onZoneClick: (zoneId: number | null) => void;
}

export default function PlanView2D({ warehouse, visibleRouteTypes, selectedZoneId, onZoneClick }: PlanView2DProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const home = useMemo(() => {
    const pts: Point[] = [...warehouse.outline, ...warehouse.zones.flatMap((z) => z.polygon), ...warehouse.routes.flatMap((r) => r.points)];
    return viewBoxFor(boundsOf(pts), 3);
  }, [warehouse]);
  const [vb, setVb] = useState<ViewBox>(home);
  useEffect(() => setVb(home), [home]);
  const minW = 4;
  const maxW = home.w * 2;

  /** Screen point -> view-box point. */
  const toPlan = useCallback(
    (clientX: number, clientY: number, box: ViewBox): Point => {
      const svg = svgRef.current;
      if (!svg) return [box.x + box.w / 2, box.y + box.h / 2];
      const r = svg.getBoundingClientRect();
      // preserveAspectRatio xMidYMid meet: uniform scale, centered.
      const s = Math.min(r.width / box.w, r.height / box.h);
      const ox = (r.width - box.w * s) / 2;
      const oy = (r.height - box.h * s) / 2;
      return [box.x + (clientX - r.left - ox) / s, box.y + (clientY - r.top - oy) / s];
    },
    []
  );

  // Wheel zoom (non-passive listener so the page does not scroll).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setVb((box) => zoomViewBox(box, e.deltaY < 0 ? 1.2 : 1 / 1.2, toPlan(e.clientX, e.clientY, box), minW, maxW));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [toPlan, maxW]);

  // Drag to pan, two fingers to zoom; a tap without movement selects.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const pinch = useRef<number | null>(null);

  const scale = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? Math.min(r.width / vb.w, r.height / vb.h) || 1 : 1;
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = 0;
    pinch.current = null;
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, now);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current) {
        const factor = dist / pinch.current;
        setVb((box) => zoomViewBox(box, factor, toPlan((a.x + b.x) / 2, (a.y + b.y) / 2, box), minW, maxW));
      }
      pinch.current = dist;
      moved.current += 10;
      return;
    }
    const dx = now.x - prev.x;
    const dy = now.y - prev.y;
    moved.current += Math.abs(dx) + Math.abs(dy);
    const s = scale();
    setVb((box) => panViewBox(box, dx / s, dy / s));
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (moved.current < 5) {
      // With pointer capture the event target is the SVG itself: find what is under the finger.
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const id = under?.closest('[data-zone-id]')?.getAttribute('data-zone-id');
      onZoneClick(id ? Number(id) : null);
    }
  };

  const zoomBy = (f: number) => setVb((box) => zoomViewBox(box, f, [box.x + box.w / 2, box.y + box.h / 2], minW, maxW));
  const font = Math.max(0.6, Math.min(2.2, vb.w / 60));

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 320 }}>
      <svg
        ref={svgRef}
        data-testid='warehouse-plan-2d'
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio='xMidYMid meet'
        role='img'
        aria-label={`Plano de ${warehouse.name}`}
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'grab', background: '#f4f6f9', borderRadius: 8, userSelect: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {warehouse.outline.length > 2 && <polygon points={svgPoints(warehouse.outline)} fill='#ffffff' stroke='#475569' strokeWidth={0.35} />}
        {warehouse.zones.map((z) => {
          const [cx, cz] = polygonCentroid(z.polygon);
          const on = z.id === selectedZoneId;
          return (
            <g key={z.id} data-zone-id={z.id} style={{ cursor: 'pointer' }}>
              <polygon points={svgPoints(z.polygon)} fill={z.color} fillOpacity={on ? 0.85 : 0.5} stroke={on ? '#111827' : z.color} strokeWidth={on ? 0.35 : 0.15} />
              <circle cx={cx} cy={cz} r={font * 0.85} fill='#ffffff' stroke={z.color} strokeWidth={0.15} />
              <text x={cx} y={cz} fontSize={font} textAnchor='middle' dominantBaseline='central' fontWeight={700} fill='#1f2937' pointerEvents='none'>
                {z.number}
              </text>
            </g>
          );
        })}
        {warehouse.racks.map((r) => (
          <g key={r.id} transform={`translate(${r.x} ${r.z}) rotate(${r.rotation})`} pointerEvents='none'>
            <rect width={r.width} height={r.depth} fill={r.color} fillOpacity={0.75} stroke='#1e293b' strokeWidth={0.08} />
            {r.width > 8 && (
              <text x={r.width / 2} y={r.depth / 2} fontSize={Math.min(font * 0.7, r.depth * 0.6)} textAnchor='middle' dominantBaseline='central' fill='#ffffff'>
                {r.name}
              </text>
            )}
          </g>
        ))}
        {warehouse.routes
          .filter((r) => visibleRouteTypes.has(r.type))
          .map((r) => (
            <polyline key={r.id} points={svgPoints(r.points)} fill='none' stroke={r.color} strokeWidth={0.4} strokeLinejoin='round' strokeDasharray='1.2 0.8' pointerEvents='none'>
              <animate attributeName='stroke-dashoffset' from='4' to='0' dur='1s' repeatCount='indefinite' />
            </polyline>
          ))}
      </svg>
      <Group gap={6} style={{ position: 'absolute', right: 8, top: 8 }}>
        <Tooltip label='Acercar'>
          <ActionIcon size='lg' variant='default' aria-label='Acercar' onClick={() => zoomBy(1.4)}>
            <IconZoomIn size={18} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label='Alejar'>
          <ActionIcon size='lg' variant='default' aria-label='Alejar' onClick={() => zoomBy(1 / 1.4)}>
            <IconZoomOut size={18} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label='Ver todo'>
          <ActionIcon size='lg' variant='default' aria-label='Ver todo' onClick={() => setVb(home)}>
            <IconFocusCentered size={18} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </div>
  );
}
