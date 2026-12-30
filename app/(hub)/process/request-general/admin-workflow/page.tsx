'use client';

import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Title,
  Text,
  Checkbox,
  Badge,
  Button,
  Group,
  Card,
  Modal,
  Stack,
  TextInput,
  Select,
  MultiSelect,
  Grid,
  Alert,
  LoadingOverlay,
  Breadcrumbs,
  Anchor,
  Flex,
  ActionIcon,
  Textarea,
  Box,
  Collapse,
  Table,
  Divider,
  NumberInput,
  ScrollArea,
  Tooltip,
  Switch,
} from '@mantine/core';
import {
  IconUser,
  IconPlus,
  IconBuilding,
  IconChevronRight,
  IconAlertCircle,
  IconCheck,
  IconX,
  IconFlag,
  IconTicket,
  IconFilter,
  IconRefresh,
  IconProgress,
  IconUserCheck,
  IconFileDescription,
  IconTag,
  IconTrash,
  IconList,
  IconListCheck,
  IconClock,
  IconPlayerPlay,
  IconEdit,
  IconCopy,
} from '@tabler/icons-react';
import Link from 'next/link';
import IndicadorAutomejora from '../../../../../components/request-general/IndicadorAutomejora';
import { sendMessage } from '../../../../../components/email/utils/sendMessage';
import AutoRefreshNote from '../../../../../components/ui/AutoRefreshNote';
import CompanyLogo from '../../../../../components/ui/CompanyLogo';
import PersonLine from '../../../../../components/ui/PersonLine';
import { formatSla } from '../../../../../lib/requests-general/sla';
import IosSearchField from '../../../../../components/ui/IosSearchField';
import { useAutoRefresh } from '../../../../../components/ui/useAutoRefresh';
import { filterWorkflows } from '../../../../../lib/requests-general/workflowSearch';
import {
  SCHEDULE_PRESETS,
  PRESET_LABELS,
  CUSTOM_CRON_KEY,
  DAY_CLAMP_HINT,
  buildCronFromPreset,
  describeCron,
} from '../../../../../lib/scheduler/presets';
import { WRAP_LABEL } from '@/lib/phone-bar-button';

/** Texto comparable de un campo del flujo (sin espacios sobrantes). */
const cleanText = (value: string | null | undefined) => String(value ?? '').trim();

/** Opciones únicas y ordenadas (valor = texto) para los filtros de la tabla. */
function uniqueSortedOptions(values: (string | null | undefined)[]) {
  return [...new Set(values.map(cleanText).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'es'))
    .map((v) => ({ value: v, label: v }));
}

/**
 * Filtros, búsqueda y scroll de la lista guardados en sessionStorage, como en las listas de
 * solicitudes (lib/requests-general/requestListNav.ts): al abrir un flujo y volver por el
 * breadcrumb no se borran. La pestaña que abre el detalle (window.open) recibe una copia.
 */
const LIST_STATE_KEY = 'kronos:admin-workflow-list-state';
const FILTER_KEYS = ['status', 'company', 'category', 'process', 'active'] as const;
type WorkflowListFilters = Record<(typeof FILTER_KEYS)[number], string>;
type WorkflowListState = { filters: WorkflowListFilters; search: string; scrollY?: number };

function loadWorkflowListState(): WorkflowListState | null {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(LIST_STATE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const raw = (parsed.filters ?? {}) as Record<string, unknown>;
    const filters = Object.fromEntries(
      FILTER_KEYS.map((k) => [k, typeof raw[k] === 'string' ? raw[k] : ''])
    ) as WorkflowListFilters;
    const scrollY = Number(parsed.scrollY);
    return {
      filters,
      search: typeof parsed.search === 'string' ? parsed.search : '',
      scrollY: Number.isFinite(scrollY) && scrollY > 0 ? scrollY : undefined,
    };
  } catch {
    return null;
  }
}

function saveWorkflowListState(state: WorkflowListState): void {
  try {
    window.sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify(state));
  } catch {
    /* sin espacio o modo privado */
  }
}

interface WorkFlow {
  id: number;
  id_category: number;
  category: string;
  process: string;
  description: string;
  active: number;
  id_status_process: number;
  status_process: string;
  assigned_process_category: string;
  /** Profile photo of the process assignee (null = initials avatar). */
  assigned_image?: string | null;
  company: string;
  /** Subprocess SLA (process_category.sla_*); null when it has none. */
  sla_value?: number | null;
  sla_unit?: string | null;
  /** 'baseline' = computed from history (automatic) | 'manual' = set by an admin. */
  sla_source?: string | null;
}

// Job del servicio central de tareas automáticas (scheduled_job) que esta página
// administra con job_type = 'create_general_request' (mini-módulo Tareas Periódicas).
interface ScheduledJob {
  id: number;
  name: string;
  job_type: string;
  payload: string | null;
  cron_expression: string;
  next_run_date: string;
  last_run_date: string | null;
  last_status: string | null;
  active: boolean | number;
  source_module: string | null;
}

interface PeriodicJobPayload {
  company?: number;
  process?: number;
  subject?: string;
  descripcion?: string;
  preset?: string;
  source_request_id?: number;
  run_once?: boolean;
}

const EMPTY_JOB_FORM = {
  company: '',
  category: '',
  process: '',
  subject: '',
  descripcion: '',
  preset: 'daily',
  customCron: '',
  startDate: new Date().toISOString().slice(0, 10),
  time: '06:00',
  active: true,
};

function RequestBoard() {
  const { data: session, status } = useSession();
  const userName = session?.user?.name || '';
  const [userId, setUserId] = useState<number | null>(null);
  const [loadingUserId, setLoadingUserId] = useState(false);
  const [userIdInitialized, setUserIdInitialized] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const subprocessId = searchParams.get('subprocess_id');

  const [workFlows, setWorkFlow] = useState<WorkFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    company: '',
    usuario: '',
    descripcion: '',
    category: '',
    process: '',
    costCenter: '',
    assignedProcess: '',
    isExternal: false,
  });

  const [companies, setCompany] = useState<{ value: string; label: string }[]>([]);
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const [processes, setProcess] = useState<{ value: string; label: string }[]>([]);
  const [categoriesWF, setCategoriesWF] = useState<{ value: string; label: string }[]>([]);
  const [processesWF, setProcessWF] = useState<{ value: string; label: string }[]>([]);
  const [modalOpened, setModalOpened] = useState(false);

  const [replicateModalOpened, setReplicateModalOpened] = useState(false);
  const [replicateForm, setReplicateForm] = useState<{
    company: string;
    process: string;
    empresas: string[];
    ensayo: boolean;
  }>({ company: '', process: '', empresas: [], ensayo: true });
  const [replicateLoading, setReplicateLoading] = useState(false);
  const [replicateError, setReplicateError] = useState<string | null>(null);
  const [replicateResult, setReplicateResult] = useState<{
    ensayo: boolean;
    recordsets?: unknown[][];
  } | null>(null);

  const [currentStep, setCurrentStep] = useState(1);
  const [createLoading, setCreateLoading] = useState(false);
  const [formDataLoading, setFormDataLoading] = useState(false);
  const [formDataError, setFormDataError] = useState<string | null>(null);

  const [assignedUsers, setAssignedUsers] = useState<{ value: string; label: string }[]>([]);

  const [idUser, setIdUser] = useState('');

  const [filters, setFilters] = useState({
    status: '',
    company: '',
    category: '',
    process: '',
    active: '',
  });
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  // Buscador libre (empresa, categoría, proceso, asignado…) sobre la lista ya cargada.
  const [searchInput, setSearchInput] = useState('');
  const deferredSearch = useDeferredValue(searchInput);
  // Filtros (2026-11-13): se aplican aquí sobre la lista completa, al instante y por valor exacto
  // (antes iban al servidor con LIKE: «Compra» traía también «Compra urgente»).
  const filteredBySelects = useMemo(
    () =>
      workFlows.filter(
        (wf) =>
          (!filters.company || cleanText(wf.company) === filters.company) &&
          (!filters.category || cleanText(wf.category) === filters.category) &&
          (!filters.process || cleanText(wf.process) === filters.process) &&
          (!filters.active || Number(wf.active) === Number(filters.active)) &&
          (!filters.status || String(wf.id_status_process) === filters.status)
      ),
    [workFlows, filters]
  );
  const visibleWorkFlows = useMemo(
    () => filterWorkflows(filteredBySelects, deferredSearch),
    [filteredBySelects, deferredSearch]
  );
  // Opciones de los filtros sacadas de los mismos flujos (incluye inactivos) y encadenadas:
  // la categoría depende de la empresa y el proceso de ambas.
  const filterCompanyOptions = useMemo(
    () => uniqueSortedOptions(workFlows.map((wf) => wf.company)),
    [workFlows]
  );
  const filterCategoryOptions = useMemo(
    () =>
      uniqueSortedOptions(
        workFlows
          .filter((wf) => !filters.company || cleanText(wf.company) === filters.company)
          .map((wf) => wf.category)
      ),
    [workFlows, filters.company]
  );
  const filterProcessOptions = useMemo(
    () =>
      uniqueSortedOptions(
        workFlows
          .filter(
            (wf) =>
              (!filters.company || cleanText(wf.company) === filters.company) &&
              (!filters.category || cleanText(wf.category) === filters.category)
          )
          .map((wf) => wf.process)
      ),
    [workFlows, filters.company, filters.category]
  );
  // Al volver del detalle: restaura filtros y búsqueda, guarda cada cambio y, cuando la lista
  // cargó, vuelve al scroll donde estaba (en efecto y no al iniciar el estado, para no romper
  // la hidratación).
  const [listStateRestored, setListStateRestored] = useState(false);
  const savedScrollRef = useRef<number | null>(null);
  useEffect(() => {
    const saved = loadWorkflowListState();
    if (saved) {
      setFilters(saved.filters);
      setSearchInput(saved.search);
      if (Object.values(saved.filters).some(Boolean)) setFiltersExpanded(true);
      savedScrollRef.current = saved.scrollY ?? null;
    }
    setListStateRestored(true);
  }, []);
  const listStateRef = useRef({ filters, search: searchInput });
  listStateRef.current = { filters, search: searchInput };
  useEffect(() => {
    if (!listStateRestored) return;
    saveWorkflowListState({ filters, search: searchInput, scrollY: window.scrollY });
  }, [listStateRestored, filters, searchInput]);
  useEffect(() => {
    if (!listStateRestored) return;
    let frame = 0;
    const persistScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        saveWorkflowListState({ ...listStateRef.current, scrollY: window.scrollY })
      );
    };
    window.addEventListener('scroll', persistScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', persistScroll);
    };
  }, [listStateRestored]);
  useEffect(() => {
    const y = savedScrollRef.current;
    if (!listStateRestored || loading || workFlows.length === 0 || y === null) return;
    savedScrollRef.current = null;
    window.setTimeout(() => window.scrollTo({ top: y, behavior: 'auto' }), 60);
  }, [listStateRestored, loading, workFlows.length]);
  // Evita que una respuesta vieja pise una más nueva si se piden varias seguidas.
  const workflowsFetchSeqRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // ── Tareas Periódicas (cliente del scheduler central) ─────────────────────
  // Listas crudas de consult-request para el cascadeo Empresa → Categoría → Proceso
  // del modal (hoy fetchCompanies descartaba processCategories).
  const [crCategories, setCrCategories] = useState<
    Array<{ id_company: number; id: number; company: string; category: string }>
  >([]);
  const [crProcessCategories, setCrProcessCategories] = useState<
    Array<{ id_process: number; process: string; id_category_request: number }>
  >([]);

  const [periodicJobs, setPeriodicJobs] = useState<ScheduledJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobModalOpened, setJobModalOpened] = useState(false);
  const [editingJobId, setEditingJobId] = useState<number | null>(null);
  const [jobSaving, setJobSaving] = useState(false);
  const [jobError, setJobError] = useState<string | null>(null);
  const [runNowLoading, setRunNowLoading] = useState(false);
  const [runSummary, setRunSummary] = useState<string | null>(null);
  const [jobForm, setJobForm] = useState({ ...EMPTY_JOB_FORM });

  const fetchJobs = async () => {
    try {
      setJobsLoading(true);
      const res = await fetch('/api/scheduler/jobs?job_type=create_general_request');
      if (!res.ok) throw new Error('Error consultando tareas periódicas');
      const data = await res.json();
      setPeriodicJobs(Array.isArray(data.jobs) ? data.jobs : []);
    } catch (err) {
      console.error('Error fetching scheduled jobs:', err);
    } finally {
      setJobsLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
  }, []);

  const parseJobPayload = (payload: string | null): PeriodicJobPayload => {
    if (!payload) return {};
    try {
      return JSON.parse(payload) as PeriodicJobPayload;
    } catch {
      return {};
    }
  };

  const jobCompanyLabel = (id?: number) =>
    companies.find((c) => c.value === String(id))?.label || (id ? `#${id}` : '—');

  const jobProcessLabel = (id?: number) => {
    const p = crProcessCategories.find((x) => x.id_process === id);
    return p ? p.process : id ? `#${id}` : '—';
  };

  const jobScheduleLabel = (job: ScheduledJob) => {
    const preset = parseJobPayload(job.payload).preset;
    if (preset && preset !== CUSTOM_CRON_KEY && PRESET_LABELS[preset]) {
      return `${PRESET_LABELS[preset]} · ${describeCron(job.cron_expression)}`;
    }
    return describeCron(job.cron_expression);
  };

  const formatJobDate = (value: string | null) => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return '—';
    return new Date(parsed.getTime() + 5 * 60 * 60 * 1000).toLocaleString('es-CO', {
      hour12: true,
    });
  };

  const resetJobForm = () => {
    setJobForm({ ...EMPTY_JOB_FORM, startDate: new Date().toISOString().slice(0, 10) });
    setEditingJobId(null);
    setJobError(null);
  };

  const closeReplicateModal = () => {
    setReplicateModalOpened(false);
    setReplicateForm({ company: '', process: '', empresas: [], ensayo: true });
    setReplicateError(null);
    setReplicateResult(null);
  };

  const handleReplicate = async () => {
    setReplicateError(null);
    setReplicateResult(null);
    if (!replicateForm.process || replicateForm.empresas.length === 0) {
      setReplicateError('Seleccione el proceso a replicar y al menos una empresa destino.');
      return;
    }
    setReplicateLoading(true);
    try {
      const response = await fetch('/api/requests-general/replicate-workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_origen: Number(replicateForm.process),
          empresas: replicateForm.empresas.map(Number),
          ensayo: replicateForm.ensayo,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setReplicateError(data.error || 'No se pudo replicar el flujo.');
        return;
      }
      if (replicateForm.ensayo) {
        setReplicateResult({ ensayo: Boolean(data.ensayo), recordsets: data.recordsets });
      } else {
        closeReplicateModal();
        await fetchWorkFlows();
      }
    } catch {
      setReplicateError('Error de conexión al replicar el flujo.');
    } finally {
      setReplicateLoading(false);
    }
  };

  const openEditJob = (job: ScheduledJob) => {
    const payload = parseJobPayload(job.payload);
    const processEntry = crProcessCategories.find((p) => p.id_process === payload.process);
    setJobForm({
      company: payload.company ? String(payload.company) : '',
      category: processEntry ? String(processEntry.id_category_request) : '',
      process: payload.process ? String(payload.process) : '',
      subject: payload.subject || job.name,
      descripcion: payload.descripcion || '',
      preset: payload.preset && PRESET_LABELS[payload.preset] ? payload.preset : CUSTOM_CRON_KEY,
      customCron: job.cron_expression,
      startDate: new Date().toISOString().slice(0, 10),
      time: '06:00',
      active: Boolean(job.active),
    });
    setEditingJobId(job.id);
    setJobError(null);
    setJobModalOpened(true);
  };

  const handleSaveJob = async () => {
    setJobError(null);
    if (
      !jobForm.company ||
      !jobForm.process ||
      !jobForm.subject.trim() ||
      !jobForm.descripcion.trim()
    ) {
      setJobError('Complete empresa, proceso, asunto y descripción.');
      return;
    }

    let cron: string | null;
    if (jobForm.preset === CUSTOM_CRON_KEY) {
      cron = jobForm.customCron.trim();
      if (!cron) {
        setJobError('Ingrese la expresión cron personalizada.');
        return;
      }
    } else {
      cron = buildCronFromPreset(jobForm.preset, jobForm.startDate, jobForm.time);
      if (!cron) {
        setJobError('Fecha u hora de inicio inválida.');
        return;
      }
    }

    try {
      setJobSaving(true);
      const body = {
        ...(editingJobId ? { id: editingJobId } : {}),
        name: jobForm.subject.trim(),
        job_type: 'create_general_request',
        cron_expression: cron,
        active: jobForm.active,
        source_module: 'request-general',
        payload: {
          ...(editingJobId
            ? parseJobPayload(periodicJobs.find((j) => j.id === editingJobId)?.payload ?? null)
            : {}),
          company: Number(jobForm.company),
          process: Number(jobForm.process),
          subject: jobForm.subject.trim(),
          descripcion: jobForm.descripcion.trim(),
          preset: jobForm.preset,
        },
      };
      const res = await fetch('/api/scheduler/jobs', {
        method: editingJobId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar la tarea periódica');
      setJobModalOpened(false);
      resetJobForm();
      fetchJobs();
    } catch (err) {
      setJobError(err instanceof Error ? err.message : 'Error al guardar la tarea periódica');
    } finally {
      setJobSaving(false);
    }
  };

  const handleToggleJobActive = async (job: ScheduledJob, nextActive: boolean) => {
    try {
      const res = await fetch('/api/scheduler/jobs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          name: job.name,
          job_type: job.job_type,
          cron_expression: job.cron_expression,
          active: nextActive,
          source_module: job.source_module,
          payload: parseJobPayload(job.payload),
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Error al actualizar la tarea');
      }
      fetchJobs();
    } catch (err) {
      console.error('Error toggling job:', err);
      setError(err instanceof Error ? err.message : 'Error al actualizar la tarea periódica');
    }
  };

  const handleDeleteJob = async (job: ScheduledJob) => {
    if (!window.confirm(`¿Eliminar la tarea periódica "${job.name}"?`)) return;
    try {
      const res = await fetch(`/api/scheduler/jobs?id=${job.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Error al eliminar la tarea');
      }
      fetchJobs();
    } catch (err) {
      console.error('Error deleting job:', err);
      setError(err instanceof Error ? err.message : 'Error al eliminar la tarea periódica');
    }
  };

  const handleRunSchedulerNow = async () => {
    try {
      setRunNowLoading(true);
      setRunSummary(null);
      const res = await fetch('/api/scheduler/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al ejecutar el scheduler');
      setRunSummary(
        `Vencidas: ${data.due} · Ejecutadas: ${data.ran?.length ?? 0} · Errores: ${data.errors ?? 0}`
      );
      fetchJobs();
    } catch (err) {
      setRunSummary(err instanceof Error ? err.message : 'Error al ejecutar el scheduler');
    } finally {
      setRunNowLoading(false);
    }
  };
  // ── fin Tareas Periódicas ──────────────────────────────────────────────────

  const [tasks, setTasks] = useState<
    Array<{
      id: string;
      tarea: string;
      asignado: string;
      costo: number;
      centroCosto: string;
      cierraSolicitud: boolean;
      esFlujoVinculado: boolean;
      flujoVinculado: string;
    }>
  >([]);
  const [taskForm, setTaskForm] = useState({
    tarea: '',
    asignado: '',
    costo: '',
    centroCosto: '',
    cierraSolicitud: false,
    esFlujoVinculado: false,
    flujoVinculado: '',
  });

  const [taskFormKey, setTaskFormKey] = useState(0);

  const addTask = () => {
    if (!taskForm.tarea.trim()) return;
    if (taskForm.esFlujoVinculado && (!taskForm.flujoVinculado || !taskForm.asignado)) return;

    setTasks([
      ...tasks,
      {
        id: Date.now().toString(),
        tarea: taskForm.tarea,
        asignado: taskForm.asignado,
        costo: parseFloat(taskForm.costo) || 0,
        centroCosto: taskForm.centroCosto,
        cierraSolicitud: taskForm.cierraSolicitud,
        esFlujoVinculado: taskForm.esFlujoVinculado,
        flujoVinculado: taskForm.esFlujoVinculado ? taskForm.flujoVinculado : '',
      },
    ]);

    setTaskForm({ tarea: '', asignado: '', costo: '', centroCosto: '', cierraSolicitud: false, esFlujoVinculado: false, flujoVinculado: '' });

    setTaskFormKey(prev => prev + 1);
  };

  const removeTask = (id: string) => {
    setTasks(tasks.filter((t) => t.id !== id));
  };

  const [workflowData, setWorkflowData] = useState<{
    categories: Array<{
      id_company: number;
      id_category: number;
      company: string;
      category: string;
    }>;
    processCategories: Array<{
      id_process_category: number;
      process: string;
      id_assigned: number;
      assigned_process: string;
    }>;
    assignedUsers: Array<{ id: number; name: string }>;
  }>({ categories: [], processCategories: [], assignedUsers: [] });

  const [categoryModalOpened, setCategoryModalOpened] = useState(false);
  const [processModalOpened, setProcessModalOpened] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryAssigned, setNewCategoryAssigned] = useState('');
  const [newProcessName, setNewProcessName] = useState('');
  const [newProcessAssigned, setNewProcessAssigned] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [creatingProcess, setCreatingProcess] = useState(false);

  const [assignedCategoryInfo, setAssignedCategoryInfo] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const fetchWorkflowData = async (companyId?: string) => {
    try {
      setFormDataLoading(true);
      const url = companyId
        ? `/api/requests-general/consult-worflow?companyId=${companyId}`
        : '/api/requests-general/consult-worflow';

      const response = await fetch(url);
      const data = await response.json();

      setWorkflowData(data);

      if (data.categories && data.categories.length > 0) {
        const seen = new Set<string>();
        setCategoriesWF(
          data.categories
            .filter((c: { id_category: number; category: string }) => {
              const key = c.id_category.toString();
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            })
            .map((c: { id_category: number; category: string }) => ({
              value: c.id_category.toString(),
              label: c.category,
            }))
        );
      } else {
        setCategoriesWF([]);
      }

      if (data.processCategories && data.processCategories.length > 0) {
        setProcessWF(
          data.processCategories.map((p: { id_process: number; process: string; company?: string | null }) => ({
            value: p.id_process.toString(),
            label: p.company ? `${p.process} — ${p.company}` : p.process,
          }))
        );
      } else {
        setProcessWF([]);
      }

      if (data.assignedUsers) {
        setAssignedUsers(
          data.assignedUsers.map((u: { id: number; name: string }) => ({
            value: u.id.toString(),
            label: u.name,
          }))
        );
      }
    } catch (error) {
      console.error('Error fetching workflow data:', error);
    } finally {
      setFormDataLoading(false);
    }
  };

  const handleCompanyChange = (value: string | null) => {
    const companyValue = value || '';
    setFormData({
      ...formData,
      company: companyValue,
      category: '',
      process: '',
    });
    setAssignedCategoryInfo(null);
    setCategoriesWF([]);
    setProcessWF([]);

    if (companyValue) {
      fetchWorkflowData(companyValue);
    }
  };

  const handleCategoryChange = (value: string | null) => {
    const categoryValue = value || '';
    const selectedCategory = workflowData.categories.find(
      (c) => c.id_category.toString() === categoryValue
    );

    setFormData({
      ...formData,
      category: categoryValue,
      process: '',
    });
  };

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim() || !newCategoryAssigned || !formData.company) return;

    console.log('asignado categoria' + newCategoryAssigned);

    setCreatingCategory(true);

    const assignedUserId = newCategoryAssigned;

    console.log('asignado categoria' + assignedUserId);

    try {
      const response = await fetch('/api/requests-general/create-category-workflow', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          category: newCategoryName,
          id_user: assignedUserId,
          id_company: parseInt(formData.company),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Error al crear la categoría');
      }

      setCategoryModalOpened(false);
      setNewCategoryName('');
      setNewCategoryAssigned('');

      await fetchWorkflowData(formData.company);

      if (data.id_request) {
        setFormData((prev) => ({
          ...prev,
          category: data.id_request.toString(),
        }));
        const assignedUser = assignedUsers.find((u) => u.value === assignedUserId);
        if (assignedUser) {
          setAssignedCategoryInfo({
            id: assignedUser.value,
            name: assignedUser.label,
          });
        }
      }
    } catch (error) {
      console.error('Error creating category:', error);
      setFormDataError(error instanceof Error ? error.message : 'Error al crear la categoría');
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleCreateProcess = async () => {
    if (!newProcessName.trim()) return;

    setCreatingProcess(true);
    console.log(
      'Crear proceso:',
      newProcessName,
      'asignado a:',
      newProcessAssigned,
      'para categoría:',
      formData.category
    );

    setTimeout(() => {
      setProcessModalOpened(false);
      setNewProcessName('');
      setNewProcessAssigned('');
      fetchWorkflowData(formData.company); 
      setCreatingProcess(false);
    }, 500);
  };

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) {
      router.push('/login');
      return;
    }
    fetchCompanies();
    fetchConsultsWorkFlows();
  }, [session, status, router]);

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) {
      router.push('/login');
      return;
    }

    if (!userIdInitialized) {
      if (userName && !userId) {
        getUserIdByName(userName).then((id) => {
          if (id) {
            setUserId(id);
            setUserIdInitialized(true);
            fetchWorkFlowsWithUserId(id, filters);
          } else {
            setUserIdInitialized(true);
          }
        });
      } else if (!userName) {
        setUserIdInitialized(true);
      }
    }
  }, [status, session, userName, userId, userIdInitialized, router]);

  useEffect(() => {
    const globalStore = localStorage.getItem('global-store');
    if (globalStore) {
      try {
        const parsedStore = JSON.parse(globalStore);
        const idUserValue = parsedStore?.state?.idUser || '';
        setIdUser(idUserValue);
      } catch (error) {
        console.error('Error parsing global-store from localStorage:', error);
        setIdUser('');
      }
    } else {
      setIdUser('');
    }
  }, []);

  const fetchWorkFlows = async () => {
    if (!userId) {
      console.log('fetchWorkFlows: No se puede ejecutar sin userId');
      return;
    }
    await fetchWorkFlowsWithUserId(userId, filters);
  };

  /** `silent`: refresca la tabla sin tapar la pantalla con el cargador (refresco automático). */
  const fetchWorkFlowsWithUserId = async (
    userIdToUse: number,
    filtersToUse?: typeof filters,
    silent = false
  ) => {
    // Los filtros se aplican en pantalla (filteredBySelects): aquí siempre la lista completa.
    void filtersToUse;
    const seq = ++workflowsFetchSeqRef.current;
    try {
      if (silent) setRefreshing(true);
      else setLoading(true);

      const response = await fetch('/api/requests-general/workflow-administration');

      if (!response.ok) throw new Error('Failed to fetch assigned workflows');

      const data = await response.json();
      if (seq !== workflowsFetchSeqRef.current) return;
      console.log(
        'fetchWorkFlowsWithUserId: Flujos de trabajo asignados recibidos:',
        data.length,
        'workFlows'
      );
      setWorkFlow(data);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Error fetching assigned workflows:', err);
      // En el refresco automático un fallo de red no tapa la tabla; se reintenta en el siguiente.
      if (!silent) setError('Unable to load assigned workflows. Please try again.');
    } finally {
      if (silent) setRefreshing(false);
      else setLoading(false);
    }
  };

  // Refresco automático: cada 30 s y al volver a la pestaña, con los filtros vigentes.
  useAutoRefresh(() => {
    if (userId) void fetchWorkFlowsWithUserId(userId, filters, true);
  });

  const getUserIdByName = async (userName: string): Promise<number | null> => {
    // La sesión ya trae el id de Kronos (callback jwt, buscado por correo): sin viaje extra al
    // servidor ni búsqueda por NOMBRE, que con dos personas homónimas podía traer el id equivocado.
    // (El id es un cuid de texto; este archivo lo tipa como número, igual que lo que devolvía la API.)
    if (session?.user?.id) return session.user.id as unknown as number;
    if (!session || status !== 'authenticated') {
      console.error('No hay sesión activa para realizar esta operación');
      return null;
    }

    if (!userName || userName.trim() === '') {
      console.error('El nombre de usuario es requerido');
      return null;
    }

    try {
      setLoadingUserId(true);

      const params = new URLSearchParams({
        userName: userName.trim(),
      });

      const response = await fetch(`/api/requests-general/get-user-id?${params}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json();
        console.error('Error al obtener ID de usuario:', errorData.error);
        return null;
      }

      const data = await response.json();
      return data.success ? data.userId : null;
    } catch (error) {
      console.error('Error en la llamada al endpoint:', error);
      return null;
    } finally {
      setLoadingUserId(false);
    }
  };

  const fetchCompanies = async () => {
    try {
      setLoading(true);

      const response = await fetch(`/api/requests-general/consult-request`);

      if (response.ok) {
        const data = await response.json();

        // Listas crudas para el mini-módulo de Tareas Periódicas (cascadeo del modal).
        setCrCategories(Array.isArray(data.categories) ? data.categories : []);
        setCrProcessCategories(
          Array.isArray(data.processCategories) ? data.processCategories : []
        );

        if (data.companies && Array.isArray(data.companies)) {
          setCompany(
            data.companies.map((sub: { id_company: number; company: string }) => ({
              value: sub.id_company.toString(),
              label: sub.company,
            }))
          );
        } else {
          console.error('Frontend - fetchCompanies: companies data is not an array or missing');
          setCompany([]);
        }
        if (data.processCategoriesNew && Array.isArray(data.processCategoriesNew)) {
          setProcess(
            data.processCategoriesNew.map((sub: { id_process: number; process: string }) => ({
              value: sub.process,
              label: sub.process,
            }))
          );
        } else {
          console.error(
            'Frontend - fetchCompanies: processCategories data is not an array or missing'
          );
          setProcess([]);
        }
        if (data.categories && Array.isArray(data.categories)) {
          const seen = new Set<string>();
          setCategories(
            data.categories
              .filter((sub: { category: string }) => {
                const key = sub.category;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              })
              .map((sub: { category: string }) => ({
                value: sub.category,
                label: sub.category,
              }))
          );
        } else {
          console.error('Frontend - fetchCompanies: categories data is not an array or missing');
          setCategories([]);
        }
      } else {
        console.error('Frontend - fetchCompanies failed with status:', response.status);
      }
    } catch (err) {
      console.error('Error fetching companies:', err);
      setError('Unable to load companies. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const fetchConsultsWorkFlows = async () => {
    try {
      setLoading(true);

      const response = await fetch(`/api/requests-general/consult-worflow`);

      if (response.ok) {
        const data = await response.json();

        if (data.assignedUsers) {
          setAssignedUsers(
            data.assignedUsers.map((u: { id: number; name: string }) => ({
              value: u.id.toString(),
              label: u.name,
            }))
          );
        }
        if (data.processCategories && Array.isArray(data.processCategories)) {
          setProcessWF(
            data.processCategories.map((sub: { id_process: number; process: string; company?: string | null }) => ({
              value: sub.id_process.toString(),
              label: sub.company ? `${sub.process} — ${sub.company}` : sub.process,
            }))
          );
        } else {
          console.error(
            'Frontend - fetchCompanies: processCategories data is not an array or missing'
          );
          setProcessWF([]);
        }
        if (data.categories && Array.isArray(data.categories)) {
          const seen = new Set<string>();
          setCategoriesWF(
            data.categories
              .filter((sub: { id_category: number; category: string }) => {
                const key = sub.id_category.toString();
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              })
              .map((sub: { id_category: number; category: string }) => ({
                value: sub.id_category.toString(),
                label: sub.category,
              }))
          );
        } else {
          console.error('Frontend - fetchCompanies: categories data is not an array or missing');
          setCategoriesWF([]);
        }
      } else {
        console.error('Frontend - fetchCompanies failed with status:', response.status);
      }
    } catch (err) {
      console.error('Error fetching companies:', err);
      setError('Unable to load companies. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateWorkFlowWithValidation = async () => {
    {
      /*
    if (!validateForm()) {
        return;
    }
    */
    }
    await handleCreateWorkFlow();
  };

  const handleCreateWorkFlow = async () => {
    try {
      setCreateLoading(true);

      const tasksToSend = tasks.map((task) => ({
        id: task.id,
        task: task.tarea,
        id_user: task.asignado || null,
        cost: task.costo || 0,
        cost_center: task.centroCosto || null,
        closes_request: task.cierraSolicitud,
        id_linked_process: task.esFlujoVinculado ? Number(task.flujoVinculado) || null : null,
      }));

      console.log('asignados tareas ' + tasksToSend);

      console.log('asignado procesos ' + formData.assignedProcess);

      const response = await fetch('/api/requests-general/create-workflow', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id_company: parseInt(formData.company),
          id_category: parseInt(formData.category),
          process: formData.process,
          task: tasksToSend.length > 0 ? tasksToSend : null,
          cost_center_pc: formData.costCenter || null,
          id_user: formData.assignedProcess ? formData.assignedProcess : userId,
          is_external: formData.isExternal,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Error al crear el flujo de trabajo');
      }

      const result = await response.json();

      setFormData({
        company: '',
        category: '',
        usuario: '',
        process: '',
        descripcion: '',
        costCenter: '',
        assignedProcess: '',
        isExternal: false,
      });
      setTasks([]);
      setTaskForm({ tarea: '', asignado: '', costo: '', centroCosto: '', cierraSolicitud: false, esFlujoVinculado: false, flujoVinculado: '' });
      setAssignedCategoryInfo(null);

      fetchWorkFlows();
      setModalOpened(false);
    } catch (err) {
      console.error('Error creating workflow:', err);
      setError(err instanceof Error ? err.message : 'Error al crear el flujo de trabajo');
    } finally {
      setCreateLoading(false);
    }
  };

  const sendRequestEmailNotification = async (
    requestId: number,
    subject: string,
    processId: number
  ): Promise<boolean> => {
    if (!process.env.API_EMAIL) {
      console.error('Error: La variable de entorno API_EMAIL no está configurada');
      return false;
    }

    try {
      const selectedProcess = processes.find((p) => p.value === processId.toString());
      const assignedEmail = selectedProcess;

      if (!assignedEmail) {
        console.log('No email found for assigned user, skipping email notification');
        return true;
      }

      const message = `Nueva Solicitud Asignada #${requestId} - ${subject}`;

      const table: Array<Record<string, string | number | undefined>> = [
        {
          'ID de Solicitud': requestId,
          Asunto: subject,
          'Creado por': userName,
        },
      ];

      const outro = `Este es un mensaje automático del sistema de Solicitudes Generales. Se le ha asignado una nueva solicitud. Si tiene alguna pregunta, por favor contacte al administrador del sistema.`;

      const result = await sendMessage(
        message,
        assignedEmail,
        table,
        outro,
        'https://farmalogica.com.co/imagenes/logos/logo20.png',
        []
      );

      console.log('Notificación por correo de solicitud enviada exitosamente:', result);
      return true;
    } catch (error) {
      console.error('Error al enviar la notificación por correo de solicitud:', error);
      return false;
    }
  };

  // Al elegir un filtro la tabla se actualiza al instante (se filtra en pantalla). Si la categoría
  // o el proceso ya no existen en la empresa/categoría elegida, se limpian.
  const handleFilterChange = (field: string, value: string) => {
    setFilters((prev) => {
      const next = { ...prev, [field]: value };
      const inScope = (wf: WorkFlow) =>
        (!next.company || cleanText(wf.company) === next.company) &&
        (!next.category || cleanText(wf.category) === next.category);
      if (
        field === 'company' &&
        next.category &&
        !workFlows.some(
          (wf) =>
            (!next.company || cleanText(wf.company) === next.company) &&
            cleanText(wf.category) === next.category
        )
      ) {
        next.category = '';
      }
      if (
        (field === 'company' || field === 'category') &&
        next.process &&
        !workFlows.some((wf) => inScope(wf) && cleanText(wf.process) === next.process)
      ) {
        next.process = '';
      }
      return next;
    });
  };

  if (status === 'loading' || loading) {
    return (
      <div className='min-h-screen flex items-center justify-center'>
        <div>Cargando...</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'en borrador':
        return 'gray';
      case 'abierto':
        return 'green';
      case 'por autorizar':
        return 'yellow';
      default:
        return 'red';
    }
  };

  const getActiveColor = (active: number) => {
    switch (active) {
      case 1:
        return 'green';
      default:
        return 'red';
    }
  };

  const getActive = (active: number) => {
    switch (active) {
      case 1:
        return 'Activo';
      default:
        return 'Inactivo';
    }
  };

  const getAssignedName = (id: string | null | undefined) => {
    if (!id) return 'Sin asignar';

    const user = assignedUsers.find(u => u.value === id);
    return user ? user.label : id;
  };

  // Opciones del cascadeo del modal de Tarea Periódica (dedupe de categorías por id).
  const jobCategoryOptions = (() => {
    const seen = new Set<number>();
    return crCategories
      .filter((c) => String(c.id_company) === jobForm.company)
      .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
      .map((c) => ({ value: c.id.toString(), label: c.category }));
  })();

  const jobProcessOptions = crProcessCategories
    .filter((p) => String(p.id_category_request) === jobForm.category)
    .map((p) => ({ value: p.id_process.toString(), label: p.process }));

  const replicateCategoryIds = new Set(
    crCategories
      .filter((c) => String(c.id_company) === replicateForm.company)
      .map((c) => c.id)
  );
  const replicateProcessOptions = crProcessCategories
    .filter((p) => replicateCategoryIds.has(p.id_category_request))
    .map((p) => ({ value: p.id_process.toString(), label: p.process }));

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    { title: 'Flujos de Trabajo', href: '#' },
    { title: 'Proceso', href: '#' },
  ].map((item, index) =>
    item.href !== '#' ? (
      <Link key={index} href={item.href} passHref>
        <Anchor component='span' className='hover:text-blue-600 transition-colors'>
          {item.title}
        </Anchor>
      </Link>
    ) : (
      <span key={index} className='text-[var(--mantine-color-dimmed)]'>
        {item.title}
      </span>
    )
  );

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8'>
        <Card shadow='sm' p='xl' radius='md' withBorder mb='6'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} className='mb-4'>
            {breadcrumbItems}
          </Breadcrumbs>

          <Flex justify='space-between' align='center' mb='4' gap={{ base: 'md', sm: 0 }} wrap={{ base: 'wrap', sm: 'nowrap' }}>
            <div>
              <Title
                order={1}
                className='text-3xl font-bold mb-2 flex items-center gap-3'
              >
                <IconTicket size={32} className='text-blue-600' />
                Flujos de Trabajo Asignados
              </Title>
              <Text size='lg' c='dimmed'>
                Gestión de Flujos de Trabajo asignados a ti
              </Text>
            </div>

            <Group gap='sm'>
              <Button
                onClick={() => setReplicateModalOpened(true)}
                size='lg'
                {...WRAP_LABEL}
                variant='outline'
                leftSection={<IconCopy size={18} />}
              >
                Replicar flujos
              </Button>
              <Button
                onClick={() => setModalOpened(true)}
                size='lg'
                {...WRAP_LABEL}
                leftSection={<IconPlus size={18} />}
                className='bg-blue-600 hover:bg-blue-700'
              >
                Crear Flujo De Trabajo
              </Button>
            </Group>
          </Flex>

          <Grid>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder style={{ backgroundColor: 'var(--mantine-color-blue-light)' }}>
                <Group>
                  <IconTicket size={24} className='text-blue-600' />
                  <div>
                    <Text size='xs' c='blue.6'>
                      Total de Flujos de Trabajo
                    </Text>
                    <Text size='lg' fw={600}>
                      {visibleWorkFlows.length}
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                <Group>
                  <IconProgress size={24} style={{ color: 'var(--mantine-color-dimmed)' }} />
                  <div>
                    <Text size='xs' c='blue.6'>
                      En Borrador
                    </Text>
                    <Text size='lg' fw={600}>
                      {
                        visibleWorkFlows.filter((t) => t.status_process?.toLowerCase() === 'en borrador')
                          .length
                      }
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder style={{ backgroundColor: 'var(--mantine-color-yellow-light)' }}>
                <Group>
                  <IconProgress size={24} className='text-yellow-500' />
                  <div>
                    <Text size='xs' c='blue.6'>
                      Por Autorizar
                    </Text>
                    <Text size='lg' fw={600}>
                      {
                        visibleWorkFlows.filter((t) => t.status_process?.toLowerCase() === 'por autorizar')
                          .length
                      }
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder style={{ backgroundColor: 'var(--mantine-color-green-light)' }}>
                <Group>
                  <IconCheck size={24} className='text-green-600' />
                  <div>
                    <Text size='xs' c='green.6'>
                      Abiertos
                    </Text>
                    <Text size='lg' fw={600}>
                      {
                        visibleWorkFlows.filter((t) => t.status_process?.toLowerCase() === 'abierto')
                          .length
                      }
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
          </Grid>
        </Card>

        {/* Indicador de automejora de procesos (2026-11-09): solo con permiso de flujos y empresas habilitadas. */}
        <IndicadorAutomejora from='admin-workflow' inicialAbierto={false} />

        {error && (
          <Alert
            icon={<IconAlertCircle size={20} />}
            title='Error'
            color='red'
            mb='md'
            className='border-red-200 bg-red-50'
          >
            {error}
          </Alert>
        )}

        <Card shadow='sm' p='lg' radius='md' withBorder mb='6'>
          <Group justify='space-between' mb='md'>
            <Title order={3} className='flex items-center gap-2'>
              <IconFilter size={20} />
              Filtros de Búsqueda
            </Title>
            <ActionIcon
              variant='subtle'
              onClick={() => setFiltersExpanded(!filtersExpanded)}
              aria-label={filtersExpanded ? 'Ocultar filtros' : 'Mostrar filtros'}
            >
              {filtersExpanded ? <IconX size={16} /> : <IconFilter size={16} />}
            </ActionIcon>
          </Group>

          <Collapse in={filtersExpanded}>
            <Box mt='md'>
              <Grid>
                <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                  <Select
                    label='Empresa'
                    placeholder='Todas las empresas'
                    clearable
                    searchable
                    nothingFoundMessage='Sin coincidencias'
                    data={filterCompanyOptions}
                    value={filters.company || null}
                    onChange={(value) => handleFilterChange('company', value || '')}
                    leftSection={<IconBuilding size={16} />}
                    size='md'
                    classNames={{
                      label: 'text-sm font-medium mb-2',
                      input: 'min-h-[44px] text-base',
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                  <Select
                    label='Categoría'
                    placeholder='Todas las categorías'
                    clearable
                    searchable
                    nothingFoundMessage='Sin coincidencias'
                    data={filterCategoryOptions}
                    value={filters.category || null}
                    onChange={(value) => handleFilterChange('category', value || '')}
                    leftSection={<IconBuilding size={16} />}
                    size='md'
                    classNames={{
                      label: 'text-sm font-medium mb-2',
                      input: 'min-h-[44px] text-base',
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                  <Select
                    label='Proceso'
                    placeholder='Todos los procesos'
                    clearable
                    searchable
                    nothingFoundMessage='Sin coincidencias'
                    data={filterProcessOptions}
                    value={filters.process || null}
                    onChange={(value) => handleFilterChange('process', value || '')}
                    leftSection={<IconBuilding size={16} />}
                    size='md'
                    classNames={{
                      label: 'text-sm font-medium mb-2',
                      input: 'min-h-[44px] text-base',
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                  <Select
                    label='Vigencia'
                    placeholder='Activo / Inactivo'
                    clearable
                    data={[
                      { value: '1', label: 'Activo' },
                      { value: '0', label: 'Inactivo' },
                    ]}
                    value={filters.active || null}
                    onChange={(value) => handleFilterChange('active', value || '')}
                    leftSection={<IconFlag size={16} />}
                    size='md'
                    classNames={{
                      label: 'text-sm font-medium mb-2',
                      input: 'min-h-[44px] text-base',
                    }}
                  />
                </Grid.Col>
              </Grid>

              <Group justify='flex-end' mt='md'>
                <Button
                  variant='outline'
                  onClick={() => {
                    const clearedFilters = {
                      status: '',
                      company: '',
                      category: '',
                      process: '',
                      active: '',
                    };
                    setFilters(clearedFilters);
                    setSearchInput('');
                    if (userId) {
                      fetchWorkFlowsWithUserId(userId, clearedFilters, true);
                    }
                  }}
                  leftSection={<IconX size={16} />}
                >
                  Limpiar Filtros
                </Button>
                {/* Los filtros se aplican al instante; esto solo vuelve a traer la lista. */}
                <Button onClick={fetchWorkFlows} leftSection={<IconRefresh size={16} />}>
                  Actualizar lista
                </Button>
              </Group>
            </Box>
          </Collapse>
        </Card>

        <Card shadow='sm' radius='md' withBorder className='overflow-hidden'>
          <LoadingOverlay visible={loading} />

          <Group justify='space-between' align='center' mb='xs' wrap='wrap'>
            <Title order={3} className='flex items-center gap-2'>
              <IconTicket size={20} />
              Lista de Flujos de Trabajo Asignados
            </Title>
            <AutoRefreshNote refreshing={refreshing} lastUpdated={lastUpdated} />
          </Group>

          <Box mb='md'>
            <IosSearchField
              value={searchInput}
              onChange={setSearchInput}
              placeholder='Buscar empresa, categoría, proceso, asignado o ID'
              ariaLabel='Buscar flujos'
              meta={
                searchInput.trim()
                  ? `${visibleWorkFlows.length} de ${filteredBySelects.length} flujo(s)`
                  : 'Una o varias palabras; no importan tildes ni mayúsculas'
              }
            />
          </Box>

          <div className='overflow-x-auto'>
            <Table striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>ID</Table.Th>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th>Categoria</Table.Th>
                  <Table.Th>Proceso</Table.Th>
                  <Table.Th>ANS</Table.Th>
                  <Table.Th>Asignado Proceso</Table.Th>
                  <Table.Th>Activo</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visibleWorkFlows.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={8} className='text-center py-12 text-[var(--mantine-color-dimmed)]'>
                      <div className='flex flex-col items-center gap-3'>
                        <IconTicket size={48} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        <Text size='lg' fw={500}>
                          No se encontraron flujos de trabajo asignados
                        </Text>
                        <Text size='sm' c='dimmed'>
                          {workFlows.length > 0
                            ? `Ningún flujo coincide con “${searchInput.trim()}”`
                            : 'No tienes flujos de trabajo asignados actualmente'}
                        </Text>
                      </div>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  visibleWorkFlows.map((workflow, rowIndex) => (
                    <Table.Tr
                      // El mismo flujo llega en varias filas (una por empresa y asignado): con
                      // key={id} repetida React dejaba filas viejas al filtrar.
                      key={`${workflow.id}-${workflow.company}-${workflow.assigned_process_category}-${rowIndex}`}
                      className='cursor-pointer transition-colors'
                      onClick={() => {
                        sessionStorage.setItem('selectedRequest', JSON.stringify(workflow));
                        window.open(
                          `/process/request-general/view-workflows?id=${workflow.id}&from=admin-workflow`
                        );
                      }}
                    >
                      <Table.Td>
                        <Text size='xs' color='blue' className='max-w-xs truncate' lineClamp={2}>
                          {workflow.id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {/* Same company logo as the request tables. */}
                        <CompanyLogo name={workflow.company} />
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' className='max-w-xs truncate'>
                          {workflow.category}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' c='dimmed'>
                          {workflow.process}
                        </Text>
                      </Table.Td>
                      <Table.Td style={{ whiteSpace: 'nowrap' }} data-testid='workflow-sla'>
                        {workflow.sla_value ? (
                          <Stack gap={0}>
                            <Text size='sm'>{formatSla({ value: workflow.sla_value, unit: workflow.sla_unit })}</Text>
                            {workflow.sla_source === 'manual' || workflow.sla_source === 'baseline' ? (
                              <Text size='xs' c='dimmed'>
                                {workflow.sla_source === 'manual' ? 'Manual' : 'Automático'}
                              </Text>
                            ) : null}
                          </Stack>
                        ) : (
                          <Text size='sm' c='dimmed'>
                            Sin ANS
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {workflow.assigned_process_category ? (
                          <PersonLine name={workflow.assigned_process_category} image={workflow.assigned_image} />
                        ) : null}
                      </Table.Td>
                      <Table.Td>
                        <Badge color={getActiveColor(workflow.active)} variant='light' size='sm'>
                          {getActive(workflow.active)}
                        </Badge>
                      </Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </div>
        </Card>

        {/* ── Tareas Periódicas: jobs del scheduler central que generan solicitudes ── */}
        <Card shadow='sm' p='lg' radius='md' withBorder mt='xl' className='overflow-hidden'>
          <LoadingOverlay visible={jobsLoading} />

          <Group justify='space-between' mb='md'>
            <div>
              <Title order={3} className='flex items-center gap-2'>
                <IconClock size={20} />
                Tareas Periódicas
              </Title>
              <Text size='sm' c='dimmed'>
                Solicitudes generadas automáticamente según una frecuencia (servicio de
                tareas automáticas).
              </Text>
            </div>
            <Group gap='sm'>
              <Button
                variant='outline'
                leftSection={<IconPlayerPlay size={16} />}
                loading={runNowLoading}
                onClick={handleRunSchedulerNow}
              >
                Ejecutar ahora
              </Button>
              <Button
                leftSection={<IconPlus size={16} />}
                className='bg-blue-600 hover:bg-blue-700'
                onClick={() => {
                  resetJobForm();
                  setJobModalOpened(true);
                }}
              >
                Crear Tarea Periódica
              </Button>
            </Group>
          </Group>

          {runSummary && (
            <Alert color='blue' mb='md' icon={<IconAlertCircle size={18} />}>
              {runSummary}
            </Alert>
          )}

          <div className='overflow-x-auto'>
            <Table striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Asunto</Table.Th>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th>Proceso</Table.Th>
                  <Table.Th>Programación</Table.Th>
                  <Table.Th>Próxima</Table.Th>
                  <Table.Th>Última</Table.Th>
                  <Table.Th>Activa</Table.Th>
                  <Table.Th>Acciones</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {periodicJobs.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={8} className='text-center py-8 text-[var(--mantine-color-dimmed)]'>
                      <Text size='sm' c='dimmed'>
                        No hay tareas periódicas configuradas
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  periodicJobs.map((job) => {
                    const payload = parseJobPayload(job.payload);
                    return (
                      <Table.Tr key={job.id}>
                        <Table.Td>
                          <Text size='sm' fw={500}>
                            {job.name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size='sm'>{jobCompanyLabel(payload.company)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size='sm'>{jobProcessLabel(payload.process)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size='sm'>{jobScheduleLabel(job)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size='sm'>{formatJobDate(job.next_run_date)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={6}>
                            <Text size='sm'>{formatJobDate(job.last_run_date)}</Text>
                            {job.last_status && (
                              <Badge
                                color={job.last_status === 'ok' ? 'green' : 'red'}
                                variant='light'
                                size='sm'
                              >
                                {job.last_status === 'ok' ? 'OK' : 'Error'}
                              </Badge>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Switch
                            checked={Boolean(job.active)}
                            onChange={(e) => handleToggleJobActive(job, e.currentTarget.checked)}
                            size='sm'
                          />
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4}>
                            <ActionIcon
                              variant='subtle'
                              color='blue'
                              onClick={() => openEditJob(job)}
                              title='Editar'
                            >
                              <IconEdit size={16} />
                            </ActionIcon>
                            <ActionIcon
                              variant='subtle'
                              color='red'
                              onClick={() => handleDeleteJob(job)}
                              title='Eliminar'
                            >
                              <IconTrash size={16} />
                            </ActionIcon>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })
                )}
              </Table.Tbody>
            </Table>
          </div>
        </Card>

        {/* Modal Crear / Editar Tarea Periódica */}
        <Modal
          opened={jobModalOpened}
          onClose={() => {
            setJobModalOpened(false);
            resetJobForm();
          }}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconClock size={20} className='text-blue-600' />
              </div>
              <div>
                <Text size='lg' fw={600}>
                  {editingJobId ? 'Editar Tarea Periódica' : 'Crear Tarea Periódica'}
                </Text>
                <Text size='xs' c='dimmed'>
                  La solicitud se generará automáticamente según la frecuencia
                </Text>
              </div>
            </Group>
          }
          size='lg'
          radius='lg'
          centered
        >
          <Stack gap='md'>
            {jobError && (
              <Alert color='red' icon={<IconAlertCircle size={18} />}>
                {jobError}
              </Alert>
            )}

            <Grid>
              <Grid.Col span={{ base: 12, md: 4 }}>
                <Select
                  label='Empresa'
                  placeholder='Seleccione'
                  data={companies}
                  value={jobForm.company}
                  onChange={(value) =>
                    setJobForm({ ...jobForm, company: value || '', category: '', process: '' })
                  }
                  required
                  searchable
                  leftSection={<IconBuilding size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, md: 4 }}>
                <Select
                  label='Categoría'
                  placeholder={!jobForm.company ? 'Primero la empresa' : 'Seleccione'}
                  data={jobCategoryOptions}
                  value={jobForm.category}
                  onChange={(value) =>
                    setJobForm({ ...jobForm, category: value || '', process: '' })
                  }
                  required
                  searchable
                  disabled={!jobForm.company}
                  leftSection={<IconTag size={16} />}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, md: 4 }}>
                <Select
                  label='Proceso'
                  placeholder={!jobForm.category ? 'Primero la categoría' : 'Seleccione'}
                  data={jobProcessOptions}
                  value={jobForm.process}
                  onChange={(value) => setJobForm({ ...jobForm, process: value || '' })}
                  required
                  searchable
                  disabled={!jobForm.category}
                  leftSection={<IconProgress size={16} />}
                />
              </Grid.Col>
            </Grid>

            <TextInput
              label='Asunto de la solicitud'
              placeholder='Ej: Conciliación mensual de pagos'
              value={jobForm.subject}
              onChange={(e) => setJobForm({ ...jobForm, subject: e.target.value })}
              required
            />

            <Textarea
              label='Descripción'
              placeholder='Descripción de la solicitud generada'
              value={jobForm.descripcion}
              onChange={(e) => setJobForm({ ...jobForm, descripcion: e.target.value })}
              minRows={3}
              required
            />

            <Grid>
              <Grid.Col span={{ base: 12, md: 4 }}>
                <Select
                  label='Frecuencia'
                  data={SCHEDULE_PRESETS}
                  value={jobForm.preset}
                  onChange={(value) => setJobForm({ ...jobForm, preset: value || 'daily' })}
                  required
                  allowDeselect={false}
                />
              </Grid.Col>
              {jobForm.preset === CUSTOM_CRON_KEY ? (
                <Grid.Col span={{ base: 12, md: 8 }}>
                  <TextInput
                    label='Expresión cron'
                    placeholder='min hora díaMes mes díaSemana (ej: 0 6 * * 1)'
                    value={jobForm.customCron}
                    onChange={(e) => setJobForm({ ...jobForm, customCron: e.target.value })}
                    required
                  />
                </Grid.Col>
              ) : (
                <>
                  <Grid.Col span={{ base: 6, md: 4 }}>
                    <TextInput
                      type='date'
                      label='Fecha de inicio'
                      value={jobForm.startDate}
                      onChange={(e) => setJobForm({ ...jobForm, startDate: e.target.value })}
                      required
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 6, md: 4 }}>
                    <TextInput
                      type='time'
                      label='Hora'
                      value={jobForm.time}
                      onChange={(e) => setJobForm({ ...jobForm, time: e.target.value })}
                      required
                    />
                  </Grid.Col>
                </>
              )}
            </Grid>

            {jobForm.preset !== CUSTOM_CRON_KEY && jobForm.preset !== 'daily' && (
              <Text size='xs' c='dimmed'>
                {DAY_CLAMP_HINT}
              </Text>
            )}

            <Switch
              label='Activa'
              checked={jobForm.active}
              onChange={(e) => setJobForm({ ...jobForm, active: e.currentTarget.checked })}
            />

            <Group justify='flex-end' gap='sm' mt='sm'>
              <Button
                variant='outline'
                onClick={() => {
                  setJobModalOpened(false);
                  resetJobForm();
                }}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSaveJob}
                loading={jobSaving}
                className='bg-blue-600 hover:bg-blue-700'
              >
                {editingJobId ? 'Guardar Cambios' : 'Crear Tarea Periódica'}
              </Button>
            </Group>
          </Stack>
        </Modal>

        <Modal
          opened={modalOpened}
          onClose={() => {
            setModalOpened(false);
            setCurrentStep(1);
            setFormErrors({});
            setTasks([]);
            setTaskForm({ tarea: '', asignado: '', costo: '', centroCosto: '', cierraSolicitud: false, esFlujoVinculado: false, flujoVinculado: '' });
            setFormData({
              company: '',
              category: '',
              usuario: '',
              process: '',
              descripcion: '',
              costCenter: '',
              assignedProcess: '',
              isExternal: false,
            });
          }}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconPlus size={20} className='text-blue-600' />
              </div>
              <div>
                <Text size='lg' fw={600}>
                  Crear Flujo de Trabajo
                </Text>
                <Text size='xs' c='dimmed'>
                  Complete los campos obligatorios marcados con *
                </Text>
              </div>
            </Group>
          }
          size='70%'
          radius='lg'
          overlayProps={{ blur: 4 }}
          centered
          classNames={{
            header: 'border-b border-gray-100 pb-4',
            body: 'pt-4',
          }}
        >
          <LoadingOverlay visible={createLoading || formDataLoading} />

          {formDataError && (
            <Alert
              icon={<IconAlertCircle size={20} />}
              title='Error'
              color='red'
              mb='md'
              className='border-red-200 bg-red-50'
            >
              {formDataError}
            </Alert>
          )}

          {/* Stepper */}
          <div className='flex items-center justify-between mb-6 px-4 pt-4'>
            {[1, 2, 3].map((step) => (
              <div key={step} className='flex items-center flex-1'>
                <div className='flex items-center gap-3'>
                  <div
                    className={`flex items-center justify-center w-10 h-10 rounded-full border-2 font-semibold transition-all duration-200 ${
                      currentStep === step
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : currentStep > step
                        ? 'bg-green-500 border-green-500 text-white'
                        : 'bg-[var(--mantine-color-body)] border-[var(--mantine-color-default-border)] text-[var(--mantine-color-dimmed)]'
                    }`}
                  >
                    {currentStep > step ? <IconCheck size={18} /> : step}
                  </div>
                  <div className='flex flex-col'>
                    <Text
                      size='sm'
                      fw={600}
                      className={
                        currentStep === step
                          ? 'text-blue-600'
                          : currentStep > step
                          ? 'text-green-600'
                          : 'text-[var(--mantine-color-dimmed)]'
                      }
                    >
                      {step === 1
                        ? 'Información General'
                        : step === 2
                        ? 'Categoría y Proceso'
                        : 'Tareas'}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      {step === 1 ? 'Paso 1 de 3' : step === 2 ? 'Paso 2 de 3' : 'Paso 3 de 3'}
                    </Text>
                  </div>
                </div>
                {step < 3 && (
                  <div
                    className={`flex-1 h-0.5 mx-4 transition-colors duration-200 ${
                      currentStep > step ? 'bg-green-500' : 'bg-[var(--mantine-color-default-border)]'
                    }`}
                  />
                )}
              </div>
            ))}
          </div>

          <ScrollArea.Autosize mah='calc(100vh - 400px)'>
            {/* Paso 1: Información General */}
            {currentStep === 1 && (
              <div className='space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300'>
                <div
                  className='rounded-lg border p-6'
                  style={{
                    backgroundColor: 'var(--mantine-color-body)',
                    borderColor: 'var(--mantine-color-default-border)',
                  }}
                >
                  <div className='mb-4'>
                    <Group gap='sm' mb={3}>
                      <div className='flex items-center justify-center w-8 h-8 rounded-md bg-blue-50'>
                        <IconFileDescription size={16} className='text-blue-600' />
                      </div>
                      <Text fw={600} size='md'>
                        Paso 1: Información General
                      </Text>
                    </Group>
                    <Text size='sm' c='dimmed'>
                      Seleccione la empresa solicitante para comenzar el flujo de trabajo.
                    </Text>
                  </div>

                  <Grid>
                    <Grid.Col span={{ base: 12, md: 8 }}>
                      <Select
                        label='Empresa Solicitante'
                        placeholder='Seleccione la empresa'
                        data={companies}
                        value={formData.company}
                        onChange={handleCompanyChange}
                        error={formErrors.company}
                        required
                        leftSection={<IconBuilding size={16} />}
                        disabled={formDataLoading}
                        size='lg'
                        classNames={{
                          label: 'text-sm font-medium mb-2',
                          input: 'min-h-[48px] text-base',
                        }}
                      />
                    </Grid.Col>
                  </Grid>
                </div>
              </div>
            )}

            {/* Paso 2: Categoría y Proceso */}
            {currentStep === 2 && (
              <div className='space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300'>
                <div
                  className='rounded-lg border p-6 space-y-6'
                  style={{
                    backgroundColor: 'var(--mantine-color-body)',
                    borderColor: 'var(--mantine-color-default-border)',
                  }}
                >
                  <div className='mb-2'>
                    <Group gap='sm' mb={3}>
                      <div className='flex items-center justify-center w-8 h-8 rounded-md bg-blue-50'>
                        <IconTag size={16} className='text-blue-600' />
                      </div>
                      <Text fw={600} size='md'>
                        Paso 2: Categoría y Proceso
                      </Text>
                    </Group>
                    <Text size='sm' c='dimmed'>
                      Configure la categoría, proceso y asignados para este flujo de trabajo.
                    </Text>
                  </div>

                  <Grid>
                    <Grid.Col span={{ base: 12, md: 6 }}>
                      <div className='flex gap-3'>
                        <div className='flex-1'>
                          <Select
                            label='Categoría'
                            placeholder={
                              !formData.company
                                ? 'Primero seleccione una empresa'
                                : 'Seleccione la categoría'
                            }
                            data={categoriesWF}
                            value={formData.category}
                            onChange={handleCategoryChange}
                            error={formErrors.category}
                            required
                            leftSection={<IconTag size={16} />}
                            disabled={!formData.company || formDataLoading}
                            size='lg'
                            classNames={{
                              label: 'text-sm font-medium mb-2',
                              input: 'min-h-[48px] text-base',
                            }}
                          />
                        </div>
                        <Tooltip label='Crear nueva categoría' position='top'>
                          <ActionIcon
                            variant='filled'
                            color='blue'
                            size={48}
                            mt={26}
                            onClick={() => setCategoryModalOpened(true)}
                            disabled={!formData.company}
                            className='cursor-pointer hover:bg-blue-700 transition-colors duration-200'
                          >
                            <IconPlus size={20} />
                          </ActionIcon>
                        </Tooltip>
                      </div>
                    </Grid.Col>

                    {/* <Grid.Col span={{ base: 12, md: 6 }}>
                      <TextInput
                        label='Asignado Categoría'
                        placeholder='Se asignará automáticamente'
                        value={assignedCategoryInfo?.name || ''}
                        readOnly
                        leftSection={<IconUserCheck size={16} />}
                        disabled
                        size='lg'
                        classNames={{
                          label: 'text-sm font-medium mb-2',
                          input: 'min-h-[48px] bg-gray-50 text-gray-600 text-base',
                        }}
                      />
                    </Grid.Col> */}
                  </Grid>

                  <Divider label='Información del Proceso' labelPosition='left' />

                  <Grid>
                    <Grid.Col span={{ base: 12, md: 4 }}>
                      <TextInput
                        label='Proceso'
                        placeholder={
                          !formData.category
                            ? 'Primero seleccione una categoría'
                            : 'Escriba el nombre del proceso'
                        }
                        value={formData.process}
                        onChange={(e) => setFormData({ ...formData, process: e.target.value })}
                        error={formErrors.process}
                        required
                        disabled={!formData.category || formDataLoading}
                        size='lg'
                        classNames={{
                          label: 'text-sm font-medium mb-2',
                          input: 'min-h-[48px] text-base',
                        }}
                      />
                    </Grid.Col>

                    <Grid.Col span={{ base: 12, md: 4 }}>
                      <Select
                        label='Encargado del Proceso '
                        placeholder='Seleccione el asignado'
                        data={assignedUsers}
                        value={formData.assignedProcess}
                        onChange={(value) =>
                          setFormData({ ...formData, assignedProcess: value || '' })
                        }
                        error={formErrors.assignedProcess}
                        leftSection={<IconUserCheck size={16} />}
                        searchable
                        clearable
                        disabled={!formData.process || formDataLoading}
                        size='lg'
                        classNames={{
                          label: 'text-sm font-medium mb-2',
                          input: 'min-h-[48px] text-base',
                        }}
                      />
                    </Grid.Col>

                    <Grid.Col span={{ base: 12, md: 4 }}>
                      <Select
                        label='Centro de Costo'
                        placeholder='Seleccione el centro de costo'
                        data={[
                          { value: 'Abastecimiento y Comex', label: 'Abastecimiento y Comex' },
                          { value: 'Asuntos Regulatorios', label: 'Asuntos Regulatorios' },
                          { value: 'Diseño Grafico', label: 'Diseño Grafico' },
                          { value: 'Oficial de Cumplimiento', label: 'Oficial de Cumplimiento' },
                          { value: 'Operaciones y Finanzas', label: 'Operaciones y Finanzas' },
                          { value: 'Planeación', label: 'Planeación' },
                          { value: 'Dirección General', label: 'Dirección General' },
                          { value: 'Proyectos', label: 'Proyectos' },
                          { value: 'SST', label: 'SST' },
                          { value: 'Talento Humano', label: 'Talento Humano' },
                          { value: 'Tecnica', label: 'Tecnica' },
                          { value: 'Tecnología', label: 'Tecnología' }
                        ]}
                        value={formData.costCenter}
                        onChange={(value) => setFormData({ ...formData, costCenter: value || '' })}
                        error={formErrors.costCenter}
                        leftSection={<IconBuilding size={16} />}
                        disabled={formDataLoading}
                        size='lg'
                        classNames={{
                          label: 'text-sm font-medium mb-2',
                          input: 'min-h-[48px] text-base',
                        }}
                      />
                    </Grid.Col>

                    {/* Formulario externo: expone este flujo en una página pública SIN login. */}
                    <Grid.Col span={{ base: 12 }}>
                      <Checkbox
                        label='Formulario externo (acceso sin login)'
                        description='Expone el formulario de este flujo en una página pública, con solo los campos parametrizados, para enviar la solicitud sin iniciar sesión.'
                        checked={formData.isExternal}
                        onChange={(e) =>
                          setFormData({ ...formData, isExternal: e.currentTarget.checked })
                        }
                        disabled={formDataLoading}
                      />
                      {formData.isExternal && (
                        <Text size='sm' c='dimmed' mt='xs'>
                          La URL pública del formulario será{' '}
                          <Text span fw={600}>
                            /formulario-externo/&lt;id&gt;
                          </Text>{' '}
                          y estará disponible al guardar el flujo.
                        </Text>
                      )}
                    </Grid.Col>
                  </Grid>
                </div>
              </div>
            )}

            {/* Paso 3: Tareas */}
            {currentStep === 3 && (
              <div className='space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300'>
                <div
                  className='rounded-lg border p-6 space-y-6'
                  style={{
                    backgroundColor: 'var(--mantine-color-body)',
                    borderColor: 'var(--mantine-color-default-border)',
                  }}
                >
                  <div className='flex items-center justify-between mb-2'>
                    <div>
                      <Group gap='sm' mb={3}>
                        <div className='flex items-center justify-center w-8 h-8 rounded-md bg-blue-50'>
                          <IconListCheck size={16} className='text-blue-600' />
                        </div>
                        <Text fw={600} size='md'>
                          Paso 3: Tareas
                        </Text>
                      </Group>
                      <Text size='sm' c='dimmed'>
                        Agregue las tareas que componen este flujo de trabajo (opcional).
                      </Text>
                    </div>
                    {tasks.length > 0 && (
                      <div className='flex items-center gap-3'>
                        <Badge color='blue' variant='light' size='lg' radius='sm'>
                          {tasks.length} {tasks.length === 1 ? 'tarea' : 'tareas'}
                        </Badge>
                      </div>
                    )}
                  </div>

                  {/* Formulario para agregar tarea - Mejorado */}
                  <div key={taskFormKey} className='rounded-lg p-6' style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                    <Text fw={600} size='sm' mb={4} c='dimmed'>
                      Agregar Nueva Tarea
                    </Text>
                    <Grid>
                      <Grid.Col span={{ base: 12, md: 4 }}>
                        <TextInput
                          label='Tarea *'
                          placeholder='Nombre de la tarea'
                          value={taskForm.tarea}
                          onChange={(e) => setTaskForm({ ...taskForm, tarea: e.target.value })}
                          size='lg'
                          classNames={{
                            label: 'text-sm font-medium mb-2',
                            input: 'min-h-[48px] text-base',
                          }}
                        />
                      </Grid.Col>

                      <Grid.Col span={{ base: 12, md: 3 }}>
                        <Select
                          label='Asignado'
                          placeholder='Seleccione asignado'
                          data={assignedUsers}
                          value={taskForm.asignado}
                          onChange={(value) => setTaskForm({ ...taskForm, asignado: value || '' })}
                          leftSection={<IconUser size={16} />}
                          searchable
                          clearable
                          size='lg'
                          classNames={{
                            label: 'text-sm font-medium mb-2',
                            input: 'min-h-[48px] text-base',
                          }}
                        />
                      </Grid.Col>

                      <Grid.Col span={{ base: 12, md: 2 }}>
                        <NumberInput
                          label='Costo'
                          placeholder='Sin puntos o comas'
                          value={taskForm.costo ? parseFloat(taskForm.costo) : undefined}
                          onChange={(value) =>
                            setTaskForm({ ...taskForm, costo: value?.toString() || '' })
                          }
                          min={0}
                          decimalScale={2}
                          thousandSeparator="."
                          decimalSeparator=","
                          hideControls
                          size='lg'
                          classNames={{
                            label: 'text-sm font-medium mb-2',
                            input: 'min-h-[48px] text-base',
                          }}
                        />
                      </Grid.Col>

                      <Grid.Col span={{ base: 12, md: 2 }}>
                        <Select
                          label='Centro de Costo'
                          placeholder='Seleccione'
                          data={[
                            { value: 'Abastecimiento y Comex', label: 'Abastecimiento y Comex' },
                            { value: 'Asuntos Regulatorios', label: 'Asuntos Regulatorios' },
                            { value: 'Diseño Grafico', label: 'Diseño Grafico' },
                            { value: 'Oficial de Cumplimiento', label: 'Oficial de Cumplimiento' },
                            { value: 'Operaciones y Finanzas', label: 'Operaciones y Finanzas' },
                            { value: 'Planeación', label: 'Planeación' },
                            { value: 'Dirección General', label: 'Dirección General' },
                            { value: 'Proyectos', label: 'Proyectos' },
                            { value: 'SST', label: 'SST' },
                            { value: 'Talento Humano', label: 'Talento Humano' },
                            { value: 'Tecnica', label: 'Tecnica' },
                            { value: 'Tecnología', label: 'Tecnología' }
                          ]}
                          value={taskForm.centroCosto}
                          onChange={(value) =>
                            setTaskForm({ ...taskForm, centroCosto: value || '' })
                          }
                          size='lg'
                          classNames={{
                            label: 'text-sm font-medium mb-2',
                            input: 'min-h-[48px] text-base',
                          }}
                        />
                      </Grid.Col>

                      <Grid.Col span={{ base: 12, md: 1 }}>
                        <Button
                          onClick={addTask}
                          leftSection={<IconPlus size={18} />}
                          variant='filled'
                          color='blue'
                          fullWidth
                          h={48}
                          mt={26}
                          disabled={
                            !taskForm.tarea.trim() ||
                            (taskForm.esFlujoVinculado && (!taskForm.flujoVinculado || !taskForm.asignado))
                          }
                          className='cursor-pointer hover:bg-blue-700 transition-colors duration-200'
                          size='lg'
                        >
                          Agregar
                        </Button>
                      </Grid.Col>

                      <Grid.Col span={12}>
                        <Checkbox
                          label='Al resolver esta tarea, cerrar la solicitud'
                          checked={taskForm.cierraSolicitud}
                          onChange={(e) =>
                            setTaskForm({ ...taskForm, cierraSolicitud: e.currentTarget.checked })
                          }
                        />
                        <Checkbox
                          mt='sm'
                          label='Lanza otro flujo (el asignado crea una solicitud de ese flujo y esta tarea se cierra cuando esa solicitud se cierre)'
                          checked={taskForm.esFlujoVinculado}
                          onChange={(e) =>
                            setTaskForm({
                              ...taskForm,
                              esFlujoVinculado: e.currentTarget.checked,
                              flujoVinculado: e.currentTarget.checked ? taskForm.flujoVinculado : '',
                            })
                          }
                        />
                        {taskForm.esFlujoVinculado && (
                          <Select
                            mt='sm'
                            label='Flujo a lanzar'
                            placeholder='Busque el proceso o la empresa'
                            data={processesWF}
                            value={taskForm.flujoVinculado}
                            onChange={(value) =>
                              setTaskForm({ ...taskForm, flujoVinculado: value || '' })
                            }
                            searchable
                            withAsterisk
                            error={
                              !taskForm.flujoVinculado
                                ? 'Selecciona el flujo a lanzar'
                                : !taskForm.asignado
                                  ? 'La tarea vinculada requiere un asignado'
                                  : undefined
                            }
                          />
                        )}
                      </Grid.Col>
                    </Grid>
                  </div>

                  {/* Tabla de tareas agregadas - Mejorada */}
                  {tasks.length > 0 && (
                    <div
                      className='border rounded-lg overflow-hidden'
                      style={{ borderColor: 'var(--mantine-color-default-border)' }}
                    >
                      <Table highlightOnHover className='w-full'>
                        <Table.Thead style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                          <Table.Tr>
                            <Table.Th className='py-4 px-5 text-sm font-semibold uppercase tracking-wider'>
                              Tarea
                            </Table.Th>
                            <Table.Th className='py-4 px-5 text-sm font-semibold uppercase tracking-wider'>
                              Asignado
                            </Table.Th>
                            <Table.Th className='py-4 px-5 text-sm font-semibold uppercase tracking-wider'>
                              Costo
                            </Table.Th>
                            <Table.Th className='py-4 px-5 text-sm font-semibold uppercase tracking-wider'>
                              Centro de Costo
                            </Table.Th>
                            <Table.Th className='py-4 px-5 text-sm font-semibold uppercase tracking-wider text-center'>
                              Cierra solicitud
                            </Table.Th>
                            <Table.Th
                              className='py-4 px-5 text-sm font-semibold uppercase tracking-wider text-center'
                              style={{ width: 100 }}
                            >
                              Acciones
                            </Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {tasks.map((task) => (
                            <Table.Tr
                              key={task.id}
                              className='hover:bg-blue-50/50 transition-colors duration-150'
                            >
                              <Table.Td className='py-4 px-5'>
                                <Text size='base' fw={500}>
                                  {task.tarea}
                                </Text>
                                {task.esFlujoVinculado && (
                                  <Badge
                                    mt={4}
                                    color='grape'
                                    variant='light'
                                    size='sm'
                                    styles={{ root: { textTransform: 'none' } }}
                                  >
                                    Flujo: {processesWF.find((o) => o.value === task.flujoVinculado)?.label || 'Vinculado'}
                                  </Badge>
                                )}
                              </Table.Td>
                              <Table.Td className='py-4 px-5'>
                                <Group gap={4}>
                                  <IconUser size={16} style={{ color: 'var(--mantine-color-dimmed)' }} />
                                  <Text size='base' c='dimmed'>
                                    {getAssignedName(task.asignado)}
                                  </Text>
                                </Group>
                              </Table.Td>
                              <Table.Td className='py-4 px-5'>
                                <Text size='base' fw={600} className='text-green-700'>
                                  {task.costo
                                    ? `$${task.costo.toLocaleString('es-CO', {
                                        minimumFractionDigits: 2,
                                      })}`
                                    : '$0.00'}
                                </Text>
                              </Table.Td>
                              <Table.Td className='py-4 px-5'>
                                <Text size='base' c='dimmed'>
                                  {task.centroCosto || '-'}
                                </Text>
                              </Table.Td>
                              <Table.Td className='py-4 px-5 text-center'>
                                {task.cierraSolicitud ? (
                                  <Badge color='red' variant='light' size='sm'>
                                    Sí
                                  </Badge>
                                ) : (
                                  <Text size='sm' c='dimmed'>—</Text>
                                )}
                              </Table.Td>
                              <Table.Td className='py-4 px-5 text-center'>
                                <ActionIcon
                                  color='red'
                                  variant='subtle'
                                  size={40}
                                  onClick={() => removeTask(task.id)}
                                  title='Eliminar tarea'
                                  className='cursor-pointer hover:bg-red-50 transition-colors duration-150'
                                >
                                  <IconTrash size={18} />
                                </ActionIcon>
                              </Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </div>
                  )}

                  {tasks.length === 0 && (
                    <div className='text-center py-12 border-2 border-dashed rounded-lg' style={{ borderColor: 'var(--mantine-color-default-border)' }}>
                      <div className='flex flex-col items-center gap-4'>
                        <div className='flex items-center justify-center w-16 h-16 rounded-full' style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                          <IconList size={32} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        </div>
                        <div>
                          <Text size='md' fw={600} c='dimmed'>
                            No hay tareas agregadas
                          </Text>
                          <Text size='sm' c='dimmed' mt={2}>
                            Las tareas son opcionales. Puede agregar tareas o continuar sin ellas.
                          </Text>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </ScrollArea.Autosize>

          {/* Botones de acción */}
          <div className='flex items-center justify-between pt-4 mt-4 border-t border-gray-100'>
            <Button
              variant='outline'
              onClick={() => {
                if (currentStep > 1) {
                  setCurrentStep(currentStep - 1);
                } else {
                  setModalOpened(false);
                  setCurrentStep(1);
                  setFormErrors({});
                  setTasks([]);
                  setTaskForm({ tarea: '', asignado: '', costo: '', centroCosto: '', cierraSolicitud: false, esFlujoVinculado: false, flujoVinculado: '' });
                }
              }}
              size='md'
              className='cursor-pointer transition-colors duration-200'
            >
              {currentStep === 1 ? 'Cancelar' : 'Anterior'}
            </Button>

            <div className='flex items-center gap-3'>
              {currentStep < 3 && (
                <Button
                  onClick={() => {
                    if (currentStep === 1 && !formData.company) {
                      setFormErrors({ company: 'Este campo es obligatorio' });
                      return;
                    }
                    if (
                      currentStep === 2 &&
                      (!formData.category ||
                        !formData.process ||
                        !formData.assignedProcess ||
                        !formData.costCenter)
                    ) {
                      setFormErrors({
                        category: !formData.category ? 'Este campo es obligatorio' : '',
                        process: !formData.process ? 'Este campo es obligatorio' : '',
                        assignedProcess: !formData.assignedProcess
                          ? 'Este campo es obligatorio'
                          : '',
                        costCenter: !formData.costCenter ? 'Este campo es obligatorio' : '',
                      });
                      return;
                    }
                    setCurrentStep(currentStep + 1);
                    setFormErrors({});
                  }}
                  size='md'
                  rightSection={<IconChevronRight size={16} />}
                  className='bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors duration-200'
                >
                  Siguiente
                </Button>
              )}

              {currentStep === 3 && (
                <Button
                  onClick={handleCreateWorkFlowWithValidation}
                  loading={createLoading}
                  size='md'
                  leftSection={<IconPlus size={16} />}
                  className='bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors duration-200'
                >
                  Crear Flujo de Trabajo
                </Button>
              )}
            </div>
          </div>
        </Modal>

        {/* Modal de Crear Categoría */}
        <Modal
          opened={categoryModalOpened}
          onClose={() => {
            setCategoryModalOpened(false);
            setNewCategoryName('');
            setNewCategoryAssigned('');
          }}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconTag size={20} className='text-blue-600' />
              </div>
              <div>
                <Text fw={600} size='lg'>
                  Crear Nueva Categoría
                </Text>
                <Text size='xs' c='dimmed'>
                  Complete los campos obligatorios
                </Text>
              </div>
            </Group>
          }
          size='sm'
          radius='lg'
          centered
          classNames={{
            header: 'border-b border-gray-100 pb-4',
            body: 'pt-4',
          }}
        >
          <Stack gap='lg'>
            <div className='space-y-4'>
              <TextInput
                label='Nombre de la Categoría'
                placeholder='Ingrese el nombre de la categoría'
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                required
                leftSection={<IconTag size={16} />}
                size='lg'
                classNames={{
                  label: 'text-sm font-medium mb-2',
                  input: 'min-h-[48px] text-base',
                }}
              />
              <Select
                label='Asignado a la Categoría'
                placeholder='Seleccione un usuario'
                data={assignedUsers}
                value={newCategoryAssigned}
                onChange={(value) => setNewCategoryAssigned(value || '')}
                required
                leftSection={<IconUserCheck size={16} />}
                searchable
                size='lg'
                classNames={{
                  label: 'text-sm font-medium mb-2',
                  input: 'min-h-[48px] text-base',
                }}
              />
            </div>

            <div className='rounded-lg p-4' style={{ backgroundColor: 'var(--mantine-color-blue-light)' }}>
              <Group gap='sm'>
                <IconBuilding size={16} className='text-blue-600' />
                <Text size='sm' c='blue.7'>
                  La categoría se creará para la empresa:{' '}
                  <Text fw={600} span>
                    {companies.find((c) => c.value === formData.company)?.label || 'N/A'}
                  </Text>
                </Text>
              </Group>
            </div>

            <Group justify='flex-end' gap='sm' mt='md'>
              <Button
                variant='outline'
                onClick={() => {
                  setCategoryModalOpened(false);
                  setNewCategoryName('');
                  setNewCategoryAssigned('');
                }}
                className='cursor-pointer transition-colors duration-200'
              >
                Cancelar
              </Button>
              <Button
                onClick={handleCreateCategory}
                loading={creatingCategory}
                disabled={!newCategoryName.trim() || !newCategoryAssigned}
                className='bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors duration-200'
              >
                Crear Categoría
              </Button>
            </Group>
          </Stack>
        </Modal>

        {/* Modal de Crear Proceso */}
        <Modal
          opened={processModalOpened}
          onClose={() => {
            setProcessModalOpened(false);
            setNewProcessName('');
            setNewProcessAssigned('');
          }}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconProgress size={20} className='text-blue-600' />
              </div>
              <div>
                <Text fw={600} size='lg'>
                  Crear Nuevo Proceso
                </Text>
                <Text size='xs' c='dimmed'>
                  Complete los campos obligatorios
                </Text>
              </div>
            </Group>
          }
          size='sm'
          radius='lg'
          centered
          classNames={{
            header: 'border-b border-gray-100 pb-4',
            body: 'pt-4',
          }}
        >
          <Stack gap='lg'>
            <div className='space-y-4'>
              <TextInput
                label='Nombre del Proceso'
                placeholder='Ingrese el nombre del proceso'
                value={newProcessName}
                onChange={(e) => setNewProcessName(e.target.value)}
                required
                leftSection={<IconProgress size={16} />}
                size='lg'
                classNames={{
                  label: 'text-sm font-medium mb-2',
                  input: 'min-h-[48px] text-base',
                }}
              />
            </div>

            <div className='rounded-lg p-4' style={{ backgroundColor: 'var(--mantine-color-blue-light)' }}>
              <Group gap='sm'>
                <IconTag size={16} className='text-blue-600' />
                <Text size='sm' c='blue.7'>
                  El proceso se creará para la categoría:{' '}
                  <Text fw={600} span>
                    {categoriesWF.find((c) => c.value === formData.category)?.label || 'N/A'}
                  </Text>
                </Text>
              </Group>
            </div>

            <Group justify='flex-end' gap='sm' mt='md'>
              <Button
                variant='outline'
                onClick={() => {
                  setProcessModalOpened(false);
                  setNewProcessName('');
                }}
                className='cursor-pointer transition-colors duration-200'
              >
                Cancelar
              </Button>
              <Button
                onClick={handleCreateProcess}
                loading={creatingProcess}
                disabled={!newProcessName.trim()}
                className='bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors duration-200'
              >
                Crear Proceso
              </Button>
            </Group>
          </Stack>
        </Modal>

        <Modal
          opened={replicateModalOpened}
          onClose={closeReplicateModal}
          title={
            <Group gap='sm'>
              <IconCopy size={20} className='text-blue-600' />
              <Text fw={600}>Replicar flujo a otras empresas</Text>
            </Group>
          }
          size='lg'
          radius='lg'
          centered
          classNames={{ header: 'border-b border-gray-100 pb-4', body: 'pt-4' }}
        >
          <Stack gap='md'>
            <Text size='sm' c='dimmed'>
              Copia un flujo existente a una o varias empresas. Usa el modo Ensayo para simular
              antes de replicar en firme.
            </Text>

            {replicateError && (
              <Alert color='red' icon={<IconAlertCircle size={16} />}>
                {replicateError}
              </Alert>
            )}

            <Select
              label='Empresa origen'
              placeholder='Seleccione la empresa del flujo'
              data={companies}
              value={replicateForm.company}
              onChange={(value) =>
                setReplicateForm({
                  ...replicateForm,
                  company: value || '',
                  process: '',
                })
              }
              searchable
              leftSection={<IconBuilding size={16} />}
            />

            <Select
              label='Proceso a replicar'
              placeholder={
                replicateForm.company
                  ? 'Seleccione el proceso'
                  : 'Seleccione primero la empresa origen'
              }
              data={replicateProcessOptions}
              value={replicateForm.process}
              onChange={(value) =>
                setReplicateForm({ ...replicateForm, process: value || '' })
              }
              searchable
              disabled={!replicateForm.company}
              leftSection={<IconFileDescription size={16} />}
              required
            />

            <MultiSelect
              label='Empresas destino'
              placeholder='Seleccione una o varias empresas'
              data={companies}
              value={replicateForm.empresas}
              onChange={(value) =>
                setReplicateForm({ ...replicateForm, empresas: value })
              }
              searchable
              clearable
              leftSection={<IconBuilding size={16} />}
              required
            />

            <Switch
              label='Ensayo (simulación)'
              description='Encendido: solo simula, no replica en firme. Apágalo para replicar en firme.'
              checked={replicateForm.ensayo}
              onChange={(e) =>
                setReplicateForm({ ...replicateForm, ensayo: e.currentTarget.checked })
              }
            />

            {replicateResult && (
              <Alert
                color={replicateResult.ensayo ? 'blue' : 'green'}
                icon={<IconCheck size={16} />}
              >
                {replicateResult.ensayo
                  ? 'Ensayo ejecutado. No se replicó nada en firme.'
                  : 'Flujo replicado en firme a las empresas destino.'}
                {Array.isArray(replicateResult.recordsets) &&
                  replicateResult.recordsets.some(
                    (rs) => Array.isArray(rs) && rs.length > 0
                  ) && (
                    <ScrollArea.Autosize mah={220} mt='sm'>
                      <pre className='text-xs whitespace-pre-wrap'>
                        {JSON.stringify(
                          replicateResult.recordsets.filter(
                            (rs) => Array.isArray(rs) && rs.length > 0
                          ),
                          null,
                          2
                        )}
                      </pre>
                    </ScrollArea.Autosize>
                  )}
              </Alert>
            )}

            <Group justify='flex-end' mt='sm'>
              <Button variant='default' onClick={closeReplicateModal}>
                Cerrar
              </Button>
              <Button
                onClick={handleReplicate}
                loading={replicateLoading}
                disabled={!replicateForm.process || replicateForm.empresas.length === 0}
                leftSection={<IconCopy size={16} />}
                className='bg-blue-600 hover:bg-blue-700'
              >
                {replicateForm.ensayo ? 'Ejecutar ensayo' : 'Replicar en firme'}
              </Button>
            </Group>
          </Stack>
        </Modal>
      </div>
    </div>
  );
}

export default function TicketsBoardPage() {
  return (
    <Suspense fallback={<div>Cargando...</div>}>
      <RequestBoard />
    </Suspense>
  );
}
