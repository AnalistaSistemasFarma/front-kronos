'use client';

import { useState, type SyntheticEvent } from 'react';
import { Badge, Loader, Menu, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown, IconFlag } from '@tabler/icons-react';
import {
  NO_PRIORITY,
  NO_PRIORITY_LABEL,
  PROJECT_PRIORITIES,
  PROJECT_PRIORITY_COLOR,
  PROJECT_PRIORITY_LABELS,
  priorityLabel,
  type ProjectPriority,
} from '../../../lib/proyectos/priority-rules';
import type { ProjectScheduleDto } from '../../../lib/proyectos/tipos';
import { apiSend } from '../api';
import css from './portfolio.module.css';

/**
 * Project priority (2026-12-11, Nicolás Rivera, SynerLink prod conv 1 msg 51744): the colored badge
 * and the quick menu to change it. The menu calls PATCH /api/proyectos/[id]/schedule with
 * { priority } only (owner or SynerLink admin; the server checks it again and audits the change).
 */

type BadgeSize = 'xs' | 'sm' | 'md';

/** Colored badge. "Sin prioridad" is drawn plain (outline, dimmed) so the real priorities stand out. */
export function PriorityBadge({ priority, size = 'sm', withIcon = true }: { priority: ProjectPriority | null | undefined; size?: BadgeSize; withIcon?: boolean }) {
  const p = priority ?? null;
  return (
    <Badge
      size={size}
      radius='sm'
      variant={p === 'critical' ? 'filled' : p ? 'light' : 'outline'}
      color={p ? PROJECT_PRIORITY_COLOR[p] : 'gray'}
      style={{ textTransform: 'none', fontWeight: p ? 700 : 500 }}
      leftSection={withIcon ? <IconFlag size={size === 'xs' ? 10 : 12} aria-hidden /> : undefined}
      data-testid='proyecto-prioridad'
      data-priority={p ?? NO_PRIORITY}
    >
      {priorityLabel(p)}
    </Badge>
  );
}

/** Small colored dot for tight places (the phone timeline). The label is in the aria-label / tooltip. */
export function PriorityDot({ priority }: { priority: ProjectPriority | null | undefined }) {
  const p = priority ?? null;
  return (
    <span
      className={css.priorityDot}
      style={{ background: p ? `var(--mantine-color-${PROJECT_PRIORITY_COLOR[p]}-filled)` : 'transparent', borderColor: p ? 'transparent' : 'var(--mantine-color-dimmed)' }}
      aria-hidden
    />
  );
}

/** Keeps a click or key press inside the menu from opening the card or the row behind it. */
function stop(e: SyntheticEvent) {
  e.stopPropagation();
}

/**
 * Priority badge with a menu (critical, high, medium, low, none). Without `canEdit` it is the
 * plain badge (or nothing when the project has no priority and `hideEmpty`). `compact` draws a dot
 * instead of the badge (phone timeline). `onSaved` gets the schedule the server answers.
 */
export function PriorityMenu({
  idProject,
  priority,
  canEdit,
  onSaved,
  onError,
  size = 'xs',
  compact = false,
  hideEmpty = false,
  withIcon = true,
}: {
  idProject: number;
  priority: ProjectPriority | null | undefined;
  canEdit: boolean;
  onSaved: (schedule: ProjectScheduleDto) => void;
  onError?: (message: string) => void;
  size?: BadgeSize;
  compact?: boolean;
  hideEmpty?: boolean;
  /** Flag icon inside the badge (off where space is tight, e.g. the timeline names column). */
  withIcon?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const current = priority ?? null;
  const label = priorityLabel(current);

  if (!canEdit) {
    if (!current && hideEmpty) return null;
    return compact ? (
      <Tooltip label={`Prioridad: ${label}`} withArrow>
        <span className={css.priorityDotBox} role='img' aria-label={`Prioridad: ${label}`}>
          <PriorityDot priority={current} />
        </span>
      </Tooltip>
    ) : (
      <PriorityBadge priority={current} size={size} withIcon={withIcon} />
    );
  }

  const choose = async (next: ProjectPriority | null) => {
    if (next === current) return;
    setSaving(true);
    const r = await apiSend<{ schedule: ProjectScheduleDto }>('PATCH', `/api/proyectos/${idProject}/schedule`, { priority: next }, 'No se pudo cambiar la prioridad del proyecto.');
    setSaving(false);
    if (r.ok) onSaved(r.data.schedule);
    else onError?.(r.error);
  };

  const options: { value: ProjectPriority | null; label: string; color: string }[] = [
    ...PROJECT_PRIORITIES.map((p) => ({ value: p, label: PROJECT_PRIORITY_LABELS[p], color: PROJECT_PRIORITY_COLOR[p] })),
    { value: null, label: NO_PRIORITY_LABEL, color: 'gray' },
  ];

  return (
    // The wrapper stops the events (also those coming from the portal dropdown, React bubbles them here).
    <span onClick={stop} onKeyDown={stop} className={css.priorityMenuWrap}>
      <Menu position='bottom-start' withinPortal shadow='md' width={200} disabled={saving}>
        <Menu.Target>
          <UnstyledButton
            className={compact ? css.priorityDotButton : css.priorityButton}
            aria-label={`Prioridad: ${label}. Cambiar la prioridad`}
            data-testid='proyecto-prioridad-menu'
          >
            {compact ? (
              saving ? <Loader size={12} /> : <PriorityDot priority={current} />
            ) : (
              <>
                <PriorityBadge priority={current} size={size} withIcon={withIcon} />
                {saving ? <Loader size={12} /> : <IconChevronDown size={12} aria-hidden className={css.priorityChevron} />}
              </>
            )}
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Prioridad</Menu.Label>
          {options.map((o) => (
            <Menu.Item
              key={o.value ?? NO_PRIORITY}
              onClick={() => void choose(o.value)}
              leftSection={<PriorityDot priority={o.value} />}
              rightSection={o.value === current ? <IconCheck size={14} aria-hidden /> : null}
              style={{ minHeight: 44 }}
              aria-current={o.value === current ? 'true' : undefined}
              data-testid={`proyecto-prioridad-${o.value ?? NO_PRIORITY}`}
            >
              {o.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    </span>
  );
}
