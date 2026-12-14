'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, NumberInput, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconPencil } from '@tabler/icons-react';

export interface EditableRoom {
  id: string;
  name: string;
  windowDays: number;
  siteId: number;
}

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Rooms of the selected company (the user picks which one to edit). */
  rooms: EditableRoom[];
  companies: Array<{ id: number; name: string }>;
  onSaved: (message: string) => void;
}

/** «Editar sala»: name, company and booking window. Only for room managers; the API re-checks. */
export default function RoomEditModal({ opened, onClose, rooms, companies, onSaved }: Props) {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [windowDays, setWindowDays] = useState<number | string>(15);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (id: string | null) => {
    const room = rooms.find((r) => r.id === id);
    setRoomId(id);
    setName(room?.name ?? '');
    setCompanyId(room ? String(room.siteId) : null);
    setWindowDays(room?.windowDays ?? 15);
  };

  useEffect(() => {
    if (!opened) return;
    setError(null);
    pick(rooms[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const submit = async () => {
    if (!roomId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/catalog/${encodeURIComponent(roomId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, companyId: Number(companyId), windowDays: Number(windowDays) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'No se pudo guardar la sala.');
        return;
      }
      onSaved(`Sala «${name.trim()}» actualizada.`);
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Editar sala" centered>
      <Stack gap="sm">
        {error && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Select
          label="Sala a editar"
          data={rooms.map((r) => ({ value: r.id, label: r.name }))}
          value={roomId}
          onChange={pick}
          allowDeselect={false}
        />
        <TextInput
          label="Nombre de la sala"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.currentTarget.value)}
          required
        />
        <Select
          label="Sede (empresa)"
          data={companies.map((c) => ({ value: String(c.id), label: c.name }))}
          value={companyId}
          onChange={setCompanyId}
          allowDeselect={false}
          searchable
        />
        <NumberInput
          label="Ventana de reserva (días)"
          min={1}
          max={1080}
          value={windowDays}
          onChange={setWindowDays}
          allowDecimal={false}
        />
        <Text size="xs" c="dimmed">
          El correo del buzón no se puede cambiar: para usar otro buzón, elimine la sala y créela de nuevo.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            onClick={submit}
            loading={saving}
            disabled={!roomId || !name.trim() || !companyId}
            leftSection={<IconPencil size={16} />}
          >
            Guardar cambios
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
