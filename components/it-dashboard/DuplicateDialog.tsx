'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Group, Modal, ScrollArea, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconCopy } from '@tabler/icons-react';

export interface DuplicateResult {
  companyId: number;
  ok: boolean;
  error?: string;
}

/**
 * «Duplicar» (2026-12-04): copies a record to other companies (and, for
 * software, to another section). The caller does the copy for each company
 * through the normal create endpoint, so the usual validations apply.
 */
export default function DuplicateDialog({
  opened,
  onClose,
  title,
  companies,
  currentCompanyId,
  sections,
  currentSection,
  onDuplicate,
}: {
  opened: boolean;
  onClose: () => void;
  /** Name of the record being copied. */
  title: string;
  companies: Array<{ id: number; name: string }>;
  currentCompanyId: number | null;
  /** Sections the record can go to; with one section the selector is hidden. */
  sections: Array<{ value: string; label: string }>;
  currentSection: string;
  onDuplicate: (companyId: number, section: string) => Promise<DuplicateResult>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [section, setSection] = useState(currentSection);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<DuplicateResult[] | null>(null);

  useEffect(() => {
    if (!opened) return;
    setSelected([]);
    setSection(currentSection);
    setResults(null);
  }, [opened, currentSection]);

  const options = companies.filter((c) => c.id > 0);
  const name = (id: number) => options.find((c) => c.id === id)?.name ?? `Empresa ${id}`;

  const run = async () => {
    setBusy(true);
    const out: DuplicateResult[] = [];
    for (const id of selected.map(Number)) {
      try {
        out.push(await onDuplicate(id, section));
      } catch (e) {
        out.push({ companyId: id, ok: false, error: e instanceof Error ? e.message : 'No se pudo copiar.' });
      }
    }
    setResults(out);
    setBusy(false);
  };

  const okCount = results?.filter((r) => r.ok).length ?? 0;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='lg'
      radius='md'
      centered
      zIndex={700}
      title={
        <Group gap='xs'>
          <IconCopy size={18} />
          <Text fw={700}>{`Duplicar · ${title}`}</Text>
        </Group>
      }
    >
      <Stack gap='sm'>
        {results ? (
          <>
            <Alert color={okCount === results.length ? 'teal' : 'orange'} variant='light' icon={<IconAlertCircle size={18} />}>
              {`Se copió en ${okCount} de ${results.length} empresa${results.length === 1 ? '' : 's'}.`}
            </Alert>
            <Stack gap={4}>
              {results.map((r) => (
                <Text key={r.companyId} size='sm' c={r.ok ? undefined : 'red'}>
                  {`${r.ok ? '✔' : '✖'} ${name(r.companyId)}${r.ok ? '' : ` — ${r.error ?? 'No se pudo copiar.'}`}`}
                </Text>
              ))}
            </Stack>
            <Group justify='flex-end'>
              <Button onClick={onClose}>Cerrar</Button>
            </Group>
          </>
        ) : (
          <>
            <Text size='sm' c='dimmed'>
              Se crea un registro nuevo con los mismos datos en cada empresa que elija. Después puede ajustar cada copia por separado.
            </Text>
            {sections.length > 1 ? (
              <Select
                label='Sección'
                data={sections}
                value={section}
                onChange={(v) => setSection(v ?? currentSection)}
                allowDeselect={false}
                comboboxProps={{ zIndex: 800, withinPortal: true }}
              />
            ) : null}
            <Group justify='space-between'>
              <Text size='sm' fw={600}>
                Empresas
              </Text>
              <Group gap='xs'>
                <Button size='compact-xs' variant='subtle' onClick={() => setSelected(options.filter((c) => c.id !== currentCompanyId).map((c) => String(c.id)))}>
                  Todas
                </Button>
                <Button size='compact-xs' variant='subtle' color='gray' onClick={() => setSelected([])}>
                  Ninguna
                </Button>
              </Group>
            </Group>
            <ScrollArea.Autosize mah={280} type='auto'>
              <Checkbox.Group value={selected} onChange={setSelected}>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={6}>
                  {options.map((c) => (
                    <Checkbox
                      key={c.id}
                      value={String(c.id)}
                      label={c.id === currentCompanyId ? `${c.name} (actual)` : c.name}
                    />
                  ))}
                </SimpleGrid>
              </Checkbox.Group>
            </ScrollArea.Autosize>
            <Group justify='flex-end' gap='xs'>
              <Button variant='default' onClick={onClose} disabled={busy}>
                Cancelar
              </Button>
              <Button leftSection={<IconCopy size={16} />} loading={busy} disabled={!selected.length} onClick={() => void run()}>
                {`Duplicar en ${selected.length} empresa${selected.length === 1 ? '' : 's'}`}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
