'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { canvasSize, DOCUMENT_ZOOM } from '../../../lib/chat/viewer-zoom';
import { useTouchZoom } from './useTouchZoom';

/** Same scale as the desktop viewer: a page is never wider than this at 100 %. */
const NATURAL_SCALE = 1.3;
const SIDE_ROOM = 24;
/** Wait for the pinch to settle before drawing sharp pages. */
const SETTLE_MS = 180;

interface PageSize {
  width: number;
  height: number;
}

/**
 * PDF pages on a phone. Every page has its place from the start, but only the
 * ones near the screen are drawn, at the resolution of the current zoom: a long
 * document at 300 % would otherwise exhaust the memory of an iPhone.
 */
export default function PhonePdfPages({
  bytes,
  zoom,
  onZoom,
  onTap,
  onPage,
  onError,
}: {
  bytes: Uint8Array;
  zoom: number;
  onZoom: (zoom: number) => void;
  onTap: () => void;
  onPage: (current: number, total: number) => void;
  onError: (message: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageSize[]>([]);
  const [room, setRoom] = useState(0);
  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  const [sharpZoom, setSharpZoom] = useState(zoom);
  const callbacks = useRef({ onPage, onError });
  callbacks.current = { onPage, onError };
  useTouchZoom(boxRef, { zoom, range: DOCUMENT_ZOOM, onZoom, onTap });

  useEffect(() => {
    let stopped = false;
    let opened: PDFDocumentProxy | null = null;
    (async () => {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      // pdf.js takes the buffer over: give it a copy.
      opened = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      const sizes: PageSize[] = [];
      for (let n = 1; n <= opened.numPages && !stopped; n++) {
        const { width, height } = (await opened.getPage(n)).getViewport({ scale: 1 });
        sizes.push({ width, height });
      }
      if (stopped) return;
      setPages(sizes);
      setDoc(opened);
      callbacks.current.onPage(1, sizes.length);
    })().catch(() => {
      if (!stopped) callbacks.current.onError('No se pudo mostrar este documento. Puede descargarlo.');
    });
    return () => {
      stopped = true;
      void opened?.destroy();
    };
  }, [bytes]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setRoom(Math.max(200, box.clientWidth - SIDE_ROOM));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSharpZoom(zoom), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [zoom]);

  // Which pages are drawn, and which one the person is reading.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || pages.length === 0) return;
    const visible = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const index = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) visible.add(index);
          else visible.delete(index);
        });
        setNear(new Set(visible));
      },
      { root: box, rootMargin: '60% 0px' }
    );
    const nodes = Array.from(box.querySelectorAll<HTMLElement>('[data-page]'));
    nodes.forEach((node) => observer.observe(node));
    const report = () => {
      const middle = box.scrollTop + box.clientHeight / 2;
      const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      let current = 1;
      nodes.forEach((node, i) => {
        if (node.offsetTop <= middle) current = i + 1;
      });
      callbacks.current.onPage(atEnd && box.scrollTop > 0 ? nodes.length : current, nodes.length);
    };
    box.addEventListener('scroll', report, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', report);
    };
  }, [pages]);

  return (
    <div
      ref={boxRef}
      className='viewer-scroll'
      style={{ '--viewer-zoom': zoom } as CSSProperties}
      data-testid='chat-visor-pdf'
      tabIndex={0}
      role='region'
      aria-label='Páginas del documento'
    >
      {pages.map((page, i) => {
        const width = Math.min(room, page.width * NATURAL_SCALE);
        return (
          <div
            key={i}
            data-page={i}
            className='viewer-page'
            style={{ '--page-width': `${width}px`, aspectRatio: `${page.width} / ${page.height}` } as CSSProperties}
          >
            {doc && near.has(i) && <PageCanvas doc={doc} index={i} ratio={page.height / page.width} cssWidth={width * sharpZoom} />}
          </div>
        );
      })}
    </div>
  );
}

function PageCanvas({ doc, index, ratio, cssWidth }: { doc: PDFDocumentProxy; index: number; ratio: number; cssWidth: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let stopped = false;
    let cancel = () => {};
    (async () => {
      const page = await doc.getPage(index + 1);
      if (stopped) return;
      const { width, height } = canvasSize(cssWidth, ratio, Math.min(3, window.devicePixelRatio || 1));
      // Drawn apart and copied when ready: the page never blinks while it sharpens.
      const buffer = document.createElement('canvas');
      buffer.width = width;
      buffer.height = height;
      const context = buffer.getContext('2d');
      if (!context) return;
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const task = page.render({ canvasContext: context, viewport });
      cancel = () => task.cancel();
      await task.promise;
      const canvas = ref.current;
      if (!stopped && canvas) {
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d')?.drawImage(buffer, 0, 0);
        canvas.dataset.ready = 'true';
      }
      // Safari frees canvas memory late unless the size goes to zero.
      buffer.width = 0;
      buffer.height = 0;
    })().catch(() => {
      /* Cancelled by a newer zoom, or the document was closed. */
    });
    return () => {
      stopped = true;
      cancel();
    };
  }, [doc, index, ratio, cssWidth]);

  useEffect(() => {
    const canvas = ref.current;
    return () => {
      if (canvas) canvas.width = canvas.height = 0;
    };
  }, []);

  return <canvas ref={ref} data-testid='sgc-visor-pagina' aria-label={`Página ${index + 1}`} role='img' />;
}
