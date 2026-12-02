'use client';

import type { ReactNode } from 'react';
import { Anchor, NumberInput, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconBriefcase } from '@tabler/icons-react';
import {
  SERVICE_PROVIDER_LIMITS,
  serviceProviderButtonLabel,
  type ServiceProvider,
  type ServiceProviderInput,
} from '../../lib/it-dashboard/serviceProvider';
import { formatDate, formatMoney, text } from './assetFormat';
import ProviderRecords, { type ProviderRecordsConfig } from './ProviderRecords';

type Form = Omit<ServiceProviderInput, 'monthlyCost'> & { monthlyCost: number | string };
type TextKey = 'name' | 'taxId' | 'contactName' | 'phone' | 'email' | 'website' | 'contractNumber';

const TEXT_FIELDS: Array<{ key: TextKey; label: string; placeholder?: string; required?: boolean }> = [
  { key: 'name', label: 'Nombre del proveedor', required: true },
  { key: 'taxId', label: 'NIT' },
  { key: 'contactName', label: 'Contacto' },
  { key: 'phone', label: 'Teléfono' },
  { key: 'email', label: 'Correo', placeholder: 'soporte@proveedor.com' },
  { key: 'website', label: 'Sitio web / portal', placeholder: 'https://…' },
  { key: 'contractNumber', label: 'Número de contrato' },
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

const config: ProviderRecordsConfig<ServiceProvider, Form> = {
  endpoint: '/api/it-dashboard/service-providers',
  noun: 'ningún proveedor de servicio',
  addLabel: 'Crear proveedor',
  icon: <IconBriefcase size={16} />,
  buttonLabel: serviceProviderButtonLabel,
  summary: (p) => [p.name, p.service].filter(Boolean).join(' · '),
  emptyForm: () => ({
    label: '',
    name: '',
    taxId: '',
    service: '',
    contactName: '',
    phone: '',
    email: '',
    website: '',
    contractNumber: '',
    monthlyCost: '',
    startDate: '',
    endDate: '',
    notes: '',
  }),
  toForm: (p) => ({ ...p, monthlyCost: p.monthlyCost ?? '' }),
  toBody: (f) => ({ ...f, monthlyCost: f.monthlyCost === '' ? null : f.monthlyCost }),
  renderView: (p) => (
    <Stack gap='md'>
      <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }} spacing='md' verticalSpacing='sm'>
        <KeyValue label='Proveedor' value={p.name} />
        <KeyValue label='NIT' value={text(p.taxId)} />
        <KeyValue label='Contacto' value={text(p.contactName)} />
        <KeyValue label='Teléfono' value={text(p.phone)} />
        <KeyValue label='Correo' value={text(p.email)} />
        <KeyValue
          label='Sitio web'
          value={
            p.website ? (
              <Anchor href={p.website} target='_blank' rel='noopener noreferrer' size='sm'>
                {p.website}
              </Anchor>
            ) : (
              '—'
            )
          }
        />
        <KeyValue label='Contrato' value={text(p.contractNumber)} />
        <KeyValue label='Costo mensual' value={p.monthlyCost == null ? '—' : formatMoney(p.monthlyCost)} />
        <KeyValue label='Vigencia' value={p.startDate || p.endDate ? `${formatDate(p.startDate || null)} – ${formatDate(p.endDate || null)}` : '—'} />
      </SimpleGrid>
      <KeyValue label='Servicio que ofrece' value={text(p.service)} />
      <KeyValue label='Observaciones' value={text(p.notes)} />
    </Stack>
  ),
  renderForm: (form, set, errors) => (
    <>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        {TEXT_FIELDS.map((f) => (
          <TextInput
            key={f.key}
            label={f.label}
            required={f.required}
            placeholder={f.placeholder}
            value={form[f.key]}
            maxLength={SERVICE_PROVIDER_LIMITS[f.key]}
            error={errors[f.key]}
            onChange={(e) => set({ [f.key]: e.currentTarget.value } as Partial<Form>)}
          />
        ))}
        <NumberInput
          label='Costo mensual'
          min={0}
          prefix='$ '
          thousandSeparator='.'
          decimalSeparator=','
          value={form.monthlyCost}
          error={errors.monthlyCost}
          onChange={(v) => set({ monthlyCost: v })}
        />
        <TextInput type='date' label='Inicio del contrato' value={form.startDate} error={errors.startDate} onChange={(e) => set({ startDate: e.currentTarget.value })} />
        <TextInput type='date' label='Fin del contrato' value={form.endDate} error={errors.endDate} onChange={(e) => set({ endDate: e.currentTarget.value })} />
      </SimpleGrid>
      <Textarea
        label='Servicio que ofrece'
        placeholder='Soporte de impresoras, mantenimiento de aires, vigilancia, cableado…'
        autosize
        minRows={2}
        maxLength={SERVICE_PROVIDER_LIMITS.service}
        value={form.service}
        error={errors.service}
        onChange={(e) => set({ service: e.currentTarget.value })}
      />
      <Textarea
        label='Observaciones'
        autosize
        minRows={2}
        maxLength={SERVICE_PROVIDER_LIMITS.notes}
        value={form.notes}
        error={errors.notes}
        onChange={(e) => set({ notes: e.currentTarget.value })}
      />
    </>
  ),
};

/** Providers window → service providers: several per company. */
export default function ServiceProvidersPanel({ companyId }: { companyId: number | null }) {
  return <ProviderRecords companyId={companyId} config={config} />;
}
