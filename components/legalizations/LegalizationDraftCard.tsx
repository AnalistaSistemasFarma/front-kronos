'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, List, Text } from '@mantine/core';
import { IconAlertTriangle, IconFileInvoice } from '@tabler/icons-react';
import { brandName } from '../../lib/brand/config';
import type { DraftView } from '../../lib/legalizations/draftService';

type Answer = Partial<DraftView> & { applies?: boolean; canCreate?: boolean; error?: string };

const STATE_COLOR: Record<string, string> = { Borrador: 'blue', Contabilizada: 'teal', Aprobada: 'teal' }; // english-check-ignore: SAP field name

/** The legalization that SynerLink left in SAP for this request, or what is missing to create it. Nothing in other requests. */
export default function LegalizationDraftCard({ requestId }: { requestId: number }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState('');

  const load = useCallback(async (create: boolean): Promise<Answer> => {
    const response = await fetch(create ? '/api/legalizations/draft' : `/api/legalizations/draft?requestId=${requestId}`, create ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId }) } : undefined);
    const data: Answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error);
    return data;
  }, [requestId]);

  useEffect(() => {
    let current = true;
    setAnswer(null);
    setFailure('');
    load(false).then((data) => current && setAnswer(data)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [load]);

  const create = async () => {
    setCreating(true);
    setFailure('');
    try {
      setAnswer(await load(true));
    } catch (error) {
      setFailure((error instanceof Error && error.message) || 'No se pudo crear el borrador. Intenta de nuevo.');
    } finally {
      setCreating(false);
    }
  };

  if (!answer?.applies) return null;
  const { draft, problems = [], suppliers = [], canCreate } = answer;
  return (
    <Card withBorder radius='md' p='md' shadow='sm' style={{ background: 'var(--app-surface)', borderColor: 'var(--app-border)' }} data-testid='legalization-draft'>
      <Group justify='space-between' gap='xs'>
        <Group gap='xs' wrap='nowrap'>
          <IconFileInvoice size={18} aria-hidden />
          <Text fw={600}>Legalización en SAP</Text>
        </Group>
        {draft?.state && (
          <Badge color={STATE_COLOR[draft.state] ?? 'gray'} variant='light'>
            {draft.state}
          </Badge>
        )}
      </Group>
      {draft ? (
        <>
          <Text mt='xs'>
            Número <b>{draft.number}</b>
            {draft.lines > 0 && ` · ${draft.lines} ${draft.lines === 1 ? 'línea' : 'líneas'} · $ ${draft.total.toLocaleString('es-CO')}`}
            {draft.journal && ` · asiento ${draft.journal}`}
          </Text>
          {draft.state === 'Borrador' && (
            <Text size='sm' c='dimmed' mt={4}>
              Ábrela en SAP, en el módulo Legalizaciones, para revisarla y contabilizarla.
            </Text>
          )}
          {!draft.complete && (
            <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />}>
              Las líneas no suman el total. Revísala en SAP antes de contabilizar.
            </Alert>
          )}
        </>
      ) : suppliers.length > 0 ? (
        <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title={suppliers.length === 1 ? 'Falta crear un proveedor en SAP' : `Falta crear ${suppliers.length} proveedores en SAP`}>
          <List size='sm' spacing={4}>
            {suppliers.map(({ nit, name }) => (
              <List.Item key={nit}>
                {name && <b>{name} · </b>}NIT {nit}
              </List.Item>
            ))}
          </List>
          <Text size='sm' mt='xs'>
            Los datos están en las facturas adjuntas. Al resolver la tarea, {brandName()} crea el borrador de la legalización.
          </Text>
        </Alert>
      ) : (
        <>
          <Alert mt='sm' color='orange' icon={<IconAlertTriangle size={18} />} title={problems.length ? 'No se creó el borrador' : 'El borrador está pendiente'}>
            {problems.length ? (
              <List size='sm' spacing={4}>
                {problems.map((problem) => (
                  <List.Item key={problem}>{problem}</List.Item>
                ))}
              </List>
            ) : (
              `${brandName()} lo crea después de la autorización.`
            )}
          </Alert>
          {canCreate && (
            <Button mt='sm' onClick={create} loading={creating}>
              Crear borrador
            </Button>
          )}
        </>
      )}
      {failure && (
        <Text mt='xs' size='sm' c='red' role='alert'>
          {failure}
        </Text>
      )}
    </Card>
  );
}
