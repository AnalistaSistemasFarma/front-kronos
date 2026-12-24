'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Checkbox, Group, Paper, ScrollArea, Select, SimpleGrid, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { IconArrowLeft, IconCopy, IconSearch } from '@tabler/icons-react';
import type { ItAssetListItem } from '../../lib/it-dashboard/db';
import { MAX_DUPLICATE_ASSETS, type SoftwareTarget } from '../../lib/it-dashboard/assetSoftware';
import type { BaselineItem, BaselineSection } from '../../lib/it-dashboard/softwareBaseline';
import SoftwareListModal, { ErrorAlert, messageOf, send } from './SoftwareListModal';
import { text } from './assetFormat';

const LABELS: Record<BaselineSection, string> = { baseline: 'Software Asociado', specialized: 'Software Especializado' };
const COMBOBOX = { zIndex: 600, withinPortal: true } as const;

const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** Checks or unchecks every id of a visible list, keeping what is picked outside it. */
const toggleAll = (picked: number[], ids: number[]) =>
  ids.every((id) => picked.includes(id)) ? picked.filter((id) => !ids.includes(id)) : [...new Set([...picked, ...ids])];

const options = (values: string[]) => [...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));

/** Copies chosen software to chosen servers and computers, one by one or a whole category. */
function DuplicatePanel({ api, items, onCancel, onDone }: { api: string; items: BaselineItem[]; onCancel: () => void; onDone: (text: string) => void }) {
  const [targets, setTargets] = useState<SoftwareTarget[] | null>(null);
  const [pickedSoftware, setPickedSoftware] = useState<number[]>(() => items.map((i) => i.id));
  const [pickedAssets, setPickedAssets] = useState<number[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    send(`${api}?targets=1`, 'GET')
      .then((j) => {
        if (!cancelled) setTargets((j.targets ?? []) as SoftwareTarget[]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const categories = useMemo(() => options((targets ?? []).map((t) => t.category)), [targets]);
  const companies = useMemo(() => options((targets ?? []).map((t) => t.company)), [targets]);
  const q = query.trim().toLowerCase();
  const visible = (targets ?? []).filter(
    (t) =>
      (!category || t.category === category) &&
      (!company || t.company === company) &&
      (!q || `${t.name} ${t.label} ${t.serial} ${t.user}`.toLowerCase().includes(q))
  );
  const visibleIds = visible.map((t) => t.id);
  const softwareIds = items.map((i) => i.id);
  const tooMany = pickedAssets.length > MAX_DUPLICATE_ASSETS;

  const run = async () => {
    const n = pickedAssets.length;
    if (!window.confirm(`¿Copiar ${pickedSoftware.length} software a ${n} ${n === 1 ? 'activo' : 'activos'}? Lo que ya tengan no se repite ni se borra.`)) return;
    setSaving(true);
    setError(null);
    try {
      const r = await send(api, 'POST', { action: 'duplicate', itemIds: pickedSoftware, assetIds: pickedAssets });
      onDone(`Listo: ${r.copied ?? 0} registros copiados en ${r.assets ?? 0} activos. Los repetidos se omitieron.`);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      {error ? <ErrorAlert text={error} /> : null}
      <Text size='sm' fw={600}>
        1. Software que se va a copiar
      </Text>
      <Checkbox
        label='Todo el software de este activo'
        checked={softwareIds.length > 0 && softwareIds.every((id) => pickedSoftware.includes(id))}
        onChange={() => setPickedSoftware(toggleAll(pickedSoftware, softwareIds))}
      />
      <ScrollArea.Autosize mah='22vh' type='auto' offsetScrollbars>
        <Stack gap={6} pl='md'>
          {items.map((i) => (
            <Checkbox
              key={i.id}
              label={i.name}
              description={[LABELS[i.section], i.version ? `Versión ${i.version}` : ''].filter(Boolean).join(' · ')}
              checked={pickedSoftware.includes(i.id)}
              onChange={() => setPickedSoftware(toggle(pickedSoftware, i.id))}
            />
          ))}
        </Stack>
      </ScrollArea.Autosize>

      <Group gap='xs'>
        <Text size='sm' fw={600}>
          2. Activos de destino
        </Text>
        <Badge size='sm' variant='light'>{`${pickedAssets.length} elegidos`}</Badge>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='xs'>
        <Select size='xs' label='Categoría' placeholder='Todas' data={categories} value={category} onChange={setCategory} clearable comboboxProps={COMBOBOX} />
        <Select size='xs' label='Empresa' placeholder='Todas' data={companies} value={company} onChange={setCompany} clearable comboboxProps={COMBOBOX} />
        <TextInput
          size='xs'
          label='Buscar'
          placeholder='Nombre, etiqueta, serial o usuario'
          leftSection={<IconSearch size={14} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      </SimpleGrid>
      {!targets ? (
        error ? null : <Skeleton height={140} />
      ) : !visible.length ? (
        <Text size='sm' c='dimmed'>
          No hay servidores ni equipos de cómputo con esos filtros.
        </Text>
      ) : (
        <>
          <Checkbox
            label={`${category ? `Toda la categoría ${category}` : 'Todos los que se muestran'} (${visible.length})`}
            checked={visibleIds.every((id) => pickedAssets.includes(id))}
            onChange={() => setPickedAssets(toggleAll(pickedAssets, visibleIds))}
          />
          <ScrollArea.Autosize mah='28vh' type='auto' offsetScrollbars>
            <Stack gap={6}>
              {visible.map((t) => (
                <Paper key={t.id} withBorder radius='sm' px='sm' py={6}>
                  <Checkbox
                    label={t.name || t.label || `Activo ${t.id}`}
                    description={[t.category, t.company, t.label, t.user].filter(Boolean).join(' · ')}
                    checked={pickedAssets.includes(t.id)}
                    onChange={() => setPickedAssets(toggle(pickedAssets, t.id))}
                  />
                </Paper>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </>
      )}
      <Group justify='flex-end' gap='xs'>
        <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={onCancel} disabled={saving}>
          Volver
        </Button>
        <Button
          leftSection={<IconCopy size={16} />}
          onClick={() => void run()}
          loading={saving}
          disabled={!pickedSoftware.length || !pickedAssets.length || tooMany}
        >
          {tooMany ? `Máximo ${MAX_DUPLICATE_ASSETS} activos por copia` : 'Duplicar'}
        </Button>
      </Group>
    </Stack>
  );
}

/** «Software Asociado» of a server or computer (2026-12-23). */
export default function AssetSoftwareModal({ asset, opened, onClose }: { asset: ItAssetListItem; opened: boolean; onClose: () => void }) {
  const api = `/api/it-dashboard/assets/${asset.id}/software`;
  return (
    <SoftwareListModal
      opened={opened}
      onClose={onClose}
      api={api}
      listUrl={api}
      title='Software Asociado'
      subtitle={`${text(asset.name)} · ${text(asset.company)}`}
      labels={LABELS}
      perCompany={false}
      companyId={asset.companyId}
      zIndex={500}
      renderDuplicate={(p) => <DuplicatePanel api={api} {...p} />}
    />
  );
}
