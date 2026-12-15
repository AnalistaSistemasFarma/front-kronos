'use client';

/**
 * Administration -> Users -> Security (2026-12-10): account lockout, session and password
 * policy settings, with the change history (who, when, old -> new). Server gate:
 * lib/auth/account-security/access.ts. Catalog and bounds: lib/auth/account-security/settings.ts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { IconAlertCircle, IconDeviceFloppy, IconHistory, IconInfoCircle, IconRestore } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import {
  DEFAULT_SECURITY_SETTINGS,
  SECURITY_SETTING_DEFINITIONS,
  SETTING_GROUP_LABELS,
  type SecuritySettings,
  type SettingDefinition,
} from '@/lib/auth/account-security/settings';

interface AuditEntry {
  id: number;
  settingKey: string;
  oldValue: string | null;
  newValue: string | null;
  changedBy: string;
  changedAt: string;
}

const LABEL_BY_COLUMN = new Map(SECURITY_SETTING_DEFINITIONS.map((d) => [d.column, d]));

function displayValue(def: SettingDefinition | undefined, value: string | null): string {
  if (value === null) return '—';
  if (def?.spec.kind === 'boolean') return value === 'true' ? 'Sí' : 'No';
  return value;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export default function SecuritySettingsPanel() {
  const [saved, setSaved] = useState<SecuritySettings | null>(null);
  const [form, setForm] = useState<SecuritySettings | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/administration/security-settings', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'No se pudo cargar la configuración de seguridad');
      setSaved(body.settings);
      setForm(body.settings);
      setAudit(Array.isArray(body.audit) ? body.audit : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar la configuración de seguridad');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = useMemo(() => {
    if (!saved || !form) return {} as Partial<SecuritySettings>;
    const out: Record<string, number | boolean> = {};
    for (const def of SECURITY_SETTING_DEFINITIONS) {
      if (form[def.key] !== saved[def.key]) out[def.key] = form[def.key];
    }
    return out as Partial<SecuritySettings>;
  }, [saved, form]);
  const changedCount = Object.keys(changed).length;

  const save = async () => {
    if (!changedCount) return;
    setSaving(true);
    try {
      const res = await fetch('/api/administration/security-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changed),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'No se pudo guardar');
      toast.success(`Configuración guardada (${body.changes?.length ?? 0} cambio(s)). Aplica en menos de un minuto.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  const setValue = (def: SettingDefinition, value: number | boolean) => {
    setForm((prev) => (prev ? { ...prev, [def.key]: value } : prev));
  };

  if (loading && !form) {
    return (
      <Card withBorder radius='md' p='lg'>
        <Group justify='center'>
          <Loader size='sm' />
          <Text size='sm' c='dimmed'>
            Cargando configuración de seguridad…
          </Text>
        </Group>
      </Card>
    );
  }

  if (error || !form) {
    return (
      <Alert color='red' icon={<IconAlertCircle size={16} />} title='Error'>
        {error || 'No se pudo cargar la configuración de seguridad'}
      </Alert>
    );
  }

  const groups: SettingDefinition['group'][] = ['lockout', 'session', 'password'];

  return (
    <Stack gap='sm'>
      <Alert color='blue' variant='light' icon={<IconInfoCircle size={16} />}>
        <Text size='sm'>
          El bloqueo por intentos fallidos aplica al ingreso con <strong>correo y contraseña</strong> (y al de proveedores
          con NIT). El ingreso con <strong>Microsoft (Entra ID)</strong> y con <strong>biométrico</strong> tiene sus
          propios factores; solo se bloquea también si activa la opción correspondiente. Las llaves de API de los
          agentes e integraciones no usan estas reglas.
        </Text>
      </Alert>

      {groups.map((group) => (
        <Card key={group} withBorder radius='md' p='md'>
          <Title order={4} mb='sm' style={{ fontSize: '1rem' }}>
            {SETTING_GROUP_LABELS[group]}
          </Title>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='md'>
            {SECURITY_SETTING_DEFINITIONS.filter((d) => d.group === group).map((def) => {
              const isChanged = def.key in changed;
              const isDefault = form[def.key] === DEFAULT_SECURITY_SETTINGS[def.key];
              const badge = isChanged ? (
                <Badge size='xs' color='orange' variant='light'>
                  sin guardar
                </Badge>
              ) : !isDefault ? (
                <Badge size='xs' color='gray' variant='light'>
                  personalizado
                </Badge>
              ) : null;
              if (def.spec.kind === 'boolean') {
                return (
                  <Box key={def.key}>
                    <Switch
                      checked={Boolean(form[def.key])}
                      onChange={(e) => setValue(def, e.currentTarget.checked)}
                      label={
                        <Group gap={6} wrap='wrap'>
                          <span>{def.label}</span>
                          {badge}
                        </Group>
                      }
                      description={def.help}
                    />
                  </Box>
                );
              }
              return (
                <NumberInput
                  key={def.key}
                  label={
                    <Group gap={6} wrap='wrap' component='span'>
                      <span>{def.label}</span>
                      {badge}
                    </Group>
                  }
                  description={`${def.help} Rango: ${def.spec.min} a ${def.spec.max}. Por defecto: ${DEFAULT_SECURITY_SETTINGS[def.key]}.`}
                  value={form[def.key] as number}
                  min={def.spec.min}
                  max={def.spec.max}
                  step={1}
                  allowDecimal={false}
                  allowNegative={false}
                  clampBehavior='strict'
                  onChange={(v) => setValue(def, typeof v === 'number' ? v : Number(v) || 0)}
                />
              );
            })}
          </SimpleGrid>
        </Card>
      ))}

      <Card withBorder radius='md' p='md'>
        <Group justify='space-between' wrap='wrap' gap='sm'>
          <Text size='sm' c='dimmed'>
            {changedCount ? `${changedCount} cambio(s) sin guardar.` : 'Sin cambios pendientes.'}
          </Text>
          <Group gap='xs' wrap='wrap'>
            <Button
              variant='default'
              leftSection={<IconRestore size={16} />}
              onClick={() => setForm({ ...DEFAULT_SECURITY_SETTINGS })}
              disabled={saving}
            >
              Valores por defecto
            </Button>
            <Button variant='default' onClick={() => setForm(saved)} disabled={saving || !changedCount}>
              Descartar
            </Button>
            <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => void save()} loading={saving} disabled={!changedCount}>
              Guardar
            </Button>
          </Group>
        </Group>
      </Card>

      <Card withBorder radius='md' p='md'>
        <Group gap='xs' mb='sm'>
          <IconHistory size={16} />
          <Title order={4} style={{ fontSize: '1rem' }}>
            Historial de cambios
          </Title>
        </Group>
        {audit.length === 0 ? (
          <Text size='sm' c='dimmed'>
            Todavía no hay cambios registrados: rigen los valores por defecto.
          </Text>
        ) : (
          <Box style={{ overflowX: 'auto' }}>
            <Table striped highlightOnHover verticalSpacing='xs' style={{ minWidth: 560 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Fecha</Table.Th>
                  <Table.Th>Ajuste</Table.Th>
                  <Table.Th>Anterior</Table.Th>
                  <Table.Th>Nuevo</Table.Th>
                  <Table.Th>Quién</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {audit.map((a) => {
                  const def = LABEL_BY_COLUMN.get(a.settingKey);
                  return (
                    <Table.Tr key={a.id}>
                      <Table.Td>
                        <Text size='xs'>{formatDate(a.changedAt)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='xs'>{def?.label ?? a.settingKey}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='xs'>{displayValue(def, a.oldValue)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='xs' fw={600}>
                          {displayValue(def, a.newValue)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='xs' style={{ wordBreak: 'break-all' }}>
                          {a.changedBy}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Box>
        )}
      </Card>
    </Stack>
  );
}
