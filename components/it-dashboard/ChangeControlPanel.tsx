'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Paper,
  ScrollArea,
  Select,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconExternalLink,
  IconGitPullRequest,
  IconLink,
  IconLinkOff,
  IconPlus,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import {
  CHANGE_NOTE_LIMIT,
  newRequestHref,
  requestHref,
  requestStatusInfo,
  type ChangeRequestCandidate,
  type ChangeRequestLink,
  type ChangeTargetType,
} from '../../lib/it-dashboard/changeControl';
import { formatDate, text } from './assetFormat';

const requestLabel = (r: { requestId: number; consecutive: string | null }) =>
  r.consecutive ? `${r.consecutive} (#${r.requestId})` : `#${r.requestId}`;

/**
 * «Control de cambios» section: history of the SynerLink change control
 * requests linked to a software record or to a server / Fortinet asset, a
 * search to link an existing request and a button to create a new one.
 */
export default function ChangeControlPanel({
  targetType,
  targetId,
  companyId,
}: {
  targetType: ChangeTargetType;
  targetId: number;
  companyId: number | null;
}) {
  const [links, setLinks] = useState<ChangeRequestLink[] | null>(null);
  const [processes, setProcesses] = useState<Array<{ id: number; name: string }>>([]);
  const [processId, setProcessId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [candidates, setCandidates] = useState<ChangeRequestCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/api/it-dashboard/change-control?type=${targetType}&id=${targetId}`;

  useEffect(() => {
    let cancelled = false;
    setLinks(null);
    setError(null);
    setNotice(null);
    setLinking(false);
    fetch(base, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar el control de cambios.');
        if (cancelled) return;
        setLinks((json.links ?? []) as ChangeRequestLink[]);
        const procs = (json.processes ?? []) as Array<{ id: number; name: string }>;
        setProcesses(procs);
        setProcessId(procs.length === 1 ? String(procs[0].id) : null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  const runSearch = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}&search=${encodeURIComponent(search.trim())}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo buscar.');
      setCandidates((json.candidates ?? []) as ChangeRequestCandidate[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  }, [base, search]);

  const openLinking = () => {
    setLinking(true);
    setNotice(null);
    setSearch('');
    setNote('');
    setCandidates(null);
    void (async () => {
      setBusy(true);
      try {
        const res = await fetch(`${base}&search=`, { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (res.ok) setCandidates((json.candidates ?? []) as ChangeRequestCandidate[]);
      } finally {
        setBusy(false);
      }
    })();
  };

  const link = async (requestId: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/it-dashboard/change-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: targetType, id: targetId, requestId, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo vincular la solicitud.');
      setLinks((json.links ?? []) as ChangeRequestLink[]);
      setLinking(false);
      setNotice('Solicitud vinculada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (l: ChangeRequestLink) => {
    if (!window.confirm(`¿Quitar el vínculo con la solicitud ${requestLabel(l)}? La solicitud no se borra.`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}&link=${l.linkId}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo quitar el vínculo.');
      setLinks((json.links ?? []) as ChangeRequestLink[]);
      setNotice('Vínculo quitado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Group justify='space-between' wrap='wrap'>
          <Group gap='xs'>
            <ThemeIcon variant='light' size='sm' radius='md'>
              <IconGitPullRequest size={14} />
            </ThemeIcon>
            <Title order={6}>Control de cambios</Title>
            {links ? (
              <Text size='xs' c='dimmed'>
                {`${links.length} solicitud(es)`}
              </Text>
            ) : null}
          </Group>
          <Group gap='xs'>
            {processes.length > 1 ? (
              <Select
                size='xs'
                placeholder='Proceso'
                aria-label='Proceso de control de cambios'
                data={processes.map((p) => ({ value: String(p.id), label: p.name }))}
                value={processId}
                onChange={setProcessId}
                w={220}
                comboboxProps={{ zIndex: 600, withinPortal: true }}
              />
            ) : null}
            <Button
              size='xs'
              variant='light'
              component='a'
              href={newRequestHref(companyId, processId ? Number(processId) : null)}
              target='_blank'
              rel='noopener noreferrer'
              leftSection={<IconPlus size={14} />}
            >
              Nueva solicitud
            </Button>
            {!linking ? (
              <Button size='xs' leftSection={<IconLink size={14} />} onClick={openLinking} disabled={!links}>
                Vincular solicitud
              </Button>
            ) : null}
          </Group>
        </Group>

        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
            {error}
          </Alert>
        ) : null}
        {notice ? (
          <Alert icon={<IconCheck size={18} />} color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        ) : null}

        {linking ? (
          <Paper withBorder radius='md' p='sm' bg='var(--mantine-color-default-hover)'>
            <Stack gap='xs'>
              <Group gap='xs' align='flex-end' wrap='nowrap'>
                <TextInput
                  size='xs'
                  label='Buscar solicitud de control de cambios'
                  placeholder='Número, consecutivo o asunto'
                  leftSection={<IconSearch size={14} />}
                  value={search}
                  onChange={(e) => setSearch(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void runSearch();
                    }
                  }}
                  style={{ flex: 1 }}
                />
                <Button size='xs' variant='light' onClick={() => void runSearch()} loading={busy}>
                  Buscar
                </Button>
                <ActionIcon variant='subtle' color='gray' aria-label='Cerrar' onClick={() => setLinking(false)}>
                  <IconX size={16} />
                </ActionIcon>
              </Group>
              <TextInput
                size='xs'
                label='Nota (opcional)'
                placeholder='Actualización de versión, mantenimiento, renovación…'
                value={note}
                maxLength={CHANGE_NOTE_LIMIT}
                onChange={(e) => setNote(e.currentTarget.value)}
              />
              {candidates == null ? (
                <Skeleton height={60} />
              ) : candidates.length === 0 ? (
                <Text size='sm' c='dimmed'>
                  No se encontraron solicitudes de control de cambios sin vincular. Si es nueva, créela con «Nueva solicitud» y luego vincúlela aquí.
                </Text>
              ) : (
                <ScrollArea.Autosize mah={220} type='auto'>
                  <Table striped highlightOnHover fz='sm' miw={600}>
                    <Table.Tbody>
                      {candidates.map((c) => {
                        const st = requestStatusInfo(c.statusReq);
                        return (
                          <Table.Tr key={c.requestId}>
                            <Table.Td>{requestLabel(c)}</Table.Td>
                            <Table.Td>{text(c.subject)}</Table.Td>
                            <Table.Td>{text(c.company)}</Table.Td>
                            <Table.Td>
                              <Badge size='sm' variant='light' color={st.color}>
                                {st.label}
                              </Badge>
                            </Table.Td>
                            <Table.Td>{formatDate(c.createdAt)}</Table.Td>
                            <Table.Td>
                              <Button size='compact-xs' onClick={() => void link(c.requestId)} disabled={busy}>
                                Vincular
                              </Button>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
              )}
            </Stack>
          </Paper>
        ) : null}

        {!links ? (
          error ? null : <Skeleton height={70} />
        ) : links.length === 0 ? (
          <Text size='sm' c='dimmed'>
            Aún no hay solicitudes de control de cambios vinculadas.
          </Text>
        ) : (
          <ScrollArea.Autosize mah={280} type='auto'>
            <Table striped withTableBorder fz='sm' miw={720}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Solicitud</Table.Th>
                  <Table.Th>Asunto</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th>Creada</Table.Th>
                  <Table.Th>Nota</Table.Th>
                  <Table.Th>Vinculada por</Table.Th>
                  <Table.Th aria-label='Acciones' />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {links.map((l) => {
                  const st = requestStatusInfo(l.statusReq);
                  return (
                    <Table.Tr key={l.linkId}>
                      <Table.Td>
                        <Anchor href={requestHref(l.requestId)} target='_blank' rel='noopener noreferrer' size='sm'>
                          <Group gap={4} wrap='nowrap'>
                            {requestLabel(l)}
                            <IconExternalLink size={12} />
                          </Group>
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{text(l.subject)}</Table.Td>
                      <Table.Td>
                        <Badge size='sm' variant='light' color={st.color}>
                          {st.label}
                        </Badge>
                      </Table.Td>
                      <Table.Td>{formatDate(l.createdAt)}</Table.Td>
                      <Table.Td>{text(l.note)}</Table.Td>
                      <Table.Td>
                        <Text size='xs'>{text(l.linkedBy)}</Text>
                        <Text size='xs' c='dimmed'>
                          {formatDate(l.linkedAt)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label='Quitar vínculo' withArrow>
                          <ActionIcon variant='subtle' color='red' aria-label='Quitar vínculo' onClick={() => void unlink(l)} disabled={busy}>
                            <IconLinkOff size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
      </Stack>
    </Paper>
  );
}
