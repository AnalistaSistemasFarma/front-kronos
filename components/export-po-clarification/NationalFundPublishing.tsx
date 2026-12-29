'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Autocomplete, Badge, Button, Card, Checkbox, Group, Loader, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconBuildingBank, IconCheck, IconEyeCheck, IconMessage, IconSend, IconTrash } from '@tabler/icons-react';
import { REVIEW_LABEL, type ReviewState } from '../../lib/portal-publications/constants';

interface Attachment {
  id: string;
  name: string;
}

interface PublicationItem {
  id: number;
  contract: string;
  lot: string;
  fileId: string;
  fileName: string;
  publishedAt: string;
  publishedByName: string | null;
  publishedBy: string;
  reviewState: ReviewState;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

interface PublicationsResponse {
  canPublish: boolean;
  configured: boolean;
  items: PublicationItem[];
  folders: { contract: string; lot: string }[];
}

const REVIEW_COLOR: Record<ReviewState, string> = {
  pending: 'gray',
  received: 'blue',
  approved: 'green',
  observed: 'orange',
};
const REVIEW_ICON: Record<ReviewState, React.ReactNode> = {
  pending: null,
  received: <IconEyeCheck size={12} />,
  approved: <IconCheck size={12} />,
  observed: <IconMessage size={12} />,
};

function formatDay(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * «Publicar al Fondo Nacional»: picks attachments of the request and publishes them to the
 * national fund in the third-party portal, in folders contract → lot. Shows what is published,
 * the fund's review (received / approved / observations) and lets the publisher withdraw it.
 */
export default function NationalFundPublishing({ requestId, files }: { requestId: number; files: Attachment[] }) {
  const [data, setData] = useState<PublicationsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);
  const [contract, setContract] = useState('');
  const [lot, setLot] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/export-po-clarification/${requestId}/publications`, { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as Partial<PublicationsResponse> & { error?: string };
      if (!res.ok) throw new Error(body.error || 'No se pudieron cargar las publicaciones');
      setData(body as PublicationsResponse);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const byFile = useMemo(() => new Map((data?.items ?? []).map((p) => [p.fileId, p])), [data]);
  const contracts = useMemo(() => [...new Set((data?.folders ?? []).map((f) => f.contract))], [data]);
  const lots = useMemo(
    () => [...new Set((data?.folders ?? []).filter((f) => !contract || f.contract === contract).map((f) => f.lot))],
    [data, contract]
  );

  if (error) return <Alert color='red' icon={<IconAlertCircle size={16} />}>{error}</Alert>;
  if (!data) return <Loader size='sm' />;

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const publish = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch(`/api/export-po-clarification/${requestId}/publications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contract, lot, fileIds: selected }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'No se pudo publicar');
      setOpened(false);
      setSelected([]);
      await load();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (p: PublicationItem) => {
    if (!window.confirm(`¿Retirar «${p.fileName}» del portal? El Fondo Nacional dejará de verlo.`)) return;
    setRevoking(p.id);
    try {
      const res = await fetch(`/api/export-po-clarification/${requestId}/publications/${p.id}`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'No se pudo retirar');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRevoking(null);
    }
  };

  return (
    <Card withBorder>
      <Group justify='space-between' mb='xs' wrap='wrap'>
        <Group gap='xs'>
          <IconBuildingBank size={18} />
          <Text fw={600}>Fondo Nacional (portal de terceros)</Text>
        </Group>
        {data.canPublish ? (
          <Tooltip
            label={data.configured ? 'Marque los documentos y publíquelos' : 'Falta configurar el cliente del Fondo Nacional en SynerLink'}
            withArrow
          >
            <Button
              leftSection={<IconSend size={16} />}
              disabled={!data.configured || selected.length === 0}
              onClick={() => {
                setFormError(null);
                setOpened(true);
              }}
            >
              Publicar al Fondo Nacional{selected.length ? ` (${selected.length})` : ''}
            </Button>
          </Tooltip>
        ) : null}
      </Group>
      <Text size='sm' c='dimmed' mb='sm'>
        Lo publicado aparece en el portal del Fondo Nacional en la carpeta Contrato → Lote. Ellos pueden verlo, descargarlo y
        marcarlo como recibido, conforme o con observaciones.
      </Text>

      {files.length === 0 ? (
        <Text size='sm' c='dimmed'>
          Adjunte primero los documentos en la solicitud.
        </Text>
      ) : (
        <Stack gap='xs'>
          {files.map((f) => {
            const p = byFile.get(f.id);
            return (
              <Group key={f.id} justify='space-between' wrap='nowrap' align='flex-start'>
                <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }} align='flex-start'>
                  {data.canPublish ? (
                    <Checkbox
                      checked={selected.includes(f.id)}
                      onChange={() => toggle(f.id)}
                      aria-label={`Elegir ${f.name}`}
                      mt={2}
                    />
                  ) : null}
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text size='sm' truncate>
                      {f.name}
                    </Text>
                    {p ? (
                      <Text size='xs' c='dimmed'>
                        Publicado en {p.contract} / {p.lot} · {formatDay(p.publishedAt)} por {p.publishedByName ?? p.publishedBy}
                      </Text>
                    ) : (
                      <Text size='xs' c='dimmed'>
                        No publicado
                      </Text>
                    )}
                    {p?.reviewNote ? (
                      <Text size='xs' c='orange'>
                        Observación del Fondo: {p.reviewNote}
                      </Text>
                    ) : null}
                  </Stack>
                </Group>
                {p ? (
                  <Group gap={6} wrap='nowrap'>
                    <Tooltip
                      label={p.reviewedAt ? `${p.reviewedBy ?? 'Fondo Nacional'} · ${formatDay(p.reviewedAt)}` : 'El Fondo aún no lo revisa'}
                      withArrow
                    >
                      <Badge variant='light' radius='xl' color={REVIEW_COLOR[p.reviewState]} leftSection={REVIEW_ICON[p.reviewState]}>
                        {REVIEW_LABEL[p.reviewState]}
                      </Badge>
                    </Tooltip>
                    {data.canPublish ? (
                      <Button
                        size='xs'
                        variant='subtle'
                        color='red'
                        leftSection={<IconTrash size={14} />}
                        loading={revoking === p.id}
                        onClick={() => void revoke(p)}
                      >
                        Retirar
                      </Button>
                    ) : null}
                  </Group>
                ) : null}
              </Group>
            );
          })}
        </Stack>
      )}

      <Modal opened={opened} onClose={() => setOpened(false)} title='Publicar al Fondo Nacional' centered>
        <Stack>
          <Text size='sm'>
            {selected.length} documento(s) se publicarán en el portal. Si alguno ya estaba publicado, se mueve a esta carpeta.
          </Text>
          <Autocomplete
            label='Contrato'
            placeholder='Ej.: Contrato 2027-001'
            data={contracts}
            value={contract}
            onChange={setContract}
            required
            maxLength={120}
          />
          <Autocomplete
            label='Lote'
            placeholder='Ej.: Lote 1'
            data={lots}
            value={lot}
            onChange={setLot}
            required
            maxLength={120}
          />
          {formError ? (
            <Alert color='red' icon={<IconAlertCircle size={16} />}>
              {formError}
            </Alert>
          ) : null}
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setOpened(false)}>
              Cancelar
            </Button>
            <Button
              leftSection={<IconSend size={16} />}
              loading={saving}
              disabled={!contract.trim() || !lot.trim()}
              onClick={() => void publish()}
            >
              Publicar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
