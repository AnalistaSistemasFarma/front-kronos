'use client';

import { useState, type CSSProperties } from 'react';
import dynamic from 'next/dynamic';
import { ActionIcon, Button } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';

const ChatAttachmentViewer = dynamic(() => import('../chat/ChatAttachmentViewer'), { ssr: false });

/** Opens one file in the phone viewer: an eye, or a button with text when it has a label. Sharing is off. */
export default function PhoneFileButton({
  fileName,
  downloadUrl,
  contentType = null,
  sizeBytes = null,
  label,
  style,
}: {
  fileName: string;
  downloadUrl: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  label?: string;
  style?: CSSProperties;
}) {
  const [opened, setOpened] = useState(false);
  const open = () => setOpened(true);
  return (
    <>
      {label ? (
        <Button variant='light' size='sm' mih={44} leftSection={<IconEye size={18} aria-hidden />} onClick={open} aria-label={`${label} ${fileName}`} style={{ flex: 1, ...style }}>
          {label}
        </Button>
      ) : (
        <ActionIcon variant='subtle' color='blue' size={44} onClick={open} aria-label={`Ver en línea ${fileName}`} style={style}>
          <IconEye size={20} />
        </ActionIcon>
      )}
      {opened && (
        <ChatAttachmentViewer
          adjuntos={[{ id: 1, fileName, contentType, sizeBytes, downloadUrl, shareable: false }]}
          indice={0}
          onIndice={() => undefined}
          onClose={() => setOpened(false)}
        />
      )}
    </>
  );
}
