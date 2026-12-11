'use client';

import { Alert, Badge, Button, Card, Group, Progress, Stack, Text, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconCalendarEvent, IconPencil } from '@tabler/icons-react';
import { diasEntre, fechaCortaIso, fechaLargaIso } from '../../../lib/proyectos/cronograma-rules';
import {
  computeHealth,
  computeScheduleProgress,
  effectiveProgress,
  isClosedStatus,
  PROJECT_HEALTH_COLOR,
  PROJECT_HEALTH_LABELS,
  PROJECT_STATUS_COLOR,
  PROJECT_STATUS_LABELS,
  type ProjectHealth,
  type ProjectStatus,
  type ScheduleTask,
} from '../../../lib/proyectos/schedule-rules';
import type { ProjectScheduleDto } from '../../../lib/proyectos/tipos';
import { PriorityBadge, PriorityMenu } from './PriorityParts';

/**
 * Project schedule (2026-12-10): small shared pieces — status and health badges, the progress bar
 * and the summary shown inside a project (dates, status, progress, health, edit button).
 */

export function StatusBadge({ status, size = 'sm' }: { status: ProjectStatus; size?: 'xs' | 'sm' | 'md' }) {
  return (
    <Badge size={size} variant='light' color={PROJECT_STATUS_COLOR[status]} radius='sm' style={{ textTransform: 'none' }} data-testid='proyecto-estado'>
      {PROJECT_STATUS_LABELS[status]}
    </Badge>
  );
}

export function HealthBadge({ health, size = 'sm' }: { health: ProjectHealth; size?: 'xs' | 'sm' | 'md' }) {
  if (health === 'closed') return null;
  return (
    <Badge
      size={size}
      variant={health === 'on_track' ? 'light' : 'filled'}
      color={PROJECT_HEALTH_COLOR[health]}
      radius='sm'
      style={{ textTransform: 'none' }}
      data-testid='proyecto-salud'
    >
      {PROJECT_HEALTH_LABELS[health]}
    </Badge>
  );
}

/** Color of the progress fill: the health while open, the status once closed. */
export function scheduleColor(s: Pick<ProjectScheduleDto, 'status' | 'health'>): string {
  return isClosedStatus(s.status) ? PROJECT_STATUS_COLOR[s.status] : PROJECT_HEALTH_COLOR[s.health];
}

export function ProgressLine({ schedule, size = 'sm' }: { schedule: ProjectScheduleDto; size?: 'xs' | 'sm' | 'md' }) {
  return (
    <Group gap={8} wrap='nowrap' style={{ minWidth: 0 }}>
      <Progress
        value={schedule.progress}
        color={scheduleColor(schedule)}
        size={size}
        radius='xl'
        style={{ flex: 1, minWidth: 40 }}
        aria-label={`Avance ${schedule.progress} %`}
      />
      <Text size='xs' fw={600} style={{ whiteSpace: 'nowrap' }}>
        {schedule.progress} %
      </Text>
    </Group>
  );
}

/** Recomputes progress and health with the tasks the page already has (live after a task change). */
export function withLiveTasks(schedule: ProjectScheduleDto, tasks: readonly ScheduleTask[] | null): ProjectScheduleDto {
  if (!tasks) return schedule;
  const computedProgress = computeScheduleProgress(tasks);
  const progress = effectiveProgress({ status: schedule.status, progressOverride: schedule.progressOverride, computedProgress });
  const health = computeHealth({ status: schedule.status, startDate: schedule.startDate, plannedEndDate: schedule.plannedEndDate, progress }, schedule.today);
  return { ...schedule, computedProgress, progress, health };
}

function dateRangeText(s: ProjectScheduleDto, long: boolean): string {
  const year = Number(s.today.slice(0, 4));
  const f = (iso: string) => (long ? fechaLargaIso(iso) : fechaCortaIso(iso, year));
  return `${f(s.startDate)} → ${f(s.plannedEndDate)}`;
}

/** One line for the project header (sidebar and mobile): status, health, dates and progress. */
export function ScheduleCompact({ schedule }: { schedule: ProjectScheduleDto }) {
  return (
    <Stack gap={4} data-testid='proyecto-cronograma-resumen-corto'>
      <Group gap={6} wrap='wrap'>
        {schedule.priority && <PriorityBadge priority={schedule.priority} size='xs' />}
        <StatusBadge status={schedule.status} size='xs' />
        <HealthBadge health={schedule.health} size='xs' />
        <Text size='xs' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
          {dateRangeText(schedule, false)}
        </Text>
      </Group>
      <ProgressLine schedule={schedule} size='xs' />
    </Stack>
  );
}

/** Summary card at the top of the project schedule section. */
export function ScheduleSummary({
  schedule,
  canEdit,
  onEdit,
  idProject,
  onPriorityChange,
  onError,
}: {
  schedule: ProjectScheduleDto;
  canEdit: boolean;
  onEdit: () => void;
  /** Priority menu (2026-12-11): with idProject and onPriorityChange the owner changes it in place. */
  idProject?: number;
  onPriorityChange?: (s: ProjectScheduleDto) => void;
  onError?: (message: string) => void;
}) {
  const closed = isClosedStatus(schedule.status);
  const total = diasEntre(schedule.startDate, schedule.plannedEndDate) + 1;
  const left = diasEntre(schedule.today, schedule.plannedEndDate);
  const timeText = closed
    ? schedule.actualEndDate
      ? `Cerrado el ${fechaLargaIso(schedule.actualEndDate)}${schedule.actualEndDate > schedule.plannedEndDate ? ` (${diasEntre(schedule.plannedEndDate, schedule.actualEndDate)} días después de lo planeado)` : ''}`
      : 'Cerrado'
    : schedule.today < schedule.startDate
      ? `Empieza en ${diasEntre(schedule.today, schedule.startDate)} días`
      : left >= 0
        ? `Quedan ${left} días de ${total}`
        : `${-left} días de atraso sobre el fin planeado`;
  const progressText =
    schedule.progressOverride !== null && schedule.status !== 'finished'
      ? `Avance manual${schedule.computedProgress !== null ? ` (el cronograma calcula ${schedule.computedProgress} %)` : ''}`
      : schedule.computedProgress === null
        ? 'Sin tareas: agregue tareas o fije el avance manual'
        : 'Calculado con las tareas, según su duración';

  return (
    <Card withBorder radius='md' p='sm' data-testid='proyecto-cronograma-resumen'>
      <Stack gap={8}>
        {schedule.datesSuggested && (
          <Alert color='yellow' radius='md' py={6} icon={<IconAlertTriangle size={16} />} data-testid='proyecto-fechas-sugeridas'>
            <Text size='sm'>
              Las fechas de este proyecto son sugeridas (creación y última tarea).{' '}
              {canEdit ? 'Confírmelas o ajústelas.' : 'El dueño del proyecto debe confirmarlas.'}
            </Text>
          </Alert>
        )}
        <Group justify='space-between' wrap='wrap' gap='xs'>
          <Group gap={6} wrap='wrap' align='center'>
            {idProject !== undefined && onPriorityChange ? (
              <PriorityMenu idProject={idProject} priority={schedule.priority} canEdit={canEdit} onSaved={onPriorityChange} onError={onError} size='sm' />
            ) : (
              <PriorityBadge priority={schedule.priority} />
            )}
            <StatusBadge status={schedule.status} />
            <HealthBadge health={schedule.health} />
            <Group gap={4} wrap='nowrap'>
              <IconCalendarEvent size={15} color='var(--mantine-color-dimmed)' />
              <Text size='sm'>{dateRangeText(schedule, true)}</Text>
            </Group>
          </Group>
          {canEdit && (
            <Button size='xs' variant='default' leftSection={<IconPencil size={14} />} onClick={onEdit} data-testid='proyecto-editar-cronograma'>
              {schedule.datesSuggested ? 'Confirmar fechas' : 'Editar fechas, estado y prioridad'}
            </Button>
          )}
        </Group>
        <Tooltip label={progressText} withArrow>
          <div>
            <ProgressLine schedule={schedule} size='md' />
          </div>
        </Tooltip>
        <Group justify='space-between' gap='xs' wrap='wrap'>
          <Text size='xs' c='dimmed'>
            {progressText}
          </Text>
          <Text size='xs' c={!closed && left < 0 ? 'red' : 'dimmed'} fw={!closed && left < 0 ? 600 : 400}>
            {timeText}
          </Text>
        </Group>
      </Stack>
    </Card>
  );
}
