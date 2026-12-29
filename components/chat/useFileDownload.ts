'use client';

import { useEffect, useRef, useState } from 'react';
import { accionTrasErrorCompartir, puedeCompartirArchivo, tipoParaCompartir } from '../../lib/chat/compartir';
import { isInstalledAppleApp } from '../../lib/chat/file-card';

export interface DownloadableFile {
  fileName: string;
  contentType: string | null;
  downloadUrl: string;
}

export type DownloadState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Download of one file. In a browser it is the plain link (`<a download>`).
 * In the app installed on an iPhone the file is fetched and handed to the
 * system sheet, so the person never leaves the chat. Safari only opens the
 * sheet inside a tap: if the fetch took too long, the file stays ready and the
 * next tap opens it at once.
 */
export function useFileDownload(file: DownloadableFile) {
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
