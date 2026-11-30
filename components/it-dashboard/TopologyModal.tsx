'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Popover,
  Select,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconAlertCircle, IconPlus, IconSitemap, IconTrash } from '@tabler/icons-react';
import type { ItAssetListItem } from '../../lib/it-dashboard/db';
import {
  buildTopologyTree,
  descendantIds,
  nodeCaption,
  type TopologyNode,
  type TopologyTreeNode,
} from '../../lib/it-dashboard/topology';
import { formatTypeName } from '../../lib/it-dashboard/aggregate';
import { statusColor, text } from './assetFormat';
import { iconForAssetType } from './assetTypeIcons';
import classes from './topology.module.css';

/** Asset picture (uploaded photo) or, when it has none, the icon of its type. */
function NodePicture({ assetId, type }: { assetId: number; type: string | null }) {
  const [failed, setFailed] = useState(false);
  const Icon = iconForAssetType(type ?? '');
  return (
    <div className={classes.picture}>
      {failed ? (
        <Icon size={44} stroke={1.4} color='var(--mantine-color-blue-7)' />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated API image
        <img src={`/api/it-dashboard/assets/${assetId}/photo`} alt='' onError={() => setFailed(true)} />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Group justify='space-between' gap='md' wrap='nowrap'>
      <Text size='xs' c='dimmed'>
        {label}
      </Text>
      <Text size='xs' fw={500} ta='right' style={{ wordBreak: 'break-word' }} component='div'>
        {value}
      </Text>
    </Group>
  );
}

function AddButton({ label, onClick, size = 'md' }: { label: string; onClick: () => void; size?: 'sm' | 'md' }) {
  return (
    <Tooltip label={label} withArrow>
      <ActionIcon
        variant='filled'
        radius='xl'
        size={size === 'sm' ? 'sm' : 'xl'}
        onClick={onClick}
        aria-label={label}
        className={size === 'sm' ? classes.plus : undefined}
      >
        <IconPlus size={size === 'sm' ? 14 : 22} />
      </ActionIcon>
    </Tooltip>
  );
}

/**
 * «Topología» window: network topology of the selected company. A «+» adds an
 * asset; every node has its own «+» to connect another asset below it, and a
 * click on a node shows a small window with its main data.
 */
export default function TopologyModal({
  opened,
  onClose,
  companyId,
  companyName,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
}) {
  const [nodes, setNodes] = useState<TopologyNode[] | null>(null);
  const [assets, setAssets] = useState<ItAssetListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ parentId: number | null } | null>(null);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openNode, setOpenNode] = useState<number | null>(null);

  useEffect(() => {
    if (!opened || companyId == null) return;
    let cancelled = false;
    setNodes(null);
    setError(null);
    setAdding(null);
    setOpenNode(null);
    Promise.all([
      fetch(`/api/it-dashboard/topology?company=${companyId}`, { cache: 'no-store' }).then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar la topología.');
        return (j.nodes ?? []) as TopologyNode[];
      }),
      fetch(`/api/it-dashboard/assets?company=${companyId}`, { cache: 'no-store' }).then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudieron cargar los activos.');
        return (j.assets ?? []) as ItAssetListItem[];
      }),
    ])
      .then(([n, a]) => {
        if (cancelled) return;
        setNodes(n);
        setAssets(a);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [opened, companyId]);

  const tree = useMemo(() => buildTopologyTree(nodes ?? []), [nodes]);
  const used = useMemo(() => new Set((nodes ?? []).map((n) => n.assetId)), [nodes]);
  const options = useMemo(() => {
    const groups = new Map<string, Array<{ value: string; label: string }>>();
    for (const a of assets) {
      if (used.has(a.id)) continue;
      const group = formatTypeName(a.type ?? 'Sin tipo');
      const label = [a.name, a.label, a.serial].map((v) => (v ?? '').trim()).filter(Boolean).join(' · ') || `Activo ${a.id}`;
      groups.set(group, [...(groups.get(group) ?? []), { value: String(a.id), label }]);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es'))
      .map(([group, items]) => ({ group, items }));
  }, [assets, used]);

  const parentNode = adding?.parentId != null ? (nodes ?? []).find((n) => n.id === adding.parentId) : undefined;
  const parentName = parentNode ? nodeCaption(parentNode) : null;

  const add = async () => {
    if (!adding || !assetId || companyId == null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/it-dashboard/topology', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, assetId: Number(assetId), parentId: adding.parentId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo agregar el activo.');
      setNodes((json.nodes ?? []) as TopologyNode[]);
      setAdding(null);
      setAssetId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (node: TopologyNode) => {
    if (companyId == null) return;
    const below = descendantIds(nodes ?? [], node.id).length - 1;
    const msg = below
      ? `¿Quitar «${nodeCaption(node)}» y los ${below} elemento(s) conectados debajo? Los activos no se borran.`
      : `¿Quitar «${nodeCaption(node)}» de la topología? El activo no se borra.`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/it-dashboard/topology?company=${companyId}&node=${node.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo quitar el elemento.');
      setNodes((json.nodes ?? []) as TopologyNode[]);
      setOpenNode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  const startAdd = (parentId: number | null) => {
    setOpenNode(null);
    setAssetId(null);
    setAdding({ parentId });
  };

  const renderNode = (n: TopologyTreeNode): ReactNode => (
    <li key={n.id}>
      <Popover
        opened={openNode === n.id}
        onChange={(o) => setOpenNode(o ? n.id : null)}
        width={260}
        position='bottom'
        withArrow
        shadow='md'
        zIndex={400}
      >
        <Popover.Target>
          <UnstyledButton className={classes.node} onClick={() => setOpenNode((cur) => (cur === n.id ? null : n.id))}>
            <NodePicture assetId={n.assetId} type={n.type} />
            <span className={classes.caption}>{nodeCaption(n)}</span>
            <span className={classes.type}>{formatTypeName(n.type ?? '')}</span>
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <Stack gap={6}>
            <Text fw={700} size='sm'>
              {nodeCaption(n)}
            </Text>
            <Row label='Tipo' value={`${formatTypeName(n.type ?? '—')}${n.subtype ? ` · ${n.subtype}` : ''}`} />
            <Row label='Etiqueta' value={text(n.label)} />
            <Row label='Serial' value={text(n.serial)} />
            <Row label='Modelo' value={text(n.model)} />
            <Row label='Usuario' value={text(n.user)} />
            <Row label='Sede' value={text(n.site)} />
            <Row
              label='Estado'
              value={
                <Badge size='xs' variant='light' color={statusColor(n.status)}>
                  {text(n.status)}
                </Badge>
              }
            />
            <Group justify='space-between' mt={4}>
              <Button size='compact-xs' variant='light' leftSection={<IconPlus size={12} />} onClick={() => startAdd(n.id)}>
                Conectar activo
              </Button>
              <Button
                size='compact-xs'
                variant='subtle'
                color='red'
                leftSection={<IconTrash size={12} />}
                onClick={() => void remove(n)}
                disabled={busy}
              >
                Quitar
              </Button>
            </Group>
          </Stack>
        </Popover.Dropdown>
      </Popover>
      <AddButton size='sm' label={`Conectar un activo a ${nodeCaption(n)}`} onClick={() => startAdd(n.id)} />
      {n.children.length ? <ul>{n.children.map(renderNode)}</ul> : null}
    </li>
  );

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='95%'
      radius='md'
      centered
      title={
        <Group gap='sm' wrap='nowrap'>
          <ThemeIcon variant='light' radius='md' size='lg'>
            <IconSitemap size={20} />
          </ThemeIcon>
          <Stack gap={0}>
            <Text fw={700}>Topología de red</Text>
            <Text size='xs' c='dimmed'>
              {companyName}
            </Text>
          </Stack>
        </Group>
      }
    >
      {companyId == null ? (
        <Alert color='blue' variant='light' icon={<IconAlertCircle size={18} />}>
          Elija una empresa en el panel de la izquierda para ver o crear su topología de red.
        </Alert>
      ) : (
        <Stack gap='sm'>
          {error ? (
            <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
              {error}
            </Alert>
          ) : null}

          {adding ? (
            <Group align='flex-end' gap='xs' wrap='wrap'>
              <Select
                label={parentName ? `Conectar debajo de «${parentName}»` : 'Agregar activo a la topología'}
                placeholder='Busque por nombre, etiqueta o serial'
                data={options}
                value={assetId}
                onChange={setAssetId}
                searchable
                nothingFoundMessage='No hay más activos de esta empresa'
                w={420}
                maxDropdownHeight={320}
                comboboxProps={{ zIndex: 500, withinPortal: true }}
                autoFocus
              />
              <Button onClick={() => void add()} loading={busy} disabled={!assetId}>
                Agregar
              </Button>
              <Button variant='default' onClick={() => setAdding(null)} disabled={busy}>
                Cancelar
              </Button>
            </Group>
          ) : (
            <Text size='sm' c='dimmed'>
              Use el «+» grande para agregar un activo principal y el «+» de cada elemento para conectar otro debajo. Haga clic en un elemento para ver sus datos.
            </Text>
          )}

          {!nodes ? (
            error ? null : <Skeleton height={320} />
          ) : (
            <div className={classes.canvas}>
              <ul className={classes.tree}>
                {tree.map(renderNode)}
                <li>
                  <Stack align='center' gap={4} justify='center' style={{ minHeight: tree.length ? 110 : 260 }}>
                    <AddButton label='Agregar activo a la topología' onClick={() => startAdd(null)} />
                    <Text size='xs' c='dimmed'>
                      {tree.length ? 'Agregar' : 'Comience agregando un activo'}
                    </Text>
                  </Stack>
                </li>
              </ul>
            </div>
          )}
        </Stack>
      )}
    </Modal>
  );
}
