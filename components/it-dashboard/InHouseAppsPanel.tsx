'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Paper, SimpleGrid, Skeleton, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconAlertCircle, IconBrandGithub, IconPlus, IconServer } from '@tabler/icons-react';
import type { InHouseApp } from '../../lib/it-dashboard/inHouseApps';
import InHouseAppDetail from './InHouseAppDetail';
import InHouseAppForm from './InHouseAppForm';
import InHouseAppIcon from './InHouseAppIcon';

const VISIBLE_LANGUAGES = 3;

function AppCard({ app, onOpen }: { app: InHouseApp; onOpen: () => void }) {
  const hosts = new Set(app.servers.map((s) => s.host)).size;
  return (
    <UnstyledButton onClick={onOpen} aria-label={`Ver ${app.name}`} style={{ height: '100%' }}>
      <Paper withBorder radius='md' p='md' h='100%'>
        <Stack gap='xs' align='center' ta='center'>
          <InHouseAppIcon app={app} size={64} />
          <div>
            <Text fw={700} size='sm' lineClamp={2}>
              {app.name}
            </Text>
            <Text size='xs' c='dimmed' lineClamp={1}>
              {app.company || 'Todo el grupo'}
            </Text>
          </div>
          <Group gap={4} justify='center'>
            {app.languages.slice(0, VISIBLE_LANGUAGES).map((l) => (
              <Badge key={l} size='xs' variant='light' tt='none'>
                {l}
              </Badge>
            ))}
            {app.languages.length > VISIBLE_LANGUAGES ? (
              <Badge size='xs' variant='default'>
                +{app.languages.length - VISIBLE_LANGUAGES}
              </Badge>
            ) : null}
          </Group>
          <Group gap='xs' justify='center' c='dimmed'>
            {hosts ? (
              <Group gap={3}>
                <IconServer size={13} />
                <Text size='xs'>{hosts === 1 ? '1 servidor' : `${hosts} servidores`}</Text>
              </Group>
            ) : null}
            {app.repository ? <IconBrandGithub size={13} aria-label='Con repositorio en GitHub' /> : null}
          </Group>
        </Stack>
      </Paper>
    </UnstyledButton>
  );
}

/** Software → own applications (2026-12-23): one box per application, with its detail and form. */
export default function InHouseAppsPanel({
  companyId,
  companies,
}: {
  companyId: number | null;
  companies: Array<{ id: number; name: string }>;
}) {
  const [items, setItems] = useState<InHouseApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<InHouseApp | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/it-dashboard/in-house-apps${companyId == null ? '' : `?company=${companyId}`}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudieron cargar los aplicativos.');
      setItems((json.items ?? []) as InHouseApp[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (editing) {
    return (
      <InHouseAppForm
        key={selected?.id ?? 'new'}
        initial={selected}
        companies={companies}
        onCancel={() => setEditing(false)}
        onSaved={(item) => {
          setSelected(item);
          setEditing(false);
          void load();
        }}
      />
    );
  }
  if (selected) {
    return (
      <InHouseAppDetail
        key={`${selected.id}-${selected.updatedAt}`}
        app={selected}
        onBack={() => setSelected(null)}
        onEdit={() => setEditing(true)}
        onDeleted={() => {
          setSelected(null);
          void load();
        }}
      />
    );
  }
  if (error) {
    return (
      <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' title='Error al cargar'>
        {error}
      </Alert>
    );
  }
  if (!items) return <Skeleton height={260} />;
  return (
    <Stack gap='sm'>
      <Group justify='space-between'>
        <Text size='sm' c='dimmed'>
          {items.length === 1 ? '1 aplicativo' : `${items.length} aplicativos`}
        </Text>
        <Button size='sm' leftSection={<IconPlus size={16} />} onClick={() => setEditing(true)}>
          Registrar aplicativo
        </Button>
      </Group>
      {items.length ? (
        <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing='sm'>
          {items.map((app) => (
            <AppCard key={app.id} app={app} onOpen={() => setSelected(app)} />
          ))}
        </SimpleGrid>
      ) : (
        <Text size='sm' c='dimmed' ta='center' py='xl'>
          Aún no hay aplicativos propios registrados.
        </Text>
      )}
    </Stack>
  );
}
