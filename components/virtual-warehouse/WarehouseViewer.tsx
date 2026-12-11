'use client';

/**
 * Viewer of one warehouse: 2D plan, 3D view and walkthrough, with route toggles, legend and the zone
 * card. Receives the warehouse already loaded (WarehouseModule fetches it), so it has no network code.
 */
import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ActionIcon, Alert, Badge, Button, Card, Checkbox, Grid, Group, Loader, Progress, SegmentedControl, Select, Stack, Switch, Text } from '@mantine/core';
import { IconPlayerPause, IconPlayerPlay, IconRotateClockwise } from '@tabler/icons-react';
import {
  PLAN_KIND_LABEL,
  ROUTE_TYPES,
  ROUTE_TYPE_LABEL,
  WALK_SPEEDS,
  ZONE_CATEGORY_COLOR,
  ZONE_CATEGORY_LABEL,
  type RouteType,
  type ZoneCategory,
} from '../../lib/virtual-warehouse/constants';
import { routeStops } from '../../lib/virtual-warehouse/geometry';
import type { WarehouseDetail } from '../../lib/virtual-warehouse/rules';
import PlanView2D from './PlanView2D';
import ZonePanel from './ZonePanel';
import type { CameraMode, WalkProgress } from './Warehouse3D';

// three.js only loads when the 3D view or the walkthrough opens (own chunk, never on the server).
const Warehouse3D = dynamic(() => import('./Warehouse3D'), {
  ssr: false,
  loading: () => (
    <Group justify='center' align='center' h='100%'>
      <Loader />
    </Group>
  ),
});

type View = '2d' | '3d' | 'walk';

export default function WarehouseViewer({ warehouse, initialView = '2d' }: { warehouse: WarehouseDetail; initialView?: View }) {
  const [view, setView] = useState<View>(initialView);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const presentTypes = useMemo(() => ROUTE_TYPES.filter((t) => warehouse.routes.some((r) => r.type === t)), [warehouse]);
  const [visible, setVisible] = useState<Set<RouteType>>(() => new Set(presentTypes));
  const [showWalls, setShowWalls] = useState(true);

  const [walkRouteId, setWalkRouteId] = useState<number | null>(warehouse.routes[0]?.id ?? null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [cameraMode, setCameraMode] = useState<CameraMode>('guided');
  const [restartKey, setRestartKey] = useState(0);
  const [progress, setProgress] = useState<WalkProgress>({ fraction: 0, zoneId: null, done: false });

  const zoneById = useMemo(() => new Map(warehouse.zones.map((z) => [z.id, z])), [warehouse]);
  const selectedZone = selectedZoneId !== null ? (zoneById.get(selectedZoneId) ?? null) : null;
  const walkRoute = warehouse.routes.find((r) => r.id === walkRouteId) ?? null;
  const walkStops = useMemo(
    () => (walkRoute ? routeStops(walkRoute.points, warehouse.zones.map((z) => ({ id: z.id, polygon: z.polygon }))) : []),
    [walkRoute, warehouse]
  );
  const stopZone = progress.zoneId !== null ? (zoneById.get(progress.zoneId) ?? null) : null;
  const categories = useMemo(() => [...new Set(warehouse.zones.map((z) => z.category))] as ZoneCategory[], [warehouse]);

  const toggleType = (t: RouteType, on: boolean) =>
    setVisible((prev) => {
      const next = new Set(prev);
      if (on) next.add(t);
      else next.delete(t);
      return next;
    });

  const restart = () => {
    setRestartKey((k) => k + 1);
    setProgress({ fraction: 0, zoneId: null, done: false });
    setPlaying(true);
  };

  return (
    <Stack gap='md'>
      {warehouse.invalidRows > 0 && (
        <Alert color='yellow' title='Datos incompletos'>
          {warehouse.invalidRows} elemento(s) de la bodega tienen una geometría no válida y no se muestran.
        </Alert>
      )}
      <SegmentedControl
        fullWidth
        size='md'
        value={view}
        onChange={(v) => {
          setView(v as View);
          setPlaying(false);
        }}
        data={[
          { value: '2d', label: 'Plano 2D' },
          { value: '3d', label: 'Vista 3D' },
          { value: 'walk', label: 'Recorrido' },
        ]}
        data-testid='warehouse-view'
      />

      {view === 'walk' && (
        <Card withBorder radius='md' p='md'>
          <Stack gap='sm'>
            <Select
              label='Ruta del recorrido'
              size='md'
              allowDeselect={false}
              data={warehouse.routes.map((r) => ({ value: String(r.id), label: `${ROUTE_TYPE_LABEL[r.type]} · ${r.name}` }))}
              value={walkRouteId !== null ? String(walkRouteId) : null}
              onChange={(v) => {
                setWalkRouteId(v ? Number(v) : null);
                setProgress({ fraction: 0, zoneId: null, done: false });
                setPlaying(false);
              }}
              comboboxProps={{ withinPortal: true }}
              data-testid='warehouse-walk-route'
            />
            <Group gap='sm' wrap='wrap'>
              <Button
                size='md'
                leftSection={playing ? <IconPlayerPause size={18} /> : <IconPlayerPlay size={18} />}
                onClick={() => (progress.done ? restart() : setPlaying((p) => !p))}
                disabled={!walkRoute}
                data-testid='warehouse-walk-play'
              >
                {playing ? 'Pausar' : progress.done ? 'Repetir' : 'Reproducir'}
              </Button>
              <ActionIcon size={42} variant='default' aria-label='Reiniciar' onClick={restart} disabled={!walkRoute}>
                <IconRotateClockwise size={18} />
              </ActionIcon>
              <SegmentedControl
                size='sm'
                value={String(speed)}
                onChange={(v) => setSpeed(Number(v))}
                data={WALK_SPEEDS.map((s) => ({ value: String(s), label: `${String(s).replace('.', ',')}×` }))}
                aria-label='Velocidad'
              />
              <SegmentedControl
                size='sm'
                value={cameraMode}
                onChange={(v) => setCameraMode(v as CameraMode)}
                data={[
                  { value: 'guided', label: 'Guiado' },
                  { value: 'first_person', label: 'Primera persona' },
                ]}
                aria-label='Cámara'
              />
            </Group>
            <Progress value={progress.fraction * 100} size='sm' aria-label='Avance del recorrido' />
            {walkRoute && (
              <Text size='sm' c='dimmed'>
                {walkRoute.description ?? walkRoute.name} · {walkRoute.length.toLocaleString('es-CO', { maximumFractionDigits: 0 })} m ·{' '}
                {walkStops.length} parada(s): {walkStops.map((s) => zoneById.get(s.zoneId)?.number).join(', ')}
              </Text>
            )}
          </Stack>
        </Card>
      )}

      <Grid gutter='md'>
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Card withBorder radius='md' p={0} style={{ height: 'min(70vh, 620px)', minHeight: 340, position: 'relative', overflow: 'hidden' }}>
            {view === '2d' ? (
              <PlanView2D warehouse={warehouse} visibleRouteTypes={visible} selectedZoneId={selectedZoneId} onZoneClick={setSelectedZoneId} />
            ) : (
              <Warehouse3D
                warehouse={warehouse}
                visibleRouteTypes={visible}
                showWalls={showWalls}
                selectedZoneId={view === 'walk' ? progress.zoneId : selectedZoneId}
                onZoneClick={setSelectedZoneId}
                mode={view === 'walk' ? 'walk' : 'orbit'}
                walkRouteId={walkRouteId}
                playing={playing}
                speed={speed}
                cameraMode={cameraMode}
                restartKey={restartKey}
                onWalkProgress={(p) => {
                  setProgress(p);
                  if (p.done) setPlaying(false);
                }}
              />
            )}
            {view === 'walk' && stopZone && (
              <div style={{ position: 'absolute', left: 8, right: 8, bottom: 8, maxWidth: 420 }}>
                <ZonePanel zone={stopZone} compact />
              </div>
            )}
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack gap='md'>
            {selectedZone && view !== 'walk' ? (
              <ZonePanel zone={selectedZone} onClose={() => setSelectedZoneId(null)} />
            ) : view !== 'walk' ? (
              <Text size='sm' c='dimmed'>
                Toque una zona del plano para ver su ficha.
              </Text>
            ) : null}
            <Card withBorder radius='md' p='md'>
              <Text fw={700} mb='xs'>
                Rutas
              </Text>
              <Stack gap={6}>
                {presentTypes.map((t) => {
                  const color = warehouse.routes.find((r) => r.type === t)?.color ?? '#888888';
                  return (
                    <Checkbox
                      key={t}
                      size='md'
                      checked={visible.has(t)}
                      onChange={(e) => toggleType(t, e.currentTarget.checked)}
                      label={
                        <Group gap={6} wrap='nowrap'>
                          <span style={{ width: 18, height: 4, background: color, borderRadius: 2, display: 'inline-block' }} />
                          {ROUTE_TYPE_LABEL[t]}
                        </Group>
                      }
                    />
                  );
                })}
                {view !== '2d' && <Switch size='md' mt={4} checked={showWalls} onChange={(e) => setShowWalls(e.currentTarget.checked)} label='Muros' />}
              </Stack>
            </Card>
            <Card withBorder radius='md' p='md'>
              <Text fw={700} mb='xs'>
                Zonas
              </Text>
              <Group gap={6}>
                {categories.map((c) => (
                  <Badge key={c} variant='light' color={ZONE_CATEGORY_COLOR[c]} autoContrast leftSection={<span style={{ width: 8, height: 8, borderRadius: 4, background: ZONE_CATEGORY_COLOR[c], display: 'inline-block' }} />}>
                    {ZONE_CATEGORY_LABEL[c]}
                  </Badge>
                ))}
              </Group>
              <Stack gap={2} mt='sm'>
                {warehouse.zones.map((z) => (
                  <Text
                    key={z.id}
                    size='sm'
                    role='button'
                    tabIndex={0}
                    onClick={() => setSelectedZoneId(z.id)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSelectedZoneId(z.id)}
                    style={{ cursor: 'pointer', fontWeight: z.id === selectedZoneId ? 700 : 400 }}
                  >
                    <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: z.color, marginRight: 6 }} />
                    {z.number}. {z.name}
                  </Text>
                ))}
              </Stack>
            </Card>
            <Card withBorder radius='md' p='md'>
              <Text fw={700} mb='xs'>
                Planos
              </Text>
              <Stack gap={6}>
                {warehouse.plans.map((p) => (
                  <div key={p.id}>
                    <Text size='sm' fw={600}>
                      {p.code} · {p.title}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      {PLAN_KIND_LABEL[p.kind]}
                      {p.scale ? ` · escala ${p.scale}` : ''}
                      {p.date ? ` · ${p.date}` : ''}
                    </Text>
                  </div>
                ))}
              </Stack>
              {warehouse.notes && (
                <Text size='xs' c='dimmed' mt='sm'>
                  {warehouse.notes}
                </Text>
              )}
            </Card>
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
