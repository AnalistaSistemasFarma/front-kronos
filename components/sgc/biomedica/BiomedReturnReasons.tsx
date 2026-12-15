'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Group, Loader, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { sgcSend, useSgcFetch } from '../useSgcFetch';
import type { ReturnReasonDto } from '../../../lib/biomedica/returns';

/**
 * RETURN REASONS (2026-12-14, CCAA meeting; format OLP-GCC-04-FR-009). The biomedical engineers keep the list;
 * a return always picks one. Reasons are deactivated, never deleted (past returns keep their text).
 */
export default function BiomedReturnReasons({ idCompany }: { idCompany: number }) {
  const list = useSgcFetch<{ items: ReturnReasonDto[] }>(`/api/biomedica/return-reasons?company=${idCompany}&all=1`);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await sgcSend('/api/biomedica/return-reasons', 'POST', { company: idCompany, ...body });
      setMsg({ ok: true, text: done });
      list.reload();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (list.error) return <Alert color='orange'>{list.error}</Alert>;
  if (!list.data)
    return (
      <Group justify='center' my='xl'>
        <Loader />
      </Group>
    );
  return (
    <Stack gap='sm' data-testid='biomed-return-reasons'>
      <Text size='sm' c='dimmed'>
        Causales que se eligen al registrar una devolución del cliente (formato OLP-GCC-04-FR-009). Una causal inactiva no se puede elegir, pero las devoluciones anteriores la conservan.
      </Text>
      {msg && (
        <Alert color={msg.ok ? 'green' : 'red'} withCloseButton onClose={() => setMsg(null)}>
          {msg.text}
        </Alert>
      )}
      <Group align='flex-end'>
        <TextInput label='Nueva causal' value={label} onChange={(e) => setLabel(e.currentTarget.value)} maxLength={200} w={420} data-testid='biomed-return-reason-label' />
        <Button
          leftSection={<IconPlus size={16} />}
          loading={busy}
          disabled={label.trim().length < 3}
          onClick={() => void save({ label }, 'Causal creada.').then((ok) => ok && setLabel(''))}
        >
          Agregar
        </Button>
      </Group>
      {list.data.items.length === 0 ? (
        <Alert color='gray'>Aún no hay causales. Sin causales no se puede registrar una devolución.</Alert>
      ) : (
        <Table striped verticalSpacing='xs' fz='sm'>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Causal</Table.Th>
              <Table.Th>Estado</Table.Th>
              <Table.Th>Activa</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {list.data.items.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{r.label}</Table.Td>
                <Table.Td>
                  <Badge color={r.active ? 'green' : 'gray'} variant='light'>
                    {r.active ? 'Activa' : 'Inactiva'}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Switch
                    checked={r.active}
                    disabled={busy}
                    onChange={(e) => void save({ id: r.id, active: e.currentTarget.checked }, e.currentTarget.checked ? 'Causal activada.' : 'Causal desactivada.')}
                    aria-label={`Activa ${r.label}`}
                  />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
