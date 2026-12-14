'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconBuilding, IconDoorEnter } from '@tabler/icons-react';

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Company (sede) where the room is created. */
  companyId: number;
  companyName: string;
  onCreated: (message: string) => void;
}

/** «Crear sala» form for one company. Only shown to room managers; the API re-checks. UI texts in Spanish. */
export default function RoomFormModal({ opened, onClose, companyId, companyName, onCreated }: Props) {
  const [name, setName] = useState('');
  const [mailbox, setMailbox] = useState('');
  const [windowDays, setWindowDays] = useState<number | string>(15);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setName('');
    setMailbox('');
    setWindowDays(15);
    setError(null);
  }, [opened]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/rooms/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, name, mailbox, windowDays: Number(windowDays) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'No se pudo crear la sala.');
        return;
      }
      onCreated(`Sala «${name.trim()}» creada en ${companyName}.`);
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  const ready = Boolean(name.trim() && mailbox.trim());

  return (
    <Modal opened={opened} onClose={onClose} title="Crear sala" centered>
      <Stack gap="sm">
        {error && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Group gap="xs">
          <IconBuilding size={16} />
          <Text size="sm" fw={600}>
            {companyName}
          </Text>
        </Group>
        <TextInput
          label="Nombre de la sala"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.currentTarget.value)}
          required
        />
        <TextInput
          label="Correo del buzón de la sala"
          description="Debe existir en Microsoft 365 como buzón de sala."
          placeholder="sala@gsslatam.com"
          value={mailbox}
          onChange={(e) => setMailbox(e.currentTarget.value)}
          required
        />
        <NumberInput
          label="Ventana de reserva (días)"
          description="Días hacia adelante que la sala acepta reservas (BookingWindowInDays en Exchange)."
          min={1}
          max={1080}
          value={windowDays}
          onChange={setWindowDays}
          allowDecimal={false}
        />
        <Text size="xs" c="dimmed">
          Crear la sala aquí no crea el buzón en Exchange: solo la agrega al módulo.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={saving} disabled={!ready} leftSection={<IconDoorEnter size={16} />}>
            Crear sala
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
