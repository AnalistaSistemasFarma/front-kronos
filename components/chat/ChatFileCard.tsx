'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader } from '@mantine/core';
import {
  IconDownload,
  IconEye,
  IconFile,
  IconFileCode,
  IconFileSpreadsheet,
  IconFileText,
  IconFileZip,
  IconMovie,
  IconMusic,
  IconPhoto,
  IconPresentation,
} from '@tabler/icons-react';
import type { ChatAttachmentDto } from '../../lib/chat/client';
import { accionTrasErrorCompartir, puedeCompartirArchivo, tipoParaCompartir } from '../../lib/chat/compartir';
import {
  canPreviewFile,
  describeFileType,
  formatFileSize,
  isInstalledAppleApp,
  splitFileName,
  type FileKind,
} from '../../lib/chat/file-card';

const KIND_ICON: Record<FileKind, typeof IconFile> = {
  text: IconFileText,
  code: IconFileCode,
  sheet: IconFileSpreadsheet,
  slides: IconPresentation,
  image: IconPhoto,
  audio: IconMusic,
  video: IconMovie,
  archive: IconFileZip,
  other: IconFile,
};

/** A press this long opens the message sheet; its release must not also open or download. */
const LONG_PRESS_MS = 450;

type DownloadState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Download of one file. In a browser it is the plain link (`<a download>`).
 * In the app installed on an iPhone the file is fetched and handed to the
 * system sheet, so the person never leaves the chat. Safari only opens the
 * sheet inside a tap: if the fetch took too long, the file stays ready and the
 * next tap opens it at once.
 */
function useFileDownload(file: ChatAttachmentDto) {
  const [state, setState] = useState<DownloadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const ready = useRef<File | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const fail = (text: string) => {
    setError(text);
    setState('error');
  };

  const openSheet = async (item: File) => {
    if (!puedeCompartirArchivo(navigator, item)) {
      fail('Este dispositivo no permite guardar este archivo.');
      return;
    }
    try {
      await navigator.share({ files: [item] });
      ready.current = null;
      setState('idle');
    } catch (e) {
      // Closing the sheet is not an error; a late tap keeps the file ready.
      if (accionTrasErrorCompartir(e) === 'nada') {
        ready.current = null;
        setState('idle');
      } else if (e instanceof DOMException && e.name === 'NotAllowedError' && state !== 'ready') {
        ready.current = item;
        setState('ready');
      } else {
        ready.current = null;
        fail('No se pudo guardar el archivo. Intente de nuevo.');
      }
    }
  };

  const onDownload = async (event: React.MouseEvent) => {
    if (!isInstalledAppleApp()) return;
    event.preventDefault();
    if (state === 'loading') return;
    setError(null);
    if (ready.current) {
      await openSheet(ready.current);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setState('loading');
    try {
      const res = await fetch(file.downloadUrl, { credentials: 'same-origin', signal: controller.signal });
      if (!res.ok) {
        fail(res.status === 404 ? 'El archivo ya no está disponible.' : 'No se pudo descargar el archivo. Intente de nuevo.');
        return;
      }
      const blob = await res.blob();
      if (controller.signal.aborted) return;
      await openSheet(new File([blob], file.fileName, { type: tipoParaCompartir(file.contentType, file.fileName) }));
    } catch {
      if (!controller.signal.aborted) fail('No se pudo descargar el archivo. Intente de nuevo.');
    }
  };

  return { state, error, onDownload };
}

/**
 * A file inside a message (2026-12-26): icon with its type, name on one line,
 * type and size, and the buttons «Ver» and «Descargar». The same card for
 * agents, people, groups and projects. While the message is on its way the file
 * has no URL yet, so the card shows the state and no buttons.
 */
export default function ChatFileCard({
  file,
  failed = false,
  onOpen,
}: {
  file: ChatAttachmentDto;
  failed?: boolean;
  onOpen: () => void;
}) {
  const { kind, label, badge } = describeFileType(file.contentType, file.fileName);
  const Icon = KIND_ICON[kind];
  const name = splitFileName(file.fileName);
  const available = Boolean(file.downloadUrl);
  const preview = available && canPreviewFile(file);
  const { state, error, onDownload } = useFileDownload(file);
  const touchStart = useRef(0);
  const status = available ? formatFileSize(file.sizeBytes) : failed ? 'No enviado' : 'Enviando…';

  return (
    <div
      className='chat-file'
      role='group'
      aria-label={`Archivo ${file.fileName}`}
      data-testid='chat-file-card'
      onTouchStart={() => {
        touchStart.current = Date.now();
      }}
      onClickCapture={(event) => {
        const pressed = touchStart.current ? Date.now() - touchStart.current : 0;
        touchStart.current = 0;
        // Only the click that ends a long press; a later mouse click has no touch before it.
        if (pressed >= LONG_PRESS_MS && pressed < 5000) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {/* Tapping the name also opens the file, as before; the keyboard uses the button. */}
      <div className={`chat-file__head${preview ? ' chat-file__head--open' : ''}`} onClick={preview ? onOpen : undefined}>
        <span className='chat-file__tile' aria-hidden>
          <Icon size={badge ? 20 : 24} stroke={1.6} />
          {badge && <span className='chat-file__badge'>{badge}</span>}
        </span>
        <span className='chat-file__text'>
          <span className='chat-file__name' title={file.fileName} aria-hidden>
            <span className='chat-file__name-start'>{name.start}</span>
            {name.end && <span className='chat-file__name-end'>{name.end}</span>}
          </span>
          <span className='chat-file__meta'>{[label, status].filter(Boolean).join(' · ')}</span>
        </span>
      </div>
      {available && (
        <div className='chat-file__actions'>
          {preview && (
            <button type='button' className='chat-file__button' onClick={onOpen} aria-label={`Ver ${file.fileName}`} data-testid='chat-adjunto'>
              <IconEye size={18} stroke={1.8} aria-hidden />
              Ver
            </button>
          )}
          <a
            className='chat-file__button'
            href={file.downloadUrl}
            download={file.fileName}
            onClick={(event) => void onDownload(event)}
            aria-label={state === 'ready' ? `Guardar ${file.fileName}` : `Descargar ${file.fileName}`}
            aria-busy={state === 'loading' || undefined}
            data-testid='chat-file-download'
          >
            {state === 'loading' ? <Loader size={16} color='currentColor' /> : <IconDownload size={18} stroke={1.8} aria-hidden />}
            {state === 'ready' ? 'Guardar' : 'Descargar'}
          </a>
        </div>
      )}
      {error && (
        <div className='chat-file__error' role='alert'>
          {error}
        </div>
      )}
    </div>
  );
}
