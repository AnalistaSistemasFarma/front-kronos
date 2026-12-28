'use client';

/**
 * «API SAP → Gestión de la API SAP → Vistas y reportes» (2026-11-30).
 * Which SAP views Nexo GSS (formerly «API SAP») publishes and which report users (Power Automate)
 * read them. SynerLink is the source of truth: Nexo GSS downloads the signed configuration every minute.
 * A user's password is shown ONLY ONCE (on create or when a new one is generated).
 * Access control is enforced by the server (lib/api-permissions/access.ts).
 */
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  CopyButton,
  Group,
  Menu,
  Modal,
  SegmentedControl,
  Select,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArrowLeft,
  IconCheck,
  IconCopy,
  IconDotsVertical,
  IconDownload,
  IconGripVertical,
  IconKey,
  IconPencil,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTable,
  IconTrash,
  IconUser,
  IconUsers,
  IconX,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { ToneChip, panelStyles as ps, toneClass } from '@/components/ui/panel/Panel';
import {
  REPORT_LIMITS,
  isReportUserName,
  isReportViewName,
  splitReportOrder,
  type ReportOrderItem,
  type ReportViewColumn,
  type ServerReportUser,
  type ServerReportView,
} from '@/lib/nexo-gss/rules';
import { API_SAP_LIST_PATH } from './ApiClientPage';
import { ActionSheet } from './InsetList';
import s from './apiPermissions.module.css';
import { brandName, brandText } from '../../../lib/brand/config';

const API = '/api/administration/api-clients';

interface ReportView {
  id: number;
  name: string;
  company: string;
  fields: string[];
  order: string;
  active: boolean;
  userCount: number;
  personCount?: number;
}

interface ReportUser {
  id: number;
  name: string;
  company: string;
  active: boolean;
  viewIds: number[];
}

/** SynerLink person ([user]) assigned to a published report view. */
interface ReportViewPerson {
  viewId: number;
  userId: string;
  name: string | null;
  email: string;
}

interface SynerlinkPerson {
  id: string;
  name: string | null;
  email: string;
}

interface Company {
  clave: string;
  nombre: string;
}

/** What is configured on the Nexo GSS server itself (code catalog and .env): read-only here. */
type ServerProblemStatus = 'unsupported' | 'unauthorized' | 'error';

interface ServerInfo {
  status: 'ok' | 'not_configured';
  views: ServerReportView[];
  users: ServerReportUser[];
  /** Nexo GSS servers that could not be read. */
  problems: { server: string; status: ServerProblemStatus }[];
}

interface ReportData {
  views: ReportView[];
  users: ReportUser[];
  people: ReportViewPerson[];
  companies: Company[];
  server?: ServerInfo;
}

const SERVER_HINT =
  brandText('Está en la configuración del servidor de Nexo GSS (código o archivo .env), no en SynerLink. Se ve aquí, pero para cambiarlo o desactivarlo hay que hacerlo en el servidor.');

const SERVER_PROBLEM: Record<ServerProblemStatus, string> = {
  unsupported: 'tiene una versión de Nexo GSS que todavía no informa sus vistas y usuarios propios; hay que actualizarlo',
  unauthorized: brandText('no reconoció la llave de SynerLink'),
  error: 'no respondió',
};

const NOT_CONFIGURED = brandText('SynerLink no tiene configurada la conexión con Nexo GSS, así que no puede mostrar las vistas y usuarios de los servidores.');

const serverChip = (servers: string[]) => (
  <span title={`${SERVER_HINT} Servidor: ${servers.join(', ')}.`}>
    <ToneChip tone='info' label={`En Nexo: ${servers.join(' y ')}`} />
  </span>
);

type Tab = 'vistas' | 'usuarios';

async function sendJson<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !json) throw new Error(json?.error || 'No se pudo completar la operación');
  return json;
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Full view body for the PATCH (the server requires every field). */
function viewBody(view: ReportView, active: boolean) {
  return { name: view.name, company: view.company, fields: view.fields, order: view.order, active };
}

export default function ReportViewsPanel() {
  const router = useRouter();
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('vistas');
  const [query, setQuery] = useState('');
  const [viewEditor, setViewEditor] = useState<{ view: ReportView | null } | null>(null);
  const [userEditor, setUserEditor] = useState<{ user: ReportUser | null } | null>(null);
  /** Central place: who can read a given view (assign report users from the view). */
  const [viewAccess, setViewAccess] = useState<ReportView | null>(null);
  const [reveal, setReveal] = useState<{ userName: string; password: string } | null>(null);
  const [confirm, setConfirm] = useState<
    | { kind: 'view-off'; view: ReportView }
    | { kind: 'user-off'; user: ReportUser }
    | { kind: 'password'; user: ReportUser }
    | null
  >(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API}/report-views`, { cache: 'no-store' });
      const body = (await res.json().catch(() => null)) as (ReportData & { error?: string }) | null;
      if (res.status === 401 || res.status === 403) setData(null);
      if (!res.ok || !body) throw new Error(body?.error || 'No se pudieron cargar las vistas');
      setData({ ...body, people: body.people ?? [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las vistas');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const companyName = useMemo(() => new Map((data?.companies ?? []).map((c) => [c.clave, c.nombre])), [data]);
  const viewsById = useMemo(() => new Map((data?.views ?? []).map((v) => [v.id, v])), [data]);

  const needle = normalize(query);
  const visibleViews = useMemo(
    () => (data?.views ?? []).filter((v) => !needle || normalize(`${v.name} ${v.company} ${companyName.get(v.company) ?? ''}`).includes(needle)),
    [data, needle, companyName]
  );
  const visibleUsers = useMemo(
    () => (data?.users ?? []).filter((u) => !needle || normalize(`${u.name} ${u.company} ${companyName.get(u.company) ?? ''}`).includes(needle)),
    [data, needle, companyName]
  );
  const visibleServerViews = useMemo(
    () =>
      (data?.server?.views ?? []).filter(
        (v) => !needle || normalize(`${v.name} ${v.companies.map((c) => `${c} ${companyName.get(c) ?? ''}`).join(' ')}`).includes(needle)
      ),
    [data, needle, companyName]
  );
  const visibleServerUsers = useMemo(
    () =>
      (data?.server?.users ?? []).filter(
        (u) => !needle || normalize(`${u.name} ${u.company} ${companyName.get(u.company) ?? ''} ${u.views.join(' ')}`).includes(needle)
      ),
    [data, needle, companyName]
  );

  const setViewActive = async (view: ReportView, active: boolean) => {
    setBusy(true);
    try {
      await sendJson(`${API}/report-views/${view.id}`, 'PATCH', viewBody(view, active));
      toast.success(active ? `${view.name}: activa` : `${view.name}: desactivada`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo cambiar la vista');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const setUserActive = async (user: ReportUser, active: boolean) => {
    setBusy(true);
    try {
      await sendJson(`${API}/report-users/${user.id}`, 'PATCH', { active });
      toast.success(active ? `${user.name}: activo` : `${user.name}: desactivado`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo cambiar el usuario');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const resetPassword = async (user: ReportUser) => {
    setBusy(true);
    try {
      const body = await sendJson<{ password: string }>(`${API}/report-users/${user.id}/password`, 'POST');
      setReveal({ userName: user.name, password: body.password });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo generar la contraseña');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const companyChip = (clave: string) => (
    <span className={s.chip} title={clave}>
      {companyName.get(clave) ?? clave}
    </span>
  );

  const renderView = (view: ReportView) => {
    const people = (data?.people ?? []).filter((p) => p.viewId === view.id);
    return (
      <div key={view.id} className={`${ps.listRow} ${s.clientRow}`} role='listitem'>
        <div className={s.rowMain}>
          <div className={s.rowTitleLine}>
            <span className={`${ps.rowTitle} ${s.mono}`}>{view.name}</span>
          </div>
          <div className={s.rowSubWrap}>
            {companyChip(view.company)}
            <span>
              {view.fields.length} {view.fields.length === 1 ? 'campo' : 'campos'}
            </span>
            <span title='Orden'>Orden: {view.order}</span>
            {people.length > 0 ? (
              people.map((p) => (
                <span key={p.userId} className={s.chip} title={p.email}>
                  {p.name || p.email}
                </span>
              ))
            ) : (
              <span className={`${s.chip} ${s.chipTone} ${toneClass('warning')}`}>
                <IconAlertTriangle size={12} />
                Sin personas
              </span>
            )}
          </div>
        </div>
        <div className={s.rowSide}>
          <span className={s.metric} title={brandText('Personas de SynerLink con esta vista')}>
            <IconUser size={14} />
            <span className={s.metricStrong}>{view.personCount ?? people.length}</span>
          </span>
          {view.active ? <ToneChip tone='ok' label='Activa' /> : <ToneChip tone='idle' label='Inactiva' />}
          <Menu position='bottom-end' withinPortal>
            <Menu.Target>
              <ActionIcon variant='subtle' color='gray' aria-label={`Acciones de ${view.name}`}>
                <IconDotsVertical size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconUsers size={16} />} onClick={() => setViewAccess(view)}>
                Quién puede verla
              </Menu.Item>
              <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setViewEditor({ view })}>
                Editar campos
              </Menu.Item>
              {view.active ? (
                <Menu.Item color='red' leftSection={<IconPlayerPause size={16} />} onClick={() => setConfirm({ kind: 'view-off', view })}>
                  Desactivar
                </Menu.Item>
              ) : (
                <Menu.Item leftSection={<IconPlayerPlay size={16} />} onClick={() => void setViewActive(view, true)}>
                  Activar
                </Menu.Item>
              )}
            </Menu.Dropdown>
          </Menu>
        </div>
      </div>
    );
  };

  const renderUser = (user: ReportUser) => {
    const names = user.viewIds.map((id) => viewsById.get(id)).filter((v): v is ReportView => Boolean(v));
    const live = names.filter((v) => v.active);
    return (
      <div key={user.id} className={`${ps.listRow} ${s.clientRow}`} role='listitem'>
        <div className={s.rowMain}>
          <div className={s.rowTitleLine}>
            <span className={`${ps.rowTitle} ${s.mono}`}>{user.name}</span>
          </div>
          <div className={s.rowSubWrap}>
            {companyChip(user.company)}
            {names.length === 0 ? (
              <span className={`${s.chip} ${s.chipTone} ${toneClass('warning')}`}>
                <IconAlertTriangle size={12} />
                Sin vistas
              </span>
            ) : (
              names.map((v) => (
                <span key={v.id} className={s.chip} title={v.active ? v.name : `${v.name} (inactiva)`} style={v.active ? undefined : { opacity: 0.6 }}>
                  {v.name}
                </span>
              ))
            )}
          </div>
        </div>
        <div className={s.rowSide}>
          {user.active && live.length === 0 && (
            <span title='Sin vistas activas, Nexo GSS no lo deja entrar'>
              <ToneChip tone='warning' label='No entra' />
            </span>
          )}
          {user.active ? <ToneChip tone='ok' label='Activo' /> : <ToneChip tone='idle' label='Inactivo' />}
          <Menu position='bottom-end' withinPortal>
            <Menu.Target>
              <ActionIcon variant='subtle' color='gray' aria-label={`Acciones de ${user.name}`}>
                <IconDotsVertical size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconTable size={16} />} onClick={() => setUserEditor({ user })}>
                Cambiar vistas
              </Menu.Item>
              <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setConfirm({ kind: 'password', user })}>
                Nueva contraseña
              </Menu.Item>
              {user.active ? (
                <Menu.Item color='red' leftSection={<IconPlayerPause size={16} />} onClick={() => setConfirm({ kind: 'user-off', user })}>
                  Desactivar
                </Menu.Item>
              ) : (
                <Menu.Item leftSection={<IconPlayerPlay size={16} />} onClick={() => void setUserActive(user, true)}>
                  Activar
                </Menu.Item>
              )}
            </Menu.Dropdown>
          </Menu>
        </div>
      </div>
    );
  };

  /** Users (server ones and SynerLink ones) that can read a server view. */
  const serverViewUsers = (name: string) =>
    (data?.server?.users ?? []).filter((u) => u.views.includes(name)).length +
    (data?.users ?? []).filter((u) => u.active && u.viewIds.some((id) => viewsById.get(id)?.name === name)).length;

  const renderServerView = (view: ServerReportView) => (
    <div key={`server-${view.name}`} className={`${ps.listRow} ${s.clientRow}`} role='listitem'>
      <div className={s.rowMain}>
        <div className={s.rowTitleLine}>
          <span className={`${ps.rowTitle} ${s.mono}`}>{view.name}</span>
        </div>
        <div className={s.rowSubWrap}>
          {view.companies.map((c) => (
            <span key={c}>{companyChip(c)}</span>
          ))}
          <span title={view.fields.join(', ')}>
            {view.fields.length} {view.fields.length === 1 ? 'campo' : 'campos'}
          </span>
          <span title='Orden'>Orden: {view.order}</span>
        </div>
      </div>
      <div className={s.rowSide}>
        <span className={s.metric} title='Usuarios que pueden leer esta vista'>
          <IconUser size={14} />
          <span className={s.metricStrong}>{serverViewUsers(view.name)}</span>
        </span>
        {serverChip(view.servers)}
        <ToneChip tone='ok' label='Activa' />
      </div>
    </div>
  );

  const renderServerUser = (user: ServerReportUser) => (
    <div key={`server-${user.name}`} className={`${ps.listRow} ${s.clientRow}`} role='listitem'>
      <div className={s.rowMain}>
        <div className={s.rowTitleLine}>
          <span className={`${ps.rowTitle} ${s.mono}`}>{user.name}</span>
        </div>
        <div className={s.rowSubWrap}>
          {companyChip(user.company)}
          {user.views.map((v) => (
            <span key={v} className={s.chip}>
              {v}
            </span>
          ))}
        </div>
      </div>
      <div className={s.rowSide}>
        {serverChip(user.servers)}
        <ToneChip tone='ok' label='Activo' />
      </div>
    </div>
  );

  const serverViewCount = data?.server?.views.length ?? 0;
  const serverUserCount = data?.server?.users.length ?? 0;
  const list = tab === 'vistas' ? [...visibleServerViews, ...visibleViews] : [...visibleServerUsers, ...visibleUsers];
  const total = tab === 'vistas' ? (data?.views.length ?? 0) + serverViewCount : (data?.users.length ?? 0) + serverUserCount;
  const serverProblems: string[] = !data?.server
    ? []
    : data.server.status === 'not_configured'
      ? [NOT_CONFIGURED]
      : data.server.problems.map((p) => `${p.server}: ${SERVER_PROBLEM[p.status]}.`);
  const serverProblem = serverProblems.length > 0;

  return (
    <div className={`${ps.root} ${s.root}`}>
      <header className={s.pageHeader}>
        <div style={{ minWidth: 0, flex: '1 1 280px' }}>
          <span className={ps.eyebrow}>
            <IconTable size={14} />
            Nexo GSS
          </span>
          <h2 className={s.pageTitle}>Vistas y reportes</h2>
          <p className={s.pageSub}>
            Configure cada vista de SAP y, desde la misma vista, a quién le da acceso (usuarios de reportes para Power Automate / Nexo GSS).
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={() => router.push(API_SAP_LIST_PATH)} className={s.press}>
            Volver
          </Button>
          {tab === 'vistas' ? (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setViewEditor({ view: null })} disabled={!data} className={s.press}>
              Agregar vista
            </Button>
          ) : (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setUserEditor({ user: null })} disabled={!data} className={s.press}>
              Crear usuario
            </Button>
          )}
        </div>
      </header>

      <Text size='sm' c='dimmed' mb='md'>
        Lo más simple: en <strong>{'Vistas'}</strong> abra la vista → <strong>Quién puede verla</strong> → elija cualquier persona de {brandName()} y arrástrela a «Con permiso». Esa vista queda disponible como origen en <strong>Mis tableros</strong> para esas personas.
      </Text>

      {error && (
        <Alert icon={<IconAlertCircle size={16} />} title='No se pudo cargar' color='red' mb='md' radius='md'>
          {error}
          <Button size='xs' variant='light' color='red' mt='xs' leftSection={<IconRefresh size={14} />} onClick={() => void load()}>
            Reintentar
          </Button>
        </Alert>
      )}

      {loading && !data ? (
        <div className={s.stackSm}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={64} radius={14} />
          ))}
        </div>
      ) : data ? (
        <>
          <div className={s.toolbar}>
            <div className={s.filterRow} role='tablist' aria-label='Vistas o usuarios'>
              {(
                [
                  { value: 'vistas', label: 'Vistas', count: data.views.length + serverViewCount },
                  { value: 'usuarios', label: 'Usuarios de reportes', count: data.users.length + serverUserCount },
                ] as const
              ).map((f) => (
                <button
                  key={f.value}
                  type='button'
                  role='tab'
                  aria-selected={tab === f.value}
                  className={`${s.filterChip} ${s.press} ${tab === f.value ? s.filterChipActive : ''}`}
                  onClick={() => setTab(f.value)}
                >
                  {f.label}
                  <span className={s.filterCount}>{f.count}</span>
                </button>
              ))}
            </div>
            <TextInput
              className={s.searchInToolbar}
              placeholder='Buscar…'
              aria-label='Buscar por nombre o empresa'
              leftSection={<IconSearch size={16} />}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              radius='xl'
              rightSection={
                query ? (
                  <button type='button' className={s.linkAction} onClick={() => setQuery('')} aria-label='Limpiar búsqueda'>
                    <IconX size={14} />
                  </button>
                ) : null
              }
            />
          </div>

          {list.length === 0 ? (
            <div className={`${ps.list} ${s.emptyCard}`}>
              <IconTable size={28} stroke={1.4} className={s.emptyIcon} />
              <div className={s.emptyTitle}>
                {needle ? `Nada coincide con ${query.trim()}` : total === 0 && tab === 'vistas' ? 'Aún no hay vistas' : total === 0 ? 'Aún no hay usuarios de reportes' : 'Sin resultados'}
              </div>
              <p className={s.emptyHint}>
                {tab === 'vistas'
                  ? 'Agregue una vista de SAP (termina en B1SLQuery) y elija sus campos.'
                  : 'Cree un usuario para Power Automate y elija qué vistas puede leer.'}
              </p>
            </div>
          ) : (
            <div className={`${ps.list} ${s.listCard}`} role='list' aria-label={tab === 'vistas' ? 'Vistas' : 'Usuarios de reportes'}>
              {tab === 'vistas'
                ? [...visibleServerViews.map(renderServerView), ...visibleViews.map(renderView)]
                : [...visibleServerUsers.map(renderServerUser), ...visibleUsers.map(renderUser)]}
            </div>
          )}

          {serverProblem && (
            <Alert icon={<IconAlertTriangle size={16} />} title='La lista puede estar incompleta' color='yellow' mt='md' radius='md'>
              Faltan las vistas y usuarios configurados en estos servidores de Nexo GSS:
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {serverProblems.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </Alert>
          )}
          {!serverProblem && (serverViewCount > 0 || serverUserCount > 0) && (
            <Text size='xs' c='dimmed' mt='sm'>
              Las marcadas «En Nexo: …» están en la configuración del propio servidor (código o archivo .env): se ven aquí, pero
              no se pueden editar ni desactivar desde {brandName()}.
            </Text>
          )}
        </>
      ) : null}

      {data && viewEditor && (
        <ViewEditor
          view={viewEditor.view}
          companies={data.companies}
          onClose={() => setViewEditor(null)}
          onSaved={() => {
            setViewEditor(null);
            void load();
          }}
        />
      )}

      {data && userEditor && (
        <UserEditor
          user={userEditor.user}
          companies={data.companies}
          views={data.views}
          onClose={() => setUserEditor(null)}
          onSaved={(created) => {
            setUserEditor(null);
            if (created) setReveal(created);
            void load();
          }}
        />
      )}

      {data && viewAccess && (
        <ViewAccessEditor
          view={viewAccess}
          assigned={(data.people ?? []).filter((p) => p.viewId === viewAccess.id)}
          onClose={() => setViewAccess(null)}
          onSaved={() => {
            setViewAccess(null);
            void load();
          }}
        />
      )}

      <PasswordReveal reveal={reveal} onClose={() => setReveal(null)} />

      <ActionSheet
        opened={confirm !== null}
        title={
          confirm?.kind === 'view-off'
            ? `¿Desactivar ${confirm.view.name}?`
            : confirm?.kind === 'user-off'
              ? `¿Desactivar ${confirm.user.name}?`
              : `¿Nueva contraseña para ${confirm?.user.name ?? ''}?`
        }
        message={
          confirm?.kind === 'view-off'
            ? 'Nexo GSS deja de publicarla y ningún usuario la podrá leer. Puede activarla de nuevo.'
            : confirm?.kind === 'user-off'
              ? 'Nexo GSS cierra sus sesiones en menos de 1 minuto. Puede activarlo de nuevo.'
              : 'La contraseña actual deja de servir en menos de 1 minuto. Habrá que cambiarla en Power Automate.'
        }
        confirmLabel={confirm?.kind === 'password' ? 'Generar contraseña' : 'Desactivar'}
        confirmIcon={confirm?.kind === 'password' ? <IconKey size={18} /> : <IconPlayerPause size={18} />}
        destructive={confirm?.kind !== 'password'}
        loading={busy}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === 'view-off') void setViewActive(confirm.view, false);
          else if (confirm.kind === 'user-off') void setUserActive(confirm.user, false);
          else void resetPassword(confirm.user);
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

/* ─────────────────────────────── View: add or edit ─────────────────────────────── */

function ViewEditor({
  view,
  companies,
  onClose,
  onSaved,
}: {
  view: ReportView | null;
  companies: Company[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(view?.name ?? '');
  const [company, setCompany] = useState<string | null>(view?.company ?? null);
  const [active, setActive] = useState(view?.active ?? true);
  // View columns. When editing, it starts with the chosen ones only («Leer columnas» brings the rest).
  const [columns, setColumns] = useState<ReportViewColumn[] | null>(
    view ? view.fields.map((f) => ({ name: f, type: '', allowed: true })) : null
  );
  const [columnsKey, setColumnsKey] = useState<string | null>(view ? `${view.name}|${view.company}` : null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(view?.fields ?? []));
  const [order, setOrder] = useState<ReportOrderItem[]>(() => (view ? splitReportOrder(view.order) ?? [] : []));
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');

  const trimmed = name.trim();
  const nameOk = isReportViewName(trimmed);
  const currentKey = `${trimmed}|${company ?? ''}`;
  const columnsFresh = columns !== null && columnsKey === currentKey;

  const readColumns = async () => {
    if (!nameOk || !company) return;
    setReading(true);
    setReadError(null);
    try {
      const params = new URLSearchParams({ view: trimmed, company });
      const res = await fetch(`${API}/report-views/columns?${params.toString()}`, { cache: 'no-store' });
      const body = (await res.json().catch(() => null)) as { columns?: ReportViewColumn[]; error?: string } | null;
      if (!res.ok || !body?.columns) throw new Error(body?.error || 'No se pudieron leer las columnas');
      const cols = body.columns;
      setColumns(cols);
      setColumnsKey(currentKey);
      const names = new Set(cols.filter((c) => c.allowed).map((c) => c.name));
      // Keep the chosen fields that are still in the view; if there were none, select them all.
      setSelected((prev) => {
        const kept = [...prev].filter((f) => names.has(f));
        return new Set(kept.length > 0 ? kept : [...names].slice(0, REPORT_LIMITS.maxFields));
      });
      setOrder((prev) => prev.filter((o) => names.has(o.field)));
    } catch (err) {
      setReadError(err instanceof Error ? err.message : 'No se pudieron leer las columnas');
    } finally {
      setReading(false);
    }
  };

  // Fields in view order.
  const fields = useMemo(() => (columns ?? []).filter((c) => selected.has(c.name)).map((c) => c.name), [columns, selected]);
  const orderValid = order.length > 0 && order.every((o) => fields.includes(o.field));
  const canSave =
    nameOk && Boolean(company) && fields.length > 0 && fields.length <= REPORT_LIMITS.maxFields && orderValid && columnsFresh;

  const toggle = (field: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(field);
      else next.delete(field);
      return next;
    });
    if (!on) setOrder((prev) => prev.filter((o) => o.field !== field));
  };

  const save = async () => {
    if (!canSave || !company) return;
    setSaving(true);
    try {
      const body = { name: trimmed, company, fields, order, active };
      if (view) await sendJson(`${API}/report-views/${view.id}`, 'PATCH', body);
      else await sendJson(`${API}/report-views`, 'POST', body);
      toast.success(view ? 'Vista guardada' : 'Vista agregada');
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la vista');
    } finally {
      setSaving(false);
    }
  };

  const needle = normalize(filter);
  const shown = (columns ?? []).filter((c) => !needle || normalize(c.name).includes(needle));
  const allowedNames = (columns ?? []).filter((c) => c.allowed).map((c) => c.name);
  const freeForOrder = fields.filter((f) => !order.some((o) => o.field === f));

  return (
    <Modal opened onClose={() => !saving && onClose()} title={view ? 'Editar vista' : 'Agregar vista'} size='lg' radius='lg' centered>
      <Stack gap='md'>
        <TextInput
          label='Nombre de la vista en SAP'
          description='Debe terminar en B1SLQuery. Ejemplo: OLP_InventarioB1SLQuery'
          placeholder='OLP_InventarioB1SLQuery'
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          error={trimmed && !nameOk ? 'Solo letras, números y _, y debe terminar en B1SLQuery' : undefined}
          classNames={{ input: s.mono }}
          data-autofocus
        />
        <Select
          label='Empresa'
          placeholder='Elija la empresa'
          data={companies.map((c) => ({ value: c.clave, label: c.nombre }))}
          value={company}
          onChange={setCompany}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true, zIndex: 500 }}
        />
        <Group gap='sm'>
          <Button variant='light' leftSection={<IconDownload size={16} />} onClick={() => void readColumns()} loading={reading} disabled={!nameOk || !company}>
            Leer columnas
          </Button>
          <Text size='xs' c='dimmed'>
            {columnsFresh && columns ? `${columns.length} columnas` : 'Lee las columnas en Nexo GSS para elegir los campos.'}
          </Text>
        </Group>
        {readError && (
          <Alert color='red' icon={<IconAlertCircle size={16} />} radius='md'>
            {readError}
          </Alert>
        )}
        {columns && !columnsFresh && (
          <Alert color='yellow' icon={<IconAlertTriangle size={16} />} radius='md'>
            Cambió el nombre o la empresa. Lea las columnas de nuevo antes de guardar.
          </Alert>
        )}

        {columns && (
          <div>
            <Group justify='space-between' mb={6}>
              <Text size='sm' fw={600}>
                {`Campos (${fields.length} de ${columns.length})`}
              </Text>
              <Group gap={6}>
                <Button size='compact-xs' variant='subtle' onClick={() => setSelected(new Set(allowedNames.slice(0, REPORT_LIMITS.maxFields)))}>
                  Marcar todos
                </Button>
                <Button
                  size='compact-xs'
                  variant='subtle'
                  color='gray'
                  onClick={() => {
                    setSelected(new Set());
                    setOrder([]);
                  }}
                >
                  Quitar todos
                </Button>
              </Group>
            </Group>
            {columns.length > 12 && (
              <TextInput
                size='xs'
                mb={6}
                placeholder='Buscar campo…'
                leftSection={<IconSearch size={14} />}
                value={filter}
                onChange={(e) => setFilter(e.currentTarget.value)}
              />
            )}
            <div className={s.scrollList} style={{ maxHeight: 260, overflowY: 'auto', padding: 4 }}>
              <Stack gap={6}>
                {shown.map((c) => (
                  <Checkbox
                    key={c.name}
                    label={
                      <span>
                        <span className={s.mono}>{c.name}</span>
                        {c.type ? <Text span size='xs' c='dimmed'>{` · ${c.type}`}</Text> : null}
                        {!c.allowed ? <Text span size='xs' c='red'>{' · nombre no permitido'}</Text> : null}
                      </span>
                    }
                    checked={selected.has(c.name)}
                    disabled={!c.allowed}
                    onChange={(e) => toggle(c.name, e.currentTarget.checked)}
                  />
                ))}
              </Stack>
            </div>
            {fields.length > REPORT_LIMITS.maxFields && (
              <Text size='xs' c='red' mt={4}>
                Máximo {REPORT_LIMITS.maxFields} campos.
              </Text>
            )}
          </div>
        )}

        {columns && (
          <div>
            <Text size='sm' fw={600} mb={2}>
              Orden
            </Text>
            <Text size='xs' c='dimmed' mb={6}>
              De 1 a 5 campos elegidos. El primero manda.
            </Text>
            <Stack gap={6}>
              {order.map((o, i) => (
                <Group key={`${o.field}-${i}`} gap='xs' wrap='nowrap'>
                  <Select
                    size='xs'
                    style={{ flex: 1 }}
                    data={[o.field, ...freeForOrder]}
                    value={o.field}
                    onChange={(value) => value && setOrder((prev) => prev.map((x, j) => (j === i ? { ...x, field: value } : x)))}
                    allowDeselect={false}
                    aria-label={`Campo de orden ${i + 1}`}
                    comboboxProps={{ withinPortal: true, zIndex: 500 }}
                  />
                  <SegmentedControl
                    size='xs'
                    data={[
                      { value: 'asc', label: 'Ascendente' },
                      { value: 'desc', label: 'Descendente' },
                    ]}
                    value={o.desc ? 'desc' : 'asc'}
                    onChange={(value) => setOrder((prev) => prev.map((x, j) => (j === i ? { ...x, desc: value === 'desc' } : x)))}
                  />
                  <ActionIcon variant='subtle' color='gray' aria-label='Quitar del orden' onClick={() => setOrder((prev) => prev.filter((_, j) => j !== i))}>
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              ))}
              {order.length < REPORT_LIMITS.maxOrderFields && freeForOrder.length > 0 && (
                <Button
                  size='xs'
                  variant='subtle'
                  leftSection={<IconPlus size={14} />}
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => setOrder((prev) => [...prev, { field: freeForOrder[0], desc: false }])}
                >
                  Agregar campo de orden
                </Button>
              )}
            </Stack>
          </div>
        )}

        {view && (
          <Switch
            label='Vista activa'
            description='Si la desactiva, Nexo GSS deja de publicarla.'
            checked={active}
            onChange={(e) => setActive(e.currentTarget.checked)}
          />
        )}

        <Group justify='flex-end' gap='sm'>
          <Button variant='default' onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={saving} disabled={!canSave}>
            {view ? 'Guardar' : 'Agregar vista'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/* ─────────────────────────────── User: create or change views ─────────────────────────────── */

function UserEditor({
  user,
  companies,
  views,
  onClose,
  onSaved,
}: {
  user: ReportUser | null;
  companies: Company[];
  views: ReportView[];
  onClose: () => void;
  onSaved: (created: { userName: string; password: string } | null) => void;
}) {
  const [name, setName] = useState(user?.name ?? '');
  const [company, setCompany] = useState<string | null>(user?.company ?? null);
  const [viewIds, setViewIds] = useState<number[]>(user?.viewIds ?? []);
  const [saving, setSaving] = useState(false);

  const trimmed = name.trim();
  const nameOk = isReportUserName(trimmed);
  // Only views of the same company: active ones, plus the inactive ones the user already has.
  const options = views.filter((v) => v.company === company && (v.active || viewIds.includes(v.id)));
  const canSave = Boolean(company) && (user !== null || nameOk);

  const save = async () => {
    if (!canSave || !company) return;
    setSaving(true);
    try {
      if (user) {
        await sendJson(`${API}/report-users/${user.id}`, 'PATCH', { viewIds });
        toast.success('Vistas guardadas');
        onSaved(null);
      } else {
        const body = await sendJson<{ password: string }>(`${API}/report-users`, 'POST', { name: trimmed, company, viewIds });
        onSaved({ userName: trimmed, password: body.password });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el usuario');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened
      onClose={() => !saving && onClose()}
      title={user ? `Vistas de ${user.name}` : 'Crear usuario de reportes'}
      size='md'
      radius='lg'
      centered
    >
      <Stack gap='md'>
        {!user && (
          <>
            <TextInput
              label='Usuario'
              description='Con este nombre entra Power Automate (Login como en el Service Layer).'
              placeholder='reporte-inventario-olp'
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              error={trimmed && !nameOk ? 'De 3 a 50 caracteres: letras, números, punto, guion o _' : undefined}
              classNames={{ input: s.mono }}
              data-autofocus
            />
            <Select
              label='Empresa'
              placeholder='Elija la empresa'
              data={companies.map((c) => ({ value: c.clave, label: c.nombre }))}
              value={company}
              onChange={(value) => {
                setCompany(value);
                setViewIds([]);
              }}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true, zIndex: 500 }}
            />
          </>
        )}
        <div>
          <Text size='sm' fw={600} mb={6}>
            Vistas que puede leer
          </Text>
          {!company ? (
            <Text size='sm' c='dimmed'>
              Primero elija la empresa.
            </Text>
          ) : options.length === 0 ? (
            <Text size='sm' c='dimmed'>
              No hay vistas activas de esta empresa. Agregue una en la pestaña Vistas.
            </Text>
          ) : (
            <Stack gap={6}>
              {options.map((v) => (
                <Checkbox
                  key={v.id}
                  label={
                    <span>
                      <span className={s.mono}>{v.name}</span>
                      {!v.active ? <Text span size='xs' c='dimmed'>{' · inactiva'}</Text> : null}
                    </span>
                  }
                  checked={viewIds.includes(v.id)}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setViewIds((prev) => (on ? [...prev, v.id] : prev.filter((id) => id !== v.id)));
                  }}
                />
              ))}
            </Stack>
          )}
          {company && viewIds.length === 0 && (
            <Text size='xs' c='orange' mt={6}>
              Sin vistas, Nexo GSS no deja entrar a este usuario.
            </Text>
          )}
        </div>
        <Group justify='flex-end' gap='sm'>
          <Button variant='default' onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={saving} disabled={!canSave}>
            {user ? 'Guardar' : 'Crear usuario'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/* ─────────────────────────────── View access: who can read this view ─────────────────────────────── */

function personLabel(p: { name: string | null; email: string }): string {
  return (p.name && p.name.trim()) || p.email;
}

function ViewAccessEditor({
  view,
  assigned,
  onClose,
  onSaved,
}: {
  view: ReportView;
  assigned: ReportViewPerson[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<Map<string, SynerlinkPerson>>(
    () => new Map(assigned.map((p) => [p.userId, { id: p.userId, name: p.name, email: p.email }]))
  );
  const [directory, setDirectory] = useState<SynerlinkPerson[]>([]);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<'available' | 'granted' | null>(null);

  useEffect(() => {
    let cancelled = false;
    const q = peopleQuery.trim();
    if (q.length === 1) return;
    const timer = setTimeout(() => {
      setLoadingPeople(true);
      const url = `${API}/subjects/synerlink-users?q=${encodeURIComponent(q)}`;
      fetch(url, { cache: 'no-store' })
        .then(async (res) => {
          const body = (await res.json().catch(() => null)) as { items?: SynerlinkPerson[]; error?: string } | null;
          if (!res.ok || !body) throw new Error(body?.error || 'No se pudieron cargar las personas');
          if (!cancelled) setDirectory(body.items ?? []);
        })
        .catch((err) => {
          if (!cancelled) {
            setDirectory([]);
            toast.error(err instanceof Error ? err.message : 'No se pudieron cargar las personas');
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingPeople(false);
        });
    }, q ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [peopleQuery]);

  const byId = useMemo(() => {
    const map = new Map<string, SynerlinkPerson>();
    for (const p of directory) map.set(p.id, p);
    for (const p of selected.values()) map.set(p.id, p);
    return map;
  }, [directory, selected]);

  const granted = [...selected.values()].sort((a, b) => personLabel(a).localeCompare(personLabel(b), 'es'));
  const available = directory
    .filter((p) => !selected.has(p.id))
    .sort((a, b) => personLabel(a).localeCompare(personLabel(b), 'es'));

  const setAccess = (person: SynerlinkPerson, on: boolean) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(person.id, person);
      else next.delete(person.id);
      return next;
    });
  };

  const onDragStart = (e: DragEvent, userId: string) => {
    e.dataTransfer.setData('text/plain', userId);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(userId);
  };

  const onDragEnd = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const dropOn = (zone: 'available' | 'granted', e: DragEvent) => {
    e.preventDefault();
    const userId = e.dataTransfer.getData('text/plain');
    const person = byId.get(userId);
    if (!person) {
      onDragEnd();
      return;
    }
    setAccess(person, zone === 'granted');
    onDragEnd();
  };

  const save = async () => {
    const userIds = [...selected.keys()];
    setSaving(true);
    try {
      const body = await sendJson<{ ok: true; count: number; people: ReportViewPerson[] }>(
        `${API}/report-views/${view.id}/people`,
        'PUT',
        { userIds }
      );
      if (body.count !== userIds.length) {
        toast.error('El servidor no guardó todas las personas. Intente de nuevo.');
        return;
      }
      toast.success(
        body.count === 0
          ? 'Sin personas en esta vista'
          : body.count === 1
            ? '1 persona guardada en la vista'
            : `${body.count} personas guardadas en la vista`
      );
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el acceso');
    } finally {
      setSaving(false);
    }
  };

  const renderPerson = (p: SynerlinkPerson, zone: 'available' | 'granted') => (
    <div
      key={p.id}
      className={`${s.accessPerson} ${draggingId === p.id ? s.accessPersonDragging : ''} ${s.press}`}
      draggable
      onDragStart={(e) => onDragStart(e, p.id)}
      onDragEnd={onDragEnd}
      title={zone === 'available' ? 'Arrastre a «Con permiso»' : brandText('Arrastre a «Personas de SynerLink» para quitar')}
    >
      <IconGripVertical size={16} aria-hidden style={{ color: 'var(--pn-muted, var(--mantine-color-dimmed))' }} />
      <div className={s.accessPersonName}>
        <Text size='sm' fw={600} lineClamp={1}>
          {personLabel(p)}
        </Text>
        {p.name ? (
          <Text size='xs' c='dimmed' lineClamp={1}>
            {p.email}
          </Text>
        ) : null}
      </div>
      <ActionIcon
        variant='subtle'
        color={zone === 'available' ? 'blue' : 'gray'}
        size='sm'
        aria-label={zone === 'available' ? `Dar permiso a ${personLabel(p)}` : `Quitar permiso a ${personLabel(p)}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setAccess(p, zone === 'available');
        }}
      >
        {zone === 'available' ? <IconPlus size={14} /> : <IconX size={14} />}
      </ActionIcon>
    </div>
  );

  return (
    <Modal
      opened
      onClose={() => !saving && onClose()}
      title={`Quién puede ver ${view.name}`}
      size='lg'
      radius='lg'
      centered
    >
      <Stack gap='md'>
        <Text size='sm' c='dimmed'>
          Listado de cualquier persona activa con cuenta en {brandName()}. Arrástrela a <strong>Con permiso</strong> (o
          pulse +). Use la búsqueda si no aparece de primeras.
        </Text>

        <TextInput
          placeholder='Filtrar por nombre o correo…'
          value={peopleQuery}
          onChange={(e) => setPeopleQuery(e.currentTarget.value)}
          leftSection={<IconSearch size={16} />}
          aria-label={brandText('Filtrar persona de SynerLink')}
        />

        <div className={s.accessBoard}>
          <div
            className={`${s.accessColumn} ${dropTarget === 'available' ? s.accessColumnDrop : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropTarget !== 'available') setDropTarget('available');
            }}
            onDragLeave={() => setDropTarget((t) => (t === 'available' ? null : t))}
            onDrop={(e) => dropOn('available', e)}
          >
            <div className={s.accessColumnHead}>
              <span>Personas de {brandName()}</span>
              <span>{loadingPeople ? '…' : available.length}</span>
            </div>
            <div className={s.accessColumnBody}>
              {loadingPeople && available.length === 0 ? (
                <div className={s.accessEmpty}>Cargando personas de {brandName()}…</div>
              ) : available.length === 0 ? (
                <div className={s.accessEmpty}>
                  {peopleQuery.trim().length === 1
                    ? 'Escriba al menos 2 letras para filtrar.'
                    : peopleQuery.trim()
                      ? 'Nadie coincide. Pruebe otro nombre o correo.'
                      : 'No hay más personas disponibles (todas ya tienen permiso), o aún no cargan.'}
                </div>
              ) : (
                available.map((p) => renderPerson(p, 'available'))
              )}
            </div>
          </div>

          <div
            className={`${s.accessColumn} ${dropTarget === 'granted' ? s.accessColumnDrop : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropTarget !== 'granted') setDropTarget('granted');
            }}
            onDragLeave={() => setDropTarget((t) => (t === 'granted' ? null : t))}
            onDrop={(e) => dropOn('granted', e)}
          >
            <div className={s.accessColumnHead}>
              <span>Con permiso</span>
              <span>{granted.length}</span>
            </div>
            <div className={s.accessColumnBody}>
              {granted.length === 0 ? (
                <div className={s.accessEmpty}>Arrastre aquí a quien deba ver esta vista en {brandName()}.</div>
              ) : (
                granted.map((p) => renderPerson(p, 'granted'))
              )}
            </div>
          </div>
        </div>

        <Group justify='flex-end' gap='sm'>
          <Button variant='default' onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={saving} leftSection={<IconUsers size={16} />}>
            {granted.length === 0 ? 'Guardar (sin personas)' : `Guardar acceso (${granted.length})`}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/* ─────────────────────────────── Password (shown once) ─────────────────────────────── */

function PasswordReveal({ reveal, onClose }: { reveal: { userName: string; password: string } | null; onClose: () => void }) {
  return (
    <Modal
      opened={reveal !== null}
      onClose={onClose}
      title={reveal ? `Contraseña de ${reveal.userName}` : ''}
      size='md'
      radius='lg'
      centered
      closeOnClickOutside={false}
      closeOnEscape={false}
    >
      {reveal && (
        <Stack gap='md'>
          <div className={`${s.newKey} ${toneClass('warning')}`} role='status'>
            <div className={s.newKeyTitle}>
              <IconAlertTriangle size={18} />
              Copie la contraseña ahora
            </div>
            <div className={s.rowHint}>
              Solo se muestra una vez. {brandName()} no la guarda: si se pierde, hay que generar otra. Nexo GSS la acepta en menos de 1 minuto.
            </div>
            <div className={s.newKeyValue}>{reveal.password}</div>
            <CopyButton value={reveal.password}>
              {({ copied, copy }) => (
                <Button
                  onClick={copy}
                  className={s.press}
                  color={copied ? 'green' : undefined}
                  leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  radius='xl'
                  style={{ justifySelf: 'start' }}
                >
                  {copied ? 'Copiada' : 'Copiar contraseña'}
                </Button>
              )}
            </CopyButton>
          </div>
          <Group justify='flex-end'>
            <Button variant='default' onClick={onClose}>
              Ya la copié
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
