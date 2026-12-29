'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ActionIcon, Alert, Button, Center, Group, Loader, Modal, SegmentedControl, Stack, Table, Tabs, Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconFile,
  IconRefresh,
  IconX,
  IconZoomIn,
  IconZoomOut,
  IconZoomReset,
} from '@tabler/icons-react';
import { formatBytes, urlImagenEnLinea } from '../../lib/chat/attachments';
import {
  lenguajeDe,
  parsearCsv,
  resaltar,
  separadorCsv,
  tipoDeVisor,
  urlVistaAdjunto,
  type TipoVisor,
} from '../../lib/chat/visor';
import ChatMarkdown from './ChatMarkdown';
import CompartirAdjunto, { type AvisoCompartir } from './CompartirAdjunto';
import { brandName } from '../../lib/brand/config';
import { DOCUMENT_ZOOM, SHEET_ZOOM, TEXT_ZOOM, type ZoomRange } from '../../lib/chat/viewer-zoom';
import { useFileDownload } from './useFileDownload';
import { PhoneViewerActions, PhoneViewerFloating, PhoneViewerTop } from './viewer/PhoneViewerBars';
import PhonePdfPages from './viewer/PhonePdfPages';
import { useTouchZoom } from './viewer/useTouchZoom';

/** Lo mínimo de un adjunto para abrirlo en el visor. */
export interface AdjuntoVisor {
  id: number;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  downloadUrl: string;
  /** False hides «Compartir». Files of other modules have no forward route. */
  shareable?: boolean;
}

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
const ZOOM_PASO = 0.5;
/** Escala base del PDF (la misma del visor seguro del SGC). */
const PDF_ESCALA_BASE = 1.3;
/** The zoom control of the phone fades after this time without use. */
const ZOOM_CONTROL_MS = 2500;

/** Zoom and page, wired by the phone layout. Without it, each view works as on desktop. */
interface PhoneControls {
  zoom: number;
  onZoom: (zoom: number) => void;
  onTap: () => void;
  onPage: (current: number, total: number) => void;
}

/** Zoom range of each type on a phone, or null when it has none. */
function phoneZoomRange(type: TipoVisor, sheetsShown: boolean): ZoomRange | null {
  if (type === 'imagen' || type === 'pdf' || type === 'office') return DOCUMENT_ZOOM;
  if (type === 'hoja') return sheetsShown ? SHEET_ZOOM : DOCUMENT_ZOOM;
  if (type === 'texto' || type === 'markdown' || type === 'csv') return TEXT_ZOOM;
  return null;
}

function mensajeDeError(url: string, status: number, cuerpo: { error?: string } | null): string {
  if (status === 404 && !/^\/api\/(chat|proyectos)\//.test(url)) return cuerpo?.error || 'El archivo ya no está disponible.';
  if (status === 404) return 'El archivo ya no está disponible o usted no tiene acceso a esta conversación.';
  if (status === 401) return 'Su sesión venció. Recargue la página e intente de nuevo.';
  if (status === 415) return 'Este tipo de archivo no tiene vista previa.';
  return cuerpo?.error || 'No se pudo preparar la vista previa de este archivo.';
}

async function pedir(url: string, signal: AbortSignal): Promise<Response> {
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) {
    const cuerpo = (await res.json().catch(() => null)) as { error?: string; usarPdf?: boolean } | null;
    throw Object.assign(new Error(mensajeDeError(url, res.status, cuerpo)), { usarPdf: Boolean(cuerpo?.usarPdf) });
  }
  return res;
}

/**
 * VISOR DE ADJUNTOS del chat (2026-10-22). Pedido de Nicolás Rivera: «evitemos
 * la descarga de archivos y tengamos previsualizadores». Al tocar un adjunto
 * SIEMPRE se abre primero este visor; Descargar es un ícono pequeño DENTRO del
 * visor («ya después de abierto, si decidimos si lo descargamos o no»).
 *
 *   - Imagen: zoom (botones, doble clic, Ctrl + rueda o pellizco del
 *     trackpad), arrastrar para moverse, y navegación entre las imágenes de la
 *     conversación (flechas, teclado ← → y deslizar en el celular).
 *   - PDF, Word, PowerPoint y Excel viejo: páginas dibujadas con pdf.js (el
 *     mismo dibujo del visor seguro del SGC); lo que no es PDF lo convierte
 *     Microsoft Graph en el servidor.
 *   - Excel (.xlsx): las hojas en pestañas, con el motor del visor de Excel del
 *     SGC; con «PDF» se ve como lo pagina Office.
 *   - Markdown: renderizado seguro (el mismo del chat, sin HTML crudo).
 *   - CSV: tabla. Texto y código: con resaltado básico.
 *   - Audio y video: el reproductor del navegador, en streaming.
 *   - Lo demás: «sin vista previa» y Descargar.
 *
 * Todo pasa por /api/chat/attachments/<id>/vista, que repite la puerta del hilo.
 */
export default function ChatAttachmentViewer({
  adjuntos,
  indice,
  onIndice,
  onClose,
}: {
  adjuntos: AdjuntoVisor[];
  indice: number;
  onIndice: (i: number) => void;
  onClose: () => void;
}) {
  // Known on the first paint: the document is not loaded twice.
  const movil = useMediaQuery('(max-width: 768px)', undefined, { getInitialValueInEffect: false }) ?? false;
  const actual = adjuntos[Math.min(Math.max(indice, 0), adjuntos.length - 1)];
  const tipo: TipoVisor = actual ? tipoDeVisor(actual.contentType, actual.fileName) : 'ninguno';
  const vista = actual ? urlVistaAdjunto(actual.downloadUrl) : null;
  const tipoEfectivo: TipoVisor = vista || tipo === 'imagen' ? tipo : 'ninguno';
  const [zoom, setZoom] = useState(1);
  const hayVarios = adjuntos.length > 1;
  const conZoom = tipoEfectivo === 'imagen' || tipoEfectivo === 'pdf' || tipoEfectivo === 'office';

  // Phone layout: page being read, whether the Excel shows its sheets, and the zoom control.
  const [page, setPage] = useState<{ current: number; total: number } | null>(null);
  const [sheetsShown, setSheetsShown] = useState(true);
  const [zoomShown, setZoomShown] = useState(true);
  const fadeTimer = useRef<number | null>(null);
  const showZoom = useCallback(() => {
    setZoomShown(true);
    if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
    fadeTimer.current = window.setTimeout(() => setZoomShown(false), ZOOM_CONTROL_MS);
  }, []);
  useEffect(() => {
    showZoom();
    return () => {
      if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
    };
  }, [zoom, page?.total, actual?.id, showZoom]);
  const onPage = useCallback(
    (current: number, total: number) =>
      setPage((before) => (before && before.current === current && before.total === total ? before : { current, total })),
    []
  );
  const onSheetsShown = useCallback((shown: boolean) => {
    setSheetsShown(shown);
    setZoom(1);
    setPage(null);
  }, []);
  // Pages have no zoom while they load or when they fail.
  const hasPages = tipoEfectivo === 'pdf' || tipoEfectivo === 'office' || (tipoEfectivo === 'hoja' && !sheetsShown);
  const zoomRange = movil && (!hasPages || page) ? phoneZoomRange(tipoEfectivo, sheetsShown) : null;

  useEffect(() => {
    setZoom(1);
    setPage(null);
  }, [actual?.id]);

  // Confirmación de «Compartir», ARRIBA del visor y con color; se va sola.
  const [aviso, setAviso] = useState<AvisoCompartir | null>(null);
  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), 6000);
    return () => window.clearTimeout(t);
  }, [aviso]);

  const anterior = useCallback(() => {
    if (indice > 0) onIndice(indice - 1);
  }, [indice, onIndice]);
  const siguiente = useCallback(() => {
    if (indice < adjuntos.length - 1) onIndice(indice + 1);
  }, [indice, adjuntos.length, onIndice]);
  const acercar = useCallback(() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_PASO)), []);
  const alejar = useCallback(() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_PASO)), []);

  // Teclado: ← → navegan, + − acercan y alejan (Esc ya lo maneja el Modal).
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      const destino = e.target as HTMLElement | null;
      if (destino && (destino.tagName === 'INPUT' || destino.tagName === 'TEXTAREA' || destino.isContentEditable)) return;
      if (e.key === 'ArrowLeft' && hayVarios) anterior();
      else if (e.key === 'ArrowRight' && hayVarios) siguiente();
      else if ((e.key === '+' || e.key === '=') && conZoom) acercar();
      else if (e.key === '-' && conZoom) alejar();
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [hayVarios, conZoom, anterior, siguiente, acercar, alejar]);

  if (!actual) return null;

  const phone: PhoneControls | undefined = movil ? { zoom, onZoom: setZoom, onTap: showZoom, onPage } : undefined;

  return (
    <Modal
      opened
      onClose={onClose}
      withCloseButton={false}
      centered
      fullScreen={movil}
      size={tipoEfectivo === 'audio' ? 'md' : '90vw'}
      padding={0}
      radius={movil ? 0 : 'md'}
      // Igual que el visor de imágenes de antes: bloquear el scroll del body lo
      // nota el ResizeObserver del hilo y lo manda al fondo (iPhone).
      lockScroll={false}
      // Por encima del panel de Multimedia, que también es un Modal.
      zIndex={400}
      overlayProps={{ backgroundOpacity: 0.85, blur: 2 }}
      classNames={{ content: `chat-visor__contenido chat-visor__contenido--doc${movil ? ' chat-visor__contenido--movil' : ''}`, body: 'chat-visor__cuerpo' }}
      aria-label={`Vista previa de ${actual.fileName}`}
    >
      {movil ? (
        <PhoneViewerTop file={actual} onClose={onClose} />
      ) : (
        <Group justify='space-between' wrap='nowrap' gap='xs' className='chat-visor__barra' data-testid='chat-visor-barra'>
          <Group gap={6} wrap='nowrap' style={{ minWidth: 0 }}>
            <Text size='sm' fw={600} lineClamp={1} style={{ minWidth: 0 }} title={actual.fileName}>
              {actual.fileName}
            </Text>
            {actual.sizeBytes !== null && (
              <Text span size='xs' className='chat-text-muted' style={{ flexShrink: 0 }}>
                {formatBytes(actual.sizeBytes)}
              </Text>
            )}
          </Group>
          <Group gap={2} wrap='nowrap' style={{ flexShrink: 0 }}>
            {hayVarios && (
              <>
                <ActionIcon variant='subtle' color='gray' onClick={anterior} disabled={indice === 0} aria-label='Anterior'>
                  <IconChevronLeft size={18} />
                </ActionIcon>
                <Text size='xs' className='chat-text-muted' data-testid='chat-visor-contador'>
                  {indice + 1} de {adjuntos.length}
                </Text>
                <ActionIcon variant='subtle' color='gray' onClick={siguiente} disabled={indice === adjuntos.length - 1} aria-label='Siguiente'>
                  <IconChevronRight size={18} />
                </ActionIcon>
              </>
            )}
            {conZoom && (
              <>
                <ActionIcon variant='subtle' color='gray' onClick={alejar} disabled={zoom <= ZOOM_MIN} aria-label='Alejar'>
                  <IconZoomOut size={18} />
                </ActionIcon>
                {!movil && (
                  <Text size='xs' className='chat-text-muted' w={38} ta='center'>
                    {Math.round(zoom * 100)} %
                  </Text>
                )}
                <ActionIcon variant='subtle' color='gray' onClick={acercar} disabled={zoom >= ZOOM_MAX} aria-label='Acercar'>
                  <IconZoomIn size={18} />
                </ActionIcon>
                {zoom !== 1 && (
                  <ActionIcon variant='subtle' color='gray' onClick={() => setZoom(1)} aria-label='Tamaño original'>
                    <IconZoomReset size={18} />
                  </ActionIcon>
                )}
              </>
            )}
            {actual.shareable !== false && <CompartirAdjunto adjunto={actual} onAviso={setAviso} />}
            <DesktopDownload key={actual.id} file={actual} onNotice={setAviso} />
            <ActionIcon variant='subtle' color='gray' onClick={onClose} aria-label='Cerrar' data-testid='chat-visor-cerrar'>
              <IconX size={18} />
            </ActionIcon>
          </Group>
        </Group>
      )}

      {aviso && (
        <Alert
          color={aviso.color}
          variant='light'
          radius={0}
          py={8}
          withCloseButton
          onClose={() => setAviso(null)}
          icon={aviso.color === 'green' ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />}
          role='status'
          data-testid='chat-visor-aviso'
        >
          <Text size='sm'>{aviso.texto}</Text>
        </Alert>
      )}
      <div className='chat-visor__area' data-tipo={tipoEfectivo} data-testid='chat-visor-area'>
        {tipoEfectivo === 'imagen' && (
          <VistaImagen
            key={actual.id}
            // La misma URL de la miniatura: ya está en la caché del navegador.
            // Archivos de proyecto (2026-11-05): la imagen en línea sale de su ruta de vista.
            src={vista && !actual.downloadUrl.startsWith('/api/chat/') ? vista : urlImagenEnLinea(actual.downloadUrl)}
            alt={actual.fileName}
            zoom={zoom}
            setZoom={setZoom}
            phone={phone}
            onAnterior={hayVarios ? anterior : undefined}
            onSiguiente={hayVarios ? siguiente : undefined}
          />
        )}
        {(tipoEfectivo === 'pdf' || tipoEfectivo === 'office') && vista && (
          <VistaPdf key={actual.id} url={vista} zoom={zoom} convertido={tipoEfectivo === 'office'} phone={phone} />
        )}
        {tipoEfectivo === 'hoja' && vista && <VistaHoja key={actual.id} url={vista} phone={phone} onSheetsShown={onSheetsShown} />}
        {(tipoEfectivo === 'markdown' || tipoEfectivo === 'csv' || tipoEfectivo === 'texto') && vista && (
          <VistaTexto key={actual.id} url={vista} tipo={tipoEfectivo} fileName={actual.fileName} phone={phone} />
        )}
        {tipoEfectivo === 'video' && vista && <VistaVideo key={actual.id} url={vista} />}
        {tipoEfectivo === 'audio' && vista && (
          <Center p='lg'>
            <audio key={actual.id} src={vista} controls preload='metadata' style={{ width: '100%' }} data-testid='chat-visor-audio' />
          </Center>
        )}
        {tipoEfectivo === 'ninguno' && <SinVista adjunto={actual} withButton={!movil} />}
        {movil && (
          <PhoneViewerFloating
            zoom={zoom}
            range={zoomRange}
            // The sheets are isolated documents and do not hear the fingers: their zoom stays in view.
            shown={zoomShown || (tipoEfectivo === 'hoja' && sheetsShown)}
            onZoom={setZoom}
            onActivity={showZoom}
            page={page}
            files={hayVarios ? { current: indice + 1, total: adjuntos.length, onPrevious: anterior, onNext: siguiente } : null}
          />
        )}
      </div>
      {movil && <PhoneViewerActions key={actual.id} file={actual} onNotice={setAviso} />}
    </Modal>
  );
}

/** Download icon of the desktop bar. A large iPad with the app installed also gets the system sheet. */
function DesktopDownload({ file, onNotice }: { file: AdjuntoVisor; onNotice: (notice: AvisoCompartir) => void }) {
  const { state, error, onDownload } = useFileDownload(file);
  const notify = useRef(onNotice);
  notify.current = onNotice;
  useEffect(() => {
    if (error) notify.current({ color: 'red', texto: error });
  }, [error]);
  const label = state === 'ready' ? 'Guardar' : 'Descargar';
  return (
    <Tooltip label={label} withArrow>
      <ActionIcon
        component='a'
        href={file.downloadUrl}
        download={file.fileName}
        onClick={(event: React.MouseEvent) => void onDownload(event)}
        loading={state === 'loading'}
        variant='subtle'
        color='gray'
        aria-label={`${label} ${file.fileName}`}
        data-testid='chat-visor-descargar'
      >
        <IconDownload size={17} />
      </ActionIcon>
    </Tooltip>
  );
}

/* ─────────────────────────────── Video ──────────────────────────────── */

const ERROR_MEDIO: Record<number, string> = {
  1: 'se interrumpió la carga',
  2: 'se cortó la conexión',
  3: 'el navegador no pudo decodificarlo',
  4: 'el navegador no admite este formato',
};

/**
 * El reproductor del navegador. Si el video no se puede reproducir (formato
 * o códec que el navegador no admite, conexión cortada), antes quedaba un
 * cuadro gris sin explicación: ahora se dice qué pasó y se ofrece reintentar
 * (Descargar sigue en la barra del visor). El código queda en la consola
 * para diagnosticar (2026-10-26).
 */
function VistaVideo({ url }: { url: string }) {
  const [fallo, setFallo] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  if (fallo) {
    return (
      <ErrorVista
        mensaje={`No se pudo reproducir el video: ${fallo}. Puede descargarlo desde la barra del visor.`}
        onReintentar={() => {
          setFallo(null);
          setIntento((n) => n + 1);
        }}
      />
    );
  }
  return (
    <video
      key={intento}
      className='chat-visor__video'
      src={url}
      controls
      playsInline
      preload='metadata'
      data-testid='chat-visor-video'
      onError={(e) => {
        const err = e.currentTarget.error;
        console.warn('[chat/visor] video', url, err?.code, err?.message);
        setFallo(ERROR_MEDIO[err?.code ?? 0] ?? 'error desconocido');
      }}
    >
      Su navegador no puede reproducir este video.
    </video>
  );
}

/* ─────────────────────────────── Imagen ─────────────────────────────── */

function VistaImagen({
  src,
  alt,
  zoom,
  setZoom,
  onAnterior,
  onSiguiente,
  phone,
}: {
  src: string;
  alt: string;
  zoom: number;
  setZoom: (z: number | ((z: number) => number)) => void;
  onAnterior?: () => void;
  onSiguiente?: () => void;
  phone?: PhoneControls;
}) {
  const marcoRef = useRef<HTMLDivElement>(null);
  const noTouch = useRef<HTMLDivElement>(null);
  useTouchZoom(phone ? marcoRef : noTouch, {
    zoom,
    range: DOCUMENT_ZOOM,
    onZoom: setZoom,
    onTap: phone?.onTap,
    onSwipe: (direction) => (direction === 1 ? onSiguiente?.() : onAnterior?.()),
  });
  const imgRef = useRef<HTMLImageElement>(null);
  const [base, setBase] = useState<{ w: number; h: number } | null>(null);
  const [fallo, setFallo] = useState(false);
  const gesto = useRef<{ x: number; y: number; sl: number; st: number; mueve: boolean } | null>(null);

  // Tamaño «ajustado a la pantalla»: el de la imagen a zoom 1. Al acercar se
  // multiplica ese tamaño y el marco se desplaza (arrastrar o barras).
  const medir = useCallback(() => {
    const img = imgRef.current;
    if (img && zoom === 1) setBase({ w: img.clientWidth, h: img.clientHeight });
  }, [zoom]);

  useEffect(() => {
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [medir]);

  // Ctrl + rueda (o pellizco del trackpad, que el navegador reporta igual) acerca y aleja.
  useEffect(() => {
    const marco = marcoRef.current;
    if (!marco) return;
    const alRodar = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z - e.deltaY * 0.01)));
    };
    marco.addEventListener('wheel', alRodar, { passive: false });
    return () => marco.removeEventListener('wheel', alRodar);
  }, [setZoom]);

  if (fallo) {
    return (
      <Center p='xl'>
        <Text size='sm' className='chat-text-muted'>
          No se pudo mostrar esta imagen (puede ser un formato que su navegador no lee, como HEIC). Use Descargar.
        </Text>
      </Center>
    );
  }

  const estilo =
    zoom === 1 || !base
      ? undefined
      : { width: Math.round(base.w * zoom), height: Math.round(base.h * zoom), maxWidth: 'none', maxHeight: 'none' };

  return (
    <div
      ref={marcoRef}
      className={`chat-visor__marco${zoom > 1 ? ' chat-visor__marco--zoom' : ''}`}
      onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
      onPointerDown={(e) => {
        const m = marcoRef.current;
        if (!m) return;
        gesto.current = { x: e.clientX, y: e.clientY, sl: m.scrollLeft, st: m.scrollTop, mueve: false };
      }}
      onPointerMove={(e) => {
        const g = gesto.current;
        const m = marcoRef.current;
        if (!g || !m || zoom === 1 || e.pointerType === 'touch') return;
        g.mueve = true;
        m.scrollLeft = g.sl - (e.clientX - g.x);
        m.scrollTop = g.st - (e.clientY - g.y);
      }}
      onPointerUp={(e) => {
        const g = gesto.current;
        gesto.current = null;
        if (!g || zoom !== 1 || (phone && e.pointerType === 'touch')) return;
        // Deslizar a los lados (celular o arrastre con el mouse) cambia de imagen.
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx > 0) onAnterior?.();
          else onSiguiente?.();
        }
      }}
      onPointerCancel={() => (gesto.current = null)}
      data-testid='chat-visor-imagen'
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- pasa por la ruta autenticada, no por el optimizador */}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        className='chat-visor__imagen'
        decoding='async'
        draggable={false}
        onLoad={medir}
        onError={() => setFallo(true)}
        style={estilo}
      />
    </div>
  );
}

/* ──────────────────────────── PDF y Office ──────────────────────────── */

function VistaPdf({
  url,
  zoom,
  convertido,
  onFallo,
  phone,
}: {
  url: string;
  zoom: number;
  convertido: boolean;
  /** Si se pasa, quien lo usa decide qué mostrar cuando el PDF no se puede preparar. */
  onFallo?: (mensaje: string) => void;
  phone?: PhoneControls;
}) {
  const paginasRef = useRef<HTMLDivElement>(null);
  const bytesRef = useRef<Uint8Array | null>(null);
  const generacion = useRef(0);
  const [estado, setEstado] = useState<{ tipo: 'cargando' } | { tipo: 'listo' } | { tipo: 'error'; mensaje: string }>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const onFalloRef = useRef(onFallo);
  onFalloRef.current = onFallo;

  const dibujar = useCallback(async (escala: number) => {
    const bytes = bytesRef.current;
    const cont = paginasRef.current;
    if (!bytes || !cont) return;
    const gen = ++generacion.current;
    const { renderPdf } = await import('../sgc/SgcSecureViewer');
    await renderPdf(bytes.slice(), escala * PDF_ESCALA_BASE, cont, () => gen !== generacion.current);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    bytesRef.current = null;
    setEstado({ tipo: 'cargando' });
    pedir(url, ctrl.signal)
      .then(async (res) => {
        bytesRef.current = new Uint8Array(await res.arrayBuffer());
        // On a phone, PhonePdfPages draws the pages.
        if (paginasRef.current) await dibujar(1);
        if (!ctrl.signal.aborted) setEstado({ tipo: 'listo' });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        const mensaje = e instanceof Error ? e.message : String(e);
        setEstado({ tipo: 'error', mensaje });
        onFalloRef.current?.(mensaje);
      });
    return () => ctrl.abort();
  }, [url, intento, dibujar]);

  useEffect(() => {
    if (estado.tipo === 'listo') void dibujar(zoom);
    // Solo cuando cambia el zoom: la primera vez ya se dibujó al cargar.
  }, [zoom]);

  return (
    <>
      {estado.tipo === 'cargando' && (
        <Cargando texto={convertido ? 'Preparando la vista previa del documento…' : 'Cargando el documento…'} />
      )}
      {estado.tipo === 'error' && <ErrorVista mensaje={estado.mensaje} onReintentar={() => setIntento((n) => n + 1)} />}
      {!phone && (
        <div
          ref={paginasRef}
          className='chat-visor__paginas'
          style={{ display: estado.tipo === 'error' ? 'none' : undefined }}
          data-testid='chat-visor-pdf'
        />
      )}
      {phone && estado.tipo === 'listo' && bytesRef.current && (
        <PhonePdfPages
          bytes={bytesRef.current}
          zoom={phone.zoom}
          onZoom={phone.onZoom}
          onTap={phone.onTap}
          onPage={phone.onPage}
          onError={(message) => {
            setEstado({ tipo: 'error', mensaje: message });
            onFalloRef.current?.(message);
          }}
        />
      )}
    </>
  );
}

/* ─────────────────────────────── Excel ──────────────────────────────── */

interface HojasDto {
  hojas: { nombre: string; html: string }[];
  css: string;
  /** Fórmulas sin resultado guardado (libro hecho por un programa): en «Hojas» saldrían vacías. */
  formulasSinCalcular?: number;
}

/** Documento aislado de una hoja: sin scripts (sandbox vacío + CSP), solo estilos. */
function documentoHoja(css: string, html: string): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    '<style>body{margin:12px;background:#fff;color:#111;font:11pt Calibri,Carlito,Arial,sans-serif}table.sgc-hoja td{padding:1px 4px;overflow-wrap:anywhere}p{font-size:10pt;color:#555}</style>',
    // Sticky header: the first print-title row (<thead>) or, without one, the first row of the sheet.
    // The white backdrop's specificity (0,1,3) beats the base `td{background:transparent}` and
    // loses to the cell fills (`table.sgc-hoja .sgc-bg-*`), so colored headers keep their color.
    '<style>table.sgc-hoja thead tr:first-child>td,table.sgc-hoja:not(:has(thead)) tr.sgc-regla+tr>td{position:sticky;top:0;z-index:2;box-shadow:inset 0 -1px 0 #c8ced6}html body .sgc-hoja :where(thead tr:first-child,tr.sgc-regla+tr)>td{background-color:#fff}</style>',
    `<style>${css.replace(/<\/style/gi, '')}</style>`,
    '</head><body>',
    html,
    '</body></html>',
  ].join('');
}

function VistaHoja({ url, phone, onSheetsShown }: { url: string; phone?: PhoneControls; onSheetsShown: (shown: boolean) => void }) {
  const [modo, setModo] = useState<'hojas' | 'pdf'>('hojas');
  useEffect(() => onSheetsShown(modo === 'hojas'), [modo, onSheetsShown]);
  const [datos, setDatos] = useState<HojasDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const [hoja, setHoja] = useState<string | null>('0');
  // Libro con fórmulas sin calcular: se abre en PDF (Excel Online las calcula) y se avisa.
  const [sinCalcular, setSinCalcular] = useState(0);
  const avisado = useRef(false);
  // El PDF que se abrió SOLO (por las fórmulas) no se pudo preparar: se vuelve a «Hojas» y se avisa.
  const [pdfFallido, setPdfFallido] = useState<string | null>(null);
  const alFallarPdf = useCallback(
    (mensaje: string) => {
      if (!sinCalcular) return; // La persona eligió «PDF» o el libro no se lee: se queda el error con Reintentar.
      setPdfFallido(mensaje);
      setModo('hojas');
    },
    [sinCalcular]
  );

  useEffect(() => {
    if (modo !== 'hojas') return;
    const ctrl = new AbortController();
    setError(null);
    setDatos(null);
    pedir(url, ctrl.signal)
      .then(async (res) => {
        const d = (await res.json()) as HojasDto;
        if (!ctrl.signal.aborted) {
          setDatos(d);
          setHoja('0');
          const n = d.formulasSinCalcular ?? 0;
          if (n > 0 && !avisado.current) {
            // Solo la primera vez: si la persona vuelve a «Hojas», se queda ahí.
            avisado.current = true;
            setSinCalcular(n);
            setModo('pdf');
          }
        }
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        // Un libro que exceljs no lee se ve como PDF (lo convierte Office).
        if ((e as { usarPdf?: boolean }).usarPdf) setModo('pdf');
        else setError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [url, modo, intento]);

  const urlPdf = `${url}${url.includes('?') ? '&' : '?'}como=pdf`;

  return (
    <Stack gap={0} className='chat-visor__hoja'>
      <Group justify='flex-end' px='sm' py={6} className='chat-visor__subbarra'>
        <SegmentedControl
          size={phone ? 'md' : 'xs'}
          fullWidth={Boolean(phone)}
          style={phone ? { flex: 1 } : undefined}
          value={modo}
          onChange={(v) => setModo(v as 'hojas' | 'pdf')}
          data={[
            { value: 'hojas', label: 'Hojas' },
            { value: 'pdf', label: 'PDF' },
          ]}
          aria-label='Cómo ver el Excel'
        />
      </Group>
      {pdfFallido && (
        <Alert color='orange' variant='light' radius={0} py={6} icon={<IconAlertTriangle size={16} />} data-testid='chat-visor-pdf-fallido'>
          <Text size='xs'>{pdfFallido} Se muestran las hojas: las fórmulas sin calcular salen vacías; descargue el archivo para ver los resultados.</Text>
        </Alert>
      )}
      {sinCalcular > 0 && !pdfFallido && (
        <Alert color='yellow' variant='light' radius={0} py={6} icon={<IconAlertTriangle size={16} />} data-testid='chat-visor-formulas'>
          <Text size='xs'>
            {modo === 'pdf'
              ? 'Este Excel trae fórmulas sin calcular (lo generó un programa). Se muestra como PDF, que sí las calcula.'
              : 'Este Excel trae fórmulas sin calcular: en esta vista esas celdas salen vacías. Use PDF para ver los resultados.'}
          </Text>
        </Alert>
      )}
      {modo === 'pdf' ? (
        phone ? (
          <VistaPdf url={urlPdf} zoom={phone.zoom} convertido onFallo={alFallarPdf} phone={phone} />
        ) : (
          <VistaPdfConZoom url={urlPdf} onFallo={alFallarPdf} />
        )
      ) : error ? (
        <ErrorVista mensaje={error} onReintentar={() => setIntento((n) => n + 1)} />
      ) : !datos ? (
        <Cargando texto='Leyendo las hojas del Excel…' />
      ) : datos.hojas.length === 0 ? (
        <Center p='xl'>
          <Text size='sm' className='chat-text-muted'>
            El libro no tiene hojas visibles.
          </Text>
        </Center>
      ) : (
        <Tabs value={hoja} onChange={setHoja} keepMounted={false} className='chat-visor__pestanas'>
          {datos.hojas.length > 1 && (
            <Tabs.List className='chat-visor__pestanas-lista'>
              {datos.hojas.map((h, i) => (
                <Tabs.Tab key={i} value={String(i)}>
                  {h.nombre}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          )}
          {datos.hojas.map((h, i) => (
            <Tabs.Panel key={i} value={String(i)} className='chat-visor__pestana'>
              <iframe
                title={`Hoja ${h.nombre}`}
                sandbox=''
                // Room at the end: the zoom control never covers the last rows.
                srcDoc={documentoHoja(phone ? `${datos.css} body{padding-bottom:72px}` : datos.css, h.html)}
                className='chat-visor__iframe'
                style={
                  phone && {
                    width: `${100 / phone.zoom}%`,
                    height: `${100 / phone.zoom}%`,
                    transform: `scale(${phone.zoom})`,
                    transformOrigin: '0 0',
                  }
                }
                data-testid='chat-visor-hoja'
              />
            </Tabs.Panel>
          ))}
        </Tabs>
      )}
    </Stack>
  );
}

/** El PDF del Excel con su propio zoom (la barra del visor no lo maneja en modo hoja). */
function VistaPdfConZoom({ url, onFallo }: { url: string; onFallo?: (mensaje: string) => void }) {
  const [zoom, setZoom] = useState(1);
  return (
    <>
      <Group gap={2} justify='center' py={4}>
        <ActionIcon size='sm' variant='subtle' color='gray' onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_PASO))} aria-label='Alejar'>
          <IconZoomOut size={16} />
        </ActionIcon>
        <ActionIcon size='sm' variant='subtle' color='gray' onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_PASO))} aria-label='Acercar'>
          <IconZoomIn size={16} />
        </ActionIcon>
      </Group>
      <VistaPdf url={url} zoom={zoom} convertido onFallo={onFallo} />
    </>
  );
}

/* ───────────────────────── Markdown, CSV y texto ─────────────────────── */

/** Text on a phone: the pinch makes the letters bigger and the lines wrap again. */
function PhoneTextZoom({ phone, testId, children }: { phone: PhoneControls; testId: string; children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useTouchZoom(boxRef, { zoom: phone.zoom, range: TEXT_ZOOM, onZoom: phone.onZoom, onTap: phone.onTap });
  return (
    <div ref={boxRef} className='chat-visor__texto viewer-scroll' data-testid={testId} tabIndex={0} role='region' aria-label='Texto del archivo'>
      <div style={{ zoom: phone.zoom } as CSSProperties}>{children}</div>
    </div>
  );
}

function VistaTexto({
  url,
  tipo,
  fileName,
  phone,
}: {
  url: string;
  tipo: 'markdown' | 'csv' | 'texto';
  fileName: string;
  phone?: PhoneControls;
}) {
  const [texto, setTexto] = useState<string | null>(null);
  const [recortado, setRecortado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    setTexto(null);
    pedir(url, ctrl.signal)
      .then(async (res) => {
        const t = await res.text();
        if (ctrl.signal.aborted) return;
        setRecortado(res.headers.get('X-Visor-Recortado') === '1');
        setTexto(t);
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [url, intento]);

  if (error) return <ErrorVista mensaje={error} onReintentar={() => setIntento((n) => n + 1)} />;
  if (texto === null) return <Cargando texto='Cargando…' />;

  const content = (
    <>
      {recortado && (
        <Alert color='yellow' variant='light' mb='sm' py={6}>
          <Text size='xs'>El archivo es muy grande: se muestra solo el comienzo. Para verlo completo, descárguelo.</Text>
        </Alert>
      )}
      {tipo === 'markdown' && <ChatMarkdown content={texto} />}
      {tipo === 'csv' && <TablaCsv texto={texto} fileName={fileName} />}
      {tipo === 'texto' && <CodigoResaltado texto={texto} fileName={fileName} />}
    </>
  );
  const testId = `chat-visor-${tipo}`;
  return phone ? (
    <PhoneTextZoom phone={phone} testId={testId}>
      {content}
    </PhoneTextZoom>
  ) : (
    <div className='chat-visor__texto' data-testid={testId}>
      {content}
    </div>
  );
}

function TablaCsv({ texto, fileName }: { texto: string; fileName: string }) {
  const { filas, recortado } = useMemo(() => parsearCsv(texto, separadorCsv(texto, fileName)), [texto, fileName]);
  if (filas.length === 0) {
    return (
      <Text size='sm' className='chat-text-muted'>
        El archivo está vacío.
      </Text>
    );
  }
  const [encabezado, ...cuerpo] = filas;
  return (
    <>
      <Table.ScrollContainer minWidth={300} className='chat-visor__tabla'>
        <Table striped highlightOnHover withTableBorder withColumnBorders stickyHeader fz='xs'>
          <Table.Thead>
            <Table.Tr>
              {encabezado.map((c, i) => (
                <Table.Th key={i}>{c}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {cuerpo.map((f, i) => (
              <Table.Tr key={i}>
                {f.map((c, j) => (
                  <Table.Td key={j}>{c}</Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {recortado && (
        <Text size='xs' className='chat-text-muted' mt='xs'>
          Se muestran las primeras {filas.length} filas.
        </Text>
      )}
    </>
  );
}

function CodigoResaltado({ texto, fileName }: { texto: string; fileName: string }) {
  const fichas = useMemo(() => resaltar(texto, lenguajeDe(fileName)), [texto, fileName]);
  return (
    <pre className='chat-visor__codigo'>
      <code>
        {fichas.map((f, i) =>
          f.clase === 'texto' ? (
            f.texto
          ) : (
            <span key={i} className={`chat-visor__tk chat-visor__tk--${f.clase}`}>
              {f.texto}
            </span>
          )
        )}
      </code>
    </pre>
  );
}

/* ──────────────────────────── Estados comunes ───────────────────────── */

function Cargando({ texto }: { texto: string }) {
  return (
    <Center py='xl'>
      <Group gap='xs'>
        <Loader size='sm' />
        <Text size='sm' className='chat-text-muted'>
          {texto}
        </Text>
      </Group>
    </Center>
  );
}

function ErrorVista({ mensaje, onReintentar }: { mensaje: string; onReintentar: () => void }) {
  return (
    <Center p='lg'>
      <Alert color='red' variant='light' icon={<IconAlertTriangle size={18} />} maw={460} data-testid='chat-visor-error'>
        <Stack gap='xs'>
          <Text size='sm'>{mensaje}</Text>
          <Button size='xs' variant='light' w='fit-content' leftSection={<IconRefresh size={14} />} onClick={onReintentar}>
            Reintentar
          </Button>
        </Stack>
      </Alert>
    </Center>
  );
}

function SinVista({ adjunto, withButton }: { adjunto: AdjuntoVisor; withButton: boolean }) {
  const { onDownload } = useFileDownload(adjunto);
  return (
    <Center p='xl'>
      <Stack align='center' gap='xs' data-testid='chat-visor-sin-vista'>
        <IconFile size={40} stroke={1.3} className='chat-text-muted' />
        <Text size='sm' fw={500} ta='center'>
          Este tipo de archivo no tiene vista previa en {brandName()}.
        </Text>
        {withButton && (
          <Button
            component='a'
            href={adjunto.downloadUrl}
            download={adjunto.fileName}
            onClick={(event: React.MouseEvent) => void onDownload(event)}
            size='xs'
            variant='light'
            leftSection={<IconDownload size={14} />}
          >
            Descargar
          </Button>
        )}
      </Stack>
    </Center>
  );
}
