'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Collapse,
  Drawer,
  Loader,
  Pagination,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAdjustmentsHorizontal,
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClockHour4,
  IconDownload,
  IconRefresh,
  IconX,
} from '@tabler/icons-react';
import { PanelCard, ToneChip, panelStyles as ps, type StatusTone } from '../../../../components/ui/panel/Panel';
import IosSearchField from '../../../../components/ui/IosSearchField';
import AttendanceDashboard, { type DashboardData } from './Dashboard';
import styles from './attendance.module.css';

/**
 * ATTENDANCE PILOT - CronoSeg replica in testing (project 64), built with the Panel kit so it follows the SynerLink
 * look in light and dark mode. Reports keep the CronoSeg columns and export (CSV with `;`, overtime with `~`); on
 * phones tables become cards and the overtime approval uses a floating action dock and a bottom sheet.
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
type View = 'summary' | 'punches' | 'schedule' | 'overtime';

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
  ['identification', 'Identificación'], ['fullName', 'Empleado'], ['date', 'Fecha'], ['fromTime', 'Desde'], ['toTime', 'Hasta'],
  ['duration', 'Tiempo'], ['reason', 'Motivo'], ['concept', 'Concepto'], ['shift', 'Turno'], ['approvalTypeName', 'T. Aprobación'],
  ['preApprovedAt', 'Preaprobación'], ['preApprovedBy', 'Preaprobó'], ['approvedAt', 'Aprobación'], ['approvedBy', 'Aprobó'],
  ['modifiedBy', 'Funcionario'], ['comments', 'Comentarios'],
];

const VIEW_HINT: Record<View, string> = {
  summary: 'Lo que pasó en la semana: quién marcó, qué jornadas quedaron incompletas y cuántas horas extras esperan decisión.',
  punches: 'Cada vez que alguien puso el dedo en un reloj. Mismas columnas y exportación que el reporte de marcaciones de CronoSeg.',
  schedule: 'Turno programado de cada persona por día. Entre corchetes las ausencias (vacaciones, incapacidad); --- es día sin programación.',
  overtime: 'Horas trabajadas por fuera del turno. Solo se pagan las aprobadas. Seleccione las extras y elija Aprobar o No aprobar.',
};

const DAY_NAMES = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
const PAGE = 25;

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

function approvalTone(r: Row): { tone: StatusTone; label: string } {
  if (r.approvalTypeId === 1) return { tone: 'ok', label: 'Aprobada' };
  if (r.approvalTypeId === 0) return { tone: 'critical', label: 'No aprobada' };
  if (r.approvalTypeId === 2 || r.approvalTypeId === 3) return { tone: 'info', label: cell(r.approvalTypeName) || 'Normal' };
  return { tone: 'warning', label: 'Por aprobar' };
}

export default function AttendancePilotPage() {
  const isMobile = useMediaQuery('(max-width: 48em)') ?? false;
  const useCards = useMediaQuery('(max-width: 1100px)') ?? false;

  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [view, setView] = useState<View>('summary');
  const [periodId, setPeriodId] = useState<string | null>(null);
  const [from, setFrom] = useState(shift(today(), -7));
  const [to, setTo] = useState(today());
  const [filters, setFilters] = useState<Record<string, string | null>>({});
  const [text, setText] = useState('');
  const [clock, setClock] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [punches, setPunches] = useState<Row[] | null>(null);
  const [punchPage, setPunchPage] = useState(1);
  const [schedule, setSchedule] = useState<{ employees: Array<{ id: number; fullName: string; identification: string }>; map: Map<string, string> } | null>(null);
  const [schedulePage, setSchedulePage] = useState(1);
  const [overtime, setOvertime] = useState<Row[] | null>(null);
  const [otStatus, setOtStatus] = useState('pending');
  const [otPage, setOtPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [approvalType, setApprovalType] = useState('1');
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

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

  const activeFilters = Object.values(filters).filter(Boolean).length + (text.trim() ? 1 : 0) + (clock ? 1 : 0);

  const query = useCallback(
    (name: string, extra: Record<string, string> = {}) => {
      const sp = new URLSearchParams({ view: name, from, to, ...extra });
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
    try {
      if (view === 'summary') {
        setDashboard(await query('dashboard'));
      } else if (view === 'punches') {
        const j = await query('punches', clock ? { clock } : {});
        setPunches(j.rows);
        setPunchPage(1);
      } else if (view === 'schedule') {
        const j = await query('schedule');
        const map = new Map<string, string>();
        for (const a of j.absences) map.set(`${a.employeeId}|${a.d}`, (map.get(`${a.employeeId}|${a.d}`) ?? '') + `[${a.code}].`);
        for (const s of j.shifts) map.set(`${s.employeeId}|${s.d}`, (map.get(`${s.employeeId}|${s.d}`) ?? '') + `${s.code}.`);
        setSchedule({ employees: j.employees, map });
        setSchedulePage(1);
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
  }, [clock, otStatus, query, view]);

  // Reload when the page opens and when the view, the week or the overtime status change.
  useEffect(() => {
    if (meta) void search();
  }, [meta, view, periodId, otStatus]);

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
    if (view === 'punches' && punches?.length) {
      downloadCsv(`marcaciones_${from}_${to}.csv`, PUNCH_COLUMNS, punches.map((r) => PUNCH_COLUMNS.map((c) => cell(r[c]))), ';');
    } else if (view === 'schedule' && schedule) {
      const header = ['Empleado', 'Identificacion', ...days.map((d) => d.replace(/-/g, '.'))];
      const dayRow = ['', 'DIA SEM', ...days.map((d) => DAY_NAMES[new Date(`${d}T12:00:00`).getDay()])];
      const rows = schedule.employees.map((e) => [e.fullName, e.identification, ...days.map((d) => schedule.map.get(`${e.id}|${d}`) ?? '---')]);
      downloadCsv(`agendas_${from}_${to}.csv`, header, [dayRow, ...rows], ';');
    } else if (view === 'overtime' && overtime?.length) {
      downloadCsv(`extras_${from}_${to}.csv`, OVERTIME_COLUMNS.map((c) => c[1]), overtime.map((r) => OVERTIME_COLUMNS.map(([k]) => cell(r[k]))), '~');
    }
  };

  const pendingIds = (overtime ?? []).filter((r) => !r.approvedAt).map((r) => Number(r.id));
  const selectedMinutes = (overtime ?? []).filter((r) => selected.has(Number(r.id))).reduce((s, r) => s + Number(r.minutes ?? 0), 0);

  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const openSheet = (type: string) => {
    setApprovalType(type);
    setSheetOpen(true);
  };

  const saveApproval = async () => {
    if (!reasonId && (overtime ?? []).some((r) => selected.has(Number(r.id)) && !r.reason)) {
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
      setSheetOpen(false);
      setNote('');
      setNotice(`Se guardaron ${j.updated} extras. Las horas quedaron registradas igual que en CronoSeg.`);
      await search();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (metaError) {
    return (
      <div className={`${ps.root} ${ps.page}`}>
        <div className={ps.container}>
          <Alert color='red' radius='lg' icon={<IconAlertTriangle size={18} />} title='Asistencia'>
            {metaError}
          </Alert>
        </div>
      </div>
    );
  }

  const exportable = view !== 'summary';
  const total = (n: number) => n.toLocaleString('es-CO');

  return (
    <div className={`${ps.root} ${ps.page}`}>
      <div className={ps.container}>
        <header className={ps.header}>
          <div style={{ minWidth: 0 }}>
            <nav className={styles.crumbs} aria-label='Ruta'>
              <Link href='/process'>Procesos</Link>
              <IconChevronRight size={14} aria-hidden />
              <span>Talento Humano</span>
              <IconChevronRight size={14} aria-hidden />
              <span>Asistencia</span>
            </nav>
            <div className={styles.titleRow}>
              <span className={styles.headerIcon} aria-hidden>
                <IconClockHour4 size={24} stroke={2} />
              </span>
              <h1 className={ps.largeTitle} style={{ margin: 0 }}>Asistencia</h1>
            </div>
            <p className={styles.subtitle}>Marcaciones, turnos y horas extras de los relojes.</p>
            <div className={styles.pilotNote}>
              <ToneChip
                tone='info'
                label={`Piloto · copia de CronoSeg${meta?.loadedAt ? ` del ${new Date(meta.loadedAt).toLocaleDateString('es-CO')}` : ''}`}
              />
            </div>
          </div>
          <div className={ps.headerControls}>
            <Select
              aria-label='Semana'
              placeholder='Semana'
              data={(meta?.periods ?? []).map((p) => ({ value: String(p.id), label: `${p.name}${p.closed ? ' · cerrada' : ''}` }))}
              value={periodId}
              onChange={pickPeriod}
              radius='xl'
              w={isMobile ? '100%' : 230}
              allowDeselect={false}
              disabled={!meta}
            />
            <Tooltip label='Actualizar'>
              <ActionIcon variant='light' radius='xl' size='lg' onClick={() => void search()} loading={loading} aria-label='Actualizar'>
                <IconRefresh size={18} />
              </ActionIcon>
            </Tooltip>
            {exportable && (
              <Tooltip label='Exportar igual que CronoSeg'>
                <ActionIcon variant='light' radius='xl' size='lg' onClick={exportCurrent} aria-label='Exportar'>
                  <IconDownload size={18} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        </header>

        <div className={styles.viewSwitch}>
          <SegmentedControl
            radius='xl'
            fullWidth={isMobile}
            value={view}
            onChange={(v) => setView(v as View)}
            data={[
              { value: 'summary', label: 'Resumen' },
              { value: 'punches', label: 'Marcaciones' },
              { value: 'schedule', label: 'Turnos' },
              { value: 'overtime', label: 'Horas extras' },
            ]}
          />
        </div>
        <p className={styles.viewHint}>{VIEW_HINT[view]}</p>

        <div className={ps.card} style={{ marginTop: 16 }}>
          <button
            type='button'
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            style={{ all: 'unset', cursor: 'pointer', display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <span className={ps.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <IconAdjustmentsHorizontal size={18} />
              Filtros
              {activeFilters > 0 && <ToneChip tone='info' label={`${activeFilters} activos`} />}
            </span>
            <IconChevronDown size={18} style={{ transform: filtersOpen ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }} />
          </button>
          <Collapse in={filtersOpen}>
            <div className={styles.filterBody}>
              <IosSearchField value={text} onChange={setText} placeholder='Nombre o identificación' ariaLabel='Buscar empleado' />
              <TextInput type='date' label='Desde' value={from} onChange={(e) => { setFrom(e.currentTarget.value); setPeriodId(null); }} radius='md' />
              <TextInput type='date' label='Hasta' value={to} onChange={(e) => { setTo(e.currentTarget.value); setPeriodId(null); }} radius='md' />
              {view === 'punches' && (
                <Select
                  label='Reloj'
                  placeholder='Todos'
                  data={(meta?.clocks ?? []).map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))}
                  value={clock}
                  onChange={setClock}
                  clearable
                  radius='md'
                />
              )}
              {FILTERS.map((f) => (
                <Select
                  key={f.key}
                  label={f.label}
                  placeholder='Todos'
                  data={unitsByKind.get(f.kind) ?? []}
                  value={filters[f.key] ?? null}
                  onChange={(v) => setFilters((p) => ({ ...p, [f.key]: v }))}
                  clearable
                  searchable
                  radius='md'
                />
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
              <Button
                variant='subtle'
                radius='xl'
                onClick={() => {
                  setFilters({});
                  setText('');
                  setClock(null);
                }}
              >
                Limpiar
              </Button>
              <Button radius='xl' onClick={() => { void search(); if (isMobile) setFiltersOpen(false); }} loading={loading}>
                Aplicar
              </Button>
            </div>
          </Collapse>
        </div>

        {error && (
          <Alert mt='md' color='red' radius='lg' icon={<IconAlertTriangle size={18} />} withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {notice && (
          <Alert mt='md' color='green' radius='lg' icon={<IconCheck size={18} />} withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}

        <div style={{ marginTop: 20 }}>
          {!meta || (loading && !dashboard && view === 'summary') ? (
            <div className={styles.empty}><Loader size='sm' /></div>
          ) : null}

          {view === 'summary' && dashboard && <AttendanceDashboard data={dashboard} onOpen={(v) => setView(v as View)} />}

          {view === 'punches' && punches && (
            <PanelCard
              title='Marcaciones'
              description={`${total(new Set(punches.map((r) => r.IDENTIFICACION)).size)} personas · ${total(punches.length)} registros`}
            >
              {punches.length === 0 ? (
                <div className={styles.empty}>No se encontraron registros con ese criterio de búsqueda</div>
              ) : useCards ? (
                <PunchCards rows={punches.slice((punchPage - 1) * PAGE, punchPage * PAGE)} />
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>{PUNCH_COLUMNS.map((c) => <th key={c}>{c}</th>)}</tr>
                    </thead>
                    <tbody>
                      {punches.slice((punchPage - 1) * PAGE, punchPage * PAGE).map((r, i) => (
                        <tr key={i}>{PUNCH_COLUMNS.map((c) => <td key={c}>{cell(r[c])}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {punches.length > PAGE && (
                <div className={styles.tableFoot}>
                  <span>Página {punchPage} de {Math.ceil(punches.length / PAGE)}</span>
                  <Pagination radius='xl' size='sm' total={Math.ceil(punches.length / PAGE)} value={punchPage} onChange={setPunchPage} siblings={isMobile ? 0 : 1} />
                </div>
              )}
            </PanelCard>
          )}

          {view === 'schedule' && schedule && (
            <PanelCard title='Turnos programados' description={`${total(schedule.employees.length)} personas · ${days.length} días`}>
              {schedule.employees.length === 0 ? (
                <div className={styles.empty}>No hay personas con esos filtros</div>
              ) : useCards ? (
                <div className={styles.mobileList}>
                  {schedule.employees.slice((schedulePage - 1) * PAGE, schedulePage * PAGE).map((e) => (
                    <div key={e.id} className={styles.mobileCard}>
                      <div className={styles.mobileName}>{e.fullName}</div>
                      <div className={styles.mobileSub}>{e.identification}</div>
                      <div className={styles.dayStrip}>
                        {days.map((d) => {
                          const v = schedule.map.get(`${e.id}|${d}`) ?? '---';
                          return (
                            <div key={d} className={styles.dayChip}>
                              <div className={styles.dayChipLabel}>{DAY_NAMES[new Date(`${d}T12:00:00`).getDay()]} {d.slice(8)}</div>
                              <div className={`${styles.dayChipValue} ${v.includes('[') ? styles.matrixAbsence : v === '---' ? styles.cellEmpty : ''}`}>{v}</div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Empleado</th>
                        <th>Identificacion</th>
                        {days.map((d) => (
                          <th key={d}>
                            {DAY_NAMES[new Date(`${d}T12:00:00`).getDay()]} {d.slice(8)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {schedule.employees.slice((schedulePage - 1) * PAGE, schedulePage * PAGE).map((e) => (
                        <tr key={e.id}>
                          <td>{e.fullName}</td>
                          <td>{e.identification}</td>
                          {days.map((d) => {
                            const v = schedule.map.get(`${e.id}|${d}`) ?? '---';
                            return (
                              <td key={d} className={`${styles.matrixCell} ${v.includes('[') ? styles.matrixAbsence : v === '---' ? styles.cellEmpty : ''}`}>{v}</td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {schedule.employees.length > PAGE && (
                <div className={styles.tableFoot}>
                  <span>Página {schedulePage} de {Math.ceil(schedule.employees.length / PAGE)}</span>
                  <Pagination radius='xl' size='sm' total={Math.ceil(schedule.employees.length / PAGE)} value={schedulePage} onChange={setSchedulePage} siblings={isMobile ? 0 : 1} />
                </div>
              )}
            </PanelCard>
          )}

          {view === 'overtime' && (
            <PanelCard
              title='Horas extras'
              description={overtime ? `${total(overtime.length)} extras · ${Math.round(overtime.reduce((s, r) => s + Number(r.minutes ?? 0), 0) / 60).toLocaleString('es-CO')} horas` : undefined}
              actions={
                <SegmentedControl
                  radius='xl'
                  size='xs'
                  value={otStatus}
                  onChange={setOtStatus}
                  data={[
                    { value: 'pending', label: 'Por aprobar' },
                    { value: 'decided', label: 'Decididas' },
                    { value: 'all', label: 'Todas' },
                  ]}
                />
              }
            >
              {overtime && overtime.length > 0 && pendingIds.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <Button variant='light' radius='xl' size='xs' onClick={() => setSelected(new Set(pendingIds))}>
                    Seleccionar las {total(pendingIds.length)} por aprobar
                  </Button>
                </div>
              )}
              {!overtime ? null : overtime.length === 0 ? (
                <div className={styles.empty}>No hay extras con esos filtros</div>
              ) : useCards ? (
                <div className={styles.mobileList}>
                  {overtime.slice((otPage - 1) * PAGE, otPage * PAGE).map((r) => {
                    const id = Number(r.id);
                    const st = approvalTone(r);
                    const canPick = !r.approvedAt;
                    return (
                      <div
                        key={id}
                        className={`${styles.mobileCard} ${selected.has(id) ? styles.mobileCardSelected : ''}`}
                        onClick={() => canPick && toggle(id)}
                      >
                        <div className={styles.mobileHead}>
                          <div style={{ minWidth: 0 }}>
                            <div className={styles.mobileName}>{cell(r.fullName)}</div>
                            <div className={styles.mobileSub}>{cell(r.identification)} · {cell(r.shift)}</div>
                          </div>
                          {canPick ? (
                            <Checkbox checked={selected.has(id)} onChange={() => toggle(id)} onClick={(e) => e.stopPropagation()} aria-label='Seleccionar' size='md' />
                          ) : (
                            <ToneChip tone={st.tone} label={st.label} />
                          )}
                        </div>
                        <div className={styles.pills}>
                          <span className={styles.pill}>{cell(r.date)}</span>
                          <span className={styles.pill}>{cell(r.fromTime)} – {cell(r.toTime)}</span>
                          <span className={styles.pill}><b>{cell(r.duration)}</b>&nbsp;h</span>
                        </div>
                        <dl className={styles.mobileGrid}>
                          <div><dt>Concepto</dt><dd>{cell(r.concept) || '—'}</dd></div>
                          <div><dt>Motivo</dt><dd>{cell(r.reason) || '—'}</dd></div>
                          {r.approvedBy ? <div><dt>{'Decidió'}</dt><dd>{cell(r.approvedBy)}</dd></div> : null}
                          {r.comments ? <div><dt>{'Comentarios'}</dt><dd>{cell(r.comments)}</dd></div> : null}
                        </dl>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Aprobar?</th>
                        <th>Estado</th>
                        {OVERTIME_COLUMNS.map(([, label]) => <th key={label}>{label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {overtime.slice((otPage - 1) * PAGE, otPage * PAGE).map((r) => {
                        const id = Number(r.id);
                        const st = approvalTone(r);
                        return (
                          <tr key={id} className={selected.has(id) ? styles.rowSelected : undefined}>
                            <td>
                              <Checkbox checked={selected.has(id)} disabled={Boolean(r.approvedAt)} onChange={() => toggle(id)} aria-label='Seleccionar' />
                            </td>
                            <td><ToneChip tone={st.tone} label={st.label} /></td>
                            {OVERTIME_COLUMNS.map(([k]) => {
                              const v = cell(r[k]);
                              return (
                                <td key={k} className={v ? undefined : styles.cellEmpty}>
                                  {v || (k === 'preApprovedAt' || k === 'approvedAt' ? '---' : '')}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {overtime && overtime.length > PAGE && (
                <div className={styles.tableFoot}>
                  <span>Página {otPage} de {Math.ceil(overtime.length / PAGE)}</span>
                  <Pagination radius='xl' size='sm' total={Math.ceil(overtime.length / PAGE)} value={otPage} onChange={setOtPage} siblings={isMobile ? 0 : 1} />
                </div>
              )}
              {selected.size > 0 && <div className={styles.dockSpacer} />}
            </PanelCard>
          )}
        </div>
      </div>

      {view === 'overtime' && selected.size > 0 && (
        <div className={styles.dockWrap}>
          <div className={styles.dock}>
            <div>
              <Text fw={700} size='sm'>{selected.size} seleccionadas</Text>
              <Text size='xs' c='dimmed'>{(selectedMinutes / 60).toLocaleString('es-CO', { maximumFractionDigits: 1 })} horas</Text>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <ActionIcon variant='subtle' radius='xl' size='lg' onClick={() => setSelected(new Set())} aria-label='Quitar selección'>
                <IconX size={18} />
              </ActionIcon>
              <Button radius='xl' variant='light' color='red' onClick={() => openSheet('0')}>No aprobar</Button>
              <Button radius='xl' color='green' onClick={() => openSheet('1')}>Aprobar</Button>
            </div>
          </div>
        </div>
      )}

      <Drawer
        opened={sheetOpen}
        onClose={() => setSheetOpen(false)}
        position={isMobile ? 'bottom' : 'right'}
        size={isMobile ? 'auto' : 'md'}
        radius='lg'
        title={<Text fw={700}>Decidir {selected.size} extras</Text>}
      >
        <Stack>
          <Radio.Group value={approvalType} onChange={setApprovalType} label='Tipo de aprobación'>
            <Stack gap={10} mt={8}>
              <Radio value='1' label='Aprobada: se paga como hora extra' />
              <Radio value='3' label='Día normal: se paga como hora ordinaria' />
              <Radio value='0' label='No aprobada: no se paga' />
            </Stack>
          </Radio.Group>
          <Select
            label='Motivo'
            description='Obligatorio si la extra no tiene motivo.'
            placeholder='Seleccione'
            data={(meta?.reasons ?? []).map((r) => ({ value: String(r.id), label: r.name }))}
            value={reasonId}
            onChange={setReasonId}
            clearable
            radius='md'
          />
          <Textarea label='Observaciones' maxLength={255} autosize minRows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} radius='md' />
          <Text size='xs' c='dimmed'>Piloto: solo cambia la copia de pruebas. CronoSeg sigue siendo el oficial.</Text>
          <Button radius='xl' size='md' onClick={saveApproval} loading={saving} color={approvalType === '0' ? 'red' : 'green'}>
            Guardar decisión
          </Button>
        </Stack>
      </Drawer>
    </div>
  );
}

/** Phone and tablet view of the punch report: one card per person and day with the punch times as pills. */
function PunchCards({ rows }: { rows: Row[] }) {
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; id: string; date: string; clock: string; dependency: string; times: string[] }>();
    for (const r of rows) {
      const key = `${cell(r.IDENTIFICACION)}|${cell(r.FECHA)}`;
      const g = m.get(key) ?? { name: cell(r.EMPLEADO), id: cell(r.IDENTIFICACION), date: cell(r.FECHA), clock: cell(r.RELOJ), dependency: cell(r.DEPENDENCIA), times: [] }; // english-check-ignore: CronoSeg report column names
      g.times.push(cell(r.HORA)); // english-check-ignore: CronoSeg report column name
      m.set(key, g);
    }
    return [...m.values()];
  }, [rows]);
  return (
    <div className={styles.mobileList}>
      {groups.map((g) => (
        <div key={`${g.id}|${g.date}`} className={styles.mobileCard}>
          <div className={styles.mobileHead}>
            <div style={{ minWidth: 0 }}>
              <div className={styles.mobileName}>{g.name}</div>
              <div className={styles.mobileSub}>{g.id} · {g.dependency || 'Sin dependencia'}</div>
            </div>
            <ToneChip tone={g.times.length % 2 === 0 ? 'ok' : 'warning'} label={g.times.length % 2 === 0 ? `${g.times.length} marcas` : 'Impar'} />
          </div>
          <div className={styles.pills}>
            <span className={styles.pill}>{g.date}</span>
            {g.times.map((t, i) => <span key={i} className={styles.pill}><b>{t}</b></span>)}
            <span className={styles.pill}>Reloj {g.clock}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
