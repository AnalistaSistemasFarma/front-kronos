'use client';

import { useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Button, Divider, Group, Radio, Select, SimpleGrid, Stack, Text, TextInput, Textarea, Tooltip } from '@mantine/core';
import { IconNetwork, IconPlus, IconTrash, IconWorld } from '@tabler/icons-react';
import {
  CHANNEL_TYPES,
  CONNECTION_TYPES,
  DEVICE_OWNERSHIP,
  EMPTY_INTERNET_INPUT,
  INTERNET_FIELD_LIMITS,
  MAX_SECONDARY_IPS,
  channelLabel,
  connectionLabel,
  internetButtonLabel,
  ownershipLabel,
  type CompanyInternet,
  type CompanyInternetInput,
} from '../../lib/it-dashboard/internet';
import { isIpAddress } from '../../lib/it-dashboard/server';
import { text } from './assetFormat';
import ProviderRecords, { type FieldErrors, type ProviderRecordsConfig } from './ProviderRecords';
import { ProviderContactButton, ProviderContactFields } from './ProviderContact';

type TextKey = 'provider' | 'subnetMask' | 'gateway' | 'dnsServers' | 'dns2' | 'bandwidth';

const TEXT_FIELDS: Array<{ key: TextKey; label: string; placeholder: string }> = [
  { key: 'provider', label: 'Proveedor de internet', placeholder: 'Claro, Movistar, ETB…' },
  { key: 'subnetMask', label: 'Máscara', placeholder: '255.255.255.248' },
  { key: 'gateway', label: 'Gateway', placeholder: '190.0.0.9' },
  { key: 'dnsServers', label: 'DNS 1', placeholder: '8.8.8.8' },
  { key: 'dns2', label: 'DNS 2', placeholder: '1.1.1.1' },
  { key: 'bandwidth', label: 'Ancho de banda', placeholder: '300 Mbps' },
];

function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Stack gap={0} style={{ minWidth: 0 }}>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text size='sm' style={{ wordBreak: 'break-word' }} component='div'>
        {value}
      </Text>
    </Stack>
  );
}

/**
 * Public IPs of the channel (2026-12-01): «Agregar IP» adds more, the radio
 * marks the main one (stored in publicIp), the rest are secondary.
 */
function PublicIpsField({
  form,
  set,
  errors,
}: {
  form: CompanyInternetInput;
  set: (patch: Partial<CompanyInternetInput>) => void;
  errors: FieldErrors;
}) {
  const [draft, setDraft] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const all = [form.publicIp, ...form.secondaryIps].filter(Boolean);

  const update = (list: string[], main: string) =>
    set({ publicIp: main, secondaryIps: list.filter((ip) => ip !== main) });

  const add = () => {
    const ip = draft.trim();
    if (!ip) return;
    if (!isIpAddress(ip)) return setLocal('Dirección IP no válida');
    if (all.includes(ip)) return setLocal('Esa IP ya está en la lista');
    if (all.length > MAX_SECONDARY_IPS) return setLocal('Llegó al máximo de IP');
    const list = [...all, ip];
    update(list, form.publicIp || ip);
    setDraft('');
    setLocal(null);
  };

  return (
    <Stack gap={6} style={{ gridColumn: '1 / -1' }}>
      <Text size='sm' fw={500}>
        IP públicas
      </Text>
      {all.length ? (
        <Radio.Group value={form.publicIp} onChange={(main) => update(all, main)}>
          <Stack gap={4}>
            {all.map((ip) => (
              <Group key={ip} gap='xs' wrap='nowrap'>
                <Radio value={ip} label={ip} />
                <Badge size='xs' variant='light' color={ip === form.publicIp ? 'blue' : 'gray'}>
                  {ip === form.publicIp ? 'Principal' : 'Secundaria'}
                </Badge>
                <Tooltip label='Quitar IP' withArrow>
                  <ActionIcon
                    size='sm'
                    variant='subtle'
                    color='red'
                    aria-label={`Quitar ${ip}`}
                    onClick={() => {
                      const list = all.filter((v) => v !== ip);
                      update(list, ip === form.publicIp ? (list[0] ?? '') : form.publicIp);
                    }}
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            ))}
          </Stack>
        </Radio.Group>
      ) : (
        <Text size='xs' c='dimmed'>
          Aún no hay IP públicas. La primera que agregue queda como principal.
        </Text>
      )}
      <Group gap='xs' align='flex-start' wrap='nowrap'>
        <TextInput
          size='xs'
          placeholder='190.0.0.10'
          value={draft}
          error={local ?? errors.publicIp ?? errors.secondaryIps}
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            setLocal(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          style={{ flex: 1 }}
        />
        <Button size='xs' variant='light' leftSection={<IconPlus size={14} />} onClick={add} disabled={!draft.trim()}>
          Agregar IP
        </Button>
      </Group>
    </Stack>
  );
}

const config: ProviderRecordsConfig<CompanyInternet, CompanyInternetInput> = {
  endpoint: '/api/it-dashboard/internet',
  noun: 'ningún canal de internet',
  addLabel: 'Agregar canal',
  icon: <IconWorld size={16} />,
  buttonLabel: internetButtonLabel,
  summary: (i) => [i.label || i.provider, i.bandwidth].filter(Boolean).join(' · '),
  emptyForm: () => ({ ...EMPTY_INTERNET_INPUT, secondaryIps: [] }),
  toForm: (i) => ({
    label: i.label,
    provider: i.provider,
    publicIp: i.publicIp,
    subnetMask: i.subnetMask,
    gateway: i.gateway,
    dnsServers: i.dnsServers,
    dns2: i.dns2,
    bandwidth: i.bandwidth,
    channelType: i.channelType,
    connectionType: i.connectionType,
    notes: i.notes,
    secondaryIps: [...i.secondaryIps],
    deviceBrand: i.deviceBrand,
    deviceReference: i.deviceReference,
    deviceSerial: i.deviceSerial,
    deviceOwnership: i.deviceOwnership,
    providerTaxId: i.providerTaxId,
    contactName: i.contactName,
    contactPhone: i.contactPhone,
    contactEmail: i.contactEmail,
  }),
  toBody: (f) => ({ ...f }),
  renderView: (i) => (
    <Stack gap='md'>
      <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }} spacing='md' verticalSpacing='sm'>
        {i.label ? <KeyValue label='Nombre del canal' value={i.label} /> : null}
        <KeyValue label='IP pública principal' value={text(i.publicIp)} />
        <KeyValue label='IP secundarias' value={i.secondaryIps.length ? i.secondaryIps.join(', ') : '—'} />
        {TEXT_FIELDS.map((f) => (
          <KeyValue key={f.key} label={f.label} value={text(i[f.key])} />
        ))}
        <KeyValue label='Tipo de canal' value={channelLabel(i.channelType) || '—'} />
        <KeyValue label='Conexión' value={connectionLabel(i.connectionType) || '—'} />
        <Group justify='flex-end' align='flex-end' style={{ gridColumn: 'span 2' }}>
          <ProviderContactButton provider={i.provider} contact={i} />
        </Group>
      </SimpleGrid>
      <Divider label='Hardware asociado al servicio' labelPosition='left' />
      <SimpleGrid cols={{ base: 1, xs: 2, sm: 4 }} spacing='md'>
        <KeyValue label='Marca' value={text(i.deviceBrand)} />
        <KeyValue label='Referencia' value={text(i.deviceReference)} />
        <KeyValue label='Serial' value={text(i.deviceSerial)} />
        <KeyValue label='Tipo' value={ownershipLabel(i.deviceOwnership) || '—'} />
      </SimpleGrid>
      <KeyValue label='Observaciones' value={text(i.notes)} />
    </Stack>
  ),
  renderForm: (form, set, errors) => (
    <>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <TextInput
          label='Nombre del canal'
          description='Texto del botón (opcional)'
          placeholder='Canal principal, respaldo, sede Funza…'
          value={form.label}
          maxLength={INTERNET_FIELD_LIMITS.label}
          error={errors.label}
          onChange={(e) => set({ label: e.currentTarget.value })}
          style={{ gridColumn: '1 / -1' }}
        />
        <PublicIpsField form={form} set={set} errors={errors} />
        {TEXT_FIELDS.map((f) => (
          <TextInput
            key={f.key}
            label={f.label}
            placeholder={f.placeholder}
            value={form[f.key]}
            maxLength={INTERNET_FIELD_LIMITS[f.key]}
            error={errors[f.key]}
            onChange={(e) => set({ [f.key]: e.currentTarget.value } as Partial<CompanyInternetInput>)}
          />
        ))}
        <Select
          label='Tipo de canal'
          placeholder='Elija'
          data={[...CHANNEL_TYPES]}
          value={form.channelType || null}
          onChange={(v) => set({ channelType: (v ?? '') as CompanyInternetInput['channelType'] })}
          error={errors.channelType}
          clearable
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
        <Select
          label='Conexión'
          placeholder='Elija'
          data={[...CONNECTION_TYPES]}
          value={form.connectionType || null}
          onChange={(v) => set({ connectionType: (v ?? '') as CompanyInternetInput['connectionType'] })}
          error={errors.connectionType}
          clearable
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
      </SimpleGrid>
      <Divider
        label={
          <Group gap={4}>
            <IconNetwork size={14} />
            <span>Hardware asociado al servicio</span>
          </Group>
        }
        labelPosition='left'
      />
      <SimpleGrid cols={{ base: 1, sm: 4 }} spacing='sm'>
        <TextInput label='Marca' placeholder='Huawei, ZTE…' value={form.deviceBrand} maxLength={INTERNET_FIELD_LIMITS.deviceBrand} error={errors.deviceBrand} onChange={(e) => set({ deviceBrand: e.currentTarget.value })} />
        <TextInput label='Referencia' value={form.deviceReference} maxLength={INTERNET_FIELD_LIMITS.deviceReference} error={errors.deviceReference} onChange={(e) => set({ deviceReference: e.currentTarget.value })} />
        <TextInput label='Serial' value={form.deviceSerial} maxLength={INTERNET_FIELD_LIMITS.deviceSerial} error={errors.deviceSerial} onChange={(e) => set({ deviceSerial: e.currentTarget.value })} />
        <Select
          label='Tipo'
          placeholder='Elija'
          data={[...DEVICE_OWNERSHIP]}
          value={form.deviceOwnership || null}
          onChange={(v) => set({ deviceOwnership: (v ?? '') as CompanyInternetInput['deviceOwnership'] })}
          error={errors.deviceOwnership}
          clearable
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
      </SimpleGrid>
      <Textarea
        label='Observaciones'
        placeholder='Número de contrato, soporte del proveedor, sede…'
        autosize
        minRows={2}
        maxRows={5}
        value={form.notes}
        maxLength={INTERNET_FIELD_LIMITS.notes}
        error={errors.notes}
        onChange={(e) => set({ notes: e.currentTarget.value })}
      />
      <ProviderContactFields form={form} set={set} errors={errors} />
    </>
  ),
};

/** Proveedores → Internet: several channels per company. */
export default function InternetPanel({ companyId }: { companyId: number | null }) {
  return <ProviderRecords companyId={companyId} config={config} />;
}
