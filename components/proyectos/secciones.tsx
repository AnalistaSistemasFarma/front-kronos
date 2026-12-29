'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  FileButton,
  Group,
  Menu,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconArchive,
  IconArchiveOff,
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconChevronRight,
  IconFolder,
  IconFolderSymlink,
  IconHistory,
  IconPencil,
  IconFolderPlus,
  IconFolderUp,
  IconDots,
  IconExternalLink,
  IconFile,
  IconFileUpload,
  IconGripVertical,
  IconInfoCircle,
  IconLock,
  IconLogout,
  IconMail,
  IconMessagePlus,
  IconMessages,
  IconPlus,
  IconTicket,
  IconTrash,
  IconUserPlus,
} from '@tabler/icons-react';
import AgentAvatar from '../chat/AgentAvatar';
import ChatAttachmentViewer from '../chat/ChatAttachmentViewer';
import { formatBytes } from '../../lib/chat/attachments';
import {
  MAX_PROJECT_DESCRIPTION_CHARS,
  MAX_PROJECT_INSTRUCTIONS_CHARS,
  MAX_PROJECT_NAME_CHARS,
  PROJECT_ROLE_LABELS,
  type ProjectRole,
} from '../../lib/chat/projects-rules';
import type { ProyectoDetalleDto } from '../../lib/proyectos/tipos';
import { carpetaDeRutaRelativa, migas, nombreCarpeta, subcarpetas, unirCarpetas } from '../../lib/proyectos/carpetas';
import { vistaEstadoAgente, type EstadoAgenteProyectoDto } from '../../lib/proyectos/estado-agente';
import { autoriaAgente } from '../../lib/proyectos/archivos-agente';
import { mergeFolderOrder, moveItem } from '../../lib/proyectos/file-order';
import { LineaEstadoAgente } from './EstadoAgente';
import { FileHistoryDialog, MoveDialog, RenameDialog, type RenameOutcome } from './FileDialogs';
import type { FileEventDto } from '../../lib/proyectos/tipos';
import { fechaCorta } from './api';
import { BadgeRol } from './ui';
import ProjectLogoField from './ProjectLogoField';
import ProjectMarkdownField from './ProjectMarkdownField';
import css from './proyectos.module.css';

/* ───────────────────────────── Conversaciones ───────────────────────────── */

export function ListaConversaciones({
  proyecto,
  activa,
  onAbrir,
  onNueva,
  estados,
  unread,
}: {
  proyecto: ProyectoDetalleDto;
  activa: number | null;
  onAbrir: (id: number) => void;
  onNueva: () => void;
  /** Estado en vivo del agente por conversación (2026-10-20). */
  estados?: ReadonlyMap<number, EstadoAgenteProyectoDto>;
  /** New messages per conversation (2026-12-26). The open one is being read: it shows none. */
  unread?: ReadonlyMap<number, number>;
}) {
  const puedeAbrir = proyecto.capabilities.write && proyecto.agents.some((a) => a.puedoEscribir);
  return (
    <Stack gap={6}>
      {proyecto.capabilities.write && (
        <Tooltip
          label={proyecto.agents.length === 0 ? 'El proyecto no tiene asistentes. Agréguelos en Detalles.' : 'No tiene asignado ninguno de los asistentes del proyecto.'}
          disabled={puedeAbrir}
          withArrow
        >
          <div>
            <Button fullWidth variant='light' leftSection={<IconMessagePlus size={18} />} onClick={onNueva} disabled={!puedeAbrir} data-testid='proyecto-nueva-conversacion'>
              Nueva conversación
            </Button>
          </div>
        </Tooltip>
      )}
      {proyecto.conversations.length === 0 ? (
        <Stack align='center' gap={6} py='lg' px='sm'>
          <ThemeIcon size={40} radius='xl' variant='light'>
            <IconMessages size={22} />
          </ThemeIcon>
          <Text size='sm' fw={600}>
            Todavía no hay conversaciones
          </Text>
          <Text size='xs' c='dimmed' ta='center'>
            Cada conversación tiene su propia memoria; todas comparten las instrucciones, los archivos y lo vinculado al proyecto.
          </Text>
        </Stack>
      ) : (
        proyecto.conversations.map((c) => {
          // «Orus está trabajando…» (2026-10-20): el mismo estado del chat, en vivo por el pulso.
          const vista = vistaEstadoAgente(estados?.get(c.id) ?? c.agentStatus ?? null, c.agent.displayName);
          const newMessages = c.id === activa ? 0 : (unread?.get(c.id) ?? 0);
          return (
          <UnstyledButton
            key={c.id}
            onClick={() => onAbrir(c.id)}
            className={`${css.fila} ${css.filaBoton} ${c.id === activa ? css.filaActiva : ''}`}
            aria-current={c.id === activa ? 'true' : undefined}
            data-testid='proyecto-conversacion'
            data-trabajando={vista.trabajando ? 'true' : undefined}
            data-unread={newMessages > 0 ? 'true' : undefined}
          >
            <AgentAvatar code={c.agent.code} displayName={c.agent.displayName} avatarUrl={c.agent.avatarUrl} avatarVersion={c.agent.avatarVersion} size={34} showStatus={false} withTooltip={false} working={vista.trabajando} />
            <div className={css.item} style={{ flex: 1 }}>
              <Group gap={6} wrap='nowrap' justify='space-between'>
                <Text size='sm' fw={newMessages > 0 ? 800 : 600} className={css.truncar}>
                  {c.title ?? 'Conversación'}
                </Text>
                <Text size='xs' c='dimmed' style={{ flexShrink: 0 }}>
                  {fechaCorta(c.lastMessageAt ?? c.createdAt)}
                </Text>
              </Group>
              <Group gap={6} wrap='nowrap'>
                <Text size='xs' c='dimmed' className={css.truncar}>
                  {c.agent.displayName}
                  {c.createdBy ? ` · ${c.createdBy.name}` : ''}
                </Text>
                {c.soloLectura && <IconLock size={12} color='var(--mantine-color-dimmed)' style={{ flexShrink: 0 }} aria-label='Solo lectura' />}
                {newMessages > 0 && (
                  <Badge size='sm' color='red' variant='filled' ml='auto' style={{ flexShrink: 0, textTransform: 'none' }} data-testid='conversation-unread'>
                    {newMessages > 99 ? '99+' : newMessages} {newMessages === 1 ? 'nuevo' : 'nuevos'}
                  </Badge>
                )}
              </Group>
              <LineaEstadoAgente vista={vista} subagentes='tabla' testId='proyecto-conversacion-estado' />
            </div>
          </UnstyledButton>
          );
        })
      )}
    </Stack>
  );
}

/* ─────────────────────────────── Vinculados ─────────────────────────────── */

function Vacio({ icono, titulo, texto }: { icono: React.ReactNode; titulo: string; texto: string }) {
  return (
    <Stack align='center' gap={4} py='md' px='sm'>
      <ThemeIcon size={36} radius='xl' variant='light' color='gray'>
        {icono}
      </ThemeIcon>
      <Text size='sm' fw={600}>
        {titulo}
      </Text>
      <Text size='xs' c='dimmed' ta='center' maw={420}>
        {texto}
      </Text>
    </Stack>
  );
}

export function SeccionVinculados({
  proyecto,
  onVincularCorreo,
  onVincularSolicitud,
  onQuitarCorreo,
  onQuitarSolicitud,
}: {
  proyecto: ProyectoDetalleDto;
  onVincularCorreo: () => void;
  onVincularSolicitud: () => void;
  onQuitarCorreo: (id: number) => void;
  onQuitarSolicitud: (id: number) => void;
}) {
  const puede = proyecto.capabilities.contribute;
  const { emails, requests } = proyecto.links;
  return (
    <Stack gap='lg'>
      <Alert variant='light' color='blue' radius='md' icon={<IconInfoCircle size={18} />} py={8}>
        <Text size='xs'>
          Los asistentes del proyecto pueden consultar lo vinculado, en solo lectura. De cada correo, los miembros y los asistentes ven el
          asunto, el remitente, la fecha y el resumen; el cuerpo solo lo abre quien lo vinculó, desde su Correo.
        </Text>
      </Alert>

      <Stack gap={8}>
        <Group justify='space-between' wrap='nowrap'>
          <Group gap={6} wrap='nowrap'>
            <IconMail size={18} />
            <Text fw={600}>Correos</Text>
            <Badge size='sm' variant='light' color='gray'>
              {emails.length}
            </Badge>
          </Group>
          {puede && (
            <Button size='xs' variant='light' leftSection={<IconPlus size={16} />} onClick={onVincularCorreo} data-testid='proyecto-vincular-correo'>
              Vincular correo
            </Button>
          )}
        </Group>
        {emails.length === 0 ? (
          <Vacio icono={<IconMail size={18} />} titulo='Sin correos vinculados' texto='Vincule hilos de su buzón para que el equipo y los asistentes tengan el contexto.' />
        ) : (
          emails.map((e) => (
            <Card key={e.id} withBorder radius='md' p='sm' data-testid='proyecto-correo'>
              <Group justify='space-between' wrap='nowrap' align='flex-start' gap='xs'>
                <div className={css.item} style={{ flex: 1 }}>
                  <Text size='sm' fw={600} lineClamp={2}>
                    {e.subject || '(Sin asunto)'}
                  </Text>
                  <Text size='xs' c='dimmed' className={css.truncar}>
                    {e.senderName ?? e.senderEmail ?? 'Remitente desconocido'}
                    {e.lastMessageAt ? ` · ${fechaCorta(e.lastMessageAt)}` : ''}
                    {e.messageCount ? ` · ${e.messageCount} ${e.messageCount === 1 ? 'mensaje' : 'mensajes'}` : ''}
                  </Text>
                </div>
                {(e.abrirUrl || e.puedoQuitar) && (
                  <Menu position='bottom-end' withinPortal>
                    <Menu.Target>
                      <ActionIcon variant='subtle' color='gray' aria-label='Opciones del correo'>
                        <IconDots size={18} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {e.abrirUrl && (
                        <Menu.Item component='a' href={e.abrirUrl} leftSection={<IconExternalLink size={16} />}>
                          Abrir en mi Correo
                        </Menu.Item>
                      )}
                      {e.puedoQuitar && (
                        <Menu.Item color='red' leftSection={<IconTrash size={16} />} onClick={() => onQuitarCorreo(e.id)}>
                          Quitar del proyecto
                        </Menu.Item>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                )}
              </Group>
              {e.summary && (
                <Text size='sm' mt={6} className={css.resumen}>
                  {e.summary}
                </Text>
              )}
              <Text size='xs' c='dimmed' mt={6}>
                Vinculado por {e.linkedBy?.name ?? 'alguien'} · {fechaCorta(e.linkedAt)}
              </Text>
            </Card>
          ))
        )}
      </Stack>

      <Stack gap={8}>
        <Group justify='space-between' wrap='nowrap'>
          <Group gap={6} wrap='nowrap'>
            <IconTicket size={18} />
            <Text fw={600}>Solicitudes</Text>
            <Badge size='sm' variant='light' color='gray'>
              {requests.length}
            </Badge>
          </Group>
          {puede && (
            <Button size='xs' variant='light' leftSection={<IconPlus size={16} />} onClick={onVincularSolicitud} data-testid='proyecto-vincular-solicitud'>
              Vincular solicitud
            </Button>
          )}
        </Group>
        {requests.length === 0 ? (
          <Vacio icono={<IconTicket size={18} />} titulo='Sin solicitudes vinculadas' texto={`Vincule casos de ${proyecto.company.companyName} en los que usted participa.`} />
        ) : (
          requests.map((s) => (
            <Card key={s.id} withBorder radius='md' p='sm' data-testid='proyecto-solicitud'>
              <Group justify='space-between' wrap='nowrap' align='flex-start' gap='xs'>
                <div className={css.item} style={{ flex: 1 }}>
                  <Group gap={6} wrap='nowrap'>
                    <Anchor href={s.url} size='sm' fw={700} style={{ flexShrink: 0 }}>
                      #{s.idRequest}
                    </Anchor>
                    <Text size='sm' fw={600} className={css.truncar}>
                      {s.subject}
                    </Text>
                  </Group>
                  <Group gap={6} mt={4} wrap='wrap'>
                    {s.estado && (
                      <Badge size='sm' variant='light' color={/resuel|cerrad/i.test(s.estado) ? 'green' : /cancel/i.test(s.estado) ? 'gray' : 'blue'}>
                        {s.estado}
                      </Badge>
                    )}
                    {s.processName && (
                      <Text size='xs' c='dimmed' className={css.truncar}>
                        {s.processName}
                      </Text>
                    )}
                  </Group>
                </div>
                {s.puedoQuitar && (
                  <Tooltip label='Quitar del proyecto' withArrow>
                    <ActionIcon variant='subtle' color='red' aria-label={`Quitar la solicitud ${s.idRequest}`} onClick={() => onQuitarSolicitud(s.id)}>
                      <IconTrash size={18} />
                    </ActionIcon>
                  </Tooltip>
                )}
              </Group>
              <Text size='xs' c='dimmed' mt={6}>
                Vinculada por {s.linkedBy?.name ?? 'alguien'} · {fechaCorta(s.linkedAt)}
              </Text>
            </Card>
          ))
        )}
      </Stack>
    </Stack>
  );
}

/* ──────────────────────────────── Archivos ──────────────────────────────── */

/** Un lote de carga: archivos que van a una misma carpeta (null = la raíz). */
export interface LoteArchivos {
  folder: string | null;
  files: File[];
}

export function SeccionArchivos({
  proyecto,
  subiendo,
  onSubir,
  onQuitar,
  onCrearCarpeta,
  onQuitarCarpeta,
  onMoveFiles,
  onRenameFile,
  onRenameFolder,
  loadHistory,
  onReorder,
  proposals,
}: {
  proyecto: ProyectoDetalleDto;
  subiendo: boolean;
  onSubir: (lotes: LoteArchivos[]) => void;
  onQuitar: (id: number) => void;
  onCrearCarpeta: (path: string) => Promise<boolean>;
  onQuitarCarpeta: (path: string) => void;
  /** Moves files to a folder (null = the root), 2026-12-21. */
  onMoveFiles: (ids: number[], folder: string | null) => Promise<void>;
  onRenameFile: (id: number, name: string) => Promise<RenameOutcome>;
  onRenameFolder: (path: string, name: string) => Promise<RenameOutcome>;
  loadHistory?: () => Promise<FileEventDto[] | null>;
  /** Saves the manual order (2026-12-17): receives EVERY file id of the project, in the new order. */
  onReorder?: (fileIds: number[]) => void;
  /** Pending proposals of the agents (FileProposals), above the files. */
  proposals?: ReactNode;
}) {
  // Visor del chat (2026-11-05, Nicolás Rivera: «previsualizar y compartir idéntico como lo
  // tenemos en el chat»): al tocar un archivo se abre el visor; Descargar y Compartir van adentro.
  const [visor, setVisor] = useState<number | null>(null);
  // 2026-11-06 (reunión con Juan Mora): CARPETAS. Se navega por carpetas; «Cargar carpeta» sube una
  // carpeta completa con su estructura.
  const [actual, setActual] = useState<string | null>(null);
  const [nueva, setNueva] = useState<string | null>(null);
  const inputCarpeta = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // Atributos no estándar del selector de carpetas (Chrome, Edge, Safari y Firefox los admiten).
    inputCarpeta.current?.setAttribute('webkitdirectory', '');
    inputCarpeta.current?.setAttribute('directory', '');
  }, []);
  const todas = useMemo(() => {
    const set = new Set(proyecto.folders);
    for (const f of proyecto.files) if (f.folderPath) set.add(f.folderPath);
    return [...set];
  }, [proyecto.folders, proyecto.files]);
  // Si la carpeta en la que estaba desapareció (la quitaron), se vuelve a la raíz.
  useEffect(() => {
    if (actual && !todas.includes(actual)) setActual(null);
  }, [actual, todas]);
  const hijas = subcarpetas(todas, actual);
  const archivos = proyecto.files.filter((f) => (f.folderPath ?? null) === actual);
  // MANUAL ORDER (2026-12-17, SynerLink conv. 1 msg 57111): owner and editor
  // drag a row or use the up / down buttons (keyboard and phone). Readers only see the order.
  const canReorder = Boolean(onReorder) && proyecto.capabilities.contribute && !proyecto.archived && archivos.length > 1;
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const reorderAt = (from: number, to: number) => {
    if (!onReorder || from === to || to < 0 || to >= archivos.length) return;
    const nextIds = moveItem(archivos.map((f) => f.id), from, to);
    onReorder(mergeFolderOrder(proyecto.files.map((f) => f.id), nextIds));
    setAnnouncement(`${archivos[from].fileName}: posición ${to + 1} de ${archivos.length}.`);
  };
  const dropOn = (targetId: number) => {
    const fromIndex = archivos.findIndex((f) => f.id === draggingId);
    const toIndex = archivos.findIndex((f) => f.id === targetId);
    setDraggingId(null);
    setOverId(null);
    if (fromIndex >= 0 && toIndex >= 0) reorderAt(fromIndex, toIndex);
  };
  // RENAME and MOVE (2026-12-21, SynerLink conv. 1 msg 58354): owner and editors; readers only look.
  const canModify = proyecto.capabilities.contribute && !proyecto.archived;
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<{ kind: 'file'; id: number; name: string } | { kind: 'folder'; path: string } | null>(null);
  const [moving, setMoving] = useState<number[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dropFolder, setDropFolder] = useState<string | null | undefined>(undefined);
  useEffect(() => setSelected(new Set()), [actual]);
  const toggleSelected = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const draggedIds = (): number[] => (draggingId === null ? [] : selected.has(draggingId) && selected.size > 1 ? [...selected] : [draggingId]);
  // A folder (or a crumb) accepts the files being dragged; null = the root.
  const folderDropProps = (folder: string | null) =>
    canModify && draggingId !== null && folder !== actual
      ? {
          onDragOver: (e: ReactDragEvent) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropFolder !== folder) setDropFolder(folder);
          },
          onDragLeave: () => setDropFolder(undefined),
          onDrop: (e: ReactDragEvent) => {
            e.preventDefault();
            const ids = draggedIds();
            setDraggingId(null);
            setOverId(null);
            setDropFolder(undefined);
            setSelected(new Set());
            if (ids.length) void onMoveFiles(ids, folder);
          },
        }
      : {};
  const movingFolder = moving && moving.length > 0 ? proyecto.files.find((f) => f.id === moving[0])?.folderPath ?? null : undefined;
  const movingSameFolder = moving?.every((id) => (proyecto.files.find((f) => f.id === id)?.folderPath ?? null) === movingFolder) ?? false;

  const subirCarpeta = (lista: FileList | null) => {
    const files = Array.from(lista ?? []);
    if (files.length === 0) return;
    const porCarpeta = new Map<string, File[]>();
    for (const f of files) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
      let folder: string | null = actual;
      try {
        folder = unirCarpetas(actual, carpetaDeRutaRelativa(rel));
      } catch {
        folder = actual;
      }
      const key = folder ?? '';
      porCarpeta.set(key, [...(porCarpeta.get(key) ?? []), f]);
    }
    onSubir([...porCarpeta.entries()].map(([k, v]) => ({ folder: k || null, files: v })));
    if (inputCarpeta.current) inputCarpeta.current.value = '';
  };

  return (
    <Stack gap={8}>
      {visor !== null && archivos.length > 0 && (
        <ChatAttachmentViewer
          adjuntos={archivos.map((f) => ({
            id: f.id,
            fileName: f.fileName,
            contentType: f.contentType,
            sizeBytes: f.sizeBytes,
            downloadUrl: f.downloadUrl,
          }))}
          indice={visor}
          onIndice={setVisor}
          onClose={() => setVisor(null)}
        />
      )}
      {proposals}
      <Group justify='space-between' wrap='wrap' gap='xs'>
        <Text size='xs' c='dimmed' style={{ flex: '1 1 220px' }}>
          Base de conocimiento del proyecto: los asistentes los leen en todas sus conversaciones. Organícelos en carpetas
          {canModify ? '; ordénelos con las flechas o arrastrándolos, y arrástrelos sobre una carpeta para moverlos.' : '.'}
        </Text>
        <Group gap='xs'>
          {loadHistory && (
            <Button variant='subtle' color='gray' leftSection={<IconHistory size={18} />} onClick={() => setHistoryOpen(true)} data-testid='project-files-history'>
              Historial
            </Button>
          )}
        {proyecto.capabilities.contribute && (
          <Group gap='xs'>
            <Button variant='subtle' leftSection={<IconFolderPlus size={18} />} onClick={() => setNueva('')} data-testid='proyecto-nueva-carpeta'>
              Nueva carpeta
            </Button>
            <input ref={inputCarpeta} type='file' multiple hidden onChange={(e) => subirCarpeta(e.currentTarget.files)} data-testid='proyecto-input-carpeta' />
            <Button variant='subtle' leftSection={<IconFolderUp size={18} />} loading={subiendo} onClick={() => inputCarpeta.current?.click()} data-testid='proyecto-subir-carpeta'>
              Cargar carpeta
            </Button>
            <FileButton onChange={(f) => (f && f.length ? onSubir([{ folder: actual, files: f }]) : undefined)} multiple>
              {(props) => (
                <Button {...props} variant='light' leftSection={<IconFileUpload size={18} />} loading={subiendo} data-testid='proyecto-subir-archivos'>
                  Cargar archivos
                </Button>
              )}
            </FileButton>
          </Group>
        )}
        </Group>
      </Group>

      {canModify && selected.size > 0 && (
        <Group gap='xs' wrap='wrap' p={8} style={{ border: '1px solid var(--mantine-primary-color-filled)', borderRadius: 8 }} data-testid='project-files-selection'>
          <Text size='sm' fw={600} style={{ flex: '1 1 auto' }}>
            {selected.size === 1 ? '1 archivo seleccionado' : `${selected.size} archivos seleccionados`}
          </Text>
          <Button size='xs' leftSection={<IconFolderSymlink size={16} />} onClick={() => setMoving([...selected])} data-testid='project-files-move-selected'>
            Mover a…
          </Button>
          <Button size='xs' variant='default' onClick={() => setSelected(new Set())}>
            Quitar selección
          </Button>
        </Group>
      )}

      {/* Migas de pan de la carpeta actual. */}
      <Group gap={4} wrap='wrap' data-testid='proyecto-migas'>
        <Anchor
          component='button'
          type='button'
          size='sm'
          fw={actual ? 400 : 600}
          onClick={() => setActual(null)}
          {...folderDropProps(null)}
          style={dropFolder === null ? { outline: '2px dashed var(--mantine-primary-color-filled)', borderRadius: 4 } : undefined}
        >
          Archivos
        </Anchor>
        {migas(actual).map((m) => (
          <Group key={m.ruta} gap={4} wrap='nowrap'>
            <IconChevronRight size={14} color='var(--mantine-color-dimmed)' />
            <Anchor
              component='button'
              type='button'
              size='sm'
              fw={m.ruta === actual ? 600 : 400}
              onClick={() => setActual(m.ruta)}
              {...folderDropProps(m.ruta)}
              style={dropFolder === m.ruta ? { outline: '2px dashed var(--mantine-primary-color-filled)', borderRadius: 4 } : undefined}
            >
              {m.nombre}
            </Anchor>
          </Group>
        ))}
      </Group>

      {nueva !== null && (
        <Group gap='xs' align='flex-end' wrap='wrap'>
          <TextInput
            autoComplete='off'
            data-1p-ignore='true'
            data-lpignore='true'
            label={actual ? `Nueva carpeta dentro de ${nombreCarpeta(actual)}` : 'Nueva carpeta'}
            value={nueva}
            onChange={(e) => setNueva(e.currentTarget.value)}
            maxLength={100}
            autoFocus
            style={{ flex: '1 1 240px' }}
            data-testid='proyecto-nueva-carpeta-nombre'
          />
          <Button
            disabled={!nueva.trim()}
            loading={subiendo}
            onClick={async () => {
              const ok = await onCrearCarpeta([actual ?? '', nueva.trim()].filter(Boolean).join('/'));
              if (ok) setNueva(null);
            }}
            data-testid='proyecto-crear-carpeta'
          >
            Crear
          </Button>
          <Button variant='default' onClick={() => setNueva(null)}>
            Cancelar
          </Button>
        </Group>
      )}

      {hijas.map((h) => (
        <Group
          key={h}
          gap='sm'
          wrap='nowrap'
          className={css.fila}
          style={{ border: dropFolder === h ? '2px dashed var(--mantine-primary-color-filled)' : '1px solid var(--mantine-color-default-border)' }}
          {...folderDropProps(h)}
          data-testid='proyecto-carpeta'
          data-folder-path={h}
        >
          <ThemeIcon variant='light' color='yellow' size={34} radius='md' style={{ flexShrink: 0 }}>
            <IconFolder size={18} />
          </ThemeIcon>
          <div className={css.item} style={{ flex: 1 }}>
            <Anchor component='button' type='button' size='sm' fw={600} onClick={() => setActual(h)} className={css.truncar} style={{ display: 'block', textAlign: 'left', maxWidth: '100%' }}>
              {nombreCarpeta(h)}
            </Anchor>
            <Text size='xs' c='dimmed'>
              {proyecto.files.filter((f) => f.folderPath === h || f.folderPath?.startsWith(`${h}/`)).length} archivo(s)
            </Text>
          </div>
          {canModify && (
            <Tooltip label='Cambiar el nombre de la carpeta' withArrow>
              <ActionIcon variant='subtle' color='gray' aria-label={`Cambiar el nombre de la carpeta ${nombreCarpeta(h)}`} onClick={() => setRenaming({ kind: 'folder', path: h })} data-testid='project-folder-rename'>
                <IconPencil size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          {canModify && (
            <Tooltip label='Quitar la carpeta (solo si está vacía)' withArrow>
              <ActionIcon variant='subtle' color='red' aria-label={`Quitar la carpeta ${nombreCarpeta(h)}`} onClick={() => onQuitarCarpeta(h)}>
                <IconTrash size={18} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      ))}

      {archivos.length === 0 && hijas.length === 0 ? (
        <Vacio
          icono={<IconFile size={18} />}
          titulo={actual ? 'Esta carpeta está vacía' : 'El proyecto no tiene archivos'}
          texto={actual ? 'Cargue archivos o una carpeta completa aquí.' : 'Cargue manuales, plantillas o documentos, o una carpeta completa con su estructura.'}
        />
      ) : (
        archivos.map((f, i) => (
          <Group
            key={f.id}
            gap='sm'
            wrap='nowrap'
            className={css.fila}
            draggable={canModify}
            onDragStart={
              canModify
                ? (e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(f.id));
                    setDraggingId(f.id);
                  }
                : undefined
            }
            onDragOver={
              canReorder && draggingId !== null && draggedIds().length === 1
                ? (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (overId !== f.id) setOverId(f.id);
                  }
                : undefined
            }
            onDrop={
              canReorder && draggingId !== null && draggedIds().length === 1
                ? (e) => {
                    e.preventDefault();
                    dropOn(f.id);
                  }
                : undefined
            }
            onDragEnd={
              canModify
                ? () => {
                    setDraggingId(null);
                    setOverId(null);
                    setDropFolder(undefined);
                  }
                : undefined
            }
            style={{
              border: `1px solid ${overId === f.id && draggingId !== f.id ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
              opacity: draggingId !== null && draggedIds().includes(f.id) ? 0.5 : 1,
            }}
            data-testid='project-file-row'
            data-file-id={f.id}
          >
            {canModify && (
              <Checkbox
                size='sm'
                checked={selected.has(f.id)}
                onChange={() => toggleSelected(f.id)}
                aria-label={`Seleccionar ${f.fileName}`}
                style={{ flexShrink: 0 }}
                data-testid='project-file-select'
              />
            )}
            {canModify && (
              <Tooltip label={canReorder ? 'Arrastre para cambiar el orden o para moverlo a una carpeta' : 'Arrastre sobre una carpeta para moverlo'} withArrow>
                <Box visibleFrom='sm' component='span' style={{ display: 'inline-flex', cursor: 'grab', color: 'var(--mantine-color-dimmed)', flexShrink: 0 }} aria-hidden='true' data-testid='project-file-drag'>
                  <IconGripVertical size={18} />
                </Box>
              </Tooltip>
            )}
            <ThemeIcon variant='light' size={34} radius='md' style={{ flexShrink: 0 }}>
              <IconFile size={18} />
            </ThemeIcon>
            <div className={css.item} style={{ flex: 1 }}>
              <Anchor
                component='button'
                type='button'
                onClick={() => setVisor(i)}
                size='sm'
                className={css.truncar}
                style={{ display: 'block', textAlign: 'left', maxWidth: '100%' }}
                data-testid='proyecto-archivo-abrir'
              >
                {f.fileName}
              </Anchor>
              <Text size='xs' c='dimmed' className={css.truncar}>
                {f.sizeBytes !== null ? `${formatBytes(f.sizeBytes)} · ` : ''}
                {fechaCorta(f.createdAt)}
                {f.uploadedByAgent
                  ? ` · ${autoriaAgente(f.uploadedByAgent.name, f.uploadedByAgent.idConversation)}`
                  : f.uploadedBy
                    ? ` · ${f.uploadedBy.name}`
                    : ''}
              </Text>
            </div>
            {canReorder && (
              <Group gap={0} wrap='nowrap' style={{ flexShrink: 0 }}>
                <ActionIcon
                  variant='subtle'
                  color='gray'
                  disabled={i === 0}
                  aria-label={`Subir ${f.fileName}`}
                  onClick={() => reorderAt(i, i - 1)}
                  data-testid='project-file-move-up'
                >
                  <IconArrowUp size={16} />
                </ActionIcon>
                <ActionIcon
                  variant='subtle'
                  color='gray'
                  disabled={i === archivos.length - 1}
                  aria-label={`Bajar ${f.fileName}`}
                  onClick={() => reorderAt(i, i + 1)}
                  data-testid='project-file-move-down'
                >
                  <IconArrowDown size={16} />
                </ActionIcon>
              </Group>
            )}
            {canModify && (
              <Tooltip label='Cambiar el nombre' withArrow>
                <ActionIcon
                  variant='subtle'
                  color='gray'
                  aria-label={`Cambiar el nombre de ${f.fileName}`}
                  onClick={() => setRenaming({ kind: 'file', id: f.id, name: f.fileName })}
                  // Phone: the menu has "Cambiar nombre"; the row keeps room for the name.
                  visibleFrom='sm'
                  style={{ flexShrink: 0 }}
                  data-testid='project-file-rename'
                >
                  <IconPencil size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            {(canModify || f.puedoQuitar) && (
              <Menu position='bottom-end' withinPortal>
                <Menu.Target>
                  <ActionIcon variant='subtle' aria-label={`Opciones de ${f.fileName}`} data-testid='proyecto-archivo-opciones'>
                    <IconDots size={18} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {canModify && (
                    <>
                      <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setRenaming({ kind: 'file', id: f.id, name: f.fileName })}>
                        Cambiar nombre
                      </Menu.Item>
                      <Menu.Item leftSection={<IconArrowRight size={14} />} onClick={() => setMoving([f.id])} data-testid='project-file-move'>
                        Mover a…
                      </Menu.Item>
                    </>
                  )}
                  {canModify && f.puedoQuitar && <Menu.Divider />}
                  {f.puedoQuitar && (
                    <Menu.Item color='red' leftSection={<IconTrash size={14} />} onClick={() => onQuitar(f.id)}>
                      Quitar del proyecto
                    </Menu.Item>
                  )}
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        ))
      )}
      <span className='sr-only' role='status' aria-live='polite'>
        {announcement}
      </span>
      <RenameDialog
        opened={renaming !== null}
        title={renaming?.kind === 'folder' ? 'Cambiar el nombre de la carpeta' : 'Cambiar el nombre del archivo'}
        label='Nuevo nombre'
        initialName={renaming?.kind === 'folder' ? nombreCarpeta(renaming.path) : (renaming?.name ?? '')}
        keepExtension={renaming?.kind === 'file'}
        onClose={() => setRenaming(null)}
        onSave={async (name) => {
          if (!renaming) return { ok: true };
          if (renaming.kind === 'file') return onRenameFile(renaming.id, name);
          const r = await onRenameFolder(renaming.path, name);
          if (r.ok && actual && (actual === renaming.path || actual.startsWith(`${renaming.path}/`))) {
            const parent = renaming.path.includes('/') ? renaming.path.slice(0, renaming.path.lastIndexOf('/') + 1) : '';
            setActual(`${parent}${name.trim()}${actual.slice(renaming.path.length)}`);
          }
          return r;
        }}
      />
      <MoveDialog
        opened={moving !== null}
        count={moving?.length ?? 0}
        folders={todas}
        currentFolder={movingSameFolder ? movingFolder : undefined}
        onClose={() => setMoving(null)}
        onMove={async (folder) => {
          const ids = moving ?? [];
          setSelected(new Set());
          await onMoveFiles(ids, folder);
        }}
      />
      {loadHistory && <FileHistoryDialog opened={historyOpen} onClose={() => setHistoryOpen(false)} load={loadHistory} />}
    </Stack>
  );
}

/* ──────────────────────────────── Miembros ──────────────────────────────── */

export function SeccionMiembros({
  proyecto,
  miId,
  onInvitar,
  onCambiarRol,
  onRetirar,
}: {
  proyecto: ProyectoDetalleDto;
  miId: string | undefined;
  onInvitar: () => void;
  onCambiarRol: (idUser: string, role: 'editor' | 'reader') => void;
  onRetirar: (idUser: string, esYo: boolean) => void;
}) {
  const admin = proyecto.capabilities.manageMembers;
  return (
    <Stack gap={8}>
      <Group justify='space-between' wrap='wrap' gap='xs'>
        <Text size='xs' c='dimmed' style={{ flex: '1 1 220px' }}>
          Dueño: administra todo. Editor: conversa con los asistentes, vincula y carga archivos. Lector: solo consulta.
        </Text>
        {admin && (
          <Button variant='light' leftSection={<IconUserPlus size={18} />} onClick={onInvitar} data-testid='proyecto-invitar'>
            Invitar personas
          </Button>
        )}
      </Group>
      {proyecto.members.map((m) => {
        const esYo = m.id === miId;
        return (
          <Group key={m.id} gap='sm' wrap='nowrap' className={css.fila} style={{ border: '1px solid var(--mantine-color-default-border)' }} data-testid='proyecto-miembro'>
            <AgentAvatar code={m.id} displayName={m.name} avatarUrl={m.avatarUrl} size={34} showStatus={false} withTooltip={false} />
            <div className={css.item} style={{ flex: 1 }}>
              <Text size='sm' fw={500} className={css.truncar}>
                {m.name}
                {esYo ? ' (usted)' : ''}
              </Text>
              <Text size='xs' c='dimmed' className={css.truncar}>
                {m.email}
              </Text>
            </div>
            {admin && m.role !== 'owner' ? (
              <Menu position='bottom-end' withinPortal>
                <Menu.Target>
                  <Button variant='default' size='xs' rightSection={<IconDots size={14} />} aria-label={`Rol de ${m.name}: ${PROJECT_ROLE_LABELS[m.role]}`}>
                    {PROJECT_ROLE_LABELS[m.role]}
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>Rol</Menu.Label>
                  {(['editor', 'reader'] as const).map((r) => (
                    <Menu.Item key={r} onClick={() => onCambiarRol(m.id, r)} disabled={m.role === r}>
                      {PROJECT_ROLE_LABELS[r]}
                    </Menu.Item>
                  ))}
                  <Menu.Divider />
                  <Menu.Item color='red' leftSection={<IconTrash size={16} />} onClick={() => onRetirar(m.id, false)}>
                    Retirar del proyecto
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            ) : (
              <Group gap={4} wrap='nowrap'>
                <BadgeRol role={m.role as ProjectRole} />
                {esYo && proyecto.capabilities.leave && (
                  <Tooltip label='Salir del proyecto' withArrow>
                    <ActionIcon variant='subtle' color='red' aria-label='Salir del proyecto' onClick={() => onRetirar(m.id, true)}>
                      <IconLogout size={18} />
                    </ActionIcon>
                  </Tooltip>
                )}
              </Group>
            )}
          </Group>
        );
      })}
    </Stack>
  );
}

/* ──────────────────────────────── Detalles ──────────────────────────────── */

export function SeccionDetalles({
  proyecto,
  guardando,
  onGuardar,
  onDesignar,
  onRetirarAgente,
  onArchivar,
  onRestaurar,
  onLogoChanged,
}: {
  proyecto: ProyectoDetalleDto;
  guardando: boolean;
  onGuardar: (cambios: { name: string; description: string; instructions: string }) => void;
  /** Project logo saved or removed (2026-12-03); it is stored right away, not with «Guardar cambios». */
  onLogoChanged: (logoVersion: string | null) => void;
  onDesignar: () => void;
  onRetirarAgente: (code: string) => void;
  onArchivar: () => void;
  onRestaurar: () => void;
}) {
  const puedeEditar = proyecto.capabilities.edit && !proyecto.archived;
  const [nombre, setNombre] = useState(proyecto.name);
  const [descripcion, setDescripcion] = useState(proyecto.description ?? '');
  const [instrucciones, setInstrucciones] = useState(proyecto.instructions ?? '');
  useEffect(() => {
    setNombre(proyecto.name);
    setDescripcion(proyecto.description ?? '');
    setInstrucciones(proyecto.instructions ?? '');
  }, [proyecto.name, proyecto.description, proyecto.instructions]);
  const cambio = nombre !== proyecto.name || descripcion !== (proyecto.description ?? '') || instrucciones !== (proyecto.instructions ?? '');

  return (
    <Stack gap='lg'>
      <Stack gap='sm'>
        {puedeEditar && (
          <ProjectLogoField
            mode='live'
            idProject={proyecto.idProject}
            name={proyecto.name}
            logoVersion={proyecto.logoVersion ?? null}
            onChanged={onLogoChanged}
          />
        )}
        <TextInput label='Nombre' value={nombre} onChange={(e) => setNombre(e.currentTarget.value)} readOnly={!puedeEditar} maxLength={MAX_PROJECT_NAME_CHARS} />
        <ProjectMarkdownField
          label='Descripción'
          value={descripcion}
          onChange={setDescripcion}
          readOnly={!puedeEditar}
          maxLength={MAX_PROJECT_DESCRIPTION_CHARS}
          minRows={2}
          maxRows={6}
          placeholder='De qué se trata el proyecto.'
          emptyText='Sin descripción.'
          testId='proyecto-descripcion'
        />
        <ProjectMarkdownField
          label='Instrucciones para los asistentes'
          description='Las leen en cada respuesta, en todas las conversaciones del proyecto.'
          value={instrucciones}
          onChange={setInstrucciones}
          readOnly={!puedeEditar}
          maxLength={MAX_PROJECT_INSTRUCTIONS_CHARS}
          minRows={4}
          maxRows={14}
          placeholder='Qué papel cumplen los asistentes aquí y de qué temas se ocupan.'
          emptyText='Sin instrucciones.'
          testId='proyecto-instrucciones'
        />
        <Group gap={6} wrap='wrap'>
          <Text size='xs' c='dimmed'>
            Empresa: {proyecto.company.companyName} ·{' '}
            {proyecto.agents.length === 0 && proyecto.conversationCount === 0
              ? 'Conectores: se escogen al agregar el primer asistente'
              : `Conectores: ${proyecto.profile.label} (fijos desde la creación)`}
          </Text>
          {/* The phone list does not show it (2026-12-25). Same rule as the list: project update or last message. */}
          <Text size='xs' c='dimmed' data-testid='project-last-activity'>
            Última actividad: {fechaCorta([proyecto.updatedAt, ...proyecto.conversations.map((c) => c.lastMessageAt ?? '')].reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)))}
          </Text>
        </Group>
        {puedeEditar && (
          <Group justify='flex-end'>
            <Button onClick={() => onGuardar({ name: nombre, description: descripcion, instructions: instrucciones })} loading={guardando} disabled={!cambio || !nombre.trim()}>
              Guardar cambios
            </Button>
          </Group>
        )}
      </Stack>

      <Stack gap={8}>
        <Group justify='space-between' wrap='nowrap'>
          <Text fw={600}>Asistentes</Text>
          {proyecto.capabilities.manageAgents && !proyecto.archived && (
            <Button size='xs' variant='light' leftSection={<IconPlus size={16} />} onClick={onDesignar} data-testid='proyecto-designar'>
              Agregar asistente
            </Button>
          )}
        </Group>
        {proyecto.agents.length === 0 && (
          <Text size='sm' c='dimmed' data-testid='proyecto-sin-asistentes'>
            Este proyecto no tiene asistentes: es de las personas. Puede agregar uno o varios cuando los necesite.
          </Text>
        )}
        {proyecto.agents.map((a) => (
          <Group key={a.code} gap='sm' wrap='nowrap' className={css.fila} style={{ border: '1px solid var(--mantine-color-default-border)' }}>
            <AgentAvatar code={a.code} displayName={a.displayName} avatarUrl={a.avatarUrl} avatarVersion={a.avatarVersion} size={34} showStatus={false} withTooltip={false} />
            <div className={css.item} style={{ flex: 1 }}>
              <Text size='sm' fw={600} className={css.truncar}>
                {a.displayName}
              </Text>
              <Text size='xs' c={a.canMention ? 'dimmed' : 'orange'} className={css.truncar}>
                {a.canMention ? a.handle ?? 'Disponible' : a.motivo ?? 'Solo lectura'}
              </Text>
            </div>
            {proyecto.capabilities.manageAgents && !proyecto.archived && (
              <Tooltip label='Retirar del proyecto' withArrow>
                <ActionIcon variant='subtle' color='red' aria-label={`Retirar a ${a.displayName}`} onClick={() => onRetirarAgente(a.code)}>
                  <IconTrash size={18} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        ))}
      </Stack>

      {proyecto.capabilities.archive && (
        <Card withBorder radius='md' p='sm'>
          {proyecto.archived ? (
            <Group justify='space-between' wrap='wrap' gap='xs'>
              <Text size='sm' style={{ flex: '1 1 220px' }}>
                El proyecto está archivado: solo usted lo ve. Restáurelo para que los miembros vuelvan a entrar.
              </Text>
              <Button variant='light' leftSection={<IconArchiveOff size={18} />} onClick={onRestaurar}>
                Restaurar
              </Button>
            </Group>
          ) : (
            <Group justify='space-between' wrap='wrap' gap='xs'>
              <Text size='sm' style={{ flex: '1 1 220px' }}>
                Archivar cierra el proyecto para los miembros y los asistentes. No se borra nada.
              </Text>
              <Button variant='subtle' color='red' leftSection={<IconArchive size={18} />} onClick={onArchivar} data-testid='proyecto-archivar'>
                Archivar
              </Button>
            </Group>
          )}
        </Card>
      )}
    </Stack>
  );
}
