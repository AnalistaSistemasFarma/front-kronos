'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Popover,
  SegmentedControl,
  Select,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCertificate,
  IconDeviceDesktop,
  IconLicense,
  IconPhone,
  IconPlus,
  IconSitemap,
  IconTrash,
  IconWorld,
  IconWorldWww,
} from '@tabler/icons-react';
import {
  TOPOLOGY_GROUPS,
  buildTopologyTree,
  descendantIds,
  type TopologyGroup,
  type TopologyNode,
  type TopologyOption,
  type TopologyTreeNode,
} from '../../lib/it-dashboard/topology';
import { iconForAssetType } from './assetTypeIcons';
import classes from './topology.module.css';

type IconType = typeof IconWorld;

/** Icon for a node that is not an asset (or an asset without photo). */
function iconFor(node: Pick<TopologyNode, 'kind' | 'iconKey'>): IconType {
  if (node.kind === 'internet') return IconWorld;
  if (node.kind === 'telephony') return IconPhone;
  if (node.kind === 'software') {
    if (node.iconKey.endsWith('certificado')) return IconCertificate;
    if (node.iconKey.endsWith('dominio')) return IconWorldWww;
    return IconLicense;
  }
  return iconForAssetType(node.iconKey) as IconType;
}

const KIND_COLOR: Record<string, string> = {
  asset: 'var(--mantine-color-blue-7)',
  software: 'var(--mantine-color-grape-7)',
  internet: 'var(--mantine-color-teal-7)',
  telephony: 'var(--mantine-color-orange-7)',
};

/** Asset photo when there is one; otherwise the icon of the element. */
function NodePicture({ node }: { node: TopologyNode }) {
  const [failed, setFailed] = useState(node.assetId == null);
  const Icon = iconFor(node);
  return (
    <div className={classes.picture}>
      {failed ? (
        <Icon size={44} stroke={1.4} color={KIND_COLOR[node.kind]} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated API image
        <img src={`/api/it-dashboard/assets/${node.assetId}/photo`} alt='' onError={() => setFailed(true)} />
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

const GROUP_ICONS: Record<TopologyGroup, IconType> = {
  asset: IconDeviceDesktop,
  software: IconLicense,
  provider: IconWorld,
};

/**
 * «Topología» window: network topology of the selected company. A «+» adds an
 * element: first choose Activos, Software or Proveedores, then the registered
 * item. Every node has its own «+» to connect another element below it, and a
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
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ parentId: number | null } | null>(null);
  const [group, setGroup] = useState<TopologyGroup>('asset');
  const [options, setOptions] = useState<TopologyOption[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openNode, setOpenNode] = useState<number | null>(null);

  useEffect(() => {
    if (!opened || companyId == null) return;
    let cancelled = false;
    setNodes(null);
    setError(null);
    setAdding(null);
    setOpenNode(null);
    fetch(`/api/it-dashboard/topology?company=${companyId}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar la topología.');
        if (!cancelled) setNodes((j.nodes ?? []) as TopologyNode[]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [opened, companyId]);

  /* Items of the chosen group (reloaded every time the group or the topology changes). */
  useEffect(() => {
    if (!adding || companyId == null) return;
    let cancelled = false;
    setOptions(null);
    setPicked(null);
    fetch(`/api/it-dashboard/topology?company=${companyId}&options=${group}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudieron cargar los elementos.');
        if (!cancelled) setOptions((j.options ?? []) as TopologyOption[]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [adding, group, companyId, nodes]);

  const tree = useMemo(() => buildTopologyTree(nodes ?? []), [nodes]);
  const selectData = useMemo(() => {
    const groups = new Map<string, Array<{ value: string; label: string }>>();
    for (const o of options ?? []) {
      groups.set(o.group, [...(groups.get(o.group) ?? []), { value: `${o.kind}:${o.refId}`, label: o.label }]);
    }
    return [...groups.entries()].map(([g, items]) => ({ group: g, items }));
  }, [options]);

  const parentNode = adding?.parentId != null ? (nodes ?? []).find((n) => n.id === adding.parentId) : undefined;

  const add = async () => {
    if (!adding || !picked || companyId == null) return;
    const [kind, refId] = picked.split(':');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/it-dashboard/topology', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, kind, refId: Number(refId), parentId: adding.parentId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo agregar el elemento.');
      setNodes((json.nodes ?? []) as TopologyNode[]);
      setAdding(null);
      setPicked(null);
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
      ? `¿Quitar «${node.title}» y los ${below} elemento(s) conectados debajo? Los registros no se borran.`
      : `¿Quitar «${node.title}» de la topología? El registro no se borra.`;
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
    setPicked(null);
    setAdding({ parentId });
  };

  const renderNode = (n: TopologyTreeNode): ReactNode => (
    <li key={n.id}>
      <Popover
        opened={openNode === n.id}
        onChange={(o) => setOpenNode(o ? n.id : null)}
        width={270}
        position='bottom'
        withArrow
        shadow='md'
        zIndex={400}
      >
        <Popover.Target>
          <UnstyledButton className={classes.node} onClick={() => setOpenNode((cur) => (cur === n.id ? null : n.id))}>
            <NodePicture node={n} />
            <span className={classes.caption}>{n.title}</span>
            <span className={classes.type}>{n.subtitle}</span>
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <Stack gap={6}>
            <Text fw={700} size='sm'>
              {n.title}
            </Text>
            {n.details.map((d) => (
              <Row key={d.label} label={d.label} value={d.value} />
            ))}
            {n.status ? (
              <Row
                label='Estado'
                value={
                  <Badge size='xs' variant='light' color={n.statusColor}>
                    {n.status}
                  </Badge>
                }
              />
            ) : null}
            <Group justify='space-between' mt={4}>
              <Button size='compact-xs' variant='light' leftSection={<IconPlus size={12} />} onClick={() => startAdd(n.id)}>
                Conectar elemento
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
      <AddButton size='sm' label={`Conectar un elemento a ${n.title}`} onClick={() => startAdd(n.id)} />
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
            <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' withCloseButton onClose={() => setError(null)}>
              {error}
            </Alert>
          ) : null}

          {adding ? (
            <Paper withBorder radius='md' p='sm'>
              <Stack gap='xs'>
                <Text size='sm' fw={600}>
                  {parentNode ? `Conectar debajo de «${parentNode.title}»` : 'Agregar a la topología'}
                </Text>
                <SegmentedControl
                  value={group}
                  onChange={(v) => setGroup(v as TopologyGroup)}
                  data={TOPOLOGY_GROUPS.map((g) => {
                    const Icon = GROUP_ICONS[g.value];
                    return {
                      value: g.value,
                      label: (
                        <Group gap={6} wrap='nowrap' justify='center'>
                          <Icon size={16} />
                          <span>{g.label}</span>
                        </Group>
                      ),
                    };
                  })}
                  w={{ base: '100%', sm: 480 }}
                />
                <Group align='flex-end' gap='xs' wrap='wrap'>
                  {options == null ? (
                    <Skeleton height={36} w={420} />
                  ) : (
                    <Select
                      aria-label='Elemento registrado'
                      placeholder={
                        options.length
                          ? 'Busque y elija el elemento'
                          : group === 'asset'
                            ? 'No hay más activos de esta empresa'
                            : group === 'software'
                              ? 'No hay software registrado para esta empresa'
                              : 'No hay proveedores registrados para esta empresa'
                      }
                      data={selectData}
                      value={picked}
                      onChange={setPicked}
                      searchable
                      disabled={!options.length}
                      nothingFoundMessage='Sin coincidencias'
                      w={420}
                      maxDropdownHeight={320}
                      comboboxProps={{ zIndex: 500, withinPortal: true }}
                    />
                  )}
                  <Button onClick={() => void add()} loading={busy} disabled={!picked}>
                    Agregar
                  </Button>
                  <Button variant='default' onClick={() => setAdding(null)} disabled={busy}>
                    Cancelar
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ) : (
            <Text size='sm' c='dimmed'>
              Use el «+» grande para agregar un elemento principal y el «+» de cada elemento para conectar otro debajo. Haga clic en un elemento para ver sus datos.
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
                    <AddButton label='Agregar a la topología' onClick={() => startAdd(null)} />
                    <Text size='xs' c='dimmed'>
                      {tree.length ? 'Agregar' : 'Comience agregando un elemento'}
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
