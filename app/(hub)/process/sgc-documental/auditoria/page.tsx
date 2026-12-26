'use client';

import React, { useState } from 'react';
import { Alert, Anchor, Badge, Button, Card, Checkbox, Code, Group, Loader, Modal, Pagination, PasswordInput, SimpleGrid, Stack, Table, Tabs, Text, TextInput, Textarea } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconFileSpreadsheet, IconFileTypeCsv, IconFileText, IconSearch, IconSignature } from '@tabler/icons-react';
import SgcShell from '../../../../../components/sgc/SgcShell';
import SgcSelect from '../../../../../components/sgc/SgcSelect';
import { useSgcFetch } from '../../../../../components/sgc/useSgcFetch';
import { SGC_SIGNATURE_AUTH_METHOD_LABEL, SGC_SIGNATURE_CONSENT } from '../../../../../lib/sgc/signature/consent';
import type { SgcAuditTrailRow } from '../../../../../lib/sgc/auditTrail';
import { prettyAuditJson } from '../../../../../lib/sgc/auditValues';
import type { SgcAuditReviewListItem } from '../../../../../lib/sgc/db/companyAudit';
import type { SgcCompanyAccess } from '../../../../../lib/sgc/permissions';
import { brandText } from '../../../../../lib/brand/config';

/**
 * COMPANY AUDIT TRAIL (COD-11, URS-AUD-03/05): the whole company's SGC audit
 * log with filters, pagination and CSV/Excel export, plus the signed periodic
 * review of the audit trail and the list of past reviews.
 */

const NOWRAP = { whiteSpace: 'nowrap' } as const;
const VALUE_CELL = { minWidth: 200, maxWidth: 360, overflowWrap: 'anywhere', verticalAlign: 'top' } as const;
const JSON_BLOCK = { maxHeight: '60vh', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;
const PAGE_SIZES = ['25', '50', '100', '200'].map((v) => ({ value: v, label: `${v} por página` }));

interface Filters {
  from: string;
  to: string;
  user: string;
  document: string;
  action: string;
}

const EMPTY: Filters = { from: '', to: '', user: '', document: '', action: '' };

function at(iso: string): string {
  return new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'medium' });
}

function query(idCompany: number, f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ company: String(idCompany), ...extra });
  (Object.keys(f) as (keyof Filters)[]).forEach((k) => f[k].trim() && p.set(k, f[k].trim()));
  return p.toString();
}

/** PDF report (acta) of a signed review; same permission as this screen, and the download is audited. */
function reportHref(idCompany: number, idReview: number): string {
  return `/api/sgc/audit-trail/reviews/${idReview}/report?company=${idCompany}`;
}

/** Old or new value of an event: one line per changed field; empty when not applicable. */
function ValueLines({ lines, testId }: { lines: string[]; testId: string }) {
  return (
    <Stack gap={2} data-testid={testId}>
      {lines.map((l, i) => (
        <Text key={i} size='xs'>{l}</Text>
      ))}
    </Stack>
  );
}

/** Full old and new values (masked JSON) of one event. */
function FullValuesModal({ event, onClose }: { event: SgcAuditTrailRow | null; onClose: () => void }) {
  return (
    <Modal opened={!!event} onClose={onClose} size='xl' title={event ? `${event.action} · ${event.entity}${event.entityId ? ` #${event.entityId}` : ''} · ${at(event.at)}` : ''}>
      {event && (
        <SimpleGrid cols={{ base: 1, md: 2 }} data-testid='sgc-auditoria-valores-completos'>
          <Stack gap={4}>
            <Text size='sm' fw={600}>Valor anterior</Text>
            {event.beforeJson ? <Code block style={JSON_BLOCK}>{prettyAuditJson(event.beforeJson)}</Code> : <Text size='xs' c='dimmed'>No aplica.</Text>}
          </Stack>
          <Stack gap={4}>
            <Text size='sm' fw={600}>Valor nuevo</Text>
            {event.afterJson ? <Code block style={JSON_BLOCK}>{prettyAuditJson(event.afterJson)}</Code> : <Text size='xs' c='dimmed'>No aplica.</Text>}
          </Stack>
        </SimpleGrid>
      )}
    </Modal>
  );
}

function AuditTrail({ company }: { company: SgcCompanyAccess }) {
  const [full, setFull] = useState<SgcAuditTrailRow | null>(null);
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState('50');
  const data = useSgcFetch<{ total: number; events: SgcAuditTrailRow[] }>(`/api/sgc/audit-trail?${query(company.idCompany, applied, { page: String(page), pageSize })}`);
  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [k]: e.currentTarget.value });
  const total = data.data?.total ?? 0;

  return (
    <Card withBorder radius='md' p='lg' shadow='xs'>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(draft);
          setPage(1);
        }}
      >
        <Group gap='sm' mb='md' align='flex-end' wrap='wrap'>
          <TextInput type='date' label='Desde' value={draft.from} onChange={set('from')} w={160} data-testid='sgc-auditoria-desde' />
          <TextInput type='date' label='Hasta' value={draft.to} onChange={set('to')} w={160} data-testid='sgc-auditoria-hasta' />
          <TextInput autoComplete='off' data-1p-ignore='true' label='Usuario' placeholder='Correo' value={draft.user} onChange={set('user')} w={220} />
          <TextInput autoComplete='off' data-1p-ignore='true' label='Código de documento' placeholder='OLP-GC-PR-001' value={draft.document} onChange={set('document')} w={200} />
          <TextInput autoComplete='off' data-1p-ignore='true' label='Acción' placeholder='documento.descarga' value={draft.action} onChange={set('action')} w={200} />
          <Button type='submit' leftSection={<IconSearch size={16} />} data-testid='sgc-auditoria-buscar'>
            Buscar
          </Button>
        </Group>
      </form>

      {data.error && (
        <Alert color='red' icon={<IconAlertTriangle size={18} />} mb='md'>
          {data.error}
        </Alert>
      )}

      <Group justify='space-between' mb='xs'>
        <Text size='sm' c='dimmed' data-testid='sgc-auditoria-conteo'>
          {data.loading ? 'Cargando…' : `${total} evento${total === 1 ? '' : 's'}`}
        </Text>
        <Group gap='xs'>
          <SgcSelect data={PAGE_SIZES} value={pageSize} onChange={(v) => { setPageSize(v ?? '50'); setPage(1); }} allowDeselect={false} w={150} size='xs' />
          <Button component='a' href={`/api/sgc/audit-trail?${query(company.idCompany, applied, { format: 'csv' })}`} size='xs' variant='light' leftSection={<IconFileTypeCsv size={16} />}>
            Descargar CSV
          </Button>
          <Button component='a' href={`/api/sgc/audit-trail?${query(company.idCompany, applied, { format: 'xlsx' })}`} size='xs' variant='light' leftSection={<IconFileSpreadsheet size={16} />}>
            Descargar Excel
          </Button>
        </Group>
      </Group>

      {data.loading && !data.data ? (
        <Group justify='center' my='xl'>
          <Loader />
        </Group>
      ) : (data.data?.events.length ?? 0) === 0 ? (
        <Text c='dimmed' ta='center' my='xl'>
          No hay eventos para los filtros aplicados.
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={1500}>
          <Table striped verticalSpacing='xs' data-testid='sgc-auditoria-tabla'>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Fecha y hora (Colombia)</Table.Th>
                <Table.Th>Usuario</Table.Th>
                <Table.Th>Acción</Table.Th>
                <Table.Th>Entidad</Table.Th>
                <Table.Th>IP</Table.Th>
                <Table.Th>Detalle</Table.Th>
                <Table.Th>Valor anterior</Table.Th>
                <Table.Th>Valor nuevo</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.data?.events.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td style={NOWRAP}><Text size='xs'>{at(e.at)}</Text></Table.Td>
                  <Table.Td><Text size='xs'>{e.actor ?? 'Sistema'}</Text></Table.Td>
                  <Table.Td style={NOWRAP}><Badge variant='light' size='sm'>{e.action}</Badge></Table.Td>
                  <Table.Td style={NOWRAP}><Text size='xs'>{e.entity}{e.entityId ? ` #${e.entityId}` : ''}</Text></Table.Td>
                  <Table.Td style={NOWRAP}><Text size='xs'>{e.ip ?? ''}</Text></Table.Td>
                  <Table.Td><Text size='xs'>{e.detail ?? ''}</Text></Table.Td>
                  <Table.Td style={VALUE_CELL}><ValueLines lines={e.before} testId='sgc-auditoria-valor-anterior' /></Table.Td>
                  <Table.Td style={VALUE_CELL}>
                    <ValueLines lines={e.after} testId='sgc-auditoria-valor-nuevo' />
                    {(e.beforeJson || e.afterJson) && (
                      <Anchor component='button' type='button' size='xs' mt={4} onClick={() => setFull(e)} data-testid='sgc-auditoria-ver-completo'>
                        Ver completo
                      </Anchor>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {total > Number(pageSize) && (
        <Group justify='center' mt='md'>
          <Pagination total={Math.ceil(total / Number(pageSize))} value={page} onChange={setPage} />
        </Group>
      )}
      <FullValuesModal event={full} onClose={() => setFull(null)} />
    </Card>
  );
}

function AuditReviews({ company }: { company: SgcCompanyAccess }) {
  const reviews = useSgcFetch<{ reviews: SgcAuditReviewListItem[] }>(`/api/sgc/audit-trail/reviews?company=${company.idCompany}`);
  const [form, setForm] = useState({ periodFrom: '', periodTo: '', observations: '', conclusion: '' });
  const [consent, setConsent] = useState(false);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; id: number } | null>(null);

  const sign = async () => {
    setSaving(true);
    setError(null);
    setDone(null);
    try {
      const res = await fetch('/api/sgc/audit-trail/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company: company.idCompany, ...form, consentAccepted: consent, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'No se pudo firmar la revisión.');
      setDone({ message: `Revisión firmada (${body.eventsCount} eventos revisados).`, id: Number(body.id) });
      setForm({ periodFrom: '', periodTo: '', observations: '', conclusion: '' });
      setConsent(false);
      reviews.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo firmar la revisión.');
    } finally {
      setPassword('');
      setSaving(false);
    }
  };

  return (
    <Stack>
      <Card withBorder radius='md' p='lg' shadow='xs'>
        <Text fw={600} mb='xs'>Firmar la revisión periódica del registro de auditoría</Text>
        <Text size='sm' c='dimmed' mb='md'>
          Revise los eventos del periodo en la pestaña «Registro», escriba sus observaciones y la conclusión, y firme electrónicamente. La revisión firmada no se puede modificar ni borrar.
        </Text>
        <Stack gap='sm'>
          <Group gap='sm'>
            <TextInput type='date' label='Periodo desde' value={form.periodFrom} onChange={(e) => setForm({ ...form, periodFrom: e.currentTarget.value })} w={180} required data-testid='sgc-revision-desde' />
            <TextInput type='date' label='Periodo hasta' value={form.periodTo} onChange={(e) => setForm({ ...form, periodTo: e.currentTarget.value })} w={180} required data-testid='sgc-revision-hasta' />
          </Group>
          <Textarea label='Observaciones' autosize minRows={3} maxLength={4000} value={form.observations} onChange={(e) => setForm({ ...form, observations: e.currentTarget.value })} required data-testid='sgc-revision-observaciones' />
          <Textarea label='Conclusión' autosize minRows={2} maxLength={2000} value={form.conclusion} onChange={(e) => setForm({ ...form, conclusion: e.currentTarget.value })} required data-testid='sgc-revision-conclusion' />
          <Card withBorder radius='sm' p='sm' bg='gray.0'>
            <Text size='sm' fw={600}>{SGC_SIGNATURE_CONSENT.title}</Text>
            <Text size='xs' c='dimmed'>{SGC_SIGNATURE_CONSENT.body}</Text>
            <Checkbox mt='xs' checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} label={SGC_SIGNATURE_CONSENT.checkbox} data-testid='sgc-revision-consentimiento' />
          </Card>
          <PasswordInput label={brandText('Contraseña de SynerLink')} description={SGC_SIGNATURE_AUTH_METHOD_LABEL} autoComplete='off' data-1p-ignore='true' data-lpignore='true' value={password} onChange={(e) => setPassword(e.currentTarget.value)} w={320} required data-testid='sgc-revision-contrasena' />
          {error && <Alert color='red' icon={<IconAlertTriangle size={16} />}>{error}</Alert>}
          {done && (
            <Alert color='green' icon={<IconCheck size={16} />} data-testid='sgc-revision-firmada'>
              <Group justify='space-between' gap='sm'>
                <Text size='sm'>{done.message}</Text>
                <Button component='a' href={reportHref(company.idCompany, done.id)} size='xs' variant='light' color='cyan' leftSection={<IconFileText size={16} />} data-testid='sgc-revision-acta-firmada'>
                  Descargar acta (PDF)
                </Button>
              </Group>
            </Alert>
          )}
          <Group justify='flex-end'>
            <Button onClick={() => void sign()} loading={saving} disabled={!consent || !password} leftSection={<IconSignature size={16} />} data-testid='sgc-revision-firmar'>
              Firmar revisión
            </Button>
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius='md' p='lg' shadow='xs'>
        <Text fw={600} mb='sm'>Revisiones firmadas</Text>
        {reviews.error && <Alert color='red' mb='sm'>{reviews.error}</Alert>}
        {reviews.loading && !reviews.data ? (
          <Loader size='sm' />
        ) : (reviews.data?.reviews.length ?? 0) === 0 ? (
          <Text size='sm' c='dimmed'>Aún no hay revisiones firmadas.</Text>
        ) : (
          <Table.ScrollContainer minWidth={1000}>
            <Table striped verticalSpacing='xs' data-testid='sgc-revisiones-tabla'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Firmada</Table.Th>
                  <Table.Th>Periodo</Table.Th>
                  <Table.Th>Revisor</Table.Th>
                  <Table.Th>Eventos</Table.Th>
                  <Table.Th>Observaciones</Table.Th>
                  <Table.Th>Conclusión</Table.Th>
                  <Table.Th>Integridad</Table.Th>
                  <Table.Th>Acta</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {reviews.data?.reviews.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td style={NOWRAP}><Text size='xs'>{at(r.reviewedAt)}</Text></Table.Td>
                    <Table.Td style={NOWRAP}><Text size='xs'>{r.periodFrom} a {r.periodTo}</Text></Table.Td>
                    <Table.Td><Text size='xs'>{r.reviewerName ? `${r.reviewerName} (${r.reviewerEmail})` : r.reviewerEmail}</Text></Table.Td>
                    <Table.Td><Text size='xs'>{r.eventsCount}</Text></Table.Td>
                    <Table.Td><Text size='xs'>{r.observations}</Text></Table.Td>
                    <Table.Td><Text size='xs'>{r.conclusion}</Text></Table.Td>
                    <Table.Td style={NOWRAP}>
                      <Badge color={r.intact ? 'green' : 'red'} variant='light' size='sm' title={`Huella: ${r.signatureHash}`}>
                        {r.intact ? 'Íntegra' : 'Alterada'}
                      </Badge>
                    </Table.Td>
                    <Table.Td style={NOWRAP}>
                      <Button component='a' href={reportHref(company.idCompany, r.id)} size='xs' variant='light' color='cyan' leftSection={<IconFileText size={16} />} data-testid={`sgc-revision-acta-${r.id}`}>
                        Descargar acta (PDF)
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </Stack>
  );
}

export default function SgcCompanyAuditPage() {
  return (
    <SgcShell section='Registro de auditoría' subtitle='Trazabilidad de toda la empresa en el SGC documental y revisión periódica firmada.'>
      {(company) => (
        <Tabs defaultValue='registro' keepMounted={false}>
          <Tabs.List mb='md'>
            <Tabs.Tab value='registro'>Registro</Tabs.Tab>
            <Tabs.Tab value='revisiones' data-testid='sgc-tab-revisiones'>Revisión periódica</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value='registro'>
            <AuditTrail company={company} />
          </Tabs.Panel>
          <Tabs.Panel value='revisiones'>
            <AuditReviews company={company} />
          </Tabs.Panel>
        </Tabs>
      )}
    </SgcShell>
  );
}
