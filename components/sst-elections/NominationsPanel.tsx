'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconUserCheck, IconUserPlus, IconUserX, IconUsers } from '@tabler/icons-react';
import type { NominationGroup } from '@/lib/sst-elections/nominations';
import { api } from './types';

export type { NominationGroup };

// Nominations stage of an SST committee election: SST sees each proposed person once (grouped), how many
// colleagues proposed them and whether they stood for election themselves; it never sees who proposed whom.
// «Pasar a candidato» opens the candidate form prefilled; «Descartar» leaves the person out of the ballot.

type Filter = 'pending' | 'accepted' | 'rejected' | 'all';

const REVIEW_BADGE = {
  pending: { color: 'orange', label: 'Por revisar' },
  accepted: { color: 'teal', label: 'Aceptada' },
  rejected: { color: 'gray', label: 'Descartada' },
} as const;

export default function NominationsPanel({
  electionId,
  editable,
  version,
  onAccept,
}: {
  electionId: number;
  /** Only while the nominations are open (or the election is still being prepared). */
  editable: boolean;
  /** Changes when the parent wants the list reloaded (polling, a candidate was created). */
  version: number;
  onAccept: (group: NominationGroup) => void;
}) {
  const [groups, setGroups] = useState<NominationGroup[] | null>(null);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<Filter>('pending');
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ total: number; groups: NominationGroup[] }>(`/api/sst-elections/${electionId}/nominations`);
      setGroups(r.groups);
      setTotal(r.total);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las postulaciones.');
    }
  }, [electionId]);

  useEffect(() => {
    load();
  }, [load, version]);

  async function review(g: NominationGroup, to: 'rejected' | 'pending') {
    if (to === 'rejected' && !window.confirm(`¿Descartar la postulación de ${g.name}? No saldrá en el tarjetón.`)) return;
    setBusyKey(g.key);
    try {
      await api(`/api/sst-elections/${electionId}/nominations`, { method: 'PATCH', body: JSON.stringify({ ids: g.ids, review: to }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setBusyKey(null);
    }
  }

  if (!groups) {
    return error ? (
      <Alert color="red">{error}</Alert>
    ) : (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  }

  const count = (f: Filter) => (f === 'all' ? groups.length : groups.filter((g) => g.review === f).length);
  const shown = filter === 'all' ? groups : groups.filter((g) => g.review === filter);
  const selfCount = groups.filter((g) => g.selfNominated).length;

  return (
    <Stack gap="sm">
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Postulaciones recibidas
          </Text>
          <Text fw={800} size="xl">
            {total}
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Personas postuladas
          </Text>
          <Text fw={800} size="xl">
            {groups.length}
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Se postularon solas
          </Text>
          <Text fw={800} size="xl">
            {selfCount}
          </Text>
        </Card>
        <Card withBorder radius="md">
          <Text size="xs" c="dimmed">
            Por revisar
          </Text>
          <Text fw={800} size="xl">
            {count('pending')}
          </Text>
        </Card>
      </SimpleGrid>

      <Group justify="space-between">
        <SegmentedControl
          value={filter}
          onChange={(v) => setFilter(v as Filter)}
          data={[
            { value: 'pending', label: `Por revisar (${count('pending')})` },
            { value: 'accepted', label: `Candidatos (${count('accepted')})` },
            { value: 'rejected', label: `Descartadas (${count('rejected')})` },
            { value: 'all', label: 'Todas' },
          ]}
        />
      </Group>

      {error ? <Alert color="red">{error}</Alert> : null}
      {!editable ? <Alert color="gray">Con la votación abierta o cerrada las postulaciones ya no se revisan.</Alert> : null}

      <Stack gap="xs">
        {shown.map((g) => {
          const badge = REVIEW_BADGE[g.review];
          return (
            <Card key={g.key} withBorder radius="md" padding="sm">
              <Group justify="space-between" wrap="wrap" gap="sm">
                <Stack gap={4} style={{ flex: 1, minWidth: 220 }}>
                  <Group gap={6}>
                    <Text fw={700}>{g.name}</Text>
                    <Badge color={badge.color} variant="light">
                      {badge.label}
                    </Badge>
                    {g.selfNominated ? (
                      <Badge color="blue" variant="outline" leftSection={<IconUserCheck size={12} />}>
                        Se postuló
                      </Badge>
                    ) : null}
                    {g.count > (g.selfNominated ? 1 : 0) ? (
                      <Badge color="grape" variant="outline" leftSection={<IconUsers size={12} />}>
                        {g.count - (g.selfNominated ? 1 : 0)} compañero{g.count - (g.selfNominated ? 1 : 0) === 1 ? '' : 's'} lo postula{g.count - (g.selfNominated ? 1 : 0) === 1 ? '' : 'n'}
                      </Badge>
                    ) : null}
                  </Group>
                  <Text size="sm" c="dimmed">
                    {g.area ?? 'Sin área'}
                    {g.inList ? ' · está en el listado de votantes' : ''}
                  </Text>
                  {!g.inList ? (
                    <Text size="xs" c="orange">
                      {g.ambiguous
                        ? 'El nombre coincide con varias personas del listado: confirme a quién se refiere.'
                        : 'No se encontró en el listado de votantes con ese nombre: confirme quién es antes de pasarlo a candidato.'}
                    </Text>
                  ) : null}
                  {g.typedNames.length ? (
                    <Text size="xs" c="dimmed">
                      También escrito como: {g.typedNames.join(' · ')}
                    </Text>
                  ) : null}
                  {g.contactEmails.length ? (
                    <Text size="xs" c="dimmed">
                      Correo de contacto: {g.contactEmails.join(', ')}
                    </Text>
                  ) : null}
                </Stack>
                {editable ? (
                  <Group gap="xs">
                    {g.review === 'pending' ? (
                      <>
                        <Button variant="subtle" color="gray" leftSection={<IconUserX size={16} />} loading={busyKey === g.key} onClick={() => review(g, 'rejected')}>
                          Descartar
                        </Button>
                        <Button leftSection={<IconUserPlus size={16} />} onClick={() => onAccept(g)}>
                          Pasar a candidato
                        </Button>
                      </>
                    ) : null}
                    {g.review === 'rejected' || (g.review === 'accepted' && !g.candidateId) ? (
                      <Button variant="subtle" leftSection={<IconArrowBackUp size={16} />} loading={busyKey === g.key} onClick={() => review(g, 'pending')}>
                        Volver a revisar
                      </Button>
                    ) : null}
                    {g.review === 'accepted' && g.candidateId ? (
                      <Tooltip label="Edítelo en la pestaña Candidatos">
                        <Badge color="teal" variant="light" size="lg" leftSection={<IconCheck size={14} />}>
                          En el tarjetón
                        </Badge>
                      </Tooltip>
                    ) : null}
                  </Group>
                ) : null}
              </Group>
            </Card>
          );
        })}
        {shown.length === 0 ? (
          <Text c="dimmed" ta="center" py="lg">
            {groups.length === 0
              ? 'Aún no llegan postulaciones. Comparta el enlace o el QR de la pestaña «Enlace y QR».'
              : 'No hay postulaciones en este grupo.'}
          </Text>
        ) : null}
      </Stack>
    </Stack>
  );
}
