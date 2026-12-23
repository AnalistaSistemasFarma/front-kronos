'use client';

import type { ComponentType, ReactNode } from 'react';
import { ActionIcon, Anchor, Badge, Group, Paper, ScrollArea, Stack, Text, ThemeIcon, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { IconBell, IconCertificate, IconEdit, IconGitPullRequest, IconLicense, IconWorldWww } from '@tabler/icons-react';
import { categoryLabel, expiryState, groupByCategory, licenseTypeLabel, nextGenerationDate, softwareTotalCost, type SoftwareItem } from '../../lib/it-dashboard/software';
import { formatDate, formatMoney } from './assetFormat';

type IconType = ComponentType<{ size?: number }>;

/** The three sections, in this order (values are the stored it_software.kind). */
const SECTIONS: Array<{ kind: string; title: string; empty: string; color: string; icon: IconType }> = [
  { kind: 'software', title: 'SOFTWARE', empty: 'No hay software registrado.', color: 'blue', icon: IconLicense },
  { kind: 'certificado', title: 'CERTIFICADOS', empty: 'No hay certificados registrados.', color: 'grape', icon: IconCertificate },
  { kind: 'dominio', title: 'DOMINIOS', empty: 'No hay dominios registrados.', color: 'teal', icon: IconWorldWww },
];

/** Color of each software category; records without one use gray. */
const CATEGORY_COLOR: Record<string, string> = { licenciado: 'blue', open_source: 'teal', free: 'green', development: 'violet' };

function ExpiryChip({ date }: { date: string }) {
  const state = expiryState(date);
  if (state === 'none') {
    return (
      <Text size='xs' c='dimmed'>
        Sin vencimiento
      </Text>
    );
  }
  const color = state === 'expired' ? 'red' : state === 'soon' ? 'orange' : 'teal';
  const label = state === 'expired' ? 'Vencido' : state === 'soon' ? 'Por vencer' : 'Vigente';
  return (
    <Group gap={6} wrap='nowrap'>
      <Text size='xs'>{formatDate(date)}</Text>
      <Badge size='xs' variant='light' color={color}>
        {label}
      </Badge>
    </Group>
  );
}

function Row({
  item,
  showCompany,
  onEdit,
  onChanges,
}: {
  item: SoftwareItem;
  showCompany: boolean;
  onEdit: () => void;
  onChanges: () => void;
}) {
  const total = softwareTotalCost(item.licenses, item.cost);
  const nextGeneration = nextGenerationDate(item.generationDate, item.generationMonths);
  const meta = [
    showCompany ? item.company : '',
    categoryLabel(item.category),
    item.generationDate ? `Generado ${formatDate(item.generationDate)}` : '',
    nextGeneration ? `Próxima generación ${formatDate(nextGeneration)}` : '',
    item.area,
    item.provider,
    licenseTypeLabel(item.licenseType),
    item.licenses != null ? `${item.licenses} licencia(s)` : '',
    item.assignedTo,
    item.cost != null ? `${formatMoney(item.cost)} c/u` : '',
    total != null ? `Total ${formatMoney(total)}` : '',
    item.version ? `Versión ${item.version}` : '',
  ].filter(Boolean);

  return (
    <Paper withBorder radius='sm' px='sm' py={6}>
      <Group justify='space-between' wrap='nowrap' gap='sm'>
        <UnstyledButton component='div' role='button' tabIndex={0} onClick={onEdit} style={{ minWidth: 0, flex: 1 }} aria-label={`Ver ${item.description}`}>
          <Group gap={6} wrap='nowrap'>
            <Text size='sm' fw={600} lineClamp={1}>
              {item.description}
            </Text>
            {item.providerUrl ? (
              <Anchor
                href={item.providerUrl}
                target='_blank'
                rel='noopener noreferrer'
                size='xs'
                onClick={(e) => e.stopPropagation()}
              >
                Proveedor
              </Anchor>
            ) : null}
          </Group>
          <Text size='xs' c='dimmed' lineClamp={1}>
            {meta.join(' · ') || '—'}
          </Text>
        </UnstyledButton>
        <Group gap={6} wrap='nowrap' style={{ flexShrink: 0 }}>
          <ExpiryChip date={item.expirationDate} />
          {item.notifyEmails.length ? (
            <Tooltip label={item.notifyEmails.join(', ')} withArrow multiline maw={300}>
              <Badge size='xs' variant='light' color='blue' leftSection={<IconBell size={10} />}>
                {item.notifyEmails.length}
              </Badge>
            </Tooltip>
          ) : null}
          <Tooltip label='Actualizaciones, manuales y control de cambios' withArrow>
            <ActionIcon size='sm' variant='subtle' color='grape' aria-label={`Control de cambios de ${item.description}`} onClick={onChanges}>
              <IconGitPullRequest size={15} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label='Ver o editar' withArrow>
            <ActionIcon size='sm' variant='subtle' aria-label={`Editar ${item.description}`} onClick={onEdit}>
              <IconEdit size={15} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>
    </Paper>
  );
}

/**
 * Registered software listed in three sections (Software, Certificados,
 * Dominios), each sorted by expiration date (requested 2026-11-30). Software is
 * also grouped by category (2026-12-23).
 */
export default function SoftwareSections({
  items,
  showCompany,
  onEdit,
  onChanges,
  children,
}: {
  items: SoftwareItem[];
  showCompany: boolean;
  onEdit: (item: SoftwareItem) => void;
  onChanges: (item: SoftwareItem) => void;
  /** More sections, drawn after these ones. */
  children?: ReactNode;
}) {
  const byExpiry = (a: SoftwareItem, b: SoftwareItem) =>
    (a.expirationDate || '9999').localeCompare(b.expirationDate || '9999') || a.description.localeCompare(b.description, 'es');

  const row = (i: SoftwareItem) => (
    <Row key={i.id} item={i} showCompany={showCompany} onEdit={() => onEdit(i)} onChanges={() => onChanges(i)} />
  );

  return (
    <ScrollArea.Autosize mah='68vh' type='auto' offsetScrollbars>
      <Stack gap='md'>
        {SECTIONS.map((s) => {
          const list = items.filter((i) => i.kind === s.kind).sort(byExpiry);
          const Icon = s.icon;
          return (
            <Stack key={s.kind} gap={6}>
              <Group gap='xs'>
                <ThemeIcon size='sm' radius='md' variant='light' color={s.color}>
                  <Icon size={14} />
                </ThemeIcon>
                <Title order={6} c={s.color}>
                  {s.title}
                </Title>
                <Badge size='xs' variant='light' color={s.color}>
                  {list.length}
                </Badge>
              </Group>
              {list.length && s.kind === 'software' ? (
                groupByCategory(list).map((g) => (
                  <Stack key={g.value || 'none'} gap={6} pl='xs' mb={4}>
                    <Group gap={6}>
                      <Badge size='sm' variant='filled' color={CATEGORY_COLOR[g.value] ?? 'gray'} tt='none'>
                        {g.label}
                      </Badge>
                      <Text size='xs' c='dimmed'>
                        {g.items.length === 1 ? '1 registro' : `${g.items.length} registros`}
                      </Text>
                    </Group>
                    {g.items.map(row)}
                  </Stack>
                ))
              ) : list.length ? (
                list.map(row)
              ) : (
                <Text size='xs' c='dimmed' pl='xs'>
                  {s.empty}
                </Text>
              )}
            </Stack>
          );
        })}
        {children}
      </Stack>
    </ScrollArea.Autosize>
  );
}
