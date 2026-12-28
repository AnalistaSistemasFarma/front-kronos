'use client';

import { useRef, useState } from 'react';
import { ActionIcon, Alert, Button, Group, Paper, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconAlertCircle, IconArrowLeft, IconBrandGithub, IconDeviceFloppy, IconPhoto, IconPlus, IconServer, IconTrash } from '@tabler/icons-react';
import {
  APP_ENVIRONMENTS,
  APP_ICONS,
  APP_LIMITS,
  APP_LOGO_SIDE,
  MAX_APP_PORTS,
  MAX_APP_SERVERS,
  PORT_EXPOSURES,
  PORT_LABEL_MAX,
  type AppIcon,
  type InHouseApp,
  type InHouseAppErrors,
  type PortExposure,
} from '../../lib/it-dashboard/inHouseApps';
import InHouseAppIcon from './InHouseAppIcon';
import { brandName } from '../../lib/brand/config';

interface PortForm {
  key: number;
  port: string;
  label: string;
  exposure: PortExposure;
}

interface ServerForm {
  key: number;
  environment: string;
  name: string;
  host: string;
  ports: PortForm[];
}

/** Shrinks the logo in the browser and keeps its transparency (PNG). */
async function shrinkLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      i.src = url;
    });
    const side = Math.max(img.width, img.height);
    if (!side) throw new Error('No se pudo leer la imagen.');
    const scale = Math.min(1, APP_LOGO_SIDE / side);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('El navegador no permite procesar la imagen.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const COMBOBOX = { zIndex: 500, withinPortal: true } as const;

/** Register / edit form of an own application. */
export default function InHouseAppForm({
  initial,
  companies,
  onCancel,
  onSaved,
}: {
  initial: InHouseApp | null;
  companies: Array<{ id: number; name: string }>;
  onCancel: () => void;
  onSaved: (item: InHouseApp) => void;
}) {
  const [form, setForm] = useState(() => ({
    companyId: initial?.companyId ? String(initial.companyId) : '',
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    icon: (initial?.icon ?? 'app') as AppIcon,
    logo: initial?.logo ?? '',
    url: initial?.url ?? '',
    repository: initial?.repository ?? '',
    branches: initial?.branches.join(', ') ?? '',
    languages: initial?.languages.join(', ') ?? '',
    dependencies: initial?.dependencies.join(', ') ?? '',
  }));
  const nextKey = useRef(0);
  const [servers, setServers] = useState<ServerForm[]>(() =>
    (initial?.servers ?? []).map((s) => ({
      key: nextKey.current++,
      environment: s.environment,
      name: s.name,
      host: s.host,
      ports: s.ports.map((p) => ({ key: nextKey.current++, port: String(p.port), label: p.label, exposure: p.exposure })),
    }))
  );
  const [errors, setErrors] = useState<InHouseAppErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((cur) => ({ ...cur, [key]: value }));
  const setServer = (key: number, patch: Partial<ServerForm>) =>
    setServers((cur) => cur.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const setPort = (server: ServerForm, key: number, patch: Partial<PortForm>) =>
    setServer(server.key, { ports: server.ports.map((p) => (p.key === key ? { ...p, ...patch } : p)) });

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    try {
      const logo = await shrinkLogo(file);
      setErrors((cur) => ({ ...cur, logo: undefined }));
      set('logo', logo);
    } catch (err) {
      setErrors((cur) => ({ ...cur, logo: err instanceof Error ? err.message : 'No se pudo leer la imagen.' }));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      const res = await fetch(initial ? `/api/it-dashboard/in-house-apps/${initial.id}` : '/api/it-dashboard/in-house-apps', {
        method: initial ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          companyId: form.companyId ? Number(form.companyId) : null,
          servers: servers.map(({ environment, name, host, ports }) => ({
            environment,
            name,
            host,
            ports: ports.map(({ port, label, exposure }) => ({ port, label, exposure })),
          })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.fields) setErrors(json.fields as InHouseAppErrors);
        throw new Error(`${json.error ?? 'No se pudo guardar el aplicativo.'}${json.detail ? ` Detalle: ${json.detail}` : ''}`);
      }
      onSaved(json.item as InHouseApp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      {error ? (
        <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' title='Error'>
          {error}
        </Alert>
      ) : null}

      <Group gap='md' align='center'>
        <InHouseAppIcon app={{ icon: form.icon, logo: form.logo, name: form.name || 'el aplicativo' }} size={72} />
        <Stack gap={4}>
          <Group gap='xs'>
            <Button size='xs' variant='light' leftSection={<IconPhoto size={14} />} onClick={() => fileInput.current?.click()}>
              {form.logo ? 'Cambiar logo' : 'Subir logo'}
            </Button>
            {form.logo ? (
              <Button size='xs' variant='subtle' color='red' onClick={() => set('logo', '')}>
                Quitar
              </Button>
            ) : null}
          </Group>
          <Text size='xs' c={errors.logo ? 'red' : 'dimmed'}>
            {errors.logo ?? 'Sin logo se usa el icono que elija.'}
          </Text>
        </Stack>
        <input
          ref={fileInput}
          type='file'
          accept='image/png,image/jpeg,image/webp,image/svg+xml'
          hidden
          aria-label='Logo del aplicativo'
          onChange={(e) => void pickLogo(e.currentTarget.files?.[0])}
        />
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <TextInput
          label='Nombre'
          required
          value={form.name}
          maxLength={APP_LIMITS.name}
          error={errors.name}
          onChange={(e) => set('name', e.currentTarget.value)}
        />
        <Select
          label='Icono'
          data={APP_ICONS.map((i) => ({ value: i.value, label: i.label }))}
          value={form.icon}
          onChange={(v) => set('icon', (v ?? 'app') as AppIcon)}
          allowDeselect={false}
          comboboxProps={COMBOBOX}
        />
        <Select
          label='Empresa'
          placeholder='Todo el grupo'
          data={companies.map((c) => ({ value: String(c.id), label: c.name }))}
          value={form.companyId || null}
          onChange={(v) => set('companyId', v ?? '')}
          error={errors.companyId}
          clearable
          searchable
          comboboxProps={COMBOBOX}
        />
        <TextInput
          label='Dirección web'
          placeholder='https://…'
          value={form.url}
          maxLength={APP_LIMITS.url}
          error={errors.url}
          onChange={(e) => set('url', e.currentTarget.value)}
        />
        <Textarea
          label='Descripción'
          autosize
          minRows={2}
          value={form.description}
          maxLength={APP_LIMITS.description}
          error={errors.description}
          onChange={(e) => set('description', e.currentTarget.value)}
          style={{ gridColumn: '1 / -1' }}
        />
        <TextInput
          label='Repositorio de GitHub'
          placeholder='propietario/nombre'
          leftSection={<IconBrandGithub size={16} />}
          value={form.repository}
          error={errors.repository}
          onChange={(e) => set('repository', e.currentTarget.value)}
        />
        <TextInput
          label='Ramas que se muestran'
          description='Separadas por coma. Vacío: la rama principal'
          placeholder='main, testing'
          value={form.branches}
          error={errors.branches}
          onChange={(e) => set('branches', e.currentTarget.value)}
        />
        <TextInput
          label='Lenguajes de programación'
          description='Separados por coma. Vacío: se toman de GitHub'
          placeholder='TypeScript, SQL'
          value={form.languages}
          error={errors.languages}
          onChange={(e) => set('languages', e.currentTarget.value)}
        />
        <TextInput
          label='Dependencias'
          description='Separadas por coma. Con repositorio se leen de GitHub'
          placeholder='SQL Server, Next.js'
          value={form.dependencies}
          error={errors.dependencies}
          onChange={(e) => set('dependencies', e.currentTarget.value)}
        />
      </SimpleGrid>

      <Group justify='space-between' mt='xs'>
        <Group gap={6}>
          <IconServer size={16} />
          <Text fw={600} size='sm'>
            Servidores y puertos
          </Text>
        </Group>
        <Button
          size='xs'
          variant='light'
          leftSection={<IconPlus size={14} />}
          disabled={servers.length >= MAX_APP_SERVERS}
          onClick={() => setServers((cur) => [...cur, { key: nextKey.current++, environment: 'production', name: '', host: '', ports: [] }])}
        >
          Agregar servidor
        </Button>
      </Group>
      {errors.servers ? (
        <Text size='xs' c='red'>
          {errors.servers}
        </Text>
      ) : null}
      {servers.map((s, i) => (
        <Paper key={s.key} withBorder radius='sm' p='xs'>
          <Group justify='space-between' mb={4}>
            <Text size='xs' c='dimmed'>
              Servidor {i + 1}
            </Text>
            <ActionIcon
              size='sm'
              variant='subtle'
              color='red'
              aria-label={`Quitar servidor ${i + 1}`}
              onClick={() => setServers((cur) => cur.filter((x) => x.key !== s.key))}
            >
              <IconTrash size={14} />
            </ActionIcon>
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='xs'>
            <Select
              label='Ambiente'
              data={APP_ENVIRONMENTS.map((e) => ({ value: e.value, label: e.label }))}
              value={s.environment}
              onChange={(v) => setServer(s.key, { environment: v ?? 'production' })}
              allowDeselect={false}
              comboboxProps={COMBOBOX}
            />
            <TextInput label='Nombre del servidor' value={s.name} maxLength={120} onChange={(e) => setServer(s.key, { name: e.currentTarget.value })} />
            <TextInput label='IP o nombre de equipo' required value={s.host} onChange={(e) => setServer(s.key, { host: e.currentTarget.value })} />
          </SimpleGrid>
          <Text size='sm' fw={500} mt='xs'>
            Puertos
          </Text>
          <Text size='xs' c='dimmed'>
            Indique desde dónde se accede a cada puerto. {brandName()} no lo deduce del número.
          </Text>
          <Stack gap='xs' mt={6}>
            {s.ports.map((p) => (
              <Group key={p.key} gap='xs' align='center'>
                <TextInput
                  w={84}
                  inputMode='numeric'
                  maxLength={5}
                  placeholder='8445'
                  aria-label='Número de puerto'
                  value={p.port}
                  onChange={(e) => setPort(s, p.key, { port: e.currentTarget.value })}
                />
                <TextInput
                  style={{ flex: '1 1 130px' }}
                  maxLength={PORT_LABEL_MAX}
                  placeholder='Descripción'
                  aria-label={`Descripción del puerto ${p.port}`}
                  value={p.label}
                  onChange={(e) => setPort(s, p.key, { label: e.currentTarget.value })}
                />
                <Select
                  style={{ flex: '1 1 170px' }}
                  aria-label={`Desde dónde se accede al puerto ${p.port}`}
                  data={PORT_EXPOSURES.map((e) => ({ value: e.value, label: e.label }))}
                  value={p.exposure}
                  onChange={(v) => setPort(s, p.key, { exposure: (v ?? 'internal') as PortExposure })}
                  allowDeselect={false}
                  comboboxProps={COMBOBOX}
                />
                <ActionIcon
                  variant='subtle'
                  color='red'
                  aria-label={`Quitar puerto ${p.port}`}
                  onClick={() => setServer(s.key, { ports: s.ports.filter((x) => x.key !== p.key) })}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
            <Button
              size='compact-sm'
              variant='subtle'
              leftSection={<IconPlus size={14} />}
              disabled={s.ports.length >= MAX_APP_PORTS}
              onClick={() => setServer(s.key, { ports: [...s.ports, { key: nextKey.current++, port: '', label: '', exposure: 'internal' }] })}
              style={{ alignSelf: 'flex-start' }}
            >
              Agregar puerto
            </Button>
          </Stack>
        </Paper>
      ))}

      <Group justify='flex-end' gap='xs' mt='xs'>
        <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={onCancel} disabled={saving}>
          Volver
        </Button>
        <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => void save()} loading={saving}>
          {initial ? 'Guardar cambios' : 'Registrar'}
        </Button>
      </Group>
    </Stack>
  );
}
