'use client';

import { useEffect, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { Loader } from '@mantine/core';
import { IconArrowLeft, IconChevronLeft, IconChevronRight, IconDownload, IconMinus, IconPlus } from '@tabler/icons-react';
import { describeFileType, formatFileSize, splitFileName } from '../../../lib/chat/file-card';
import { stepZoom, zoomPercent, type ZoomRange } from '../../../lib/chat/viewer-zoom';
import { useFileDownload } from '../useFileDownload';
import CompartirAdjunto from '../CompartirAdjunto';
import type { AdjuntoVisor } from '../ChatAttachmentViewer';

/** The name on two lines at most. When it does not fit, the cut goes before the extension. */
function TwoLineName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let width = 0;
    const fit = () => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      const most = parseFloat(getComputedStyle(node).lineHeight) * 2 + 2;
      const fits = (text: string) => {
        node.textContent = text;
        return node.scrollHeight <= most;
      };
      if (fits(name)) return;
      const { start, end } = splitFileName(name);
      const chars = Array.from(start);
      let low = 0;
      let high = chars.length;
      while (low < high) {
        const half = Math.ceil((low + high) / 2);
        if (fits(`${chars.slice(0, half).join('')}…${end}`)) low = half;
        else high = half - 1;
      }
      fits(`${chars.slice(0, low).join('')}…${end}`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [name]);
  return <span ref={ref} className='viewer-top__name' aria-hidden />;
}

export function PhoneViewerTop({ file, onClose }: { file: AdjuntoVisor; onClose: () => void }) {
  const { label } = describeFileType(file.contentType, file.fileName);
  return (
    <header className='viewer-top' data-testid='chat-visor-barra'>
      <button type='button' className='viewer-top__back' onClick={onClose} aria-label='Volver' data-testid='chat-visor-cerrar'>
        <IconArrowLeft size={24} stroke={1.8} aria-hidden />
      </button>
      <div className='viewer-top__text'>
        <h2 className='viewer-top__title' aria-label={file.fileName}>
          <TwoLineName name={file.fileName} />
        </h2>
        <p className='viewer-top__meta'>{[label, formatFileSize(file.sizeBytes)].filter(Boolean).join(' · ')}</p>
      </div>
    </header>
  );
}

export function PhoneViewerActions({ file, onNotice }: { file: AdjuntoVisor; onNotice: ComponentProps<typeof CompartirAdjunto>['onAviso'] }) {
  const { state, error, onDownload } = useFileDownload(file);
  const notify = useRef(onNotice);
  notify.current = onNotice;
  useEffect(() => {
    if (error) notify.current({ color: 'red', texto: error });
  }, [error]);
  return (
    <footer className='viewer-actions'>
      {file.shareable !== false && <CompartirAdjunto adjunto={file} onAviso={onNotice} phone />}
      <a
        className='viewer-actions__button'
        href={file.downloadUrl}
        download={file.fileName}
        onClick={(event) => void onDownload(event)}
        aria-busy={state === 'loading' || undefined}
        data-testid='chat-visor-descargar'
      >
        {state === 'loading' ? <Loader size={18} color='currentColor' /> : <IconDownload size={20} stroke={1.8} aria-hidden />}
        {state === 'ready' ? 'Guardar' : 'Descargar'}
      </a>
    </footer>
  );
}

/**
 * Over the document: where the person is (page or image) and the zoom. The zoom
 * fades when it is not in use. For the keyboard and screen readers it is one
 * slider, always there; the round buttons are its touch version.
 */
export function PhoneViewerFloating({
  zoom,
  range,
  shown,
  onZoom,
  onActivity,
  page,
  files,
}: {
  zoom: number;
  range: ZoomRange | null;
  shown: boolean;
  onZoom: (zoom: number) => void;
  onActivity: () => void;
  page: { current: number; total: number } | null;
  files: { current: number; total: number; onPrevious: () => void; onNext: () => void } | null;
}) {
  return (
    <div className='viewer-floating'>
      {files ? (
        <div className='viewer-pill'>
          <button type='button' className='viewer-pill__button' onClick={files.onPrevious} disabled={files.current === 1} aria-label='Anterior'>
            <IconChevronLeft size={20} aria-hidden />
          </button>
          <span className='viewer-pill__text' data-testid='chat-visor-contador'>
            {files.current} de {files.total}
          </span>
          <button type='button' className='viewer-pill__button' onClick={files.onNext} disabled={files.current === files.total} aria-label='Siguiente'>
            <IconChevronRight size={20} aria-hidden />
          </button>
        </div>
      ) : (
        page &&
        page.total > 1 && (
          <div className='viewer-pill viewer-pill--still' data-testid='chat-visor-pagina-actual'>
            <span className='viewer-pill__text' aria-label={`Página ${page.current} de ${page.total}`} role='img'>
              {page.current} de {page.total}
            </span>
          </div>
        )
      )}
      {range && (
        <div className='viewer-pill viewer-zoom' data-shown={shown || undefined} data-testid='chat-visor-zoom'>
          <input
            type='range'
            className='viewer-zoom__slider'
            min={range.min * 100}
            max={range.max * 100}
            step={25}
            value={Math.round(zoom * 100)}
            onChange={(event) => onZoom(Number(event.currentTarget.value) / 100)}
            onFocus={onActivity}
            aria-label='Zoom'
            aria-valuetext={zoomPercent(zoom)}
          />
          <span className='viewer-zoom__touch' aria-hidden>
            <button type='button' tabIndex={-1} className='viewer-pill__button' onClick={() => onZoom(stepZoom(zoom, -1, range))} disabled={zoom <= range.min} title='Alejar'>
              <IconMinus size={20} />
            </button>
            <button type='button' tabIndex={-1} className='viewer-pill__text viewer-zoom__value' onClick={() => onZoom(1)} title='Volver a 100 %'>
              {zoomPercent(zoom)}
            </button>
            <button type='button' tabIndex={-1} className='viewer-pill__button' onClick={() => onZoom(stepZoom(zoom, 1, range))} disabled={zoom >= range.max} title='Acercar'>
              <IconPlus size={20} />
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
