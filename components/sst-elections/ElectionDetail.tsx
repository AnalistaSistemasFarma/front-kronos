'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import {
  ActionIcon,
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CopyButton,
  FileButton,
  Group,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  Progress,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconLock,
  IconSpeakerphone,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconTrash,
  IconTrophy,
  IconUpload,
} from '@tabler/icons-react';
import { COMMITTEES, ELECTION_STATUS, MAX_SEATS } from '@/lib/sst-elections/constants';
import NominationsPanel, { type NominationGroup } from './NominationsPanel';
import { api, fmtDateTime, fromLocalInput, resizePhoto, toLocalInput, type Candidate, type Election, type Tally } from './types';

const STATUS_COLOR = { draft: 'gray', nominations: 'orange', open: 'green', closed: 'blue' } as const;

function QrCode({ text, size = 180 }: { text: string; size?: number }) {
  const cells = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const out: { r: number; c: number }[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) out.push({ r, c });
    return { n, out };
  }, [text]);
  const total = cells.n + 8;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${total} ${total}`} role="img" aria-label="Código QR del enlace de votación" shapeRendering="crispEdges">
      <rect width={total} height={total} fill="#fff" />
      {cells.out.map(({ r, c }) => (
        <rect key={`${r}-${c}`} x={c + 4} y={r + 4} width={1} height={1} fill="#0f172a" />
      ))}
    </svg>
  );
}

function photoSrc(electionId: number, c: Candidate): string | undefined {
  return c.hasPhoto ? `/api/sst-elections/${electionId}/candidates/${c.id}?v=${c.photoVersion}` : undefined;
}

function CandidateModal({
  electionId,
  candidate,
  nomination,
  opened,
  onClose,
  onSaved,
}: {
  electionId: number;
  candidate: Candidate | null;
  /** New candidate from a nomination: prefilled, and the nomination is accepted when saving. */
  nomination?: NominationGroup | null;
  opened: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [fullName, setFullName] = useState('');
  const [position, setPosition] = useState('');
  const [area, setArea] = useState('');
  const [proposal, setProposal] = useState('');
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setFullName(candidate?.fullName ?? nomination?.name ?? '');
    setPosition(candidate?.position ?? '');
    setArea(candidate?.area ?? nomination?.area ?? '');
    setProposal(candidate?.proposal ?? '');
    setPhoto(undefined);
    setError(null);
  }, [opened, candidate, nomination]);

  async function pick(file: File | null) {
    if (!file) return;
    try {
      setPhoto(await resizePhoto(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo leer la imagen.');
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { fullName, position, area, proposal };
      if (photo !== undefined) body.photo = photo ?? '';
      if (!candidate && nomination) body.nominationIds = nomination.ids;
      await api(candidate ? `/api/sst-elections/${electionId}/candidates/${candidate.id}` : `/api/sst-elections/${electionId}/candidates`, {
        method: candidate ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setSaving(false);
    }
  }

  const preview = photo === undefined ? (candidate ? photoSrc(electionId, candidate) : undefined) : (photo ?? undefined);

  return (
    <Modal opened={opened} onClose={onClose} title={candidate ? 'Editar candidato' : nomination ? 'Pasar postulación a candidato' : 'Nuevo candidato'} radius="md">
      <Stack gap="sm">
        {nomination ? (
          <Alert color="blue" variant="light">
            Confirme con la persona que acepta ser candidata antes de guardar. Revise el nombre como debe salir en el tarjetón y agregue su foto si la tiene.
          </Alert>
        ) : null}
        <Group>
          <Avatar src={preview} size={84} radius={84} color="teal">
            {fullName.trim().slice(0, 1).toUpperCase() || '?'}
          </Avatar>
          <Stack gap={6}>
            <FileButton onChange={pick} accept="image/png,image/jpeg,image/webp">
              {(props) => (
                <Button {...props} variant="light" leftSection={<IconUpload size={16} />}>
                  {preview ? 'Cambiar foto' : 'Subir foto'}
                </Button>
              )}
            </FileButton>
            {preview ? (
              <Button variant="subtle" color="red" size="xs" onClick={() => setPhoto(null)}>
                Quitar foto
              </Button>
            ) : (
              <Text size="xs" c="dimmed">
                Se recorta cuadrada y se reduce sola.
              </Text>
            )}
          </Stack>
        </Group>
        <TextInput label="Nombre completo" value={fullName} onChange={(e) => setFullName(e.currentTarget.value)} maxLength={150} required />
        <Group grow>
          <TextInput label="Cargo" value={position} onChange={(e) => setPosition(e.currentTarget.value)} maxLength={120} />
          <TextInput label="Área" value={area} onChange={(e) => setArea(e.currentTarget.value)} maxLength={120} />
        </Group>
        <Textarea label="Propuesta (opcional)" autosize minRows={3} maxLength={1000} value={proposal} onChange={(e) => setProposal(e.currentTarget.value)} />
        {error ? <Alert color="red">{error}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving}>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function EditElectionModal({ e, opened, onClose, onSaved }: { e: Election; opened: boolean; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(e.title);
  const [periodLabel, setPeriodLabel] = useState(e.periodLabel ?? '');
  const [description, setDescription] = useState(e.description ?? '');
  const [seats, setSeats] = useState(e.seats);
  const [opensAt, setOpensAt] = useState(toLocalInput(e.opensAt));
  const [closesAt, setClosesAt] = useState(toLocalInput(e.closesAt));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setTitle(e.title);
    setPeriodLabel(e.periodLabel ?? '');
    setDescription(e.description ?? '');
    setSeats(e.seats);
    setOpensAt(toLocalInput(e.opensAt));
    setClosesAt(toLocalInput(e.closesAt));
    setError(null);
  }, [opened, e]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api(`/api/sst-elections/${e.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ committee: e.committee, title, periodLabel, description, seats, opensAt: fromLocalInput(opensAt), closesAt: fromLocalInput(closesAt) }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Editar elección" size="lg" radius="md">
      <Stack gap="sm">
        <TextInput label="Nombre de la elección" value={title} onChange={(ev) => setTitle(ev.currentTarget.value)} maxLength={150} />
        <Group grow align="flex-start">
          <TextInput label="Periodo" value={periodLabel} onChange={(ev) => setPeriodLabel(ev.currentTarget.value)} maxLength={60} />
          <NumberInput
            label="Puestos de los trabajadores"
            min={1}
            max={MAX_SEATS}
            value={seats}
            onChange={(v) => setSeats(Number(v) || 1)}
            disabled={e.status !== 'draft'}
            description={e.status !== 'draft' ? 'No cambia con la votación abierta.' : undefined}
          />
        </Group>
        <Textarea label="Mensaje para los votantes" autosize minRows={2} maxLength={1000} value={description} onChange={(ev) => setDescription(ev.currentTarget.value)} />
        <Group grow>
          <TextInput type="datetime-local" label="Abre" value={opensAt} onChange={(ev) => setOpensAt(ev.currentTarget.value)} />
          <TextInput type="datetime-local" label="Cierra" value={closesAt} onChange={(ev) => setClosesAt(ev.currentTarget.value)} />
        </Group>
        {error ? <Alert color="red">{error}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving}>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

type VoterRow = { id: number; document: string; fullName: string; email: string | null; area: string | null; votedAt: string | null };

function VotersPanel({ e, onChanged }: { e: Election; onChanged: () => void }) {
  const [rows, setRows] = useState<VoterRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'voted' | 'pending'>('all');
  const [loading, setLoading] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ added: number; skipped: number; errors: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ rows: VoterRow[]; total: number }>(`/api/sst-elections/${e.id}/voters?q=${encodeURIComponent(q)}&filter=${filter}&page=${page}`);
      setRows(r.rows);
      setTotal(r.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los votantes.');
    } finally {
      setLoading(false);
    }
  }, [e.id, q, filter, page]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load, e.voted]);

  async function upload() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ added: number; skipped: number; errors: string[] }>(`/api/sst-elections/${e.id}/voters`, { method: 'POST', body: JSON.stringify({ text }) });
      setResult(r);
      setText('');
      onChanged();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el listado.');
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    if (!window.confirm('¿Vaciar todo el listado de votantes de esta elección?')) return;
    try {
      await api(`/api/sst-elections/${e.id}/voters`, { method: 'DELETE' });
      onChanged();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo vaciar.');
    }
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Group gap="xs">
          <TextInput
            placeholder="Buscar por nombre, cédula o área"
            leftSection={<IconSearch size={16} />}
            value={q}
            onChange={(ev) => {
              setQ(ev.currentTarget.value);
              setPage(1);
            }}
            w={280}
          />
          <SegmentedControl
            value={filter}
            onChange={(v) => {
              setFilter(v as typeof filter);
              setPage(1);
            }}
            data={[
              { value: 'all', label: 'Todos' },
              { value: 'voted', label: 'Ya votaron' },
              { value: 'pending', label: 'Pendientes' },
            ]}
          />
        </Group>
        <Group gap="xs">
          {e.status === 'draft' && e.voters > 0 ? (
            <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={clearAll}>
              Vaciar listado
            </Button>
          ) : null}
          {e.status !== 'closed' ? (
            <Button leftSection={<IconUpload size={16} />} onClick={() => (setResult(null), setPasting(true))}>
              Cargar votantes
            </Button>
          ) : null}
        </Group>
      </Group>
      {error ? <Alert color="red">{error}</Alert> : null}
      <Table.ScrollContainer minWidth={640}>
        <Table striped highlightOnHover verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Cédula</Table.Th>
              <Table.Th>Nombre</Table.Th>
              <Table.Th>Área</Table.Th>
              <Table.Th>Correo</Table.Th>
              <Table.Th>Votó</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((v) => (
              <Table.Tr key={v.id}>
                <Table.Td>{v.document}</Table.Td>
                <Table.Td>{v.fullName}</Table.Td>
                <Table.Td>{v.area ?? '—'}</Table.Td>
                <Table.Td>{v.email ?? '—'}</Table.Td>
                <Table.Td>
                  {v.votedAt ? (
                    <Badge color="green" variant="light" leftSection={<IconCheck size={12} />}>
                      {fmtDateTime(v.votedAt)}
                    </Badge>
                  ) : (
                    <Badge color="gray" variant="light">
                      Pendiente
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
            {!loading && rows.length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={5}>
                  <Text c="dimmed" ta="center" py="md">
                    {e.voters === 0 ? 'Aún no hay votantes. Use «Cargar votantes» y pegue el listado desde Excel.' : 'Ningún votante coincide con la búsqueda.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ) : null}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {total > 50 ? <Pagination value={page} onChange={setPage} total={Math.ceil(total / 50)} /> : null}

      <Modal opened={pasting} onClose={() => setPasting(false)} title="Cargar votantes habilitados" size="lg" radius="md">
        <Stack gap="sm">
          <Text size="sm">
            Copie desde Excel las columnas en este orden y péguelas abajo: <b>cédula</b>, <b>nombre completo</b>, <b>correo</b> (opcional) y <b>área</b> (opcional). Si una
            cédula ya está en el listado, se omite.
          </Text>
          <Textarea
            autosize
            minRows={8}
            maxRows={16}
            placeholder={'1023456789\tAna María Pérez Gómez\tana.perez@empresa.com\tProducción'}
            value={text}
            onChange={(ev) => setText(ev.currentTarget.value)}
            styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
          />
          {result ? (
            <Alert color={result.errors.length ? 'yellow' : 'green'} title={`Se agregaron ${result.added} votante(s); ${result.skipped} ya estaban.`}>
              {result.errors.length ? (
                <Stack gap={2}>
                  {result.errors.map((x) => (
                    <Text key={x} size="xs">
                      {x}
                    </Text>
                  ))}
                </Stack>
              ) : null}
            </Alert>
          ) : null}
          {error ? <Alert color="red">{error}</Alert> : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPasting(false)}>
              Cerrar
            </Button>
            <Button onClick={upload} loading={busy} disabled={!text.trim()}>
              Cargar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function ResultsPanel({ e, tally, candidates }: { e: Election; tally: Tally; candidates: Candidate[] }) {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const max = Math.max(1, ...tally.rows.map((r) => r.votes), tally.blank);
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Votos
          </Text>
          <Text fw={800} size="xl">
            {tally.total}
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Participación
          </Text>
          <Text fw={800} size="xl">
            {Math.round(tally.participation * 100)}%
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Habilitados
          </Text>
          <Text fw={800} size="xl">
            {tally.enabled}
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Votos en blanco
          </Text>
          <Text fw={800} size="xl">
            {tally.blank}
          </Text>
        </Card>
      </SimpleGrid>
      {tally.hasTie ? (
        <Alert color="yellow" title="Hay un empate en el límite de los elegidos">
          Los candidatos marcados con empate tienen los mismos votos en el puesto que define quién queda. Defínalo según el reglamento del comité y déjelo en el acta.
        </Alert>
      ) : null}
      <Stack gap="xs">
        {tally.rows.map((r) => {
          const c = byId.get(r.id);
          return (
            <Card key={r.id} withBorder radius="md" padding="sm">
              <Group wrap="nowrap" gap="sm">
                <Text fw={800} w={28} ta="center" c="dimmed">
                  {r.rank}
                </Text>
                <Avatar src={c ? photoSrc(e.id, c) : undefined} radius="xl" color="teal">
                  {r.fullName.slice(0, 1)}
                </Avatar>
                <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                  <Group gap={6}>
                    <Text fw={700}>{r.fullName}</Text>
                    {r.role === 'principal' ? (
                      <Badge color="teal" leftSection={<IconTrophy size={12} />}>
                        Principal
                      </Badge>
                    ) : null}
                    {r.role === 'alternate' ? <Badge color="blue">Suplente</Badge> : null}
                    {r.tie ? <Badge color="yellow">Empate</Badge> : null}
                  </Group>
                  <Progress value={(r.votes / max) * 100} color={r.role === 'principal' ? 'teal' : r.role === 'alternate' ? 'blue' : 'gray'} radius="xl" />
                </Stack>
                <Text fw={800} w={90} ta="right">
                  {r.votes} · {Math.round(r.share * 100)}%
                </Text>
              </Group>
            </Card>
          );
        })}
        <Card withBorder radius="md" padding="sm">
          <Group wrap="nowrap" gap="sm">
            <Text w={28} />
            <Text fw={700} style={{ flex: 1 }}>
              Voto en blanco
            </Text>
            <Text fw={800}>{tally.blank}</Text>
          </Group>
        </Card>
      </Stack>
      <Group justify="flex-end">
        <Button variant="light" leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>
          Imprimir escrutinio
        </Button>
      </Group>
    </Stack>
  );
}

export default function ElectionDetail({ id, onBack, onChanged, onDeleted }: { id: number; onBack: () => void; onChanged: () => void; onDeleted: () => void }) {
  const [data, setData] = useState<{ election: Election; candidates: Candidate[]; results: Tally | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>('share');
  const [editing, setEditing] = useState(false);
  const [candidate, setCandidate] = useState<Candidate | null | undefined>(undefined);
  const [fromNomination, setFromNomination] = useState<NominationGroup | null>(null);
  const [nominationsVersion, setNominationsVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const firstLoad = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await api<{ election: Election; candidates: Candidate[]; results: Tally | null }>(`/api/sst-elections/${id}`);
      setData(r);
      setError(null);
      if (firstLoad.current) {
        firstLoad.current = false;
        setTab(
          r.election.status === 'closed'
            ? 'results'
            : r.election.status === 'nominations'
              ? 'nominations'
              : r.election.voters === 0
                ? 'voters'
                : r.election.candidates === 0
                  ? 'candidates'
                  : 'share'
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar la elección.');
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Live participation while the vote is open, and new nominations (paused when the tab is hidden).
  useEffect(() => {
    if (data?.election.status !== 'open' && data?.election.status !== 'nominations') return;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      load();
      setNominationsVersion((v) => v + 1);
    }, 20_000);
    return () => clearInterval(t);
  }, [data?.election.status, load]);

  const refresh = () => {
    load();
    onChanged();
  };

  async function act(action: 'nominations' | 'open' | 'close') {
    const msg =
      action === 'nominations'
        ? '¿Abrir las postulaciones? Con el mismo enlace, cada persona del listado podrá postularse o postular a un compañero, una sola vez.'
        : action === 'open'
          ? '¿Abrir la votación? Se cierran las postulaciones y ya no podrá cambiar los candidatos.'
          : '¿Cerrar la votación? Nadie más podrá votar y se mostrará el escrutinio.';
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      await api(`/api/sst-elections/${id}`, { method: 'PATCH', body: JSON.stringify({ action }) });
      if (action === 'close') setTab('results');
      if (action === 'nominations') setTab('nominations');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cambiar el estado.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('¿Eliminar esta elección en preparación con sus candidatos y votantes?')) return;
    try {
      await api(`/api/sst-elections/${id}`, { method: 'DELETE' });
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo eliminar.');
    }
  }

  async function removeCandidate(c: Candidate) {
    if (!window.confirm(`¿Quitar a ${c.fullName} de los candidatos?`)) return;
    try {
      await api(`/api/sst-elections/${id}/candidates/${c.id}`, { method: 'DELETE' });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo quitar.');
    }
  }

  if (!data) {
    return error ? (
      <Alert color="red">{error}</Alert>
    ) : (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  }

  const e = data.election;
  const link = typeof window !== 'undefined' ? `${window.location.origin}/elecciones/${e.publicCode}` : `/elecciones/${e.publicCode}`;
  const pct = e.voters ? Math.round((e.voted / e.voters) * 100) : 0;
  const draft = e.status === 'draft';
  const nominating = e.status === 'nominations';
  const candidatesEditable = draft || nominating;

  return (
    <Stack gap="md">
      <Card withBorder radius="lg" padding="lg">
        <Group justify="space-between" align="flex-start">
          <Group align="flex-start" gap="sm" wrap="nowrap">
            <ActionIcon variant="subtle" onClick={onBack} aria-label="Volver a las elecciones" size="lg">
              <IconArrowLeft size={18} />
            </ActionIcon>
            <Stack gap={4}>
              <Group gap={6}>
                <Badge color={STATUS_COLOR[e.status]} variant="light">
                  {ELECTION_STATUS[e.status].label}
                </Badge>
                <Badge color={e.committee === 'copasst' ? 'teal' : 'violet'} variant="outline">
                  {COMMITTEES[e.committee].short}
                </Badge>
              </Group>
              <Text fw={800} size="xl">
                {e.title}
              </Text>
              <Text size="sm" c="dimmed">
                {e.company}
                {e.periodLabel ? ` · periodo ${e.periodLabel}` : ''} · {e.seats} principal(es) y {e.seats} suplente(s)
              </Text>
              <Text size="xs" c="dimmed">
                Abre: {fmtDateTime(e.opensAt)} · Cierra: {fmtDateTime(e.closesAt)}
              </Text>
            </Stack>
          </Group>
          <Group gap="xs">
            {e.status !== 'closed' ? (
              <Button variant="default" leftSection={<IconPencil size={16} />} onClick={() => setEditing(true)}>
                Editar
              </Button>
            ) : null}
            {draft ? (
              <>
                <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={remove}>
                  Eliminar
                </Button>
                <Tooltip label="Primero cargue el listado de votantes" disabled={e.voters > 0}>
                  <Button variant="light" color="orange" leftSection={<IconSpeakerphone size={16} />} onClick={() => act('nominations')} loading={busy} disabled={e.voters === 0}>
                    Abrir postulaciones
                  </Button>
                </Tooltip>
              </>
            ) : null}
            {candidatesEditable ? (
              <>
                <Tooltip label="Necesita al menos un candidato y un votante" disabled={e.candidates > 0 && e.voters > 0}>
                  <Button color="green" leftSection={<IconPlayerPlay size={16} />} onClick={() => act('open')} loading={busy} disabled={e.candidates === 0 || e.voters === 0}>
                    Abrir votación
                  </Button>
                </Tooltip>
              </>
            ) : null}
            {e.status === 'open' ? (
              <Button color="red" leftSection={<IconLock size={16} />} onClick={() => act('close')} loading={busy}>
                Cerrar votación
              </Button>
            ) : null}
          </Group>
        </Group>
        <Stack gap={4} mt="md">
          <Group justify="space-between">
            <Text size="sm" fw={600}>
              Participación
            </Text>
            <Text size="sm" c="dimmed">
              {e.voted} de {e.voters} ({pct}%)
            </Text>
          </Group>
          <Progress value={pct} color={e.committee === 'copasst' ? 'teal' : 'violet'} radius="xl" size="lg" striped={e.status === 'open'} animated={e.status === 'open'} />
        </Stack>
      </Card>

      {error ? <Alert color="red">{error}</Alert> : null}

      <Tabs value={tab} onChange={setTab} radius="md">
        <Tabs.List>
          <Tabs.Tab value="share">Enlace y QR</Tabs.Tab>
          {e.status !== 'draft' ? <Tabs.Tab value="nominations">Postulaciones</Tabs.Tab> : null}
          <Tabs.Tab value="candidates">Candidatos ({e.candidates})</Tabs.Tab>
          <Tabs.Tab value="voters">Votantes ({e.voters})</Tabs.Tab>
          <Tabs.Tab value="results" disabled={e.status !== 'closed'}>
            Resultados
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="share" pt="md">
          <Card withBorder radius="lg" padding="lg">
            <Group align="flex-start" gap="xl">
              <QrCode text={link} />
              <Stack gap="xs" style={{ flex: 1, minWidth: 240 }}>
                <Text fw={700}>{nominating ? 'Enlace de postulaciones y votación' : 'Enlace de votación'}</Text>
                <Text size="sm" c="dimmed">
                  {nominating
                    ? 'Es el mismo enlace para las dos etapas. Ahora muestra el formulario de postulación; cuando abra la votación, mostrará el tarjetón.'
                    : 'Compártalo por correo, WhatsApp o imprima el QR en carteleras. Solo votan las personas del listado, una vez cada una.'}
                </Text>
                <TextInput value={link} readOnly onFocus={(ev) => ev.currentTarget.select()} aria-label="Enlace de votación" />
                <Group gap="xs">
                  <CopyButton value={link}>
                    {({ copied, copy }) => (
                      <Button variant="light" onClick={copy} leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}>
                        {copied ? 'Copiado' : 'Copiar enlace'}
                      </Button>
                    )}
                  </CopyButton>
                  <Button variant="default" component="a" href={link} target="_blank" rel="noopener noreferrer" leftSection={<IconExternalLink size={16} />}>
                    Ver como votante
                  </Button>
                </Group>
                {draft ? (
                  <Alert color="blue" mt="xs">
                    La votación aún no está abierta: el enlace muestra la elección, pero nadie puede votar hasta que pulse «Abrir votación». Si quiere que los
                    trabajadores se postulen primero, pulse «Abrir postulaciones».
                  </Alert>
                ) : null}
              </Stack>
            </Group>
          </Card>
        </Tabs.Panel>

        {e.status !== 'draft' ? (
          <Tabs.Panel value="nominations" pt="md">
            <NominationsPanel
              electionId={e.id}
              editable={nominating}
              version={nominationsVersion}
              onAccept={(g) => {
                setFromNomination(g);
                setCandidate(null);
              }}
            />
          </Tabs.Panel>
        ) : null}

        <Tabs.Panel value="candidates" pt="md">
          <Stack gap="sm">
            {candidatesEditable ? (
              <Group justify="flex-end">
                <Button leftSection={<IconPlus size={16} />} onClick={() => setCandidate(null)}>
                  Agregar candidato
                </Button>
              </Group>
            ) : (
              <Alert color="gray">Con la votación abierta o cerrada los candidatos ya no se cambian.</Alert>
            )}
            <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }}>
              {data.candidates.map((c) => (
                <Card key={c.id} withBorder radius="lg" padding="md">
                  <Stack align="center" gap={6}>
                    <Avatar src={photoSrc(e.id, c)} size={88} radius={88} color="teal">
                      {c.fullName.slice(0, 1)}
                    </Avatar>
                    <Text fw={700} ta="center">
                      {c.fullName}
                    </Text>
                    <Text size="xs" c="dimmed" ta="center">
                      {[c.position, c.area].filter(Boolean).join(' · ') || '—'}
                    </Text>
                    {c.proposal ? (
                      <Text size="xs" lineClamp={3} ta="center">
                        {c.proposal}
                      </Text>
                    ) : null}
                    {candidatesEditable ? (
                      <Group gap={4}>
                        <ActionIcon variant="subtle" onClick={() => setCandidate(c)} aria-label={`Editar ${c.fullName}`}>
                          <IconPencil size={16} />
                        </ActionIcon>
                        <ActionIcon variant="subtle" color="red" onClick={() => removeCandidate(c)} aria-label={`Quitar ${c.fullName}`}>
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Group>
                    ) : null}
                  </Stack>
                </Card>
              ))}
            </SimpleGrid>
            {data.candidates.length === 0 ? (
              <Text c="dimmed" ta="center" py="lg">
                Aún no hay candidatos. Agregue a los trabajadores que se postularon, con su foto si la tiene.
              </Text>
            ) : null}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="voters" pt="md">
          <VotersPanel e={e} onChanged={refresh} />
        </Tabs.Panel>

        <Tabs.Panel value="results" pt="md">
          {data.results ? <ResultsPanel e={e} tally={data.results} candidates={data.candidates} /> : <Text c="dimmed">El escrutinio aparece al cerrar la votación.</Text>}
        </Tabs.Panel>
      </Tabs>

      <EditElectionModal e={e} opened={editing} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), refresh())} />
      <CandidateModal
        electionId={e.id}
        candidate={candidate ?? null}
        nomination={fromNomination}
        opened={candidate !== undefined}
        onClose={() => {
          setCandidate(undefined);
          setFromNomination(null);
        }}
        onSaved={() => {
          setCandidate(undefined);
          setFromNomination(null);
          setNominationsVersion((v) => v + 1);
          refresh();
        }}
      />
    </Stack>
  );
}
