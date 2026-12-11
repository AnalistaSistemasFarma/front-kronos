'use client';

import { useMemo, useState, type ReactElement } from 'react';
import { ActionIcon, Badge, Divider, Group, HoverCard, Popover, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconFileText, IconInfoCircle, IconLink, IconListCheck, IconMail, IconMessages } from '@tabler/icons-react';
import { buildProjectPreview, type PreviewCount, type ProjectPreview } from '../../../lib/proyectos/portfolio-preview';
import type { ProyectoResumenDto } from '../../../lib/proyectos/tipos';
import AgentAvatar from '../../chat/AgentAvatar';
import CompanyMark from '../CompanyMark';
import { AgentesApilados, StackedPeople } from '../ui';
import { HealthBadge, ProgressLine, StatusBadge } from './ScheduleParts';
import { PriorityBadge } from './PriorityParts';
import css from './portfolio.module.css';

/**
 * Project preview of the portfolio timeline (2026-12-11). With a mouse it opens on hover over the
 * project's row or bar (short delay); on a touch screen there is no hover, so the row shows an info
 * button that opens the same card with a tap. The content comes from the list already loaded
 * (lib/proyectos/portfolio-preview.ts): no request per hover, nothing beyond the person's projects.
 */

/** Pointer that can hover (mouse, trackpad). Touch screens get the info button instead. */
export const HOVER_QUERY = '(hover: hover) and (pointer: fine)';

const COUNT_ICONS: Record<PreviewCount['key'], typeof IconLink> = {
  openTasks: IconListCheck,
  requests: IconLink,
  emails: IconMail,
  conversations: IconMessages,
  files: IconFileText,
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={css.previewSection}>
      <Text size='xs' fw={600} c='dimmed' className={css.previewLabel}>
        {title}
      </Text>
      {children}
    </div>
  );
}

export function ProjectPreviewContent({ project, preview }: { project: ProyectoResumenDto; preview: ProjectPreview }) {
  const p = preview;
  return (
    <Stack gap={10} data-testid='portafolio-vista-previa'>
      <div>
        <Text fw={700} size='sm' lh={1.3} lineClamp={2}>
          {p.name}
        </Text>
        <Group gap={6} mt={6} wrap='wrap'>
          <Badge size='xs' variant='light' color='blue' radius='sm' style={{ textTransform: 'none' }} leftSection={<CompanyMark name={p.company} size={10} />}>
            {p.company}
          </Badge>
          {p.priority && <PriorityBadge priority={p.priority.value} size='xs' />}
          {p.status && <StatusBadge status={p.status.value} size='xs' />}
          {p.health && <HealthBadge health={p.health.value} size='xs' />}
        </Group>
      </div>

      {project.schedule && p.dates && (
        <>
          <ProgressLine schedule={project.schedule} size='sm' />
          <div className={css.previewDates}>
            <div>
              <Text size='xs' c='dimmed'>
                Inicio
              </Text>
              <Text size='xs' fw={600}>
                {p.dates.start}
              </Text>
            </div>
            <div>
              <Text size='xs' c='dimmed'>
                Fin planeado
              </Text>
              <Text size='xs' fw={600}>
                {p.dates.plannedEnd}
              </Text>
            </div>
            <div>
              <Text size='xs' c='dimmed'>
                Fin real
              </Text>
              <Text size='xs' fw={600}>
                {p.dates.actualEnd ?? '—'}
              </Text>
            </div>
          </div>
          {p.dates.suggested && (
            <Text size='xs' c='dimmed' fs='italic'>
              Fechas sugeridas, sin confirmar.
            </Text>
          )}
        </>
      )}

      {p.responsibles.length > 0 && (
        <Section title={p.responsibles.length === 1 ? 'Responsable' : 'Responsables'}>
          <Stack gap={4}>
            {p.responsibles.slice(0, 4).map((r) => (
              <Group key={r.id} gap={6} wrap='nowrap'>
                <AgentAvatar code={r.id} displayName={r.name} avatarUrl={r.avatarUrl} size={20} showStatus={false} withTooltip={false} />
                <Text size='xs' className={css.previewTruncate}>
                  {r.name}
                </Text>
              </Group>
            ))}
          </Stack>
        </Section>
      )}

      {(p.members.length > 0 || p.moreMembers > 0) && (
        <Section title='Miembros'>
          <Group gap={8} wrap='nowrap'>
            <StackedPeople people={p.members} size={20} max={5} />
            <Text size='xs' c='dimmed' className={css.previewTruncate}>
              {p.membersSummary}
            </Text>
          </Group>
        </Section>
      )}

      {p.agents.length > 0 && (
        <Section title={p.agents.length === 1 ? 'Asistente' : 'Asistentes'}>
          <Group gap={8} wrap='nowrap'>
            <AgentesApilados agentes={p.agents} size={20} />
            <Text size='xs' className={css.previewTruncate}>
              {p.agents.map((a) => a.displayName).join(', ')}
            </Text>
          </Group>
        </Section>
      )}

      {p.description && (
        <Text size='xs' c='dimmed' lh={1.45} lineClamp={4}>
          {p.description}
        </Text>
      )}

      <Divider />
      <Group gap={6} wrap='wrap'>
        {p.counts.map((c) => {
          const Icon = COUNT_ICONS[c.key];
          return (
            <span key={c.key} className={css.previewCount}>
              <Icon size={12} aria-hidden /> {c.value} {c.label}
            </span>
          );
        })}
      </Group>
      {p.lastActivity && (
        <Text size='xs' c='dimmed'>
          Última actividad: {p.lastActivity}
        </Text>
      )}
    </Stack>
  );
}

/** Hover card around a row label or a bar. Without a hover-capable pointer it renders the child alone. */
export function ProjectHoverPreview({ project, children }: { project: ProyectoResumenDto; children: ReactElement }) {
  const canHover = useMediaQuery(HOVER_QUERY) ?? false;
  const [opened, setOpened] = useState(false);
  // Built only when the card opens (the list may carry 200 projects).
  const preview = useMemo(() => (opened ? buildProjectPreview(project) : null), [opened, project]);
  if (!canHover) return children;
  return (
    <HoverCard
      width={340}
      openDelay={350}
      closeDelay={120}
      shadow='md'
      withinPortal
      position='bottom-start'
      middlewares={{ flip: true, shift: true }}
      onOpen={() => setOpened(true)}
      onClose={() => setOpened(false)}
    >
      <HoverCard.Target>{children}</HoverCard.Target>
      <HoverCard.Dropdown className={css.previewDropdown}>{preview && <ProjectPreviewContent project={project} preview={preview} />}</HoverCard.Dropdown>
    </HoverCard>
  );
}

/** Info button that opens the preview with a tap (touch screens only). */
export function ProjectPreviewButton({ project }: { project: ProyectoResumenDto }) {
  const canHover = useMediaQuery(HOVER_QUERY) ?? true;
  const [opened, setOpened] = useState(false);
  const preview = useMemo(() => (opened ? buildProjectPreview(project) : null), [opened, project]);
  if (canHover) return null;
  return (
    <Popover opened={opened} onChange={setOpened} width={320} shadow='md' withinPortal position='bottom-start' middlewares={{ flip: true, shift: true }} trapFocus={false}>
      <Popover.Target>
        <ActionIcon
          variant='subtle'
          color='gray'
          size={32}
          radius='xl'
          onClick={() => setOpened((o) => !o)}
          aria-label={`Vista previa de ${project.name}`}
          aria-expanded={opened}
          data-testid='portafolio-info'
        >
          <IconInfoCircle size={18} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown className={css.previewDropdown}>{preview && <ProjectPreviewContent project={project} preview={preview} />}</Popover.Dropdown>
    </Popover>
  );
}
