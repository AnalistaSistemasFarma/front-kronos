'use client';

import BiomedTable from './BiomedTable';
import { useMemo, useState } from 'react';
import { Alert, Button, Group, Modal, ScrollArea, SegmentedControl, SimpleGrid, Stack, Table, Text, TextInput, Textarea } from '@mantine/core';
import { IconAlertTriangle, IconFileTypePdf } from '@tabler/icons-react';
import { ACT_FORMS, DELIVERY_PURPOSES, DELIVERY_PURPOSE_LABELS, type ActKind, type DeliveryPurpose } from '../../../lib/biomedica/acts';

/**
 * Delivery acts (FR-001 to a specialist, FR-002 to a customer) and technical visit (FR-010, end of contract) for the
 * selected serials (2026-12-15, CCAA meeting). The PDF opens in a new tab to print and sign.
 */

type Equipment = { id: number; serie: string; equipo: string };

/** «repuesto x cantidad» per line → parts. */
export function parsePartsText(s: string): { name: string; quantity: number }[] {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      // «Batería x 2»: the text after the last x, × or * is the quantity when it is a number.
      const at = Math.max(l.lastIndexOf('x'), l.lastIndexOf('X'), l.lastIndexOf('×'), l.lastIndexOf('*'));
      const n = at > 0 ? Number(l.slice(at + 1).trim().replace(',', '.')) : NaN;
      return at > 0 && l.slice(at + 1).trim() !== '' && Number.isFinite(n) && n > 0 ? { name: l.slice(0, at).trim(), quantity: n } : { name: l, quantity: 1 };
    })
    .filter((p) => p.name);
}

export default function BiomedActsModal({ idCompany, equipment, onClose, onDone }: { idCompany: number; equipment: Equipment[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [kind, setKind] = useState<ActKind>('customer_delivery');
  const [recipientName, setRecipientName] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const [recipientRole, setRecipientRole] = useState('');
  const [purpose, setPurpose] = useState<DeliveryPurpose>('comodato');
  const [notes, setNotes] = useState('');
  const [findings, setFindings] = useState<Record<number, { finding: string; parts: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visit = kind === 'technical_visit';
  const body = useMemo(
    () => ({
      company: idCompany,
      kind,
      equipmentIds: equipment.map((e) => e.id),
      recipientName,
      recipientId,
      recipientRole,
      purpose,
      notes,
      findings: visit ? Object.fromEntries(Object.entries(findings).map(([id, f]) => [id, { finding: f.finding, parts: parsePartsText(f.parts) }])) : {},
    }),
    [idCompany, kind, equipment, recipientName, recipientId, recipientRole, purpose, notes, findings, visit]
  );
  const generate = async () => {
    setBusy(true);
    setError(null);
    const win = window.open('', '_blank');
    try {
      const res = await fetch('/api/biomedica/inventario/acts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'include' });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? 'No se pudo generar el documento.');
      }
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url;
      else window.open(url, '_blank');
      onDone(`${ACT_FORMS[kind].title} ${res.headers.get('X-Act-Number') ?? ''} generada para ${equipment.length} equipo(s). Quedó en la hoja de vida de cada uno.`);
    } catch (e) {
      win?.close();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const setFinding = (id: number, patch: Partial<{ finding: string; parts: string }>) => setFindings((f) => ({ ...f, [id]: { ...(f[id] ?? { finding: '', parts: '' }), ...patch } }));
  return (
    <Modal opened onClose={onClose} size='xl' title={<Text fw={700}>Actas y visita técnica · {equipment.length.toLocaleString('es-CO')} equipo(s)</Text>} data-testid='biomed-acts-modal'>
      <Stack gap='sm'>
        <SegmentedControl
          value={kind}
          onChange={(v) => setKind(v as ActKind)}
          data={[
            { value: 'customer_delivery', label: 'Entrega a cliente (FR-002)' },
            { value: 'staff_delivery', label: 'Entrega a especialista (FR-001)' },
            { value: 'technical_visit', label: 'Visita técnica (FR-010)' },
          ]}
        />
        {kind === 'customer_delivery' && (
          <SegmentedControl value={purpose} onChange={(v) => setPurpose(v as DeliveryPurpose)} data={DELIVERY_PURPOSES.map((p) => ({ value: p, label: DELIVERY_PURPOSE_LABELS[p] }))} w='fit-content' />
        )}
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <TextInput label={kind === 'staff_delivery' ? 'Especialista que recibe' : 'Quién recibe o firma por el cliente'} required value={recipientName} onChange={(e) => setRecipientName(e.currentTarget.value)} maxLength={200} />
          <TextInput label='Documento de identidad' value={recipientId} onChange={(e) => setRecipientId(e.currentTarget.value)} maxLength={50} />
          <TextInput label='Cargo' value={recipientRole} onChange={(e) => setRecipientRole(e.currentTarget.value)} maxLength={120} />
        </SimpleGrid>
        {visit && (
          <>
            <Text size='sm' c='dimmed'>
              Hallazgos por serie. En repuestos escriba uno por línea, con la cantidad así: Batería x 2. Al final del acta sale el listado total.
            </Text>
            <ScrollArea.Autosize mah={320}>
              <BiomedTable
                id='acts-findings'
                columns={[
                  { key: 'serial', label: 'Serie', width: 130 },
                  { key: 'finding', label: 'Hallazgos', width: 320 },
                  { key: 'parts', label: 'Repuestos', width: 240 },
                ]}
                fz='sm' verticalSpacing={4}
              >
                <Table.Tbody>
                  {equipment.map((e) => (
                    <Table.Tr key={e.id}>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>{e.serie}</Table.Td>
                      <Table.Td>
                        <Textarea autosize minRows={1} maxLength={1000} placeholder='Sin novedad' value={findings[e.id]?.finding ?? ''} onChange={(ev) => setFinding(e.id, { finding: ev.currentTarget.value })} />
                      </Table.Td>
                      <Table.Td>
                        <Textarea autosize minRows={1} placeholder='Batería x 1' value={findings[e.id]?.parts ?? ''} onChange={(ev) => setFinding(e.id, { parts: ev.currentTarget.value })} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </BiomedTable>
            </ScrollArea.Autosize>
          </>
        )}
        <Textarea label='Observaciones' autosize minRows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
        {error && (
          <Alert color='red' icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button leftSection={<IconFileTypePdf size={16} />} loading={busy} disabled={!recipientName.trim()} onClick={() => void generate()} data-testid='biomed-acts-generate'>
            Generar PDF
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
