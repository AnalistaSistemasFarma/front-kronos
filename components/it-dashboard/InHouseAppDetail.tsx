'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, Anchor, Badge, Button, Grid, Group, Loader, Paper, Progress, SegmentedControl, Skeleton, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconArrowLeft, IconEdit, IconExternalLink, IconPlugConnected, IconTrash } from '@tabler/icons-react';
import type { GithubActivity, GithubRun, GithubStack } from '../../lib/it-dashboard/githubActivity';
import { APP_ENVIRONMENTS, PORT_EXPOSURES, publicWarning, type AppPort, type InHouseApp, type PublicWarning } from '../../lib/it-dashboard/inHouseApps';
import type { PortState } from '../../lib/it-dashboard/nocPorts';
import type { PublicCheck } from '../../lib/it-dashboard/publicPorts';
import InHouseAppIcon from './InHouseAppIcon';
import { brandName } from '../../lib/brand/config';

/** The changes are read again at this pace while the window is visible. */
const REFRESH_MS = 30_000;
const VISIBLE_DEPENDENCIES = 24;
const LANGUAGE_COLORS = ['blue', 'violet', 'teal', 'orange', 'pink', 'cyan', 'lime', 'gray'];

const RUN_STATE: Record<GithubRun['state'], { label: string; color: string }> = {
  running: { label: 'En curso', color: 'blue' },
  success: { label: 'Correcto', color: 'teal' },
  failure: { label: 'Falló', color: 'red' },
  cancelled: { label: 'Cancelado', color: 'gray' },
};
const PUBLIC_WARNING: Record<PublicWarning, string> = {
  'internal-answers': 'Declarado como red interna, pero este número de puerto responde en la dirección pública. Revise si es el mismo servicio.',
  'undeclared-answers': 'Este número de puerto responde en la dirección pública. Declare desde dónde se accede.',
};

const dateTime = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
const timeOnly = new Intl.DateTimeFormat('es-CO', { timeStyle: 'medium', timeZone: 'America/Bogota' });
const when = (iso: string) => (iso && !Number.isNaN(Date.parse(iso)) ? dateTime.format(new Date(iso)) : '');

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar la información.');
  return json as T;
}
const message = (err: unknown) => (err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Paper withBorder radius='md' p='sm'>
      <Group justify='space-between' mb='xs' gap='xs'>
        <Title order={6}>{title}</Title>
        {aside}
      </Group>
      {children}
    </Paper>
  );
}

const Notice = ({ text }: { text: string }) => (
  <Alert icon={<IconAlertCircle size={16} />} color='orange' variant='light' p='xs'>
    {text}
  </Alert>
);

function StackSections({ app }: { app: InHouseApp }) {
  const [stack, setStack] = useState<GithubStack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!app.repository) return;
    let cancelled = false;
    getJson<{ stack: GithubStack }>(`/api/it-dashboard/in-house-apps/${app.id}/github?view=stack`)
      .then((r) => !cancelled && setStack(r.stack))
      .catch((err) => !cancelled && setError(message(err)));
    return () => {
      cancelled = true;
    };
  }, [app.id, app.repository]);

  const loading = Boolean(app.repository) && !stack && !error;
  const languages = stack?.languages.filter((l) => l.percent >= 0.1) ?? [];
  const dependencies = [...app.dependencies.map((name) => ({ name, version: '' })), ...(stack?.dependencies ?? [])];
  const shown = showAll ? dependencies : dependencies.slice(0, VISIBLE_DEPENDENCIES);

  return (
    <>
      <Section title='Lenguajes de programación'>
        {loading ? (
          <Skeleton height={36} />
        ) : languages.length ? (
          <Stack gap={8}>
            <Progress.Root size='md'>
              {languages.map((l, i) => (
                <Progress.Section key={l.name} value={l.percent} color={LANGUAGE_COLORS[i % LANGUAGE_COLORS.length]} />
              ))}
            </Progress.Root>
            <Group gap={6}>
              {languages.map((l, i) => (
                <Badge key={l.name} variant='light' tt='none' color={LANGUAGE_COLORS[i % LANGUAGE_COLORS.length]}>
                  {l.name} {l.percent.toLocaleString('es-CO')} %
                </Badge>
              ))}
            </Group>
          </Stack>
        ) : app.languages.length ? (
          <Group gap={6}>
            {app.languages.map((l) => (
              <Badge key={l} variant='light' tt='none'>
                {l}
              </Badge>
            ))}
          </Group>
        ) : (
          <Text size='xs' c='dimmed'>
            Sin lenguajes registrados.
          </Text>
        )}
      </Section>
      <Section
        title='Dependencias'
        aside={dependencies.length ? <Badge size='sm' variant='light'>{dependencies.length}</Badge> : null}
      >
        {loading ? (
          <Skeleton height={60} />
        ) : (
          <Stack gap='xs'>
            {error ? <Notice text={error} /> : null}
            {dependencies.length ? (
              <Group gap={6}>
                {shown.map((d, i) => (
                  <Badge key={`${d.name}-${i}`} variant='default' tt='none' fw={500}>
                    {d.name} {d.version ? <span style={{ opacity: 0.65 }}>{d.version}</span> : null}
                  </Badge>
                ))}
              </Group>
            ) : error ? null : (
              <Text size='xs' c='dimmed'>
                Sin dependencias registradas.
              </Text>
            )}
            {dependencies.length > VISIBLE_DEPENDENCIES ? (
              <Button size='compact-xs' variant='subtle' onClick={() => setShowAll((v) => !v)} style={{ alignSelf: 'flex-start' }}>
                {showAll ? 'Ver menos' : `Ver las ${dependencies.length}`}
              </Button>
            ) : null}
          </Stack>
        )}
      </Section>
    </>
  );
}

type PortCheck = {
  servers: Array<{ id: number; ports: Array<AppPort & { state: PortState }> }>;
  publicCheck: PublicCheck;
  checkedAt: string;
};

/** The exposure is what a person declared; the answer is only the result of the internal test. */
function PortRow({ port, state, checking, answersInPublic }: { port: AppPort; state?: PortState; checking: boolean; answersInPublic: boolean }) {
  const exposure = PORT_EXPOSURES.find((e) => e.value === port.exposure) ?? PORT_EXPOSURES[3];
  const warning = publicWarning(port.exposure, answersInPublic);
  return (
    <div>
      <Group gap='xs' justify='space-between'>
        <Text size='xs' style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <b>{port.port}</b> {port.label}
        </Text>
        <Group gap={6} wrap='nowrap' ml='auto'>
          <Badge size='sm' tt='none' variant={port.exposure === 'internet-plain' ? 'filled' : port.exposure === 'undeclared' ? 'default' : 'light'} color={exposure.color}>
            {exposure.label}
          </Badge>
          {state ? (
            <Badge size='sm' tt='none' variant='dot' color={state === 'open' ? 'teal' : 'gray'}>
              {state === 'open' ? 'Responde' : 'No responde'}
            </Badge>
          ) : checking ? (
            <Loader size={12} />
          ) : null}
        </Group>
      </Group>
      {port.exposure === 'internet-plain' ? (
        <Text size='xs' c='red'>
          Se accede desde Internet sin cifrado. Publíquelo con HTTPS.
        </Text>
      ) : null}
      {warning ? (
        <Text size='xs' c='orange'>
          {PUBLIC_WARNING[warning]}
        </Text>
      ) : null}
    </div>
  );
}

function ServersSection({ app }: { app: InHouseApp }) {
  const [check, setCheck] = useState<PortCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const hasPorts = app.servers.some((s) => s.ports.length);
  const answering: number[] = check?.publicCheck.answering ?? [];
  // A port published by one production server explains the public answer for the others.
  const internetPorts = new Set(
    app.servers
      .filter((s) => s.environment === 'production')
      .flatMap((s) => s.ports.filter((p) => p.exposure.startsWith('internet')).map((p) => p.port))
  );

  const run = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      setCheck(await getJson<PortCheck>(`/api/it-dashboard/in-house-apps/${app.id}/ports`));
    } catch (err) {
      setError(message(err));
    } finally {
      setChecking(false);
    }
  }, [app.id]);

  useEffect(() => {
    if (hasPorts) void run();
  }, [hasPorts, run]);

  return (
    <Section
      title='Servidores y puertos'
      aside={
        hasPorts ? (
          <Button size='compact-xs' variant='light' leftSection={<IconPlugConnected size={13} />} loading={checking} onClick={() => void run()}>
            Probar puertos
          </Button>
        ) : null
      }
    >
      <Stack gap='xs'>
        {error ? <Notice text={error} /> : null}
        {app.servers.length === 0 ? (
          <Text size='xs' c='dimmed'>
            Sin servidores registrados.
          </Text>
        ) : null}
        {app.servers.map((s) => {
          const env = APP_ENVIRONMENTS.find((e) => e.value === s.environment);
          const states = check?.servers.find((c) => c.id === s.id)?.ports;
          return (
            <Paper key={s.id} withBorder radius='sm' p='xs'>
              <Group gap='xs' mb={s.ports.length ? 6 : 0}>
                <Badge size='sm' variant='light' color={env?.color}>
                  {env?.label}
                </Badge>
                <Text size='sm' fw={600}>
                  {s.name}
                </Text>
                {s.name !== s.host ? (
                  <Text size='xs' c='dimmed'>
                    {s.host}
                  </Text>
                ) : null}
              </Group>
              <Stack gap={6}>
                {s.ports.map((p) => (
                  <PortRow
                    key={p.port}
                    port={p}
                    state={states?.find((x) => x.port === p.port)?.state}
                    checking={checking}
                    answersInPublic={s.environment === 'production' && !internetPorts.has(p.port) && answering.includes(p.port)}
                  />
                ))}
              </Stack>
            </Paper>
          );
        })}
        {check ? (
          <Text size='xs' c='dimmed'>
            Probado a las {timeOnly.format(new Date(check.checkedAt))} desde el servidor de {brandName()}, dentro de la red de la compañía. Que un puerto
            responda aquí no significa que se vea desde Internet.
            {check.publicCheck.status === 'checked'
              ? ' También se probó la dirección pública de producción desde esta misma red: es un indicio, no una prueba desde fuera.'
              : check.publicCheck.status === 'not-public'
                ? ' No se comparó con la dirección pública: desde esta red, la dirección web no lleva a Internet.'
                : ''}
          </Text>
        ) : null}
      </Stack>
    </Section>
  );
}

function ActivitySection({ app }: { app: InHouseApp }) {
  const [branch, setBranch] = useState(app.branches[0] ?? '');
  const [activity, setActivity] = useState<GithubActivity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getJson<{ activity: GithubActivity }>(`/api/it-dashboard/in-house-apps/${app.id}/github${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`)
        .then((r) => {
          if (cancelled) return;
          setActivity(r.activity);
          setError(null);
        })
        .catch((err) => !cancelled && setError(message(err)));
    setActivity(null);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [app.id, branch]);

  return (
    <Section
      title='Actividad en GitHub'
      aside={
        activity ? (
          <Text size='xs' c='dimmed'>
            Consultado a las {timeOnly.format(new Date(activity.fetchedAt))}
          </Text>
        ) : null
      }
    >
      <Stack gap='sm'>
        {app.branches.length > 1 ? <SegmentedControl size='xs' data={app.branches} value={branch} onChange={setBranch} /> : null}
        {error ? <Notice text={error} /> : null}
        {!activity && !error ? <Skeleton height={200} /> : null}
        {activity ? (
          <>
            {activity.runs.length ? (
              <Stack gap={4}>
                <Text size='xs' fw={700} c='dimmed'>
                  Pruebas y despliegues
                </Text>
                {activity.runs.slice(0, 5).map((r) => (
                  <Group key={r.id} gap='xs' wrap='nowrap' justify='space-between'>
                    <Anchor href={r.url} target='_blank' rel='noopener noreferrer' size='xs' lineClamp={1}>
                      {r.name} · {r.branch}
                    </Anchor>
                    <Group gap={6} wrap='nowrap' style={{ flexShrink: 0 }}>
                      <Text size='xs' c='dimmed' visibleFrom='sm'>
                        {when(r.createdAt)}
                      </Text>
                      <Badge size='xs' variant='light' color={RUN_STATE[r.state].color}>
                        {RUN_STATE[r.state].label}
                      </Badge>
                    </Group>
                  </Group>
                ))}
              </Stack>
            ) : null}
            {activity.pulls.length ? (
              <Stack gap={4}>
                <Text size='xs' fw={700} c='dimmed'>
                  Cambios en revisión
                </Text>
                {activity.pulls.slice(0, 5).map((p) => (
                  <Anchor key={p.number} href={p.url} target='_blank' rel='noopener noreferrer' size='xs' lineClamp={1}>
                    #{p.number} {p.title} → {p.base}
                    {p.draft ? ' (borrador)' : ''}
                  </Anchor>
                ))}
              </Stack>
            ) : null}
            <Stack gap={6}>
              <Text size='xs' fw={700} c='dimmed'>
                Últimos cambios
              </Text>
              {activity.commits.map((c) => (
                <div key={c.sha}>
                  <Anchor href={c.url} target='_blank' rel='noopener noreferrer' size='sm' lineClamp={2}>
                    {c.title}
                  </Anchor>
                  <Text size='xs' c='dimmed'>
                    {c.author} · {when(c.date)} · {c.sha}
                  </Text>
                </div>
              ))}
              {activity.commits.length === 0 ? (
                <Text size='xs' c='dimmed'>
                  Sin cambios en esta rama.
                </Text>
              ) : null}
            </Stack>
          </>
        ) : null}
      </Stack>
    </Section>
  );
}

/** Detail of an own application: what it is built with, where it runs and its live changes. */
export default function InHouseAppDetail({
  app,
  onBack,
  onEdit,
  onDeleted,
}: {
  app: InHouseApp;
  onBack: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!window.confirm(`¿Eliminar el aplicativo ${app.name} del tablero? También se borran sus servidores y puertos registrados. No se puede deshacer.`)) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/it-dashboard/in-house-apps/${app.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo eliminar el aplicativo.');
      onDeleted();
    } catch (err) {
      setError(message(err));
      setDeleting(false);
    }
  };

  return (
    <Stack gap='sm'>
      <Group justify='space-between'>
        <Button size='xs' variant='subtle' leftSection={<IconArrowLeft size={14} />} onClick={onBack}>
          Volver a los aplicativos
        </Button>
        <Group gap='xs'>
          <Button size='xs' variant='subtle' color='red' leftSection={<IconTrash size={14} />} loading={deleting} onClick={() => void remove()}>
            Eliminar
          </Button>
          <Button size='xs' variant='light' leftSection={<IconEdit size={14} />} onClick={onEdit}>
            Editar
          </Button>
        </Group>
      </Group>
      {error ? <Notice text={error} /> : null}
      <Group gap='md' wrap='nowrap' align='flex-start'>
        <InHouseAppIcon app={app} size={72} />
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Title order={4}>{app.name}</Title>
          <Text size='xs' c='dimmed'>
            {app.company || 'Todo el grupo'}
          </Text>
          {app.description ? <Text size='sm'>{app.description}</Text> : null}
          <Group gap='sm'>
            {app.url ? (
              <Anchor href={app.url} target='_blank' rel='noopener noreferrer' size='sm'>
                Abrir aplicativo <IconExternalLink size={12} />
              </Anchor>
            ) : null}
            {app.repository ? (
              <Anchor href={`https://github.com/${app.repository}`} target='_blank' rel='noopener noreferrer' size='sm'>
                {app.repository} <IconExternalLink size={12} />
              </Anchor>
            ) : null}
          </Group>
        </Stack>
      </Group>
      <Grid gutter='sm'>
        <Grid.Col span={{ base: 12, md: app.repository ? 6 : 12 }}>
          <Stack gap='sm'>
            <ServersSection app={app} />
            <StackSections app={app} />
          </Stack>
        </Grid.Col>
        {app.repository ? (
          <Grid.Col span={{ base: 12, md: 6 }}>
            <ActivitySection app={app} />
          </Grid.Col>
        ) : null}
      </Grid>
    </Stack>
  );
}
