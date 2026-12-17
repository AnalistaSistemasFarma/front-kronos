'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert, Anchor, Badge, Breadcrumbs, Button, Card, Group, Loader, NumberInput, Select, Stack, Table, Tabs, Text, TextInput, Textarea, Title,
} from '@mantine/core';
import { IconChevronRight, IconDiscount, IconMapPin, IconSettings } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { validateDiscountRule } from '../../../../../lib/sales/serviceCoding';

/**
 * "Ventas · Configuración Meditrack": service codes of the company.
 *  - Clients and sites: read from SAP (Additional ID and "Address name 2" of the ship-to addresses), with checks.
 *  - Discounts: the approved table by client and category. A new discount starts "pending" and another person
 *    with the same permission approves it; only active discounts apply on the offers.
 * Only companies with service_coding_enabled appear here.
 */

type Company = { idCompany: number; companyName: string; ready: boolean };
type Site = { shipToCode: string; siteCode: string; street: string; city: string };
type Client = {
  cardCode: string; cardName: string; rawAdditionalId: string; clientCode: string | null; sites: Site[]; duplicates: string[];
  invalid: { shipToCode: string; value: string }[];
};
type Rule = {
  id: number; clientCode: string; category: string | null; percent: number; validFrom: string; validTo: string | null; status: string;
  approvedBy: string; notes: string | null; createdBy: string | null; createdByName: string | null; createdAt: string | null;
  activatedByName: string | null; activatedAt: string | null; deactivatedByName: string | null; deactivatedAt: string | null;
};
type Data = { companyId: number; companyName: string; clients: Client[]; duplicateClientCodes: string[]; rules: Rule[]; sapError: string | null };

const STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pendiente de aprobación', color: 'yellow' },
  active: { label: 'Activo', color: 'green' },
  inactive: { label: 'Inactivo', color: 'gray' },
};
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }) : '—');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

async function call(method: string, qs = '', body?: unknown) {
  const res = await fetch(`/api/sales/service-coding/config${qs}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || `Error ${res.status}`);
  return d;
}

export default function ServiceCodingConfigPage() {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ clientCode: '', category: '', percent: '' as number | string, validFrom: today(), validTo: '', approvedBy: '', notes: '' });

  useEffect(() => {
    call('GET')
      .then((d) => {
        setCompanies(d.companies ?? []);
        if ((d.companies ?? []).length) setCompanyId(String(d.companies[0].idCompany));
      })
      .catch((e) => {
        toast.error((e as Error).message);
        setCompanies([]);
      });
  }, []);

  const load = useCallback(() => {
    if (!companyId) return;
    setLoading(true);
    call('GET', `?companyId=${companyId}`)
      .then(setData)
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLoading(false));
  }, [companyId]);
  useEffect(load, [load]);

  const act = async (action: 'approve' | 'deactivate', id: number) => {
    setBusy(true);
    try {
      await call('POST', '', { companyId: Number(companyId), action, id });
      toast.success(action === 'approve' ? 'Descuento aprobado: ya se aplica en las ofertas.' : 'Descuento inactivado.');
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    const rule = { ...form, category: form.category || null, validTo: form.validTo || null, percent: Number(form.percent) };
    const errs = validateDiscountRule(rule);
    if (errs.length) {
      toast.error(errs.map((e) => e.error).join(' '));
      return;
    }
    setBusy(true);
    try {
      await call('POST', '', { companyId: Number(companyId), action: 'create', rule });
      toast.success('Descuento registrado. Queda pendiente hasta que otra persona con el permiso lo apruebe.');
      setForm({ clientCode: '', category: '', percent: '', validFrom: today(), validTo: '', approvedBy: '', notes: '' });
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const clientName = (code: string) => data?.clients.find((c) => c.clientCode === code)?.cardName ?? '';
  const codedClients = (data?.clients ?? []).filter((c) => c.clientCode);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-3 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='md'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} mb='sm'>
            <Anchor component={Link} href='/process'>Procesos</Anchor>
            <Anchor component={Link} href='/process/sales'>Ventas · Ofertas</Anchor>
            <Text>Configuración {data?.companyName ? data.companyName.trim() : ''}</Text>
          </Breadcrumbs>
          <Title order={1} fz={{ base: 24, sm: 28 }} className='font-bold mb-1 flex items-center gap-3'>
            <IconSettings size={26} style={{ color: 'var(--mantine-primary-color-filled)' }} />
            Ventas · Configuración {data?.companyName ? data.companyName.trim() : 'de códigos de servicio'}
          </Title>
          <Text c='dimmed' size='sm'>
            Códigos de servicio de 10 dígitos: tipo + cliente + sede + categoría + servicio. El código de cliente es el &quot;ID adicional&quot; del socio de negocio en SAP y el código de sede es el &quot;Nombre de dirección 2&quot; de su dirección de entrega.
          </Text>
          {companies && companies.length > 1 && (
            <Select mt='sm' maw={320} label='Empresa' data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))} value={companyId} onChange={setCompanyId} />
          )}
        </Card>

        {companies === null ? <Loader /> : !companies.length ? (
          <Alert color='yellow' title='Sin acceso'>No tiene el permiso Ventas · Configuración Meditrack en ninguna empresa con códigos de servicio.</Alert>
        ) : loading && !data ? <Loader /> : data && (
          <Tabs defaultValue='discounts' keepMounted={false}>
            <Tabs.List>
              <Tabs.Tab value='discounts' leftSection={<IconDiscount size={16} />}>Descuentos</Tabs.Tab>
              <Tabs.Tab value='clients' leftSection={<IconMapPin size={16} />}>Clientes y sedes</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value='discounts' pt='md'>
              <Stack>
                <Card withBorder p='md'>
                  <Text fw={600} mb='xs'>Registrar descuento aprobado</Text>
                  <Text size='xs' c='dimmed' mb='sm'>
                    Sin categoría aplica a todas las categorías del cliente; si hay uno por categoría, ese gana. El descuento queda pendiente hasta que otra persona con este permiso lo apruebe. Para cambiar un descuento, registre el nuevo e inactive el anterior.
                  </Text>
                  <Group grow align='flex-start'>
                    <Select label='Cliente' required searchable data={codedClients.map((c) => ({ value: String(c.clientCode), label: `${c.clientCode} · ${c.cardName}` }))}
                      value={form.clientCode || null} onChange={(v) => setForm((f) => ({ ...f, clientCode: v ?? '' }))} />
                    <TextInput label='Categoría' placeholder='Todas' description='2 dígitos (01 a 10) o vacío' maxLength={2} value={form.category}
                      onChange={(e) => setForm((f) => ({ ...f, category: e.currentTarget.value.replace(/\D/g, '') }))} />
                    <NumberInput label='Descuento %' required min={0} max={100} decimalScale={2} decimalSeparator=',' value={form.percent}
                      onChange={(v) => setForm((f) => ({ ...f, percent: v }))} />
                    <TextInput label='Vigente desde' required type='date' value={form.validFrom} onChange={(e) => setForm((f) => ({ ...f, validFrom: e.currentTarget.value }))} />
                    <TextInput label='Vigente hasta' type='date' description='Vacío: sin fecha final' value={form.validTo} onChange={(e) => setForm((f) => ({ ...f, validTo: e.currentTarget.value }))} />
                  </Group>
                  <Group grow align='flex-start' mt='xs'>
                    <TextInput label='Aprobado por' required description='Quién aprobó el descuento (por ejemplo, el representante legal)' maxLength={150} value={form.approvedBy}
                      onChange={(e) => setForm((f) => ({ ...f, approvedBy: e.currentTarget.value }))} />
                    <Textarea label='Observaciones' autosize minRows={1} maxLength={300} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.currentTarget.value }))} />
                  </Group>
                  <Group justify='flex-end' mt='sm'>
                    <Button onClick={create} loading={busy}>Registrar descuento</Button>
                  </Group>
                </Card>

                <Table withTableBorder withColumnBorders striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Cliente</Table.Th><Table.Th>Categoría</Table.Th><Table.Th>Descuento</Table.Th><Table.Th>Vigencia</Table.Th>
                      <Table.Th>Estado</Table.Th><Table.Th>Aprobado por</Table.Th><Table.Th>Registro</Table.Th><Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {!data.rules.length && (
                      <Table.Tr><Table.Td colSpan={8}><Text size='sm' c='dimmed'>No hay descuentos registrados: las ofertas salen sin descuento.</Text></Table.Td></Table.Tr>
                    )}
                    {data.rules.map((r) => (
                      <Table.Tr key={r.id}>
                        <Table.Td><Text size='sm'>{r.clientCode} · {clientName(r.clientCode)}</Text></Table.Td>
                        <Table.Td>{r.category ?? 'Todas'}</Table.Td>
                        <Table.Td>{r.percent.toLocaleString('es-CO')} %</Table.Td>
                        <Table.Td><Text size='sm'>{r.validFrom} a {r.validTo ?? 'sin fecha final'}</Text></Table.Td>
                        <Table.Td><Badge color={STATUS[r.status]?.color ?? 'gray'} variant='light'>{STATUS[r.status]?.label ?? r.status}</Badge></Table.Td>
                        <Table.Td><Text size='sm'>{r.approvedBy}</Text>{r.notes && <Text size='xs' c='dimmed'>{r.notes}</Text>}</Table.Td>
                        <Table.Td>
                          <Text size='xs'>Registró: {r.createdByName ?? '—'} ({fmt(r.createdAt)})</Text>
                          {r.activatedAt && <Text size='xs'>Aprobó: {r.activatedByName ?? '—'} ({fmt(r.activatedAt)})</Text>}
                          {r.deactivatedAt && <Text size='xs'>Inactivó: {r.deactivatedByName ?? '—'} ({fmt(r.deactivatedAt)})</Text>}
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4} wrap='nowrap'>
                            {r.status === 'pending' && <Button size='compact-xs' color='green' variant='light' loading={busy} onClick={() => act('approve', r.id)}>Aprobar</Button>}
                            {r.status !== 'inactive' && <Button size='compact-xs' color='red' variant='subtle' loading={busy} onClick={() => act('deactivate', r.id)}>Inactivar</Button>}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value='clients' pt='md'>
              <Stack>
                <Alert color='blue' variant='light'>
                  Los códigos se mantienen en SAP: &quot;ID adicional&quot; del socio de negocio (cliente, 2 dígitos) y &quot;Nombre de dirección 2&quot; de cada dirección de entrega (sede, 2 dígitos). Para un cliente o una sede nueva, regístrelos en SAP con el siguiente código libre.
                </Alert>
                {data.sapError && <Alert color='red' variant='light'>{data.sapError}</Alert>}
                {data.duplicateClientCodes.length > 0 && (
                  <Alert color='red' variant='light' title='Códigos de cliente repetidos'>
                    Varios socios de negocio tienen el mismo ID adicional: {data.duplicateClientCodes.join(', ')}. Corríjalo en SAP.
                  </Alert>
                )}
                <Table withTableBorder withColumnBorders>
                  <Table.Thead>
                    <Table.Tr><Table.Th>Código</Table.Th><Table.Th>Cliente</Table.Th><Table.Th>Sedes con código</Table.Th><Table.Th>Revisar</Table.Th></Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {!data.clients.length && <Table.Tr><Table.Td colSpan={4}><Text size='sm' c='dimmed'>{'Ningún cliente tiene ID adicional en SAP.'}</Text></Table.Td></Table.Tr>}
                    {data.clients.map((c) => (
                      <Table.Tr key={c.cardCode}>
                        <Table.Td>{c.clientCode ?? <Badge color='red' variant='light'>{`"${c.rawAdditionalId}" no válido`}</Badge>}</Table.Td>
                        <Table.Td><Text size='sm'>{c.cardName}</Text><Text size='xs' c='dimmed'>{c.cardCode}</Text></Table.Td>
                        <Table.Td>
                          {c.sites.length ? c.sites.map((x) => <Text key={x.shipToCode} size='xs'>{x.siteCode} · {x.shipToCode}{x.city ? ` · ${x.city}` : ''}</Text>) : <Text size='xs' c='red'>Sin sedes con código</Text>}
                        </Table.Td>
                        <Table.Td>
                          {c.duplicates.length > 0 && <Text size='xs' c='red'>Sedes repetidas: {c.duplicates.join(', ')}</Text>}
                          {c.invalid.map((x) => <Text key={x.shipToCode} size='xs' c='orange'>{x.shipToCode}: &quot;{x.value}&quot; no es de 2 dígitos</Text>)}
                          {!c.duplicates.length && !c.invalid.length && c.clientCode && c.sites.length > 0 && <Text size='xs' c='teal'>OK</Text>}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Stack>
            </Tabs.Panel>
          </Tabs>
        )}
      </div>
    </div>
  );
}
