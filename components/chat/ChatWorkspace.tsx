'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useMediaQuery } from '@mantine/hooks';
import { useSoftAccentColor } from '../../hooks/useSoftAccentColor';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Grid,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconBrain,
  IconBuilding,
  IconFolderOff,
  IconLayoutGrid,
  IconList,
  IconHierarchy2,
  IconShieldLock,
  IconMaximize,
  IconMinimize,
  IconSend,
  IconLock,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUsersGroup,
  IconMessageCircle,
  IconPhoto,
  IconPinFilled,
  IconX,
  IconDots,
} from '@tabler/icons-react';
import { useLiveAgentStatus } from '../../lib/chat/live-agent-status';
import AgentAvatar from './AgentAvatar';
import { EsqueletoPantallaChat } from './ChatSkeletons';
import ChatThread from './ChatThread';
import ChatThreadHeader from './ChatThreadHeader';
import {
  GENIE_CLOSE_EASING,
  GENIE_CLOSE_MS,
  findChatLauncher,
  genieCloseFrames,
  prefersReducedMotion,
} from './genie';
import { ChatNudgeButton, ChatNudgeMenu } from './ChatNudgeControls';
import ChatSoundMenu from './ChatSoundMenu';
import InstallAgentAppRow from '../agent-app/InstallAgentAppRow';
import agentAppCss from '../agent-app/agentApp.module.css';
import ChatPhoneActions from './ChatPhoneActions';
import ChatPhoneList, { type ChatRowOptions } from './ChatPhoneList';
import { useChatPins } from './useChatPins';

/*
 * Los tres cuadros (detalle de agente, mensaje masivo, grupo nuevo) quedan
 * SIEMPRE montados en el árbol —los controla su propio prop `abierto`/
 * `opened`, no un `{condicion && <Modal/>}`— para no perder la animación de
 * cierre. Cargarlos con `next/dynamic` (`ssr:false`) no cambia eso: solo saca
 * sus ~800 líneas del bundle que el navegador tiene que parsear e hidratar
 * ANTES de que el campo de texto responda. En un iPhone con red móvil, ese
 * trabajo de JS que nadie pidió todavía es justo lo que se siente como
 * "lento" al abrir el chat.
 */
const AgentDetailModal = dynamic(() => import('./AgentDetailModal'), { ssr: false });
const ChatBroadcastModal = dynamic(() => import('./ChatBroadcastModal'), { ssr: false });
const ChatGroupModal = dynamic(() => import('./ChatGroupModal'), { ssr: false });
const ChatPeopleModal = dynamic(() => import('./ChatPeopleModal'), { ssr: false });
const ChatMediaPanel = dynamic(() => import('./ChatMediaPanel'), { ssr: false });
const ChatConsumoBoton = dynamic(() => import('./ChatConsumoBoton'), { ssr: false });
import { useChatOverview } from './useChatOverview';
import { PHONE_TAB_BAR_QUERY } from '../../lib/navigation/phoneTabBar';
import { precargarHiloDeAgente } from './useChatConversation';
import { readChatListHidden, saveChatListHidden } from './chatListPreference';
import {
  CHAT_CREATE_PARAM,
  CHAT_RAIL_CREATE_EVENT,
  CHAT_RAIL_OPEN_EVENT,
  agentKey,
  chatCreateOptions,
  consumeRouteBeforeChat,
  conversationKey,
  saveRouteBeforeChat,
  peekRouteBeforeChat,
  isChatCreateKind,
  sortConversationsByActivity,
  type ChatCreateDetail,
  type ChatCreateKind,
  type ChatRailOpenDetail,
} from '../../lib/chat/rail';
import {
  describeAgentStatus,
  findAgentByRouteKey,
  formatChatListDate,
  formatChatTime,
  groupAgentsByCompany,
  MIN_SEARCH_CHARS,
  otraPersona,
  toPlainPreview,
  type ChatAgentDto,
  type ChatConversationDto,
  type ChatSearchHit,
} from '../../lib/chat/client';
import { brandName, brandText } from '../../lib/brand/config';

/**
 * Página de chats — /process/chat.
 *
 * Estructura pedida por Nicolás: CARPETAS AGRUPADAS POR EMPRESA, "porque hay
 * agentes de distintas empresas". La forma (búsqueda, agrupación, alternancia
 * cuadrícula/lista, tarjetas) sigue components/process/ProcessView.tsx, que es
 * el patrón del hub.
 *
 * ⚠️ REGLA DE PERMISOS QUE NO SE PUEDE ROMPER
 * Las carpetas se construyen con las empresas de los AGENTES PERMITIDOS
 * (`agent_company`, vía /api/chat/access), NUNCA con las empresas del usuario
 * (`company_user`). Si se derivaran del usuario, alguien con permiso explícito
 * sobre un agente de GSS pero sin fila de GSS no vería a ese agente: el permiso
 * existiría y la carpeta donde mostrarlo no. La agrupación vive en
 * groupAgentsByCompany() (lib/chat/client.ts).
 */

/**
 * Lo que está abierto: un asistente, un grupo, o nada. Nunca las dos cosas.
 */
type Seleccion =
  | { tipo: 'agente'; code: string }
  | { tipo: 'grupo'; id: number }
  | { tipo: 'persona'; id: number }
  | null;

/** Added to the row label, which replaces its content for screen readers. */
const PINNED_LABEL = ', anclado';

/** Pin next to the date, for a pinned chat outside the «Anclados» section. */
function RowPin() {
  return <IconPinFilled size={14} aria-hidden className='chat-text-muted' style={{ flexShrink: 0, marginLeft: 'auto', alignSelf: 'center' }} data-testid='chat-row-pin' />;
}

function AgentCard({
  agent,
  unread,
  statusLabel,
  lastPreview,
  lastAt,
  selected,
  compact,
  phone,
  onSelect,
  onPrecargar,
  status,
  previewPendiente = false,
  pinIcon = false,
  showCompany = false,
}: {
  agent: ChatAgentDto;
  unread: number;
  statusLabel: string;
  lastPreview: string | null;
  /**
   * Todavía no se sabe el último mensaje (la bandeja no ha llegado). Se deja
   * el renglón reservado en blanco en vez de pintar la descripción y
   * reemplazarla un instante después por la vista previa.
   */
  previewPendiente?: boolean;
  lastAt: string | null;
  selected: boolean;
  compact: boolean;
  /** Phone list: short dates and plain status text. */
  phone: boolean;
  onSelect: () => void;
  onPrecargar?: () => void;
  status: Parameters<typeof describeAgentStatus>[0];
} & ChatRowOptions) {
  return (
    <UnstyledButton
      onClick={onSelect}
      onPointerEnter={onPrecargar}
      onPointerDown={onPrecargar}
      className={[
        'chat-agent-card',
        'chat-agent-card--fila',
        compact ? 'chat-agent-card--compact' : '',
        selected ? 'chat-agent-card--selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`Abrir el chat con ${agent.displayName}${pinIcon ? PINNED_LABEL : ''}`}
    >
      <Group gap='sm' wrap='nowrap' align='flex-start' className='chat-agent-card__fila'>
        <AgentAvatar
          code={agent.code}
          working={agent.busy}
          displayName={agent.displayName}
          avatarUrl={agent.avatarUrl}
          avatarVersion={agent.avatarVersion}
          unread={unread}
          status={status}
          size={compact ? 34 : 42}
          showStatus={!agent.retired}
          withTooltip={false}
        />
        <Box className='chat-agent-card__texto' style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap='nowrap' justify='space-between' className='chat-agent-card__cabeza'>
            <Text size='sm' fw={600} lineClamp={1} className='chat-agent-card__nombre'>
              {agent.displayName}
            </Text>
            {pinIcon && <RowPin />}
            {lastAt && (
              <Text size='xs' className='chat-text-muted chat-agent-card__hora' style={{ flexShrink: 0 }}>
                {phone ? formatChatListDate(lastAt) : formatChatTime(lastAt)}
              </Text>
            )}
          </Group>
          <Text size='xs' lineClamp={compact ? 1 : 2} className='chat-text-muted chat-agent-card__previa'>
            {lastPreview || (previewPendiente ? '\u00a0' : agent.description || statusLabel)}
          </Text>
          {!compact && phone && (
            <Text size='xs' className='chat-text-muted' lineClamp={1}>
              {[statusLabel, showCompany && agent.companies.map((c) => c.companyName).join(', '), agent.handle].filter(Boolean).join(' · ')}
            </Text>
          )}
          {!compact && !phone && (
            <Group gap={6} mt={6}>
              <Badge size='xs' variant='light' color={describeAgentStatus(status).color}>
                {statusLabel}
              </Badge>
              {agent.handle && (
                <Text size='xs' className='chat-text-muted'>
                  {agent.handle}
                </Text>
              )}
            </Group>
          )}
        </Box>
      </Group>
    </UnstyledButton>
  );
}

/** Clave de localStorage donde se recuerda el chat expandido en ESTE equipo */
const CHAT_EXPANDIDO_KEY = 'chat-escritorio-expandido';

/**
 * Tarjeta de un GRUPO en la misma lista de los asistentes.
 *
 * Pedido de Nicolás (2026-09-08): "quiero ordenar es como la vista chat, pero
 * que ahí aparezcan los grupos también". Antes vivían en una pantalla aparte;
 * tener dos bandejas obliga a mirar en dos sitios para saber si le escribieron,
 * que es justo lo que un chat no debe hacer.
 *
 * Deliberadamente comparte las clases de `AgentCard` (`chat-agent-card`): en
 * una misma lista, dos tarjetas con estilos distintos se ven como un error.
 * Lo único distinto es el icono —un grupo no tiene una cara— y la línea de
 * abajo, que dice de qué empresa es y cuánta gente hay.
 */
function GroupCard({
  grupo,
  selected,
  compact,
  phone,
  onSelect,
  pinIcon = false,
}: {
  grupo: ChatConversationDto;
  selected: boolean;
  compact: boolean;
  /** Phone list: short dates and plain status text. */
  phone: boolean;
  onSelect: () => void;
} & Pick<ChatRowOptions, 'pinIcon'>) {
  const agentes = (grupo.participants ?? []).filter((p) => p.kind === 'agent');
  const personas = (grupo.participants ?? []).filter((p) => p.kind === 'user');
  const trabajando = (grupo.agentStatuses ?? []).filter((s) => s.state !== 'idle');

  return (
    <UnstyledButton
      onClick={onSelect}
      className={[
        'chat-agent-card',
        'chat-agent-card--fila',
        compact ? 'chat-agent-card--compact' : '',
        selected ? 'chat-agent-card--selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`Abrir el grupo ${grupo.title ?? ''}${pinIcon ? PINNED_LABEL : ''}`}
    >
      <Group gap='sm' wrap='nowrap' align='flex-start' className='chat-agent-card__fila'>
        <Box className='chat-grupo__icono' style={{ flexShrink: 0 }}>
          <IconUsersGroup size={compact ? 20 : 24} />
          {grupo.unreadCount > 0 && (
            <Badge size='xs' circle className='chat-grupo__contador'>
              {grupo.unreadCount}
            </Badge>
          )}
        </Box>

        <Box className='chat-agent-card__texto' style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap='nowrap' justify='space-between' className='chat-agent-card__cabeza'>
            <Text size='sm' fw={600} lineClamp={1} className='chat-agent-card__nombre'>
              {grupo.title ?? 'Grupo'}
            </Text>
            {pinIcon && <RowPin />}
            {grupo.lastMessageAt && (
              <Text size='xs' className='chat-text-muted chat-agent-card__hora' style={{ flexShrink: 0 }}>
                {phone ? formatChatListDate(grupo.lastMessageAt) : formatChatTime(grupo.lastMessageAt)}
              </Text>
            )}
          </Group>

          {trabajando.length > 0 ? (
            <Text size='xs' c='blue' lineClamp={1} className='chat-agent-card__previa'>
              {trabajando.length === 1
                ? `${trabajando[0].agentName ?? 'Un asistente'} está trabajando…`
                : `${trabajando.length} asistentes trabajando…`}
            </Text>
          ) : grupo.lastMessage ? (
            <Text size='xs' className='chat-text-muted chat-agent-card__previa' lineClamp={1}>
              {toPlainPreview(grupo.lastMessage.preview)}
            </Text>
          ) : (
            <Text size='xs' className='chat-text-muted chat-agent-card__previa' lineClamp={1}>
              Sin mensajes todavía
            </Text>
          )}

          <Text size='xs' className='chat-text-muted' lineClamp={1}>
            {grupo.company?.companyName ?? 'Sin empresa'} · {personas.length}{' '}
            {personas.length === 1 ? 'persona' : 'personas'} · {agentes.length}{' '}
            {agentes.length === 1 ? 'asistente' : 'asistentes'}
          </Text>
        </Box>
      </Group>
    </UnstyledButton>
  );
}

/**
 * Tarjeta de un hilo ENTRE PERSONAS en la misma lista (sección "Personas").
 *
 * Misma clase que las demás tarjetas por la misma razón que GroupCard: en una
 * misma lista, dos estilos distintos se ven como un error. La cara es la de la
 * OTRA persona.
 */
function PersonCard({
  conversacion,
  miId,
  selected,
  compact,
  phone,
  onSelect,
  pinIcon = false,
}: {
  conversacion: ChatConversationDto;
  miId: string | undefined;
  selected: boolean;
  compact: boolean;
  /** Phone list: short dates and plain status text. */
  phone: boolean;
  onSelect: () => void;
} & Pick<ChatRowOptions, 'pinIcon'>) {
  const otra = otraPersona(conversacion, miId);
  const nombre = otra?.name ?? 'Persona';

  return (
    <UnstyledButton
      onClick={onSelect}
      className={[
        'chat-agent-card',
        'chat-agent-card--fila',
        compact ? 'chat-agent-card--compact' : '',
        selected ? 'chat-agent-card--selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`Abrir la conversación con ${nombre}${pinIcon ? PINNED_LABEL : ''}`}
    >
      <Group gap='sm' wrap='nowrap' align='flex-start' className='chat-agent-card__fila'>
        <AgentAvatar
          code={String(otra?.id ?? conversacion.id)}
          displayName={nombre}
          avatarUrl={otra?.avatarUrl ?? null}
          unread={conversacion.unreadCount}
          size={compact ? 34 : 42}
          showStatus={false}
          withTooltip={false}
        />
        <Box className='chat-agent-card__texto' style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap='nowrap' justify='space-between' className='chat-agent-card__cabeza'>
            <Text size='sm' fw={600} lineClamp={1} className='chat-agent-card__nombre'>
              {nombre}
            </Text>
            {pinIcon && <RowPin />}
            {conversacion.lastMessageAt && (
              <Text size='xs' className='chat-text-muted chat-agent-card__hora' style={{ flexShrink: 0 }}>
                {phone ? formatChatListDate(conversacion.lastMessageAt) : formatChatTime(conversacion.lastMessageAt)}
              </Text>
            )}
          </Group>
          <Text size='xs' className='chat-text-muted chat-agent-card__previa' lineClamp={1}>
            {conversacion.lastMessage
              ? toPlainPreview(conversacion.lastMessage.preview)
              : 'Sin mensajes todavía'}
          </Text>
        </Box>
      </Group>
    </UnstyledButton>
  );
}

export default function ChatWorkspace({
  initialAgentCode,
  initialGroupId,
  initialPersonaId,
  abrirBuscadorPersonas = false,
  agentApp,
}: {
  initialAgentCode?: string;
  /** Grupo a abrir de entrada: es lo que usa /process/chat/grupo/[id]. */
  initialGroupId?: number;
  /** Hilo entre personas a abrir de entrada: /process/chat/persona/[id]. */
  initialPersonaId?: number;
  /**
   * Abrir de entrada el buscador de personas. Es lo que pasa al entrar por la
   * tarjeta del piloto en el hub (/process/chat/personas).
   */
  abrirBuscadorPersonas?: boolean;
  /**
   * Installed app of ONE agent (/a/<code>/chat): only the chat of `initialAgentCode`. The way back goes to
   * the main app (`homeHref`) and the address stays inside the scope of the installed app.
   */
  agentApp?: { homeHref: string };
}) {
  const overview = useChatOverview({ primeraCargaInmediata: true });
  const softAccent = useSoftAccentColor();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session } = useSession();

  // Quién soy. En un grupo es lo que distingue MIS mensajes de los de las otras
  // personas; sin esto, todo se pintaría alineado a la izquierda como ajeno.
  const miId = session?.user?.id;

  // `?from=/process/...`: de dónde amplió el chat. Se guarda y se limpia la URL
  // para que al pulsar ← vuelva ahí y no a la lista de carpetas.
  useEffect(() => {
    const from = searchParams.get('from');
    if (!from) return;
    saveRouteBeforeChat(from);
    if (typeof window === 'undefined') return;
    const u = new URL(window.location.href);
    if (!u.searchParams.has('from')) return;
    u.searchParams.delete('from');
    const limpia = `${u.pathname}${u.search}${u.hash}`;
    window.history.replaceState(null, '', limpia);
  }, [searchParams]);

  const [search, setSearch] = useState('');
  // Resultados del BUSCADOR DE MENSAJES. La misma caja hace dos cosas: filtra
  // la lista por nombre —al instante, sin red— y busca dentro de los mensajes
  // —contra el servidor, que es el único que sabe qué puede ver esta persona—.
  const [resultados, setResultados] = useState<ChatSearchHit[]>([]);
  const [buscandoMensajes, setBuscandoMensajes] = useState(false);
  const abortoBusqueda = useRef<AbortController | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  // LA SELECCIÓN ES UNA SOLA COSA, y por eso vive en UN SOLO estado.
  //
  // Antes eran dos (`selectedCode` y `selectedGroupId`) que se limpiaban a
  // mano el uno al otro. Con dos estados independientes el "y si quedan los
  // dos puestos" siempre es posible, y cuando pasaba ganaba el grupo —el
  // render preguntaba primero por él—, así que el chat directo no había forma
  // de abrirlo. Nicolás, 2026-09-09: "cuando es un grupo es un grupo y cuando
  // es chat interno es chat interno, son 2 cosas separadas". Con una unión
  // etiquetada eso no es una regla que haya que recordar: es imposible por
  // construcción.
  const [seleccion, setSeleccion] = useState<Seleccion>(
    initialAgentCode
      ? { tipo: 'agente', code: initialAgentCode }
      : initialGroupId
        ? { tipo: 'grupo', id: initialGroupId }
        : initialPersonaId
          ? { tipo: 'persona', id: initialPersonaId }
          : null
  );
  // Se derivan para no tocar el resto de la pantalla, que ya leía estos dos.
  const selectedCode = seleccion?.tipo === 'agente' ? seleccion.code : null;
  const selectedGroupId = seleccion?.tipo === 'grupo' ? seleccion.id : null;
  const selectedPersonaId = seleccion?.tipo === 'persona' ? seleccion.id : null;
  const [grupoNuevoAbierto, setGrupoNuevoAbierto] = useState(false);
  // Buscador de personas (piloto "Personas").
  const [personasAbierto, setPersonasAbierto] = useState(abrirBuscadorPersonas);
  // El hilo que se ACABA de abrir desde el buscador: la bandeja todavía no lo
  // trae hasta su próximo refresco, y sin esto el panel quedaría en blanco ese
  // instante.
  const [personaRecienAbierta, setPersonaRecienAbierta] = useState<ChatConversationDto | null>(
    null
  );
  // Ficha del asistente. Se abre desde el ENCABEZADO de la conversación —el
  // nombre y la foto—, como en WhatsApp se toca el contacto: la tarjeta de la
  // lista sigue abriendo el chat, que es lo que uno espera de una lista.
  const [detalleAbierto, setDetalleAbierto] = useState(false);
  // Borrar un grupo: el grupo que se va a borrar (null = no hay confirmación
  // abierta) y si la petición está en curso.
  const [grupoABorrar, setGrupoABorrar] = useState<ChatConversationDto | null>(null);
  const [borrando, setBorrando] = useState(false);
  const [errorBorrar, setErrorBorrar] = useState<string | null>(null);

  // En pantallas angostas las dos columnas de la rejilla se APILAN: la lista de
  // asistentes arriba y la conversación debajo. Al llegar desde una
  // notificación uno cae en la lista y la conversación queda fuera de la
  // pantalla, así que parece que no lo llevó a ninguna parte y toca volver a
  // tocar el agente. Ahí se pasa a maestro-detalle: con un agente elegido se
  // muestra SOLO la conversación, y la flecha del encabezado devuelve a las
  // carpetas. En pantalla ancha no cambia nada: siguen las dos columnas.
  const enPantallaAngosta = useMediaQuery('(max-width: 992px)');
  const isPhone = Boolean(useMediaQuery(PHONE_TAB_BAR_QUERY));
  // Phone list: the pinned chats go first, and closing a conversation returns to the same scroll position.
  const pins = useChatPins(isPhone && overview.canUseChat);
  const phoneScrollRef = useRef(0);

  // Llegar por un ENLACE DIRECTO (la notificación, o /process/chat/<code>) no
  // es lo mismo que elegir un agente en la lista: el que llega por enlace ya
  // sabe con quién quiere hablar, así que la conversación se muestra sola y a
  // todo el ancho, sin la columna de carpetas al lado. Al tocar la flecha de
  // "volver a las carpetas" se sale de ese modo y la página se comporta como
  // siempre.
  const [soloConversacion, setSoloConversacion] = useState(Boolean(initialAgentCode));

  // A link to a conversation that no longer exists shows the list: there it behaves as if nothing were open. If not,
  // the header and the phone tab bar would be hidden, with no way out. While the list loads it is not known yet, so nothing flashes.
  const openExists =
    !overview.conversationsReady ||
    Boolean(selectedCode && findAgentByRouteKey([...overview.agents, ...overview.retiredAgents], selectedCode)) ||
    overview.groups.some((g) => g.id === selectedGroupId) ||
    overview.people.some((p) => p.id === selectedPersonaId) ||
    (selectedPersonaId !== null && personaRecienAbierta?.id === selectedPersonaId);
  // Solo la conversación: por enlace directo, o en pantalla angosta con un
  // agente abierto (allí las dos columnas se apilan y la conversación quedaría
  // debajo de la lista, fuera de la vista).
  const conversacionSola =
    openExists &&
    (soloConversacion || Boolean(enPantallaAngosta && (selectedCode || selectedGroupId || selectedPersonaId)));

  // ESCRITORIO con una conversación abierta: el chat ocupa la pantalla y la
  // lista de agentes se convierte en una barra lateral angosta con su propio
  // desplazamiento, como en cualquier aplicación de mensajería de escritorio.
  // Pedido de Nicolás. Sin conversación abierta la página sigue siendo la
  // rejilla de carpetas de siempre, que es donde uno escoge.
  const modoEscritorio =
    openExists &&
    !enPantallaAngosta &&
    !conversacionSola &&
    Boolean(selectedCode || selectedGroupId || selectedPersonaId);

  // Pantalla completa DE VERDAD en escritorio: también se esconde la barra de
  // SynerLink. Pedido de Nicolás (2026-09-08), y se hizo con un botón —no
  // siempre encendido— porque esconder esa barra deja la aplicación sin
  // navegación, y el chat lo usan otras trece personas que quizá sí la
  // quieren. Cada quien decide.
  //
  // Se recuerda en `localStorage` para no tener que pulsarlo en cada visita.
  // No va al perfil a propósito: es una comodidad del equipo desde el que uno
  // está trabajando, no una preferencia de la persona.
  // Mensaje masivo: solo para administradores (lo decidió Nicolás). El botón se
  // pinta con `overview.canBroadcast`, pero la reja de verdad está en el
  // endpoint: esconder un botón no protege nada.
  const [masivoAbierto, setMasivoAbierto] = useState(false);
  const [mediaAbierto, setMediaAbierto] = useState(false);
  // Celular (2026-11-14, pedido de Nicolás: «el chat se ve muy poco»): los
  // botones de la cabecera y la franja de métricas quedan guardados tras un
  // solo botón «Herramientas»; la cabecera es UNA fila compacta y el hilo gana
  // el espacio. En escritorio todo sigue a la vista.
  const [herramientasAbiertas, setHerramientasAbiertas] = useState(false);
  const claveHerramientas = `${selectedCode ?? ''}|${selectedGroupId ?? ''}|${selectedPersonaId ?? ''}`;
  const [claveHerramientasVista, setClaveHerramientasVista] = useState(claveHerramientas);
  if (claveHerramientasVista !== claveHerramientas) {
    // Al cambiar de conversación se vuelven a guardar.
    setClaveHerramientasVista(claveHerramientas);
    setHerramientasAbiertas(false);
  }

  // Desktop conversation list hidden with Ctrl+B / Cmd+B (2026-12-04, same as the project menu):
  // the thread then takes the whole width and centers like Gemini. Remembered in this browser.
  const [listHidden, setListHidden] = useState(false);
  // Animate only a toggle the person makes: restoring the saved choice on load must not slide.
  const [listAnimated, setListAnimated] = useState(false);
  // Layout effect: the saved choice applies before the first paint, so the thread does not
  // show edge to edge and then jump to the centered column.
  useLayoutEffect(() => {
    setListHidden(readChatListHidden());
  }, []);
  useEffect(() => {
    if (!modoEscritorio) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'b') return;
      // In the composer Ctrl+B is bold: leave it alone.
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      event.preventDefault();
      setListAnimated(true);
      setListHidden((hidden) => {
        const next = !hidden;
        saveChatListHidden(next);
        return next;
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modoEscritorio]);

  const [expandido, setExpandido] = useState(false);
  // La animación de cerrar la conversación está en curso (evita dos cierres con doble clic).
  const closingConversationRef = useRef(false);
  useEffect(() => {
    try {
      setExpandido(localStorage.getItem(CHAT_EXPANDIDO_KEY) === '1');
    } catch {
      // Modo privado o almacenamiento bloqueado: se queda sin expandir, que es
      // el comportamiento seguro (con navegación a la vista).
    }
  }, []);
  const alternarExpandido = () => {
    const switchView = () =>
      setExpandido((previo) => {
        const siguiente = !previo;
        try {
          localStorage.setItem(CHAT_EXPANDIDO_KEY, siguiente ? '1' : '0');
        } catch {}
        return siguiente;
      });
    // Zoom tipo macOS: la ventana del chat crece hasta la pantalla completa (o vuelve a su
    // tamaño) con una transición de vista. Sin soporte o con menos movimiento, cambia de una.
    if (typeof document.startViewTransition !== 'function' || prefersReducedMotion()) {
      switchView();
      return;
    }
    const html = document.documentElement;
    html.classList.add('chat-ventana-animando');
    const transicion = document.startViewTransition(() => flushSync(switchView));
    void transicion.finished.finally(() => html.classList.remove('chat-ventana-animando'));
  };

  // Mientras dura ese modo la PÁGINA no se desplaza: el marco queda clavado a
  // la pantalla y lo único que corre es el interior de la barra lateral y el
  // de la conversación. Sin esto la página conserva su propio desplazamiento
  // detrás del marco fijo y la rueda del ratón mueve el fondo — que es
  // exactamente lo que se veía mal. La marca se quita SIEMPRE al salir.
  useLayoutEffect(() => {
    if (!modoEscritorio) return;
    document.body.classList.add('chat-escritorio-abierto');
    return () => {
      document.body.classList.remove('chat-escritorio-abierto');
    };
  }, [modoEscritorio]);

  // Modo inmersivo: mientras la conversación va sola se esconde la barra
  // superior de la aplicación (menú, avatares, campana). Pedido de Nicolás
  // para que al llegar por la notificación el chat ocupe la pantalla de
  // verdad.
  //
  // Se hace marcando el <body> y no desmontando nada, porque la barra la pinta
  // el armazón de la aplicación, muy por encima de este componente. La marca
  // se quita SIEMPRE al salir del modo o al desmontar: una barra de navegación
  // que se queda escondida deja la aplicación sin salida.
  //
  // Dos caminos llegan aquí: la conversación sola (celular o enlace directo) y
  // el escritorio con el botón de expandir pulsado.
  const inmersivo =
    (conversacionSola && Boolean(selectedCode || selectedGroupId || selectedPersonaId)) ||
    (modoEscritorio && expandido);
  // useLayoutEffect y no useEffect: la barra se esconde ANTES del primer
  // pintado de la conversación. Con useEffect se alcanzaba a ver un cuadro con
  // la barra puesta y enseguida todo el hilo saltaba hacia arriba al quitarla
  // —parte del "golpe" al abrir el chat en el celular—.
  useLayoutEffect(() => {
    if (!inmersivo) return;
    const scrollY = window.scrollY;
    document.body.classList.add('chat-inmersivo');
    document.documentElement.classList.add('chat-inmersivo');
    return () => {
      document.body.classList.remove('chat-inmersivo');
      document.documentElement.classList.remove('chat-inmersivo');
      window.scrollTo({ top: scrollY, behavior: 'instant' });
    };
  }, [inmersivo]);

  /**
   * Busca en los mensajes mientras se escribe.
   *
   * Con espera de 300 ms y cancelando la petición anterior: escribir "cargue"
   * son seis pulsaciones, y sin esto serían seis consultas de las que solo
   * importa la última —y la que llegue tarde sobrescribiría a la buena—.
   */
  useEffect(() => {
    const q = search.trim();
    if (q.length < MIN_SEARCH_CHARS) {
      abortoBusqueda.current?.abort();
      setResultados([]);
      setBuscandoMensajes(false);
      return;
    }

    setBuscandoMensajes(true);
    const reloj = window.setTimeout(() => {
      abortoBusqueda.current?.abort();
      const control = new AbortController();
      abortoBusqueda.current = control;

      fetch(`/api/chat/search?q=${encodeURIComponent(q)}`, {
        signal: control.signal,
        cache: 'no-store',
      })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
        .then((data) => setResultados(Array.isArray(data?.results) ? data.results : []))
        .catch((error) => {
          // Cancelar es lo normal aquí, no un fallo: no se pinta nada.
          if ((error as Error)?.name !== 'AbortError') setResultados([]);
        })
        .finally(() => setBuscandoMensajes(false));
    }, 300);

    return () => window.clearTimeout(reloj);
  }, [search]);

  // El código del agente también puede llegar por la URL (?agent=orus), que es
  // lo que usa el botón "abrir en la página de chats" del panel flotante.
  useEffect(() => {
    const fromUrl = searchParams.get('agent');
    // `?agent=` es una orden explícita de abrir a ESE asistente, así que
    // reemplaza la selección completa —incluido un grupo que estuviera abierto.
    if (fromUrl) setSeleccion({ tipo: 'agente', code: fromUrl });
  }, [searchParams]);

  // Everything that can be OPENED. Pickers, groups and counters keep using overview.agents.
  const openableAgents = useMemo(
    () => [...overview.agents, ...overview.retiredAgents],
    [overview.agents, overview.retiredAgents]
  );

  const filteredAgents = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return openableAgents;
    return openableAgents.filter(
      (agent) =>
        agent.displayName.toLowerCase().includes(query) ||
        (agent.handle ?? '').toLowerCase().includes(query) ||
        (agent.description ?? '').toLowerCase().includes(query) ||
        agent.companies.some((company) => company.companyName.toLowerCase().includes(query))
    );
  }, [openableAgents, search]);

  const folders = useMemo(() => groupAgentsByCompany(filteredAgents), [filteredAgents]);

  // `selectedCode` puede venir del `code` real, del nombre visible (así llega
  // /process/chat/orus) o del handle: findAgentByRouteKey los reconcilia.
  /**
   * Refleja lo abierto en la dirección del navegador SIN navegar.
   *
   * Escoger en la lista no puede ser un cambio de ruta. `/process/chat` y
   * `/process/chat/grupo/[id]` son páginas distintas y las dos se arman en el
   * servidor en cada visita (`force-dynamic`): mientras el servidor responde,
   * el navegador sigue pintando la pantalla ANTERIOR. Estando dentro de un
   * grupo, tocar un asistente dejaba el grupo en pantalla unos segundos —y en
   * el celular con red lenta parecía que abrir el chat directo "lo llevaba al
   * grupal"—. Con `replaceState` el cambio es instantáneo, porque lo que manda
   * es el estado; la dirección solo queda escrita para poder compartirla o
   * recargar. Las rutas siguen existiendo y funcionando como enlace de entrada.
   */
  const verEnLaUrl = (url: string) => {
    if (agentApp) return;
    if (typeof window !== 'undefined') window.history.replaceState(null, '', url);
  };

  const selectedAgent = useMemo(
    () => findAgentByRouteKey(openableAgents, selectedCode),
    [openableAgents, selectedCode]
  );
  // Live status of the open thread first; the conversation list status as fallback (2026-12-05).
  const liveStatus = useLiveAgentStatus(selectedAgent?.idAgent);
  const headerStatus =
    liveStatus !== undefined ? liveStatus : selectedAgent ? overview.statusByAgent.get(selectedAgent.idAgent) ?? null : null;

  // Ficha del agente para el HILO, sin `busy`: ese campo cambia cada vez que
  // CUALQUIER agente empieza o termina de trabajar y, con un objeto nuevo,
  // se caía el `memo` de todas las burbujas del hilo (se redibujaban todas
  // justo cuando el agente responde). El hilo no usa `busy`; la cabecera sí,
  // y sigue leyendo `selectedAgent` (2026-10-22).
  const claveAgenteHilo = selectedAgent ? JSON.stringify({ ...selectedAgent, busy: undefined }) : null;
  const agenteHilo = useMemo<ChatAgentDto | null>(
    () => (claveAgenteHilo ? (JSON.parse(claveAgenteHilo) as ChatAgentDto) : null),
    [claveAgenteHilo]
  );

  const selectAgent = (agent: ChatAgentDto) => {
    setSeleccion({ tipo: 'agente', code: agent.code });
    verEnLaUrl(`/process/chat?agent=${encodeURIComponent(agent.code)}`);
  };

  const selectGroup = (id: number) => {
    setSeleccion({ tipo: 'grupo', id });
    verEnLaUrl(`/process/chat/grupo/${id}`);
  };

  const selectPersona = (id: number) => {
    setSeleccion({ tipo: 'persona', id });
    verEnLaUrl(`/process/chat/persona/${id}`);
  };

  // La BARRA LATERAL del chat (ChatRail) abre chats aquí sin navegar: manda un
  // evento y, si esta página lo atiende, lo cancela para que la barra no haga
  // nada más. Pasa por las mismas funciones que la lista, así abrir desde la
  // barra o desde la lista es exactamente lo mismo. Ref para no volver a
  // suscribirse en cada render.
  const abrirDesdeBarra = useRef<(detalle: ChatRailOpenDetail) => boolean>(() => false);
  abrirDesdeBarra.current = (detalle) => {
    if (detalle.tipo === 'grupo') {
      selectGroup(detalle.id);
      return true;
    }
    if (detalle.tipo === 'persona') {
      selectPersona(detalle.id);
      return true;
    }
    const agente = openableAgents.find((a) => a.code === detalle.code);
    if (!agente) return false;
    selectAgent(agente);
    return true;
  };
  useEffect(() => {
    const onAbrir = (evento: Event) => {
      const detalle = (evento as CustomEvent<ChatRailOpenDetail>).detail;
      if (detalle && abrirDesdeBarra.current(detalle)) evento.preventDefault();
    };
    window.addEventListener(CHAT_RAIL_OPEN_EVENT, onAbrir);
    return () => window.removeEventListener(CHAT_RAIL_OPEN_EVENT, onAbrir);
  }, []);

  // El botón "Nuevo" de la BARRA LATERAL (2026-10-06) abre aquí los MISMOS
  // cuadros de siempre: por evento si la persona ya está en esta página, o por
  // `?nuevo=<tipo>` si venía de otra pantalla. Solo se abre lo que esta persona
  // puede crear (mismas condiciones que los botones de la página).
  const abrirCreacion = useRef<(tipo: ChatCreateKind) => boolean>(() => false);
  abrirCreacion.current = (tipo) => {
    const permitidas = chatCreateOptions({
      canMessagePeople: overview.canMessagePeople,
      canCreateGroups: overview.canCreateGroups,
      canBroadcast: overview.canBroadcast,
      totalAgents: overview.agents.length,
    });
    if (!permitidas.includes(tipo)) return false;
    if (tipo === 'persona') setPersonasAbierto(true);
    else if (tipo === 'grupo') setGrupoNuevoAbierto(true);
    else setMasivoAbierto(true);
    return true;
  };
  useEffect(() => {
    const onCrear = (evento: Event) => {
      const tipo = (evento as CustomEvent<ChatCreateDetail>).detail?.tipo;
      if (isChatCreateKind(tipo) && abrirCreacion.current(tipo)) evento.preventDefault();
    };
    window.addEventListener(CHAT_RAIL_CREATE_EVENT, onCrear);
    return () => window.removeEventListener(CHAT_RAIL_CREATE_EVENT, onCrear);
  }, []);

  // `?nuevo=<tipo>`: se atiende una sola vez, cuando ya se saben los permisos,
  // y se borra de la dirección para que recargar no vuelva a abrir el cuadro.
  const creacionAtendida = useRef<string | null>(null);
  const creacionPedida = searchParams.get(CHAT_CREATE_PARAM);
  useEffect(() => {
    if (!creacionPedida) {
      creacionAtendida.current = null;
      return;
    }
    if (!overview.ready || creacionAtendida.current === creacionPedida) return;
    creacionAtendida.current = creacionPedida;
    if (isChatCreateKind(creacionPedida)) abrirCreacion.current(creacionPedida);
    const url = new URL(window.location.href);
    url.searchParams.delete(CHAT_CREATE_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, [creacionPedida, overview.ready]);

  // El hilo entre personas abierto, resuelto contra la bandeja (como el
  // grupo), con el recién abierto como respaldo mientras la bandeja lo trae.
  const selectedPersona = useMemo(
    () =>
      overview.people.find((p) => p.id === selectedPersonaId) ??
      (personaRecienAbierta?.id === selectedPersonaId ? personaRecienAbierta : null),
    [overview.people, selectedPersonaId, personaRecienAbierta]
  );

  // Hilos entre personas que pasan el filtro del buscador (por el nombre de
  // la otra persona).
  const filteredPeople = useMemo(() => {
    const query = search.trim().toLowerCase();
    // Por actividad reciente (enviado o recibido), como cualquier mensajería:
    // la bandeja ya sube la conversación al instante al enviar o recibir.
    const ordenadas = sortConversationsByActivity(
      overview.people,
      (p) => otraPersona(p, miId)?.name ?? ''
    );
    if (!query) return ordenadas;
    return ordenadas.filter((p) =>
      (p.participants ?? []).some(
        (x) => x.kind === 'user' && String(x.id) !== miId && x.name.toLowerCase().includes(query)
      )
    );
  }, [overview.people, search, miId]);

  // El grupo abierto, resuelto contra la bandeja. Se toma de ahí y no de un
  // estado propio para que el sondeo de la bandeja (cada 30 s) mantenga al día
  // sus integrantes y sus indicadores sin código extra.
  const selectedGroup = useMemo(
    () => overview.groups.find((g) => g.id === selectedGroupId) ?? null,
    [overview.groups, selectedGroupId]
  );

  // Grupos que pasan el filtro del buscador. Se busca por nombre, empresa e
  // integrantes: en un grupo, "¿dónde estaba eso que hablamos con Cali?" se
  // busca por el nombre de Cali, no por el del grupo.
  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const ordenados = sortConversationsByActivity(overview.groups, (g) => g.title ?? '');
    if (!query) return ordenados;
    return ordenados.filter(
      (g) =>
        (g.title ?? '').toLowerCase().includes(query) ||
        (g.company?.companyName ?? '').toLowerCase().includes(query) ||
        (g.participants ?? []).some((p) => p.name.toLowerCase().includes(query))
    );
  }, [overview.groups, search]);

  // Empresas donde el usuario tiene el módulo, sin repetir: es lo que necesita
  // el cuadro de crear grupo.
  const empresasDisponibles = useMemo(
    () =>
      overview.agents
        .flatMap((a) => a.companies)
        .filter((c, i, arr) => arr.findIndex((x) => x.idCompany === c.idCompany) === i),
    [overview.agents]
  );

  /* ───────────────────────────── Estados base ──────────────────────────── */

  if (!overview.ready) {
    return <EsqueletoPantallaChat />;
  }

  if (!overview.canUseChat) {
    return (
      <div className='app-page-shell app-page-shell--fill min-h-screen'>
        <div className='max-w-3xl mx-auto py-10 px-4'>
          <Alert icon={<IconLock size={18} />} color='yellow' radius='lg' title='Sin acceso'>
            No tiene habilitado el módulo de Chat. Solicítelo a la administración de
            {' '}{brandName()} para la empresa correspondiente.
          </Alert>
        </div>
      </div>
    );
  }

  const totalAgents = overview.agents.length;
  const createKinds = chatCreateOptions({
    canMessagePeople: overview.canMessagePeople,
    canCreateGroups: overview.canCreateGroups,
    canBroadcast: overview.canBroadcast,
    totalAgents,
  });

  /* ─────────── Piezas que comparten los dos armazones de la página ──────── */

  // Las carpetas por empresa. `comoLista` las apila en una sola columna: es lo
  // que necesita la barra lateral del escritorio, donde no caben tarjetas de
  // dos columnas.
  /**
   * ¿Puede esta persona borrar este grupo?
   *
   * El DUEÑO o un administrador. No cualquier integrante: en un grupo de doce
   * personas, que cualquiera desaparezca la conversación de todos es un
   * accidente esperando ocurrir. La reja de verdad está en el endpoint; esto
   * solo decide si se pinta el botón.
   */
  const puedeBorrarGrupo = (grupo: ChatConversationDto): boolean => {
    if (overview.canBroadcast) return true;
    return (grupo.participants ?? []).some(
      (p) => p.kind === 'user' && String(p.id) === miId && p.role === 'owner'
    );
  };

  const borrarGrupo = async () => {
    if (!grupoABorrar) return;
    setBorrando(true);
    setErrorBorrar(null);
    try {
      const res = await fetch(`/api/chat/groups/${grupoABorrar.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `No se pudo borrar (${res.status}).`);

      // Se cierra lo que estaba abierto —el grupo ya no existe— y se recarga
      // la bandeja para que desaparezca de la lista.
      setGrupoABorrar(null);
      setSeleccion(null);
      verEnLaUrl('/process/chat');
      overview.refresh();
    } catch (e) {
      setErrorBorrar((e as Error).message);
    } finally {
      setBorrando(false);
    }
  };

  /**
   * Abrir la conversación de un resultado.
   *
   * Un grupo se abre por su id; un hilo directo, buscando el agente en la
   * bandeja y pasando por `selectAgent` —no tocando la selección a mano— para
   * que abrir desde el buscador y abrir desde la lista hagan exactamente lo
   * mismo. Si el agente ya no está en su bandeja (le revocaron el permiso
   * entre la búsqueda y el clic), no pasa nada: el servidor tampoco lo
   * dejaría entrar.
   */
  const abrirResultado = (hit: ChatSearchHit) => {
    if (hit.kind === 'group') {
      selectGroup(hit.idConversation);
      return;
    }
    if (hit.kind === 'people') {
      selectPersona(hit.idConversation);
      return;
    }
    const agente = openableAgents.find((a) => a.code === hit.agentCode);
    if (agente) selectAgent(agente);
  };

  /**
   * Los MENSAJES encontrados, arriba de todo mientras se busca.
   *
   * Va primero porque cuando uno escribe tres letras o más ya no está
   * escogiendo con quién hablar: está buscando algo que se dijo.
   */
  const renderResultados = (comoLista: boolean) => {
    if (search.trim().length < MIN_SEARCH_CHARS) return null;

    return (
      <Box mb={comoLista ? 'md' : 'lg'} className='chat-folder'>
        <Group gap='xs' mb='sm' className='chat-folder__header' wrap='nowrap'>
          <IconSearch size={18} className='chat-folder__icon' />
          <Text fw={700} size='sm'>
            Mensajes
          </Text>
          {buscandoMensajes ? (
            <Loader size={12} />
          ) : (
            <Badge size='xs' variant='light' color='gray' className='chat-folder__count'>
              {resultados.length}
            </Badge>
          )}
        </Group>

        {!buscandoMensajes && resultados.length === 0 ? (
          <Text size='xs' className='chat-text-muted'>
            Ningún mensaje con “{search.trim()}”.
          </Text>
        ) : (
          <SimpleGrid cols={1} spacing='xs'>
            {resultados.map((hit) => (
              <UnstyledButton
                key={hit.idMessage}
                onClick={() => abrirResultado(hit)}
                className='chat-agent-card chat-agent-card--compact'
                aria-label={`Abrir ${hit.conversationTitle}`}
              >
                <Group gap={6} wrap='nowrap' justify='space-between'>
                  <Text size='xs' fw={600} lineClamp={1}>
                    {hit.conversationTitle} · {hit.author}
                  </Text>
                  <Text size='xs' className='chat-text-muted' style={{ flexShrink: 0 }}>
                    {formatChatTime(hit.createdAt)}
                  </Text>
                </Group>
                <Text size='xs' className='chat-text-muted' lineClamp={2}>
                  {hit.snippet}
                </Text>
              </UnstyledButton>
            ))}
          </SimpleGrid>
        )}
      </Box>
    );
  };

  // One card per kind, shared by the desktop folders and the phone tabs.
  const compactCards = (comoLista: boolean) =>
    comoLista || viewMode === 'list' || Boolean(selectedAgent || selectedGroup || selectedPersona);

  const renderGroupCard = (group: ChatConversationDto, comoLista: boolean, options?: ChatRowOptions) => (
    <GroupCard
      key={group.id}
      grupo={group}
      selected={selectedGroupId === group.id}
      phone={isPhone}
      compact={compactCards(comoLista)}
      onSelect={() => selectGroup(group.id)}
      pinIcon={options?.pinIcon}
    />
  );

  const renderPersonCard = (conversation: ChatConversationDto, comoLista: boolean, options?: ChatRowOptions) => (
    <PersonCard
      key={conversation.id}
      conversacion={conversation}
      miId={miId}
      selected={selectedPersonaId === conversation.id}
      phone={isPhone}
      compact={compactCards(comoLista)}
      onSelect={() => selectPersona(conversation.id)}
      pinIcon={options?.pinIcon}
    />
  );

  const renderAgentCard = (agent: ChatAgentDto, key: string, comoLista: boolean, options?: ChatRowOptions) => {
    const conversation = overview.conversationByAgent.get(agent.idAgent) ?? null;
    const agentStatus = overview.statusByAgent.get(agent.idAgent) ?? null;
    return (
      <AgentCard
        key={key}
        agent={agent}
        unread={overview.unreadByAgent.get(agent.idAgent) ?? 0}
        statusLabel={agent.retired ? 'Retirado' : describeAgentStatus(agentStatus).label}
        status={agentStatus}
        lastPreview={agent.retired ? 'Retirado · solo lectura' : conversation?.lastMessage ? toPlainPreview(conversation.lastMessage.preview) : null}
        lastAt={conversation?.lastMessageAt ?? null}
        previewPendiente={!overview.conversationsReady}
        onPrecargar={() => precargarHiloDeAgente(agent.idAgent, conversation)}
        selected={selectedAgent?.idAgent === agent.idAgent}
        phone={isPhone}
        compact={compactCards(comoLista)}
        onSelect={() => selectAgent(agent)}
        {...options}
      />
    );
  };

  /**
   * La carpeta de GRUPOS, que va ANTES de las de empresa.
   *
   * Arriba y no abajo a propósito: un grupo es de varias empresas a la vez en
   * la práctica (la gente de GSS hablando de Farmalógica), así que no cabe
   * dentro de ninguna carpeta de empresa sin mentir. Y arriba es donde uno
   * mira primero.
   *
   * Si el usuario no está en ningún grupo, la carpeta NO se pinta —salvo que
   * pueda crearlos, y entonces se muestra solo con el botón—: una carpeta
   * vacía permanente es ruido.
   */
  const renderGrupos = (comoLista: boolean) => {
    if (filteredGroups.length === 0 && !overview.canCreateGroups) return null;
    if (filteredGroups.length === 0 && search.trim() !== '') return null;

    return (
      <Box mb={comoLista ? 'md' : 'lg'} className='chat-folder'>
        <Group gap='xs' mb='sm' className='chat-folder__header' wrap='nowrap'>
          <IconUsersGroup size={18} className='chat-folder__icon' />
          <Text fw={700} size='sm'>
            Grupos
          </Text>
          {filteredGroups.length > 0 && (
            <Badge size='xs' variant='light' color='gray' className='chat-folder__count'>
              {filteredGroups.length}
            </Badge>
          )}
          {overview.groupUnread > 0 && (
            <Badge size='xs' color='red'>
              {overview.groupUnread}
            </Badge>
          )}
          {overview.canCreateGroups && (
            <Tooltip label='Crear un grupo' withArrow>
              <ActionIcon
                variant='subtle'
                color='gray'
                size='sm'
                ml='auto'
                className='chat-folder__new'
                onClick={() => setGrupoNuevoAbierto(true)}
                aria-label='Crear un grupo'
              >
                <IconPlus size={16} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>

        {filteredGroups.length === 0 ? (
          <Text size='xs' className='chat-text-muted'>
            Todavía no hay grupos. Cree uno con el <b>+</b>.
          </Text>
        ) : (
          <SimpleGrid
            cols={
              comoLista || viewMode === 'list'
                ? 1
                : selectedAgent || selectedGroup || selectedPersona
                  ? { base: 1, sm: 2 }
                  : { base: 1, sm: 2, lg: 3 }
            }
            spacing='sm'
          >
            {filteredGroups.map((grupo) => renderGroupCard(grupo, comoLista))}
          </SimpleGrid>
        )}
      </Box>
    );
  };

  /**
   * La sección "PERSONAS" (piloto de mensajes directos entre personas).
   *
   * Se pinta si la persona puede iniciar conversaciones (tiene el piloto) o si
   * ya tiene alguna: a quien le escribieron sin tener el piloto le tiene que
   * aparecer el hilo para poder contestar. El botón + solo con el piloto.
   */
  const renderPersonas = (comoLista: boolean) => {
    if (filteredPeople.length === 0 && !overview.canMessagePeople) return null;
    if (filteredPeople.length === 0 && search.trim() !== '') return null;

    return (
      <Box mb={comoLista ? 'md' : 'lg'} className='chat-folder'>
        <Group gap='xs' mb='sm' className='chat-folder__header' wrap='nowrap'>
          <IconMessageCircle size={18} className='chat-folder__icon' />
          <Text fw={700} size='sm'>
            Personas
          </Text>
          {filteredPeople.length > 0 && (
            <Badge size='xs' variant='light' color='gray' className='chat-folder__count'>
              {filteredPeople.length}
            </Badge>
          )}
          {overview.peopleUnread > 0 && (
            <Badge size='xs' color='red'>
              {overview.peopleUnread}
            </Badge>
          )}
          {overview.canMessagePeople && (
            <Tooltip label='Escribirle a una persona' withArrow>
              <ActionIcon
                variant='subtle'
                color='gray'
                size='sm'
                ml='auto'
                className='chat-folder__new'
                onClick={() => setPersonasAbierto(true)}
                aria-label='Escribirle a una persona'
              >
                <IconPlus size={16} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>

        {filteredPeople.length === 0 ? (
          <Text size='xs' className='chat-text-muted'>
            Todavía no ha conversado con nadie. Escríbale a alguien con el <b>+</b>.
          </Text>
        ) : (
          <SimpleGrid
            cols={
              comoLista || viewMode === 'list'
                ? 1
                : selectedAgent || selectedGroup || selectedPersona
                  ? { base: 1, sm: 2 }
                  : { base: 1, sm: 2, lg: 3 }
            }
            spacing='sm'
          >
            {filteredPeople.map((conversacion) => renderPersonCard(conversacion, comoLista))}
          </SimpleGrid>
        )}
      </Box>
    );
  };

  const renderCarpetas = (comoLista: boolean) =>
    folders.length === 0 ? (
      <div className='ios-empty'>
        <div className='ios-empty__icon'>
          <IconFolderOff size={26} />
        </div>
        <h2 className='text-lg font-semibold mb-1'>
          {search ? 'Nada coincide con su búsqueda' : 'Aún no tiene asistentes'}
        </h2>
        <p className='ios-process-hub__subtitle mb-4'>
          {search
            ? 'Pruebe con otro nombre o limpie el filtro.'
            : 'Cuando le habiliten un asistente, aparecerá aquí.'}
        </p>
        {search && (
          <Button variant='light' size='xs' onClick={() => setSearch('')}>
            Limpiar búsqueda
          </Button>
        )}
      </div>
    ) : (
      folders.map((folder) => (
        <Box key={folder.idCompany} mb={comoLista ? 'md' : 'lg'} className='chat-folder'>
          <Group gap='xs' mb='sm' className='chat-folder__header'>
            <IconBuilding size={18} className='chat-folder__icon' />
            <Text fw={700} size='sm'>
              {folder.companyName}
            </Text>
            <Badge size='xs' variant='light' color='gray' className='chat-folder__count'>
              {folder.agents.length}
            </Badge>
          </Group>

          <SimpleGrid
            cols={
              comoLista || viewMode === 'list'
                ? 1
                : selectedAgent || selectedGroup || selectedPersona
                  ? { base: 1, sm: 2 }
                  : { base: 1, sm: 2, lg: 3 }
            }
            spacing='sm'
          >
            {folder.agents.map((agent) => renderAgentCard(agent, `${folder.idCompany}-${agent.idAgent}`, comoLista))}
          </SimpleGrid>
        </Box>
      ))
    );

  const pieDeLista =
    totalAgents > 0 ? (
      <Text size='xs' className='chat-text-muted'>
        {totalAgents === 1 ? '1 asistente disponible' : `${totalAgents} asistentes disponibles`}
      </Text>
    ) : null;

  const cerrarConversacion = () => {
    // Si amplió el chat desde Solicitudes (u otra pantalla), vuelve YA —sin pasar
    // por la lista de carpetas (si no, se veía un instante /process/chat).
    const backTo = consumeRouteBeforeChat();
    if (backTo) {
      router.push(backTo);
      return;
    }
    const switchView = () => {
      setSeleccion(null);
      setSoloConversacion(false);
      verEnLaUrl('/process/chat');
    };
    // En escritorio la conversación se "absorbe" (genio, como la ventanita flotante) hacia su
    // fila de la lista de la página (o de la barra de chats si la lista no se ve), y después
    // se cierra. Sin soporte o con menos movimiento, se cierra de una.
    const panel = modoEscritorio
      ? document.querySelector<HTMLElement>('.chat-escritorio__principal')
      : null;
    if (!panel || typeof panel.animate !== 'function' || prefersReducedMotion()) {
      switchView();
      return;
    }
    if (closingConversationRef.current) return;
    closingConversationRef.current = true;
    const listRow = document
      .querySelector<HTMLElement>('.chat-escritorio__lateral .chat-agent-card--selected')
      ?.getBoundingClientRect();
    const openKey = selectedAgent
      ? agentKey(selectedAgent.idAgent)
      : selectedGroup
        ? conversationKey(selectedGroup.id)
        : selectedPersona
          ? conversationKey(selectedPersona.id)
          : null;
    // Si la fila de la lista no se ve (mide 0), se usa el ícono de la barra de chats.
    const row =
      listRow && listRow.width > 0
        ? listRow
        : (findChatLauncher(openKey)?.getBoundingClientRect() ?? null);
    const animacion = panel.animate(genieCloseFrames(panel.getBoundingClientRect(), row), {
      duration: GENIE_CLOSE_MS,
      easing: GENIE_CLOSE_EASING,
      fill: 'forwards',
    });
    const terminar = () => {
      closingConversationRef.current = false;
      // Primero se cierra (sincrónico) y luego se suelta la animación: así no se alcanza a
      // ver un cuadro de la conversación de vuelta en su lugar.
      flushSync(switchView);
      animacion.cancel();
    };
    animacion.onfinish = terminar;
    animacion.oncancel = () => {
      closingConversationRef.current = false;
    };
  };

  // Se define una sola vez y se monta en los dos armazones (escritorio y
  // rejilla): duplicar el cuadro llevaría a que uno de los dos se quede sin
  // los arreglos del otro.
  const modalDeGrupo =
    overview.canCreateGroups && grupoNuevoAbierto ? (
      <ChatGroupModal
        abierto
        onCerrar={() => setGrupoNuevoAbierto(false)}
        companies={empresasDisponibles}
        onCreado={(grupo) => {
          setGrupoNuevoAbierto(false);
          // Refresh the inbox so the new group shows up in the list, and open it
          // right away: having to search for a group you just created would be odd.
          overview.refresh();
          selectGroup(grupo.id);
        }}
      />
    ) : null;

  const modalDePersonas =
    overview.canMessagePeople && personasAbierto ? (
      <ChatPeopleModal
        abierto
        onCerrar={() => setPersonasAbierto(false)}
        onAbierto={(conversacion) => {
          setPersonasAbierto(false);
          setPersonaRecienAbierta(conversacion);
          overview.refresh();
          selectPersona(conversacion.id);
        }}
      />
    ) : null;

  /**
   * La FICHA del asistente abierto. Se define junto al modal de grupo y por la
   * misma razón: se monta en los dos armazones y duplicarla llevaría a que uno
   * se quede sin los arreglos del otro.
   */
  /**
   * Confirmación de borrado.
   *
   * Con confirmación y diciendo QUÉ se pierde, porque esto no se deshace: se
   * van los mensajes de todos, no solo los míos. Un borrado destructivo detrás
   * de un solo clic es de las cosas que uno lamenta una sola vez.
   */
  // El hilo abierto, sea cual sea su clase: para "Multimedia y archivos".
  const idConversacionAbierta = selectedPersona
    ? selectedPersona.id
    : selectedGroup
      ? selectedGroup.id
      : selectedAgent
        ? (overview.conversationByAgent.get(selectedAgent.idAgent)?.id ?? null)
        : null;
  const tituloAbierto = selectedPersona
    ? (otraPersona(selectedPersona, miId)?.name ?? 'Persona')
    : selectedGroup
      ? (selectedGroup.title ?? 'Grupo')
      : selectedAgent?.displayName;

  // Se monta solo mientras está abierto: ni el módulo ni la consulta se
  // cargan hasta que alguien toca el botón.
  const modalDeMedia =
    mediaAbierto && idConversacionAbierta !== null ? (
      <ChatMediaPanel
        opened
        onClose={() => setMediaAbierto(false)}
        idConversation={idConversacionAbierta}
        titulo={tituloAbierto}
      />
    ) : null;

  const modalDeBorrado = (
    <Modal
      opened={grupoABorrar !== null}
      onClose={() => (borrando ? undefined : setGrupoABorrar(null))}
      title='Borrar el grupo'
      radius='lg'
      centered
      classNames={{ content: 'chat-surface' }}
    >
      <Stack gap='sm'>
        <Text size='sm'>
          Va a borrar <strong>{grupoABorrar?.title ?? 'este grupo'}</strong> y{' '}
          <strong>toda su conversación</strong>, para todos los integrantes.
        </Text>
        <Text size='xs' className='chat-text-muted'>
          Esto no se puede deshacer.
        </Text>

        {errorBorrar && (
          <Alert color='red' radius='md' p='xs'>
            <Text size='xs'>{errorBorrar}</Text>
          </Alert>
        )}

        <Group justify='flex-end' gap='xs'>
          <Button variant='subtle' color={softAccent} onClick={() => setGrupoABorrar(null)} disabled={borrando}>
            Cancelar
          </Button>
          <Button color='red' onClick={() => void borrarGrupo()} loading={borrando}>
            Borrar el grupo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );

  const modalDeDetalle =
    detalleAbierto && Boolean(selectedAgent) ? (
      <AgentDetailModal
        agent={selectedAgent}
        status={selectedAgent ? (overview.statusByAgent.get(selectedAgent.idAgent) ?? null) : null}
        puedeEditar={overview.canBroadcast}
        abierto
        onCerrar={() => setDetalleAbierto(false)}
        onFotoCambiada={() => {
          // Reload the whole inbox: it carries the new photo version, so the URL
          // changes and the browser fetches the new image without a page reload.
          overview.refresh();
        }}
      />
    ) : null;

  // Los dos botones de la derecha del encabezado. Iguales para el hilo de un
  // asistente y para el de un grupo: un encabezado que cambia de botones según
  // lo que uno abrió se siente como dos pantallas distintas.
  // Los de la derecha que NO son «volver»: memoria, multimedia, sonido y
  // pantalla completa.
  const botonesExtra = (
    <>
      {/* Memoria del agente (2026-10-29): abre en otra pestaña lo que ESTE
          agente ha aprendido. La API decide si se puede ver (dueño, auditoría
          u operador del agente). */}
      {selectedAgent && !agentApp && (
        <Tooltip label='Memoria del agente' withArrow>
          <ActionIcon
            variant='subtle'
            color='gray'
            component='a'
            href={`/process/chat/auditoria/memorias?agente=${encodeURIComponent(selectedAgent.code)}`}
            target='_blank'
            rel='noopener'
            aria-label={`Ver la memoria de ${selectedAgent.displayName}`}
          >
            <IconBrain size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {idConversacionAbierta !== null && (
        <Tooltip label='Multimedia y archivos' withArrow>
          <ActionIcon
            variant='subtle'
            color='gray'
            onClick={() => setMediaAbierto(true)}
            aria-label='Multimedia y archivos de la conversación'
          >
            <IconPhoto size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      <ChatSoundMenu />
      {/* Solo en escritorio: en el celular la barra ya se esconde sola y el
          botón no tendría nada que hacer. */}
      {modoEscritorio && (
        <Tooltip
          label={expandido ? brandText('Mostrar el menú de SynerLink') : 'Pantalla completa'}
          withArrow
        >
          <ActionIcon
            variant='subtle'
            color='gray'
            onClick={alternarExpandido}
            aria-label={
              expandido ? 'Salir de pantalla completa' : 'Ver el chat en pantalla completa'
            }
            aria-pressed={expandido}
          >
            {expandido ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
          </ActionIcon>
        </Tooltip>
      )}
    </>
  );
  // Si amplió el chat desde Solicitudes (u otra pantalla), este botón vuelve ahí;
  // si entró por el menú de chats, vuelve a la lista de carpetas.
  const backLabel = peekRouteBeforeChat() ? 'Volver a donde estaba' : 'Volver a las carpetas';
  const botonVolver = agentApp ? (
    <a className={agentAppCss.home} href={agentApp.homeHref} aria-label={brandText('Abrir SynerLink')}>
      <IconArrowLeft size={18} aria-hidden />
      {brandName()}
    </a>
  ) : (
    <Tooltip label={backLabel} withArrow>
      <ActionIcon
        variant='subtle'
        color='gray'
        onClick={cerrarConversacion}
        aria-label={backLabel}
      >
        <IconArrowLeft size={18} />
      </ActionIcon>
    </Tooltip>
  );
  // En el celular los extras van tras «Herramientas» (ver herramientasAbiertas).
  const botonHerramientas = (
    <Tooltip label={herramientasAbiertas ? 'Ocultar herramientas' : 'Herramientas'} withArrow>
      <ActionIcon
        variant={herramientasAbiertas ? 'light' : 'subtle'}
        color='gray'
        onClick={() => setHerramientasAbiertas((v) => !v)}
        aria-label={herramientasAbiertas ? 'Ocultar las herramientas de la conversación' : 'Ver las herramientas de la conversación'}
        aria-expanded={herramientasAbiertas}
      >
        <IconDots size={18} />
      </ActionIcon>
    </Tooltip>
  );
  // Glass header (2026-12-04): the back button floats on the left; the rest on
  // the right (on the phone, behind the tools button).
  const botonesDelEncabezado = modoEscritorio ? botonesExtra : botonHerramientas;
  const headerAvatarSize = modoEscritorio ? 46 : 60;
  /** Fila desplegable del celular, debajo de la cabecera. */
  const filaHerramientas = (antes?: ReactNode) =>
    !modoEscritorio && herramientasAbiertas ? (
      <Group gap={4} wrap='nowrap' justify='flex-end' px='xs' py={4} className='chat-panel__herramientas'>
        {antes}
        {botonesExtra}
      </Group>
    ) : null;

  /**
   * El hilo de un GRUPO, con el mismo marco que el de un asistente.
   *
   * El encabezado dice quién está: en un grupo, "con quién estoy hablando" no
   * se resuelve con una foto y un nombre. Y debajo, una línea por cada
   * asistente que esté trabajando — sin eso, el usuario no sabe si le va a
   * contestar el que le importa.
   */
  const renderGrupo = (clase: string) => {
    if (!selectedGroup) return null;

    const agentes = (selectedGroup.participants ?? []).filter((p) => p.kind === 'agent');
    const personas = (selectedGroup.participants ?? []).filter((p) => p.kind === 'user');

    return (
      <Box className={clase}>
        <ChatThreadHeader
          compact={modoEscritorio}
          testId='chat-glass-header-grupo'
          avatar={
            <Box className='chat-grupo__icono chat-grupo__icono--grande' style={{ flexShrink: 0 }}>
              <IconUsersGroup size={modoEscritorio ? 24 : 30} />
            </Box>
          }
          title={selectedGroup.title ?? 'Grupo'}
          subtitle={
            <>
              {selectedGroup.company?.companyName ?? 'Sin empresa'} · {personas.length}{' '}
              {personas.length === 1 ? 'persona' : 'personas'} ·{' '}
              {agentes.map((a) => a.name).join(', ') || 'sin asistentes'}
            </>
          }
          left={botonVolver}
          below={filaHerramientas()}
          right={
          <>
            {puedeBorrarGrupo(selectedGroup) && (
              <Tooltip label='Borrar el grupo' withArrow>
                <ActionIcon
                  variant='subtle'
                  color='red'
                  onClick={() => {
                    setErrorBorrar(null);
                    setGrupoABorrar(selectedGroup);
                  }}
                  aria-label='Borrar el grupo'
                >
                  <IconTrash size={18} />
                </ActionIcon>
              </Tooltip>
            )}
            {botonesDelEncabezado}
          </>
          }
        />

        <ChatThread
          group={{
            idConversation: selectedGroup.id,
            title: selectedGroup.title ?? 'Grupo',
            participants: selectedGroup.participants,
          }}
          currentUserId={miId}
          active
        />
      </Box>
    );
  };

  /**
   * El hilo ENTRE PERSONAS, con el mismo marco que los demás. La cara del
   * encabezado es la otra persona.
   */
  const renderPersona = (clase: string) => {
    if (!selectedPersona) return null;
    const otra = otraPersona(selectedPersona, miId);
    const nombre = otra?.name ?? 'Persona';

    return (
      <Box className={clase}>
        <ChatThreadHeader
          compact={modoEscritorio}
          testId='chat-glass-header-persona'
          avatar={
            <AgentAvatar
              code={String(otra?.id ?? selectedPersona.id)}
              displayName={nombre}
              avatarUrl={otra?.avatarUrl ?? null}
              size={headerAvatarSize}
              showStatus={false}
              withTooltip={false}
            />
          }
          title={nombre}
          left={botonVolver}
          below={filaHerramientas()}
          right={
            <>
              <ChatNudgeButton idConversation={selectedPersona.id} nombre={nombre} />
              <ChatNudgeMenu
                idConversation={selectedPersona.id}
                silenciado={Boolean(selectedPersona.nudgesMuted)}
                onCambio={overview.refresh}
              />
              {botonesDelEncabezado}
            </>
          }
        />

        <ChatThread
          person={{
            idConversation: selectedPersona.id,
            name: nombre,
            nudgesMuted: Boolean(selectedPersona.nudgesMuted),
          }}
          currentUserId={miId}
          active
        />
      </Box>
    );
  };

  // El hilo con su encabezado. `clase` decide si va como tarjeta (la rejilla de
  // siempre) o como panel de borde a borde (escritorio y pantalla completa).
  const botonConsumo = selectedAgent && !selectedAgent.retired ? (
    <ChatConsumoBoton
      key={selectedAgent.code}
      code={selectedAgent.code}
      displayName={selectedAgent.displayName}
      idConversacion={overview.conversationByAgent.get(selectedAgent.idAgent)?.id ?? null}
    />
  ) : null;

  const toolsRow = filaHerramientas(botonConsumo);
  const agentToolsRow =
    toolsRow && selectedAgent && !agentApp ? (
      <Stack gap={8} align='center' maw='100%'>
        {toolsRow}
        <InstallAgentAppRow agent={selectedAgent} android={overview.androidAgentApps} />
      </Stack>
    ) : (
      toolsRow
    );

  const renderConversacion = (clase: string) =>
    selectedPersona ? (
      renderPersona(clase)
    ) : selectedGroup ? (
      renderGrupo(clase)
    ) : selectedAgent ? (
      <Box className={clase}>
        <ChatThreadHeader
          compact={modoEscritorio}
          testId='chat-glass-header-agente'
          pinned={selectedAgent.busy}
          onIdentityClick={() => setDetalleAbierto(true)}
          identityLabel={`Ver el detalle de ${selectedAgent.displayName}`}
          avatar={
            <AgentAvatar
              code={selectedAgent.code}
              working={selectedAgent.busy}
              displayName={selectedAgent.displayName}
              avatarUrl={selectedAgent.avatarUrl}
              avatarVersion={selectedAgent.avatarVersion}
              status={headerStatus}
              size={headerAvatarSize}
              showStatus={false}
              withTooltip={false}
            />
          }
          title={selectedAgent.displayName}
          // Name only (2026-12-04, Nicolás msgs 46254 and 47334): no idle line, no presence dot and
          // no activity text either. The avatar animates while the agent works; WHAT it is doing is
          // shown only in the working panel above the composer (AgentWorkingPanel).
          left={botonVolver}
          below={agentToolsRow}
          right={
            <>
              {/* Agent Anthropic usage (2026-10-22) and session context (2026-10-29),
                  only when the agent publishes either; on the phone it goes
                  inside «Herramientas». */}
              {modoEscritorio && botonConsumo}
              {botonesDelEncabezado}
            </>
          }
        />

        {/* Sin `height`: el alto lo acota el contenedor, y dentro del hilo solo
            scrollea la lista de mensajes — el compositor queda fijo abajo. */}
        <ChatThread
          agent={agenteHilo ?? selectedAgent}
          ocultarMetricas={!modoEscritorio && !herramientasAbiertas}
          idConversacion={overview.conversationByAgent.get(selectedAgent.idAgent)?.id ?? null}
          active
        />
      </Box>
    ) : null;

  /* ───────────── Armazón de ESCRITORIO: aplicación de mensajería ────────── */
  /* Marco clavado a la pantalla (debajo de la barra de SynerLink, que en
     escritorio SÍ se conserva porque es la navegación de toda la aplicación).
     Nada se desplaza salvo el interior de las dos columnas. */
  // "Hay algo abierto": un asistente o un grupo. A partir de aquí la pantalla
  // se comporta igual con los dos.
  const hayAlgoAbierto = Boolean(selectedAgent || selectedGroup || selectedPersona);

  if (modoEscritorio && hayAlgoAbierto) {
    return (
      <div className={`chat-escritorio${listHidden ? ' chat-escritorio--lista-oculta' : ''}${listAnimated ? ' chat-escritorio--animado' : ''}`}>
        <aside className='chat-escritorio__lateral' aria-hidden={listHidden || undefined} inert={listHidden}>
          <div className='chat-escritorio__buscador'>
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder='Buscar asistente…'
              leftSection={<IconSearch size={16} />}
              rightSection={
                search ? (
                  <ActionIcon
                    variant='subtle'
                    color='gray'
                    onClick={() => setSearch('')}
                    aria-label='Limpiar'
                  >
                    <IconX size={14} />
                  </ActionIcon>
                ) : null
              }
              radius='md'
              size='sm'
            />
          </div>
          <div className='chat-escritorio__lista'>
            {renderResultados(true)}
            {renderPersonas(true)}
            {renderGrupos(true)}
            {renderCarpetas(true)}
            {pieDeLista}
          </div>
        </aside>

        <section className='chat-escritorio__principal'>
          {renderConversacion('chat-page-thread chat-page-thread--panel')}
        </section>

        {masivoAbierto && (
          <ChatBroadcastModal
            opened
            onClose={() => setMasivoAbierto(false)}
            agents={overview.agents}
            onEnviado={overview.refresh}
          />
        )}

        {modalDeGrupo}
        {modalDePersonas}
        {modalDeDetalle}
        {modalDeBorrado}
        {modalDeMedia}
      </div>
    );
  }

  /* ──────────────── Armazón normal: rejilla de carpetas ─────────────────── */

  return (
    <div
      className={`app-page-shell app-page-shell--fill ios-process-hub min-h-screen${
        conversacionSola ? '' : ' chat-hub'
      }`}
    >
      <div
        className={
          conversacionSola
            ? 'chat-page-shell--completa'
            : 'max-w-7xl mx-auto pt-4 pb-8 sm:py-8 px-4 sm:px-6 lg:px-8'
        }
      >
        <header className='mb-6' hidden={Boolean(conversacionSola && hayAlgoAbierto)}>
          {isPhone ? (
            <>
              <div className='chat-phone-title'>
                <h1 className='ios-process-hub__title text-3xl'>Chat</h1>
                <ChatPhoneActions
                  createKinds={createKinds}
                  onCreate={(kind) => abrirCreacion.current(kind)}
                  canViewControls={overview.canViewAgentControls}
                  canViewOrgChart={overview.canBroadcast}
                  canChooseBarAgent={totalAgents > 1}
                  hasPins={totalAgents + overview.people.length + overview.groups.length > 0}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                />
              </div>
              <TextInput
                className='chat-phone-search'
                size='md'
                radius={14}
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
                placeholder='Buscar personas, grupos o asistentes'
                aria-label='Buscar personas, grupos o asistentes'
                leftSection={<IconSearch size={20} />}
                rightSection={
                  search ? (
                    <ActionIcon variant='subtle' color='gray' size={36} onClick={() => setSearch('')} aria-label='Limpiar'>
                      <IconX size={18} />
                    </ActionIcon>
                  ) : null
                }
              />
            </>
          ) : (
            <>
              <h1 className='ios-process-hub__title text-3xl sm:text-4xl mb-2'>Chat</h1>
              <p className='ios-process-hub__subtitle mb-5'>
                Sus asistentes agrupados por empresa, y sus grupos. Elija uno para conversar.
              </p>

              <Group gap='xs' wrap='nowrap'>
                {/* The search box takes the remaining width of the row (min 160px on
                    phones, 240px from 48em); the buttons stay compact on the right. */}
                <TextInput
                  flex={1}
                  className='chat-toolbar-search'
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  placeholder={enPantallaAngosta ? 'Buscar…' : 'Buscar asistente o empresa…'}
                  aria-label='Buscar asistente o empresa'
                  leftSection={<IconSearch size={16} />}
                  rightSection={
                    search ? (
                      <ActionIcon
                        variant='subtle'
                        color='gray'
                        onClick={() => setSearch('')}
                        aria-label='Limpiar'
                      >
                        <IconX size={14} />
                      </ActionIcon>
                    ) : null
                  }
                  radius='md'
                />
                {overview.canViewAgentControls && (
                  <Tooltip label='Ver y revocar lo que puede hacer cada asistente' withArrow>
                    <Button
                      visibleFrom='md'
                      variant='subtle'
                      color='gray'
                      radius='md'
                      style={{ flexShrink: 0 }}
                      leftSection={<IconShieldLock size={16} />}
                      component={Link}
                      href='/process/chat/controls'
                      data-testid='chat-agent-controls'
                    >
                      Controles
                    </Button>
                  </Tooltip>
                )}
                {overview.canBroadcast && (
                  <Tooltip label='Ver el organigrama de la flota' withArrow>
                    <Button
                      visibleFrom='md'
                      variant='subtle'
                      color='gray'
                      radius='md'
                      style={{ flexShrink: 0 }}
                      leftSection={<IconHierarchy2 size={16} />}
                      component={Link}
                      href='/process/chat/organigrama'
                    >
                      Organigrama
                    </Button>
                  </Tooltip>
                )}

                {overview.canBroadcast && overview.agents.length > 1 && (
                  <Tooltip label='Enviar un mensaje a varios asistentes' withArrow>
                    <Button
                      visibleFrom='md'
                      variant='light'
                      radius='md'
                      style={{ flexShrink: 0 }}
                      leftSection={<IconSend size={16} />}
                      onClick={() => setMasivoAbierto(true)}
                    >
                      Enviar a todos
                    </Button>
                  </Tooltip>
                )}

                <Group gap={4} wrap='nowrap' style={{ flexShrink: 0 }}>
                  {/* Below `md` (phones, tablets) the labelled buttons above are hidden: they
                      did not fit next to the search box and got truncated, so they
                      collapse to icons here, in the compact group. */}
                  {overview.canViewAgentControls && (
                    <Tooltip label='Controles del agente' withArrow>
                      <ActionIcon
                        hiddenFrom='md'
                        variant='subtle'
                        color='gray'
                        size={36}
                        radius='md'
                        component={Link}
                        href='/process/chat/controls'
                        aria-label='Controles del agente'
                        data-testid='chat-agent-controls-tablet'
                      >
                        <IconShieldLock size={18} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  {overview.canBroadcast && (
                    <Tooltip label='Organigrama' withArrow>
                      <ActionIcon
                        hiddenFrom='md'
                        variant='subtle'
                        color='gray'
                        size={36}
                        radius='md'
                        component={Link}
                        href='/process/chat/organigrama'
                        aria-label='Organigrama'
                      >
                        <IconHierarchy2 size={18} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  {overview.canBroadcast && overview.agents.length > 1 && (
                    <Tooltip label='Enviar a todos' withArrow>
                      <ActionIcon
                        hiddenFrom='md'
                        variant='light'
                        size={36}
                        radius='md'
                        onClick={() => setMasivoAbierto(true)}
                        aria-label='Enviar a todos'
                      >
                        <IconSend size={18} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <ChatSoundMenu />
                  <Tooltip label='Vista en tarjetas' withArrow>
                    <ActionIcon
                      variant={viewMode === 'grid' ? 'filled' : 'subtle'}
                      color='gray'
                      size={36}
                      radius='md'
                      onClick={() => setViewMode('grid')}
                      aria-label='Vista en tarjetas'
                    >
                      <IconLayoutGrid size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label='Vista en lista' withArrow>
                    <ActionIcon
                      variant={viewMode === 'list' ? 'filled' : 'subtle'}
                      color='gray'
                      size={36}
                      radius='md'
                      onClick={() => setViewMode('list')}
                      aria-label='Vista en lista'
                    >
                      <IconList size={18} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              </Group>
            </>
          )}
        </header>

        <Grid gutter='lg'>
          {/* Columna de carpetas */}
          {!(conversacionSola && hayAlgoAbierto) && (
            <Grid.Col span={{ base: 12, lg: hayAlgoAbierto ? 5 : 12 }}>
              {isPhone ? (
                <ChatPhoneList
                  agents={filteredAgents}
                  groups={filteredGroups}
                  people={filteredPeople}
                  unread={{ agents: overview.totalUnread, groups: overview.groupUnread, people: overview.peopleUnread }}
                  pins={pins.pins}
                  conversationByAgent={overview.conversationByAgent}
                  searching={search.trim() !== ''}
                  onClearSearch={() => setSearch('')}
                  messageResults={renderResultados(false)}
                  hasMessageResults={buscandoMensajes || resultados.length > 0}
                  canCreateGroups={overview.canCreateGroups}
                  canMessagePeople={overview.canMessagePeople}
                  totalAgents={totalAgents}
                  scrollRef={phoneScrollRef}
                  renderAgent={(agent, options) => renderAgentCard(agent, String(agent.idAgent), false, options)}
                  renderGroup={(group, options) => renderGroupCard(group, false, options)}
                  renderPerson={(conversation, options) => renderPersonCard(conversation, false, options)}
                />
              ) : (
                <>
                  {renderResultados(false)}
                  {renderPersonas(false)}
                  {renderGrupos(false)}
                  {renderCarpetas(false)}
                  {pieDeLista}
                </>
              )}
            </Grid.Col>
          )}

          {/* Columna del hilo */}
          {hayAlgoAbierto && (
            <Grid.Col span={{ base: 12, lg: conversacionSola ? 12 : 7 }}>
              {renderConversacion(
                `chat-page-thread${conversacionSola ? ' chat-page-thread--completa' : ''}`
              )}
            </Grid.Col>
          )}
        </Grid>
      </div>

      {masivoAbierto && (
        <ChatBroadcastModal
          opened
          onClose={() => setMasivoAbierto(false)}
          agents={overview.agents}
          onEnviado={overview.refresh}
        />
      )}

      {modalDeGrupo}
        {modalDePersonas}
        {modalDeDetalle}
        {modalDeBorrado}
        {modalDeMedia}
    </div>
  );
}
