'use client';

/**
 * One "Mis tableros" page. The server resolves every data component with the permissions of the person
 * who opens it (/api/my-dashboards/[id]) and returns a closed tree drawn with the chat OpenUI renderer.
 * The owner can edit the definition, archive the page or ask to share it (that creates a SynerLink request;
 * nothing is shared until an administrator approves it).
 */
import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { IconArrowLeft, IconRefresh, IconShare } from '@tabler/icons-react';
import DashboardPageShell from '@/components/dashboard/DashboardPageShell';
import { ChatUiTree } from '@/components/chat/openui/ChatUiBlock';
import type { ChatUiNode } from '@/lib/chat/openui/parse';

interface PageData {
  id: number;
  title: string;
  isOwner: boolean;
  version: number | null;
  authorAgentCode: string | null;
  updatedAt: string;
  spec: string | null;
  tree: ChatUiNode;
}

export default function MyDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [emails, setEmails] = useState('');
  const [reason, setReason] = useState('');
  const [shareResult, setShareResult] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    setLoading(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo abrir el tablero.');
      return;
    }
    setData(d as PageData);
    setTitle(d.title ?? '');
    setSpec(d.spec ?? '');
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, spec }),
    });
    const d = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) {
      setError(d.error ?? 'No se pudo guardar.');
      return;
    }
    setEditing(false);
    await load();
  };

  const archive = async () => {
    if (!window.confirm('¿Archivar este tablero? Dejará de verse en Mis tableros.')) return;
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (r.ok) window.location.href = '/process/my-dashboards';
    else setError('No se pudo archivar el tablero.');
  };

  const share = async () => {
    setShareBusy(true);
    setShareResult(null);
    const r = await fetch(`/api/my-dashboards/${encodeURIComponent(id)}/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails, reason }),
    });
    const d = await r.json().catch(() => ({}));
    setShareBusy(false);
    if (!r.ok) {
      setShareResult(d.error ?? 'No se pudo crear la solicitud.');
      return;
    }
    const skipped = (d.skipped ?? []) as string[];
    setShareResult(
      `Se creó la solicitud #${d.requestId} para ${d.pending} persona(s). Tecnología la revisa; cuando la aprueben, verán el tablero con sus propios datos.` +
        (skipped.length ? ` No se encontraron en SynerLink: ${skipped.join(', ')}.` : '')
    );
  };

  return (
    <DashboardPageShell
      title={data?.title ?? 'Tablero'}
      description={
        <Group gap='xs'>
          <Anchor component={Link} href='/process/my-dashboards' size='sm'>
            <Group gap={4} wrap='nowrap'>
              <IconArrowLeft size={14} aria-hidden /> Mis tableros
            </Group>
          </Anchor>
          {data && (
            <Text size='sm' c='dimmed'>
              · versión {data.version ?? '—'}
              {data.authorAgentCode ? ` · creado con ${data.authorAgentCode}` : ''}
            </Text>
          )}
          {data && !data.isOwner && <Badge variant='light'>Compartido conmigo</Badge>}
        </Group>
      }
      toolbar={
        <Group gap='xs'>
          <Button variant='default' leftSection={<IconRefresh size={16} />} onClick={() => void load()} loading={loading}>
            Actualizar
          </Button>
          {data?.isOwner && (
            <>
              <Button variant='light' leftSection={<IconShare size={16} />} onClick={() => setSharing(true)}>
                Compartir
              </Button>
              <Button variant='default' onClick={() => setEditing((v) => !v)}>
                {editing ? 'Cerrar edición' : 'Editar'}
              </Button>
            </>
          )}
        </Group>
      }
    >
      {error && (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      )}
      <Text size='xs' c='dimmed'>
        Los datos se consultan ahora, con sus permisos: cada persona ve solo lo que su usuario puede ver.
      </Text>

      {editing && data?.isOwner && (
        <Stack gap='sm'>
          <TextInput label='Título' value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={200} />
          <Textarea
            label='Definición'
            value={spec}
            onChange={(e) => setSpec(e.currentTarget.value)}
            autosize
            minRows={6}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 16 } }}
          />
          <Group justify='space-between'>
            <Button variant='subtle' color='red' onClick={() => void archive()}>
              Archivar tablero
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              Guardar nueva versión
            </Button>
          </Group>
        </Stack>
      )}

      {loading && !data ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        data && <ChatUiTree root={data.tree} />
      )}

      <Modal opened={sharing} onClose={() => setSharing(false)} title='Compartir tablero' centered>
        <Stack gap='sm'>
          <Text size='sm'>
            Compartir no entrega sus datos: crea una solicitud en SynerLink para que Tecnología la apruebe. Cada persona verá el
            tablero con sus propios datos y permisos.
          </Text>
          <Textarea
            label='Correos de SynerLink'
            description='Separados por coma o en líneas distintas (máximo 10).'
            value={emails}
            onChange={(e) => setEmails(e.currentTarget.value)}
            autosize
            minRows={2}
          />
          <Textarea label='Motivo (opcional)' value={reason} onChange={(e) => setReason(e.currentTarget.value)} autosize minRows={2} maxLength={500} />
          {shareResult && (
            <Alert variant='light' color='blue'>
              {shareResult}
            </Alert>
          )}
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setSharing(false)}>
              Cerrar
            </Button>
            <Button loading={shareBusy} disabled={!emails.trim()} onClick={() => void share()}>
              Crear solicitud
            </Button>
          </Group>
        </Stack>
      </Modal>
    </DashboardPageShell>
  );
}
