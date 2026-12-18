'use client';

import { useMemo, useState } from 'react';
import { Alert, Autocomplete, Badge, Button, Card, Group, Modal, Stack, Table, Text, Textarea } from '@mantine/core';
import { sgcTouchComboboxProps } from './SgcSelect';
import { IconPlus, IconX } from '@tabler/icons-react';
import { formatDateCO } from './tareas/format';
import { sgcSend, useSgcFetch } from './useSgcFetch';

/**
 * SHARED ACCOUNTS (COD-09, URS-ACC-01; Quality only): generic, non-personal
 * emails of the company that can only consult the SGC. Nothing is deleted:
 * an account is deactivated with a reason and the history stays visible.
 */
interface Data {
  accounts: { id: number; email: string; reason: string; active: boolean; createdBy: string; createdAt: string; deactivatedBy: string | null; deactivatedAt: string | null; deactivationReason: string | null }[];
}

export default function SgcSharedAccounts({ idCompany }: { idCompany: number }) {
  const { data, error, reload } = useSgcFetch<Data>(`/api/sgc/shared-accounts?company=${idCompany}`);
  const users = useSgcFetch<{ users: { email: string; name: string | null }[] }>(`/api/sgc/users?company=${idCompany}`);
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [remove, setRemove] = useState<{ id: number; label: string; reason: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const options = useMemo(() => (users.data?.users ?? []).map((u) => u.email), [users.data]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      reload();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  if (error) return <Alert color='red'>{error}</Alert>;
  return (
    <Card withBorder radius='md' p='lg' shadow='xs' data-testid='sgc-cuentas-compartidas'>
      <Stack>
        <Text size='sm' c='dimmed'>
          Registre aquí los correos compartidos o genéricos (no personales) de la empresa. Una cuenta compartida solo puede consultar el SGC: no elabora, no solicita, no firma, no aprueba ni cambia la configuración. Cada cambio pide motivo y queda en la auditoría.
        </Text>
        {msg && <Alert color={msg.ok ? 'green' : 'red'}>{msg.text}</Alert>}
        <Group align='flex-end' wrap='wrap'>
          <Autocomplete comboboxProps={sgcTouchComboboxProps()} autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Correo de la cuenta compartida' data={options} value={email} onChange={setEmail} w={300} />
          <Textarea autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Motivo' autosize minRows={1} value={reason} onChange={(e) => setReason(e.currentTarget.value)} w={300} />
          <Button
            leftSection={<IconPlus size={14} />}
            disabled={!email.includes('@') || reason.trim().length < 5}
            onClick={async () => {
              const ok = await act(() => sgcSend('/api/sgc/shared-accounts', 'POST', { company: idCompany, email: email.trim(), reason: reason.trim() }), 'Cuenta compartida registrada: desde ahora solo consulta el SGC.');
              if (ok) {
                setEmail('');
                setReason('');
              }
            }}
          >
            Registrar
          </Button>
        </Group>
        <Table.ScrollContainer minWidth={620}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Correo</Table.Th>
                <Table.Th>Motivo</Table.Th>
                <Table.Th>Registrado</Table.Th>
                <Table.Th>Estado</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(data?.accounts ?? []).map((a) => (
                <Table.Tr key={a.id}>
                  <Table.Td>{a.email}</Table.Td>
                  <Table.Td>
                    <Text size='xs'>{a.reason}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size='xs'>
                      {a.createdBy} · {formatDateCO(a.createdAt)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {a.active ? (
                      <Badge color='orange' variant='light'>
                        Solo consulta
                      </Badge>
                    ) : (
                      <Text size='xs' c='dimmed'>
                        Desactivada por {a.deactivatedBy} · {a.deactivatedAt ? formatDateCO(a.deactivatedAt) : ''} · {a.deactivationReason}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {a.active && (
                      <Button size='xs' variant='subtle' color='red' leftSection={<IconX size={12} />} onClick={() => setRemove({ id: a.id, label: a.email, reason: '' })}>
                        Desactivar
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
              {data && data.accounts.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Text size='sm' c='dimmed'>
                      Aún no hay cuentas compartidas registradas.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>
      <Modal opened={Boolean(remove)} onClose={() => setRemove(null)} title={`Desactivar ${remove?.label ?? ''}`} centered>
        <Stack>
          <Textarea autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Motivo' required autosize minRows={2} value={remove?.reason ?? ''} onChange={(e) => remove && setRemove({ ...remove, reason: e.currentTarget.value })} />
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setRemove(null)}>
              Volver
            </Button>
            <Button
              color='red'
              disabled={(remove?.reason.trim().length ?? 0) < 5}
              onClick={async () => {
                if (!remove) return;
                const ok = await act(() => sgcSend(`/api/sgc/shared-accounts/${remove.id}/deactivate`, 'POST', { company: idCompany, reason: remove.reason.trim() }), 'Cuenta compartida desactivada.');
                if (ok) setRemove(null);
              }}
            >
              Desactivar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
