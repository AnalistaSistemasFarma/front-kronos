'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Alert, Badge, Button, Card, Group, Loader, Modal, NumberInput, RingProgress, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconCalendarEvent, IconPlus, IconUsersGroup } from '@tabler/icons-react';
import { RequestsHeader, RequestsPage } from '@/components/request-general/list/RequestListUi';
import ElectionDetail from '@/components/sst-elections/ElectionDetail';
import { api, fmtDateTime, fromLocalInput, type Election } from '@/components/sst-elections/types';
import { COMMITTEES, ELECTION_STATUS, MAX_SEATS, type CommitteeKey } from '@/lib/sst-elections/constants';

/**
 * SST committee elections (COPASST and Workplace Coexistence Committee), internal screen for the SST team:
 * create the election, load candidates and enabled voters, open it, share the link and get the count.
 */

const STATUS_COLOR = { draft: 'gray', nominations: 'orange', open: 'green', closed: 'blue' } as const;

function NewElectionModal({
  opened,
  onClose,
  companies,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  companies: { id: number; name: string }[];
  onCreated: (id: number) => void;
}) {
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [committee, setCommittee] = useState<CommitteeKey>('copasst');
  const [title, setTitle] = useState('');
  const [periodLabel, setPeriodLabel] = useState('');
  const [seats, setSeats] = useState<number>(2);
  const [description, setDescription] = useState('');
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened && companies.length === 1) setCompanyId(String(companies[0].id));
  }, [opened, companies]);

  useEffect(() => {
    // Suggested title while the person has not written one.
    const company = companies.find((c) => String(c.id) === companyId)?.name;
    if (company) setTitle((t) => (t && !t.startsWith('Elección ') ? t : `Elección ${COMMITTEES[committee].short} ${company}${periodLabel ? ` ${periodLabel}` : ''}`));
  }, [committee, companyId, periodLabel, companies]);

  async function save() {
    setError(null);
    if (!companyId) return setError('Elija la empresa.');
    setSaving(true);
    try {
      const r = await api<{ id: number }>('/api/sst-elections', {
        method: 'POST',
        body: JSON.stringify({
          companyId: Number(companyId),
          committee,
          title,
          description,
          periodLabel,
          seats,
          opensAt: fromLocalInput(opensAt),
          closesAt: fromLocalInput(closesAt),
        }),
      });
      onCreated(r.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Nueva elección" size="lg" radius="md">
      <Stack gap="sm">
        <Select label="Empresa" data={companies.map((c) => ({ value: String(c.id), label: c.name }))} value={companyId} onChange={setCompanyId} required searchable />
        <Select
          label="Comité"
          data={(Object.keys(COMMITTEES) as CommitteeKey[]).map((k) => ({ value: k, label: COMMITTEES[k].label }))}
          value={committee}
          onChange={(v) => v && setCommittee(v as CommitteeKey)}
          allowDeselect={false}
        />
        <Group grow align="flex-start">
          <TextInput label="Periodo" placeholder="2027-2029" value={periodLabel} onChange={(e) => setPeriodLabel(e.currentTarget.value)} maxLength={60} />
          <NumberInput
            label="Puestos de los trabajadores"
            description="Principales; se eligen igual número de suplentes."
            min={1}
            max={MAX_SEATS}
            value={seats}
            onChange={(v) => setSeats(Number(v) || 1)}
          />
        </Group>
        <TextInput label="Nombre de la elección" value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={150} required />
        <Textarea
          label="Mensaje para los votantes (opcional)"
          placeholder="Si lo deja vacío se usa un texto que explica el comité."
          autosize
          minRows={2}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          maxLength={1000}
        />
        <Group grow>
          <TextInput type="datetime-local" label="Abre (opcional)" value={opensAt} onChange={(e) => setOpensAt(e.currentTarget.value)} />
          <TextInput type="datetime-local" label="Cierra (opcional)" value={closesAt} onChange={(e) => setClosesAt(e.currentTarget.value)} />
        </Group>
        {error ? <Alert color="red">{error}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving} leftSection={<IconPlus size={16} />}>
            Crear elección
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ElectionCard({ e, onOpen }: { e: Election; onOpen: () => void }) {
  const pct = e.voters ? Math.round((e.voted / e.voters) * 100) : 0;
  return (
    <Card withBorder radius="lg" padding="lg" onClick={onOpen} style={{ cursor: 'pointer' }} component="button" type="button" aria-label={`Abrir ${e.title}`}>
      <Group justify="space-between" align="flex-start" wrap="nowrap" style={{ textAlign: 'left' }}>
        <Stack gap={6} style={{ minWidth: 0 }}>
          <Group gap={6}>
            <Badge color={STATUS_COLOR[e.status]} variant="light">
              {ELECTION_STATUS[e.status].label}
            </Badge>
            <Badge color={e.committee === 'copasst' ? 'teal' : 'violet'} variant="outline">
              {COMMITTEES[e.committee].short}
            </Badge>
          </Group>
          <Text fw={700} lineClamp={2}>
            {e.title}
          </Text>
          <Text size="sm" c="dimmed">
            {e.company}
            {e.periodLabel ? ` · ${e.periodLabel}` : ''}
          </Text>
          <Group gap={6} c="dimmed">
            <IconCalendarEvent size={14} />
            <Text size="xs">{e.closesAt ? `Cierra ${fmtDateTime(e.closesAt)}` : `Creada ${fmtDateTime(e.createdAt)}`}</Text>
          </Group>
        </Stack>
        <RingProgress
          size={84}
          thickness={8}
          roundCaps
          sections={[{ value: pct, color: e.committee === 'copasst' ? 'teal' : 'violet' }]}
          label={
            <Text ta="center" size="xs" fw={700}>
              {pct}%
            </Text>
          }
          aria-label={`Participación ${pct} %`}
        />
      </Group>
      <Text size="xs" c="dimmed" mt="sm" style={{ textAlign: 'left' }}>
        {e.voted} de {e.voters} votantes · {e.candidates} candidato{e.candidates === 1 ? '' : 's'}
      </Text>
    </Card>
  );
}

function Content() {
  const router = useRouter();
  const search = useSearchParams();
  const selected = Number(search.get('id')) || null;
  const [elections, setElections] = useState<Election[] | null>(null);
  const [companies, setCompanies] = useState<{ id: number; name: string }[]>([]);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<{ available: boolean; elections: Election[]; companies: { id: number; name: string }[] }>('/api/sst-elections');
      setAvailable(r.available);
      setElections(r.elections);
      setCompanies(r.companies);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las elecciones.');
      setElections([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const select = (id: number | null) => router.push(id ? `/process/sst-elections?id=${id}` : '/process/sst-elections');

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Talento Humano' }, { title: 'Elecciones de comités SST' }]}
        title="Elecciones de comités SST"
        subtitle="COPASST y Comité de Convivencia Laboral: candidatos, votantes habilitados, votación secreta y escrutinio."
        actions={
          !selected && available && companies.length > 0 ? (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
              Nueva elección
            </Button>
          ) : null
        }
      />

      {error ? <Alert color="red">{error}</Alert> : null}
      {!available ? <Alert color="yellow">El módulo de elecciones aún no está instalado en esta base. Falta correr el SQL 2026-12-22-sst-committee-elections.</Alert> : null}

      {selected ? (
        <ElectionDetail id={selected} onBack={() => select(null)} onChanged={load} onDeleted={() => (select(null), load())} />
      ) : elections === null ? (
        <Group justify="center" p="xl">
          <Loader />
        </Group>
      ) : elections.length === 0 && available ? (
        <Card withBorder radius="lg" p="xl">
          <Stack align="center" gap="xs">
            <IconUsersGroup size={40} stroke={1.4} />
            <Text fw={700}>Aún no hay elecciones</Text>
            <Text c="dimmed" size="sm" ta="center">
              Cree la primera elección, cargue los candidatos y el listado de votantes, y comparta el enlace o el código QR.
            </Text>
            {companies.length > 0 ? (
              <Button mt="sm" leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
                Nueva elección
              </Button>
            ) : null}
          </Stack>
        </Card>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {elections.map((e) => (
            <ElectionCard key={e.id} e={e} onOpen={() => select(e.id)} />
          ))}
        </SimpleGrid>
      )}

      <NewElectionModal
        opened={creating}
        onClose={() => setCreating(false)}
        companies={companies}
        onCreated={(id) => {
          setCreating(false);
          load();
          select(id);
        }}
      />
    </RequestsPage>
  );
}

export default function SstElectionsPage() {
  return (
    <Suspense
      fallback={
        <Group justify="center" p="xl">
          <Loader />
        </Group>
      }
    >
      <Content />
    </Suspense>
  );
}
