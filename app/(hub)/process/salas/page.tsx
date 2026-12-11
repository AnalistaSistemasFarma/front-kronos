'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Flex,
  Group,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconBuilding,
  IconCalendarPlus,
  IconCheck,
  IconChevronRight,
  IconDoor,
  IconLock,
  IconPlus,
  IconRefresh,
  IconRepeat,
  IconTrash,
} from '@tabler/icons-react';
import BookingDrawer, { type RoomOption } from '../../../../components/rooms/BookingDrawer';
import RoomFormModal from '../../../../components/rooms/RoomFormModal';
import { formatTime12h } from '../../../../lib/rooms/dates';

/**
 * Rooms module (/process/salas): daily occupancy of the meeting rooms,
 * bookings (single and recurring) and cancellation. Replaces the
 * salas.gsslatam.com dashboard using SynerLink login and permissions.
 *
 * Permissions (lib/rooms/permissions.ts): '/process/salas' view,
 * '/process/salas/reservar' book and cancel own, '/process/salas/admin'
 * cancel others'. Graph only runs on the server (app/api/rooms/**).
 * Sites (sedes): the user picks one; rooms are created and deleted only by
 * the room managers (lib/rooms/managers.ts), via app/api/rooms/catalog.
 * The URL stays in Spanish because it is the menu route users see.
 */

type Level = 'view' | 'book' | 'admin';

interface SiteOption {
  id: number;
  name: string;
}

interface ModuleRoom extends RoomOption {
  siteId: number;
  siteName: string;
}

interface ModuleConfig {
  level: Level | null;
  canManageRooms?: boolean;
  catalogReady?: boolean;
  sites?: SiteOption[];
  configured?: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string;
  today?: string;
  rooms?: ModuleRoom[];
}

const ALL_SITES = 'all';

interface RoomEvent {
  id: string;
  startTime: string;
  endTime: string;
  subject: string;
  organizer: string | null;
  isPrivate: boolean;
  isSeries: boolean;
  cancellable: boolean;
}

interface RoomOccupancy {
  id: string;
  name: string;
  siteId: number;
  siteName: string;
  events: RoomEvent[];
  error: string | null;
}

interface Notice {
  color: 'green' | 'red' | 'yellow';
  text: string;
}

interface PendingCancel {
  room: RoomOccupancy;
  event: RoomEvent;
}

function longDate(date: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** Is the meeting happening right now? (today only) */
function isOngoing(e: RoomEvent, isToday: boolean): boolean {
  if (!isToday) return false;
  const now = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Bogota',
  }).format(new Date());
  return e.startTime <= now && now < e.endTime;
}

export default function RoomsPage() {
  const { data: session } = useSession();
  const [config, setConfig] = useState<ModuleConfig | null>(null);
  const [date, setDate] = useState('');
  const [occupancy, setOccupancy] = useState<RoomOccupancy[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [drawer, setDrawer] = useState<{ open: boolean; room: string | null }>({ open: false, room: null });
  const [pendingCancel, setPendingCancel] = useState<PendingCancel | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [site, setSite] = useState<string>(ALL_SITES);
  const [roomFormOpen, setRoomFormOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<RoomOccupancy | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadConfig = useCallback(async (keepDate: boolean) => {
    try {
      const res = await fetch('/api/rooms/config', { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo verificar el acceso al módulo.');
      const json = (await res.json()) as ModuleConfig;
      setConfig(json);
      if (json.today && !keepDate) setDate(json.today);
      // With a single site there is nothing to choose: select it directly.
      if (!keepDate && json.sites?.length === 1) setSite(String(json.sites[0].id));
      if (!json.level) setLoading(false);
    } catch (err) {
      setConfig({ level: null });
      setNotice({ color: 'red', text: err instanceof Error ? err.message : 'Error inesperado.' });
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session) void loadConfig(false);
  }, [session, loadConfig]);

  const load = useCallback(async (day: string, siteFilter: string = ALL_SITES) => {
    if (!day) return;
    setRefreshing(true);
    try {
      const q = new URLSearchParams({ date: day });
      if (siteFilter !== ALL_SITES) q.set('site', siteFilter);
      const res = await fetch(`/api/rooms/occupancy?${q}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar la ocupación.');
      setOccupancy(json.rooms ?? []);
    } catch (err) {
      setNotice({ color: 'red', text: err instanceof Error ? err.message : 'Error inesperado.' });
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (config?.level && config.configured && date) void load(date, site);
    else if (config?.level && config.configured === false) setLoading(false);
  }, [config, date, site, load]);

  const confirmDeleteRoom = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/rooms/catalog/${encodeURIComponent(pendingDelete.id)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ color: 'red', text: json.error ?? 'No se pudo eliminar la sala.' });
      } else {
        setNotice({ color: 'green', text: `Sala «${pendingDelete.name}» eliminada del módulo.` });
        await loadConfig(true);
      }
    } catch {
      setNotice({ color: 'red', text: 'No se pudo conectar con el servidor.' });
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const confirmCancel = async (scope: 'day' | 'series') => {
    if (!pendingCancel) return;
    setCancelling(true);
    try {
      const q = new URLSearchParams({ room: pendingCancel.room.id, date, scope });
      const res = await fetch(`/api/rooms/bookings/${encodeURIComponent(pendingCancel.event.id)}?${q}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ color: res.status === 423 ? 'yellow' : 'red', text: json.error ?? 'No se pudo cancelar.' });
      } else {
        setNotice({
          color: 'green',
          text: scope === 'series' ? 'Se canceló toda la serie.' : 'Se canceló la reunión de este día.',
        });
        void load(date, site);
      }
    } catch {
      setNotice({ color: 'red', text: 'No se pudo conectar con el servidor.' });
    } finally {
      setCancelling(false);
      setPendingCancel(null);
    }
  };

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    { title: 'Salas', href: '#' },
  ].map((item, index) =>
    item.href !== '#' ? (
      <Link key={index} href={item.href} passHref>
        <Anchor component="span" size="sm">
          {item.title}
        </Anchor>
      </Link>
    ) : (
      <Text key={index} component="span" size="sm" c="dimmed">
        {item.title}
      </Text>
    )
  );

  if (!config || (loading && config.level && occupancy.length === 0 && !notice)) {
    return (
      <Group justify="center" mt="xl">
        <Loader />
      </Group>
    );
  }

  if (!config.level) {
    return (
      <Alert color="red" title="Salas" mt="md">
        {notice?.text ?? 'No tiene acceso a este módulo.'}
      </Alert>
    );
  }

  const userCanBook = config.level === 'book' || config.level === 'admin';
  const canManage = Boolean(config.canManageRooms);
  const today = config.today ?? date;
  const isToday = date === today;
  const sites = config.sites ?? [];
  const siteRooms = (config.rooms ?? []).filter((r) => site === ALL_SITES || String(r.siteId) === site);
  const selectedSiteName = sites.find((s) => String(s.id) === site)?.name ?? null;
  const showSiteOnCards = site === ALL_SITES && sites.length > 1;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
        <Card shadow="sm" p="xl" radius="md" withBorder mb="md">
          <Breadcrumbs separator={<IconChevronRight size={16} />} className="mb-4">
            {breadcrumbItems}
          </Breadcrumbs>

          <Flex justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <div>
              <Title order={1} className="text-3xl font-bold mb-2 flex items-center gap-3">
                <IconDoor size={32} className="text-blue-600" />
                Salas de reuniones
              </Title>
              <Text size="lg" c="dimmed">
                Ocupación y reservas de las salas de reuniones
              </Text>
            </div>
            <Group gap="sm">
              {canManage && (
                <Button
                  variant="light"
                  leftSection={<IconPlus size={18} />}
                  onClick={() => setRoomFormOpen(true)}
                  disabled={!config.catalogReady}
                  title={config.catalogReady ? undefined : 'Falta crear el catálogo de salas en la base de datos.'}
                >
                  Crear sala
                </Button>
              )}
              {userCanBook && config.configured && siteRooms.length > 0 && (
                <Button leftSection={<IconCalendarPlus size={18} />} onClick={() => setDrawer({ open: true, room: null })}>
                  Reservar
                </Button>
              )}
            </Group>
          </Flex>

          <Group mt="md" gap="sm" align="flex-end" wrap="wrap">
            {sites.length > 1 && (
              <Select
                label="Sede"
                leftSection={<IconBuilding size={16} />}
                data={[
                  { value: ALL_SITES, label: 'Todas las sedes' },
                  ...sites.map((s) => ({ value: String(s.id), label: s.name })),
                ]}
                value={site}
                onChange={(v) => setSite(v ?? ALL_SITES)}
                allowDeselect={false}
                style={{ minWidth: 200 }}
              />
            )}
            <TextInput
              type="date"
              label="Fecha"
              value={date}
              onChange={(e) => e.currentTarget.value && setDate(e.currentTarget.value)}
              style={{ minWidth: 170 }}
            />
            <Button variant="light" onClick={() => setDate(today)} disabled={isToday}>
              Hoy
            </Button>
            <Tooltip label="Refrescar">
              <ActionIcon variant="light" size="lg" onClick={() => load(date, site)} loading={refreshing} aria-label="Refrescar">
                <IconRefresh size={18} />
              </ActionIcon>
            </Tooltip>
          </Group>
          {date && (
            <Text size="sm" c="dimmed" mt="xs" tt="capitalize">
              {longDate(date)}
              {sites.length === 1 ? ` · ${sites[0].name}` : ''}
            </Text>
          )}
        </Card>

        {canManage && config.catalogReady === false && (
          <Alert color="yellow" icon={<IconAlertTriangle size={16} />} mb="md" variant="light">
            El catálogo de salas aún no está creado en la base de datos: por ahora se muestran las salas configuradas en
            el servidor y no se pueden crear ni eliminar salas.
          </Alert>
        )}

        {config.readOnly && (
          <Alert color="yellow" icon={<IconLock size={16} />} mb="md" variant="light">
            {config.readOnlyMessage}
          </Alert>
        )}
        {config.configured === false && (
          <Alert color="red" icon={<IconAlertTriangle size={16} />} mb="md" variant="light">
            El módulo de salas no está configurado en este ambiente.
          </Alert>
        )}
        {notice && (
          <Alert
            color={notice.color}
            icon={notice.color === 'green' ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />}
            mb="md"
            variant="light"
            withCloseButton
            onClose={() => setNotice(null)}
          >
            {notice.text}
          </Alert>
        )}

        {!loading && occupancy.length === 0 && (
          <Alert color="gray" variant="light" mb="md">
            {canManage ? 'No hay salas en esta sede. Use «Crear sala» para agregar una.' : 'No hay salas en esta sede.'}
          </Alert>
        )}

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {occupancy.map((room) => {
            const busyNow = room.events.some((e) => isOngoing(e, isToday));
            return (
              <Card key={room.id} shadow="sm" radius="md" withBorder p="lg">
                <Group justify="space-between" mb="sm" wrap="nowrap">
                  <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                    <IconDoor size={20} />
                    <div style={{ minWidth: 0 }}>
                      <Text fw={600} truncate>
                        {room.name}
                      </Text>
                      {showSiteOnCards && (
                        <Text size="xs" c="dimmed" truncate>
                          {room.siteName}
                        </Text>
                      )}
                    </div>
                  </Group>
                  <Group gap={4} wrap="nowrap">
                    <Badge color={busyNow ? 'red' : 'green'} variant="light">
                      {busyNow ? 'Ocupada ahora' : isToday ? 'Libre ahora' : `${room.events.length} reuniones`}
                    </Badge>
                    {canManage && config.catalogReady && (
                      <Tooltip label="Eliminar sala">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={() => setPendingDelete(room)}
                          aria-label={`Eliminar sala ${room.name}`}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Group>

                {room.error ? (
                  <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
                    {room.error}
                  </Alert>
                ) : room.events.length === 0 ? (
                  <Text size="sm" c="dimmed">
                    Sin reuniones este día.
                  </Text>
                ) : (
                  <Stack gap="xs">
                    {room.events.map((e) => (
                      <Card
                        key={`${e.id}-${e.startTime}`}
                        p="sm"
                        radius="sm"
                        withBorder
                        style={{
                          backgroundColor: isOngoing(e, isToday)
                            ? 'var(--mantine-color-red-light)'
                            : 'var(--mantine-color-default)',
                        }}
                      >
                        <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                          <div style={{ minWidth: 0 }}>
                            <Text size="sm" fw={600}>
                              {formatTime12h(e.startTime)} – {formatTime12h(e.endTime)}
                            </Text>
                            <Text size="sm" lineClamp={2} c={e.isPrivate ? 'dimmed' : undefined}>
                              {e.isPrivate && <IconLock size={12} style={{ marginRight: 4 }} />}
                              {e.subject}
                            </Text>
                            {e.organizer && (
                              <Text size="xs" c="dimmed" truncate>
                                {e.organizer}
                              </Text>
                            )}
                          </div>
                          <Group gap={4} wrap="nowrap">
                            {e.isSeries && (
                              <Tooltip label="Parte de una serie">
                                <Badge variant="light" color="grape" size="sm" leftSection={<IconRepeat size={12} />}>
                                  Serie
                                </Badge>
                              </Tooltip>
                            )}
                            {e.cancellable && (
                              <Tooltip label="Cancelar">
                                <ActionIcon
                                  variant="subtle"
                                  color="red"
                                  onClick={() => setPendingCancel({ room, event: e })}
                                  aria-label="Cancelar reunión"
                                >
                                  <IconTrash size={16} />
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </Group>
                        </Group>
                      </Card>
                    ))}
                  </Stack>
                )}

                {userCanBook && config.configured && (
                  <Button
                    variant="subtle"
                    size="xs"
                    mt="sm"
                    leftSection={<IconCalendarEvent size={14} />}
                    onClick={() => setDrawer({ open: true, room: room.id })}
                  >
                    Reservar esta sala
                  </Button>
                )}
              </Card>
            );
          })}
        </SimpleGrid>
      </div>

      {canManage && (
        <RoomFormModal
          opened={roomFormOpen}
          onClose={() => setRoomFormOpen(false)}
          siteNames={sites.map((s) => s.name)}
          initialSite={selectedSiteName}
          onCreated={(text) => {
            setRoomFormOpen(false);
            setNotice({ color: 'green', text });
            void loadConfig(true);
          }}
        />
      )}

      <Modal opened={Boolean(pendingDelete)} onClose={() => setPendingDelete(null)} title="Eliminar sala" centered>
        {pendingDelete && (
          <Stack gap="sm">
            <Text size="sm">
              ¿Eliminar «{pendingDelete.name}» ({pendingDelete.siteName}) del módulo? Dejará de verse y no se podrá
              reservar desde SynerLink. No se borra el buzón de la sala ni sus reuniones en Microsoft 365.
            </Text>
            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={() => setPendingDelete(null)} disabled={deleting}>
                Volver
              </Button>
              <Button color="red" loading={deleting} onClick={confirmDeleteRoom} leftSection={<IconTrash size={16} />}>
                Eliminar sala
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {userCanBook && siteRooms.length > 0 && (
        <BookingDrawer
          opened={drawer.open}
          onClose={() => setDrawer({ open: false, room: null })}
          rooms={siteRooms}
          today={today}
          initialDate={date}
          initialRoom={drawer.room}
          readOnly={Boolean(config.readOnly)}
          readOnlyMessage={config.readOnlyMessage ?? ''}
          onBooked={(text) => {
            setDrawer({ open: false, room: null });
            setNotice({ color: 'green', text });
            void load(date, site);
          }}
        />
      )}

      <Modal opened={Boolean(pendingCancel)} onClose={() => setPendingCancel(null)} title="Cancelar reunión" centered>
        {pendingCancel && (
          <Stack gap="sm">
            {config.readOnly && (
              <Alert color="yellow" icon={<IconLock size={16} />} variant="light">
                {config.readOnlyMessage}
              </Alert>
            )}
            <Text size="sm">
              {pendingCancel.room.name} · {formatTime12h(pendingCancel.event.startTime)} –{' '}
              {formatTime12h(pendingCancel.event.endTime)} ·{' '}
              {pendingCancel.event.subject}
            </Text>
            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={() => setPendingCancel(null)} disabled={cancelling}>
                Volver
              </Button>
              {pendingCancel.event.isSeries && (
                <Button color="red" variant="light" loading={cancelling} onClick={() => confirmCancel('series')}>
                  Toda la serie
                </Button>
              )}
              <Button color="red" loading={cancelling} onClick={() => confirmCancel('day')}>
                {pendingCancel.event.isSeries ? 'Solo este día' : 'Cancelar reunión'}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </div>
  );
}
