'use client';

import { useState, type ReactNode } from 'react';
import { Anchor, Button, Divider, Group, Popover, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { IconAddressBook } from '@tabler/icons-react';
import {
  PROVIDER_CONTACT_LIMITS,
  hasProviderContact,
  type ProviderContact,
} from '../../lib/it-dashboard/providerContact';
import type { FieldErrors } from './ProviderRecords';

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={0}>
      <Text size='10px' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text size='sm' component='div' style={{ wordBreak: 'break-word' }}>
        {children}
      </Text>
    </Stack>
  );
}

/**
 * Small «Contacto» button: opens a preview with the provider's NIT and basic
 * contact data. Editing is done from the record's «Editar» button.
 */
export function ProviderContactButton({ provider, contact }: { provider: string; contact: ProviderContact }) {
  const [opened, setOpened] = useState(false);
  const filled = hasProviderContact(contact);
  return (
    <Popover opened={opened} onChange={setOpened} width={300} position='bottom-end' withArrow shadow='md' zIndex={500}>
      <Popover.Target>
        <Button
          size='compact-xs'
          variant={filled ? 'light' : 'subtle'}
          color={filled ? 'blue' : 'gray'}
          leftSection={<IconAddressBook size={14} />}
          onClick={() => setOpened((o) => !o)}
        >
          Contacto
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap='xs'>
          <Text fw={700} size='sm'>
            {provider || 'Proveedor'}
          </Text>
          {filled ? (
            <>
              <Line label='NIT'>{contact.providerTaxId || '—'}</Line>
              <Line label='Contacto'>{contact.contactName || '—'}</Line>
              <Line label='Teléfono'>
                {contact.contactPhone ? <Anchor href={`tel:${contact.contactPhone.replace(/[^0-9+]/g, '')}`}>{contact.contactPhone}</Anchor> : '—'}
              </Line>
              <Line label='Correo'>
                {contact.contactEmail ? <Anchor href={`mailto:${contact.contactEmail}`}>{contact.contactEmail}</Anchor> : '—'}
              </Line>
            </>
          ) : (
            <Text size='xs' c='dimmed'>
              Aún no hay datos de contacto. Agréguelos con el botón «Editar».
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Contact fields inside the «Editar» form of an internet channel or telephone service. */
export function ProviderContactFields<F extends ProviderContact>({
  form,
  set,
  errors,
}: {
  form: F;
  set: (patch: Partial<F>) => void;
  errors: FieldErrors;
}) {
  return (
    <>
      <Divider
        label={
          <Group gap={4}>
            <IconAddressBook size={14} />
            <span>Contacto del proveedor</span>
          </Group>
        }
        labelPosition='left'
      />
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <TextInput
          label='NIT'
          placeholder='900.123.456-7'
          value={form.providerTaxId}
          maxLength={PROVIDER_CONTACT_LIMITS.providerTaxId}
          error={errors.providerTaxId}
          onChange={(e) => set({ providerTaxId: e.currentTarget.value } as Partial<F>)}
        />
        <TextInput
          label='Nombre del contacto'
          placeholder='Ejecutivo de cuenta o mesa de soporte'
          value={form.contactName}
          maxLength={PROVIDER_CONTACT_LIMITS.contactName}
          error={errors.contactName}
          onChange={(e) => set({ contactName: e.currentTarget.value } as Partial<F>)}
        />
        <TextInput
          label='Teléfono'
          placeholder='601 000 0000'
          value={form.contactPhone}
          maxLength={PROVIDER_CONTACT_LIMITS.contactPhone}
          error={errors.contactPhone}
          onChange={(e) => set({ contactPhone: e.currentTarget.value } as Partial<F>)}
        />
        <TextInput
          label='Correo'
          placeholder='soporte@proveedor.com'
          value={form.contactEmail}
          maxLength={PROVIDER_CONTACT_LIMITS.contactEmail}
          error={errors.contactEmail}
          onChange={(e) => set({ contactEmail: e.currentTarget.value } as Partial<F>)}
        />
      </SimpleGrid>
    </>
  );
}
