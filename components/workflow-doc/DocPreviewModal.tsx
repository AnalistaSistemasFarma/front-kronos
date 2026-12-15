'use client';

import React, { useEffect, useMemo } from 'react';
import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';

/** Preview returned by the server: the PDF exactly as it will be emitted, and the marks it could not fill. */
export interface DocPreview {
  pdfBase64: string;
  unknown: string[];
  filledByLabel: string[];
}

function pdfUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}

/**
 * Document PREVIEW (2026-11-30, Nicolás Rivera: always preview the document): the generated PDF in the page, with the
 * marks that stayed empty, before emitting it (or before saving the template, with `onConfirm` absent).
 */
export function DocPreviewModal({
  title,
  preview,
  onClose,
  onConfirm,
  confirmLabel = 'Emitir documento',
  busy = false,
}: {
  title: string;
  preview: DocPreview | null;
  onClose: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  busy?: boolean;
}) {
  const url = useMemo(() => (preview ? pdfUrl(preview.pdfBase64) : null), [preview]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return (
    <Modal opened={Boolean(preview)} onClose={onClose} size='90rem' radius='lg' title={<Text fw={600}>{title}</Text>} data-testid='doc-preview-modal'>
      {preview && url && (
        <Stack gap='sm'>
          {preview.unknown.length > 0 && (
            <Alert color='orange' variant='light' p='xs'>
              <Text size='xs'>Marcas sin campo (quedan vacías): {preview.unknown.join(', ')}.</Text>
            </Alert>
          )}
          {preview.filledByLabel.length > 0 && (
            <Alert color='blue' variant='light' p='xs'>
              <Text size='xs'>El Excel no tiene marcas: se llenaron junto a su rótulo {preview.filledByLabel.join(', ')}. Revise que cada valor quedó en su casilla.</Text>
            </Alert>
          )}
          <iframe title={title} src={url} style={{ width: '100%', height: '70vh', border: '1px solid var(--app-border)', borderRadius: 8 }} />
          <Group justify='flex-end'>
            <Button variant='default' onClick={onClose}>
              {onConfirm ? 'Cancelar' : 'Cerrar'}
            </Button>
            {onConfirm && (
              <Button color='violet' leftSection={<IconSend size={14} />} loading={busy} onClick={onConfirm} data-testid='doc-preview-confirm'>
                {confirmLabel}
              </Button>
            )}
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
