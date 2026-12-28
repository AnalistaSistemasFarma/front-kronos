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
  Textarea,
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
  IconPencil,
  IconPlus,
  IconRefresh,
  IconRepeat,
  IconTrash,
} from '@tabler/icons-react';
import BookingDrawer, { type EditingBooking, type RoomOption } from '../../../../components/rooms/BookingDrawer';
import RoomFormModal from '../../../../components/rooms/RoomFormModal';
import RoomEditModal from '../../../../components/rooms/RoomEditModal';
import LiveClock from '../../../../components/rooms/LiveClock';
import { formatTime12h } from '../../../../lib/rooms/dates';
import { brandName } from '../../../../lib/brand/config';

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
  isOwn: boolean;
  editable?: boolean;
  attendees?: string[];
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
  const [drawer, setDrawer] = useState<{ open: boolean; room: string | null; editing?: EditingBooking | null }>({
    open: false,
    room: null,
  });
  const [pendingCancel, setPendingCancel] = useState<PendingCancel | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [site, setSite] = useState<string>(ALL_SITES);
  const [roomFormOpen, setRoomFormOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteRoomId, setDeleteRoomId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadConfig = useCallback(async (keepDate: boolean) => {
    try {
      const res = await fetch('/api/rooms/config', { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo verificar el acceso al módulo.');
      const json = (await res.json()) as ModuleConfig;
      setConfig(json);
      if (json.today && !keepDate) setDate(json.today);
      // Start on the company that has rooms (sites are all the companies), so the
      // room managers see the create/delete buttons of that company right away.
      if (!keepDate) {
        const first = json.rooms?.[0]?.siteId ?? json.sites?.[0]?.id;
        if (first !== undefined) setSite(String(first));
      }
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
    const room = (config?.rooms ?? []).find((r) => r.id === deleteRoomId);
    if (!room) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/rooms/catalog/${encodeURIComponent(room.id)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ color: 'red', text: json.error ?? 'No se pudo eliminar la sala.' });
      } else {
        setNotice({ color: 'green', text: `Sala «${room.name}» eliminada del módulo.` });
        await loadConfig(true);
      }
    } catch {
      setNotice({ color: 'red', text: 'No se pudo conectar con el servidor.' });
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
      setDeleteRoomId(null);
    }
  };

  // A fresh reason for every cancellation dialog.
  useEffect(() => {
    setCancelReason('');
    setCancelError(null);
  }, [pendingCancel]);

  const confirmCancel = async (scope: 'day' | 'series') => {
    if (!pendingCancel) return;
    setCancelling(true);
    try {
      const q = new URLSearchParams({ room: pendingCancel.room.id, date, scope });
      const res = await fetch(`/api/rooms/bookings/${encodeURIComponent(pendingCancel.event.id)}?${q}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 400) {
        // Validation (e.g. missing reason): keep the dialog open so it can be fixed.
        setCancelError(json.error ?? 'Revise los datos de la cancelación.');
        return;
      }
      if (!res.ok) {
        setNotice({ color: res.status === 423 ? 'yellow' : 'red', text: json.error ?? 'No se pudo cancelar.' });
      } else {
        const base = scope === 'series' ? 'Se canceló toda la serie.' : 'Se canceló la reunión de este día.';
        const mail = pendingCancel.event.isOwn
          ? ''
          : json.organizerNotified
            ? ' Se le envió un correo al organizador con el motivo.'
            : ' No se pudo enviar el correo al organizador; avísele directamente.';
        setNotice({ color: json.organizerNotified === false && !pendingCancel.event.isOwn ? 'yellow' : 'green', text: base + mail });
        void load(date, site);
      }
      setPendingCancel(null);
    } catch {
      setNotice({ color: 'red', text: 'No se pudo conectar con el servidor.' });
      setPendingCancel(null);
    } finally {
      setCancelling(false);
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

  const needsReason = Boolean(pendingCancel && !pendingCancel.event.isOwn && cancelReason.trim().length < 5);
  const userCanBook = config.level === 'book' || config.level === 'admin';
  const canManage = Boolean(config.canManageRooms);
  const today = config.today ?? date;
  const isToday = date === today;
  const sites = config.sites ?? [];
  const siteRooms = (config.rooms ?? []).filter((r) => site === ALL_SITES || String(r.siteId) === site);
  const selectedSite = sites.find((s) => String(s.id) === site) ?? null;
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
            <Group gap="lg" align="center">
              <LiveClock />
              {userCanBook && config.configured && siteRooms.length > 0 && (
                <Button leftSection={<IconCalendarPlus size={18} />} onClick={() => setDrawer({ open: true, room: null })}>
                  Reservar
                </Button>
              )}
            </Group>
          </Flex>

          <Group mt="md" gap="sm" align="flex-end" wrap="wrap">
            {sites.length > 0 && (
              <Select
                label="Sede (empresa)"
                leftSection={<IconBuilding size={16} />}
                data={[
                  { value: ALL_SITES, label: 'Todas las empresas' },
                  ...sites.map((s) => ({ value: String(s.id), label: s.name })),
                ]}
                value={site}
                onChange={(v) => setSite(v ?? ALL_SITES)}
                allowDeselect={false}
                searchable
                style={{ minWidth: 240 }}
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
            </Text>
          )}

          {canManage && selectedSite && (
            <Group
              mt="md"
              pt="md"
              gap="sm"
              wrap="wrap"
              style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
            >
              <Text size="sm" fw={600}>
                Gestionar salas de {selectedSite.name}
              </Text>
              {/* Rooms already created in the selected company. */}
              <Card
                withBorder
                radius="md"
                p="xs"
                style={{ flex: '1 1 260px', minWidth: 0, backgroundColor: 'var(--mantine-color-default)' }}
              >
                <Group justify="space-between" mb={4} wrap="nowrap">
                  <Text size="xs" fw={600} c="dimmed">
                    Salas creadas
                  </Text>
                  <Badge size="sm" variant="light">
                    {siteRooms.length}
                  </Badge>
                </Group>
                {siteRooms.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    Esta empresa aún no tiene salas.
                  </Text>
                ) : (
                  <Stack gap={2} style={{ maxHeight: 120, overflowY: 'auto' }}>
                    {siteRooms.map((r) => (
                      <Group key={r.id} justify="space-between" gap="xs" wrap="nowrap">
                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                          <IconDoor size={14} />
                          <Text size="sm" truncate>
                            {r.name}
                          </Text>
                        </Group>
                        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                          {r.windowDays} {r.windowDays === 1 ? 'día' : 'días'}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                )}
              </Card>
              <Button
                variant="light"
                leftSection={<IconPlus size={18} />}
                onClick={() => setRoomFormOpen(true)}
                disabled={!config.catalogReady}
              >
                Crear sala
              </Button>
              <Button
                variant="light"
                color="gray"
                leftSection={<IconPencil size={18} />}
                onClick={() => setEditOpen(true)}
                disabled={!config.catalogReady || siteRooms.length === 0}
              >
                Editar sala
              </Button>
              <Button
                variant="light"
                color="red"
                leftSection={<IconTrash size={18} />}
                onClick={() => {
                  setDeleteRoomId(siteRooms[0]?.id ?? null);
                  setDeleteOpen(true);
                }}
                disabled={!config.catalogReady || siteRooms.length === 0}
              >
                Eliminar sala
              </Button>
            </Group>
          )}
          {canManage && !selectedSite && (
            <Text size="xs" c="dimmed" mt="sm">
              Elija una empresa para crear o eliminar sus salas.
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
            {canManage && selectedSite
              ? 'No hay salas en esta empresa. Use «Crear sala» para agregar una.'
              : 'No hay salas en esta empresa.'}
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
                  <Badge color={busyNow ? 'red' : 'green'} variant="light">
                    {busyNow ? 'Ocupada ahora' : isToday ? 'Libre ahora' : `${room.events.length} reuniones`}
                  </Badge>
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
                            {e.editable && (
                              <Tooltip label="Editar reserva">
                                <ActionIcon
                                  variant="subtle"
                                  color="blue"
                                  onClick={() =>
                                    setDrawer({
                                      open: true,
                                      room: room.id,
                                      editing: {
                                        id: e.id,
                                        roomId: room.id,
                                        date,
                                        startTime: e.startTime,
                                        endTime: e.endTime,
                                        subject: e.subject,
                                        attendees: e.attendees ?? [],
                                      },
                                    })
                                  }
                                  aria-label="Editar reserva"
                                >
                                  <IconPencil size={16} />
                                </ActionIcon>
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

      {canManage && selectedSite && (
        <RoomFormModal
          opened={roomFormOpen}
          onClose={() => setRoomFormOpen(false)}
          companyId={selectedSite.id}
          companyName={selectedSite.name}
          onCreated={(text) => {
            setRoomFormOpen(false);
            setNotice({ color: 'green', text });
            void loadConfig(true);
          }}
        />
      )}

      {canManage && (
        <RoomEditModal
          opened={editOpen}
          onClose={() => setEditOpen(false)}
          rooms={siteRooms}
          companies={sites}
          onSaved={(text) => {
            setEditOpen(false);
            setNotice({ color: 'green', text });
            void loadConfig(true);
          }}
        />
      )}

      <Modal opened={deleteOpen} onClose={() => setDeleteOpen(false)} title="Eliminar sala" centered>
        <Stack gap="sm">
          {selectedSite && (
            <Group gap="xs">
              <IconBuilding size={16} />
              <Text size="sm" fw={600}>
                {selectedSite.name}
              </Text>
            </Group>
          )}
          <Select
            label="Sala"
            data={siteRooms.map((r) => ({ value: r.id, label: r.name }))}
            value={deleteRoomId}
            onChange={setDeleteRoomId}
            allowDeselect={false}
          />
          <Text size="sm">
            La sala dejará de verse y no se podrá reservar desde {brandName()}. No se borra el buzón de la sala ni sus
            reuniones en Microsoft 365.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setDeleteOpen(false)} disabled={deleting}>
              Volver
            </Button>
            <Button
              color="red"
              loading={deleting}
              onClick={confirmDeleteRoom}
              disabled={!deleteRoomId}
              leftSection={<IconTrash size={16} />}
            >
              Eliminar sala
            </Button>
          </Group>
        </Stack>
      </Modal>

      {userCanBook && siteRooms.length > 0 && (
        <BookingDrawer
          opened={drawer.open}
          onClose={() => setDrawer({ open: false, room: null })}
          rooms={siteRooms}
          today={today}
          initialDate={date}
          initialRoom={drawer.room}
          editing={drawer.editing ?? null}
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
            {pendingCancel.event.organizer && (
              <Text size="xs" c="dimmed">
                Organizador: {pendingCancel.event.organizer}
              </Text>
            )}
            {!pendingCancel.event.isOwn && (
              <Textarea
                label="Motivo de la cancelación"
                description="Se le enviará por correo a quien reservó la sala."
                placeholder="Ejemplo: la sala se necesita para una visita de auditoría."
                autosize
                minRows={3}
                maxLength={500}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.currentTarget.value)}
                error={cancelError}
                required
              />
            )}
            {pendingCancel.event.isOwn && cancelError && (
              <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
                {cancelError}
              </Alert>
            )}
            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={() => setPendingCancel(null)} disabled={cancelling}>
                Volver
              </Button>
              {pendingCancel.event.isSeries && (
                <Button
                  color="red"
                  variant="light"
                  loading={cancelling}
                  disabled={needsReason}
                  onClick={() => confirmCancel('series')}
                >
                  Toda la serie
                </Button>
              )}
              <Button color="red" loading={cancelling} disabled={needsReason} onClick={() => confirmCancel('day')}>
                {pendingCancel.event.isSeries ? 'Solo este día' : 'Cancelar reunión'}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </div>
  );
}
