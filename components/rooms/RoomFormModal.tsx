'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Group, Modal, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconDoorEnter } from '@tabler/icons-react';

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Existing site names, offered as suggestions (a new name creates the site). */
  siteNames: string[];
  initialSite?: string | null;
  onCreated: (message: string) => void;
}

/** «Crear sala» form. Only shown to room managers; the API re-checks. UI texts in Spanish. */
export default function RoomFormModal({ opened, onClose, siteNames, initialSite, onCreated }: Props) {
  const [siteName, setSiteName] = useState('');
  const [name, setName] = useState('');
  const [mailbox, setMailbox] = useState('');
  const [windowDays, setWindowDays] = useState<number | string>(15);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setSiteName(initialSite ?? '');
    setName('');
    setMailbox('');
    setWindowDays(15);
    setError(null);
  }, [opened, initialSite]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/rooms/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteName, name, mailbox, windowDays: Number(windowDays) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'No se pudo crear la sala.');
        return;
      }
      onCreated(`Sala «${name.trim()}» creada en ${siteName.trim()}.`);
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  const ready = Boolean(siteName.trim() && name.trim() && mailbox.trim());

  return (
    <Modal opened={opened} onClose={onClose} title="Crear sala" centered>
      <Stack gap="sm">
        {error && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Autocomplete
          label="Sede"
          description="Elija una sede o escriba el nombre de una nueva."
          data={siteNames}
          value={siteName}
          onChange={setSiteName}
          maxLength={120}
          required
        />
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
