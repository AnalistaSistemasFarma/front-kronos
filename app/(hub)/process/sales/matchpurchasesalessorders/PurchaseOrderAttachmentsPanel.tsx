'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Anchor, Group, List, Loader, Stack, Text } from '@mantine/core';
import { IconDownload, IconPaperclip } from '@tabler/icons-react';
import type { MatchAttachment } from './types';

interface Props {
  supplierId: number;
  docEntry: number;
}

export default function PurchaseOrderAttachmentsPanel({ supplierId, docEntry }: Props) {
  const fileUrl = (line: number, download = false) =>
    `/api/matchsalespurchases/attachments/file?supplier=${supplierId}&docEntry=${docEntry}&line=${line}${download ? '&download=1' : ''}`;
  const [files, setFiles] = useState<MatchAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/matchsalespurchases/attachments?supplier=${supplierId}&docEntry=${docEntry}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los anexos');
      setFiles(Array.isArray(data.files) ? data.files : []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [supplierId, docEntry]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Stack gap="xs">
      <Text fw={600} size="sm">
        Anexos de la orden de compra
      </Text>
      {error && <Alert color="red">{error}</Alert>}
      {loading ? (
        <Loader size="sm" />
      ) : files.length === 0 ? (
        !error && (
          <Text size="sm" c="dimmed">
            Sin anexos.
          </Text>
        )
      ) : (
        <List size="sm" icon={<IconPaperclip size={14} />}>
          {files.map((f) => (
            <List.Item key={f.line}>
              <Group gap={8} wrap="nowrap">
                <Anchor href={fileUrl(f.line)} target="_blank" rel="noopener noreferrer" size="sm">
                  {f.name}
                </Anchor>
                {f.date ? (
                  <Text span size="xs" c="dimmed">
                    {String(f.date).slice(0, 10)}
                  </Text>
                ) : null}
                <Anchor href={fileUrl(f.line, true)} size="xs" aria-label={`Descargar ${f.name}`}>
                  <IconDownload size={14} />
                </Anchor>
              </Group>
            </List.Item>
          ))}
        </List>
      )}
    </Stack>
  );
}
