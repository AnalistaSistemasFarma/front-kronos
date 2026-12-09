'use client';

/**
 * «Nexo GSS → Qué es y estado» (2026-11-27). Overview, routes, manual, load balancing and live status
 * of the Nexo GSS servers (reads OLP on .230 or its mirror on 10.9). Display only: it changes nothing.
 * Users get in with the /process/api-sap/acerca subprocess or «Gestión de la API SAP»; the server
 * checks it in /api/api-sap-status (lib/api-sap-status/access.ts).
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ActionIcon, Alert, Anchor, Breadcrumbs, Button, Group, Loader, Switch, Text, Tooltip } from '@mantine/core';
import {
  IconActivity,
  IconAlertTriangle,
  IconApi,
  IconBook,
  IconChevronRight,
  IconInfoCircle,
  IconRefresh,
  IconRoute,
  IconScale,
} from '@tabler/icons-react';
import { panelStyles as ps } from '@/components/ui/panel/Panel';
import { BalanceTab, ManualTab, OverviewTab, RoutesTab } from '@/components/api-sap-info/sections';
import { StatusTab, type StatusSnapshot } from '@/components/api-sap-info/StatusTab';
import s from '@/components/api-sap-info/apiSapInfo.module.css';

type TabKey = 'inicio' | 'estado' | 'rutas' | 'manual' | 'balanceo';

const TABS: Array<{ key: TabKey; label: string; icon: ReactNode }> = [
  { key: 'inicio', label: 'Qué es', icon: <IconInfoCircle size={16} /> },
  { key: 'estado', label: 'Estado', icon: <IconActivity size={16} /> },
  { key: 'rutas', label: 'Rutas', icon: <IconRoute size={16} /> },
  { key: 'manual', label: 'Manual', icon: <IconBook size={16} /> },
  { key: 'balanceo', label: 'Capacidad y respaldo', icon: <IconScale size={16} /> },
];

const REFRESH_MS = 15_000;

function tabFromHash(hash: string): TabKey | null {
  const key = hash.replace('#', '');
  return TABS.some((t) => t.key === key) ? (key as TabKey) : null;
}

function formatAgo(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return sec < 60 ? `hace ${sec} s` : `hace ${Math.round(sec / 60)} min`;
}

export default function ApiSapAcercaPage() {
  const { data: session } = useSession();
  const [tab, setTab] = useState<TabKey>('inicio');
  const [snap, setSnap] = useState<StatusSnapshot | null>(null);
  const [hasAccess, setHasAccess] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  useEffect(() => {
    const fromHash = tabFromHash(window.location.hash);
    if (fromHash) setTab(fromHash);
  }, []);

  const changeTab = useCallback((next: TabKey) => {
    setTab(next);
    window.history.replaceState(null, '', `#${next}`);
  }, []);

  const load = useCallback(
    async (initial = false) => {
      if (!session) return;
      try {
        if (initial) setLoading(true);
        else setRefreshing(true);
        setError(null);
        const res = await fetch('/api/api-sap-status', { cache: 'no-store' });
        if (res.status === 401 || res.status === 403) {
          setHasAccess(false);
          return;
        }
        if (!res.ok) throw new Error('No se pudo revisar el estado de Nexo GSS');
        setHasAccess(true);
        setSnap(await res.json());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error inesperado');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session]
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  // Only on the status tab and while the browser tab is visible. The server shares one
  // snapshot every 15 s: more people watching does not mean more requests to the API.
  useEffect(() => {
    if (!autoRefresh || !hasAccess || tab !== 'estado') return;
    const tick = () => {
      if (document.visibilityState === 'visible') void load(false);
    };
    const id = window.setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [autoRefresh, hasAccess, tab, load]);

  if (loading) {
    return (
      <Group justify='center' mt='xl'>
        <Loader />
      </Group>
    );
  }
  if (hasAccess === false) {
    return (
      <Alert color='red' title='Nexo GSS' mt='md' icon={<IconAlertTriangle size={16} />}>
        No tiene acceso a este módulo. Pida el subproceso «Qué es y estado» del proceso Nexo GSS.
      </Alert>
    );
  }
  // Without a confirmed permission (for example, the first request failed) the content is not shown.
  if (hasAccess !== true) {
    return (
      <Alert color='orange' title='Nexo GSS' mt='md' icon={<IconAlertTriangle size={16} />}>
        <Text size='sm'>{error ?? 'No se pudo confirmar su acceso a este módulo.'}</Text>
        <Button size='xs' variant='light' color='orange' mt='xs' leftSection={<IconRefresh size={14} />} onClick={() => void load(true)}>
          Reintentar
        </Button>
      </Alert>
    );
  }

  const crumbs = [
    <Link key='p' href='/process' passHref>
      <Anchor component='span' size='sm'>
        Procesos
      </Anchor>
    </Link>,
    <Link key='a' href='/process/api-sap' passHref>
      <Anchor component='span' size='sm'>
        Nexo GSS
      </Anchor>
    </Link>,
    <Text key='m' component='span' size='sm' c='dimmed'>
      Qué es y estado
    </Text>,
  ];

  return (
    <div className={`${ps.root} ${ps.page}`}>
      <div className={ps.container}>
        <Breadcrumbs separator={<IconChevronRight size={14} />} mb='sm'>
          {crumbs}
        </Breadcrumbs>

        <header className={ps.header}>
          <div style={{ minWidth: 0 }}>
            <span className={ps.eyebrow}>
              <IconApi size={14} />
              Nexo GSS
              {snap?.sampledAt ? ` · estado ${formatAgo(snap.sampledAt)}` : ''}
            </span>
            <h1 className={ps.largeTitle}>Los datos de SAP, solo para leer y solo para quien corresponde</h1>
            <p className={s.lead}>
              Qué es Nexo GSS, cómo se consulta, cómo se instala y en qué estado están sus servidores.
            </p>
          </div>
          {tab === 'estado' && (
            <div className={ps.headerControls}>
              <Switch checked={autoRefresh} onChange={(e) => setAutoRefresh(e.currentTarget.checked)} label='En vivo' size='sm' />
              <Tooltip label='Revisar ahora'>
                <ActionIcon variant='light' radius='xl' size='lg' loading={refreshing} onClick={() => void load(false)} aria-label='Revisar ahora'>
                  <IconRefresh size={18} />
                </ActionIcon>
              </Tooltip>
            </div>
          )}
        </header>

        <div className={ps.toolbar}>
          <div className={ps.tabList} role='tablist' aria-label='Secciones de Nexo GSS'>
            {TABS.map((t) => (
              <button
                key={t.key}
                type='button'
                role='tab'
                aria-selected={tab === t.key}
                className={`${ps.tab} ${tab === t.key ? ps.tabActive : ''}`}
                onClick={() => changeTab(t.key)}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <Alert color='orange' icon={<IconAlertTriangle size={16} />} mb='md' radius='lg'>
            {error}
          </Alert>
        )}

        <div role='tabpanel'>
          {tab === 'inicio' && <OverviewTab />}
          {tab === 'estado' && <StatusTab snap={snap} />}
          {tab === 'rutas' && <RoutesTab />}
          {tab === 'manual' && <ManualTab />}
          {tab === 'balanceo' && <BalanceTab />}
        </div>
      </div>
    </div>
  );
}
