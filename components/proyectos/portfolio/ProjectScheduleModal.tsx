'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, NumberInput, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertCircle, IconCalendarEvent } from '@tabler/icons-react';
import { isClosedStatus, PROJECT_STATUSES, PROJECT_STATUS_LABELS, type ProjectStatus } from '../../../lib/proyectos/schedule-rules';
import type { ProjectScheduleDto } from '../../../lib/proyectos/tipos';
import { NO_PRIORITY, PRIORITY_FILTER_VALUES, priorityFilterLabel, type PriorityFilterValue } from '../../../lib/proyectos/priority-rules';
import { apiSend } from '../api';
import { CONSULTA_ESCRITORIO } from '../ui';
import css from '../proyectos.module.css';

/**
 * Edit the project schedule (2026-12-10): start, planned end, status, real end and manual progress.
 * Priority (2026-12-11): critical, high, medium, low or none, saved in the same PATCH.
 * The server validates again (PATCH /api/proyectos/[id]/schedule); this only avoids obvious mistakes.
 */
export default function ProjectScheduleModal({
  opened,
  idProject,
  schedule,
  onClose,
  onSaved,
}: {
  opened: boolean;
  idProject: number;
  schedule: ProjectScheduleDto;
  onClose: () => void;
  onSaved: (s: ProjectScheduleDto) => void;
}) {
  const desktop = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  const [startDate, setStartDate] = useState(schedule.startDate);
  const [plannedEndDate, setPlannedEndDate] = useState(schedule.plannedEndDate);
  const [status, setStatus] = useState<ProjectStatus>(schedule.status);
  const [actualEndDate, setActualEndDate] = useState(schedule.actualEndDate ?? '');
  const [manual, setManual] = useState(schedule.progressOverride !== null);
  const [override, setOverride] = useState<number | string>(schedule.progressOverride ?? schedule.computedProgress ?? 0);
  const [priority, setPriority] = useState<PriorityFilterValue>(schedule.priority ?? NO_PRIORITY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setStartDate(schedule.startDate);
    setPlannedEndDate(schedule.plannedEndDate);
    setStatus(schedule.status);
    setActualEndDate(schedule.actualEndDate ?? '');
    setManual(schedule.progressOverride !== null);
    setOverride(schedule.progressOverride ?? schedule.computedProgress ?? 0);
    setPriority(schedule.priority ?? NO_PRIORITY);
    setError(null);
  }, [opened, schedule]);

  const closed = isClosedStatus(status);
  const datesOk = Boolean(startDate) && Boolean(plannedEndDate) && plannedEndDate >= startDate;

  const save = async () => {
    if (!datesOk) return;
    setSaving(true);
    setError(null);
    const r = await apiSend<{ schedule: ProjectScheduleDto }>(
      'PATCH',
      `/api/proyectos/${idProject}/schedule`,
      {
        startDate,
        plannedEndDate,
        status,
        // Empty real end on a closed status: the server uses today.
        actualEndDate: closed ? actualEndDate || null : null,
        progressOverride: manual ? Number(override) : null,
        priority: priority === NO_PRIORITY ? null : priority,
      },
      'No se pudieron guardar las fechas, el estado y la prioridad del proyecto.'
    );
    setSaving(false);
    if (r.ok) onSaved(r.data.schedule);
    else setError(r.error);
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={!desktop}
      size='md'
      radius='md'
      centered
      classNames={{ content: css.modalTactil }}
      closeButtonProps={{ size: desktop ? 'md' : 'xl', 'aria-label': 'Cerrar' }}
      title={
        <Group gap={8}>
          <IconCalendarEvent size={20} />
          <Text fw={700}>Fechas, estado y prioridad</Text>
        </Group>
      }
      data-testid='proyecto-modal-cronograma'
    >
      <Stack gap='md'>
        {error && (
          <Alert color='red' radius='md' icon={<IconAlertCircle size={18} />} withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        <Group grow gap='sm' wrap='wrap'>
          <TextInput type='date' label='Inicio' required value={startDate} onChange={(e) => setStartDate(e.currentTarget.value)} miw={150} data-testid='proyecto-inicio' />
          <TextInput
            type='date'
            label='Fin planeado'
            required
            value={plannedEndDate}
            min={startDate}
            onChange={(e) => setPlannedEndDate(e.currentTarget.value)}
            miw={150}
            error={startDate && plannedEndDate && plannedEndDate < startDate ? 'Debe ser igual o posterior al inicio.' : undefined}
            data-testid='proyecto-fin-planeado'
          />
        </Group>
        <Select
          label='Estado'
          data={PROJECT_STATUSES.map((s) => ({ value: s, label: PROJECT_STATUS_LABELS[s] }))}
          value={status}
          onChange={(v) => v && setStatus(v as ProjectStatus)}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
          data-testid='proyecto-estado-select'
        />
        <Select
          label='Prioridad'
          description='Ordena el portafolio de proyectos: Crítica, Alta, Media, Baja y luego Sin prioridad.'
          data={PRIORITY_FILTER_VALUES.map((v) => ({ value: v, label: priorityFilterLabel(v) }))}
          value={priority}
          onChange={(v) => v && setPriority(v as PriorityFilterValue)}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
          data-testid='proyecto-prioridad-select'
        />
        {closed && (
          <TextInput
            type='date'
            label='Fecha real de cierre'
            description='Si la deja vacía, queda la fecha de hoy.'
            value={actualEndDate}
            min={startDate}
            max={schedule.today}
            onChange={(e) => setActualEndDate(e.currentTarget.value)}
            data-testid='proyecto-fin-real'
          />
        )}
        <Stack gap={6}>
          <Switch
            label='Fijar el avance a mano'
            description={
              schedule.computedProgress === null
                ? 'El proyecto no tiene tareas: sin avance manual queda en 0 %.'
                : `Si no, se calcula con las tareas del cronograma (hoy: ${schedule.computedProgress} %).`
            }
            checked={manual}
            onChange={(e) => setManual(e.currentTarget.checked)}
            disabled={status === 'finished'}
            data-testid='proyecto-avance-manual'
          />
          {manual && status !== 'finished' && (
            <NumberInput label='Avance (%)' min={0} max={100} step={5} clampBehavior='strict' allowDecimal={false} value={override} onChange={setOverride} maw={180} data-testid='proyecto-avance' />
          )}
          {status === 'finished' && (
            <Text size='xs' c='dimmed'>
              Un proyecto finalizado siempre muestra 100 %.
            </Text>
          )}
        </Stack>
        <Group justify='flex-end' gap='sm'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={saving} disabled={!datesOk} data-testid='proyecto-guardar-cronograma'>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
