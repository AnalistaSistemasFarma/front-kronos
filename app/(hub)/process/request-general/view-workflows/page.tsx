'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Title,
  Text,
  Badge,
  Button,
  Group,
  Card,
  Stack,
  Grid,
  Alert,
  LoadingOverlay,
  Breadcrumbs,
  Anchor,
  Flex,
  Table,
  Divider,
  ScrollArea,
  Box,
  Select,
  Textarea,
  TextInput,
  NumberInput,
  Switch,
  Modal,
  ActionIcon,
  Checkbox,
  MultiSelect,
  CopyButton,
  SegmentedControl,
} from '@mantine/core';
import {
  IconBuilding,
  IconChevronRight,
  IconAlertCircle,
  IconArrowLeft,
  IconCategory,
  IconProgress,
  IconListCheck,
  IconUserCheck,
  IconTicket,
  IconCoin,
  IconMapPin,
  IconCheck,
  IconX,
  IconPlus,
  IconTrash,
  IconUser,
  IconFileDescription,
  IconTag,
  IconChevronUp,
  IconChevronDown,
  IconEye,
  IconFileText,
  IconGavel,
} from '@tabler/icons-react';
import Link from 'next/link';
import { getFileLabelError } from '../../../../../lib/onedriveName';
import { SAP_SOURCES } from '../../../../../lib/requests-general/sapSources';
import {
  TABLE_FIELD_TYPE,
  parseTableConfig,
  serializeTableConfig,
  type TableColumn,
} from '../../../../../lib/requests-general/tableField';
import TableColumnsEditor from '../_components/TableColumnsEditor';
import WorkflowValidatorsModal from '../../../../../components/request-general/WorkflowValidatorsModal';
import BotonMejoraContinua from '../../../../../components/request-general/BotonMejoraContinua';
import { ProcessSlaCard } from '../../../../../components/request-general/sla/ProcessSlaCard';
import { ProcessAccessCard } from '../../../../../components/request-general/flow-access/ProcessAccessCard';
import { ProcessBlockCard } from '../../../../../components/request-general/process-block/ProcessBlockCard';
import { OptionRulesCard } from '../../../../../components/request-general/flow-access/OptionRulesCard';
import { LinkedTasksCard } from '../../../../../components/request-general/flow-access/LinkedTasksCard';
import { FollowupsCard } from '../../../../../components/request-general/flow-access/FollowupsCard';
import { FlowConnector } from '../../../../../components/ui/flow/FlowConnector';
import { SapTaskActionPicker, SapTaskCardInfo } from '../../../../../components/workflow-sap/SapTaskObject';
import {
  ConditionalObject,
  TaskSapConfigModal,
  useWorkflowSapConfig,
  type TaskSapInfo,
} from '../../../../../components/workflow-sap/TaskSapConfig';
import {
  TaskDocTemplateCardInfo,
  TaskDocTemplateConfigModal,
} from '../../../../../components/workflow-doc/TaskDocTemplateConfig';
import toast from 'react-hot-toast';
// WorkflowDiagram deshabilitado temporalmente (2026-09-02): el diagrama se veía
// desordenado (ramas cruzadas) a criterio de producto. Pendiente rediseño.
// import WorkflowDiagram from '../../../../../components/workflow/WorkflowDiagram';

interface WorkFlow {
  id: number;
  id_category: number;
  category: string;
  process: string;
  description: string;
  active: number;
  id_status_process: number;
  status_process: string;
  assigned_category: string;
  assigned_process_category: string;
  company: string;
  id_assigned_process_category: string;
  is_external?: boolean;
  allows_follow_up_schedule?: boolean;
}

interface Task {
  id: number;
  task: string;
  active: number;
  cost: number;
  cost_center: string;
  assigned_user: string;
  id_assigned_user: string;
  is_sequential: boolean;
  is_authorization: boolean;
  type_authorization: number | null;
  type_authorization_label?: string | null;
  id_linked_process?: number | null;
  linked_process_label?: string | null;
  closes_request: boolean;
  conditions: number[];
  display_order?: number | null;
  /** Objeto del flujo: tarea de persona, autorización o tarea SAP (la ejecuta el sistema). */
  task_kind?: 'normal' | 'authorization' | 'sap_executor' | 'doc_template';
  /** Acción del catálogo SAP (solo tareas SAP). */
  sap_action_key?: string | null;
  /** Cuándo se ejecuta la tarea SAP: en su turno o solo si la autorización anterior se rechaza / se cotiza. */
  sap_trigger?: 'on_execute' | 'on_reject' | 'on_quote' | null;
}

interface Note {
  id_note: number;
  note: string;
  createdBy: string;
  creation_date?: string;
}

interface FileDef {
  id: number;
  file_label: string;
  required: boolean;
  conditions: number[];
}

interface FieldOptionDef {
  id: number;
  option_label: string;
}

interface FormFieldDef {
  id: number;
  field_label: string;
  field_type: string;
  required: boolean;
  editable: boolean;
  editScope: 'anyone' | 'reviewer';
  options: FieldOptionDef[];
  conditions: number[];
  // Solo para field_type === 'table': definición de columnas de la tabla.
  columns: TableColumn[];
  /** Other config_json keys of a table (prefill, autofill): kept as they are on save. */
  tableExtra?: Record<string, unknown>;
}

const FIELD_TYPE_LABELS: Record<string, string> = {
  select: 'Lista',
  text: 'Texto',
  number: 'Número',
  money: 'Moneda (COP)',
  date: 'Fecha',
  yesno: 'Sí / No',
  url: 'URL',
  [TABLE_FIELD_TYPE]: 'Tabla',
  ...Object.fromEntries(Object.entries(SAP_SOURCES).map(([key, s]) => [key, s.label])),
};

// Datos agrupados para el Select "Tipo": básicos + fuentes SAP curadas.
// Mismos tipos que las columnas de tabla (TABLE_COLUMN_TYPES) + Tabla.
const FIELD_TYPE_SELECT_DATA = [
  {
    group: 'Básico',
    items: [
      { value: 'select', label: 'Lista (opciones)' },
      { value: 'text', label: 'Texto' },
      { value: 'number', label: 'Número' },
      { value: 'money', label: 'Moneda (COP)' },
      { value: 'date', label: 'Fecha' },
      { value: 'yesno', label: 'Sí / No' },
      { value: 'url', label: 'URL' },
      { value: TABLE_FIELD_TYPE, label: 'Tabla' },
    ],
  },
  {
    group: 'SAP',
    items: Object.entries(SAP_SOURCES).map(([key, s]) => ({ value: key, label: s.label })),
  },
];

// Solo estos usuarios (rol admin) pueden modificar el campo "Activo" del flujo
const ADMIN_USER_IDS = [
  'cmihj3clq0000kkvglm23u7dy',
  'cmgicd6470000ekpi1a33o581',
  'cmgqz404x0000ct9k1j8xdet1',
];

function ViewWorkFlowPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get('id');
  const from = searchParams.get('from') || 'workflows';

  const [workflow, setWorkflow] = useState<WorkFlow | null>(null);
  /** Refreshes the change log of the flow after a temporary block changes. */
  const [flowLogVersion, setFlowLogVersion] = useState(0);
  // Configuracion SAP de las tareas (tareas «Ejecutora SAP» y efectos SAP de autorizaciones).
  const sapConfig = useWorkflowSapConfig(workflow?.id ?? null);
  const [sapTask, setSapTask] = useState<TaskSapInfo | null>(null);
  const [docTemplateTask, setDocTemplateTask] = useState<{ id: number; task: string } | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [files, setFiles] = useState<FileDef[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  const [originalRequest, setOriginalRequest] = useState<WorkFlow | null>(null);
  const [originalTasks, setOriginalTasks] = useState<Task[]>([]);
  const [originalFiles, setOriginalFiles] = useState<FileDef[]>([]);
  const [editedFiles, setEditedFiles] = useState<FileDef[]>([]);

  const [formFields, setFormFields] = useState<FormFieldDef[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const [originalFormFields, setOriginalFormFields] = useState<FormFieldDef[]>([]);
  const [editedFormFields, setEditedFormFields] = useState<FormFieldDef[]>([]);
  const [optionInputs, setOptionInputs] = useState<Record<number, string>>({});

  const [isEditing, setIsEditing] = useState(false);
  // MEJORA CONTINUA (2026-11-09): la tarea que una sugerencia aplicada resaltó (?mejora=tipo:idTarea).
  const [resaltada, setResaltada] = useState<number | null>(null);
  const mejoraAplicada = useRef(false);
  const [updateMessage, setUpdateMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [canEdit, setCanEdit] = useState(false);

  const [editedWorkflow, setEditedWorkflow] = useState<WorkFlow | null>(null);
  const [editedTasks, setEditedTasks] = useState<Task[]>([]);
  const [users, setUsers] = useState<{ value: string; label: string }[]>([]);
  const [statusOptions, setStatusOptions] = useState<{ value: string; label: string }[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [userId, setUserId] = useState<number | null>(null);
  const [loadingUserId, setLoadingUserId] = useState(false);
  const { data: session, status } = useSession();
  const userName = session?.user?.name || '';
  const [createLoading, setCreateLoading] = useState(false);

  const canEditActive = userId != null && ADMIN_USER_IDS.includes(String(userId));

  const [addTaskModalOpened, setAddTaskModalOpened] = useState(false);
  const [linkedFlowChecked, setLinkedFlowChecked] = useState(false);
  const [observersModalOpened, setObserversModalOpened] = useState(false);
  const [observers, setObservers] = useState<string[]>([]);
  const [observerScopes, setObserverScopes] = useState<Record<string, 'all' | 'department'>>({});
  const [preparersModalOpened, setPreparersModalOpened] = useState(false);
  const [preparers, setPreparers] = useState<string[]>([]);
  const [validatorsModalOpened, setValidatorsModalOpened] = useState(false);
  const [validatorsCount, setValidatorsCount] = useState(0);
  const [newTaskForm, setNewTaskForm] = useState({
    task: '',
    id_assigned_user: '',
    cost: 0,
    cost_center: '',
    is_sequential: false,
    is_authorization: false,
    type_authorization: '',
    id_linked_process: '',
    closes_request: false,
    conditions: [] as number[],
    task_kind: 'normal' as 'normal' | 'sap_executor' | 'doc_template',
    sap_action_key: '',
    sap_trigger: 'on_execute' as 'on_execute' | 'on_reject' | 'on_quote',
  });
  const [authorizationTypeOptions, setAuthorizationTypeOptions] = useState<
    { value: string; label: string }[]
  >([]);
  const [linkedProcessOptions, setLinkedProcessOptions] = useState<
    { value: string; label: string }[]
  >([]);

  const moveEditedTask = (index: number, dir: -1 | 1) => {
    setEditedTasks((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  useEffect(() => {
    const storedWorkflow = sessionStorage.getItem('selectedRequest');
    const guardado = storedWorkflow ? (JSON.parse(storedWorkflow) as WorkFlow) : null;
    // El flujo guardado al tocarlo en la lista sirve solo si es EL MISMO del enlace (?id=N). Si no
    // (enlace desde el indicador de automejora, otra pestaña, un flujo abierto antes), se pide por
    // id: antes salía «No se encontraron datos» o se mostraba otro flujo (2026-11-09).
    if (guardado && (!id || String(guardado.id) === id)) {
      setWorkflow(guardado);
      setLoading(false);
    } else if (id) {
      fetch(`/api/requests-general/mejora-continua/flujo?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
        .then(async (res) => {
          const json = (await res.json().catch(() => null)) as { flujo?: WorkFlow } | null;
          if (!res.ok || !json?.flujo) throw new Error();
          sessionStorage.setItem('selectedRequest', JSON.stringify(json.flujo));
          setWorkflow(json.flujo);
        })
        .catch(() => setError('No se encontraron datos del flujo de trabajo'))
        .finally(() => setLoading(false));
    } else {
      setError('No se especificó un flujo de trabajo');
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (workflow?.id) {
      fetchTasks(workflow.id);
      fetchFiles(workflow.id);
      fetchFields(workflow.id);
      const loadList = async (endpoint: string, key: string): Promise<string[] | null> => {
        try {
          const res = await fetch(
            `/api/requests-general/${endpoint}?id_process_category=${workflow.id}`
          );
          if (!res.ok) return null;
          const data = await res.json();
          return Array.isArray(data[key]) ? data[key].map(String) : [];
        } catch {
          return null;
        }
      };
      void loadList('assign-viewer', 'observers').then((list) => {
        if (list) setObservers(list);
      });
      void loadList('assign-preparer', 'preparers').then((list) => {
        if (list) setPreparers(list);
      });
      void loadList('assign-validator', 'validators').then((list) => {
        if (list) setValidatorsCount(list.length);
      });
    }
  }, [workflow?.id]);

  useEffect(() => {
    fetchUsers();
    fetchStatusOptions();
    fetchAuthorizationTypes();
    fetchNotes();
  }, []);

  const getUserIdByName = async (userName: string): Promise<number | null> => {
// La sesión ya trae el id de Kronos (callback jwt, buscado por correo): sin viaje extra al
// servidor ni búsqueda por NOMBRE, que con dos personas homónimas podía traer el id equivocado.
// (El id es un cuid de texto; este archivo lo tipa como número, igual que lo que devolvía la API.)
if (session?.user?.id) return session.user.id as unknown as number;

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

  useEffect(() => {
    if (userName && !userId) {
      getUserIdByName(userName).then((id) => {
        if (id) {
          setUserId(id);
          console.log('ID de usuario obtenido:', id);
        }
      });
    }
  }, [status, userName, userId, getUserIdByName]);

  const fetchTasks = async (processId: number) => {
    try {
      setLoadingTasks(true);
      const response = await fetch(`/api/requests-general/workflow-tasks?id_process=${processId}`);

      if (!response.ok) {
        throw new Error('Error al cargar las tareas');
      }

      const data = await response.json();
      setTasks(
        data.map((t: Task & { is_sequential: boolean | number; is_authorization: boolean | number; closes_request: boolean | number }) => ({
          ...t,
          is_sequential: Boolean(t.is_sequential),
          is_authorization: Boolean(t.is_authorization),
          type_authorization: t.type_authorization ?? null,
          id_linked_process: t.id_linked_process ?? null,
          closes_request: Boolean(t.closes_request),
          conditions: Array.isArray(t.conditions) ? t.conditions : [],
          task_kind: t.is_authorization
            ? 'authorization'
            : t.task_kind === 'sap_executor' || t.task_kind === 'doc_template'
              ? t.task_kind
              : 'normal',
          sap_action_key: t.sap_action_key ?? null,
          sap_trigger: t.task_kind === 'sap_executor' ? (t.sap_trigger ?? 'on_execute') : null,
        }))
      );
    } catch (err) {
      console.error('Error fetching tasks:', err);
      setTasks([]);
    } finally {
      setLoadingTasks(false);
    }
  };

  const fetchFiles = async (processId: number) => {
    try {
      setLoadingFiles(true);
      const response = await fetch(
        `/api/requests-general/process-files?id_process=${processId}`
      );

      if (!response.ok) {
        throw new Error('Error al cargar los archivos requeridos');
      }

      const data = await response.json();
      setFiles(
        data.map(
          (f: {
            id: number;
            file_label: string;
            required: boolean | number;
            conditions: number[];
          }) => ({
            id: f.id,
            file_label: f.file_label,
            required: Boolean(f.required),
            conditions: f.conditions || [],
          })
        )
      );
    } catch (err) {
      console.error('Error fetching files:', err);
      setFiles([]);
    } finally {
      setLoadingFiles(false);
    }
  };

  const fetchFields = async (processId: number) => {
    try {
      setLoadingFields(true);
      const response = await fetch(
        `/api/requests-general/process-fields?id_process=${processId}`
      );

      if (!response.ok) {
        throw new Error('Error al cargar los campos condicionales');
      }

      const data = await response.json();
      setFormFields(
        data.map(
          (f: {
            id: number;
            field_label: string;
            field_type?: string;
            required: boolean | number;
            editable?: boolean | number;
            edit_scope?: string | null;
            options: { id: number; option_label: string }[];
            conditions: number[];
            config_json?: string | null;
          }) => ({
            id: f.id,
            field_label: f.field_label,
            field_type: f.field_type || 'select',
            required: Boolean(f.required),
            editable: Boolean(f.editable),
            editScope: f.edit_scope === 'reviewer' ? 'reviewer' : 'anyone',
            options: f.options || [],
            conditions: f.conditions || [],
            columns:
              (f.field_type || 'select') === TABLE_FIELD_TYPE
                ? parseTableConfig(f.config_json).columns
                : [],
            // Keys the editor does not manage (prefill, autofill) are written back as they were.
            tableExtra:
              (f.field_type || 'select') === TABLE_FIELD_TYPE ? parseTableConfig(f.config_json).extra : undefined,
          })
        )
      );
    } catch (err) {
      console.error('Error fetching fields:', err);
      setFormFields([]);
    } finally {
      setLoadingFields(false);
    }
  };

  const fetchUsers = async () => {
    try {
      const response = await fetch('/api/requests-general/consult-worflow');
      if (response.ok) {
        const data = await response.json();
        
        if (data.assignedUsers) {
          setUsers(
            data.assignedUsers.map((u: { id: number; name: string }) => ({
            value: u.id.toString(),
            label: u.name,
          }))
          );
        }
        if (data.processCategories) {
          setLinkedProcessOptions(
            data.processCategories.map((p: { id_process: number; process: string; company?: string | null }) => ({
              value: p.id_process.toString(),
              label: p.company ? `${p.process} — ${p.company}` : p.process,
            }))
          );
        }
      }
    } catch (err) {
      console.error('Error fetching users:', err);
    }
  };

  const fetchAuthorizationTypes = async () => {
    try {
      const response = await fetch('/api/requests-general/authorization-types', {
        cache: 'no-store',
      });
      if (response.ok) {
        const data: { id: number; type_authorization: string }[] = await response.json();
        setAuthorizationTypeOptions(
          (data || []).map((t) => ({
            value: t.id.toString(),
            label: t.type_authorization,
          }))
        );
      }
    } catch (err) {
      console.error('Error fetching authorization types:', err);
    }
  };

  const fetchStatusOptions = async () => {
    setStatusOptions([
      { value: '1', label: 'Activo' },
      { value: '2', label: 'Pendiente' },
      { value: '3', label: 'En progreso' },
      { value: '4', label: 'Completado' },
      { value: '5', label: 'Cancelado' },
      { value: '6', label: 'En borrador' },
    ]);
  };

  const fetchNotes = async () => {
    if (!workflow?.id) return;
    try {
      setLoadingNotes(true);
      const response = await fetch(`/api/requests-general/notes-workflow?id_process_category=${workflow.id}`);

      if (response.ok) {
        const data: Note[] = await response.json();
        const list = Array.isArray(data) ? [...data] : [];
        list.sort((a, b) => {
          const da = new Date(a.creation_date || 0).getTime();
          const db = new Date(b.creation_date || 0).getTime();
          if (da !== db) return da - db;
          return Number(a.id_note || 0) - Number(b.id_note || 0);
        });
        setNotes(list);
      } else {
        console.error('Error al cargar notas');
      }
    } catch (error) {
      console.error('Error fetching notes:', error);
    } finally {
      setLoadingNotes(false);
    }
  };

  const addSystemNote = async (text: string) => {
    if (!workflow?.id || !userId) return;

    try {
      const response = await fetch('/api/requests-general/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id_process_category: workflow.id,
          note: text,
          created_by: userId,
        }),
      });

      if (response.ok) {
        await fetchNotes();
      } else {
        const errorData = await response.json();
        console.error('Error al agregar nota:', errorData.error);
      }
    } catch (error) {
      console.error('Error adding note:', error);
    }
  };

  const handleAddTask = () => {
    if (!newTaskForm.task.trim()) return;
    const isSapTask = newTaskForm.task_kind === 'sap_executor';
    if (isSapTask && !newTaskForm.sap_action_key) return;
    if (!isSapTask && newTaskForm.is_authorization && !newTaskForm.type_authorization) return;
    if (newTaskForm.id_linked_process && !newTaskForm.id_assigned_user) return;

    const isLinked = Boolean(newTaskForm.id_linked_process);
    const newTask: Task = {
      id: Date.now() * -1,
      task: newTaskForm.task,
      active: 1,
      cost: newTaskForm.cost || 0,
      cost_center: newTaskForm.cost_center,
      assigned_user: users.find(u => u.value === newTaskForm.id_assigned_user)?.label || '',
      id_assigned_user: newTaskForm.id_assigned_user,
      is_sequential: newTaskForm.is_sequential,
      is_authorization: newTaskForm.is_authorization,
      type_authorization: newTaskForm.is_authorization
        ? Number(newTaskForm.type_authorization) || null
        : null,
      type_authorization_label: newTaskForm.is_authorization
        ? authorizationTypeOptions.find((o) => o.value === newTaskForm.type_authorization)?.label ?? null
        : null,
      id_linked_process: isLinked ? Number(newTaskForm.id_linked_process) || null : null,
      linked_process_label: isLinked
        ? linkedProcessOptions.find((o) => o.value === newTaskForm.id_linked_process)?.label ?? null
        : null,
      closes_request: newTaskForm.closes_request,
      conditions: newTaskForm.conditions,
      task_kind: isSapTask
        ? 'sap_executor'
        : newTaskForm.task_kind === 'doc_template'
          ? 'doc_template'
          : newTaskForm.is_authorization
            ? 'authorization'
            : 'normal',
      sap_action_key: isSapTask ? newTaskForm.sap_action_key : null,
      sap_trigger: isSapTask ? newTaskForm.sap_trigger : null,
    };
    if (isSapTask) {
      newTask.is_authorization = false;
      newTask.type_authorization = null;
      newTask.id_assigned_user = '';
      newTask.assigned_user = '';
    }

    setEditedTasks([...editedTasks, newTask]);
    setNewTaskForm({ task: '', id_assigned_user: '', cost: 0, cost_center: '', is_sequential: false, is_authorization: false, type_authorization: '', id_linked_process: '', closes_request: false, conditions: [], task_kind: 'normal', sap_action_key: '', sap_trigger: 'on_execute' });
    setLinkedFlowChecked(false);
    setAddTaskModalOpened(false);
  };

  const handleRemoveTask = (taskId: number) => {
    setEditedTasks(editedTasks.filter(t => t.id !== taskId));
  };

  const handleAddFile = () => {
    const newFile: FileDef = {
      id: Date.now() * -1, 
      file_label: '',
      required: true,
      conditions: [],
    };
    setEditedFiles([...editedFiles, newFile]);
  };

  const handleRemoveFile = (fileId: number) => {
    setEditedFiles(editedFiles.filter((f) => f.id !== fileId));
  };

  const setFileConditions = (index: number, ids: number[]) => {
    const next = [...editedFiles];
    next[index] = { ...next[index], conditions: ids };
    setEditedFiles(next);
  };

  const handleAddFormField = () => {
    const newField: FormFieldDef = {
      id: Date.now() * -1,
      field_label: '',
      field_type: 'select',
      required: true,
      editable: false,
      editScope: 'anyone',
      options: [],
      conditions: [],
      columns: [],
    };
    setEditedFormFields([...editedFormFields, newField]);
  };

  const setFieldColumns = (fieldId: number, columns: TableColumn[]) => {
    setEditedFormFields((prev) =>
      prev.map((f) => (f.id === fieldId ? { ...f, columns } : f))
    );
  };

  const handleRemoveFormField = (fieldId: number) => {
    const field = editedFormFields.find((f) => f.id === fieldId);
    const optionIds = field ? field.options.map((o) => o.id) : [];
    setEditedFormFields(
      editedFormFields
        .filter((f) => f.id !== fieldId)
        .map((f) => ({
          ...f,
          conditions: f.conditions.filter((c) => !optionIds.includes(c)),
        }))
    );
    setEditedFiles((prev) =>
      prev.map((f) => ({
        ...f,
        conditions: f.conditions.filter((c) => !optionIds.includes(c)),
      }))
    );
    setEditedTasks((prev) =>
      prev.map((t) => ({
        ...t,
        conditions: (t.conditions || []).filter((c) => !optionIds.includes(c)),
      }))
    );
  };

  const setFieldConditions = (fieldId: number, ids: number[]) => {
    setEditedFormFields(
      editedFormFields.map((f) => (f.id === fieldId ? { ...f, conditions: ids } : f))
    );
  };

  const handleAddOption = (fieldId: number) => {
    const label = (optionInputs[fieldId] || '').trim();
    if (!label) return;
    setEditedFormFields(
      editedFormFields.map((f) =>
        f.id === fieldId
          ? { ...f, options: [...f.options, { id: Date.now() * -1, option_label: label }] }
          : f
      )
    );
    setOptionInputs((prev) => ({ ...prev, [fieldId]: '' }));
  };

  const handleRemoveOption = (fieldId: number, optionId: number) => {
    setEditedFormFields(
      editedFormFields.map((f) =>
        f.id === fieldId
          ? { ...f, options: f.options.filter((o) => o.id !== optionId) }
          : { ...f, conditions: f.conditions.filter((c) => c !== optionId) }
      )
    );
    setEditedFiles((prev) =>
      prev.map((f) => ({ ...f, conditions: f.conditions.filter((c) => c !== optionId) }))
    );
    setEditedTasks((prev) =>
      prev.map((t) => ({ ...t, conditions: (t.conditions || []).filter((c) => c !== optionId) }))
    );
  };

  const allOptionsData = editedFormFields.flatMap((f) =>
    f.options.map((o) => ({
      value: o.id.toString(),
      label: `${f.field_label}: ${o.option_label}`,
    }))
  );

  const optionsBeforeFieldData = (fieldId: number) => {
    const idx = editedFormFields.findIndex((f) => f.id === fieldId);
    return editedFormFields.slice(0, idx).flatMap((f) =>
      f.options.map((o) => ({
        value: o.id.toString(),
        label: `${f.field_label}: ${o.option_label}`,
      }))
    );
  };

  const conditionLabelsView = (optionIds: number[]) => {
    if (!optionIds || optionIds.length === 0) return 'Siempre';
    const labels = [];
    for (const oid of optionIds) {
      for (const f of formFields) {
        const opt = f.options.find((o) => o.id === oid);
        if (opt) labels.push(`${f.field_label}: ${opt.option_label}`);
      }
    }
    return labels.length ? labels.join(', ') : 'Siempre';
  };

  const handleStartEditing = () => {
    setOriginalRequest(workflow);
    setOriginalTasks([...tasks]);
    setOriginalFiles([...files]);
    setOriginalFormFields(formFields.map((f) => ({ ...f, options: f.options.map((o) => ({ ...o })) })));
    if (workflow) {
      setEditedWorkflow({ ...workflow });
    }
    setEditedTasks([...tasks]);
    setEditedFiles([...files]);
    setEditedFormFields(formFields.map((f) => ({ ...f, options: f.options.map((o) => ({ ...o })) })));
    setIsEditing(true);
    setUpdateMessage(null);
  };

  const handleCancelEditing = () => {
    if (originalRequest) {
      setWorkflow(originalRequest);
    }
    if (originalTasks.length > 0) {
      setTasks(originalTasks);
    }
    setEditedWorkflow(null);
    setEditedTasks([]);
    setEditedFiles([]);
    setEditedFormFields([]);
    setOptionInputs({});
    setIsEditing(false);
    setFormErrors({});
    setUpdateMessage(null);
  };

  /**
   * «Aplicar» una sugerencia desde la página de Mejora continua: llega como ?mejora=tipo:idTarea.
   * Abre la edición, deja el cambio preparado cuando se puede (quitar «Secuencial») y resalta la
   * tarea. La persona revisa y guarda con «Guardar cambios», como siempre.
   */
  useEffect(() => {
    const clave = searchParams.get('mejora');
    if (!clave || mejoraAplicada.current || loadingTasks || tasks.length === 0) return;
    mejoraAplicada.current = true;
    const [tipo, ref] = clave.split(':');
    const idTarea = Number.parseInt(ref ?? '', 10);
    handleStartEditing();
    if (tipo === 'paralelizar' && Number.isInteger(idTarea)) {
      setEditedTasks((prev) => prev.map((t) => (t.id === idTarea ? { ...t, is_sequential: false } : t)));
    }
    if (Number.isInteger(idTarea)) {
      setResaltada(idTarea);
      window.setTimeout(() => document.getElementById(`tarea-flujo-${idTarea}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    }
    setUpdateMessage({
      type: 'success',
      text:
        tipo === 'paralelizar'
          ? 'Mejora continua: el cambio quedó preparado (la tarea resaltada ya no es secuencial). Revíselo y pulse Guardar cambios.'
          : 'Mejora continua: la edición quedó abierta en la tarea resaltada. Haga el ajuste sugerido y pulse Guardar cambios.',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, loadingTasks, searchParams]);

  const handleSaveChanges = async () => {
    if (!editedWorkflow) return;

    const invalidFile = editedFiles.find(
      (f) => f.file_label.trim() && getFileLabelError(f.file_label)
    );
    if (invalidFile) {
      setUpdateMessage({
        type: 'error',
        text: `El documento "${invalidFile.file_label}" tiene caracteres no permitidos para OneDrive (\\ / : * ? " < > | # %).`,
      });
      return;
    }

    setIsSaving(true);
    try {
      const processChanged = 
        originalRequest?.process !== editedWorkflow.process ||
        originalRequest?.description !== editedWorkflow.description ||
        originalRequest?.active !== editedWorkflow.active ||
        originalRequest?.id_status_process !== editedWorkflow.id_status_process ||
        originalRequest?.id_assigned_process_category !== editedWorkflow.id_assigned_process_category ||
        Boolean(originalRequest?.is_external) !== Boolean(editedWorkflow.is_external) ||
        Boolean(originalRequest?.allows_follow_up_schedule) !==
          Boolean(editedWorkflow.allows_follow_up_schedule);

      const newTasks = editedTasks.filter(task => task.id < 0);
      
      const deletedTaskIds = originalTasks
        .filter(origTask => !editedTasks.find(et => et.id === origTask.id))
        .map(t => t.id);
      
      const updatedTasks = editedTasks.filter((task, idx) => {
        if (task.id < 0) return false;
        const originalTask = originalTasks.find(ot => ot.id === task.id);
        if (!originalTask) return false;
        const originalIdx = originalTasks.findIndex(ot => ot.id === task.id);
        const condKey = (arr: number[]) => [...(arr || [])].sort((a, b) => a - b).join(',');
        return (
          originalTask.task !== task.task ||
          originalTask.active !== task.active ||
          originalTask.cost !== task.cost ||
          originalTask.cost_center !== task.cost_center ||
          originalTask.id_assigned_user !== task.id_assigned_user ||
          Boolean(originalTask.is_sequential) !== Boolean(task.is_sequential) ||
          Boolean(originalTask.is_authorization) !== Boolean(task.is_authorization) ||
          (originalTask.type_authorization ?? null) !== (task.type_authorization ?? null) ||
          (originalTask.id_linked_process ?? null) !== (task.id_linked_process ?? null) ||
          Boolean(originalTask.closes_request) !== Boolean(task.closes_request) ||
          (originalTask.task_kind ?? 'normal') !== (task.task_kind ?? 'normal') ||
          (originalTask.sap_action_key ?? null) !== (task.sap_action_key ?? null) ||
          (originalTask.sap_trigger ?? null) !== (task.sap_trigger ?? null) ||
          condKey(originalTask.conditions) !== condKey(task.conditions) ||
          originalIdx !== idx // cambió el orden
        );
      });

      const tasksChanged = newTasks.length > 0 || deletedTaskIds.length > 0 || updatedTasks.length > 0;

      const newFiles = editedFiles.filter((f) => f.id < 0 && f.file_label.trim());

      const deletedFileIds = originalFiles
        .filter((origFile) => !editedFiles.find((ef) => ef.id === origFile.id))
        .map((f) => f.id);

      const sameIdSet = (a: number[], b: number[]) =>
        a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

      const updatedFiles = editedFiles.filter((f) => {
        if (f.id < 0) return false;
        const originalFile = originalFiles.find((of) => of.id === f.id);
        if (!originalFile) return false;
        return (
          originalFile.file_label !== f.file_label ||
          Boolean(originalFile.required) !== Boolean(f.required) ||
          !sameIdSet(originalFile.conditions, f.conditions)
        );
      });

      const filesChanged =
        newFiles.length > 0 || deletedFileIds.length > 0 || updatedFiles.length > 0;

      const newFormFields = editedFormFields.filter(
        (f) => f.id < 0 && f.field_label.trim()
      );

      const deletedFieldIds = originalFormFields
        .filter((orig) => !editedFormFields.find((ef) => ef.id === orig.id))
        .map((f) => f.id);

      const updatedFormFields = editedFormFields.filter((f) => {
        if (f.id < 0) return false;
        const orig = originalFormFields.find((of) => of.id === f.id);
        if (!orig) return false;
        const labelChanged =
          orig.field_label !== f.field_label ||
          Boolean(orig.required) !== Boolean(f.required) ||
          Boolean(orig.editable) !== Boolean(f.editable) ||
          orig.editScope !== f.editScope;
        const newOpts = f.options.filter((o) => o.id < 0 && o.option_label.trim());
        const deletedOpts = orig.options.filter((oo) => !f.options.find((o) => o.id === oo.id));
        const updatedOpts = f.options.filter((o) => {
          if (o.id < 0) return false;
          const oo = orig.options.find((x) => x.id === o.id);
          return oo && oo.option_label !== o.option_label;
        });
        const conditionsChanged = !sameIdSet(orig.conditions, f.conditions);
        const columnsChanged =
          f.field_type === TABLE_FIELD_TYPE &&
          serializeTableConfig(orig.columns || []) !== serializeTableConfig(f.columns || []);
        return (
          labelChanged ||
          newOpts.length > 0 ||
          deletedOpts.length > 0 ||
          updatedOpts.length > 0 ||
          conditionsChanged ||
          columnsChanged
        );
      });

      const formFieldsChanged =
        newFormFields.length > 0 || deletedFieldIds.length > 0 || updatedFormFields.length > 0;

      const buildOptionActions = (field: FormFieldDef, orig?: FormFieldDef) => {
        const actions: {
          id?: number;
          tempId?: number;
          option_label?: string;
          action: 'create' | 'update' | 'delete';
        }[] = [];
        for (const o of field.options) {
          if (o.id < 0) {
            actions.push({ tempId: o.id, option_label: o.option_label, action: 'create' });
          } else if (orig) {
            const oo = orig.options.find((x) => x.id === o.id);
            if (oo && oo.option_label !== o.option_label) {
              actions.push({ id: o.id, option_label: o.option_label, action: 'update' });
            }
          }
        }
        if (orig) {
          for (const oo of orig.options) {
            if (!field.options.find((o) => o.id === oo.id)) {
              actions.push({ id: oo.id, action: 'delete' });
            }
          }
        }
        return actions;
      };

      interface TaskToProcess {
        id?: number;
        task?: string;
        active?: number;
        cost?: number;
        cost_center?: string;
        id_user_assigned?: string;
        is_sequential?: boolean;
        display_order?: number;
        is_authorization?: boolean;
        type_authorization?: number | null;
        id_linked_process?: number | null;
        closes_request?: boolean;
        condition_option_ids?: number[];
        task_kind?: string;
        sap_action_key?: string | null;
        sap_trigger?: string | null;
        action: 'create' | 'update' | 'delete';
      }

      interface FileToProcess {
        id?: number;
        file_label?: string;
        required?: boolean;
        condition_option_ids?: number[];
        action: 'create' | 'update' | 'delete';
      }

      interface OptionToProcess {
        id?: number;
        tempId?: number;
        option_label?: string;
        action: 'create' | 'update' | 'delete';
      }

      interface FormFieldToProcess {
        id?: number;
        field_label?: string;
        field_type?: string;
        required?: boolean;
        editable?: boolean;
        edit_scope?: 'anyone' | 'reviewer';
        condition_option_ids?: number[];
        options?: OptionToProcess[];
        config_json?: string | null;
        action: 'create' | 'update' | 'delete';
      }

      // Serializa la definición de columnas de un campo tabla a config_json
      // (o null si el campo no es de tipo tabla).
      const fieldConfigJson = (field: FormFieldDef): string | null =>
        field.field_type === TABLE_FIELD_TYPE
          ? serializeTableConfig(
              (field.columns || [])
                .filter((c) => c.label.trim())
                .map((c) => ({
                  key: c.key,
                  label: c.label.trim(),
                  type: c.type,
                  required: Boolean(c.required),
                  ...(c.type === 'select'
                    ? { options: (c.options || []).filter((o) => o.trim()) }
                    : {}),
                })),
              field.tableExtra
            )
          : null;

      interface RequestBody {
        id_process: number;
        process?: string;
        description?: string;
        active?: number;
        id_status?: number;
        id_user_assigned?: string;
        is_external?: number;
        allows_follow_up_schedule?: number;
        updateProcess: boolean;
        updateTasks: boolean;
        updateFiles: boolean;
        updateFormFields: boolean;
        tasks?: TaskToProcess[];
        files?: FileToProcess[];
        formFields?: FormFieldToProcess[];
      }

      const requestBody: RequestBody = {
        id_process: editedWorkflow.id,
        updateProcess: false,
        updateTasks: false,
        updateFiles: false,
        updateFormFields: false,
      };

      if (processChanged) {
        requestBody.process = editedWorkflow.process;
        requestBody.description = editedWorkflow.description;
        requestBody.active = editedWorkflow.active;
        requestBody.id_status = editedWorkflow.id_status_process;
        requestBody.id_user_assigned = editedWorkflow.id_assigned_process_category;
        requestBody.is_external = editedWorkflow.is_external ? 1 : 0;
        requestBody.allows_follow_up_schedule = editedWorkflow.allows_follow_up_schedule ? 1 : 0;
        requestBody.updateProcess = true;
      } else {
        requestBody.updateProcess = false;
      }

      if (tasksChanged) {
        const tasksToProcess: TaskToProcess[] = [
          ...newTasks.map((task) => ({
            task: task.task,
            active: task.active,
            cost: task.cost,
            cost_center: task.cost_center,
            id_user_assigned: task.id_assigned_user,
            is_sequential: task.is_sequential,
            display_order: editedTasks.findIndex((t) => t.id === task.id),
            is_authorization: task.is_authorization,
            type_authorization: task.is_authorization ? (task.type_authorization ?? null) : null,
            id_linked_process: task.id_linked_process ?? null,
            closes_request: task.closes_request,
            condition_option_ids: task.conditions,
            task_kind: task.task_kind ?? 'normal',
            sap_action_key: task.sap_action_key ?? null,
            sap_trigger: task.sap_trigger ?? null,
            action: 'create' as const,
          })),
          ...updatedTasks.map((task) => ({
            id: task.id,
            task: task.task,
            active: task.active,
            cost: task.cost,
            cost_center: task.cost_center,
            id_user_assigned: task.id_assigned_user,
            is_sequential: task.is_sequential,
            display_order: editedTasks.findIndex((t) => t.id === task.id),
            is_authorization: task.is_authorization,
            type_authorization: task.is_authorization ? (task.type_authorization ?? null) : null,
            id_linked_process: task.id_linked_process ?? null,
            closes_request: task.closes_request,
            condition_option_ids: task.conditions,
            task_kind: task.task_kind ?? 'normal',
            sap_action_key: task.sap_action_key ?? null,
            sap_trigger: task.sap_trigger ?? null,
            action: 'update' as const,
          })),
          ...deletedTaskIds.map((id) => ({
            id,
            action: 'delete' as const,
          })),
        ];
        requestBody.tasks = tasksToProcess;
        requestBody.updateTasks = true;
      } else {
        requestBody.updateTasks = false;
      }

      if (filesChanged) {
        const filesToProcess: FileToProcess[] = [
          ...newFiles.map((file) => ({
            file_label: file.file_label,
            required: file.required,
            condition_option_ids: file.conditions,
            action: 'create' as const,
          })),
          ...updatedFiles.map((file) => ({
            id: file.id,
            file_label: file.file_label,
            required: file.required,
            condition_option_ids: file.conditions,
            action: 'update' as const,
          })),
          ...deletedFileIds.map((id) => ({
            id,
            action: 'delete' as const,
          })),
        ];
        requestBody.files = filesToProcess;
        requestBody.updateFiles = true;
      } else {
        requestBody.updateFiles = false;
      }

      if (formFieldsChanged) {
        const fieldsToProcess: FormFieldToProcess[] = [
          ...newFormFields.map((field) => ({
            field_label: field.field_label,
            field_type: field.field_type,
            required: field.required,
            editable: field.editable,
            edit_scope: field.editScope,
            condition_option_ids: field.conditions,
            options: buildOptionActions(field),
            config_json: fieldConfigJson(field),
            action: 'create' as const,
          })),
          ...updatedFormFields.map((field) => {
            const orig = originalFormFields.find((of) => of.id === field.id);
            return {
              id: field.id,
              field_label: field.field_label,
              required: field.required,
              editable: field.editable,
              edit_scope: field.editScope,
              condition_option_ids: field.conditions,
              options: buildOptionActions(field, orig),
              ...(field.field_type === TABLE_FIELD_TYPE
                ? { config_json: fieldConfigJson(field) }
                : {}),
              action: 'update' as const,
            };
          }),
          ...deletedFieldIds.map((id) => ({
            id,
            action: 'delete' as const,
          })),
        ];
        requestBody.formFields = fieldsToProcess;
        requestBody.updateFormFields = true;
      } else {
        requestBody.updateFormFields = false;
      }

      if (!processChanged && !tasksChanged && !filesChanged && !formFieldsChanged) {
        setUpdateMessage({ type: 'success', text: 'No se detectaron cambios para guardar' });
        setIsEditing(false);
        setEditedWorkflow(null);
        setEditedTasks([]);
        setEditedFiles([]);
        setEditedFormFields([]);
        return;
      }

      const response = await fetch('/api/requests-general/update-workflow-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Error al guardar los cambios');
      }

      const result = await response.json();

      setWorkflow(editedWorkflow);
      setTasks(editedTasks);
      setFiles(editedFiles);

      setUpdateMessage({
        type: 'success',
        text: result.message || 'Cambios guardados correctamente'
      });
      setIsEditing(false);
      setEditedWorkflow(null);
      setEditedTasks([]);
      setEditedFiles([]);
      setEditedFormFields([]);
      setOptionInputs({});
      fetchTasks(editedWorkflow.id);
      fetchFiles(editedWorkflow.id);
      fetchFields(editedWorkflow.id);
    } catch (err: unknown) {

      console.error('Error saving changes:', err);

      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Error al guardar los cambios';

      setUpdateMessage({
        type: 'error',
        text: errorMessage
      });
    }finally {
      setIsSaving(false);
    }
  };

  const openObserversModal = async () => {
    if (!workflow) return;
    setObserversModalOpened(true);
    try {
      const res = await fetch(
        `/api/requests-general/assign-viewer?id_process_category=${workflow.id}`
      );
      if (res.ok) {
        const data = await res.json();
        setObservers(Array.isArray(data.observers) ? data.observers : []);
        setObserverScopes(data.scopes && typeof data.scopes === 'object' ? data.scopes : {});
      }
    } catch (err) {
      console.error('Error al cargar observadores:', err);
    }
  };

  const openPreparersModal = async () => {
    if (!workflow) return;
    setPreparersModalOpened(true);
    try {
      const res = await fetch(
        `/api/requests-general/assign-preparer?id_process_category=${workflow.id}`
      );
      if (res.ok) {
        const data = await res.json();
        setPreparers(Array.isArray(data.preparers) ? data.preparers : []);
      }
    } catch (err) {
      console.error('Error al cargar preparadores documento:', err);
    }
  };

  const handleAsignViewer = async () => {
    if (!workflow) return;

    if (observers.length === 0) {
      toast.error('Selecciona al menos un usuario.');
      return;
    }

    try {
      setCreateLoading(true);
      setError(null);

      let response: Response;
      try {
        response = await fetch('/api/requests-general/assign-viewer', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            observers: observers.map((id) => ({ id, scope: observerScopes[id] || 'all' })),
            id_process_category: workflow.id,
          }),
        });
      } catch (networkErr) {
        console.error('Error de red al asignar el observador:', networkErr);
        setError('No se pudo asignar el observador. Intente de nuevo.');
        toast.error('No se pudo asignar el observador. Intente de nuevo.');
        return;
      }

      if (!response.ok) {
        let detail = '';
        try {
          const errorData = await response.json();
          detail = errorData.error || '';
        } catch {
        }
        console.error('Fallo al asignar el observador:', detail);
        setError('No se pudo asignar el observador. Intente de nuevo.');
        toast.error('No se pudo asignar el observador. Intente de nuevo.');
        return;
      }

      toast.success('Observadores asignados correctamente.');
      setObserversModalOpened(false);
    } finally {
      setCreateLoading(false);
    }
  };

  const handleAssignPreparers = async () => {
    if (!workflow) return;

    try {
      setCreateLoading(true);
      setError(null);

      let response: Response;
      try {
        response = await fetch('/api/requests-general/assign-preparer', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            preparers,
            id_process_category: workflow.id,
          }),
        });
      } catch (networkErr) {
        console.error('Error de red al asignar preparadores:', networkErr);
        setError('No se pudo asignar preparadores documento. Intente de nuevo.');
        toast.error('No se pudo asignar preparadores documento. Intente de nuevo.');
        return;
      }

      if (!response.ok) {
        let detail = '';
        try {
          const errorData = await response.json();
          detail = errorData.error || '';
        } catch {
        }
        console.error('Fallo al asignar preparadores:', detail);
        setError('No se pudo asignar preparadores documento. Intente de nuevo.');
        toast.error('No se pudo asignar preparadores documento. Intente de nuevo.');
        return;
      }

      toast.success(
        preparers.length > 0
          ? 'Preparadores documento asignados correctamente.'
          : 'Lista de preparadores documento vaciada.'
      );
      setPreparersModalOpened(false);
    } finally {
      setCreateLoading(false);
    }
  };

  const getActiveColor = (active: number) => {
    return active === 1 ? 'green' : 'gray';
  };

  const getActiveText = (active: number) => {
    return active === 1 ? 'Activo' : 'Inactivo';
  };

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'pendiente':
        return 'yellow';
      case 'en progreso':
        return 'blue';
      case 'completado':
        return 'green';
      case 'cancelado':
        return 'red';
      default:
        return 'gray';
    }
  };

  const costCenters = [
    'Abastecimiento y Comex',
    'Asuntos Regulatorios',
    'Diseño Grafico',
    'Oficial de Cumplimiento',
    'Operaciones y Finanzas',
    'Planeación',
    'Dirección General',
    'Proyectos',
    'SST',
    'Talento Humano',
    'Tecnica',
    'Tecnología'
  ];

  const getCostCenter = (cost_center?: string) => {
    if (!cost_center) return 'N/A';
    return costCenters.includes(cost_center) ? cost_center : 'Otro';
  };

  const getBreadcrumbHref = (from: string) => {
    switch (from) {
      // Workflow administration: go back to its list, which keeps filters and search.
      case 'admin-workflow':
        return '/process/request-general/admin-workflow';
      case 'workflows':
        return '/process/request-general/workflows';
      default:
        return '/process/request-general/workflows';
    }
  };

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    { title: 'Flujos de Trabajo', href: getBreadcrumbHref(from) },
    { title: 'Detalle del Flujo', href: '#' },
  ].map((item, index) =>
    item.href !== '#' ? (
      <Link key={index} href={item.href} passHref>
        <Anchor component='span' className='hover:text-blue-6 transition-colors'>
          {item.title}
        </Anchor>
      </Link>
    ) : (
      <span key={index} className='text-[var(--mantine-color-dimmed)]'>
        {item.title}
      </span>
    )
  );

  if (loading) {
    return (
      <div className='flex items-center justify-center' style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
        <div className='text-center'>
          <div className='animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4'></div>
          <Text size='lg'>Cargando detalles del flujo de trabajo...</Text>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className='flex items-center justify-center' style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
        <Card shadow='sm' p='xl' radius='md' withBorder className='max-w-md'>
          <Alert icon={<IconAlertCircle size={20} />} title='Error' color='red' mb='md'>
            {error}
          </Alert>
          <Button
            fullWidth
            onClick={() => router.push(getBreadcrumbHref(from))}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver a Flujos de Trabajo
          </Button>
        </Card>
      </div>
    );
  }

  if (!workflow) {
    return (
      <div className='flex items-center justify-center' style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
        <Card shadow='sm' p='xl' radius='md' withBorder className='max-w-md'>
          <Text size='lg' fw={500} mb='md' className='text-center'>
            Flujo de trabajo no encontrado
          </Text>
          <Button
            fullWidth
            onClick={() => router.push(getBreadcrumbHref(from))}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver a Flujos de Trabajo
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-4 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='6'>
          <Breadcrumbs separator={<IconChevronRight size={14} />} className='mb-3 sm:mb-4 flex-wrap'>
            {breadcrumbItems}
          </Breadcrumbs>

          <Flex
            direction={{ base: 'column', sm: 'row' }}
            justify='space-between'
            align={{ base: 'flex-start', sm: 'center' }}
            gap='sm'
          >
            <div className='min-w-0'>
              <Title
                order={1}
                fz={{ base: '1.125rem', sm: '1.75rem' }}
                lh={1.25}
                className='font-bold mb-1 flex items-center gap-2 sm:gap-3'
              >
                <IconProgress className='text-blue-6 shrink-0 w-5 h-5 sm:w-7 sm:h-7' />
                <span>Flujo de Trabajo #{workflow.id}</span>
              </Title>
              <Text fz={{ base: 'sm', sm: 'md' }} c='dimmed'>
                {workflow.process}
              </Text>
            </div>

            <Group>
              <Button
                variant='light'
                leftSection={<IconEye size={16} />}
                onClick={openObserversModal}
              >
                Observadores{observers.length > 0 ? ` (${observers.length})` : ''}
              </Button>
              <Button
                variant='light'
                color='teal'
                leftSection={<IconFileText size={16} />}
                onClick={openPreparersModal}
              >
                Preparadores documento
                {preparers.length > 0 ? ` (${preparers.length})` : ''}
              </Button>
              <Button
                variant='light'
                color='violet'
                leftSection={<IconGavel size={16} />}
                onClick={() => setValidatorsModalOpened(true)}
              >
                Validadores documento
                {validatorsCount > 0 ? ` (${validatorsCount})` : ''}
              </Button>
              <Badge color={getActiveColor(workflow.active)} size='lg' radius='sm' variant='light'>
                {getActiveText(workflow.active)}
              </Badge>
            </Group>
          </Flex>
        </Card>

        <Grid gutter='lg'>
          <Grid.Col span={{ base: 12, lg: 4 }}>
            <Stack gap='lg'>
              <Card
                shadow='sm'
                p='xl'
                radius='md'
                withBorder
                style={{ backgroundColor: 'var(--mantine-color-indigo-light)' }}
              >
                <Group mb='md'>
                  <Box
                    className='bg-indigo-500 p-2 rounded-lg'
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <IconCategory size={24} color='white' />
                  </Box>
                  <Title order={2} className='text-indigo-700'>
                    Categoría
                  </Title>
                </Group>

                <Stack gap='md'>
                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Group>
                        <IconBuilding size={18} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        <Text size='sm' c='dimmed' fw={500}>
                          Empresa
                        </Text>
                      </Group>
                      <Text size='lg' fw={600}>
                        {workflow.company}
                      </Text>
                    </Stack>
                  </Card>

                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Group>
                        <IconCategory size={18} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        <Text size='sm' c='dimmed' fw={500}>
                          Nombre de Categoría
                        </Text>
                      </Group>
                      <Text size='lg' fw={600}>
                        {workflow.category}
                      </Text>
                    </Stack>
                  </Card>
                </Stack>
              </Card>

              <Flex justify='center' align='center'>
                <FlowConnector height={32} tone={isEditing ? 'editing' : 'ok'} />
              </Flex>

              <Card
                shadow='sm'
                p='xl'
                radius='md'
                withBorder
                style={{ backgroundColor: 'var(--mantine-color-teal-light)' }}
              >
                <Group mb='md'>
                  <Box
                    className='bg-teal-500 p-2 rounded-lg'
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <IconProgress size={24} color='white' />
                  </Box>
                  <Title order={2} className='text-teal-700'>
                    Proceso
                  </Title>
                </Group>

                <Stack gap='md'>
                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Group>
                        <IconProgress size={18} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        <Text size='sm' c='dimmed' fw={500}>
                          Nombre del Proceso
                        </Text>
                      </Group>
                      <Text size='lg' fw={600}>
                        {workflow.process}
                      </Text>
                    </Stack>
                  </Card>

                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Group>
                        <IconUserCheck size={18} style={{ color: 'var(--mantine-color-dimmed)' }} />
                        <Text size='sm' c='dimmed' fw={500}>
                          Usuario Asignado al Proceso
                        </Text>
                      </Group>
                      {isEditing ? (
                        <Select
                          value={editedWorkflow?.id_assigned_process_category || ''}
                          onChange={(value) =>
                            setEditedWorkflow((prev) =>
                              prev ? { ...prev, id_assigned_process_category: value || '' } : prev
                            )
                          }
                          data={users}
                          placeholder='Seleccionar usuario'
                          searchable
                          clearable
                        />
                      ) : (
                        <Text size='lg' fw={600}>
                          {workflow.assigned_process_category}
                        </Text>
                      )}
                    </Stack>
                  </Card>

                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Text size='sm' c='dimmed' fw={500}>
                        Descripción
                      </Text>
                      {isEditing ? (
                        <Textarea
                          value={editedWorkflow?.description || ''}
                          onChange={(e) =>
                            setEditedWorkflow((prev) =>
                              prev ? { ...prev, description: e.target.value } : prev
                            )
                          }
                          placeholder='Ingrese la descripción'
                          minRows={3}
                          autosize
                        />
                      ) : (
                        <Text size='md' className='whitespace-pre-line'>
                          {workflow.description || 'Sin descripción'}
                        </Text>
                      )}
                    </Stack>
                  </Card>

                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Text size='sm' c='dimmed' fw={500}>
                        Activo
                      </Text>
                      {isEditing && canEditActive ? (
                        <Switch
                          checked={editedWorkflow?.active === 1}
                          onChange={(e) =>
                            setEditedWorkflow((prev) =>
                              prev ? { ...prev, active: e.target.checked ? 1 : 0 } : prev
                            )
                          }
                          label={editedWorkflow?.active === 1 ? 'Sí' : 'No'}
                          color='green'
                        />
                      ) : (
                        <Stack gap={4}>
                          <Group gap='xs'>
                            {workflow.active === 1 ? (
                              <>
                                <IconCheck size={18} className='text-green-500' />
                                <Badge color='green' size='lg' variant='light'>
                                  Sí
                                </Badge>
                              </>
                            ) : (
                              <>
                                <IconX size={18} style={{ color: 'var(--mantine-color-dimmed)' }} />
                                <Badge color='gray' size='lg' variant='light'>
                                  No
                                </Badge>
                              </>
                            )}
                          </Group>
                          {isEditing && !canEditActive && (
                            <Text size='xs' c='dimmed'>
                              Solo un administrador puede modificar este campo.
                            </Text>
                          )}
                        </Stack>
                      )}
                    </Stack>
                  </Card>

                  {/* SLA (ANS) of the subprocess: own load/save, independent of the edit mode. */}
                  <ProcessSlaCard processId={workflow.id} />

                  <ProcessBlockCard
                    processId={workflow.id}
                    label={[workflow.process, workflow.company].filter(Boolean).join(' · ')}
                    isExternal={Boolean(workflow.is_external)}
                    active={workflow.active === 1}
                    onChanged={() => setFlowLogVersion((v) => v + 1)}
                  />

                  <ProcessAccessCard processId={workflow.id} refreshKey={flowLogVersion} />

                  <OptionRulesCard processId={workflow.id} />

                  <LinkedTasksCard processId={workflow.id} />

                  <FollowupsCard processId={workflow.id} />

                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Text size='sm' c='dimmed' fw={500}>
                        Programar nueva solicitud al resolver
                      </Text>
                      {isEditing ? (
                        <Switch
                          checked={Boolean(editedWorkflow?.allows_follow_up_schedule)}
                          onChange={(e) =>
                            setEditedWorkflow((prev) =>
                              prev
                                ? { ...prev, allows_follow_up_schedule: e.target.checked }
                                : prev
                            )
                          }
                          label='Al resolver una solicitud se puede programar otra (una vez o periódica)'
                          color='teal'
                        />
                      ) : (
                        <Group gap='xs'>
                          <Badge
                            color={workflow.allows_follow_up_schedule ? 'teal' : 'gray'}
                            size='lg'
                            variant='light'
                          >
                            {workflow.allows_follow_up_schedule ? 'Habilitado' : 'Deshabilitado'}
                          </Badge>
                        </Group>
                      )}
                    </Stack>
                  </Card>

                  {/* Formulario externo: expone este flujo en una página pública SIN login. */}
                  <Card withBorder radius='md' p='md'>
                    <Stack gap='sm'>
                      <Text size='sm' c='dimmed' fw={500}>
                        Formulario externo
                      </Text>
                      {isEditing ? (
                        <Switch
                          checked={Boolean(editedWorkflow?.is_external)}
                          onChange={(e) =>
                            setEditedWorkflow((prev) =>
                              prev ? { ...prev, is_external: e.target.checked } : prev
                            )
                          }
                          label='Acceso sin login (página pública)'
                          color='green'
                        />
                      ) : (
                        <Group gap='xs'>
                          {workflow.is_external ? (
                            <Badge color='green' size='lg' variant='light'>
                              Habilitado
                            </Badge>
                          ) : (
                            <Badge color='gray' size='lg' variant='light'>
                              Deshabilitado
                            </Badge>
                          )}
                        </Group>
                      )}
                      {(isEditing ? editedWorkflow?.is_external : workflow.is_external) && (
                        <Stack gap={4}>
                          <Text size='xs' c='dimmed'>
                            URL pública del formulario (sin login):
                          </Text>
                          <Group gap='xs' wrap='nowrap'>
                            <Text
                              size='sm'
                              style={{ wordBreak: 'break-all', fontFamily: 'monospace' }}
                            >
                              {typeof window !== 'undefined'
                                ? `${window.location.origin}/formulario-externo/${workflow.id}`
                                : `/formulario-externo/${workflow.id}`}
                            </Text>
                            <CopyButton
                              value={
                                typeof window !== 'undefined'
                                  ? `${window.location.origin}/formulario-externo/${workflow.id}`
                                  : `/formulario-externo/${workflow.id}`
                              }
                            >
                              {({ copied, copy }) => (
                                <Button
                                  size='xs'
                                  variant='light'
                                  color={copied ? 'green' : 'blue'}
                                  onClick={copy}
                                >
                                  {copied ? 'Copiada' : 'Copiar'}
                                </Button>
                              )}
                            </CopyButton>
                          </Group>
                        </Stack>
                      )}
                    </Stack>
                  </Card>
                </Stack>
              </Card>
            </Stack>
          </Grid.Col>

          <Grid.Col span={{ base: 12, lg: 8 }}>
            {/* Diagrama visual del flujo deshabilitado temporalmente (2026-09-02) — se veía
                desordenado (ramas cruzadas) a criterio de producto. Pendiente rediseño.
                La data de tareas (tasks) sigue igual; solo se quitó la renderización visual.
            {tasks.length > 0 && (
              <Card shadow='sm' p='xl' radius='md' withBorder mb='lg'>
                <Group mb='md'>
                  <Box
                    className='bg-indigo-500 p-2 rounded-lg'
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <IconProgress size={24} color='white' />
                  </Box>
                  <Title order={2} className='text-indigo-700'>
                    Diagrama del Flujo
                  </Title>
                </Group>
                <WorkflowDiagram
                  tasks={tasks.map((t, i) => ({
                    id: t.id,
                    task: t.task,
                    display_order: t.display_order ?? i,
                  }))}
                />
              </Card>
            )}
            */}
            <Card
              shadow='sm'
              p='xl'
              radius='md'
              withBorder
              className='h-full'
              style={{ backgroundColor: 'var(--mantine-color-orange-light)' }}
            >
              <Group mb='md' justify='space-between'>
                <Group>
                  <Box
                    className='bg-amber-500 p-2 rounded-lg'
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <IconListCheck size={24} color='white' />
                  </Box>
                  <Title order={2} className='text-amber-700'>
                    Flujo de Actividades
                  </Title>
                </Group>
                <Group>
                  {workflow?.id ? <BotonMejoraContinua idProcessCategory={workflow.id} /> : null}
                  <Badge color='amber' size='lg' variant='light'>
                    {isEditing ? editedTasks.length : tasks.length} {((isEditing ? editedTasks.length : tasks.length) === 1) ? 'tarea' : 'tareas'}
                  </Badge>
                  {isEditing && (
                    <Button
                      size='sm'
                      leftSection={<IconPlus size={16} />}
                      onClick={() => setAddTaskModalOpened(true)}
                      color='blue'
                      variant='light'
                    >
                      Agregar Tarea
                    </Button>
                  )}
                </Group>
              </Group>

              <LoadingOverlay
                visible={loadingTasks}
                zIndex={1000}
                overlayProps={{ radius: 'sm', blur: 2 }}
              />

              {(isEditing ? editedTasks.length === 0 : tasks.length === 0) && !loadingTasks ? (
                <Alert
                  icon={<IconAlertCircle size={16} />}
                  title='Sin tareas'
                  color='gray'
                  variant='light'
                >
                  Este flujo de trabajo no tiene tareas asignadas.
                  {isEditing && (
                    <Button
                      size='xs'
                      mt='sm'
                      leftSection={<IconPlus size={14} />}
                      onClick={() => setAddTaskModalOpened(true)}
                      color='blue'
                      variant='light'
                    >
                      Agregar primera tarea
                    </Button>
                  )}
                </Alert>
              ) : (
                <ScrollArea>
                  <div className='space-y-0'>
                    {(isEditing ? editedTasks : tasks).map((task, index, list) => {
                      const condKey = (c: number[]) => [...(c || [])].sort((a, b) => a - b).join(',');
                      // Condición del objeto: opciones del formulario (lo de siempre) o, en una Tarea SAP,
                      // el resultado de la autorización anterior («si se rechaza», «si se envía a cotizar»).
                      const sapWhen = (t: Task) =>
                        t.task_kind === 'sap_executor' && t.sap_trigger && t.sap_trigger !== 'on_execute' ? t.sap_trigger : '';
                      const fullKey = (t: Task) => `${condKey(t.conditions)}|${sapWhen(t)}`;
                      const hasCond = task.conditions.length > 0 || Boolean(sapWhen(task));
                      const startsCond = hasCond && (index === 0 || fullKey(list[index - 1]) !== fullKey(task));
                      const sapWhenLabel = sapWhen(task)
                        ? task.sap_trigger === 'on_reject'
                          ? 'la autorización anterior se rechaza'
                          : 'la autorización anterior se envía a cotizar'
                        : '';
                      const condLabel = [task.conditions.length > 0 ? conditionLabelsView(task.conditions) : '', sapWhenLabel]
                        .filter(Boolean)
                        .join(' y ');
                      return (
                      <div key={task.id} className='relative' style={hasCond ? { marginLeft: 32, paddingLeft: 12, borderLeft: '3px solid var(--mantine-color-grape-4)' } : undefined}>
                        {startsCond && (
                          <ConditionalObject
                            label={condLabel}
                            note={sapWhenLabel ? 'si no se cumple, la tarea queda Omitida' : undefined}
                          />
                        )}
                        <Card
                          id={`tarea-flujo-${task.id}`}
                          shadow='sm'
                          p='md'
                          radius='lg'
                          withBorder
                          style={resaltada === task.id ? { outline: '3px solid var(--mantine-color-teal-5)', outlineOffset: 2 } : undefined}
                          className={`
                            transition-all duration-200 ease-in-out
                            ${
                              task.active === 1 && task.task_kind === 'sap_executor'
                                ? 'bg-[var(--mantine-color-body)] border-blue-400 hover:border-blue-500 hover:shadow-md'
                                : task.active === 1
                                ? 'bg-[var(--mantine-color-body)] border-amber-300 hover:border-amber-400 hover:shadow-md'
                                : 'bg-[var(--mantine-color-default)] border-[var(--mantine-color-default-border)] opacity-75'
                            }
                            ${task.id < 0 ? 'border-blue-400 border-dashed' : ''}
                          `}
                        >
                          <Grid>
                            <Grid.Col span={{ base: 12, md: 1 }}>
                              <div
                                className={`
                                  w-12 h-12 rounded-full flex items-center justify-center
                                  transition-all duration-200
                                  ${
                                    task.active !== 1
                                      ? 'bg-gray-300 text-gray-600'
                                      : task.task_kind === 'sap_executor'
                                        ? 'bg-blue-600 text-white shadow-lg shadow-blue-200'
                                        : 'bg-amber-500 text-white shadow-lg shadow-amber-200'
                                  }
                                `}
                              >
                                <Text size='lg' fw={700}>
                                  {index + 1}
                                </Text>
                              </div>
                            </Grid.Col>

                            <Grid.Col span={{ base: 12, md: 10 }}>
                              <Stack gap='xs'>
                                <Group justify='space-between' align='flex-start'>
                                  <div style={{ flex: 1 }}>
                                    {isEditing ? (
                                      <>
                                      <TextInput
                                        value={editedTasks[index]?.task || ''}
                                        onChange={(e) => {
                                          const newTasks = [...editedTasks];
                                          newTasks[index] = { ...newTasks[index], task: e.target.value };
                                          setEditedTasks(newTasks);
                                        }}
                                        placeholder='Nombre de la tarea'
                                      />
                                      {editedTasks[index]?.task_kind === 'sap_executor' && (
                                        <Box mt='xs'>
                                          <SapTaskActionPicker
                                            value={editedTasks[index]?.sap_action_key || ''}
                                            onChange={(v) => {
                                              setEditedTasks((prev) => {
                                                const newTasks = [...prev];
                                                newTasks[index] = { ...newTasks[index], sap_action_key: v };
                                                return newTasks;
                                              });
                                            }}
                                            trigger={editedTasks[index]?.sap_trigger ?? 'on_execute'}
                                            onTriggerChange={(t) => {
                                              setEditedTasks((prev) => {
                                                const newTasks = [...prev];
                                                newTasks[index] = { ...newTasks[index], sap_trigger: t as Task['sap_trigger'] };
                                                return newTasks;
                                              });
                                            }}
                                          />
                                        </Box>
                                      )}
                                      </>
                                    ) : (
                                      <Group gap='xs'>
                                        <Text size='md' fw={600} className='mb-1'>
                                          {task.task}
                                        </Text>
                                        {task.is_sequential && (
                                          <Badge color='indigo' variant='light' size='sm'>
                                            Secuencial
                                          </Badge>
                                        )}
                                        {task.is_authorization && (
                                          <Badge color='teal' variant='light' size='sm'>
                                            {task.type_authorization_label || 'Autorización'}
                                          </Badge>
                                        )}
                                        {task.task_kind === 'sap_executor' && (
                                          <SapTaskCardInfo actionKey={task.sap_action_key} />
                                        )}
                                        {task.task_kind === 'doc_template' && (
                                          <TaskDocTemplateCardInfo
                                            idTask={task.id}
                                            onConfigure={() => setDocTemplateTask({ id: task.id, task: task.task })}
                                          />
                                        )}

                                        {task.id_linked_process && (
                                          <Badge color='grape' variant='light' size='sm' styles={{ root: { textTransform: 'none' } }}>
                                            Flujo: {task.linked_process_label || linkedProcessOptions.find((o) => o.value === String(task.id_linked_process))?.label || 'Vinculado'}
                                          </Badge>
                                        )}
                                        {task.closes_request && (
                                          <Badge color='red' variant='light' size='sm'>
                                            Cierra la solicitud
                                          </Badge>
                                        )}
                                      </Group>
                                    )}
                                  </div>
                                  {isEditing && (
                                    <Group gap={4} wrap='nowrap'>
                                      <ActionIcon
                                        variant='subtle'
                                        color='gray'
                                        onClick={() => moveEditedTask(index, -1)}
                                        disabled={index === 0}
                                        title='Subir'
                                      >
                                        <IconChevronUp size={18} />
                                      </ActionIcon>
                                      <ActionIcon
                                        variant='subtle'
                                        color='gray'
                                        onClick={() => moveEditedTask(index, 1)}
                                        disabled={index === editedTasks.length - 1}
                                        title='Bajar'
                                      >
                                        <IconChevronDown size={18} />
                                      </ActionIcon>
                                      <ActionIcon
                                        color='red'
                                        variant='subtle'
                                        size='lg'
                                        onClick={() => handleRemoveTask(task.id)}
                                        title='Eliminar tarea'
                                      >
                                        <IconTrash size={18} />
                                      </ActionIcon>
                                    </Group>
                                  )}
                                </Group>

                                {isEditing && (
                                  <Checkbox
                                    label='Secuencial: requiere que la tarea anterior esté resuelta'
                                    checked={editedTasks[index]?.is_sequential || false}
                                    onChange={(e) => {
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        is_sequential: e.currentTarget.checked,
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                  />
                                )}

                                {isEditing && (
                                  <Checkbox
                                    label='Al resolver esta tarea, cerrar la solicitud'
                                    checked={editedTasks[index]?.closes_request || false}
                                    onChange={(e) => {
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        closes_request: e.currentTarget.checked,
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                  />
                                )}

                                {isEditing && (
                                  <Checkbox
                                    label='Tarea de autorización'
                                    checked={editedTasks[index]?.is_authorization || false}
                                    disabled={Boolean(editedTasks[index]?.id_linked_process)}
                                    onChange={(e) => {
                                      const checked = e.currentTarget.checked;
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        is_authorization: checked,
                                        type_authorization: checked
                                          ? newTasks[index].type_authorization
                                          : null,
                                        type_authorization_label: checked
                                          ? newTasks[index].type_authorization_label
                                          : null,
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                  />
                                )}

                                {isEditing && editedTasks[index]?.is_authorization && (
                                  <Select
                                    label='Tipo de autorización'
                                    placeholder='Seleccione el tipo'
                                    data={authorizationTypeOptions}
                                    value={
                                      editedTasks[index]?.type_authorization != null
                                        ? String(editedTasks[index].type_authorization)
                                        : null
                                    }
                                    onChange={(value) => {
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        type_authorization: value ? Number(value) : null,
                                        type_authorization_label:
                                          authorizationTypeOptions.find((o) => o.value === value)?.label ?? null,
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                    searchable
                                    withAsterisk
                                    error={
                                      editedTasks[index]?.is_authorization &&
                                      editedTasks[index]?.type_authorization == null
                                        ? 'Selecciona el tipo de autorización'
                                        : undefined
                                    }
                                    maw={400}
                                  />
                                )}

                                {isEditing && !editedTasks[index]?.is_authorization && (
                                  <Select
                                    mt='sm'
                                    label='Lanza otro flujo (opcional)'
                                    placeholder='Sin flujo vinculado'
                                    data={linkedProcessOptions}
                                    value={
                                      editedTasks[index]?.id_linked_process != null
                                        ? String(editedTasks[index].id_linked_process)
                                        : null
                                    }
                                    onChange={(value) => {
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        id_linked_process: value ? Number(value) : null,
                                        linked_process_label:
                                          linkedProcessOptions.find((o) => o.value === value)?.label ?? null,
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                    searchable
                                    clearable
                                    description='Al crearse esta tarea, su asignado deberá crear una solicitud de este flujo; la tarea se cerrará al cerrarse esa solicitud.'
                                    error={
                                      editedTasks[index]?.id_linked_process && !editedTasks[index]?.id_assigned_user
                                        ? 'La tarea vinculada requiere un asignado'
                                        : undefined
                                    }
                                    maw={400}
                                  />
                                )}

                                {isEditing && allOptionsData.length > 0 && (
                                  <MultiSelect
                                    mt='sm'
                                    label='Ejecutar esta tarea solo si se elige'
                                    placeholder='Siempre (sin condición)'
                                    data={allOptionsData}
                                    value={(editedTasks[index]?.conditions || []).map((c) => c.toString())}
                                    onChange={(value) => {
                                      const newTasks = [...editedTasks];
                                      newTasks[index] = {
                                        ...newTasks[index],
                                        conditions: value.map((v) => parseInt(v)),
                                      };
                                      setEditedTasks(newTasks);
                                    }}
                                    clearable
                                    searchable
                                    leftSection={<IconTag size={16} />}
                                  />
                                )}

                                <Grid mt='sm'>
                                  <Grid.Col span={{ base: 12, sm: 4 }}>
                                    <div className='rounded-lg p-3 transition-colors duration-200' style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                                      <Group gap='xs' mb='1'>
                                        <IconUserCheck size={16} style={{ color: 'var(--mantine-color-dimmed)' }} />
                                        <Text size='xs' c='dimmed' fw={500} className='uppercase'>
                                          Asignado a
                                        </Text>
                                      </Group>
                                      {isEditing ? (
                                        <Select
                                          value={editedTasks[index]?.id_assigned_user || ''}
                                          onChange={(value) => {
                                            const newTasks = [...editedTasks];
                                            newTasks[index] = { ...newTasks[index], id_assigned_user: value || '' };
                                            setEditedTasks(newTasks);
                                          }}
                                          data={users}
                                          placeholder='Seleccionar usuario'
                                          searchable
                                          clearable
                                          size='sm'
                                        />
                                      ) : (
                                        <Text size='sm' fw={500}>
                                          {task.assigned_user || 'Sin asignar'}
                                        </Text>
                                      )}
                                    </div>
                                  </Grid.Col>

                                  <Grid.Col span={{ base: 12, sm: 4 }}>
                                    <div className='rounded-lg p-3 transition-colors duration-200' style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                                      <Group gap='xs' mb='1'>
                                        <IconCoin size={16} className='text-green-600' />
                                        <Text size='xs' c='dimmed' fw={500} className='uppercase'>
                                          Costo
                                        </Text>
                                      </Group>
                                      {isEditing ? (
                                        <NumberInput
                                          value={editedTasks[index]?.cost || 0}
                                          onChange={(value) => {
                                            const newTasks = [...editedTasks];
                                            newTasks[index] = { ...newTasks[index], cost: Number(value) || 0 };
                                            setEditedTasks(newTasks);
                                          }}
                                          placeholder='Sin . o ,'
                                          min={0}
                                          size='sm'
                                          thousandSeparator="."
                                          decimalSeparator=","
                                          hideControls
                                        />
                                      ) : (
                                        <Text size='sm' fw={600} c='green.7'>
                                          {task.cost ? `$${task.cost.toLocaleString('es-CO')}` : '$0'}
                                        </Text>
                                      )}
                                    </div>
                                  </Grid.Col>

                                  <Grid.Col span={{ base: 12, sm: 4 }}>
                                    <div className='rounded-lg p-3 transition-colors duration-200' style={{ backgroundColor: 'var(--mantine-color-default)' }}>
                                      <Group gap='xs' mb='1'>
                                        <IconMapPin size={16} style={{ color: 'var(--mantine-color-dimmed)' }} />
                                        <Text size='xs' c='dimmed' fw={500} className='uppercase'>
                                          Centro de Costo
                                        </Text>
                                      </Group>
                                      {isEditing ? (
                                        <Select
                                          value={editedTasks[index]?.cost_center || ''}
                                          onChange={(value) => {
                                            const newTasks = [...editedTasks];
                                            newTasks[index] = { ...newTasks[index], cost_center: value || '' };
                                            setEditedTasks(newTasks);
                                          }}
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
                                          placeholder='Seleccione el centro de costo'
                                          searchable
                                          clearable
                                          size='sm'
                                        />
                                      ) : (
                                        <Text size='sm' fw={500}>
                                          {getCostCenter(task.cost_center) || 'N/A'}
                                        </Text>
                                      )}
                                    </div>
                                  </Grid.Col>
                                </Grid>
                              </Stack>
                            </Grid.Col>
                          </Grid>
                        </Card>

                        {index < (isEditing ? editedTasks.length : tasks.length) - 1 && (
                          <div className='flex justify-center py-3'>
                            <FlowConnector active={task.active === 1} tone={isEditing ? 'editing' : 'ok'} />
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              )}
            </Card>
          </Grid.Col>
        </Grid>

        <Card
          shadow='sm'
          p='xl'
          radius='md'
          withBorder
          mt='6'
          style={{ backgroundColor: 'var(--mantine-color-indigo-light)' }}
        >
          <Group mb='md' justify='space-between'>
            <Group>
              <Box
                className='bg-indigo-500 p-2 rounded-lg'
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <IconTag size={24} color='white' />
              </Box>
              <div>
                <Title order={2} className='text-indigo-700'>
                  Campos condicionales
                </Title>
                <Text size='sm' c='dimmed'>
                  Campos tipo lista cuyas opciones pueden condicionar qué archivos se piden.
                </Text>
              </div>
            </Group>
            <Group>
              <Badge color='indigo' size='lg' variant='light'>
                {(isEditing ? editedFormFields.length : formFields.length)}{' '}
                {(isEditing ? editedFormFields.length : formFields.length) === 1 ? 'campo' : 'campos'}
              </Badge>
              {isEditing && (
                <Button
                  size='sm'
                  leftSection={<IconPlus size={16} />}
                  onClick={handleAddFormField}
                  color='blue'
                  variant='light'
                >
                  Agregar Campo
                </Button>
              )}
            </Group>
          </Group>

          <LoadingOverlay
            visible={loadingFields}
            zIndex={1000}
            overlayProps={{ radius: 'sm', blur: 2 }}
          />

          {(isEditing ? editedFormFields.length === 0 : formFields.length === 0) && !loadingFields ? (
            <Alert
              icon={<IconAlertCircle size={16} />}
              title='Sin campos condicionales'
              color='gray'
              variant='light'
            >
              Este proceso no tiene campos condicionales.
              {isEditing && (
                <Button
                  size='xs'
                  mt='sm'
                  leftSection={<IconPlus size={14} />}
                  onClick={handleAddFormField}
                  color='blue'
                  variant='light'
                >
                  Agregar primer campo
                </Button>
              )}
            </Alert>
          ) : (
            <Stack gap='sm'>
              {(isEditing ? editedFormFields : formFields).map((field, fieldIndex) => (
                <Card key={field.id} withBorder radius='md' p='md'>
                  {isEditing ? (
                    <Stack gap='sm'>
                      <Group align='flex-end' wrap='nowrap'>
                        <TextInput
                          label='Nombre del campo'
                          placeholder='Ej. Tipo de cliente'
                          value={editedFormFields[fieldIndex]?.field_label || ''}
                          onChange={(e) => {
                            const next = [...editedFormFields];
                            next[fieldIndex] = { ...next[fieldIndex], field_label: e.target.value };
                            setEditedFormFields(next);
                          }}
                          style={{ flex: 1 }}
                        />
                        {field.id < 0 ? (
                          <Select
                            label='Tipo'
                            data={FIELD_TYPE_SELECT_DATA}
                            value={editedFormFields[fieldIndex]?.field_type || 'select'}
                            onChange={(value) => {
                              const next = [...editedFormFields];
                              next[fieldIndex] = {
                                ...next[fieldIndex],
                                field_type: value || 'select',
                              };
                              setEditedFormFields(next);
                            }}
                            allowDeselect={false}
                            w={150}
                          />
                        ) : (
                          <Badge color='grape' variant='light' size='lg' mb={6}>
                            {FIELD_TYPE_LABELS[field.field_type] || 'Lista'}
                          </Badge>
                        )}
                        <Checkbox
                          label='Obligatorio'
                          checked={editedFormFields[fieldIndex]?.required || false}
                          onChange={(e) => {
                            const next = [...editedFormFields];
                            next[fieldIndex] = {
                              ...next[fieldIndex],
                              required: e.currentTarget.checked,
                            };
                            setEditedFormFields(next);
                          }}
                          mb={8}
                        />
                        <Checkbox
                          label='Editable en proceso'
                          checked={editedFormFields[fieldIndex]?.editable || false}
                          onChange={(e) => {
                            const next = [...editedFormFields];
                            next[fieldIndex] = {
                              ...next[fieldIndex],
                              editable: e.currentTarget.checked,
                            };
                            setEditedFormFields(next);
                          }}
                          mb={8}
                        />
                        {editedFormFields[fieldIndex]?.editable && (
                          <Select
                            label='Quién puede editar'
                            size='xs'
                            w={280}
                            allowDeselect={false}
                            data={[
                              { value: 'anyone', label: 'Quien pueda abrir la solicitud' },
                              { value: 'reviewer', label: 'Agente de IA y quien tenga la tarea' },
                            ]}
                            value={editedFormFields[fieldIndex]?.editScope || 'anyone'}
                            onChange={(value) => {
                              const next = [...editedFormFields];
                              next[fieldIndex] = {
                                ...next[fieldIndex],
                                editScope: value === 'reviewer' ? 'reviewer' : 'anyone',
                              };
                              setEditedFormFields(next);
                            }}
                            mb={4}
                          />
                        )}
                        <ActionIcon
                          color='red'
                          variant='subtle'
                          size='lg'
                          onClick={() => handleRemoveFormField(field.id)}
                          title='Eliminar campo'
                          mb={4}
                        >
                          <IconTrash size={18} />
                        </ActionIcon>
                      </Group>

                      {field.field_type === 'select' ? (
                        <>
                          <Group gap='xs'>
                            {field.options.length === 0 ? (
                              <Text size='sm' c='dimmed'>
                                Sin opciones aún.
                              </Text>
                            ) : (
                              field.options.map((o) => (
                                <Badge
                                  key={o.id}
                                  variant='light'
                                  color='blue'
                                  size='lg'
                                  styles={{ root: { textTransform: 'none' } }}
                                  rightSection={
                                    <ActionIcon
                                      size='xs'
                                      variant='transparent'
                                      color='red'
                                      onClick={() => handleRemoveOption(field.id, o.id)}
                                      title='Quitar opción'
                                    >
                                      <IconX size={12} />
                                    </ActionIcon>
                                  }
                                >
                                  {o.option_label}
                                </Badge>
                              ))
                            )}
                          </Group>

                          <Group gap='xs'>
                            <TextInput
                              placeholder='Nueva opción (ej. Contado)'
                              value={optionInputs[field.id] || ''}
                              onChange={(e) =>
                                setOptionInputs((prev) => ({ ...prev, [field.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddOption(field.id);
                                }
                              }}
                              style={{ flex: 1 }}
                            />
                            <Button
                              variant='light'
                              onClick={() => handleAddOption(field.id)}
                              leftSection={<IconPlus size={16} />}
                              disabled={!(optionInputs[field.id] || '').trim()}
                            >
                              Opción
                            </Button>
                          </Group>
                        </>
                      ) : field.field_type === TABLE_FIELD_TYPE ? (
                        <TableColumnsEditor
                          columns={field.columns}
                          onChange={(cols) => setFieldColumns(field.id, cols)}
                        />
                      ) : (
                        <Text size='sm' c='dimmed'>
                          Campo de {(FIELD_TYPE_LABELS[field.field_type] || 'lista').toLowerCase()}:{' '}
                          {SAP_SOURCES[field.field_type]
                            ? 'el usuario buscará y seleccionará un registro desde SAP al crear la solicitud.'
                            : 'el usuario ingresará el valor al crear la solicitud (sin opciones predefinidas).'}
                        </Text>
                      )}

                      {optionsBeforeFieldData(field.id).length > 0 && (
                        <MultiSelect
                          label='Mostrar este campo solo si se elige'
                          placeholder='Siempre visible'
                          data={optionsBeforeFieldData(field.id)}
                          value={field.conditions.map((c) => c.toString())}
                          onChange={(value) =>
                            setFieldConditions(field.id, value.map((v) => parseInt(v)))
                          }
                          clearable
                          searchable
                          leftSection={<IconTag size={16} />}
                        />
                      )}
                    </Stack>
                  ) : (
                    <Stack gap='xs'>
                      <Group justify='space-between'>
                        <Group gap='sm'>
                          <IconTag size={18} className='text-indigo-600' />
                          <Text size='md' fw={500}>
                            {field.field_label}
                          </Text>
                        </Group>
                        <Group gap='xs'>
                          <Badge color='grape' variant='light' size='sm'>
                            {FIELD_TYPE_LABELS[field.field_type] || 'Lista'}
                          </Badge>
                          {field.conditions.length > 0 && (
                            <Badge
                              color='grape'
                              variant='light'
                              size='sm'
                              styles={{ root: { textTransform: 'none' } }}
                            >
                              Si: {conditionLabelsView(field.conditions)}
                            </Badge>
                          )}
                          <Badge color={field.required ? 'red' : 'gray'} variant='light' size='sm'>
                            {field.required ? 'Obligatorio' : 'Opcional'}
                          </Badge>
                          {field.editable && (
                            <Badge color='teal' variant='light' size='sm'>
                              {field.editScope === 'reviewer' ? 'Editable por el agente y el revisor' : 'Editable en proceso'}
                            </Badge>
                          )}
                        </Group>
                      </Group>
                      <Group gap='xs'>
                        {field.options.map((o) => (
                          <Badge
                            key={o.id}
                            variant='light'
                            color='blue'
                            size='sm'
                            styles={{ root: { textTransform: 'none' } }}
                          >
                            {o.option_label}
                          </Badge>
                        ))}
                      </Group>
                    </Stack>
                  )}
                </Card>
              ))}
            </Stack>
          )}
        </Card>

        <Card
          shadow='sm'
          p='xl'
          radius='md'
          withBorder
          mt='6'
          style={{ backgroundColor: 'var(--mantine-color-cyan-light)' }}
        >
          <Group mb='md' justify='space-between'>
            <Group>
              <Box
                className='bg-sky-500 p-2 rounded-lg'
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <IconFileDescription size={24} color='white' />
              </Box>
              <div>
                <Title order={2} className='text-sky-700'>
                  Archivos requeridos
                </Title>
                <Text size='sm' c='dimmed'>
                  Documentos que el cliente deberá adjuntar al crear una solicitud con este proceso.
                </Text>
              </div>
            </Group>
            <Group>
              <Badge color='sky' size='lg' variant='light'>
                {(isEditing ? editedFiles.length : files.length)}{' '}
                {(isEditing ? editedFiles.length : files.length) === 1 ? 'documento' : 'documentos'}
              </Badge>
              {isEditing && (
                <Button
                  size='sm'
                  leftSection={<IconPlus size={16} />}
                  onClick={handleAddFile}
                  color='blue'
                  variant='light'
                >
                  Agregar Documento
                </Button>
              )}
            </Group>
          </Group>

          <LoadingOverlay
            visible={loadingFiles}
            zIndex={1000}
            overlayProps={{ radius: 'sm', blur: 2 }}
          />

          {(isEditing ? editedFiles.length === 0 : files.length === 0) && !loadingFiles ? (
            <Alert
              icon={<IconAlertCircle size={16} />}
              title='Sin archivos requeridos'
              color='gray'
              variant='light'
            >
              Este proceso no tiene documentos parametrizados. El cliente verá el campo de carga
              genérico.
              {isEditing && (
                <Button
                  size='xs'
                  mt='sm'
                  leftSection={<IconPlus size={14} />}
                  onClick={handleAddFile}
                  color='blue'
                  variant='light'
                >
                  Agregar primer documento
                </Button>
              )}
            </Alert>
          ) : (
            <Stack gap='sm'>
              {(isEditing ? editedFiles : files).map((file, index) => (
                <Card key={file.id} withBorder radius='md' p='md'>
                  {isEditing ? (
                    <Stack gap='sm'>
                      <Group align='flex-end' wrap='nowrap'>
                        <TextInput
                          label='Nombre del documento'
                          placeholder='Ej. Cédula, Contrato, RUT'
                          value={editedFiles[index]?.file_label || ''}
                          onChange={(e) => {
                            const newFiles = [...editedFiles];
                            newFiles[index] = { ...newFiles[index], file_label: e.target.value };
                            setEditedFiles(newFiles);
                          }}
                          error={getFileLabelError(editedFiles[index]?.file_label || '')}
                          style={{ flex: 1 }}
                        />
                        <Checkbox
                          label='Obligatorio'
                          checked={editedFiles[index]?.required || false}
                          onChange={(e) => {
                            const newFiles = [...editedFiles];
                            newFiles[index] = {
                              ...newFiles[index],
                              required: e.currentTarget.checked,
                            };
                            setEditedFiles(newFiles);
                          }}
                          mb={8}
                        />
                        <ActionIcon
                          color='red'
                          variant='subtle'
                          size='lg'
                          onClick={() => handleRemoveFile(file.id)}
                          title='Eliminar documento'
                          mb={4}
                        >
                          <IconTrash size={18} />
                        </ActionIcon>
                      </Group>
                      <MultiSelect
                        label='Condición (mostrar solo si se elige)'
                        placeholder={
                          (editedFiles[index]?.conditions.length || 0) > 0 ? '' : 'Siempre'
                        }
                        data={allOptionsData}
                        value={(editedFiles[index]?.conditions || []).map((c) => c.toString())}
                        onChange={(value) =>
                          setFileConditions(index, value.map((v) => parseInt(v)))
                        }
                        disabled={allOptionsData.length === 0}
                        clearable
                        searchable
                        leftSection={<IconTag size={16} />}
                      />
                    </Stack>
                  ) : (
                    <Group justify='space-between'>
                      <Group gap='sm'>
                        <IconFileDescription size={18} className='text-sky-600' />
                        <Text size='md' fw={500}>
                          {file.file_label}
                        </Text>
                      </Group>
                      <Group gap='xs'>
                        <Badge
                          color={file.conditions.length > 0 ? 'grape' : 'gray'}
                          variant='light'
                          size='sm'
                          styles={{ root: { textTransform: 'none' } }}
                        >
                          {conditionLabelsView(file.conditions)}
                        </Badge>
                        <Badge color={file.required ? 'red' : 'gray'} variant='light' size='sm'>
                          {file.required ? 'Obligatorio' : 'Opcional'}
                        </Badge>
                      </Group>
                    </Group>
                  )}
                </Card>
              ))}
            </Stack>
          )}
        </Card>

        <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
          {updateMessage && (
            <Alert
              color={updateMessage.type === 'success' ? 'green' : 'red'}
              mb='md'
              icon={
                updateMessage.type === 'success' ? (
                  <IconCheck size={16} />
                ) : (
                  <IconAlertCircle size={16} />
                )
              }
            >
              {updateMessage.text}
            </Alert>
          )}
          
          <Group justify='space-between'>
            {!isEditing ? (
              <Button
                color='blue'
                onClick={handleStartEditing}
                leftSection={<IconTicket size={16} />}
              >
                Editar Flujo de Trabajo
              </Button>
            ) : (
              <>
                <Button
                  color='green'
                  onClick={handleSaveChanges}
                  leftSection={<IconCheck size={16} />}
                  loading={isSaving}
                >
                  Guardar Cambios
                </Button>
                <Button
                  variant='outline'
                  color='gray'
                  onClick={handleCancelEditing}
                  leftSection={<IconX size={16} />}
                >
                  Cancelar
                </Button>
              </>
            )}

            <Button
              variant='outline'
              onClick={() => router.push(getBreadcrumbHref(from))}
              leftSection={<IconArrowLeft size={16} />}
            >
              Volver a Flujos de Trabajo
            </Button>
          </Group>
        </Card>

        <Modal
          opened={observersModalOpened}
          onClose={() => setObserversModalOpened(false)}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconEye size={20} className='text-blue-600' />
              </div>
              <div>
                <Text size='lg' fw={600}>
                  Agregar Observadores
                </Text>
                <Text size='xs' c='dimmed'>
                  Selecciona los usuarios que seguirán este flujo de trabajo
                </Text>
              </div>
            </Group>
          }
          size='lg'
          radius='lg'
          overlayProps={{ blur: 4 }}
          centered
        >
          <Stack gap='lg'>
            <MultiSelect
              label='Observadores'
              placeholder='Selecciona usuarios'
              data={users}
              value={observers}
              onChange={setObservers}
              leftSection={<IconUser size={16} />}
              searchable
              clearable
              hidePickedOptions
              nothingFoundMessage='No hay usuarios'
              size='md'
            />

            {observers.length > 0 && (
              <Stack gap={6}>
                <Text size='sm' fw={500}>
                  Alcance de cada observador
                </Text>
                {observers.map((id) => {
                  const u = users.find((x) => x.value === id);
                  return (
                    <Group key={id} justify='space-between' wrap='nowrap' gap='sm'>
                      <Badge variant='light' color='blue' leftSection={<IconUser size={12} />}>
                        {u?.label ?? id}
                      </Badge>
                      <Select
                        size='xs'
                        w={280}
                        allowDeselect={false}
                        data={[
                          { value: 'all', label: 'Todas las solicitudes del proceso' },
                          { value: 'department', label: 'Solo las solicitudes de su departamento' },
                        ]}
                        value={observerScopes[id] || 'all'}
                        onChange={(v) =>
                          setObserverScopes((prev) => ({
                            ...prev,
                            [id]: v === 'department' ? 'department' : 'all',
                          }))
                        }
                        comboboxProps={{ withinPortal: true }}
                      />
                    </Group>
                  );
                })}
              </Stack>
            )}

            <Group justify='flex-end' gap='sm' mt='md'>
              <Button variant='outline' onClick={() => setObservers([])}>
                Limpiar
              </Button>
              <Button
                onClick={() => handleAsignViewer()}
                leftSection={<IconCheck size={16} />}
                loading={createLoading}
                disabled={createLoading}
              >
                Listo
              </Button>
            </Group>
          </Stack>
        </Modal>

        <Modal
          opened={preparersModalOpened}
          onClose={() => setPreparersModalOpened(false)}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-teal-100'>
                <IconFileText size={20} className='text-teal-600' />
              </div>
              <div>
                <Text size='lg' fw={600}>
                  Preparadores documento
                </Text>
                <Text size='xs' c='dimmed'>
                  Quién puede marcar Para firmar / Solo ver y preparar firmas en
                  solicitudes de este flujo (además del permiso Preparar firma)
                </Text>
              </div>
            </Group>
          }
          size='lg'
          radius='lg'
          overlayProps={{ blur: 4 }}
          centered
        >
          <Stack gap='lg'>
            <MultiSelect
              label='Preparadores documento'
              placeholder='Selecciona usuarios'
              data={users}
              value={preparers}
              onChange={setPreparers}
              leftSection={<IconUser size={16} />}
              searchable
              clearable
              hidePickedOptions
              nothingFoundMessage='No hay usuarios'
              size='md'
            />

            {preparers.length > 0 && (
              <Group gap={6}>
                {preparers.map((id) => {
                  const u = users.find((x) => x.value === id);
                  return (
                    <Badge
                      key={id}
                      variant='light'
                      color='teal'
                      leftSection={<IconUser size={12} />}
                    >
                      {u?.label ?? id}
                    </Badge>
                  );
                })}
              </Group>
            )}

            <Group justify='flex-end' gap='sm' mt='md'>
              <Button variant='outline' onClick={() => setPreparers([])}>
                Limpiar
              </Button>
              <Button
                onClick={() => handleAssignPreparers()}
                leftSection={<IconCheck size={16} />}
                loading={createLoading}
                disabled={createLoading}
              >
                Listo
              </Button>
            </Group>
          </Stack>
        </Modal>

        <TaskSapConfigModal info={sapTask} onClose={() => setSapTask(null)} onSaved={sapConfig.reload} />
        <TaskDocTemplateConfigModal task={docTemplateTask} onClose={() => setDocTemplateTask(null)} />
      <WorkflowValidatorsModal
          opened={validatorsModalOpened}
          onClose={() => setValidatorsModalOpened(false)}
          processCategoryId={Number(workflow.id)}
          users={users}
          onSaved={setValidatorsCount}
        />

        {/* Modal para agregar nueva tarea */}
        <Modal
          opened={addTaskModalOpened}
          onClose={() => {
            setAddTaskModalOpened(false);
            setNewTaskForm({ task: '', id_assigned_user: '', cost: 0, cost_center: '', is_sequential: false, is_authorization: false, type_authorization: '', id_linked_process: '', closes_request: false, conditions: [], task_kind: 'normal', sap_action_key: '', sap_trigger: 'on_execute' });
          }}
          title={
            <Group gap='sm'>
              <div className='flex items-center justify-center w-10 h-10 rounded-lg bg-blue-100'>
                <IconPlus size={20} className='text-blue-600' />
              </div>
              <div>
                <Text size='lg' fw={600}>
                  Agregar Nueva Tarea
                </Text>
                <Text size='xs' c='dimmed'>
                  Complete los campos para agregar una tarea
                </Text>
              </div>
            </Group>
          }
          size='lg'
          radius='lg'
          overlayProps={{ blur: 4 }}
          centered
          classNames={{
            header: 'border-b border-gray-100 pb-4',
            body: 'pt-4',
          }}
        >
          <Stack gap='lg'>
            <SegmentedControl
              fullWidth
              value={
                newTaskForm.task_kind === 'sap_executor'
                  ? 'sap'
                  : newTaskForm.task_kind === 'doc_template'
                    ? 'doc'
                    : newTaskForm.is_authorization
                      ? 'auth'
                      : 'task'
              }
              onChange={(v) =>
                setNewTaskForm({
                  ...newTaskForm,
                  task_kind: v === 'sap' ? 'sap_executor' : v === 'doc' ? 'doc_template' : 'normal',
                  is_authorization: v === 'auth',
                  type_authorization: v === 'auth' ? newTaskForm.type_authorization : '',
                  sap_action_key: v === 'sap' ? newTaskForm.sap_action_key : '',
                })
              }
              data={[
                { label: 'Tarea', value: 'task' },
                { label: 'Autorización', value: 'auth' },
                { label: 'Tarea SAP', value: 'sap' },
                { label: 'Plantilla de documento', value: 'doc' },
              ]}
            />
            {newTaskForm.task_kind === 'doc_template' && (
              <Alert color='violet' variant='light' icon={<IconFileText size={16} />}>
                Genera un documento con los valores del formulario y lo deja en los adjuntos de la solicitud. En modo
                automático no necesita responsable. Guarde el flujo y luego use Configurar plantilla en la tarjeta de
                la tarea.
              </Alert>
            )}
            {newTaskForm.task_kind === 'sap_executor' && (
              <SapTaskActionPicker
                value={newTaskForm.sap_action_key}
                onChange={(v) => setNewTaskForm((f) => ({ ...f, sap_action_key: v }))}
                trigger={newTaskForm.sap_trigger}
                onTriggerChange={(t) => setNewTaskForm((f) => ({ ...f, sap_trigger: t as typeof f.sap_trigger }))}
              />
            )}
            <Grid>
              <Grid.Col span={12}>
                <TextInput
                  label='Nombre de la Tarea'
                  placeholder='Ingrese el nombre de la tarea'
                  value={newTaskForm.task}
                  onChange={(e) => setNewTaskForm({ ...newTaskForm, task: e.target.value })}
                  required
                  leftSection={<IconListCheck size={16} />}
                  size='lg'
                  classNames={{
                    label: 'text-sm font-medium mb-2',
                    input: 'min-h-[48px] text-base',
                  }}
                />
              </Grid.Col>

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Asignado a'
                  placeholder='Seleccione un usuario'
                  data={users}
                  value={newTaskForm.id_assigned_user}
                  onChange={(value) => setNewTaskForm({ ...newTaskForm, id_assigned_user: value || '' })}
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

              <Grid.Col span={{ base: 12, md: 6 }}>
                <NumberInput
                  label='Costo'
                  placeholder='Sin . o ,'
                  value={newTaskForm.cost || undefined}
                  onChange={(value) => setNewTaskForm({ ...newTaskForm, cost: Number(value) || 0 })}
                  min={0}
                  decimalScale={2}
                  hideControls
                  thousandSeparator="."
                  decimalSeparator=","
                  leftSection={<IconCoin size={16} />}
                  size='lg'
                  classNames={{
                    label: 'text-sm font-medium mb-2',
                    input: 'min-h-[48px] text-base',
                  }}
                />
              </Grid.Col>

              <Grid.Col span={12}>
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
                  value={newTaskForm.cost_center}
                  onChange={(value) => setNewTaskForm({ ...newTaskForm, cost_center: value || '' })}
                  leftSection={<IconMapPin size={16} />}
                  clearable
                  size='lg'
                  classNames={{
                    label: 'text-sm font-medium mb-2',
                    input: 'min-h-[48px] text-base',
                  }}
                />
              </Grid.Col>
            </Grid>

            <Checkbox
              label='Secuencial: requiere que la tarea anterior esté resuelta'
              checked={newTaskForm.is_sequential}
              onChange={(e) => setNewTaskForm({ ...newTaskForm, is_sequential: e.currentTarget.checked })}
            />

            <Checkbox
              mt='sm'
              label='Al resolver esta tarea, cerrar la solicitud'
              checked={newTaskForm.closes_request}
              onChange={(e) => setNewTaskForm({ ...newTaskForm, closes_request: e.currentTarget.checked })}
            />

            {newTaskForm.task_kind !== 'sap_executor' && (
            <Checkbox
              mt='sm'
              label='Tarea de autorización'
              checked={newTaskForm.is_authorization}
              disabled={Boolean(newTaskForm.id_linked_process)}
              onChange={(e) =>
                setNewTaskForm({
                  ...newTaskForm,
                  is_authorization: e.currentTarget.checked,
                  type_authorization: e.currentTarget.checked ? newTaskForm.type_authorization : '',
                })
              }
            />
            )}

            {newTaskForm.is_authorization && (
              <Select
                mt='sm'
                label='Tipo de autorización'
                placeholder='Seleccione el tipo'
                data={authorizationTypeOptions}
                value={newTaskForm.type_authorization}
                onChange={(value) =>
                  setNewTaskForm({ ...newTaskForm, type_authorization: value || '' })
                }
                searchable
                withAsterisk
                error={
                  newTaskForm.is_authorization && !newTaskForm.type_authorization
                    ? 'Selecciona el tipo de autorización'
                    : undefined
                }
                maw={400}
              />
            )}

            <Checkbox
              mt='sm'
              label='Lanza otro flujo (el asignado crea una solicitud de ese flujo y esta tarea se cierra cuando esa solicitud se cierre)'
              checked={Boolean(newTaskForm.id_linked_process) || linkedFlowChecked}
              disabled={newTaskForm.is_authorization}
              onChange={(e) => {
                setLinkedFlowChecked(e.currentTarget.checked);
                if (!e.currentTarget.checked) {
                  setNewTaskForm({ ...newTaskForm, id_linked_process: '' });
                }
              }}
            />

            {(Boolean(newTaskForm.id_linked_process) || linkedFlowChecked) && (
              <Select
                mt='sm'
                label='Flujo a lanzar'
                placeholder='Seleccione el proceso'
                data={linkedProcessOptions}
                value={newTaskForm.id_linked_process}
                onChange={(value) =>
                  setNewTaskForm({ ...newTaskForm, id_linked_process: value || '' })
                }
                searchable
                withAsterisk
                error={
                  (linkedFlowChecked || newTaskForm.id_linked_process) && !newTaskForm.id_linked_process
                    ? 'Selecciona el flujo a lanzar'
                    : newTaskForm.id_linked_process && !newTaskForm.id_assigned_user
                      ? 'La tarea vinculada requiere un asignado'
                      : undefined
                }
                maw={400}
              />
            )}

            {allOptionsData.length > 0 && (
              <MultiSelect
                mt='sm'
                label='Ejecutar esta tarea solo si se elige'
                placeholder='Siempre (sin condición)'
                data={allOptionsData}
                value={newTaskForm.conditions.map((c) => c.toString())}
                onChange={(value) =>
                  setNewTaskForm({ ...newTaskForm, conditions: value.map((v) => parseInt(v)) })
                }
                clearable
                searchable
                leftSection={<IconTag size={16} />}
              />
            )}

            <Group justify='flex-end' gap='sm' mt='md'>
              <Button
                variant='outline'
                onClick={() => {
                  setAddTaskModalOpened(false);
                  setNewTaskForm({ task: '', id_assigned_user: '', cost: 0, cost_center: '', is_sequential: false, is_authorization: false, type_authorization: '', id_linked_process: '', closes_request: false, conditions: [], task_kind: 'normal', sap_action_key: '', sap_trigger: 'on_execute' });
                  setLinkedFlowChecked(false);
                }}
                className='cursor-pointer transition-colors duration-200'
              >
                Cancelar
              </Button>
              <Button
                onClick={handleAddTask}
                disabled={
                  !newTaskForm.task.trim() ||
                  (newTaskForm.is_authorization && !newTaskForm.type_authorization) ||
                  ((linkedFlowChecked || Boolean(newTaskForm.id_linked_process)) &&
                    (!newTaskForm.id_linked_process || !newTaskForm.id_assigned_user))
                }
                className='bg-blue-600 hover:bg-blue-700 cursor-pointer transition-colors duration-200'
              >
                Agregar Tarea
              </Button>
            </Group>
          </Stack>
        </Modal>
      </div>
    </div>
  );
}

export default function ViewWorkFlowPageWrapper() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ViewWorkFlowPage />
    </Suspense>
  );
}
