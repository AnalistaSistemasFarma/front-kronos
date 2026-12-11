'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Pagination,
  Radio,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconClockHour4, IconDownload, IconFlask, IconSearch } from '@tabler/icons-react';
import AttendanceDashboard, { type DashboardData } from './Dashboard';

/**
 * ATTENDANCE PILOT - CronoSeg replica in testing (project 64).
 * Three screens copied from CronoSeg: punch report, schedule report and overtime approval, with the same columns,
 * order and export (CSV with `;`, overtime with `~`). Data: `att` mirror in the testing database.
 */

type Unit = { kind: string; id: number; name: string };
type Period = { id: number; name: string; startDate: string; endDate: string; closed: boolean | null };
type Meta = {
  units: Unit[];
  clocks: Array<{ code: string; name: string }>;
  reasons: Array<{ id: number; name: string }>;
  periods: Period[];
  loadedAt: string | null;
};
type Row = Record<string, unknown>;

const FILTERS: Array<{ key: string; kind: string; label: string }> = [
  { key: 'companyId', kind: 'company', label: 'Empresa' },
  { key: 'dependencyId', kind: 'dependency', label: 'Dependencia' },
  { key: 'areaId', kind: 'area', label: 'Área' },
  { key: 'costCenterId', kind: 'costCenter', label: 'Centro de costo' },
  { key: 'positionId', kind: 'position', label: 'Cargo' },
  { key: 'groupId', kind: 'group', label: 'Grupo' },
];

const PUNCH_COLUMNS = [
  'EMPRESA', 'IDEMPLEADO', 'CODEMPLEADO', 'CODTARJETA', 'IDENTIFICACION', 'EMPLEADO', 'EMAIL', 'FECHA', 'HORA', 'TURNO', 'CARGO',
  'FUNCION', 'RELOJ', 'DEPENDENCIA', 'DEPARTAMENTO', 'AREA', 'DIVISION', 'CENTROCOSTO', 'CIUDAD',
];

const OVERTIME_COLUMNS: Array<[string, string]> = [
  ['identification', 'Identificación'], ['fullName', 'Empleado'], ['fecha', 'Fecha'], ['desde', 'Desde'], ['hasta', 'Hasta'],
  ['tiempo', 'Tiempo'], ['motivo', 'Motivo'], ['concepto', 'Concepto'], ['turno', 'Turno'], ['tipoAprobacion', 'T. Aprobación'],
  ['preaprobacion', 'Preaprobación'], ['preaprobo', 'Preaprobó'], ['aprobacion', 'Aprobación'], ['aprobo', 'Aprobó'],
  ['funcionario', 'Funcionario'], ['comentarios', 'Comentarios'],
];

const DAY_NAMES = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shift(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = shift(d, 1)) out.push(d);
  return out;
}

function cell(v: unknown): string {
  return v === null || v === undefined || v === '' ? '' : String(v);
}

function downloadCsv(name: string, header: string[], rows: string[][], sep: string) {
  const esc = (s: string) => (s.includes(sep) || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s);
  const text = [header, ...rows].map((r) => r.map(esc).join(sep)).join('\r\n');
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function AttendancePilotPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>('summary');
  const [periodId, setPeriodId] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [from, setFrom] = useState(shift(today(), -7));
  const [to, setTo] = useState(today());
  const [filters, setFilters] = useState<Record<string, string | null>>({});
  const [text, setText] = useState('');
  const [clock, setClock] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [punches, setPunches] = useState<Row[] | null>(null);
  const [punchPage, setPunchPage] = useState(1);
  const [schedule, setSchedule] = useState<{ employees: Array<{ id: number; fullName: string; identification: string }>; map: Map<string, string> } | null>(null);
  const [overtime, setOvertime] = useState<Row[] | null>(null);
  const [otStatus, setOtStatus] = useState('pending');
  const [otPage, setOtPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [modalOpen, setModalOpen] = useState(false);
  const [approvalType, setApprovalType] = useState('1');
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/attendance?view=meta')
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'No se pudo cargar el piloto');
        setMeta(j);
        const current = (j.periods as Period[] | undefined)?.[0];
        if (current) {
          setPeriodId(String(current.id));
          setFrom(current.startDate);
          setTo(current.endDate > today() ? today() : current.endDate);
        }
      })
      .catch((e: Error) => setMetaError(e.message));
  }, []);

  const unitsByKind = useMemo(() => {
    const m = new Map<string, Array<{ value: string; label: string }>>();
    for (const u of meta?.units ?? []) {
      const list = m.get(u.kind) ?? [];
      list.push({ value: String(u.id), label: u.name });
      m.set(u.kind, list);
    }
    return m;
  }, [meta]);

  const query = useCallback(
    (view: string, extra: Record<string, string> = {}) => {
      const sp = new URLSearchParams({ view, from, to, ...extra });
      for (const [k, v] of Object.entries(filters)) if (v) sp.set(k, v);
      if (text.trim()) sp.set('text', text.trim());
      return fetch(`/api/attendance?${sp.toString()}`).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Error consultando');
        return j;
      });
    },
    [filters, from, text, to],
  );

  const search = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (tab === 'summary') {
        setDashboard(await query('dashboard'));
      } else if (tab === 'punches') {
        const j = await query('punches', clock ? { clock } : {});
        setPunches(j.rows);
        setPunchPage(1);
      } else if (tab === 'schedule') {
        const j = await query('schedule');
        const map = new Map<string, string>();
        for (const a of j.absences) map.set(`${a.employeeId}|${a.d}`, (map.get(`${a.employeeId}|${a.d}`) ?? '') + `[${a.code}].`);
        for (const s of j.shifts) map.set(`${s.employeeId}|${s.d}`, (map.get(`${s.employeeId}|${s.d}`) ?? '') + `${s.code}.`);
        setSchedule({ employees: j.employees, map });
      } else {
        const j = await query('overtime', { status: otStatus });
        setOvertime(j.rows);
        setOtPage(1);
        setSelected(new Set());
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [clock, otStatus, query, tab]);

  // Reload when the page opens, when the tab changes and when another week is picked.
  useEffect(() => {
    if (meta) void search();
  }, [meta, tab, periodId]);

  const pickPeriod = (id: string | null) => {
    const p = meta?.periods.find((x) => String(x.id) === id);
    if (p) {
      setFrom(p.startDate);
      setTo(p.endDate > today() ? today() : p.endDate);
    }
    setPeriodId(id);
  };

  const days = useMemo(() => daysBetween(from, to), [from, to]);

  const exportCurrent = () => {
    if (tab === 'punches' && punches?.length) {
      downloadCsv(`marcaciones_${from}_${to}.csv`, PUNCH_COLUMNS, punches.map((r) => PUNCH_COLUMNS.map((c) => cell(r[c]))), ';');
    } else if (tab === 'schedule' && schedule) {
      const header = ['Empleado', 'Identificacion', ...days.map((d) => d.replace(/-/g, '.'))];
      const dayRow = ['', 'DIA SEM', ...days.map((d) => DAY_NAMES[new Date(`${d}T12:00:00`).getDay()])];
      const rows = schedule.employees.map((e) => [e.fullName, e.identification, ...days.map((d) => schedule.map.get(`${e.id}|${d}`) ?? '---')]);
      downloadCsv(`agendas_${from}_${to}.csv`, header, [dayRow, ...rows], ';');
    } else if (tab === 'overtime' && overtime?.length) {
      downloadCsv(`extras_${from}_${to}.csv`, OVERTIME_COLUMNS.map((c) => c[1]), overtime.map((r) => OVERTIME_COLUMNS.map(([k]) => cell(r[k]))), '~');
    }
  };

  const pendingIds = (overtime ?? []).filter((r) => !r.aprobacion).map((r) => Number(r.id));

  const saveApproval = async () => {
    if (!reasonId && (overtime ?? []).some((r) => selected.has(Number(r.id)) && !r.motivo)) {
      setError('El motivo de extras es un campo obligatorio.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...selected], newType: Number(approvalType), reasonId: reasonId ? Number(reasonId) : null, note }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo guardar');
      setModalOpen(false);
      setNote('');
      setNotice(`Se guardaron ${j.updated} extras (${j.movements} movimientos de cálculo, igual que CronoSeg).`);
      await search();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (metaError) {
    return (
      <Alert color="red" icon={<IconAlertTriangle size={18} />} title="Piloto de asistencia" m="lg">
        {metaError}
      </Alert>
    );
  }
  if (!meta) return <Loader m="xl" />;

  const PAGE = 25;
  const punchTotalEmployees = new Set((punches ?? []).map((r) => r.IDENTIFICACION)).size;

  return (
    <Stack p="md" gap="sm">
      <Group justify="space-between">
        <Group gap="xs">
          <IconClockHour4 size={26} />
          <Title order={3}>Asistencia</Title>
          <Badge color="orange" leftSection={<IconFlask size={12} />}>Piloto en pruebas: réplica de CronoSeg</Badge>
        </Group>
        <Text size="xs" c="dimmed">
          Datos copiados de CronoSeg{meta.loadedAt ? ` el ${new Date(meta.loadedAt).toLocaleString('es-CO')}` : ''}. CronoSeg sigue siendo el oficial.
        </Text>
      </Group>

      <Group align="end" gap="xs" wrap="wrap">
        <Select
          label="Semana (periodo)"
          data={meta.periods.map((p) => ({ value: String(p.id), label: `${p.name}${p.closed ? ' · cerrado' : ''}` }))}
          value={periodId}
          onChange={pickPeriod}
          w={220}
        />
        <TextInput type="date" label="Desde" value={from} onChange={(e) => { setFrom(e.currentTarget.value); setPeriodId(null); }} w={150} />
        <TextInput type="date" label="Hasta" value={to} onChange={(e) => { setTo(e.currentTarget.value); setPeriodId(null); }} w={150} />
        {FILTERS.map((f) => (
          <Select
            key={f.key}
            label={f.label}
            data={unitsByKind.get(f.kind) ?? []}
            value={filters[f.key] ?? null}
            onChange={(v) => setFilters((p) => ({ ...p, [f.key]: v }))}
            clearable
            searchable
            w={180}
          />
        ))}
        <TextInput label="Empleado" placeholder="Nombre o identificación" value={text} onChange={(e) => setText(e.currentTarget.value)} w={200} />
        <Button leftSection={<IconSearch size={16} />} onClick={search} loading={loading}>Buscar</Button>
        <Button variant="light" leftSection={<IconDownload size={16} />} onClick={exportCurrent}>Exportar</Button>
      </Group>

      {error && <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error}</Alert>}
      {notice && <Alert color="green" icon={<IconCheck size={18} />}>{notice}</Alert>}

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="summary">Resumen</Tabs.Tab>
          <Tabs.Tab value="punches">Reporte de marcaciones</Tabs.Tab>
          <Tabs.Tab value="schedule">Reporte de agendas</Tabs.Tab>
          <Tabs.Tab value="overtime">Aprobación de horas extras</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="summary" pt="sm">
          <Text size="sm" c="dimmed" mb="sm">
            Lo que pasó en el periodo: quién marcó, qué jornadas quedaron incompletas y cuántas horas extras esperan decisión.
          </Text>
          {loading && !dashboard && <Loader />}
          {dashboard && <AttendanceDashboard data={dashboard} onOpen={(t) => setTab(t)} />}
        </Tabs.Panel>

        <Tabs.Panel value="punches" pt="sm">
          <Text size="sm" c="dimmed" mb="sm">
            Cada vez que alguien puso el dedo en un reloj. Mismas columnas y exportación que el reporte de marcaciones de CronoSeg.
          </Text>
          <Group mb="xs">
            <Select
              label="Reloj"
              placeholder="Seleccione"
              data={meta.clocks.map((c) => ({ value: c.code, label: `${c.code} - ${c.name}` }))}
              value={clock}
              onChange={setClock}
              clearable
              w={220}
            />
            {punches && (
              <Text size="sm" mt="lg">
                Total de empleados: <b>{punchTotalEmployees}</b> · Total registros: <b>{punches.length}</b>
              </Text>
            )}
          </Group>
          {punches && punches.length === 0 && <Text c="dimmed">No se encontraron registros con ese criterio de búsqueda</Text>}
          {punches && punches.length > 0 && (
            <>
              <ScrollArea>
                <Table striped withTableBorder fz="xs" style={{ whiteSpace: 'nowrap' }}>
                  <Table.Thead>
                    <Table.Tr>{PUNCH_COLUMNS.map((c) => <Table.Th key={c}>{c}</Table.Th>)}</Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {punches.slice((punchPage - 1) * PAGE, punchPage * PAGE).map((r, i) => (
                      <Table.Tr key={i}>{PUNCH_COLUMNS.map((c) => <Table.Td key={c}>{cell(r[c])}</Table.Td>)}</Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
              <Pagination total={Math.ceil(punches.length / PAGE)} value={punchPage} onChange={setPunchPage} size="sm" mt="xs" />
            </>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="schedule" pt="sm">
          <Text size="sm" c="dimmed" mb="sm">
            Turno programado de cada persona por día. Entre corchetes las ausencias (vacaciones, incapacidad...); --- es día sin programación.
          </Text>
          {schedule && (
            <>
              <Text size="sm" mb="xs">Total registros: <b>{schedule.employees.length}</b></Text>
              <ScrollArea h={600}>
                <Table striped withTableBorder fz="xs" style={{ whiteSpace: 'nowrap' }}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Empleado</Table.Th>
                      <Table.Th>Identificacion</Table.Th>
                      {days.map((d) => <Table.Th key={d}>{d.replace(/-/g, '.')}</Table.Th>)}
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Th />
                      <Table.Th>DIA SEM</Table.Th>
                      {days.map((d) => <Table.Th key={d}>{DAY_NAMES[new Date(`${d}T12:00:00`).getDay()]}</Table.Th>)}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {schedule.employees.map((e) => (
                      <Table.Tr key={e.id}>
                        <Table.Td>{e.fullName}</Table.Td>
                        <Table.Td>{e.identification}</Table.Td>
                        {days.map((d) => <Table.Td key={d}>{schedule.map.get(`${e.id}|${d}`) ?? '---'}</Table.Td>)}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="overtime" pt="sm">
          <Text size="sm" c="dimmed" mb="sm">
            Horas trabajadas por fuera del turno. Solo se pagan las aprobadas. Marque las filas y elija Aprobar o No aprobar.
          </Text>
          <Group mb="xs" justify="space-between">
            <SegmentedControl
              value={otStatus}
              onChange={setOtStatus}
              data={[
                { value: 'pending', label: 'Por aprobar' },
                { value: 'decided', label: 'Decididas' },
                { value: 'all', label: 'Todas' },
              ]}
            />
            <Group gap="xs">
              <Button variant="default" size="xs" onClick={() => setSelected(new Set(pendingIds))} disabled={!pendingIds.length}>
                Seleccionar faltantes
              </Button>
              <Button size="xs" color="green" disabled={!selected.size} onClick={() => { setApprovalType('1'); setModalOpen(true); }}>
                Aprobar ({selected.size})
              </Button>
              <Button size="xs" color="red" variant="light" disabled={!selected.size} onClick={() => { setApprovalType('0'); setModalOpen(true); }}>
                No aprobar
              </Button>
            </Group>
          </Group>
          {overtime && <Text size="sm" mb="xs">Total registros: <b>{overtime.length}</b> · Horas: <b>{(overtime.reduce((s, r) => s + Number(r.minutes ?? 0), 0) / 60).toFixed(1)}</b></Text>}
          {overtime && overtime.length > 0 && (
            <>
              <ScrollArea>
                <Table striped withTableBorder fz="xs" style={{ whiteSpace: 'nowrap' }}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Aprobar?</Table.Th>
                      {OVERTIME_COLUMNS.map(([, label]) => <Table.Th key={label}>{label}</Table.Th>)}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {overtime.slice((otPage - 1) * 50, otPage * 50).map((r) => {
                      const id = Number(r.id);
                      return (
                        <Table.Tr key={id}>
                          <Table.Td>
                            <Checkbox
                              checked={selected.has(id)}
                              onChange={(e) => {
                                const next = new Set(selected);
                                if (e.currentTarget.checked) next.add(id);
                                else next.delete(id);
                                setSelected(next);
                              }}
                            />
                          </Table.Td>
                          {OVERTIME_COLUMNS.map(([k]) => <Table.Td key={k}>{cell(r[k]) || (k === 'preaprobacion' || k === 'aprobacion' ? '---' : '')}</Table.Td>)}
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
              <Pagination total={Math.ceil(overtime.length / 50)} value={otPage} onChange={setOtPage} size="sm" mt="xs" />
            </>
          )}
        </Tabs.Panel>
      </Tabs>

      <Modal opened={modalOpen} onClose={() => setModalOpen(false)} title={`Tipo de aprobación · ${selected.size} extras`}>
        <Stack>
          <Radio.Group value={approvalType} onChange={setApprovalType}>
            <Stack gap={6}>
              <Radio value="1" label="Aprobada" />
              <Radio value="3" label="Día normal" />
              <Radio value="0" label="No aprobada" />
            </Stack>
          </Radio.Group>
          <Select label="Motivo" placeholder="Seleccione" data={meta.reasons.map((r) => ({ value: String(r.id), label: r.name }))} value={reasonId} onChange={setReasonId} clearable />
          <Textarea label="Observaciones" maxLength={255} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          <Text size="xs" c="dimmed">El motivo es obligatorio si la extra no lo tiene. Solo afecta la copia de pruebas, no a CronoSeg.</Text>
          <Button onClick={saveApproval} loading={saving}>Guardar</Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
