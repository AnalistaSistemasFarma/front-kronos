'use client';

import { useState } from 'react';
import { Alert, Button, Checkbox, Group, Loader, Modal, ScrollArea, SimpleGrid, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconFileTypePdf } from '@tabler/icons-react';
import SgcSignaturePad from '../signature/SgcSignaturePad';
import { sgcSend, useSgcFetch } from '../useSgcFetch';
import { MAINTENANCE_KIND_LABELS } from '../../../lib/biomedica/lifeRecordTypes';
import type { PendingMaintenance } from '../../../lib/biomedica/clientSignature';

/**
 * Customer signature in batch (2026-12-15, CCAA meeting): after the maintenance of the selected pumps, the customer signs
 * once (drawn on the phone, with the SGC signature pad: no Orión code inside the SGC) and the signature goes on every report; the signed PDF can be emailed from the engineer's
 * own mailbox or downloaded.
 */
export default function BiomedClientSignatureModal({ idCompany, equipmentIds, onClose, onDone }: { idCompany: number; equipmentIds: number[]; onClose: () => void; onDone: (msg: string) => void }) {
  const pending = useSgcFetch<{ items: PendingMaintenance[] }>(`/api/biomedica/client-signature?company=${idCompany}&ids=${equipmentIds.join(',')}`);
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [signerName, setSignerName] = useState('');
  const [signerDocument, setSignerDocument] = useState('');
  const [signerRole, setSignerRole] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: number; signed: number; emailed: boolean; emailError: string | null } | null>(null);
  const items = pending.data?.items ?? [];
  const selected = picked ?? new Set(items.map((i) => i.id));
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const sign = async (signaturePng: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await sgcSend<{ id: number; signed: number; emailed: boolean; emailError: string | null }>('/api/biomedica/client-signature', 'POST', {
        company: idCompany,
        maintenanceIds: [...selected],
        signerName,
        signerDocument,
        signerRole,
        signerEmail,
        signaturePng,
        sendEmail: sendEmail && Boolean(signerEmail.trim()),
      });
      setDone(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const pdfUrl = done ? `/api/biomedica/client-signature/${done.id}/pdf?company=${idCompany}` : null;
  return (
    <Modal opened onClose={onClose} size='xl' fullScreen={typeof window !== 'undefined' && window.innerWidth < 700} title={<Text fw={700}>Firma del cliente</Text>} data-testid='biomed-client-signature'>
      {done ? (
        <Stack gap='sm'>
          <Alert color='green'>
            El cliente firmó {done.signed} reporte(s).{' '}
            {done.emailed ? 'Se enviaron por correo al cliente desde su buzón.' : done.emailError ? `No se envió el correo: ${done.emailError}` : ''}
          </Alert>
          <Group justify='flex-end'>
            <Button component='a' href={pdfUrl!} target='_blank' rel='noopener' leftSection={<IconFileTypePdf size={16} />} variant='light'>
              Ver PDF firmado
            </Button>
            <Button onClick={() => onDone(`El cliente firmó ${done.signed} reporte(s) de mantenimiento.`)}>Terminar</Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap='sm'>
          {pending.error && <Alert color='orange'>{pending.error}</Alert>}
          {!pending.data && !pending.error && <Loader size='sm' />}
          {pending.data && items.length === 0 && <Alert color='gray'>Los equipos seleccionados no tienen mantenimientos de los últimos 30 días pendientes de firma.</Alert>}
          {items.length > 0 && (
            <>
              <Text size='sm'>Reportes que firma el cliente ({selected.size} de {items.length}):</Text>
              <ScrollArea.Autosize mah={220}>
                <Table fz='sm' verticalSpacing={2}>
                  <Table.Tbody>
                    {items.map((i) => (
                      <Table.Tr key={i.id}>
                        <Table.Td w={30}>
                          <Checkbox checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Firmar ${i.serial}`} />
                        </Table.Td>
                        <Table.Td>{i.serial}</Table.Td>
                        <Table.Td>{i.performedOn}</Table.Td>
                        <Table.Td>{MAINTENANCE_KIND_LABELS[i.kind]}</Table.Td>
                        <Table.Td>{i.reportNumber ?? '—'}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput label='Nombre de quien firma' required value={signerName} onChange={(e) => setSignerName(e.currentTarget.value)} maxLength={200} />
                <TextInput label='Documento' value={signerDocument} onChange={(e) => setSignerDocument(e.currentTarget.value)} maxLength={50} />
                <TextInput label='Cargo' value={signerRole} onChange={(e) => setSignerRole(e.currentTarget.value)} maxLength={120} />
                <TextInput label='Correo del cliente' type='email' value={signerEmail} onChange={(e) => setSignerEmail(e.currentTarget.value)} maxLength={320} />
              </SimpleGrid>
              <Switch label='Enviar el PDF firmado al correo del cliente (desde su buzón)' checked={sendEmail} onChange={(e) => setSendEmail(e.currentTarget.checked)} disabled={!signerEmail.trim()} />
              {error && (
                <Alert color='red' icon={<IconAlertTriangle size={16} />}>
                  {error}
                </Alert>
              )}
              {signerName.trim() && selected.size > 0 ? (
                <Stack gap={4}>
                  <Text size='sm' c='dimmed'>
                    El cliente firma con el dedo. La firma va en cada reporte seleccionado.
                  </Text>
                  <SgcSignaturePad onSave={(png) => void sign(png)} saving={busy} />
                </Stack>
              ) : (
                <Text size='sm' c='dimmed'>
                  Escriba el nombre de quien firma y deje al menos un reporte marcado para habilitar la firma.
                </Text>
              )}
            </>
          )}
        </Stack>
      )}
    </Modal>
  );
}
