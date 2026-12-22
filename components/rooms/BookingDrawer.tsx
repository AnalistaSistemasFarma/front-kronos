'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Loader,
  Checkbox,
  Chip,
  Divider,
  Drawer,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertTriangle, IconCalendarPlus, IconLock, IconPencil } from '@tabler/icons-react';
import DayPicker from './DayPicker';
import AttendeesInput from './AttendeesInput';
import { addDays, addYears, endTimeAfter, formatTime12h, timeOptions } from '../../lib/rooms/dates';
import type { RecurrenceType } from '../../lib/rooms/rules';

export interface RoomOption {
  id: string;
  name: string;
  windowDays: number;
  /** Window that applies to the current user (may be longer than the room's). */
  bookingWindowDays?: number;
}

interface Conflict {
  date: string;
  subject: string;
  startTime: string;
  endTime: string;
}

interface Props {
  opened: boolean;
  onClose: () => void;
  rooms: RoomOption[];
  today: string;
  initialDate: string;
  initialRoom?: string | null;
  readOnly: boolean;
  readOnlyMessage: string;
  onBooked: (message: string) => void;
  /** When set, the drawer edits this meeting instead of creating a new one. */
  editing?: EditingBooking | null;
}

interface DayBooking {
  id: string;
  startTime: string;
  endTime: string;
  subject: string;
  organizer: string | null;
}

export interface EditingBooking {
  /** iCalUId of the meeting. */
  id: string;
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  subject: string;
  attendees: string[];
}

const WEEK_DAYS = [
  { v: 1, l: 'Lun' },
  { v: 2, l: 'Mar' },
  { v: 3, l: 'Mié' },
  { v: 4, l: 'Jue' },
  { v: 5, l: 'Vie' },
  { v: 6, l: 'Sáb' },
  { v: 0, l: 'Dom' },
];

/** Times every 15 minutes, labeled in Colombian 12-hour format. */
const TIME_OPTIONS = timeOptions(15);

/** Booking form (full screen on mobile). UI texts in Spanish. */
export default function BookingDrawer({
  opened,
  onClose,
  rooms,
  today,
  initialDate,
  initialRoom,
  readOnly,
  readOnlyMessage,
  onBooked,
  editing = null,
}: Props) {
  const isEdit = Boolean(editing);
  const isMobile = useMediaQuery('(max-width: 48em)');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [date, setDate] = useState(initialDate);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('09:00');
  const [subject, setSubject] = useState('');
  const [attendees, setAttendees] = useState<string[]>([]);
  const [type, setType] = useState<RecurrenceType>('none');
  const [weekdaysOnly, setWeekdaysOnly] = useState(true);
  const [daysOfWeek, setDaysOfWeek] = useState<string[]>([]);
  const [until, setUntil] = useState('');
  const [dates, setDates] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);

  useEffect(() => {
    if (!opened) return;
    setError(null);
    setConflicts([]);
    if (editing) {
      setRoomId(editing.roomId);
      setDate(editing.date);
      setStartTime(editing.startTime);
      setEndTime(editing.endTime);
      setSubject(editing.subject);
      setAttendees(editing.attendees);
      setType('none');
      return;
    }
    setRoomId(initialRoom ?? rooms[0]?.id ?? null);
    setDate(initialDate < today ? today : initialDate);
  }, [opened, initialRoom, initialDate, today, rooms, editing]);

  // Current bookings of the chosen room on the chosen day (Cristian Baldión, 2026-12-21).
  const [dayBookings, setDayBookings] = useState<DayBooking[] | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  useEffect(() => {
    if (!opened || !roomId || !date) {
      setDayBookings(null);
      return;
    }
    const ctrl = new AbortController();
    setDayLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/rooms/occupancy?date=${encodeURIComponent(date)}`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        const json = (await res.json().catch(() => ({}))) as {
          rooms?: Array<{ id: string; events?: DayBooking[] }>;
        };
        if (!res.ok) throw new Error();
        setDayBookings(json.rooms?.find((r) => r.id === roomId)?.events ?? []);
      } catch {
        if (!ctrl.signal.aborted) setDayBookings(null);
      } finally {
        if (!ctrl.signal.aborted) setDayLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [opened, roomId, date]);
  // When editing, the meeting being edited is not shown as a conflict.
  const visibleDayBookings = (dayBookings ?? []).filter((b) => !editing || b.id !== editing.id);

  /** Picking the start time sets the end one hour later (Cristian Baldión, 2026-12-21). */
  const changeStart = (value: string) => {
    setStartTime(value);
    setEndTime(endTimeAfter(value, 60));
  };

  const room = rooms.find((r) => r.id === roomId) ?? null;
  const maxDate = room ? addDays(today, room.bookingWindowDays ?? room.windowDays) : addDays(today, 7);
  const seriesCap = date ? addDays(addYears(date, 1), -1) : maxDate;
  const maxSeries = maxDate < seriesCap ? maxDate : seriesCap;

  const localError = useMemo(() => {
    if (startTime && endTime && endTime <= startTime) return 'La hora de fin debe ser posterior a la hora de inicio.';
    return null;
  }, [startTime, endTime]);

  const submit = async () => {
    setError(null);
    setConflicts([]);
    if (localError) {
      setError(localError);
      return;
    }
    setSubmitting(true);
    if (editing) {
      try {
        const q = new URLSearchParams({ room: editing.roomId, date: editing.date });
        const res = await fetch(`/api/rooms/bookings/${encodeURIComponent(editing.id)}?${q}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, date, startTime, endTime, subject, attendees: attendees.join(',') }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error ?? 'No se pudo modificar la reserva.');
          if (Array.isArray(json.conflicts)) setConflicts(json.conflicts);
          return;
        }
        onBooked(
          json.pendingConfirmation
            ? 'Reserva modificada. La sala aún no confirma; revise su calendario en unos minutos.'
            : 'Reserva modificada. Los invitados recibirán la actualización en su calendario.'
        );
      } catch {
        setError('No se pudo conectar con el servidor.');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    try {
      const res = await fetch('/api/rooms/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          date,
          startTime,
          endTime,
          subject,
          attendees: attendees.join(','),
          recurrence: {
            type,
            weekdaysOnly,
            daysOfWeek: daysOfWeek.map(Number),
            until: until || undefined,
            dates,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'No se pudo crear la reserva.');
        if (Array.isArray(json.conflicts)) setConflicts(json.conflicts);
        return;
      }
      const n = Number(json.created ?? 1);
      const teamsText =
        json.teamsLink === true
          ? ' La invitación incluye el enlace de Teams.'
          : json.teamsLink === false
            ? ' No se detectó el enlace de Teams; revise la reunión en Outlook.'
            : '';
      onBooked(
        (json.pendingConfirmation
          ? 'Reserva creada. La sala aún no confirma; revise su calendario en unos minutos.'
          : n > 1
            ? `Reserva creada (${n} reuniones).`
            : 'Reserva creada y confirmada por la sala.') + teamsText
      );
      setSubject('');
      setAttendees([]);
      setType('none');
      setDates([]);
      setUntil('');
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  const ready = Boolean(roomId && date && startTime && endTime && subject.trim());

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={isMobile ? '100%' : 'md'}
      title={
        <Group gap="xs">
          {isEdit ? <IconPencil size={20} /> : <IconCalendarPlus size={20} />}
          <Text fw={600}>{isEdit ? 'Editar reserva' : 'Reservar sala'}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        {isEdit && (
          <Text size="sm" c="dimmed">
            Si la reunión es parte de una serie, el cambio aplica solo a este día.
          </Text>
        )}
        {readOnly && (
          <Alert color="yellow" icon={<IconLock size={16} />} variant="light">
            {readOnlyMessage} Puede probar las validaciones; la reserva no se {isEdit ? 'modificará' : 'creará'}.
          </Alert>
        )}
        {error && (
          <Alert color="red" icon={<IconAlertTriangle size={16} />} variant="light" title={isEdit ? 'No se modificó la reserva' : 'No se creó la reserva'}>
            <Text size="sm">{error}</Text>
            {conflicts.length > 0 && (
              <Stack gap={2} mt="xs">
                {conflicts.slice(0, 20).map((c, i) => (
                  <Text key={i} size="sm">
                    {c.date} · {formatTime12h(c.startTime)} – {formatTime12h(c.endTime)} · {c.subject}
                  </Text>
                ))}
                {conflicts.length > 20 && <Text size="sm">… y {conflicts.length - 20} más.</Text>}
              </Stack>
            )}
          </Alert>
        )}

        <Select
          label="Sala"
          data={rooms.map((r) => ({ value: r.id, label: r.name }))}
          value={roomId}
          onChange={setRoomId}
          allowDeselect={false}
          required
        />
        <TextInput
          label="Fecha"
          type="date"
          value={date}
          min={today}
          max={maxDate}
          onChange={(e) => setDate(e.currentTarget.value)}
          description={room ? `${room.name} acepta reservas hasta el ${maxDate}.` : undefined}
          required
        />
        {room && date && (
          <Card withBorder radius="md" p="xs" style={{ backgroundColor: 'var(--mantine-color-default)' }}>
            <Group justify="space-between" mb={4} wrap="nowrap">
              <Text size="xs" fw={600} c="dimmed">
                Reservas de {room.name} este día
              </Text>
              {dayLoading ? (
                <Loader size={12} />
              ) : (
                <Badge size="sm" variant="light" color={visibleDayBookings.length ? 'orange' : 'green'}>
                  {visibleDayBookings.length}
                </Badge>
              )}
            </Group>
            {dayBookings === null && !dayLoading ? (
              <Text size="xs" c="dimmed">
                No se pudo consultar la ocupación de la sala.
              </Text>
            ) : visibleDayBookings.length === 0 && !dayLoading ? (
              <Text size="xs" c="dimmed">
                La sala está libre todo el día.
              </Text>
            ) : (
              <Stack gap={2} style={{ maxHeight: 130, overflowY: 'auto' }}>
                {visibleDayBookings.map((b) => (
                  <Group key={`${b.id}-${b.startTime}`} gap="xs" wrap="nowrap">
                    <Text size="xs" fw={600} style={{ whiteSpace: 'nowrap' }}>
                      {formatTime12h(b.startTime)} – {formatTime12h(b.endTime)}
                    </Text>
                    <Text size="xs" truncate>
                      {b.subject}
                      {b.organizer ? ` · ${b.organizer}` : ''}
                    </Text>
                  </Group>
                ))}
              </Stack>
            )}
          </Card>
        )}
        <Group grow>
          <Select
            label="Inicio"
            data={TIME_OPTIONS}
            value={startTime}
            onChange={(v) => v && changeStart(v)}
            allowDeselect={false}
            searchable
            maxDropdownHeight={260}
            required
          />
          <Select
            label="Fin"
            data={TIME_OPTIONS}
            value={endTime}
            onChange={(v) => v && setEndTime(v)}
            allowDeselect={false}
            searchable
            maxDropdownHeight={260}
            required
          />
        </Group>
        <TextInput
          label="Asunto"
          value={subject}
          maxLength={255}
          onChange={(e) => setSubject(e.currentTarget.value)}
          required
        />
        <AttendeesInput value={attendees} onChange={setAttendees} />

        {!isEdit && <Divider label="Repetir" labelPosition="left" />}
        {!isEdit && (
        <Select
          label="Repetición"
          value={type}
          onChange={(v) => setType((v as RecurrenceType) ?? 'none')}
          allowDeselect={false}
          data={[
            { value: 'none', label: 'No se repite' },
            { value: 'daily', label: 'Diaria' },
            { value: 'weekly', label: 'Semanal' },
            { value: 'monthly', label: 'Mensual' },
            { value: 'yearly', label: 'Anual' },
            { value: 'specific', label: 'Días específicos' },
          ]}
        />
        )}
        {type === 'daily' && (
          <Checkbox
            label="Solo de lunes a viernes"
            checked={weekdaysOnly}
            onChange={(e) => setWeekdaysOnly(e.currentTarget.checked)}
          />
        )}
        {type === 'weekly' && (
          <Chip.Group multiple value={daysOfWeek} onChange={setDaysOfWeek}>
            <Group gap={6}>
              {WEEK_DAYS.map((d) => (
                <Chip key={d.v} value={String(d.v)} size="sm">
                  {d.l}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        )}
        {(type === 'daily' || type === 'weekly' || type === 'monthly' || type === 'yearly') && (
          <TextInput
            label="Repetir hasta"
            type="date"
            value={until}
            min={date}
            max={maxSeries}
            onChange={(e) => setUntil(e.currentTarget.value)}
            description={`Máximo 1 año. Por la ventana de la sala, hoy se puede hasta el ${maxSeries}.`}
            required
          />
        )}
        {type === 'specific' && date && (
          <>
            <Text size="sm" c="dimmed">
              Toque los días adicionales. La fecha de inicio ya está incluida.
            </Text>
            <DayPicker value={dates} onChange={setDates} min={date} max={maxSeries} />
          </>
        )}

        <Button
          mt="sm"
          size="md"
          fullWidth
          onClick={submit}
          loading={submitting}
          disabled={!ready}
          leftSection={isEdit ? <IconPencil size={18} /> : <IconCalendarPlus size={18} />}
        >
          {isEdit ? 'Guardar cambios' : 'Reservar'}
        </Button>
      </Stack>
    </Drawer>
  );
}
