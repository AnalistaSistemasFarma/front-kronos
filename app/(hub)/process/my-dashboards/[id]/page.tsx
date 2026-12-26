'use client';

/**
 * One "Mis tableros" page. Page meta comes from /api/my-dashboards/[id]?meta=1; the data is resolved by the
 * interactive view (components/my-dashboards/InteractiveDashboard) through /query with the permissions of the
 * person who opens it: slicers, cross-filter, drill-down, pivot, refresh and Excel export.
 * The owner can edit the definition, archive the page or ask to share it (that creates a SynerLink request;
 * nothing is shared until an administrator approves it).
 */
import { use, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Alert, Anchor, Badge, Button, Group, Loader, Menu, Modal, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { IconArrowBackUp, IconArrowLeft, IconHistory, IconShare, IconSparkles } from '@tabler/icons-react';
import DashboardPageShell from '@/components/dashboard/DashboardPageShell';
import InteractiveDashboard, { type DashboardChangeNotice } from '@/components/my-dashboards/InteractiveDashboard';
import { useVersionWatch } from '@/components/my-dashboards/useVersionWatch';
import DashboardBrandFrame from '@/components/my-dashboards/DashboardBrandFrame';
import type { ThemeKey } from '@/lib/my-dashboards/themes';
import { useChatOverview } from '@/components/chat/useChatOverview';
import type { PageVersionRow } from '@/lib/my-dashboards/db';
import type { VersionInfo } from '@/lib/my-dashboards/live';
import { brandName, brandText } from '../../../../../lib/brand/config';

// The docked chat (thread, composer, markdown) downloads only when "Editar con IA" opens.
const DashboardAiDock = dynamic(() => import('@/components/my-dashboards/DashboardAiDock'), { ssr: false });

interface VersionsData {
  isOwner: boolean;
  current: VersionInfo;
  versions: PageVersionRow[];
  canUndo: boolean;
}

function versionLabel(v: PageVersionRow, agentName: (code: string) => string): string {
  const when = new Date(v.createdAt).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  const who = v.createdByAgent ? agentName(v.createdByAgent) : v.createdByName ?? 'el dueño';
  return `Versión ${v.version} · ${when} · ${who}`;
}

interface PageData {
  id: number;
  title: string;
  isOwner: boolean;
  version: number | null;
  authorAgentCode: string | null;
  updatedAt: string;
  spec: string | null;
  theme: ThemeKey;
  companyLogo: string | null;
  themeOptions: ThemeKey[];
}

export default function MyDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The definition was saved but its first load is slow. */
  const [warning, setWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [emails, setEmails] = useState('');
  const [reason, setReason] = useState('');
  const [shareResult, setShareResult] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [aiOpen, setAiOpen] = useState(false);
  const [changeNotice, setChangeNotice] = useState<DashboardChangeNotice | null>(null);
  const [versions, setVersions] = useState<VersionsData | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [themeSaving, setThemeSaving] = useState(false);
  const overview = useChatOverview();
  const agentName = useCallback(
    (code: string) => overview.agents.find((a) => a.code === code)?.displayName ?? code,
    [overview.agents]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}?meta=1`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    setLoading(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo abrir el tablero.');
      return;
    }
    setData(d as PageData);
    setTitle(d.title ?? '');
    setSpec(d.spec ?? '');
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    try {
      const key = `dashboard-warning-${id}`;
      const text = window.sessionStorage.getItem(key);
      if (!text) return;
      window.sessionStorage.removeItem(key);
      setWarning(text);
    } catch {
      // no storage: no warning
    }
  }, [id]);

  const loadVersions = useCallback(async () => {
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}/versions`, { cache: 'no-store' });
    if (r.ok) setVersions((await r.json()) as VersionsData);
  }, [id]);
  const isOwner = Boolean(data?.isOwner);
  useEffect(() => {
    if (isOwner) void loadVersions();
  }, [isOwner, loadVersions]);

  /** A new current version: reload meta + data and let the dashboard highlight what changed. */
  const applyNewVersion = useCallback(
    async (author: string | null) => {
      setChangeNotice((n) => ({ token: (n?.token ?? 0) + 1, author }));
      setReloadKey((k) => k + 1);
      await load();
      if (isOwner) await loadVersions();
    },
    [load, loadVersions, isOwner]
  );

  // Live update while the edit panel is open (agent saves through dashboard_save).
  useVersionWatch(id, aiOpen, (next) => void applyNewVersion(next.createdByAgent ? agentName(next.createdByAgent) : null));

  const restore = async (target: { action: 'undo' } | { idVersion: number }, label: string) => {
    if (!window.confirm(`¿${label}? El tablero vuelve a esa definición; las versiones no se borran.`)) return;
    setRestoring(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(target),
    });
    const d = await r.json().catch(() => ({}));
    setRestoring(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo deshacer el cambio.');
      return;
    }
    await applyNewVersion(null);
  };

  const changeTheme = async (theme: ThemeKey) => {
    setThemeSaving(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme }),
    });
    const d = await r.json().catch(() => ({}));
    setThemeSaving(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo cambiar la línea gráfica.');
      return;
    }
    await load();
  };

  const dockPage = useMemo(
    () => (data ? { id: data.id, title: data.title, version: data.version } : null),
    [data]
  );

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, spec }),
    });
    const d = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo guardar.');
      return;
    }
    setEditing(false);
    setWarning(d.warning ?? null);
    await applyNewVersion(null);
  };

  const archive = async () => {
    if (!window.confirm('¿Archivar este tablero? Dejará de verse en Mis tableros.')) return;
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (r.ok) window.location.href = '/process/my-dashboards';
    else setError('No se pudo archivar el tablero.');
  };

  const share = async () => {
    setShareBusy(true);
    setShareResult(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails, reason }),
    });
    const d = await r.json().catch(() => ({}));
    setShareBusy(false);
    if (!r.ok) {
      setShareResult(d.error ?? 'No se pudo crear la solicitud.');
      return;
    }
    const skipped = (d.skipped ?? []) as string[];
    setShareResult(
      `Se creó la solicitud #${d.requestId} para ${d.pending} persona(s). Tecnología la revisa; cuando la aprueben, verán el tablero con sus propios datos.` +
        (skipped.length ? ` No se encontraron en ${brandName()}: ${skipped.join(', ')}.` : '')
    );
  };

  return (
    <DashboardPageShell
      title={data?.title ?? 'Tablero'}
      description={
        <Group gap='xs'>
          <Anchor component={Link} href='/process/my-dashboards' size='sm'>
            <Group gap={4} wrap='nowrap'>
              <IconArrowLeft size={14} aria-hidden /> Mis tableros
            </Group>
          </Anchor>
          {data && (
            <Text size='sm' c='dimmed'>
              · versión {data.version ?? '—'}
              {data.authorAgentCode ? ` · creado con ${data.authorAgentCode}` : ''}
            </Text>
          )}
          {data && !data.isOwner && <Badge variant='light'>Compartido conmigo</Badge>}
        </Group>
      }
      toolbar={
        <Group gap='xs'>
          {data?.isOwner && (
            <>
              <Button
                variant={aiOpen ? 'filled' : 'light'}
                leftSection={<IconSparkles size={16} />}
                onClick={() => setAiOpen((v) => !v)}
                aria-pressed={aiOpen}
              >
                Editar con IA
              </Button>
              {versions?.canUndo && (
                <Button
                  variant='default'
                  leftSection={<IconArrowBackUp size={16} />}
                  loading={restoring}
                  onClick={() => void restore({ action: 'undo' }, 'Deshacer el último cambio')}
                >
                  Deshacer
                </Button>
              )}
              {versions && versions.versions.length > 1 && (
                <Menu position='bottom-end' withinPortal shadow='md' width={320}>
                  <Menu.Target>
                    <Button variant='default' leftSection={<IconHistory size={16} />} aria-label='Historial de versiones'>
                      Historial
                    </Button>
                  </Menu.Target>
                  <Menu.Dropdown style={{ maxHeight: 360, overflowY: 'auto' }}>
                    <Menu.Label>Versiones del tablero</Menu.Label>
                    {versions.versions.map((v) => {
                      const current = v.idVersion === versions.current.currentVersionId;
                      return (
                        <Menu.Item
                          key={v.idVersion}
                          disabled={current || restoring}
                          rightSection={current ? <Badge size='xs' variant='light'>Actual</Badge> : null}
                          onClick={() => void restore({ idVersion: v.idVersion }, `Volver a la versión ${v.version}`)}
                        >
                          <Text size='sm'>{versionLabel(v, agentName)}</Text>
                        </Menu.Item>
                      );
                    })}
                  </Menu.Dropdown>
                </Menu>
              )}
              <Button variant='light' leftSection={<IconShare size={16} />} onClick={() => setSharing(true)}>
                Compartir
              </Button>
              <Button variant='default' onClick={() => setEditing((v) => !v)}>
                {editing ? 'Cerrar edición' : 'Editar'}
              </Button>
            </>
          )}
        </Group>
      }
    >
      {error && (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      )}
      {warning && (
        <Alert color='yellow' variant='light' title='El tablero quedó guardado, pero es pesado' withCloseButton onClose={() => setWarning(null)}>
          {warning}
        </Alert>
      )}
      <Text size='xs' c='dimmed'>
        Los datos se consultan con sus permisos: cada persona ve solo lo que su usuario puede ver.
      </Text>

      {editing && data?.isOwner && (
        <Stack gap='sm'>
          <TextInput label='Título' value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={200} />
          <Textarea
            label='Definición'
            value={spec}
            onChange={(e) => setSpec(e.currentTarget.value)}
            autosize
            minRows={6}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 16 } }}
          />
          <Group justify='space-between'>
            <Button variant='subtle' color='red' onClick={() => void archive()}>
              Archivar tablero
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              Guardar nueva versión
            </Button>
          </Group>
        </Stack>
      )}

      {loading && !data ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        data && (
          <DashboardBrandFrame
            themeKey={data.theme}
            companyLogo={data.companyLogo}
            title={data.title}
            options={data.isOwner ? data.themeOptions : []}
            saving={themeSaving}
            onChange={(t) => void changeTheme(t)}
          >
            <InteractiveDashboard pageId={id} reloadKey={reloadKey} changeNotice={changeNotice} />
          </DashboardBrandFrame>
        )
      )}

      {aiOpen && dockPage && <DashboardAiDock page={dockPage} onClose={() => setAiOpen(false)} />}

      <Modal opened={sharing} onClose={() => setSharing(false)} title='Compartir tablero' centered>
        <Stack gap='sm'>
          <Text size='sm'>
            Compartir no entrega sus datos: crea una solicitud en {brandName()} para que Tecnología la apruebe. Cada persona verá el
            tablero con sus propios datos y permisos.
          </Text>
          <Textarea
            label={brandText('Correos de SynerLink')}
            description='Separados por coma o en líneas distintas (máximo 10).'
            value={emails}
            onChange={(e) => setEmails(e.currentTarget.value)}
            autosize
            minRows={2}
          />
          <Textarea label='Motivo (opcional)' value={reason} onChange={(e) => setReason(e.currentTarget.value)} autosize minRows={2} maxLength={500} />
          {shareResult && (
            <Alert variant='light' color='blue'>
              {shareResult}
            </Alert>
          )}
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setSharing(false)}>
              Cerrar
            </Button>
            <Button loading={shareBusy} disabled={!emails.trim()} onClick={() => void share()}>
              Crear solicitud
            </Button>
          </Group>
        </Stack>
      </Modal>
    </DashboardPageShell>
  );
}
