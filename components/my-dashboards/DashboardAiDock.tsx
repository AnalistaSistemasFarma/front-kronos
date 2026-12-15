'use client';

/**
 * "Editar con IA" (2026-12-10, Nicolás Rivera, SynerLink conv 6 msgs 1751–1755): the person's chat
 * with an assistant (Orus by default) DOCKED next to the dashboard.
 *
 *   - Desktop: right panel, resizable 320–640 px (width remembered), collapsible. The page gets a
 *     right padding of the same width, so the dashboard reflows instead of being covered.
 *   - Phone (< 768 px): bottom sheet (half height, draggable) with the dashboard visible above.
 *   - The floating chat window of the header rail closes while docked (lib/chat/docked-chat.ts).
 *   - Every message sent from here carries the dashboard context line (lib/chat/page-context.ts)
 *     so the assistant knows which page to change.
 *
 * It reuses ChatThread as is (history, composer, progress bubbles, attachments).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ActionIcon, Box, Group, Select, Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronLeft, IconChevronRight, IconSparkles, IconX } from '@tabler/icons-react';
import AgentAvatar from '../chat/AgentAvatar';
import ChatThread from '../chat/ChatThread';
import { useChatOverview } from '../chat/useChatOverview';
import { DOCKED_CHAT_BODY_CLASS, DOCKED_CHAT_OPENED_EVENT, DOCKED_CHAT_SWITCH_EVENT, type DockedChatSwitchDetail } from '../../lib/chat/docked-chat';
import { dashboardContextLine } from '../../lib/chat/page-context';
import {
  clampDockWidth,
  clampSheetFraction,
  DOCK_AGENT_STORAGE_KEY,
  DOCK_COLLAPSED_WIDTH,
  DOCK_PHONE_QUERY,
  DOCK_SHEET_DEFAULT,
  DOCK_WIDTH_STORAGE_KEY,
  pickDockAgent,
  readDockValue,
  readStoredDockWidth,
  storeDockValue,
} from '../../lib/my-dashboards/dock';
import { Z_INDEX } from '../../lib/ui/zIndex';

function localStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export interface DockPage {
  id: number;
  title: string;
  version: number | null;
}

export default function DashboardAiDock({ page, onClose }: { page: DockPage; onClose: () => void }) {
  const overview = useChatOverview();
  const phone = Boolean(useMediaQuery(DOCK_PHONE_QUERY));
  const [agentCode, setAgentCode] = useState<string | null>(() => readDockValue(localStore(), DOCK_AGENT_STORAGE_KEY));
  const [width, setWidth] = useState(() => readStoredDockWidth(localStore()));
  const [collapsed, setCollapsed] = useState(false);
  const [sheet, setSheet] = useState(DOCK_SHEET_DEFAULT);
  const [viewport, setViewport] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  const dragRef = useRef<{ kind: 'width' | 'sheet' } | null>(null);

  const agents = overview.agents;
  const agent = useMemo(() => pickDockAgent(agents, agentCode), [agents, agentCode]);
  const shownWidth = collapsed ? DOCK_COLLAPSED_WIDTH : clampDockWidth(width, viewport);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Docked: hide the floating window and reserve the space of the panel in the page layout.
  useEffect(() => {
    document.body.classList.add(DOCKED_CHAT_BODY_CLASS);
    window.dispatchEvent(new Event(DOCKED_CHAT_OPENED_EVENT));
    return () => {
      document.body.classList.remove(DOCKED_CHAT_BODY_CLASS);
      document.documentElement.style.removeProperty('--dashboard-dock-w');
      document.documentElement.style.removeProperty('--dashboard-dock-h');
    };
  }, []);
  useEffect(() => {
    const root = document.documentElement.style;
    if (phone) {
      root.setProperty('--dashboard-dock-w', '0px');
      root.setProperty('--dashboard-dock-h', `${Math.round(sheet * 100)}dvh`);
    } else {
      root.setProperty('--dashboard-dock-w', `${shownWidth}px`);
      root.setProperty('--dashboard-dock-h', '0px');
    }
    // Charts measure their container on resize events.
    const t = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    return () => window.clearTimeout(t);
  }, [phone, shownWidth, sheet]);

  // An assistant clicked in the header rail while docked: switch here instead of a second window.
  useEffect(() => {
    const onSwitch = (e: Event) => {
      const id = (e as CustomEvent<DockedChatSwitchDetail>).detail?.idAgent;
      const next = agents.find((a) => a.idAgent === id);
      if (!next) return;
      e.preventDefault();
      setAgentCode(next.code);
      setCollapsed(false);
      storeDockValue(localStore(), DOCK_AGENT_STORAGE_KEY, next.code);
    };
    window.addEventListener(DOCKED_CHAT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(DOCKED_CHAT_SWITCH_EVENT, onSwitch);
  }, [agents]);

  const chooseAgent = (code: string | null) => {
    if (!code) return;
    setAgentCode(code);
    storeDockValue(localStore(), DOCK_AGENT_STORAGE_KEY, code);
  };

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === 'width') setWidth(clampDockWidth(window.innerWidth - e.clientX, window.innerWidth));
      else setSheet(clampSheetFraction((window.innerHeight - e.clientY) / window.innerHeight));
    },
    []
  );
  const endDrag = useCallback(() => {
    if (dragRef.current?.kind === 'width') {
      setWidth((w) => {
        storeDockValue(localStore(), DOCK_WIDTH_STORAGE_KEY, String(w));
        return w;
      });
    }
    dragRef.current = null;
    document.body.style.userSelect = '';
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
  }, [onPointerMove]);
  const startDrag = (kind: 'width' | 'sheet') => (e: ReactPointerEvent) => {
    e.preventDefault();
    dragRef.current = { kind };
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
  };
  useEffect(() => endDrag, [endDrag]);

  const onHandleKey = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = clampDockWidth(width + (e.key === 'ArrowLeft' ? step : -step), window.innerWidth);
    setWidth(next);
    storeDockValue(localStore(), DOCK_WIDTH_STORAGE_KEY, String(next));
  };

  const contextLine = useMemo(() => dashboardContextLine({ pageId: page.id, title: page.title, version: page.version }), [page.id, page.title, page.version]);
  const conversationId = agent ? overview.conversationByAgent.get(agent.idAgent)?.id ?? null : null;
  const status = agent ? overview.statusByAgent.get(agent.idAgent) ?? null : null;

  const header = (
    <Group justify='space-between' wrap='nowrap' gap='xs' p='xs' className='dashboard-ai-dock__header'>
      <Group gap='xs' wrap='nowrap' style={{ minWidth: 0, flex: 1 }}>
        {agent && <AgentAvatar code={agent.code} displayName={agent.displayName} avatarUrl={agent.avatarUrl} status={status} size={30} withTooltip={false} />}
        <Box style={{ minWidth: 0, flex: 1 }}>
          <Text size='xs' c='dimmed' lineClamp={1}>
            Editar con IA · tablero #{page.id}
          </Text>
          <Select
            size='xs'
            variant='unstyled'
            aria-label='Asistente'
            data={agents.map((a) => ({ value: a.code, label: a.displayName }))}
            value={agent?.code ?? null}
            onChange={chooseAgent}
            allowDeselect={false}
            placeholder={overview.ready ? 'Sin asistentes' : 'Cargando…'}
            styles={{ input: { fontWeight: 600, fontSize: 16, paddingLeft: 0, minHeight: 0, height: 24 } }}
            comboboxProps={{ zIndex: Z_INDEX.agentChatPanel + 5 }}
          />
        </Box>
      </Group>
      <Group gap={2} wrap='nowrap'>
        {!phone && (
          <Tooltip label='Contraer' withArrow>
            <ActionIcon variant='subtle' color='gray' onClick={() => setCollapsed(true)} aria-label='Contraer el chat'>
              <IconChevronRight size={18} />
            </ActionIcon>
          </Tooltip>
        )}
        <ActionIcon variant='subtle' color='gray' onClick={onClose} aria-label='Cerrar Editar con IA'>
          <IconX size={18} />
        </ActionIcon>
      </Group>
    </Group>
  );

  const body = !overview.canUseChat && overview.ready ? (
    <Text size='sm' c='dimmed' p='md'>
      No tiene habilitado el chat con asistentes.
    </Text>
  ) : agent ? (
    <Box key={agent.idAgent} style={{ flex: 1, minHeight: 0, display: 'flex' }}>
      <ChatThread agent={agent} idConversacion={conversationId} active outgoingContext={contextLine} ocultarMetricas />
    </Box>
  ) : (
    <Text size='sm' c='dimmed' p='md'>
      {overview.ready ? 'No tiene asistentes asignados.' : 'Cargando…'}
    </Text>
  );

  if (phone) {
    return (
      <Box
        className='dashboard-ai-dock dashboard-ai-dock--sheet'
        role='complementary'
        aria-label='Chat para editar el tablero'
        style={{ height: `${Math.round(sheet * 100)}dvh`, zIndex: Z_INDEX.agentChatPanel }}
      >
        <div className='dashboard-ai-dock__grip' onPointerDown={startDrag('sheet')} role='separator' aria-orientation='horizontal' aria-label='Arrastre para cambiar el alto'>
          <span />
        </div>
        {header}
        {body}
      </Box>
    );
  }

  if (collapsed) {
    return (
      <Box className='dashboard-ai-dock dashboard-ai-dock--collapsed' style={{ width: DOCK_COLLAPSED_WIDTH, zIndex: Z_INDEX.agentChatPanel }}>
        <Tooltip label='Abrir Editar con IA' position='left' withArrow>
          <ActionIcon variant='light' size='lg' onClick={() => setCollapsed(false)} aria-label='Expandir el chat de Editar con IA'>
            <IconChevronLeft size={18} />
          </ActionIcon>
        </Tooltip>
        <IconSparkles size={18} aria-hidden style={{ marginTop: 8, opacity: 0.7 }} />
      </Box>
    );
  }

  return (
    <Box
      className='dashboard-ai-dock dashboard-ai-dock--side'
      role='complementary'
      aria-label='Chat para editar el tablero'
      style={{ width: shownWidth, zIndex: Z_INDEX.agentChatPanel }}
    >
      <div
        className='dashboard-ai-dock__resize'
        role='separator'
        aria-orientation='vertical'
        aria-label='Ancho del chat'
        aria-valuemin={320}
        aria-valuemax={640}
        aria-valuenow={shownWidth}
        tabIndex={0}
        onPointerDown={startDrag('width')}
        onKeyDown={onHandleKey}
      />
      {header}
      {body}
    </Box>
  );
}
