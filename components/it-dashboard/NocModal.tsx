'use client';

import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconActivity,
  IconArrowsMaximize,
  IconMaximize,
  IconMinimize,
  IconMinus,
  IconAlertCircle,
  IconCertificate,
  IconDownload,
  IconPlus,
  IconRefresh,
  IconServer,
  IconTerminal2,
  IconEdit,
  IconDeviceFloppy,
  IconTrash,
  IconWorld,
} from '@tabler/icons-react';
import { NOC_KINDS, NOC_NOTES_MAX, nocKindLabel, worstStatus, type NocStatus } from '../../lib/it-dashboard/noc';
import type { NocTarget } from '../../lib/it-dashboard/nocDb';
import type { DiagnosticResult } from '../../lib/it-dashboard/nocChecks';
import { brandName } from '../../lib/brand/config';

const COLOR: Record<string, string> = { green: 'teal', yellow: 'yellow', red: 'red', unknown: 'gray' };
const LABEL: Record<string, string> = { green: 'Operativo', yellow: 'Advertencia', red: 'Caído', unknown: 'Sin revisar' };
const ICON = { ping: IconServer, http: IconWorld, cert: IconCertificate } as const;

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' }).format(new Date(iso));
}

type History = Array<{ status: string; latencyMs: number | null; detail: string; checkedAt: string }>;

function HistoryList({ companyId, targetId }: { companyId: number; targetId: number }) {
  const [rows, setRows] = useState<History | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/it-dashboard/noc?company=${companyId}&history=${targetId}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled) setRows((j.history ?? []) as History);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, targetId]);
  if (!rows) return <Skeleton height={80} />;
  if (!rows.length) return <Text size='xs' c='dimmed'>Sin historial todavía.</Text>;
  return (
    <ScrollArea.Autosize mah={240} type='auto'>
      <Table fz='xs' striped>
        <Table.Tbody>
          {rows.map((h, i) => (
            <Table.Tr key={i}>
              <Table.Td>{formatTime(h.checkedAt)}</Table.Td>
              <Table.Td>
                <Badge size='xs' color={COLOR[h.status] ?? 'gray'} variant='filled'>
                  {LABEL[h.status] ?? h.status}
                </Badge>
              </Table.Td>
              <Table.Td>{h.latencyMs != null ? `${h.latencyMs} ms` : ''}</Table.Td>
              <Table.Td>{h.detail}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </ScrollArea.Autosize>
  );
}

/**
 * «Servicios» window (NOC): monitored services of the selected company in
 * green / yellow / red, with last check, latency, 24 h availability and history.
 */
export default function NocModal({
  opened,
  onClose,
  companyId,
  companyName,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
}) {
  const [targets, setTargets] = useState<NocTarget[] | null>(null);
  /** Window size (2026-12-01): normal, maximized (full screen) or minimized (bar in the corner). */
  const [view, setView] = useState<'normal' | 'maximized' | 'minimized'>('normal');
  const minimized = view === 'minimized';
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<string>('ping');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [notes, setNotes] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => {
    if (!opened || companyId == null) return;
    let cancelled = false;
    setTargets(null);
    setError(null);
    setNotice(null);
    fetch(`/api/it-dashboard/noc?company=${companyId}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar el monitoreo.');
        if (!cancelled) setTargets((j.targets ?? []) as NocTarget[]);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [opened, companyId]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await fetch('/api/it-dashboard/noc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, ...body }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'No se pudo completar la acción.');
      setTargets((j.targets ?? []) as NocTarget[]);
      if (body.action === 'import') setNotice(`Se revisaron ${j.imported ?? 0} servicios registrados (los que ya existían no se duplican).`);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t: NocTarget) => {
    if (!window.confirm(`¿Dejar de monitorear «${t.name}»?`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/it-dashboard/noc?company=${companyId}&id=${t.id}`, { method: 'DELETE' });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setTargets((j.targets ?? []) as NocTarget[]);
    } finally {
      setBusy(false);
    }
  };

  const counts = (targets ?? []).reduce<Record<string, number>>((acc, t) => ({ ...acc, [t.status]: (acc[t.status] ?? 0) + 1 }), {});
  const overall = worstStatus((targets ?? []).map((t) => t.status as NocStatus));

  return (
    <Modal
      opened={opened}
      onClose={() => {
        setView('normal');
        onClose();
      }}
      size={minimized ? 380 : '90rem'}
      fullScreen={view === 'maximized'}
      radius={view === 'maximized' ? 0 : 'md'}
      centered={!minimized}
      withOverlay={!minimized}
      lockScroll={!minimized}
      trapFocus={!minimized}
      closeOnClickOutside={!minimized}
      styles={{
        title: { flex: 1, minWidth: 0 },
        // Minimized: a small bar in the bottom-right corner; the dashboard behind stays usable.
        inner: minimized ? { alignItems: 'flex-end', justifyContent: 'flex-end', padding: 16, pointerEvents: 'none' } : undefined,
        content: minimized ? { pointerEvents: 'auto', flex: '0 0 380px' } : undefined,
        body: minimized ? { display: 'none' } : undefined,
      }}
      title={
        <Group gap='sm' wrap='nowrap' justify='space-between'>
          <Group gap='sm' wrap='nowrap' style={{ minWidth: 0 }}>
            <ThemeIcon variant='light' radius='md' size='lg' color={COLOR[overall]}>
              <IconActivity size={20} />
            </ThemeIcon>
            <Stack gap={0} style={{ minWidth: 0 }}>
              <Text fw={700} truncate>
                Servicios · monitoreo
              </Text>
              <Text size='xs' c='dimmed' truncate>
                {minimized && targets
                  ? `${companyName} · ${counts.red ?? 0} caído · ${counts.yellow ?? 0} advertencia`
                  : companyName}
              </Text>
            </Stack>
          </Group>
          <Group gap={4} wrap='nowrap'>
            <Tooltip label={minimized ? 'Restaurar' : 'Minimizar'} withArrow zIndex={600}>
              <ActionIcon
                variant='subtle'
                color='gray'
                aria-label={minimized ? 'Restaurar' : 'Minimizar'}
                onClick={() => setView(minimized ? 'normal' : 'minimized')}
              >
                {minimized ? <IconArrowsMaximize size={18} /> : <IconMinus size={18} />}
              </ActionIcon>
            </Tooltip>
            <Tooltip label={view === 'maximized' ? 'Restaurar tamaño' : 'Maximizar'} withArrow zIndex={600}>
              <ActionIcon
                variant='subtle'
                color='gray'
                aria-label={view === 'maximized' ? 'Restaurar tamaño' : 'Maximizar'}
                onClick={() => setView(view === 'maximized' ? 'normal' : 'maximized')}
              >
                {view === 'maximized' ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      }
    >
      {companyId == null ? (
        <Alert color='blue' variant='light' icon={<IconAlertCircle size={18} />}>
          Elija una empresa en el panel de la izquierda para ver sus servicios.
        </Alert>
      ) : (
        <Stack gap='sm'>
          {error ? (
            <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' withCloseButton onClose={() => setError(null)}>
              {error}
            </Alert>
          ) : null}
          {notice ? (
            <Alert color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          ) : null}

          <Group justify='space-between' wrap='wrap'>
            <Group gap='xs'>
              {(['green', 'yellow', 'red', 'unknown'] as const).map((s) => (
                <Badge key={s} size='lg' variant='light' color={COLOR[s]}>
                  {`${counts[s] ?? 0} ${LABEL[s].toLowerCase()}`}
                </Badge>
              ))}
            </Group>
            <Group gap='xs'>
              <Button size='xs' variant='light' leftSection={<IconDownload size={14} />} loading={busy} onClick={() => void post({ action: 'import' })}>
                Traer lo registrado
              </Button>
              <Button size='xs' variant='light' leftSection={<IconPlus size={14} />} onClick={() => setAdding((v) => !v)}>
                Agregar servicio
              </Button>
              <Button size='xs' leftSection={<IconRefresh size={14} />} loading={busy} onClick={() => void post({ action: 'check' })}>
                Revisar ahora
              </Button>
            </Group>
          </Group>

          {adding ? (
            <Paper withBorder radius='md' p='sm'>
              <Group align='flex-end' gap='xs' wrap='wrap'>
                <Select
                  size='xs'
                  label='Tipo'
                  data={NOC_KINDS.map((k) => ({ value: k.value, label: k.label }))}
                  value={kind}
                  onChange={(v) => setKind(v ?? 'ping')}
                  allowDeselect={false}
                  w={240}
                  comboboxProps={{ zIndex: 500, withinPortal: true }}
                />
                <TextInput size='xs' label='Nombre' placeholder='Servidor SAP, Página corporativa…' value={name} onChange={(e) => setName(e.currentTarget.value)} w={220} />
                <TextInput
                  size='xs'
                  label={kind === 'http' ? 'Dirección (URL)' : 'Equipo, dominio o IP'}
                  placeholder={kind === 'http' ? 'https://www.gsslatam.com' : kind === 'cert' ? 'gsslatam.com o gsslatam.com:9447' : '10.0.0.10'}
                  value={target}
                  onChange={(e) => setTarget(e.currentTarget.value)}
                  w={260}
                />
                <TextInput size='xs' type='date' label='Fecha de vencimiento' value={expiresOn} onChange={(e) => setExpiresOn(e.currentTarget.value)} w={160} />
                <TextInput
                  size='xs'
                  label='Observaciones'
                  placeholder='Ubicación, responsable, proveedor…'
                  value={notes}
                  maxLength={NOC_NOTES_MAX}
                  onChange={(e) => setNotes(e.currentTarget.value)}
                  style={{ flex: 1, minWidth: 220 }}
                />
                <Button
                  size='xs'
                  loading={busy}
                  disabled={!target.trim()}
                  onClick={async () => {
                    if (await post({ action: 'add', kind, name, target, notes, expiresOn })) {
                      setName('');
                      setTarget('');
                      setNotes('');
                      setExpiresOn('');
                      setAdding(false);
                    }
                  }}
                >
                  Agregar y revisar
                </Button>
              </Group>
            </Paper>
          ) : null}

          {!targets ? (
            error ? null : <Skeleton height={200} />
          ) : targets.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='lg'>
              Esta empresa aún no tiene servicios monitoreados. Use «Traer lo registrado» para tomar los servidores, IP de internet y certificados ya registrados, o «Agregar servicio».
            </Text>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3, xl: 4 }} spacing='sm'>
              {targets.map((t) => {
                const Icon = ICON[t.kind] ?? IconServer;
                const color = COLOR[t.status] ?? 'gray';
                return (
                  <UnstyledButton key={t.id} onClick={() => setOpenId(t.id)}>
                        <Card
                          withBorder
                          radius='md'
                          padding='sm'
                          style={{
                            borderLeft: `6px solid var(--mantine-color-${color}-6)`,
                            background: `color-mix(in srgb, var(--mantine-color-${color}-5) 8%, var(--mantine-color-body))`,
                          }}
                        >
                          <Group justify='space-between' wrap='nowrap' gap='xs'>
                            <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
                              <Icon size={20} color={`var(--mantine-color-${color}-7)`} />
                              <Text size='sm' fw={600} lineClamp={1}>
                                {t.name}
                              </Text>
                            </Group>
                            <Badge size='sm' color={color} variant='filled'>
                              {LABEL[t.status] ?? t.status}
                            </Badge>
                          </Group>
                          <Text size='xs' c='dimmed' mt={4} lineClamp={1}>
                            {`${nocKindLabel(t.kind)} · ${t.target}`}
                          </Text>
                          <Text size='xs' mt={2} lineClamp={1}>
                            {t.detail}
                            {t.latencyMs != null ? ` · ${t.latencyMs} ms` : ''}
                          </Text>
                          {t.notes ? (
                            <Text size='xs' c='dimmed' fs='italic' mt={2} lineClamp={1}>
                              {t.notes}
                            </Text>
                          ) : null}
                          {t.caseId && t.status === 'red' ? (
                            <Badge size='xs' variant='light' color='red' mt={4}>
                              {`Caso de soporte #${t.caseId}`}
                            </Badge>
                          ) : null}
                          <Text size='10px' c='dimmed' mt={2}>
                            {`Última revisión ${formatTime(t.checkedAt)}${t.uptime24h != null ? ` · disponible ${t.uptime24h.toLocaleString('es-CO')} % en 24 h` : ''}`}
                          </Text>
                        </Card>
                  </UnstyledButton>
                );
              })}
            </SimpleGrid>
          )}
          <Text size='10px' c='dimmed'>
            Se revisa solo cada 5 minutos. Verde: responde en menos de 200 ms o el certificado vence en más de 30 días. Amarillo: responde lento o el certificado vence en 30 días o menos. Rojo: no responde o el certificado está vencido; se abre un caso de soporte «Validar Servicio Afectado» (uno por caída).
          </Text>
        </Stack>
      )}
      {companyId != null ? (
        <ServiceDetailModal
          companyId={companyId}
          target={(targets ?? []).find((x) => x.id === openId) ?? null}
          onClose={() => setOpenId(null)}
          onRemove={(t) => {
            setOpenId(null);
            void remove(t);
          }}
          onSaved={(list) => setTargets(list)}
        />
      ) : null}
    </Modal>
  );
}

/**
 * Small preview of one service (2026-12-01): data, history and «Validar
 * servicio», which runs ping + traceroute in a small console.
 */
function ServiceDetailModal({
  companyId,
  target,
  onClose,
  onRemove,
  onSaved,
}: {
  companyId: number;
  target: NocTarget | null;
  onClose: () => void;
  onRemove: (t: NocTarget) => void;
  onSaved: (targets: NocTarget[]) => void;
}) {
  const [running, setRunning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ kind: 'ping', name: '', target: '', notes: '', expiresOn: '' });

  const startEdit = () => {
    if (!target) return;
    setForm({ kind: target.kind, name: target.name, target: target.target, notes: target.notes, expiresOn: target.expiresOn });
    setError(null);
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/it-dashboard/noc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, action: 'update', id: target.id, ...form }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar el servicio.');
      onSaved((j.targets ?? []) as NocTarget[]);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showConsole, setShowConsole] = useState(false);
  const [withPorts, setWithPorts] = useState(true);

  useEffect(() => {
    setResult(null);
    setError(null);
    setShowConsole(false);
    setEditing(false);
  }, [target?.id]);

  const validate = async () => {
    if (!target) return;
    setShowConsole(true);
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      const r = await fetch('/api/it-dashboard/noc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, action: 'diagnose', id: target.id, ports: withPorts }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'No se pudo validar el servicio.');
      setResult(j.diagnostic as DiagnosticResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    } finally {
      setRunning(false);
    }
  };

  const color = COLOR[target?.status ?? 'unknown'] ?? 'gray';
  const host = target ? (target.kind === 'http' ? safeHost(target.target) : target.target.replace(/:\d+$/, '')) : '';

  return (
    <Modal
      opened={target != null}
      onClose={onClose}
      size={showConsole ? 'xl' : 'md'}
      radius='md'
      centered
      zIndex={450}
      title={
        <Group gap='xs' wrap='nowrap'>
          <Badge color={color} variant='filled'>
            {LABEL[target?.status ?? 'unknown']}
          </Badge>
          <Text fw={700}>{target?.name}</Text>
        </Group>
      }
    >
      {target ? (
        <Stack gap='sm'>
          <SimpleGrid cols={2} spacing='xs' verticalSpacing={6}>
            <Info label='Tipo' value={nocKindLabel(target.kind)} />
            <Info label='Dirección' value={target.target} />
            <Info label='Estado' value={`${target.detail}${target.latencyMs != null ? ` · ${target.latencyMs} ms` : ''}`} />
            <Info label='Última revisión' value={formatTime(target.checkedAt)} />
            <Info label='Disponible 24 h' value={target.uptime24h != null ? `${target.uptime24h.toLocaleString('es-CO')} %` : '—'} />
            <Info label='Origen' value={target.source === 'importado' ? 'Traído de lo registrado' : 'Agregado a mano'} />
            <Info label='Vencimiento registrado' value={target.expiresOn || 'Sin registrar'} />
            <Info label='Caso de soporte' value={target.caseId ? `#${target.caseId} (creado al quedar caído)` : 'Ninguno'} />
          </SimpleGrid>
          <Info label='Observaciones' value={target.notes || '—'} />

          {editing ? (
            <Paper withBorder radius='md' p='sm'>
              <Stack gap='xs'>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='xs'>
                  <Select
                    size='xs'
                    label='Tipo'
                    data={NOC_KINDS.map((k) => ({ value: k.value, label: k.label }))}
                    value={form.kind}
                    onChange={(v) => setForm({ ...form, kind: v ?? 'ping' })}
                    allowDeselect={false}
                    comboboxProps={{ zIndex: 600, withinPortal: true }}
                  />
                  <TextInput size='xs' label='Nombre' value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
                  <TextInput
                    size='xs'
                    label={form.kind === 'http' ? 'Dirección (URL)' : 'Equipo, dominio o IP'}
                    value={form.target}
                    onChange={(e) => setForm({ ...form, target: e.currentTarget.value })}
                    style={{ gridColumn: '1 / -1' }}
                  />
                  <TextInput
                    size='xs'
                    type='date'
                    label='Fecha de vencimiento'
                    description={
                      form.kind === 'cert'
                        ? 'El vencimiento se monitorea con esta fecha. Si la deja vacía, se usa la del certificado publicado. Actualícela al renovar.'
                        : 'Avisa en amarillo cuando falten 30 días o menos.'
                    }
                    value={form.expiresOn}
                    onChange={(e) => setForm({ ...form, expiresOn: e.currentTarget.value })}
                    style={{ gridColumn: '1 / -1' }}
                  />
                </SimpleGrid>
                <Textarea
                  size='xs'
                  label='Observaciones'
                  autosize
                  minRows={2}
                  maxRows={5}
                  maxLength={NOC_NOTES_MAX}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })}
                />
                <Group justify='flex-end' gap='xs'>
                  <Button size='xs' variant='subtle' color='gray' onClick={() => setEditing(false)}>
                    Cancelar
                  </Button>
                  <Button size='xs' leftSection={<IconDeviceFloppy size={14} />} loading={saving} disabled={!form.target.trim()} onClick={() => void saveEdit()}>
                    Guardar
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ) : null}
          {editing && error ? (
            <Text size='xs' c='red'>
              {error}
            </Text>
          ) : null}

          <Group justify='space-between'>
            <Group gap='xs'>
              <Button leftSection={<IconTerminal2 size={16} />} loading={running} disabled={editing} onClick={() => void validate()}>
                Validar servicio
              </Button>
              {!editing ? (
                <Button variant='light' leftSection={<IconEdit size={16} />} onClick={startEdit}>
                  Editar
                </Button>
              ) : null}
            </Group>
            <Button variant='subtle' color='red' size='xs' leftSection={<IconTrash size={14} />} onClick={() => onRemove(target)}>
              Dejar de monitorear
            </Button>
          </Group>
          <Checkbox
            size='xs'
            label='Validar también los puertos'
            description='Revisa los puertos registrados para esta dirección y los más comunes (web, correo, SQL, escritorio remoto, SAP).'
            checked={withPorts}
            disabled={running}
            onChange={(e) => setWithPorts(e.currentTarget.checked)}
          />

          {showConsole ? (
            <Stack gap={6}>
              <Paper
                radius='sm'
                p='sm'
                style={{ background: '#0f172a', color: '#e2e8f0', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12 }}
              >
                <ScrollArea.Autosize mah={320} type='auto'>
                  {running ? (
                    <>
                      <div style={{ color: '#38bdf8' }}>{`synerlink> ping ${host}`}</div>
                      <div style={{ color: '#38bdf8' }}>{`synerlink> tracert ${host}`}</div>
                      {withPorts ? <div style={{ color: '#38bdf8' }}>{`synerlink> puertos ${host}`}</div> : null}
                      <div style={{ color: '#94a3b8' }}>Ejecutando… puede tardar hasta un minuto.</div>
                    </>
                  ) : error ? (
                    <div style={{ color: '#f87171' }}>{error}</div>
                  ) : result ? (
                    result.steps.map((s, i) => (
                      <div key={i} style={{ marginBottom: 10 }}>
                        <div style={{ color: '#38bdf8' }}>{`synerlink> ${s.command}`}</div>
                        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{s.output}</pre>
                        <div style={{ color: s.ok ? '#4ade80' : '#f87171' }}>{`${s.ok ? '✔' : '✖'} ${s.summary}`}</div>
                      </div>
                    ))
                  ) : null}
                </ScrollArea.Autosize>
              </Paper>
              {result ? (
                <Alert color={result.ok ? 'teal' : 'red'} variant='light' icon={<IconAlertCircle size={18} />} title={result.ok ? 'Servicio correcto' : 'Algo está fallando'}>
                  {result.verdict}
                  <Text size='10px' c='dimmed' mt={4}>
                    {`Ejecutado desde el servidor de ${brandName()} · ${formatTime(result.ranAt)}`}
                  </Text>
                </Alert>
              ) : null}
            </Stack>
          ) : null}

          <Text size='sm' fw={600} mt='xs'>
            Historial
          </Text>
          <HistoryList companyId={companyId} targetId={target.id} />
        </Stack>
      ) : null}
    </Modal>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap={0} style={{ minWidth: 0 }}>
      <Text size='10px' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text size='sm' style={{ wordBreak: 'break-word' }}>
        {value}
      </Text>
    </Stack>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
