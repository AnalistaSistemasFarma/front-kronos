'use client';

import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Alert, Anchor, Button, Group, Paper, Skeleton, Stack, Text, TextInput, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconDownload, IconFile, IconPaperclip, IconTrash, IconUpload } from '@tabler/icons-react';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_NOTE_LIMIT,
  formatSize,
  type AssetAttachment,
} from '../../lib/it-dashboard/attachments';
import { formatDate } from './assetFormat';

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

/**
 * «Archivos adjuntos» section of every asset detail (requested 2026-11-30):
 * attach invoices, maintenance reports, photos… and download or remove them.
 */
export default function AssetAttachmentsPanel({
  assetId,
  baseUrl,
  title = 'Archivos adjuntos',
  emptyText = 'Este activo aún no tiene archivos adjuntos.',
  notePlaceholder = 'Factura, informe de mantenimiento, acta…',
}: {
  assetId: number;
  /** Other repositories (2026-12-01: «Manual y configuración») reuse this panel with their own API. */
  baseUrl?: string;
  title?: string;
  emptyText?: string;
  notePlaceholder?: string;
}) {
  const [files, setFiles] = useState<AssetAttachment[] | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = baseUrl ?? `/api/it-dashboard/assets/${assetId}/attachments`;
  const sep = url.includes('?') ? '&' : '?';

  useEffect(() => {
    let cancelled = false;
    setFiles(null);
    setError(null);
    fetch(url, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudieron cargar los archivos.');
        if (!cancelled) setFiles((json.attachments ?? []) as AssetAttachment[]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > ATTACHMENT_MAX_BYTES) {
      setError('El archivo supera el máximo de 8 MB.');
      return;
    }
    setBusy(true);
    try {
      const data = await readAsBase64(file);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, data, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo adjuntar el archivo.');
      setFiles((json.attachments ?? []) as AssetAttachment[]);
      setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const remove = async (f: AssetAttachment) => {
    if (!window.confirm(`¿Eliminar el archivo «${f.fileName}»?`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${url}${sep}file=${f.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo eliminar el archivo.');
      setFiles((json.attachments ?? []) as AssetAttachment[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Group gap='xs'>
          <ThemeIcon variant='light' size='sm' radius='md'>
            <IconPaperclip size={14} />
          </ThemeIcon>
          <Title order={6}>{title}</Title>
          {files ? (
            <Text size='xs' c='dimmed'>
              {`${files.length} archivo(s)`}
            </Text>
          ) : null}
        </Group>

        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        ) : null}

        <Group gap='xs' align='flex-end' wrap='wrap'>
          <TextInput
            size='xs'
            label='Descripción (opcional)'
            placeholder={notePlaceholder}
            value={note}
            maxLength={ATTACHMENT_NOTE_LIMIT}
            onChange={(e) => setNote(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 220 }}
          />
          <Button size='xs' leftSection={<IconUpload size={14} />} onClick={() => input.current?.click()} loading={busy}>
            Adjuntar archivo
          </Button>
          <input ref={input} type='file' hidden accept={ATTACHMENT_ACCEPT} onChange={(e) => void upload(e.currentTarget.files?.[0])} />
        </Group>
        <Text size='10px' c='dimmed'>
          PDF, imágenes, Word, Excel, CSV, TXT o ZIP · máximo 8 MB por archivo.
        </Text>

        {!files ? (
          error ? null : <Skeleton height={40} />
        ) : files.length === 0 ? (
          <Text size='sm' c='dimmed'>
            {emptyText}
          </Text>
        ) : (
          <Stack gap={4}>
            {files.map((f) => (
              <Paper key={f.id} withBorder radius='sm' px='sm' py={6}>
                <Group justify='space-between' wrap='nowrap' gap='sm'>
                  <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
                    <IconFile size={18} style={{ flexShrink: 0 }} />
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Anchor href={`${url}${sep}file=${f.id}`} size='sm' fw={500} lineClamp={1}>
                        {f.fileName}
                      </Anchor>
                      <Text size='xs' c='dimmed' lineClamp={1}>
                        {[f.note, formatSize(f.size), formatDate(f.createdAt), f.createdBy].filter(Boolean).join(' · ')}
                      </Text>
                    </Stack>
                  </Group>
                  <Group gap={2} wrap='nowrap'>
                    <Tooltip label='Descargar' withArrow>
                      <ActionIcon component='a' href={`${url}${sep}file=${f.id}`} variant='subtle' aria-label={`Descargar ${f.fileName}`}>
                        <IconDownload size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label='Eliminar' withArrow>
                      <ActionIcon variant='subtle' color='red' aria-label={`Eliminar ${f.fileName}`} onClick={() => void remove(f)} disabled={busy}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>
              </Paper>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
