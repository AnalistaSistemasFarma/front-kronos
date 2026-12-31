'use client';

import TableFieldView from '../../../../../components/request-general/TableFieldView';
import { Suspense, useEffect, useState, useRef, useMemo, useCallback } from 'react';
import TaskReminderButton from '../../../../../components/request-general/TaskReminderButton';
import ViewOnlyAttachmentButton from '../../../../../components/request-general/attachments/ViewOnlyAttachmentButton';
import PurchaseRequestDetail from '../../purchases/PurchaseRequestDetail';
import { isListedAnswer } from '../../../../../lib/requests-general/requestForm';
import LegalizationCard from '../../../../../components/legalizations/LegalizationCard';
import ExecutionHistoryCard from '../../../../../components/request-general/ExecutionHistoryCard';
import NoteBody from '../../../../../components/request-general/NoteBody';
import SalesOfferDetail from '../../sales/SalesOfferDetail';
import PriceUpdateDetail from '../../sales/price-lists/PriceUpdateDetail';
import { useSearchParams, useRouter } from 'next/navigation';
import axios from 'axios';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import {
  isClosedStatusId,
  showClosureNotification,
} from '../../../../../lib/notifications/showClosureNotification';
import { ASKS_CELEBRATION } from '../../../../../lib/ui/celebration';
import {
  Title,
  Paper,
  Text,
  Badge,
  Button,
  Divider,
  Group,
  Stack,
  Card,
  Textarea,
  TextInput,
  Select,
  Checkbox,
  Grid,
  Alert,
  LoadingOverlay,
  Breadcrumbs,
  Anchor,
  Flex,
  ActionIcon,
  Avatar,
  ScrollArea,
  Modal,
  Box,
  MultiSelect,
  ThemeIcon,
  Table,
  UnstyledButton,
  Tooltip,
  Progress,
  Accordion,
  Loader,
  Menu,
} from '@mantine/core';
import {
  IconCalendar,
  IconUser,
  IconBuilding,
  IconNote,
  IconChevronRight,
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconRefresh,
  IconX,
  IconFlag,
  IconTicket,
  IconFilter,
  IconClock,
  IconTag,
  IconUserCheck,
  IconFileDescription,
  IconProgress,
  IconUpload,
  IconFile,
  IconFileText,
  IconFileSpreadsheet,
  IconPhoto,
  IconEye,
  IconTrash,
  IconLock,
  IconArrowBackUp,
  IconPencil,
  IconSitemap,
  IconCalendarRepeat,
  IconExternalLink,
  IconDownload,
  IconMailForward,
  IconInbox,
} from '@tabler/icons-react';
import Link from 'next/link';
import RequestDetailPhone from '../../../../../components/request-general/phone/RequestDetailPhone';
import RequestFacts, { Fact } from '../../../../../components/request-general/phone/RequestFacts';
import { useAuthorizationDecision } from '../../../../../components/request-general/phone/useAuthorizationDecision';
import { authorizationHref, usePendingAuthorization } from '../../../../../components/request-general/phone/useRequestTurn';
import { useRequestFlows } from '../../../../../components/request-general/RequestFlow';
import { arrivalOf, myOpenTask, positionOf, returnNoteOf, type DetailTurn } from '../../../../../lib/requests-general/requestDetail';
import { usePhoneScreen } from '../../../../../hooks/usePhoneScreen';
import { sendMessage } from '../../../../../components/email/utils/sendMessage';
import FileUpload, { UploadedFile } from '../../../../../components/ui/FileUpload';
import TestAttachmentDeleteButton from '../../../../../components/attachments/TestAttachmentDeleteButton';
import {
  hydrateAttachments,
  mergeListedWithPending,
  rememberPendingAttachment,
  removeFromAttachmentCache,
} from '../../../../../lib/attachments/pendingOptimistic';
import AiSummarizeButton from './AiSummarizeButton';
import CorreoHiloVinculado from '../../../../../components/correo/CorreoHiloVinculado';
import {
  TABLE_FIELD_TYPE,
  parseTableConfig,
  parseTableValue,
  serializeTableValue,
  type TableRow,
} from '../../../../../lib/requests-general/tableField';
import { ORION_SIGNATURE_FIELD_TYPE } from '../../../../../lib/orion/fieldType';
import { CUSTOM_CRON_KEY, SCHEDULE_PRESETS, describeCron } from '../../../../../lib/scheduler/presets';
import { allSlotsCompletedForEmail, getCurrentPendingSigner, isSignerCompleted } from '../../../../../lib/orion/signerStatus';
import {
  parseOrionSignatureBagBag,
  resolveOrionDocumentForAttachment,
} from '../../../../../lib/orion/formValue';
import {
  canViewOrionDocumentVersions,
  isOrionDocumentSigner,
  resolveOrionPdfUrl,
} from '../../../../../lib/orion/documentVersions';
import { resolveOrionPdfAccessUrl } from '../../../../../lib/orion/signedFileAccess';
import {
  buildSynerLinkAttachmentFileUrl,
  resolveRequestPdfAccessUrl,
} from '../../../../../lib/attachments/fileUrl';
import { mergeOneDriveWithOrionDocuments } from '../../../../../lib/orion/attachmentList';
import type { OrionSignatureState } from '../../../../../lib/orion/types';
import { buildOrionParticipants } from '../../../../../lib/orion/participants';
import OrionSignaturePanel from '../../../../../components/orion/OrionSignaturePanel';
import { OrionSignatureProvider } from '../../../../../components/orion/OrionSignatureContext';
import OrionAttachmentTableRow from '../../../../../components/orion/OrionAttachmentTableRow';
import ViewOnlineButton from '../../../../../components/orion/ViewOnlineButton';
import PhoneFileButton from '../../../../../components/attachments/PhoneFileButton';
import { requestFileViewUrl } from '../../../../../lib/attachments/requestFileView';
import OrionDraftTableRow from '../../../../../components/orion/OrionDraftTableRow';
import { nestDraftPdfRows } from '../../../../../lib/orion/attachmentNesting';
import { isWordDraftFileName } from '../../../../../lib/orion/draftState';
import DeleteAttachmentModal from '../../../../../components/request-general/DeleteAttachmentModal';
import { RequestFlowHeader } from '../../../../../components/request-general/RequestFlow';
import CompanyLogo, { companyLogoSrc } from '../../../../../components/ui/CompanyLogo';
import { RequestListNavigator } from '../../../../../components/request-general/RequestListNavigator';
import OrionDocumentVersionsButton from '../../../../../components/orion/OrionDocumentVersionsButton';
import PharmacovigilanceCasePanel from '../../../../../components/pharmacovigilance/PharmacovigilanceCasePanel';
import PharmacovigilanceReportSheet from '../../../../../components/pharmacovigilance/PharmacovigilanceReportSheet';
import { VIGILANCE_PROGRAMS, isVigilanceModuleKey } from '../../../../../lib/pharmacovigilance/constants';
import { eventTitle, type CaseEvent } from '../../../../../lib/pharmacovigilance/cases';
import TableFieldInput from '../create-request/TableFieldInput';
import { isOrionDocumentInteractionNote } from '../../../../../lib/orion/interactionNotes';
import { partitionTasksForDisplay } from '@/lib/orion/taskProgress';
import { formatEstimatedPaymentDate } from '../../../../../lib/treasury/estimatedPaymentDate';
import { isAssignedTo, isRequesterSelfAssigned } from '@/lib/request-general/assignee';
import PersonLine from '@/components/ui/PersonLine';
import { DocTemplateTaskActions } from '@/components/workflow-doc/DocTemplateTaskActions';
import { AutogeneratedBadge, type AutogeneratedInfo } from '@/components/workflow-doc/AutogeneratedBadge';
import { brandName } from '../../../../../lib/brand/config';

interface Request {
  id: number;
  /** Consecutive from option rules (AU-0001), when the flow has one. */
  consecutive?: string | null;
  subject: string;
  category: string;
  process: string;
  description: string;
  id_company: number;
  company: string;
  created_at: string;
  requester: string;
  id_requester?: number;
  requester_email?: string;
  /** Profile pictures (`user.image`); null = initials. */
  requester_image?: string | null;
  assigned_image?: string | null;
  executor_final_image?: string | null;
  status: string;
  assignedUserId?: number;
  assignedUserName?: string;
  id_process_category?: number | null;
  user?: string;
  usuario?: string;
  id_status_case: number;
  status_req?: number;
  id_category: number;
  resolution?: string;
  date_resolution?: string;
  executor_final: string;
  idProceso: number;
  id_assigned_category: number;
  id_assigned_process_category: number | string;
  IDassignedUserID?: number | string | null;
  id_treasury_requests?: number | null;
  numero_sapsend?: number | null;
  sapsend_status?: string | null;
  sapsend_error?: string | null;
  sapsend_synced_at?: string | null;
  sapsend_status_request?: string | null;
  sapsend_auth_status?: string | null;
  sapsend_auth_error?: string | null;
  sapsend_auth_synced_at?: string | null;
  sapsend_files_synced_at?: string | null;
  sapsend_files_error?: string | null;
  /** When set (e.g. pharmacovigilance), unlocks module panels inside the solicitud. */
  module_key?: string | null;
  /** Some open task is an authorization of the signed-in person (decided by the server). */
  isMyOpenAuthorization?: boolean;
}

interface Option {
  value: string;
  label: string;
}

interface Note {
  id_note: number;
  note: string;
  /** null cuando la nota la deja el sistema (p. ej. cierre automático por una Tarea SAP). */
  createdBy: string | null;
  /** Profile picture of the author (`user.image`, same source as the chat); null = initials. */
  createdByImage?: string | null;
  creation_date?: string;
}

interface ViewTasksRequestGeneral {
  id: number;
  id_request_general: number;
  id_task: number;
  task: string;
  id_status: number;
  status: string;
  id_assigned: number;
  name: string;
  /** Profile picture of the task assignee (`user.image`); null = initials. */
  assigned_image?: string | null;
  start_date: string;
  end_date: string;
  resolution: string;
  date_resolution: string;
  description: string;
  id_company: number;
  company: string;
  created_at: string;
  id_requester: number;
  name_requester: string;
  status_req: number;
  is_sequential?: boolean;
  locked?: boolean;
  display_order?: number;
}

interface CompanyData {
  id_company: number;
  company: string;
}

interface CategoryData {
  id: number;
  category: string;
}

interface ProcessCategoryData {
  id_process: number;
  process: string;
  id_category_request: number;
  category: string;
}

interface ConsultResponse {
  companies: CompanyData[];
  categories: CategoryData[];
  processCategories: ProcessCategoryData[];
}

interface FolderFile {
  id: string;
  name: string;
  /** Generado por una tarea «Plantilla de documento» (lo marca list-attachments). */
  autogenerated?: AutogeneratedInfo | null;
  size?: number;
  lastModifiedDateTime?: string;
  webUrl?: string; 
  '@microsoft.graph.downloadUrl'?: string;
}

interface UserEmail {
  value: string;
  label: string;
}

interface RelatedRequest {
  id: number;
  consecutive?: string | null;
  subject_request?: string | null;
  status_req?: number | null;
  process?: string | null;
  origin_task?: string | null;
}

interface FollowUpSchedule {
  id: number;
  subject: string;
  preset: string | null;
  cronExpression: string;
  nextRunDate: string;
  lastRunDate: string | null;
  lastStatus: string | null;
}

const FOLLOW_UP_ONCE = 'once';
const FOLLOW_UP_FREQUENCIES = [
  { value: FOLLOW_UP_ONCE, label: 'Una sola vez' },
  ...SCHEDULE_PRESETS.filter((p) => p.value !== CUSTOM_CRON_KEY && p.value !== 'daily'),
];
const EMPTY_FOLLOW_UP_FORM = {
  enabled: false,
  firstDate: '',
  time: '07:00',
  frequency: FOLLOW_UP_ONCE,
  subject: '',
};

interface RelatedFilesState {
  loading: boolean;
  error: string | null;
  files: FolderFile[];
  viewOnly: boolean;
}

const RELATED_STATUS: Record<number, { label: string; color: string }> = {
  1: { label: 'Abierto', color: 'blue' },
  2: { label: 'Resuelto', color: 'green' },
  3: { label: 'Cancelado', color: 'gray' },
  7: { label: 'Devuelta', color: 'orange' },
};

function getFolderFileUrl(file: FolderFile): string | null {
  const download = file['@microsoft.graph.downloadUrl'];
  if (typeof download === 'string' && download.trim()) return download;
  return file.webUrl ?? null;
}

/** Solo URL binaria del PDF (Graph downloadUrl). No usar webUrl de SharePoint. */
function getFolderPdfDownloadUrl(file: FolderFile): string | null {
  const download = file['@microsoft.graph.downloadUrl'];
  if (typeof download === 'string' && download.trim()) return download;
  return null;
}

/**
 * Fecha/hora de SQL Server (datetime local CO) para UI.
 * El driver mssql serializa esos valores como UTC; se suma +5 h (UTC−5)
 * igual que en el resto del módulo de solicitudes. Sin timeZone en Intl
 * para no restar otras 5 h.
 */
function formatDateCO(
  value?: string | null,
  options?: { month?: 'long' | 'short'; fallback?: string }
): string {
  const fallback = options?.fallback ?? '—';
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat('es-CO', {
      day: 'numeric',
      month: options?.month ?? 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(parsed.getTime() + 5 * 60 * 60 * 1000));
  } catch {
    return fallback;
  }
}

function ViewRequestPage() {
  const phone = usePhoneScreen();
  /** Another value reads the request again, after deciding on an authorization. */
  const [version, setVersion] = useState(0);
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get('id');
  const from = searchParams.get('from') || searchParams.get('mode') || 'create-request';
  const orionFileIdParam = searchParams.get('orionFileId');
  const orionActionParam = searchParams.get('orionAction') as
    | 'sign'
    | 'manage'
    | 'view'
    | 'review'
    | null;
  const RETURNED_STATUS_ID = 7;
  const OPEN_STATUS_ID = 1;
  const [request, setRequest] = useState<Request | null>(null);
  const [sapsendResending, setSapsendResending] = useState(false);
  const [sapsendFilesSending, setSapsendFilesSending] = useState(false);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [processCategories, setProcessCategories] = useState<
    { value: string; label: string; id_category_request: number }[]
  >([]);
  const [filteredProcesses, setFilteredProcesses] = useState<Option[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [loadingDownload, setLoadingDownload] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  // Pharmacovigilance case e-mails, shown in the interactions history next to the notes.
  const [caseEmails, setCaseEmails] = useState<CaseEvent[]>([]);
  // Stable callback: the case panel reloads whenever this reference changes.
  const handleCaseEvents = useCallback((events: CaseEvent[]) => {
    setCaseEmails(events.filter((e) => e.type === 'email_out' || e.type === 'email_in'));
  }, []);
  const interactionItems = useMemo(() => {
    const items: Array<{ kind: 'note'; at: number; note: Note } | { kind: 'email'; at: number; event: CaseEvent }> = [
      ...notes.map((note) => ({ kind: 'note' as const, at: new Date(note.creation_date || 0).getTime(), note })),
      ...caseEmails.map((event) => ({ kind: 'email' as const, at: new Date(event.createdAt).getTime(), event })),
    ];
    // Stable sort: notes keep their order; e-mails fall in by date.
    return items.sort((a, b) => a.at - b.at);
  }, [notes, caseEmails]);
  const [taskRQ, setTaskRQ] = useState<ViewTasksRequestGeneral[]>([]);
  const [newNote, setNewNote] = useState('');
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [loadingTaskRG, setLoadingTaskRG] = useState(false);
  const { data: session, status } = useSession();
  const userName = session?.user?.name || '';
  const [userId, setUserId] = useState<string | null>(null);
  const [loadingUserId, setLoadingUserId] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [isRequester, setIsRequester] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loadingPermissions, setLoadingPermissions] = useState(true);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const notesViewportRef = useRef<HTMLDivElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [originalRequest, setOriginalRequest] = useState<Request | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<UploadedFile[]>([]);
  const [folderContents, setFolderContents] = useState<FolderFile[]>([]);
  const [originRequest, setOriginRequest] = useState<RelatedRequest | null>(null);
  const [derivedRequests, setDerivedRequests] = useState<RelatedRequest[]>([]);
  const [sourceRequest, setSourceRequest] = useState<RelatedRequest | null>(null);
  const [followUpRequests, setFollowUpRequests] = useState<RelatedRequest[]>([]);
  const [allowsFollowUp, setAllowsFollowUp] = useState(false);
  const [followUpSchedule, setFollowUpSchedule] = useState<FollowUpSchedule | null>(null);
  const [followUpForm, setFollowUpForm] = useState(EMPTY_FOLLOW_UP_FORM);
  const [cancellingFollowUp, setCancellingFollowUp] = useState(false);

  async function fetchFollowUpSchedule(requestId: number) {
    try {
      const res = await fetch(`/api/requests-general/follow-up-schedule?id=${requestId}`);
      if (!res.ok) return;
      const data = await res.json();
      setFollowUpSchedule(data.schedule ?? null);
    } catch {
      setFollowUpSchedule(null);
    }
  }

  async function cancelFollowUpSchedule() {
    if (!request?.id) return;
    setCancellingFollowUp(true);
    try {
      const res = await fetch(`/api/requests-general/follow-up-schedule?id=${request.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error();
      setFollowUpSchedule(null);
      toast.success('Programación cancelada');
    } catch {
      toast.error('No se pudo cancelar la programación');
    } finally {
      setCancellingFollowUp(false);
    }
  }

  async function saveFollowUpSchedule(requestId: number) {
    try {
      const res = await fetch('/api/requests-general/follow-up-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          firstDate: followUpForm.firstDate,
          time: followUpForm.time || '07:00',
          preset: followUpForm.frequency,
          subject: followUpForm.subject.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo programar la nueva solicitud');
      toast.success('Nueva solicitud programada');
      setFollowUpForm(EMPTY_FOLLOW_UP_FORM);
      void fetchFollowUpSchedule(requestId);
    } catch (err) {
      toast.error(
        `La solicitud quedó resuelta, pero no se programó la nueva: ${
          err instanceof Error ? err.message : 'error desconocido'
        }`
      );
    }
  }
  const [relatedFiles, setRelatedFiles] = useState<Record<number, RelatedFilesState>>({});
  const [viewOnlyAttachments, setViewOnlyAttachments] = useState(false);
  const [canDeleteAttachments, setCanDeleteAttachments] = useState(false);
  const [showResolution, setShowResolution] = useState(false);
  const [resolutionData, setResolutionData] = useState({
    estado: '',
    correo: '',
    resolucion: '',
    notificarPorCorreo: false,
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [noteData, setNoteData] = useState({
    correo: '',
    notificarPorCorreo: false,
  });
  const [modalTasksOpened, setModalTasksOpened] = useState(false);
  /** Preparador documento del process_category (Administración → Preparadores documento). */
  const [isDocumentPreparer, setIsDocumentPreparer] = useState(false);
  const [reopenModalOpened, setReopenModalOpened] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenSubmitting, setReopenSubmitting] = useState(false);
  const [reopenError, setReopenError] = useState('');
  const [availableUsers, setAvailableUsers] = useState<UserEmail[]>([]);
  const [assignableUsers, setAssignableUsers] = useState<UserEmail[]>([]);
  const [updatingAssigneeId, setUpdatingAssigneeId] = useState<number | null>(null);
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [selectedNoteEmails, setSelectedNoteEmails] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const [requestFormValues, setRequestFormValues] = useState<
    {
      id: number;
      id_form_field?: number;
      field_label: string;
      field_type?: string | null;
      editable?: boolean;
      locked?: boolean;
      config_json?: string | null;
      id_option?: number | null;
      option_label: string | null;
      value_text: string | null;
      options?: { id: number; option_label: string }[];
    }[]
  >([]);
  const [editingFieldId, setEditingFieldId] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');
  const [editingTableRows, setEditingTableRows] = useState<TableRow[]>([]);
  const [savingFieldValue, setSavingFieldValue] = useState(false);

  useEffect(() => {
    const urlId = id != null && String(id).trim() !== '' ? Number(id) : NaN;
    const hasUrlId = Number.isInteger(urlId) && urlId > 0;

    const storedRaw = sessionStorage.getItem('selectedRequest');
    let storedRequest: Request | null = null;

    if (storedRaw) {
      try {
        storedRequest = JSON.parse(storedRaw) as Request;
        const storedId = Number(storedRequest?.id);
        // Solo reutilizar cache si coincide con el id de la URL (evita historial/notas de otra solicitud).
        if (hasUrlId && storedId !== urlId) {
          sessionStorage.removeItem('selectedRequest');
          storedRequest = null;
        } else if (!hasUrlId && storedRequest) {
          setRequest(storedRequest);
          setOriginalRequest(storedRequest);
          setLoading(false);
        }
      } catch {
        sessionStorage.removeItem('selectedRequest');
        storedRequest = null;
      }
    }

    if (!hasUrlId) {
      if (!storedRequest) setLoading(false);
      return;
    }

    // Al pasar a otra solicitud (Anterior / Siguiente) no dejar la anterior en pantalla.
    setLoading(true);

    // Al cambiar de solicitud, limpiar estado que no debe cruzarse.
    // NO vaciar adjuntos a []: hidratar desde caché para que un refresh no
    // “borre” la tabla mientras llega el listado de OneDrive.
    setNotes([]);
    setFolderContents(hydrateAttachments(urlId) as FolderFile[]);
    setOriginRequest(null);
    setDerivedRequests([]);
    setRelatedFiles({});
    setTaskRQ([]);
    setRequestFormValues([]);

    fetch(`/api/requests-general/view-request?id=${urlId}`)
      .then((res) => {
        if (!res.ok) throw new Error('Error al cargar la solicitud');
        return res.json();
      })
      .then((data) => {
        // Campos que la API de detalle aporta/normaliza.
        const apiFields: Partial<Request> = {
          subject: data.subject_request ?? data.subject,
          consecutive: data.consecutive ?? null,
          description: data.description,
          category: data.category,
          process: data.process,
          company: data.company,
          id_company: data.id_company,
          created_at: data.created_at,
          id_status_case: data.status_req ?? data.id_status_case,
          status_req: data.status_req ?? data.id_status_case,
          id_process_category: data.id_process_category,
          assignedUserName: data.assignedUserName,
          user: data.user ?? data.assignedUserName ?? data.usuario,
          requester: data.requester,
          id_requester: data.id_requester,
          // Asignado de la solicitud: sin él, al entrar por el enlace del correo el
          // solicitante que es el asignado no podía cerrar (#838).
          id_assigned_process_category: data.id_assigned_process_category ?? data.IDassignedUserID,
          IDassignedUserID: data.IDassignedUserID,
          requester_email: data.requester_email,
          executor_final: data.executor_final,
          resolution: data.resolutioncase || null,
          date_resolution: data.date_resolution || null,
          id_treasury_requests: data.id_treasury_requests,
          numero_sapsend: data.numero_sapsend,
          sapsend_status: data.sapsend_status,
          sapsend_error: data.sapsend_error,
          sapsend_synced_at: data.sapsend_synced_at,
          sapsend_status_request: data.sapsend_status_request,
          sapsend_auth_status: data.sapsend_auth_status,
          sapsend_auth_error: data.sapsend_auth_error,
          sapsend_auth_synced_at: data.sapsend_auth_synced_at,
          sapsend_files_synced_at: data.sapsend_files_synced_at,
          sapsend_files_error: data.sapsend_files_error,
          module_key: data.module_key ?? null,
        };

        // Base: cache solo si es la misma solicitud; si no, la API.
        const base: Request =
          storedRequest && Number(storedRequest.id) === urlId
            ? storedRequest
            : (data as Request);
        const merged: Request = { ...base, id: urlId };

        (Object.keys(apiFields) as (keyof Request)[]).forEach((key) => {
          const value = apiFields[key];
          if (value !== undefined && value !== null && value !== '') {
            (merged as unknown as Record<string, unknown>)[key] = value;
          }
        });

        // El correo y el id del solicitante deben venir siempre de la API.
        merged.requester_email = data.requester_email ?? merged.requester_email;
        merged.id_requester = data.id_requester ?? merged.id_requester;
        // Avatars always from the API (the cached list row may be stale).
        merged.requester_image = data.requester_image ?? null;
        merged.assigned_image = data.assigned_image ?? null;
        merged.executor_final_image = data.executor_final_image ?? null;
        // Module panels (e.g. pharmacovigilance) must not rely on a stale list cache.
        merged.module_key = data.module_key ?? null;
        merged.isMyOpenAuthorization = data.isMyOpenAuthorization === true;
        merged.id = urlId;

        setOriginRequest(data.originRequest ?? null);
        setDerivedRequests(Array.isArray(data.derivedRequests) ? data.derivedRequests : []);
        setSourceRequest(data.sourceRequest ?? null);
        setFollowUpRequests(Array.isArray(data.followUpRequests) ? data.followUpRequests : []);
        setAllowsFollowUp(Boolean(data.allows_follow_up_schedule));
        if (data.allows_follow_up_schedule) void fetchFollowUpSchedule(urlId);
        setRequest(merged);
        setOriginalRequest(merged);
        setLoading(false);
        try {
          sessionStorage.setItem('selectedRequest', JSON.stringify(merged));
        } catch {
          /* ignore quota */
        }
      })
      .catch((err) => {
        console.error('Error fetching request:', err);
        if (!storedRequest || Number(storedRequest.id) !== urlId) {
          setError('No se pudo cargar la solicitud. Por favor intente nuevamente.');
        }
        setLoading(false);
      });
  }, [id, version]);

  // Con id en la URL, notas/tareas/formulario/adjuntos arrancan junto con el detalle
  // (antes esperaban a que llegara view-request). Sin id en la URL, se usa la solicitud en caché.
  const urlRequestId = id != null && String(id).trim() !== '' ? Number(id) : NaN;
  const relatedRequestId =
    Number.isInteger(urlRequestId) && urlRequestId > 0 ? urlRequestId : Number(request?.id) || null;

  useEffect(() => {
    if (!relatedRequestId) return;

    const controller = new AbortController();
    const requestId = relatedRequestId;

    const loadRelatedData = async () => {
      await Promise.all([
        fetchNotes(requestId, controller.signal),
        fetchTasksRG(requestId, controller.signal),
        fetchFormValues(requestId, controller.signal),
      ]);
    };

    void fetchFolderContents(requestId);
    void loadRelatedData();
    void fetch('/api/requests-general/attachment-permissions')
      .then((r) => r.json())
      .then((data) => {
        setCanDeleteAttachments(Boolean(data?.canDeleteAttachments));
      })
      .catch(() => setCanDeleteAttachments(false));

    // Tras crear con PDF el listado de OneDrive a veces aún no refleja el archivo.
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    if (from === 'create-request' || orionActionParam === 'manage') {
      retryTimer = setTimeout(() => {
        void fetchFolderContents(requestId);
      }, 900);
    }

    return () => {
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [relatedRequestId, from, orionActionParam, version]);

  // consult-request (empresas/categorías/procesos) solo al editar: no satura la carga inicial.
  const consultOptionsLoadedRef = useRef(false);
  useEffect(() => {
    if (!isEditing || consultOptionsLoadedRef.current) return;
    consultOptionsLoadedRef.current = true;
    void fetchFormData();
  }, [isEditing]);

  const fetchFormValues = async (requestId: number, signal?: AbortSignal) => {
    try {
      const response = await fetch(
        `/api/requests-general/request-form-values?id_request=${requestId}`,
        { signal }
      );
      if (!response.ok) throw new Error('Error al cargar las respuestas del formulario');
      const data = await response.json();
      if (!signal?.aborted) setRequestFormValues(data);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      console.error('Error fetching form values:', err);
      if (!signal?.aborted) setRequestFormValues([]);
    }
  };

  const orionValueText = useMemo(() => {
    const field = requestFormValues.find((fv) => fv.field_type === ORION_SIGNATURE_FIELD_TYPE);
    return field?.value_text ?? null;
  }, [requestFormValues]);

  const orionInitialDocuments = useMemo(
    () => parseOrionSignatureBagBag(orionValueText).documents,
    [orionValueText]
  );

  const lastOrionFormFetchKeyRef = useRef('');
  const [orionDocuments, setOrionDocuments] = useState<Record<string, OrionSignatureState>>({});

  const attachmentRows = useMemo(
    () =>
      mergeOneDriveWithOrionDocuments(folderContents, {
        ...orionInitialDocuments,
        ...orionDocuments,
      }),
    [folderContents, orionInitialDocuments, orionDocuments]
  );

  useEffect(() => {
    setOrionDocuments(orionInitialDocuments);
  }, [orionInitialDocuments]);

  const getOrionDocForFile = useCallback(
    (fileId: string, fileName?: string | null) =>
      resolveOrionDocumentForAttachment({
        fileId,
        fileName,
        documents: { ...orionInitialDocuments, ...orionDocuments },
        fallback: orionDocuments[fileId] ?? orionInitialDocuments[fileId],
      }),
    [orionDocuments, orionInitialDocuments]
  );

  const resolveAttachmentDownloadUrl = useCallback(
    (file: FolderFile): string | null => {
      const original = getFolderFileUrl(file);
      if (!request?.id) {
        if (!/\.pdf$/i.test(file.name)) return original;
        return resolveOrionPdfUrl(getOrionDocForFile(String(file.id), file.name), original) ?? original;
      }
      if (!/\.pdf$/i.test(file.name)) {
        return (
          resolveRequestPdfAccessUrl({
            requestId: request.id,
            fileId: String(file.id),
            download: true,
          }) || original
        );
      }
      return resolveRequestPdfAccessUrl({
        requestId: request.id,
        fileId: String(file.id),
        state: getOrionDocForFile(String(file.id), file.name),
      });
    },
    [getOrionDocForFile, request?.id]
  );

  const canViewOrionVersions = canViewOrionDocumentVersions({
    isAdmin,
    currentUserId: session?.user?.id,
    requesterId: request?.id_requester,
    currentUserEmail: session?.user?.email,
    requesterEmail: request?.requester_email,
    isSigner: Object.values({ ...orionInitialDocuments, ...orionDocuments }).some((doc) =>
      isOrionDocumentSigner(doc, session?.user?.email)
    ),
  });

  const handleOrionDocumentsChange = useCallback(
    (documents: Record<string, OrionSignatureState>) => {
      setOrionDocuments((prev) => {
        const movedIds = Object.entries(documents)
          .filter(
            ([id, doc]) =>
              Boolean(doc?.orionDocumentId) && !prev[id]?.orionDocumentId
          )
          .map(([id]) => id);

        if (movedIds.length > 0 && request?.id) {
          const reqId = request.id;
          queueMicrotask(() => {
            setFolderContents((files) =>
              files.filter((f) => !movedIds.includes(String(f.id)))
            );
            for (const id of movedIds) removeFromAttachmentCache(reqId, id);
            window.setTimeout(() => {
              void fetch(
                `/api/requests-general/list-attachments?requestId=${encodeURIComponent(String(reqId))}&storagePath=SG&entityType=Request`
              )
                .then((r) => r.json())
                .then((data) => {
                  if (!Array.isArray(data.files)) return;
                  setFolderContents((prevFiles) =>
                    mergeListedWithPending(reqId, data.files, prevFiles)
                  );
                })
                .catch(() => undefined);
            }, 400);
          });
        }
        return documents;
      });
      if (!request?.id) return;
      const fetchKey = JSON.stringify(
        Object.entries(documents).map(([id, doc]) => [
          id,
          doc.status,
          doc.signedFileUrl,
        ])
      );
      if (fetchKey === lastOrionFormFetchKeyRef.current) return;
      const shouldRefresh = Object.values(documents).some((doc) => {
        const status = String(doc.status || '').toUpperCase();
        return (
          status === 'FIRMADO' ||
          status === 'RECHAZADO' ||
          status === 'DEVUELTO' ||
          Boolean(doc.signedFileUrl)
        );
      });
      if (!shouldRefresh) return;
      lastOrionFormFetchKeyRef.current = fetchKey;
      void fetchFormValues(request.id);
    },
    [request?.id]
  );

  const orionParticipants = useMemo(
    () =>
      buildOrionParticipants({
        requesterName: request?.requester,
        requesterEmail: request?.requester_email,
        assigneeName: request?.user ?? request?.assignedUserName,
        currentUserEmail: session?.user?.email,
        users: availableUsers,
        tasks: taskRQ.map((t) => ({ name: t.name, id_assigned: t.id_assigned })),
      }),
    [
      availableUsers,
      request?.assignedUserName,
      request?.requester,
      request?.requester_email,
      request?.user,
      session?.user?.email,
      taskRQ,
    ]
  );

  const { businessTasks: modalBusinessTasks, orionByFile: modalOrionByFile } = useMemo(
    () => partitionTasksForDisplay(taskRQ),
    [taskRQ]
  );

  const modalTimelineTasks = useMemo(
    () =>
      [...modalBusinessTasks].sort((a, b) => {
        const da = a.display_order ?? 0;
        const db = b.display_order ?? 0;
        if (da !== db) return da - db;
        return a.id_task - b.id_task;
      }),
    [modalBusinessTasks]
  );

  // Phone: the steps of the request, and the authorization that waits for this person.
  const phoneRequestId = phone && request?.id ? Number(request.id) : null;
  const phoneIds = useMemo(() => (phoneRequestId ? [phoneRequestId] : []), [phoneRequestId]);
  const { flows: requestFlows } = useRequestFlows(phoneIds, version);
  const pendingAuthorization = usePendingAuthorization(phoneRequestId, Number(request?.id_status_case ?? request?.status_req) === OPEN_STATUS_ID, version);

  const decidesHere = pendingAuthorization?.plain && (pendingAuthorization.shared || request?.isMyOpenAuthorization === true);
  const authorizationDecision = useAuthorizationDecision({
    row: decidesHere && request ? { id: pendingAuthorization.taskId, id_request_general: Number(request.id), subject: request.subject, company: request.company } : null,
    userId,
    onDone: () => setVersion((value) => value + 1),
  });

  const startEditingField = (fv: (typeof requestFormValues)[number]) => {
    if (fv.id_form_field == null) return;
    setEditingFieldId(fv.id_form_field);
    if (fv.field_type === TABLE_FIELD_TYPE) {
      setEditingTableRows(parseTableValue(fv.value_text).rows);
      setEditingValue('');
    } else if (fv.field_type === 'select') {
      setEditingValue(fv.id_option != null ? String(fv.id_option) : '');
      setEditingTableRows([]);
    } else {
      setEditingValue(fv.value_text ?? '');
      setEditingTableRows([]);
    }
  };

  const cancelEditingField = () => {
    setEditingFieldId(null);
    setEditingValue('');
    setEditingTableRows([]);
  };

  const saveFieldValue = async (fv: (typeof requestFormValues)[number]) => {
    if (!request?.id || fv.id_form_field == null) return;

    try {
      setSavingFieldValue(true);

      let value: { id_field: number; id_option?: number | null; value_text?: string | null };
      let previousDisplay: string;
      let newDisplay: string;
      if (fv.field_type === TABLE_FIELD_TYPE) {
        value = {
          id_field: fv.id_form_field,
          value_text: serializeTableValue(editingTableRows),
        };
        previousDisplay = `${parseTableValue(fv.value_text).rows.length} fila(s)`;
        newDisplay = `${editingTableRows.length} fila(s)`;
      } else if (fv.field_type === 'select') {
        value = {
          id_field: fv.id_form_field,
          id_option: editingValue ? parseInt(editingValue, 10) : null,
        };
        previousDisplay = fv.option_label || '—';
        newDisplay =
          (fv.options || []).find((o) => String(o.id) === editingValue)?.option_label || '—';
      } else {
        value = { id_field: fv.id_form_field, value_text: editingValue };
        previousDisplay = fv.value_text || '—';
        newDisplay = editingValue || '—';
      }

      const response = await fetch('/api/requests-general/update-form-values', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_request: request.id, values: [value] }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Error al actualizar el campo');
      }

      toast.success('Campo actualizado correctamente.');
      await addSystemNote(
        `Se modificó el campo adicional "${fv.field_label}": de "${previousDisplay}" a "${newDisplay}".`
      );
      const saved = await response.json().catch(() => ({}));
      if (saved.rerouted?.length) {
        toast.success(`La tarea pasó a ${saved.rerouted[0].to ?? 'la bandeja compartida'}.`);
        void fetchTasksRG(request.id);
      }
      cancelEditingField();
      fetchFormValues(request.id);
    } catch (err) {
      console.error('Error al actualizar el campo:', err);
      toast.error(err instanceof Error ? err.message : 'Error al actualizar el campo');
    } finally {
      setSavingFieldValue(false);
    }
  };

  useEffect(() => {
    if (notesViewportRef.current) {
      notesViewportRef.current.scrollTop = notesViewportRef.current.scrollHeight;
    }
  }, [interactionItems]);

  const fetchUsersWithEmails = async (attempt = 0) => {
    try {
      setLoadingUsers(true);
      const response = await fetch('/api/requests-general/users-emails');
      if (response.ok) {
        const data = await response.json();
        const formattedUsers = data.users.map((user: { name: string; email: string }) => ({
          value: user.email,
          label: `${user.name} - ${user.email}`,
        }));
        setAvailableUsers(formattedUsers);
        const formattedAssignable = data.users.map((user: { id: string; name: string; email: string }) => ({
          value: user.id,
          label: user.name,
        }));
        setAssignableUsers(formattedAssignable);
        return;
      }
      if (response.status === 499) return;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        return fetchUsersWithEmails(attempt + 1);
      }
      const errorData = await response.json().catch(() => ({}));
      console.error('Error al cargar usuarios:', errorData.error || response.statusText);
    } catch (error) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        return fetchUsersWithEmails(attempt + 1);
      }
      console.error('Error cargando usuarios:', error);
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    fetchUsersWithEmails();
  }, []);

  const getUserIdByName = async (userName: string): Promise<string | null> => {
    // La sesión ya trae el id de Kronos (callback jwt, buscado por correo): sin viaje extra al
    // servidor ni búsqueda por NOMBRE, que con dos personas homónimas podía traer el id equivocado.
    if (session?.user?.id) return session.user.id;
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

  const checkEditPermissions = async () => {
    if (!session?.user?.email || !request) {
      setCanEdit(false);
      setIsAdmin(false);
      setLoadingPermissions(false);
      return;
    }

    try {
      const userRole = session.user?.role;
      const hasAdminRole = userRole === 'admin' || userRole === 'super_user';

      setIsAdmin(hasAdminRole);

      // El "solicitado" (asignado al proceso) es quien gestiona y puede editar.
      // NO se incluye `usuario` (rg.[user] = creador/solicitante): el solicitante
      // no debe poder editar la solicitud.
      const normalize = (value?: string | null) => (value || '').trim().toLowerCase();
      const currentUser = normalize(userName);

      // El solicitante (creador) NUNCA puede editar, sin importar su rol (admin, etc.).
      const isRequester =
        (session.user?.id &&
          request.id_requester &&
          String(session.user.id) === String(request.id_requester)) ||
        (currentUser !== '' && normalize(request.requester) === currentUser);

      if (isRequester) {
        setCanEdit(false);
        setIsRequester(true);
        console.log('Permission check: solicitante — edición bloqueada, cierre permitido', {
          userName,
          requester: request.requester,
          id_requester: request.id_requester,
        });
        return;
      }

      setIsRequester(false);

      // El "solicitado" (asignado al proceso) es quien gestiona y puede editar.
      const assignedCandidates = [request.user, request.assignedUserName].map(normalize);

      const isAssignedUser =
        currentUser !== '' && assignedCandidates.some((name) => name !== '' && name === currentUser);

      const hasEditPermission = hasAdminRole || isAssignedUser;

      setCanEdit(hasEditPermission);
      console.log('Permission check:', {
        userName,
        assignedCandidates,
        isAssignedUser,
        hasAdminRole,
        canEdit: hasEditPermission,
      });
    } catch (error) {
      console.error('Error checking permissions:', error);
      setCanEdit(false);
      setIsRequester(false);
      setIsAdmin(false);
    } finally {
      setLoadingPermissions(false);
    }
  };

  useEffect(() => {
    if (status !== 'authenticated') return;

    const sessionUserId = session?.user?.id;
    if (sessionUserId) {
      setUserId(sessionUserId);
      return;
    }

    if (userName && !userId) {
      getUserIdByName(userName).then((id) => {
        if (id) {
          setUserId(id);
          console.log('ID de usuario obtenido:', id);
        }
      });
    }
  }, [status, userName, userId, session?.user?.id]);

  useEffect(() => {
    if (request && session) {
      setLoadingPermissions(true);
      checkEditPermissions();
    }
  }, [request?.id, request?.id_requester, request?.requester, request?.user, request?.assignedUserName, session, userName, session?.user?.id]);

  // El solicitante puede CERRAR su solicitud (Resuelto/Cancelado/Devolver) aunque no
  // pueda editar los campos, PERO solo cuando él mismo es el asignado de la solicitud
  // (id del creador == id del asignado). Si el asignado es otra persona, no puede cerrar.
  // Quien gestiona (canEdit) siempre puede.
  // El asignado sale de la fila de la lista o, si se entró por el enlace del correo,
  // de la API del detalle (#838).
  const isSelfAssigned = isRequesterSelfAssigned(request);
  const canClose = canEdit || (isRequester && isSelfAssigned);

  useEffect(() => {
    const processId = Number(request?.id_process_category);
    const uid = session?.user?.id != null ? String(session.user.id) : '';
    if (!Number.isInteger(processId) || processId <= 0 || !uid) {
      setIsDocumentPreparer(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/requests-general/assign-preparer?id_process_category=${processId}`
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok) return;
        const list = Array.isArray(data.preparers)
          ? data.preparers.map((p: string | number) => String(p))
          : [];
        setIsDocumentPreparer(list.includes(uid));
      } catch {
        if (!cancelled) setIsDocumentPreparer(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request?.id_process_category, session?.user?.id]);

  useEffect(() => {
    if (request?.category) {
      const filtered = processCategories.filter(
        (p) => p.id_category_request === parseInt(request.category)
      );
      setFilteredProcesses(filtered);
    } else {
      setFilteredProcesses([]);
    }
  }, [request?.category, processCategories]);

  const fetchFormData = async () => {
    try {
      setLoadingOptions(true);
      const response = await fetch('/api/requests-general/consult-request');

      if (response.ok) {
        const data: ConsultResponse = await response.json();
        setCompanies(
          data.companies.map((c: CompanyData) => ({
            value: c.id_company.toString(),
            label: c.company,
          }))
        );
        setCategories(
          data.categories.map((c: CategoryData) => ({ value: c.id.toString(), label: c.category }))
        );
        setProcessCategories(
          data.processCategories.map((p: ProcessCategoryData) => ({
            value: p.id_process.toString(),
            label: p.process,
            id_category_request: p.id_category_request,
          }))
        );
      }
    } catch (error) {
      console.error('Error fetching form data:', error);
    } finally {
      setLoadingOptions(false);
    }
  };

  const fetchNotes = async (requestId: number, signal?: AbortSignal) => {
    try {
      setLoadingNotes(true);
      const response = await fetch(`/api/requests-general/notes?id_request=${requestId}`, {
        signal,
      });

      if (response.ok) {
        const data: Note[] = await response.json();
        if (!signal?.aborted) {
          const list = Array.isArray(data) ? [...data] : [];
          list.sort((a, b) => {
            const da = new Date(a.creation_date || 0).getTime();
            const db = new Date(b.creation_date || 0).getTime();
            if (da !== db) return da - db;
            return Number(a.id_note || 0) - Number(b.id_note || 0);
          });
          // Historial de interacciones: sin chips ni notas de documentos/firma.
          setNotes(list.filter((n) => !isOrionDocumentInteractionNote(n.note)));
        }
      } else if (!signal?.aborted) {
        console.error('Error al cargar notas');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      console.error('Error fetching notes:', error);
    } finally {
      if (!signal?.aborted) setLoadingNotes(false);
    }
  };

  const fetchTasksRG = async (requestId: number, signal?: AbortSignal) => {
    try {
      setLoadingTaskRG(true);
      const response = await fetch(
        `/api/requests-general/view-tasks_request-general?idReq=${requestId}`,
        { signal }
      );

      if (response.ok) {
        const data: ViewTasksRequestGeneral[] = await response.json();
        if (!signal?.aborted) setTaskRQ(data);
      } else if (!signal?.aborted) {
        console.error('Error al cargar tareas de la solicitud');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      console.error('Error fetching tasks:', error);
    } finally {
      if (!signal?.aborted) setLoadingTaskRG(false);
    }
  };

  /** `forRequestId`: la carga inicial lo pasa desde la URL para no esperar el detalle. */
  const fetchFolderContents = async (forRequestId?: number) => {
    const requestId = forRequestId ?? request?.id;
    if (!requestId) return;

    try {
      const response = await fetch(
        `/api/requests-general/list-attachments?requestId=${encodeURIComponent(String(requestId))}&storagePath=SG&entityType=Request`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        files?: FolderFile[];
        viewOnly?: boolean;
      };
      setViewOnlyAttachments(Boolean(data.viewOnly));
      if (!response.ok) {
        throw new Error(data.error || `Error listando adjuntos (HTTP ${response.status})`);
      }

      const files = Array.isArray(data.files) ? data.files : [];
      setFolderContents((prev) => mergeListedWithPending(requestId, files, prev));
    } catch (error) {
      if (error instanceof TypeError) {
        console.warn('No se pudo contactar el servidor para listar adjuntos; se conserva la caché.', error.message);
      } else {
        console.error('Error al listar los archivos de la carpeta:', error);
      }
      // null = fallo de red: conservar caché / optimistas
      setFolderContents((prev) => mergeListedWithPending(requestId, null, prev));
    }
  };

  const fetchRelatedFiles = async (relatedId: number) => {
    const current = relatedFiles[relatedId];
    if (current && !current.error) return;
    setRelatedFiles((prev) => ({
      ...prev,
      [relatedId]: { loading: true, error: null, files: [], viewOnly: false },
    }));
    try {
      const response = await fetch(
        `/api/requests-general/list-attachments?requestId=${encodeURIComponent(String(relatedId))}&storagePath=SG&entityType=Request`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        files?: FolderFile[];
        viewOnly?: boolean;
      };
      if (!response.ok) {
        throw new Error(
          response.status === 403
            ? 'No tienes acceso a los archivos de esa solicitud.'
            : data.error || 'No se pudieron cargar los archivos de esa solicitud.'
        );
      }
      setRelatedFiles((prev) => ({
        ...prev,
        [relatedId]: {
          loading: false,
          error: null,
          files: Array.isArray(data.files) ? data.files : [],
          viewOnly: Boolean(data.viewOnly),
        },
      }));
    } catch (err) {
      setRelatedFiles((prev) => ({
        ...prev,
        [relatedId]: {
          loading: false,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'No se pudieron cargar los archivos de esa solicitud.',
          files: [],
          viewOnly: false,
        },
      }));
    }
  };

  const refreshAttachmentsAfterUpload = useCallback(() => {
    // Dar tiempo a Graph a indexar; no pisar al instante el merge optimista.
    window.setTimeout(() => {
      void fetchFolderContents();
    }, 600);
    window.setTimeout(() => {
      void fetchFolderContents();
    }, 2000);
    window.setTimeout(() => {
      void fetchFolderContents();
    }, 5000);
  }, [request?.id]);

  // Botón de pruebas (solo testing/local): el archivo ya se borró en OneDrive, quitarlo de la tabla.
  const handleTestAttachmentDeleted = useCallback(
    (fileId: string) => {
      setFolderContents((prev) => prev.filter((f) => String(f.id) !== String(fileId)));
      if (request?.id) removeFromAttachmentCache(request.id, fileId);
    },
    [request?.id]
  );

  // Abre el modal de justificación; el borrado real va en handleDeleteAttachment.
  const [pendingDelete, setPendingDelete] = useState<{
    fileId: string;
    fileName: string | null;
  } | null>(null);
  const requestDeleteAttachment = useCallback((fileId: string, fileName?: string | null) => {
    if (!fileId) return;
    setPendingDelete({ fileId, fileName: fileName ?? null });
  }, []);

  const handleDeleteAttachment = useCallback(
    async (fileId: string, fileName: string | null, justification: string): Promise<boolean> => {
      if (!request?.id || !fileId) return false;
      try {
        const res = await fetch('/api/requests-general/delete-attachment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId: request.id,
            fileId,
            fileName: fileName ?? null,
            justification,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(typeof data.error === 'string' ? data.error : 'No se pudo eliminar');
          return false;
        }
        setFolderContents((prev) => prev.filter((f) => String(f.id) !== String(fileId)));
        removeFromAttachmentCache(request.id, fileId);
        setOrionDocuments((prev) => {
          if (!prev[fileId]) return prev;
          const next = { ...prev };
          delete next[fileId];
          return next;
        });
        toast.success('Documento eliminado');
        refreshAttachmentsAfterUpload();
        void fetchFormValues(request.id);
        void fetchTasksRG(request.id);
        void fetchNotes(request.id);
        return true;
      } catch {
        toast.error('Error de red al eliminar el archivo');
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [request?.id, refreshAttachmentsAfterUpload]
  );

  const handleFilesChange = (files: UploadedFile[]) => {
    setAttachedFiles(files);
  };

  const downloadAllFilesAsZip = async () => {
    setLoadingDownload(true);
    if (!attachmentRows.length) return;

    try {
      const zip = new JSZip();

      for (const file of attachmentRows) {
        const url = resolveAttachmentDownloadUrl(file);

        if (!url) continue;

        const response = await axios.get(url, {
          responseType: 'blob',
          withCredentials: url.startsWith('/api/'),
        });

        const orionState = getOrionDocForFile(String(file.id));
        const hasSignedVersion =
          /\.pdf$/i.test(file.name) &&
          Boolean(orionState?.signedFileUrl || (orionState?.versions ?? []).some((v) => v.kind !== 'original'));
        const fileName =
          hasSignedVersion && /\.pdf$/i.test(file.name)
            ? file.name.replace(/\.pdf$/i, '-firmado.pdf')
            : file.name;

        zip.file(fileName, response.data);
      }

      const content = await zip.generateAsync({ type: 'blob' });

      if (!request) return;

      saveAs(content, `Request-${request.id}.zip`);

      setLoadingDownload(false);
    } catch (error) {
      console.error('Error descargando archivos en ZIP:', error);
    }
  };

  const handleFormChange = (field: string, value: string) => {
    setRequest((prev) => {
      if (!prev) return prev;
      const updatedRequest = { ...prev, [field]: value };

      if (field === 'category' && value) {
        const filtered = processCategories.filter(
          (p) => p.id_category_request === parseInt(value)
        );

        updatedRequest.id_process_category = null; 
        setFilteredProcesses(filtered);
      }

      return updatedRequest;
    });

    if (formErrors[field]) {
      setFormErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[field];
        return newErrors;
      });
    }
  };

  const handleStartEditing = () => {
    setOriginalRequest(request);
    setIsEditing(true);
    setUpdateMessage(null);
  };

  const handleCancelEditing = () => {
    if (originalRequest) {
      setRequest(originalRequest);
    }
    setIsEditing(false);
    setFormErrors({});
    setUpdateMessage(null);
  };

  const validateFields = (): Record<string, string> => {
    const errors: Record<string, string> = {};

    if (!request?.subject || request.subject.trim() === '') {
      errors.subject = 'El asunto es requerido';
    }
    if (!request?.category) {
      errors.category = 'La categoría es requerida';
    }
    if (!request?.description || request.description.trim() === '') {
      errors.description = 'La descripción es requerida';
    }

    if (resolutionData.estado) {
      if (!resolutionData.resolucion || resolutionData.resolucion.trim() === '') {
        errors.resolucion =
          'La descripción de la resolución es requerida cuando se cambia el estado';
      }
    }

    if (resolutionData.notificarPorCorreo) {
      if (!resolutionData.correo || resolutionData.correo.trim() === '') {
        errors.correo =
          'El correo electrónico es requerido cuando se selecciona notificar por correo';
      }
    }

    setFormErrors(errors);
    return errors;
  };

  const sendEmailNotification = async (): Promise<boolean> => {
    if (!process.env.API_EMAIL) {
      console.error('Error: La variable de entorno API_EMAIL no está configurada');
      setUpdateMessage({
        type: 'error',
        text: 'Error de configuración: No se puede enviar la notificación por correo. Contacte al administrador.',
      });
      return false;
    }

    try {
      const message = `Actualización de la Solicitud #${request?.id} - ${request?.subject}`;
      const emails = resolutionData.correo;

      const table: Array<Record<string, string | number | undefined>> = [
        {
          'ID de la Solicitud': request?.id,
          Asunto: request?.subject,
          Categoría: request?.category,
          Proceso: request?.process,
          Empresa: request?.company,
          'Fecha de Creación': request?.created_at
            ? new Date(request.created_at).toISOString().split('T')[0]
            : 'N/A',
        },
      ];

      const resolutionSection = resolutionData.resolucion
      ? `
        <div style="margin-top:20px;padding:15px;border-radius:8px;background:#f8f9fa;border:1px solid #e0e0e0;">
          <h3 style="margin:0 0 10px 0;font-size:16px;">Resolución agregada</h3>
          <p style="
            margin:0;
            white-space:pre-wrap;
            word-break:break-word;
            overflow-wrap:break-word;
            line-height:1.6;
            font-size:14px;
          ">
            ${resolutionData.resolucion}
          </p>
        </div>
      `
      : '';

      const outro = `
        ${resolutionSection}

        <p style="margin-top:20px;">
          Este es un mensaje automático del sistema de Solicitudes Generales.
          La solicitud #${request?.id} ha sido actualizada.
          Si tiene alguna pregunta, por favor contacte al administrador del sistema.
        </p>
      `;
      
      const result = await sendMessage(
        message,
        emails,
        table,
        outro,
        'https://farmalogica.com.co/imagenes/logos/logo20.png',
        []
      );

      console.log('Notificación por correo enviada exitosamente:', result);
      return true;
    } catch (error) {
      console.error('Error al enviar la notificación por correo:', error);
      setUpdateMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Error al enviar la notificación por correo',
      });
      return false;
    }
  };

  const sendNoteEmailNotification = async (): Promise<boolean> => {
    if (!process.env.API_EMAIL) {
      console.error('Error: La variable de entorno API_EMAIL no está configurada');
      setUpdateMessage({
        type: 'error',
        text: 'Error de configuración: No se puede enviar la notificación por correo. Contacte al administrador.',
      });
      return false;
    }

    try {
      const message = `Nueva Nota en la Solicitud #${request?.id} - ${request?.subject}`;
      const emails = noteData.correo;

      const table: Array<Record<string, string | number | undefined>> = [
        {
          'ID de la Solicitud': request?.id,
          Asunto: request?.subject,
          Categoría: request?.category,
          Proceso: request?.process,
          Empresa: request?.company,
          'Fecha de Creación': request?.created_at
            ? new Date(request.created_at).toISOString().split('T')[0]
            : 'N/A',
        },
      ];

      const noteSection = newNote
      ? `
        <div style="margin-top:20px;padding:15px;border-radius:8px;background:#f8f9fa;border:1px solid #e0e0e0;">
          <h3 style="margin:0 0 10px 0;font-size:16px;">📝 Nota agregada</h3>
          <p style="
            margin:0;
            white-space:pre-wrap;
            word-break:break-word;
            overflow-wrap:break-word;
            line-height:1.6;
            font-size:14px;
          ">
            ${newNote}
          </p>
        </div>
      `
      : '';

      const outro = `
        ${noteSection}

        <p style="margin-top:20px;">
          Este es un mensaje automático del sistema de Solicitudes Generales.
          Se ha agregado una nueva nota a la solicitud #${request?.id}.
          Si tiene alguna pregunta, por favor contacte al administrador del sistema.
        </p>
      `;

      const result = await sendMessage(
        message,
        emails,
        table,
        outro,
        'https://farmalogica.com.co/imagenes/logos/logo20.png',
        []
      );

      console.log('Notificación por correo enviada exitosamente:', result);
      return true;
    } catch (error) {
      console.error('Error al enviar la notificación por correo:', error);
      setUpdateMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Error al enviar la notificación por correo',
      });
      return false;
    }
  };

  const handleUpdateRequest = async () => {
    const validationErrors = validateFields();
    if (Object.keys(validationErrors).length > 0) {
      setUpdateMessage({
        type: 'error',
        text:
          Object.values(validationErrors)[0] ||
          'Faltan campos obligatorios. Revisa el asunto, la categoría, la descripción y la resolución.',
      });
      return;
    }

    const schedulesFollowUp =
      allowsFollowUp && followUpForm.enabled && Number(resolutionData.estado) === 2;
    if (schedulesFollowUp && !followUpForm.firstDate) {
      setUpdateMessage({
        type: 'error',
        text: 'Indica la fecha de la nueva solicitud o desmarca «Programar una nueva solicitud».',
      });
      return;
    }

    setIsUpdating(true);
    setUpdateMessage(null);

    const processChanged =
      originalRequest?.id_process_category !== request?.id_process_category;
      

    if (processChanged) {
      await addSystemNote('Se ha cambiado la categoría de la solicitud');
    }

    try {
      // Los adjuntos ya los subió FileUpload por el servidor al elegirlos (autoUpload):
      // antes se volvían a subir aquí desde el navegador con el token de Graph.
      const isReturning = Number(resolutionData.estado) === RETURNED_STATUS_ID;
      const motivo = resolutionData.resolucion?.trim() || '';

      const updateData = {
        id: request?.id,
        id_technical: userId,
        process_category: request?.id_process_category ? Number(request.id_process_category) : null,
        status: resolutionData.estado !== ''
          ? Number(resolutionData.estado)
          : Number(request?.id_status_case),
        resolucion: isReturning ? null : (resolutionData.resolucion || null),
      };

      const response = await fetch('/api/requests-general/update-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...ASKS_CELEBRATION,
        },
        body: JSON.stringify(updateData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Error al actualizar la solicitud');
      }

      const result = await response.json();

      if (schedulesFollowUp && request?.id) {
        await saveFollowUpSchedule(request.id);
      }

      let emailSent = true;
      if (resolutionData.notificarPorCorreo) {
        emailSent = await sendEmailNotification();
      }

      if (emailSent) {
        setUpdateMessage({
          type: 'success',
          text: resolutionData.notificarPorCorreo
            ? 'Solicitud actualizada exitosamente y notificación por correo enviada'
            : 'Solicitud actualizada exitosamente',
        });
      }

      if (resolutionData.estado) {
        const chosenStatus = Number(resolutionData.estado);
        const statusLabel =
          chosenStatus === RETURNED_STATUS_ID
            ? 'Devuelta'
            : chosenStatus === 2
            ? 'Resuelto'
            : chosenStatus === 3
            ? 'Cancelado'
            : (request?.status ?? '');
        setRequest((prev) =>
          prev
            ? {
                ...prev,
                status: statusLabel,
                id_status_case: chosenStatus,
                status_req: chosenStatus,
              }
            : null
        );
      }

      setOriginalRequest(request);
      setIsEditing(false);

      if (attachedFiles.length > 0) {
        setTimeout(() => fetchFolderContents(), 2000);
      }

      if (resolutionData.estado) {
        const chosenStatus = Number(resolutionData.estado);

        setResolutionData({
          ...resolutionData,
          estado: '',
          resolucion: '',
          notificarPorCorreo: false,
        });
        setShowResolution(false);

        if (isReturning) {
          // Devolver: nota con el motivo, sin notificación de cierre.
          await addSystemNote(`Solicitud devuelta. Motivo: ${motivo}`);
        } else {
          if (isClosedStatusId(chosenStatus)) {
            showClosureNotification({
              type: 'request',
              id: request?.id,
              subject: request?.subject,
              status: chosenStatus === 3 ? 'cancelled' : 'resolved',
              celebrated: result?.celebrate === true,
            });
          }
          await addSystemNote('Se ha cerrado la solicitud');
        }
      }
    } catch (error) {
      console.error('Error updating request:', error);
      setUpdateMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Error al actualizar la solicitud',
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleReopenRequest = async () => {
    const motivo = reopenReason.trim();
    if (!motivo) {
      setReopenError('El motivo de la reapertura es obligatorio.');
      return;
    }
    if (!request?.id || !userId) return;

    setReopenSubmitting(true);
    setReopenError('');
    try {
      const response = await fetch('/api/requests-general/update-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: request.id,
          id_technical: userId,
          process_category: request.id_process_category
            ? Number(request.id_process_category)
            : null,
          status: OPEN_STATUS_ID,
          resolucion: null,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Error al reabrir la solicitud');
      }

      await addSystemNote(`Solicitud reabierta. Motivo: ${motivo}`);

      setRequest((prev) =>
        prev
          ? {
              ...prev,
              status: 'En progreso',
              id_status_case: OPEN_STATUS_ID,
              status_req: OPEN_STATUS_ID,
            }
          : null
      );

      setReopenModalOpened(false);
      setReopenReason('');
      setUpdateMessage({
        type: 'success',
        text: 'Solicitud reabierta correctamente',
      });
    } catch (error) {
      console.error('Error reopening request:', error);
      setReopenError(
        error instanceof Error ? error.message : 'Error al reabrir la solicitud'
      );
    } finally {
      setReopenSubmitting(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const openRelatedRequest = (relatedId: number) => {
    window.open(`/process/request-general/view-request?id=${relatedId}`, '_blank', 'noopener');
  };

  const renderRelatedStatus = (status?: number | null) => {
    const info = status != null ? RELATED_STATUS[Number(status)] : undefined;
    return (
      <Badge size='sm' variant='light' color={info?.color ?? 'gray'}>
        {info?.label ?? 'Sin estado'}
      </Badge>
    );
  };

  const renderRelatedFiles = (relatedId: number) => {
    const state = relatedFiles[relatedId];
    if (!state || state.loading) {
      return (
        <Group justify='center' py='md'>
          <Loader size='sm' />
        </Group>
      );
    }
    if (state.error) {
      return (
        <Alert icon={<IconAlertCircle size={18} />} color='red' radius='md'>
          <Group justify='space-between' wrap='wrap' gap='xs'>
            <Text size='sm'>{state.error}</Text>
            <Button size='xs' variant='light' color='red' onClick={() => void fetchRelatedFiles(relatedId)}>
              Reintentar
            </Button>
          </Group>
        </Alert>
      );
    }
    if (state.files.length === 0) {
      return (
        <Text size='sm' c='dimmed' ta='center' py='sm'>
          Esta solicitud no tiene archivos
        </Text>
      );
    }
    return (
      <Table horizontalSpacing='sm' verticalSpacing='xs' highlightOnHover withTableBorder>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Archivo</Table.Th>
            <Table.Th visibleFrom='sm'>Tamaño</Table.Th>
            <Table.Th visibleFrom='sm'>Fecha</Table.Th>
            <Table.Th style={{ width: 1 }} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {state.files.map((file) => {
            const url = getFolderFileUrl(file);
            return (
              <Table.Tr key={file.id}>
                <Table.Td>
                  <Group gap={6} wrap='nowrap'>
                    <IconFile size={16} className='text-gray-400' style={{ flexShrink: 0 }} />
                    <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
                      {file.name}
                    </Text>
                  </Group>
                </Table.Td>
                <Table.Td visibleFrom='sm'>
                  <Text size='xs' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                    {typeof file.size === 'number' ? formatFileSize(file.size) : '—'}
                  </Text>
                </Table.Td>
                <Table.Td visibleFrom='sm'>
                  <Text size='xs' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                    {file.lastModifiedDateTime
                      ? new Date(file.lastModifiedDateTime).toLocaleDateString('es-CO')
                      : '—'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {state.viewOnly || !url ? (
                    // Restricted flow: no direct link, same viewer the request itself uses.
                    <ViewOnlyAttachmentButton
                      fileName={file.name}
                      src={buildSynerLinkAttachmentFileUrl({ requestId: relatedId, fileId: String(file.id) })}
                    />
                  ) : phone ? (
                    <PhoneFileButton
                      fileName={file.name}
                      downloadUrl={buildSynerLinkAttachmentFileUrl({ requestId: relatedId, fileId: String(file.id), download: true })}
                      sizeBytes={file.size ?? null}
                    />
                  ) : (
                    <Tooltip label='Ver / Descargar' withArrow>
                      <ActionIcon
                        component='a'
                        href={url}
                        target='_blank'
                        rel='noopener noreferrer'
                        variant='light'
                        color='blue'
                        radius='xl'
                        aria-label={`Ver o descargar ${file.name}`}
                      >
                        <IconDownload size={16} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    );
  };

  const renderRelatedRequest = (related: RelatedRequest, caption: string) => (
    <Accordion.Item key={related.id} value={String(related.id)}>
      <Accordion.Control>
        <Group justify='space-between' wrap='wrap' gap='xs'>
          <Stack gap={2} style={{ minWidth: 0, flex: '1 1 240px' }}>
            <Group gap={6} wrap='wrap'>
              <Text size='sm' fw={700}>
                Solicitud #{related.id}
                {related.consecutive ? ` · ${related.consecutive}` : ''}
              </Text>
              {renderRelatedStatus(related.status_req)}
            </Group>
            {related.subject_request && (
              <Text size='sm' lineClamp={1}>
                {related.subject_request}
              </Text>
            )}
            <Text size='xs' c='dimmed'>
              {[related.process, caption].filter(Boolean).join(' · ')}
            </Text>
          </Stack>
          <Text size='xs' c='dimmed'>
            Archivos de la solicitud #{related.id}
          </Text>
        </Group>
      </Accordion.Control>
      <Accordion.Panel>
        <Group justify='flex-end' mb='xs'>
          <Button
            size='xs'
            variant='light'
            leftSection={<IconExternalLink size={14} />}
            onClick={() => openRelatedRequest(related.id)}
          >
            Abrir solicitud
          </Button>
        </Group>
        {renderRelatedFiles(related.id)}
      </Accordion.Panel>
    </Accordion.Item>
  );

  const isRequestResolved = () => {
    const statusText = request?.status?.toLowerCase() ?? '';
    const statusId = Number(request?.id_status_case ?? request?.status_req);
    // Una solicitud DEVUELTA no se considera cerrada: se puede editar / reabrir.
    if (statusId === RETURNED_STATUS_ID || statusText.includes('devuel')) {
      return false;
    }
    // Solo el ESTADO de la solicitud cierra edición/adjuntos.
    // Un PDF firmado en Orion cierra su flujo de archivo, NO la solicitud:
    // no usar request.resolution (notas GSS Firma / texto residual) como candado.
    return (
      statusId === 2 ||
      statusId === 3 ||
      statusText.includes('resuelt') ||
      statusText.includes('cancel') ||
      statusText.includes('completad')
    );
  };

  const handleAddNote = async () => {
    if (!newNote.trim() || !request?.id || !userId) return;

    try {
      const response = await fetch('/api/requests-general/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id_request: request.id,
          note: newNote.trim(),
          created_by: userId,
        }),
      });

      if (response.ok) {
        setNewNote('');
        setSelectedNoteEmails([]);
        await fetchNotes(request.id);

        if (noteData.notificarPorCorreo) {
          const emailSent = await sendNoteEmailNotification();
          if (emailSent) {
            setUpdateMessage({
              type: 'success',
              text: 'Nota agregada exitosamente y notificación por correo enviada',
            });
          }
        }
      } else {
        const errorData = await response.json();
        console.error('Error al agregar nota:', errorData.error);
        toast.error(errorData.error || 'No se pudo agregar la nota');
      }
    } catch (error) {
      console.error('Error adding note:', error);
    }
  };

  // Reenvía a SAPSEND los adjuntos de la solicitud (los lee desde OneDrive el servidor).
  const triggerSapsendFiles = async (showToast: boolean) => {
    if (!request?.id) return;
    if (showToast) setSapsendFilesSending(true);
    try {
      const res = await fetch('/api/requests-general/sapsend-files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: request.id }),
      });
      const data = await res.json().catch(() => null);
      if (!showToast) return;
      if (res.status === 202 || data?.pending) {
        toast('La solicitud aún no está en SAPSEND; intenta de nuevo en un momento.', { icon: '⏳' });
      } else if (res.ok && data?.ok) {
        toast.success(
          data.sent > 0 ? `Archivos enviados a SAPSEND (${data.sent})` : 'Sin archivos para enviar'
        );
      } else {
        toast.error(data?.error || 'No se pudieron enviar los archivos a SAPSEND');
      }
    } catch (err) {
      console.error('Error enviando archivos a SAPSEND:', err);
      if (showToast) toast.error('Error de red al enviar archivos a SAPSEND');
    } finally {
      if (showToast) setSapsendFilesSending(false);
    }
  };

  const addSystemNote = async (text: string) => {
    if (!request?.id || !userId) return;

    try {
      const response = await fetch('/api/requests-general/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id_request: request.id,
          note: text,
          created_by: userId,
        }),
      });

      if (response.ok) {
        await fetchNotes(request.id);
      } else {
        const errorData = await response.json();
        console.error('Error al agregar nota:', errorData.error);
        toast.error(errorData.error || 'No se pudo agregar la nota');
      }
    } catch (error) {
      console.error('Error adding note:', error);
    }
  };

  const handleViewTask = (task: ViewTasksRequestGeneral) => {
    sessionStorage.removeItem('selectedRequest');

    router.push(`/process/request-general/view-activities?id=${task.id}`);
  };

  const handleUpdateTaskAssigned = async (taskId: number, newUserId: string | null) => {
    if (!newUserId) return;
    try {
      setUpdatingAssigneeId(taskId);
      const response = await fetch('/api/requests-general/update-task-assigned', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: taskId, id_assigned: newUserId }),
      });
      if (response.ok) {
        toast.success('Asignado actualizado exitosamente');
        if (request?.id) await fetchTasksRG(request.id);
      } else {
        const err = await response.json().catch(() => ({}));
        console.error('Error al actualizar asignado:', err.error || response.statusText);
        toast.error(err.error || 'No se pudo actualizar el asignado');
      }
    } catch (error) {
      console.error('Error updating task assignee:', error);
    } finally {
      setUpdatingAssigneeId(null);
    }
  };

  useEffect(() => {
    if (request?.id) {
      const storedFiles = localStorage.getItem(`request-${request.id}-files`);
      if (storedFiles) {
        try {
          const parsedFiles = JSON.parse(storedFiles);
          setAttachedFiles(parsedFiles);
        } catch (error) {
          console.error('Error loading stored files:', error);
        }
      }
    }
  }, [request?.id]);

  useEffect(() => {
    if (request?.id && attachedFiles.length > 0) {
      localStorage.setItem(`request-${request.id}-files`, JSON.stringify(attachedFiles));
    } else if (request?.id) {
      localStorage.removeItem(`request-${request.id}-files`);
    }
  }, [attachedFiles, request?.id]);

  const getStatusColorTask = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'sin empezar':
        return 'gray';
      case 'abierto':
        return 'blue';
      case 'resuelto':
        return 'green';
      case 'cancelado':
        return 'red';
      default:
        return 'red';
    }
  };

  const getStatusTask = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'sin empezar':
        return 'Sin Empezar';
      case 'abierto':
        return 'En Progreso';
      case 'resuelto':
        return 'Resuelto';
      case 'cancelado':
        return 'Cancelado';
      default:
        return status || 'Desconocido';
    }
  };

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'pendiente':
        return 'orange';
      case 'en progreso':
      case 'abierto':
        return 'blue';
      case 'completada':
        return 'green';
      case 'devuelta':
      case 'devuelto':
        return 'orange';
      default:
        return 'gray';
    }
  };

  const getBreadcrumbHref = (from: string) => {
    switch (from) {
      case 'general-requests':
        return '/process/request-general/general-requests';
      case 'assigned-requests':
        return '/process/request-general/assigned-requests';
      case 'viewer-request':
        return '/process/request-general/viewer-request';
      case 'pharmacovigilance':
        return '/process/request-general/pharmacovigilance';
      case 'technovigilance':
        return '/process/request-general/technovigilance';
      case 'create-request':
      default:
        return '/process/request-general/create-request';
    }
  };

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    isVigilanceModuleKey(from)
      ? { title: VIGILANCE_PROGRAMS[from].moduleTitle, href: getBreadcrumbHref(from) }
      : { title: 'Solicitudes Generales', href: getBreadcrumbHref(from) },
    { title: 'Detalle de la Solicitud', href: '#' },
  ].map((item, index) =>
    item.href !== '#' ? (
      <Link key={index} href={item.href} passHref>
        <Anchor component='span' className='hover:text-blue-6 transition-colors'>
          {item.title}
        </Anchor>
      </Link>
    ) : (
      <span key={index} className='text-gray-500'>
        {item.title}
      </span>
    )
  );
  
  if (loading) {
    return (
      <div className='app-canvas flex items-center justify-center'>
        <div className='text-center'>
          <div className='animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4'></div>
          <Text size='lg'>Cargando detalles de la solicitud...</Text>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className='app-canvas flex items-center justify-center'>
        <Card shadow='sm' p='xl' radius='md' withBorder className='max-w-md'>
          <Alert icon={<IconAlertCircle size={20} />} title='Error' color='red' mb='md'>
            {error}
          </Alert>
          <Button
            fullWidth
            onClick={() => router.push('/process/request-general/create-request')}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver al Panel de Solicitudes
          </Button>
        </Card>
      </div>
    );
  }

  if (!request) {
    return (
      <div className='app-canvas flex items-center justify-center'>
        <Card shadow='sm' p='xl' radius='md' withBorder className='max-w-md'>
          <Text size='lg' fw={500} mb='md' className='text-center'>
            Solicitud no encontrada
          </Text>
          <Button
            fullWidth
            onClick={() => router.push('/process/request-general/create-request')}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver al Panel de Solicitudes
          </Button>
        </Card>
      </div>
    );
  }

  const handleSapsendResend = async () => {
    if (!request) return;
    setSapsendResending(true);
    try {
      const res = await fetch('/api/requests-general/sapsend-resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: request.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setRequest((prev) =>
          prev
            ? {
                ...prev,
                sapsend_status: 'sent',
                sapsend_error: null,
                id_treasury_requests: data.id_treasury_requests ?? prev.id_treasury_requests,
                numero_sapsend: data.numero ?? prev.numero_sapsend,
              }
            : prev
        );
        toast.success('Solicitud enviada a SAPSEND correctamente');
      } else {
        const msg = data?.error || 'No se pudo enviar a SAPSEND';
        setRequest((prev) =>
          prev ? { ...prev, sapsend_status: 'failed', sapsend_error: msg } : prev
        );
        toast.error(msg);
      }
    } catch (err) {
      console.error('Error reenviando a SAPSEND:', err);
      toast.error('Error de red al reenviar a SAPSEND');
    } finally {
      setSapsendResending(false);
    }
  };

  const renderSapsendStatus = () => {
    if (!request?.sapsend_status) return null;
    const status = request.sapsend_status;
    const isSent = status === 'sent';
    const color = isSent ? 'green' : status === 'pending' ? 'yellow' : 'red';
    const label = isSent ? 'Enviado' : status === 'pending' ? 'Pendiente' : 'No enviado';
    return (
      <Alert
        color={color}
        variant='light'
        mb='4'
        title={
          <Group gap='xs'>
            <Text fw={600}>SAPSEND — Tesorería</Text>
            <Badge color={color} variant='light' size='sm'>
              {label}
            </Badge>
          </Group>
        }
      >
        <Stack gap={6}>
          {isSent && userId == "cmgqz404x0000ct9k1j8xdet1" && (
            <Text size='sm'>
              Solicitud de tesorería creada
              {request.numero_sapsend ? ` · N° ${request.numero_sapsend}` : ''}
              {request.id_treasury_requests ? ` (ID ${request.id_treasury_requests})` : ''}.
            </Text>
          )}
          {request.sapsend_auth_status === 'failed' && request.sapsend_auth_error && userId == "cmgqz404x0000ct9k1j8xdet1" && (
            <Text size='sm' c='red'>
              Autorización no aplicada en SAPSEND: {request.sapsend_auth_error}
            </Text>
          )}
          {!isSent && request.sapsend_error && userId == "cmgqz404x0000ct9k1j8xdet1" && (
            <Text size='sm' c='red'>
              {request.sapsend_error}
            </Text>
          )}
          {request.sapsend_files_error && userId == "cmgqz404x0000ct9k1j8xdet1" && (
            <Text size='sm' c='red'>
              Archivos: {request.sapsend_files_error}
            </Text>
          )}
          <Group gap='xs'>
            {!isSent && userId == "cmgqz404x0000ct9k1j8xdet1" && (
              <Button
                size='xs'
                color='blue'
                leftSection={<IconRefresh size={14} />}
                loading={sapsendResending}
                onClick={handleSapsendResend}
              >
                Reenviar a SAPSEND
              </Button>
            )}
            {userId == "cmgqz404x0000ct9k1j8xdet1" && (
            <Button
              size='xs'
              variant='light'
              color='blue'
              leftSection={<IconRefresh size={14} />}
              loading={sapsendFilesSending}
              onClick={() => triggerSapsendFiles(true)}
            >
              Reenviar archivos a SAPSEND
            </Button>
            )}
          </Group>
        </Stack>
      </Alert>
    );
  };

  const hasOrionSignatureField = requestFormValues.some(
    (fv) => fv.field_type === ORION_SIGNATURE_FIELD_TYPE
  );
  const hasOrionDocuments = Object.keys(orionInitialDocuments).length > 0;
  const hasPdfAttachments = attachmentRows.some((f) => /\.pdf$/i.test(f.name));
  // Word en preparación (etapa previa a la firma): también usa la tabla de firma.
  const hasWordAttachments = attachmentRows.some((f) => isWordDraftFileName(f.name));
  // Firma en solicitud normal: basta con PDFs adjuntos (o bag Orion).
  const showOrionPanel =
    hasPdfAttachments || hasWordAttachments || hasOrionSignatureField || hasOrionDocuments;
  const currentUserEmailNorm = String(session?.user?.email || '')
    .trim()
    .toLowerCase();
  const userIsCurrentOrionSigner = Object.values({
    ...orionInitialDocuments,
    ...orionDocuments,
  }).some((doc) => {
    const pending = getCurrentPendingSigner(doc.signers);
    if (!pending || !currentUserEmailNorm) return false;
    return String(pending.email || '').trim().toLowerCase() === currentUserEmailNorm;
  });
  const userAlreadySignedOrion = Object.values({
    ...orionInitialDocuments,
    ...orionDocuments,
  }).some((doc) =>
    (doc.signers ?? []).some(
      (s) =>
        String(s.email || '').trim().toLowerCase() === currentUserEmailNorm &&
        isSignerCompleted(s.status)
    )
  );
  const orionWorkflowLocked = isRequestResolved();
  const autoOpenFile = orionFileIdParam
    ? attachmentRows.find(
        (f) => String(f.id) === String(orionFileIdParam) && /\.pdf$/i.test(f.name)
      )
    : undefined;
  // Solo abrir firma si vino explícitamente a firmar/gestionar (no por from=authorization solo).
  const fallbackManageOrSignFile =
    !autoOpenFile &&
    (orionActionParam === 'sign' || orionActionParam === 'manage')
      ? attachmentRows.find((f) => /\.pdf$/i.test(f.name))
      : undefined;
  const deepLinkFileId = autoOpenFile
    ? String(autoOpenFile.id)
    : fallbackManageOrSignFile
      ? String(fallbackManageOrSignFile.id)
      : null;
  const deepLinkPdfUrl = deepLinkFileId
    ? resolveRequestPdfAccessUrl({
        requestId: request.id,
        fileId: deepLinkFileId,
        state: getOrionDocForFile(deepLinkFileId),
      })
    : null;
  const deepLinkAction: 'sign' | 'manage' | 'view' | null = (() => {
    // La validación la abre el panel de revisión del adjunto, no el asistente de firma.
    if (orionActionParam === 'review') return null;
    const raw: 'sign' | 'manage' | 'view' | null =
      orionActionParam === 'sign' || orionActionParam === 'manage' || orionActionParam === 'view'
        ? orionActionParam
        : orionFileIdParam
          ? 'sign'
          : null;
    if ((raw !== 'sign' && raw !== 'view') || !deepLinkFileId || !currentUserEmailNorm) return raw;
    const doc =
      orionDocuments[deepLinkFileId] ||
      orionInitialDocuments[deepLinkFileId] ||
      {};
    // Ya firmó (o el documento terminó): volver desde Autorizaciones no reabre la ventana de firma.
    if (allSlotsCompletedForEmail(doc.signers, currentUserEmailNorm)) return null;
    if (raw === 'view') {
      const stView = String(doc.status || '').toUpperCase();
      return stView === 'FIRMADO' || stView === 'RECHAZADO' ? null : raw;
    }
    const pending = getCurrentPendingSigner(doc.signers);
    if (
      pending &&
      String(pending.email || '').trim().toLowerCase() !== currentUserEmailNorm
    ) {
      return null;
    }
    const st = String(doc.status || '').toUpperCase();
    if (st === 'FIRMADO' || st === 'RECHAZADO') return null;
    // En validación (o aún sin enviar a firma) no hay nada que firmar: solo se ve la solicitud.
    if (doc.review && doc.review.status !== 'APROBADO') return null;
    if (!['PENDIENTE_FIRMA', 'EN_PROCESO'].includes(st)) return null;
    return raw;
  })();

  const typePanels = (
    <>
      {/* Sales: the offer in SAP (data, credit, relation map and lines), over the data of the request. */}
      <SalesOfferDetail requestId={request.id} mb='lg' />
      <PriceUpdateDetail requestId={request.id} mb='lg' />

      {/* Purchases: the request in SAP (data, annexes, traceability, history and lines), full width like Sales. */}
      <PurchaseRequestDetail requestId={request.id} mb='lg' />

      {/* Pharmacovigilance: case status, emails and case history inside the request. */}
      {isVigilanceModuleKey(request.module_key) && (
        <PharmacovigilanceCasePanel requestId={request.id} mb='lg' onEventsLoaded={handleCaseEvents} />
      )}
    </>
  );

  const noteItems = (
    <Stack gap='sm' py={4}>
      {interactionItems.length > 0 ? (
        interactionItems.map((item) => {
          if (item.kind === 'email') {
            const ev = item.event;
            const incoming = ev.type === 'email_in';
            return (
              <Box
                key={`case-email-${ev.id}`}
                style={{ display: 'flex', justifyContent: incoming ? 'flex-start' : 'flex-end' }}
              >
                <Box
                  maw='85%'
                  px='sm'
                  py='xs'
                  style={{
                    borderRadius: 14,
                    background: 'color-mix(in srgb, var(--mantine-color-blue-6) 10%, var(--app-surface))',
                    border: '1px solid color-mix(in srgb, var(--mantine-color-blue-6) 35%, var(--app-border))',
                  }}
                >
                  <Group gap={8} mb={4} wrap='nowrap'>
                    <ThemeIcon size={24} radius='xl' color='blue' variant='light'>
                      {incoming ? <IconInbox size={14} /> : <IconMailForward size={14} />}
                    </ThemeIcon>
                    <Text size='xs' fw={600} lineClamp={1}>
                      {eventTitle(ev)}
                    </Text>
                    <Text size='10px' c='dimmed' ml='auto' style={{ whiteSpace: 'nowrap' }}>
                      {formatDateCO(ev.createdAt, { month: 'short' })}
                    </Text>
                  </Group>
                  <Text size='xs' c='dimmed'>
                    {ev.createdByName || 'Sistema'}
                    {ev.emailTo ? ` · ${incoming ? 'De' : 'Para'}: ${ev.emailTo}` : ''}
                  </Text>
                  {ev.emailSubject && (
                    <Text size='xs' fw={600} mt={2}>
                      Asunto: {ev.emailSubject}
                    </Text>
                  )}
                  {ev.message && (
                    <Text size='sm' mt={4} className='whitespace-pre-line' style={{ lineHeight: 1.5 }}>
                      {ev.message}
                    </Text>
                  )}
                </Box>
              </Box>
            );
          }
          const note = item.note;
          const isCurrentUser = note.createdBy === userName;
          return (
            <Box
              key={note.id_note}
              style={{
                display: 'flex',
                justifyContent: isCurrentUser ? 'flex-end' : 'flex-start',
              }}
            >
              <Box
                maw='85%'
                px='sm'
                py='xs'
                style={{
                  borderRadius: 14,
                  borderBottomRightRadius: isCurrentUser ? 4 : 14,
                  borderBottomLeftRadius: isCurrentUser ? 14 : 4,
                  background: isCurrentUser
                    ? 'color-mix(in srgb, var(--app-accent) 16%, var(--app-surface))'
                    : 'var(--app-surface-raised)',
                  border: '1px solid var(--app-border)',
                }}
              >
                <Group gap={8} mb={6} wrap='nowrap'>
                  <Avatar
                    size={24}
                    radius='xl'
                    src={note.createdByImage || null}
                    name={note.createdBy || brandName()}
                    color='initials'
                    data-testid='note-author-avatar'
                  />
                  <Text size='xs' fw={600} lineClamp={1}>
                    {note.createdBy || brandName()}
                  </Text>
                  {note.creation_date && (
                    <Text size='10px' c='dimmed' ml='auto' style={{ whiteSpace: 'nowrap' }}>
                      {formatDateCO(note.creation_date, { month: 'short' })}
                    </Text>
                  )}
                </Group>
                <NoteBody text={note.note} />
              </Box>
            </Box>
          );
        })
      ) : (
        <Stack align='center' py='xl' gap={4}>
          <Text size='sm' c='dimmed'>
            No hay interacciones registradas
          </Text>
          <Text size='xs' c='dimmed'>
            Sé el primero en añadir un comentario
          </Text>
        </Stack>
      )}
      <div ref={chatEndRef} />
    </Stack>
  );

  const noteComposer = (
    <Stack gap='xs'>
      <Group align='flex-end' gap='sm' wrap='nowrap'>
        <Textarea
          placeholder='Escribe un mensaje…'
          value={newNote}
          onChange={(e) => setNewNote(e.target.value)}
          minRows={2}
          autosize
          maxRows={4}
          disabled={!userId || loadingUserId}
          style={{ flex: 1 }}
          styles={{
            input: {
              borderRadius: 10,
              background: 'var(--app-surface-raised)',
              borderColor: 'var(--app-border)',
            },
          }}
        />
        <ActionIcon
          variant='filled'
          color='blue'
          size='lg'
          radius='md'
          onClick={handleAddNote}
          disabled={!userId || loadingUserId || !newNote.trim()}
          aria-label='Enviar mensaje'
            data-testid='send-note'
        >
          <IconCheck size={18} />
        </ActionIcon>
      </Group>

      <Checkbox
        label='Notificar por correo'
        size='xs'
        checked={noteData.notificarPorCorreo}
        onChange={(e) => {
          const checked = e.currentTarget.checked;
          setNoteData({
            ...noteData,
            notificarPorCorreo: checked,
            correo: checked ? noteData.correo : '',
          });
          if (!checked) {
            setSelectedNoteEmails([]);
          }
        }}
      />

      {noteData.notificarPorCorreo && (
        <MultiSelect
          placeholder='Destinatarios del correo…'
          data={availableUsers}
          value={selectedNoteEmails}
          onChange={(values) => {
            setSelectedNoteEmails(values);
            setNoteData({
              ...noteData,
              correo: values.join('; '),
            });
          }}
          searchable
          clearable
          nothingFoundMessage='No se encontraron usuarios'
          disabled={loadingUsers}
          size='xs'
        />
      )}

      {(!userId || loadingUserId) && (
        <Text size='xs' c='orange'>
          {loadingUserId
            ? 'Cargando información del usuario…'
            : 'No se pudo identificar al usuario actual'}
        </Text>
      )}
    </Stack>
  );

  const orionPanel = showOrionPanel && (
    <OrionSignaturePanel
      requestId={request?.id ?? Number(id)}
      requestTitle={request?.subject}
      initialDocuments={orionInitialDocuments}
      createdByEmail={request?.requester_email}
      requesterId={request?.id_requester != null ? String(request.id_requester) : null}
      currentUserEmail={session?.user?.email ?? undefined}
      currentUserId={
        userId ||
        (session?.user?.id != null ? String(session.user.id) : undefined)
      }
      participants={orionParticipants}
      availableUsers={availableUsers}
      currentUserName={session?.user?.name ?? undefined}
      companyId={request?.id_company ?? null}
      onDocumentsChange={handleOrionDocumentsChange}
      workflowLocked={orionWorkflowLocked}
      autoOpenFileId={deepLinkFileId}
      autoOpenAction={deepLinkAction}
      autoOpenFileName={autoOpenFile?.name || fallbackManageOrSignFile?.name || null}
      autoOpenPdfUrl={deepLinkPdfUrl}
      fromAuthorization={from === 'authorization'}
    />
  );

  const closeForm = !isRequestResolved() && isEditing && canClose && (
    <Stack>
      <Select
        label='Estado de la solicitud'
        placeholder='Selecciona estado'
        data={[
          { value: '2', label: 'Resuelto' },
          { value: '3', label: 'Cancelado' },
          { value: '7', label: 'Devolver' },
        ]}
        value={resolutionData.estado}
        onChange={(val) =>
          setResolutionData({ ...resolutionData, estado: val || '' })
        }
        error={formErrors.estado}
      />
      {allowsFollowUp && resolutionData.estado === '2' && (
        <Paper withBorder radius='md' p='sm'>
          <Stack gap='xs'>
            <Checkbox
              label='Programar una nueva solicitud que se desprenda de esta'
              description={
                followUpSchedule
                  ? 'Ya hay una programación activa; si la cambias, se reemplaza.'
                  : 'Se creará automáticamente en la fecha indicada, una vez o de forma periódica.'
              }
              checked={followUpForm.enabled}
              onChange={(e) => {
                const enabled = e.currentTarget.checked;
                setFollowUpForm((prev) => ({ ...prev, enabled }));
              }}
            />
            {followUpForm.enabled && (
              <Grid gutter='xs'>
                <Grid.Col span={{ base: 12, sm: 4 }}>
                  <TextInput
                    type='date'
                    label='Fecha de la nueva solicitud'
                    required
                    value={followUpForm.firstDate}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => {
                      const firstDate = e.currentTarget.value;
                      setFollowUpForm((prev) => ({ ...prev, firstDate }));
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 6, sm: 4 }}>
                  <Select
                    label='Frecuencia'
                    data={FOLLOW_UP_FREQUENCIES}
                    value={followUpForm.frequency}
                    allowDeselect={false}
                    onChange={(val) =>
                      setFollowUpForm((prev) => ({
                        ...prev,
                        frequency: val || FOLLOW_UP_ONCE,
                      }))
                    }
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 6, sm: 4 }}>
                  <TextInput
                    type='time'
                    label='Hora'
                    value={followUpForm.time}
                    onChange={(e) => {
                      const time = e.currentTarget.value;
                      setFollowUpForm((prev) => ({ ...prev, time }));
                    }}
                  />
                </Grid.Col>
                <Grid.Col span={12}>
                  <TextInput
                    label='Asunto de la nueva solicitud'
                    placeholder={`Renovación – ${request?.subject ?? 'Solicitud'} (origen #${request?.id ?? ''})`}
                    value={followUpForm.subject}
                    maxLength={255}
                    onChange={(e) => {
                      const subject = e.currentTarget.value;
                      setFollowUpForm((prev) => ({ ...prev, subject }));
                    }}
                  />
                </Grid.Col>
              </Grid>
            )}
          </Stack>
        </Paper>
      )}
      <Checkbox
        label='¿Notificar por correo electrónico a los usuarios?'
        checked={resolutionData.notificarPorCorreo}
        onChange={(e) => {
          const checked = e.currentTarget.checked;
          if (checked) {
            const requesterEmail = request?.requester_email?.trim();
            const defaultEmails = requesterEmail ? [requesterEmail] : [];
            setSelectedEmails(defaultEmails);
            setResolutionData({
              ...resolutionData,
              notificarPorCorreo: true,
              correo: defaultEmails.join('; '),
            });
          } else {
            setResolutionData({
              ...resolutionData,
              notificarPorCorreo: false,
              correo: '',
            });
            setSelectedEmails([]);
          }
        }}
        mb='sm'
      />
      {resolutionData.notificarPorCorreo && (
        <MultiSelect
          label='Correo electrónico de contacto'
          placeholder='Buscar y seleccionar usuarios...'
          data={availableUsers}
          value={selectedEmails}
          onChange={(values) => {
            setSelectedEmails(values);
            setResolutionData({
              ...resolutionData,
              correo: values.join('; '),
            });
          }}
          searchable
          clearable
          nothingFoundMessage='No se encontraron usuarios'
          error={formErrors.correo}
          disabled={loadingUsers}
        />
      )}
      <Textarea
        label='Descripción de la resolución'
        placeholder='Describe la resolución aplicada...'
        value={resolutionData.resolucion}
        onChange={(e) =>
          setResolutionData({
            ...resolutionData,
            resolucion: e.currentTarget.value,
          })
        }
        minRows={3}
        error={formErrors.resolucion}
      />
    </Stack>
  );

  const vigilanceReport = (
    <>
      {/* Farmacovigilancia: the adverse event report organized by section (read-only web answers). */}
      {isVigilanceModuleKey(request.module_key) && requestFormValues.length > 0 && (
        <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
          <Title order={3} mb='md' className='flex items-center gap-2'>
            <IconTag size={20} />
            {VIGILANCE_PROGRAMS[request.module_key].reportNoun}
          </Title>
          <PharmacovigilanceReportSheet
            program={request.module_key}
            values={requestFormValues
              .filter(isListedAnswer)
              .map((fv, i) => ({ label: fv.field_label, value: fv.option_label || fv.value_text, displayOrder: i }))}
          />
        </Card>
      )}
    </>
  );

  const relatedCard = (originRequest ||
    derivedRequests.length > 0 ||
    sourceRequest ||
    followUpRequests.length > 0 ||
    followUpSchedule) && (
    <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
      <Title order={3} className='flex items-center gap-2' mb='xs'>
        <IconSitemap size={20} />
        Solicitudes relacionadas
      </Title>
      <Text size='sm' c='dimmed' mb='md'>
        Despliega una solicitud para ver sus archivos. Solo se pueden ver o descargar; se
        gestionan desde su propia solicitud.
      </Text>
      {followUpSchedule && (
        <Alert
          color='teal'
          variant='light'
          radius='md'
          mb='md'
          icon={<IconCalendarRepeat size={18} />}
          title='Nueva solicitud programada'
        >
          <Group justify='space-between' wrap='wrap' gap='xs'>
            <Stack gap={2}>
              <Text size='sm'>{followUpSchedule.subject}</Text>
              <Text size='xs' c='dimmed'>
                {followUpSchedule.preset === FOLLOW_UP_ONCE
                  ? 'Una sola vez'
                  : describeCron(followUpSchedule.cronExpression)}
                {' · Próxima: '}
                {new Date(followUpSchedule.nextRunDate).toLocaleString('es-CO', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  timeZone: 'America/Bogota',
                })}
              </Text>
            </Stack>
            <Button
              size='xs'
              variant='light'
              color='red'
              loading={cancellingFollowUp}
              onClick={() => void cancelFollowUpSchedule()}
            >
              Cancelar programación
            </Button>
          </Group>
        </Alert>
      )}
      <Accordion
        variant='separated'
        radius='md'
        multiple
        onChange={(values) => values.forEach((v) => void fetchRelatedFiles(Number(v)))}
      >
        {originRequest && (
          <>
            <Text size='sm' fw={600} mb={6}>
              Se desprende de
            </Text>
            {renderRelatedRequest(
              originRequest,
              originRequest.origin_task ? `Tarea «${originRequest.origin_task}»` : ''
            )}
          </>
        )}
        {derivedRequests.length > 0 && (
          <>
            <Text size='sm' fw={600} mb={6} mt={originRequest ? 'md' : 0}>
              Solicitudes derivadas ({derivedRequests.length})
            </Text>
            {derivedRequests.map((d) =>
              renderRelatedRequest(d, d.origin_task ? `Generada por la tarea «${d.origin_task}»` : '')
            )}
          </>
        )}
        {sourceRequest && (
          <>
            <Text
              size='sm'
              fw={600}
              mb={6}
              mt={originRequest || derivedRequests.length > 0 ? 'md' : 0}
            >
              Se desprende de la solicitud #{sourceRequest.id}
            </Text>
            {renderRelatedRequest(sourceRequest, 'Programada al resolverla')}
          </>
        )}
        {followUpRequests.length > 0 && (
          <>
            <Text
              size='sm'
              fw={600}
              mb={6}
              mt={originRequest || derivedRequests.length > 0 || sourceRequest ? 'md' : 0}
            >
              Solicitudes generadas por la programación ({followUpRequests.length})
            </Text>
            {followUpRequests.map((f) => renderRelatedRequest(f, 'Creada por la programación'))}
          </>
        )}
      </Accordion>
    </Card>
  );

  const attachments = (
    <>
      {!phone && (
                  <Group justify='space-between' align='center' mb='md' wrap='wrap'>
                    <Title order={3} className='flex items-center gap-2'>
                      <IconEye size={20} />
                      Archivos adjuntos
                      {attachmentRows.length > 0 ? (
                        <Text span size='sm' c='dimmed' fw={400}>
                          ({attachmentRows.length})
                        </Text>
                      ) : null}
                    </Title>
                    {attachmentRows.length > 0 && !viewOnlyAttachments && (
                      <Button
                        size='xs'
                        variant='light'
                        color='blue'
                        onClick={downloadAllFilesAsZip}
                        disabled={loadingDownload}
                      >
                        Descargar todos
                      </Button>
                    )}
                  </Group>
      )}

                {attachmentRows.length > 0 && (
                  <ScrollArea.Autosize
                    mah={{ base: 'none', sm: 560 }}
                    offsetScrollbars={!phone}
                    type='auto'
                    mb='md'
                    className='doc-attachments-scroll'
                  >
                    <Table
                      className={showOrionPanel ? 'doc-table doc-table--orion' : 'doc-table'}
                      horizontalSpacing='md'
                      verticalSpacing='sm'
                      highlightOnHover
                      withTableBorder
                      withColumnBorders={false}
                      style={{ width: '100%' }}
                    >
                      <Table.Thead>
                        <Table.Tr>
                          {showOrionPanel ? (
                            <>
                              <Table.Th className='doc-col--secondary'>N.º</Table.Th>
                              <Table.Th>Documento</Table.Th>
                              <Table.Th className='doc-col--secondary'>Departamento</Table.Th>
                              <Table.Th>Estado</Table.Th>
                              <Table.Th className='doc-col--secondary'>Validadores / firmantes</Table.Th>
                              <Table.Th className='doc-col--secondary'>Le toca a</Table.Th>
                              <Table.Th>Acciones</Table.Th>
                            </>
                          ) : (
                            <>
                              <Table.Th>Documento</Table.Th>
                              <Table.Th style={{ width: 140 }}>Abrir</Table.Th>
                            </>
                          )}
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {nestDraftPdfRows(attachmentRows, (f: FolderFile) =>
                          showOrionPanel && /\.pdf$/i.test(f.name)
                            ? getOrionDocForFile(String(f.id), f.name).sourceDraftFileId
                            : null
                        ).map(({ file, rowNumber, nested }) => {
                          const fileId = String(file.id);
                          const openUrl =
                            resolveAttachmentDownloadUrl(file) ?? file.webUrl ?? '#';
                          const sizeLabel = [
                            file.size ? formatFileSize(file.size) : null,
                            file.lastModifiedDateTime
                              ? new Date(file.lastModifiedDateTime).toLocaleString('es-CO', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ');

                          if (showOrionPanel && /\.pdf$/i.test(file.name)) {
                            const orionState = getOrionDocForFile(fileId, file.name);
                            const pdfUrl = resolveRequestPdfAccessUrl({
                              requestId: request.id,
                              fileId,
                              state: orionState,
                            });
                            const orionLatest = resolveOrionPdfAccessUrl(orionState, null, {
                              requestId: request.id,
                              fileId,
                            });
                            return (
                              <OrionAttachmentTableRow
                                key={file.id}
                                rowNumber={rowNumber}
                                requestId={request.id}
                                fileId={fileId}
                                fileName={file.name}
                                autogenerated={file.autogenerated}
                                pdfUrl={pdfUrl}
                                fileSizeLabel={sizeLabel}
                                openUrl={orionLatest || openUrl}
                                previewUrl={file.webUrl ?? null}
                                autoOpenReview={
                                  orionActionParam === 'review' &&
                                  String(orionFileIdParam || '') === fileId
                                }
                                focusFromLink={
                                  from === 'authorization' &&
                                  Boolean(orionFileIdParam) &&
                                  String(orionFileIdParam) === fileId
                                }
                                processName={request?.process || request?.category || null}
                                requesterName={request?.requester || null}
                                currentUserEmail={session?.user?.email}
                                currentUserId={
                                  session?.user?.id != null ? String(session.user.id) : null
                                }
                                createdByEmail={request?.requester_email}
                                requesterId={
                                  request?.id_requester != null
                                    ? String(request.id_requester)
                                    : null
                                }
                                fallbackState={orionState}
                                allDocuments={{
                                  ...orionInitialDocuments,
                                  ...orionDocuments,
                                }}
                                workflowLocked={orionWorkflowLocked}
                                onDocumentsUpdate={handleOrionDocumentsChange}
                                canDeleteAttachment={canDeleteAttachments}
                                onDeleteAttachment={requestDeleteAttachment}
                                testDeleteSlot={
                                  request.id ? (
                                    <TestAttachmentDeleteButton
                                      requestId={request.id}
                                      fileId={String(file.id)}
                                      fileName={file.name}
                                      onDeleted={handleTestAttachmentDeleted}
                                    />
                                  ) : null
                                }
                                nestedUnderWord={nested}
                                viewOnly={viewOnlyAttachments}
                                forceSignerUi={(() => {
                                  const me = currentUserEmailNorm;
                                  if (!me) return false;
                                  if (allSlotsCompletedForEmail(orionState.signers, me)) return false;
                                  const pending = getCurrentPendingSigner(orionState.signers);
                                  const isMyTurn = Boolean(
                                    pending &&
                                      String(pending.email || '')
                                        .trim()
                                        .toLowerCase() === me
                                  );
                                  if (!isMyTurn) return false;
                                  const fileMatch =
                                    !orionFileIdParam ||
                                    String(orionFileIdParam) === String(fileId);
                                  return (
                                    ((from === 'authorization' || orionActionParam === 'sign') &&
                                      fileMatch) ||
                                    isMyTurn
                                  );
                                })()}
                                versionsSlot={
                                  <OrionDocumentVersionsButton
                                    state={orionState}
                                    fileName={file.name}
                                    canView={canViewOrionVersions}
                                    fallbackOriginalUrl={
                                      getFolderPdfDownloadUrl(file) || getFolderFileUrl(file) || null
                                    }
                                    requestId={request.id}
                                    fileId={fileId}
                                  />
                                }
                              />
                            );
                          }

                          if (showOrionPanel && isWordDraftFileName(file.name)) {
                            return (
                              <OrionDraftTableRow
                                key={file.id}
                                rowNumber={rowNumber}
                                requestId={request.id}
                                fileId={fileId}
                                fileName={file.name}
                                autogenerated={file.autogenerated}
                                fileSizeLabel={sizeLabel}
                                processName={request?.process || request?.category || null}
                                requesterName={request?.requester || null}
                                openUrl={openUrl}
                                viewOnly={viewOnlyAttachments}
                                canDeleteAttachment={canDeleteAttachments}
                                onDeleteAttachment={requestDeleteAttachment}
                                testDeleteSlot={
                                  request.id ? (
                                    <TestAttachmentDeleteButton
                                      requestId={request.id}
                                      fileId={String(file.id)}
                                      fileName={file.name}
                                      onDeleted={handleTestAttachmentDeleted}
                                    />
                                  ) : null
                                }
                                autoOpenReview={
                                  orionActionParam === 'review' &&
                                  String(orionFileIdParam || '') === fileId
                                }
                                onConverted={async () => {
                                  // The new PDF shows under the Word file: attachments and signature state.
                                  await Promise.all([fetchFolderContents(), fetchFormValues(request.id)]);
                                  refreshAttachmentsAfterUpload();
                                }}
                              />
                            );
                          }

                          return (
                            <Table.Tr key={file.id}>
                              {showOrionPanel && !phone ? (
                                <>
                                  <Table.Td data-label='N.º'>
                                    <Text size='sm' c='dimmed'>
                                      {rowNumber}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td data-label='Documento'>
                                    <Text size='sm' fw={700} lineClamp={2}>
                                      {file.name}
                                    </Text>
                                    <AutogeneratedBadge info={file.autogenerated} />
                                    {sizeLabel ? (
                                      <Text size='xs' c='dimmed' mt={2}>
                                        {sizeLabel}
                                      </Text>
                                    ) : null}
                                  </Table.Td>
                                  <Table.Td data-label='Departamento'>
                                    <Text size='sm' lineClamp={2}>
                                      {request?.process || request?.category || '—'}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td data-label='Estado'>
                                    <Text size='sm' c='dimmed'>
                                      —
                                    </Text>
                                  </Table.Td>
                                  <Table.Td data-label='Firmantes'>
                                    <Text size='sm' c='dimmed'>
                                      —
                                    </Text>
                                  </Table.Td>
                                  <Table.Td data-label='Responsable'>
                                    {request?.requester ? (
                                      <PersonLine name={request.requester} image={request.requester_image} />
                                    ) : (
                                      <Text size='sm'>—</Text>
                                    )}
                                  </Table.Td>
                                  <Table.Td
                                    data-label='Acciones'
                                    style={{
                                      borderLeft: '2px solid var(--mantine-color-blue-5)',
                                    }}
                                  >
                                    <Group gap={6} wrap='nowrap'>
                                      {viewOnlyAttachments ? (
                                        <ViewOnlyAttachmentButton fileName={file.name} src={buildSynerLinkAttachmentFileUrl({ requestId: request.id, fileId })} />
                                      ) : (
                                      <>
      {file.webUrl ? (
                                        <ViewOnlineButton
                                          fileName={file.name}
                                          href={file.webUrl}
                                          inlineSrc={buildSynerLinkAttachmentFileUrl({
                                            requestId: request.id,
                                            fileId,
                                          })}
                                          webUrl={file.webUrl}
                                          downloadUrl={openUrl}
                                        />
                                      ) : null}
                                      <UnstyledButton
                                        component='a'
                                        href={openUrl}
                                        target='_blank'
                                        rel='noopener noreferrer'
                                        style={{
                                          fontSize: 13,
                                          color: 'var(--mantine-color-blue-6)',
                                          fontWeight: 600,
                                        }}
                                      >
                                        Abrir
                                      </UnstyledButton>
                                      </>
                                      )}
                                      {canDeleteAttachments ? (
                                        <Tooltip label='Eliminar adjunto'>
                                          <ActionIcon
                                            variant='subtle'
                                            color='red'
                                            size='sm'
                                            aria-label={`Eliminar ${file.name}`}
                                            onClick={() => requestDeleteAttachment(fileId, file.name)}
                                          >
                                            <IconTrash size={16} />
                                          </ActionIcon>
                                        </Tooltip>
                                      ) : null}
                                      {!file.fromOrionBag ? (
                                        <TestAttachmentDeleteButton
                                          requestId={request.id}
                                          fileId={fileId}
                                          fileName={file.name}
                                          onDeleted={handleTestAttachmentDeleted}
                                        />
                                      ) : null}
                                    </Group>
                                  </Table.Td>
                                </>
                              ) : (
                                <>
                                  <Table.Td data-label='Documento'>
                                    <Text size='sm' fw={600} lineClamp={2}>
                                      {file.name}
                                    </Text>
                                    <AutogeneratedBadge info={file.autogenerated} />
                                    {sizeLabel ? (
                                      <Text size='xs' c='dimmed' mt={2}>
                                        {sizeLabel}
                                      </Text>
                                    ) : null}
                                  </Table.Td>
                                  <Table.Td data-label='Abrir'>
                                    <Group gap={6} wrap='nowrap'>
                                    {viewOnlyAttachments ? (
                                      <ViewOnlyAttachmentButton fileName={file.name} src={buildSynerLinkAttachmentFileUrl({ requestId: request.id, fileId })} />
                                    ) : phone && requestFileViewUrl(openUrl) ? (
                                      <PhoneFileButton label='Abrir' fileName={file.name} downloadUrl={openUrl} sizeBytes={file.size ?? null} />
                                    ) : (
                                    <>
      {file.webUrl ? (
                                      <ViewOnlineButton
                                        fileName={file.name}
                                        href={file.webUrl}
                                        inlineSrc={buildSynerLinkAttachmentFileUrl({
                                          requestId: request.id,
                                          fileId,
                                        })}
                                        webUrl={file.webUrl}
                                        downloadUrl={openUrl}
                                      />
                                    ) : null}
                                    <UnstyledButton
                                      component='a'
                                      href={openUrl}
                                      target='_blank'
                                      rel='noopener noreferrer'
                                      aria-label={`Abrir ${file.name}`}
                                      style={{
                                        fontSize: 13,
                                        color: 'var(--mantine-color-blue-6)',
                                        fontWeight: 600,
                                      }}
                                    >
                                      Abrir
                                    </UnstyledButton>
                                    </>
                                    )}
                                    {canDeleteAttachments ? (
                                      <ActionIcon
                                        variant='subtle'
                                        color='red'
                                        size='sm'
                                        aria-label={`Eliminar ${file.name}`}
                                        onClick={() => requestDeleteAttachment(fileId, file.name)}
                                      >
                                        <IconTrash size={16} />
                                      </ActionIcon>
                                    ) : null}
                                    {!file.fromOrionBag ? (
                                      <TestAttachmentDeleteButton
                                        requestId={request.id}
                                        fileId={fileId}
                                        fileName={file.name}
                                        onDeleted={handleTestAttachmentDeleted}
                                      />
                                    ) : null}
                                    </Group>
                                  </Table.Td>
                                </>
                              )}
                            </Table.Tr>
                          );
                        })}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea.Autosize>
                )}

                {/* Document template task (review mode): generate, edit and issue. */}
                <DocTemplateTaskActions requestId={Number(request?.id) || null} onEmitted={refreshAttachmentsAfterUpload} />
                <FileUpload
                  ticketId={request.id}
                  onFilesChange={handleFilesChange}
                  onUploadComplete={(uploaded) => {
                    void addSystemNote('Se cargaron archivos a la solicitud.');
                    if (uploaded.graphItem?.id) {
                      const optimistic: FolderFile = {
                        id: uploaded.graphItem.id,
                        name: uploaded.graphItem.name || uploaded.file.name,
                        size: uploaded.graphItem.size ?? uploaded.file.size,
                        lastModifiedDateTime:
                          uploaded.graphItem.lastModifiedDateTime || new Date().toISOString(),
                        webUrl: uploaded.graphItem.webUrl || '',
                        ...(uploaded.graphItem['@microsoft.graph.downloadUrl']
                          ? {
                              '@microsoft.graph.downloadUrl':
                                uploaded.graphItem['@microsoft.graph.downloadUrl'],
                            }
                          : {}),
                      };
                      rememberPendingAttachment(request.id, optimistic);
                      setFolderContents((prev) => {
                        if (prev.some((f) => String(f.id) === String(optimistic.id))) return prev;
                        return [...prev, optimistic];
                      });
                    }
                    const fileName = uploaded.graphItem?.name || uploaded.file.name;
                    void addSystemNote(`Documento adjunto: ${fileName}`);
                    refreshAttachmentsAfterUpload();
                    void triggerSapsendFiles(false);
                  }}
                  disabled={isRequestResolved()}
                  storagePath='SG'
                  entityType='Request'
        compact={phone ? { title: 'Agregar archivos', hint: 'PDF, Word, Excel, imagen o texto' } : undefined}
                />
    </>
  );

  const attachmentsCard = (
    <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
      {attachments}
    </Card>
  );

  const updateAlert = updateMessage && (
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
      style={{ whiteSpace: 'pre-line' }}
    >
      {updateMessage.text}
    </Alert>
  );

  const dialogs = (
    <>
              <DeleteAttachmentModal
                opened={pendingDelete != null}
                fileName={pendingDelete?.fileName ?? null}
                onClose={() => setPendingDelete(null)}
                onConfirm={(justification) =>
                  pendingDelete
                    ? handleDeleteAttachment(pendingDelete.fileId, pendingDelete.fileName, justification)
                    : Promise.resolve(false)
                }
              />

              <Modal
                opened={reopenModalOpened}
                onClose={() => {
                  if (!reopenSubmitting) setReopenModalOpened(false);
                }}
                title={
                  <Text fw={600} size="lg">
                    Reabrir solicitud #{request?.id}
                  </Text>
                }
                centered
              >
                <Stack gap="md">
                  <Text size="sm" c="dimmed">
                    La solicitud volverá a estado &quot;En progreso&quot;. Indica el motivo de la
                    reapertura; quedará registrado como nota.
                  </Text>
                  <Textarea
                    label="Motivo de la reapertura"
                    placeholder="Escribe el motivo..."
                    autosize
                    minRows={3}
                    value={reopenReason}
                    onChange={(e) => {
                      setReopenReason(e.currentTarget.value);
                      if (reopenError) setReopenError('');
                    }}
                    error={reopenError || undefined}
                    withAsterisk
                  />
                  <Group justify="flex-end">
                    <Button
                      variant="outline"
                      color="gray"
                      onClick={() => setReopenModalOpened(false)}
                      disabled={reopenSubmitting}
                    >
                      Cancelar
                    </Button>
                    <Button
                      color="orange"
                      leftSection={<IconArrowBackUp size={16} />}
                      onClick={handleReopenRequest}
                      loading={reopenSubmitting}
                    >
                      Reabrir
                    </Button>
                  </Group>
                </Stack>
              </Modal>

              <Modal
                opened={modalTasksOpened}
                onClose={() => setModalTasksOpened(false)}
                title={
                  <Text fw={600} size="lg">
                    Tareas Asignadas - Solicitud #{request?.id}
                  </Text>
                }
                size="xl"
                centered
              >
                {loadingTaskRG ? (
                  <div className="text-center py-8">
                    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto mb-4"></div>
                    <Text>Cargando tareas...</Text>
                  </div>
                ) : taskRQ.length > 0 ? (
      <ScrollArea.Autosize mah="65vh" offsetScrollbars>
                    <Stack gap="md">
                    {modalOrionByFile.length > 0 ? (
                      <Stack gap="sm">
                        <Text size="sm" fw={600}>
                          Firmas por documento
                        </Text>
                        {modalOrionByFile.map((group) => {
                          const firstTaskId = group.taskIds[0];
                          const firstTask = taskRQ.find((t) => String(t.id) === String(firstTaskId));
                          return (
                            <Paper key={group.fileId} withBorder p="sm" radius="md">
                              <Group justify="space-between" align="flex-start" wrap="nowrap" mb={8}>
                                <Box style={{ flex: 1, minWidth: 0 }}>
                                  <Text fw={600} lineClamp={1}>
                                    Firma · {group.label}
                                  </Text>
                                  <Text size="xs" c="dimmed" mt={2}>
                                    {group.completedSignTasks}/{group.totalSignTasks} firmas
                                    {group.totalAuthTasks > 0
                                      ? ` · ${group.completedAuthTasks}/${group.totalAuthTasks} autorizaciones`
                                      : ''}
                                  </Text>
                                </Box>
                                <Badge
                                  color={group.allDone ? 'green' : 'blue'}
                                  variant="light"
                                  size="sm"
                                >
                                  {group.allDone ? 'Resuelto' : `${group.percent}%`}
                                </Badge>
                              </Group>
                              <Progress
                                value={group.percent}
                                color={group.allDone ? 'green' : 'blue'}
                                size="sm"
                                radius="xl"
                                mb={firstTask ? 8 : 0}
                              />
                              {firstTask ? (
                                <Group justify="flex-end">
                                  <ActionIcon
                                    variant="subtle"
                                    color="blue"
                                    onClick={() => handleViewTask(firstTask)}
                                    title="Ver tarea de firma"
                                  >
                                    <IconEye size={18} />
                                  </ActionIcon>
                                </Group>
                              ) : null}
                            </Paper>
                          );
                        })}
                      </Stack>
                    ) : null}

                    {modalTimelineTasks.length > 0 ? (
                    <Stack gap={0}>
                    {modalTimelineTasks.map((task, index, arr) => {
                        const isLast = index === arr.length - 1;
                        const statusLower = task.status?.toLowerCase();
                        const isResolved = task.id_status === 2 || statusLower === 'resuelto';
                        const isCancelled = task.id_status === 3 || statusLower === 'cancelado';
                        const isLocked = !!task.locked;
                        const bulletColor = isResolved
                          ? 'green'
                          : isCancelled
                          ? 'red'
                          : isLocked
                          ? 'gray'
                          : 'blue';
                        const fmtDate = (d?: string) =>
                          formatDateCO(d, { month: 'short', fallback: 'N/A' });
                        return (
                          <Flex key={task.id} gap="md" align="stretch">
                            <Flex direction="column" align="center" style={{ flexShrink: 0 }}>
                              <ThemeIcon
                                radius="xl"
                                size={36}
                                color={bulletColor}
                                variant={isLocked ? 'light' : 'filled'}
                              >
                                {isResolved ? (
                                  <IconCheck size={18} />
                                ) : isCancelled ? (
                                  <IconX size={18} />
                                ) : isLocked ? (
                                  <IconLock size={16} />
                                ) : (
                                  <Text fw={700} size="sm" c="white">
                                    {index + 1}
                                  </Text>
                                )}
                              </ThemeIcon>
                              {!isLast && (
                                <Box
                                  style={{
                                    flex: 1,
                                    width: 2,
                                    minHeight: 20,
                                    backgroundColor: isResolved
                                      ? 'var(--mantine-color-green-5)'
                                      : 'var(--mantine-color-default-border)',
                                  }}
                                />
                              )}
                            </Flex>
                            <Paper
                              withBorder
                              p="sm"
                              radius="md"
                              mb="sm"
                              style={{ flex: 1, minWidth: 0, opacity: isLocked ? 0.75 : 1 }}
                            >
                              <Group justify="space-between" align="flex-start" wrap="nowrap">
                                <Box style={{ flex: 1, minWidth: 0 }}>
                                  <Group gap={8} mb={6}>
                                    <Text fw={600}>{task.task}</Text>
                                    <Badge
                                      color={getStatusColorTask(task.status)}
                                      size="sm"
                                      styles={{
                                        root: { maxWidth: 'unset' },
                                        label: { overflow: 'visible' },
                                      }}
                                    >
                                      {getStatusTask(task.status)}
                                    </Badge>
                                    <Badge
                                      color={task.is_sequential ? 'grape' : 'gray'}
                                      variant="light"
                                      size="sm"
                                    >
                                      {task.is_sequential ? 'Secuencial' : 'Paralela'}
                                    </Badge>
                                    {isLocked && (
                                      <Badge
                                        color="orange"
                                        variant="light"
                                        size="sm"
                                        leftSection={<IconLock size={12} />}
                                      >
                                        Bloqueada
                                      </Badge>
                                    )}
                                    {!isResolved && !isCancelled && !isLocked && task.id ? <TaskReminderButton taskId={Number(task.id)} /> : null}
                                  </Group>
                                  <Group gap={6} align="center" mb={8} wrap="nowrap">
                                    <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                                      Asignado:
                                    </Text>
                                    {isResolved ? (
                                      <PersonLine name={task.name} image={task.assigned_image} />
                                    ) : (
                                      <Select
                                        leftSection={
                                          <Avatar
                                            size={18}
                                            radius='xl'
                                            src={task.assigned_image || null}
                                            name={task.name || '?'}
                                            color='initials'
                                          />
                                        }
                                        data={assignableUsers}
                                        value={task.id_assigned ? String(task.id_assigned) : null}
                                        onChange={(value) => handleUpdateTaskAssigned(task.id, value)}
                                        searchable
                                        allowDeselect={false}
                                        disabled={updatingAssigneeId === task.id}
                                        size="xs"
                                        comboboxProps={{ withinPortal: true }}
                                        style={{ minWidth: 220 }}
                                      />
                                    )}
                                  </Group>
                                  <Group gap="lg">
                                    <Text size="xs" c="dimmed">
                                      Inicio: {fmtDate(task.start_date)}
                                    </Text>
                                    <Text size="xs" c="dimmed">
                                      Fin: {fmtDate(task.end_date)}
                                    </Text>
                                  </Group>
                                  {task.resolution && (
                                    <Text size="sm" mt={6}>
                                      <Text span fw={500}>
                                        Resolución:{' '}
                                      </Text>
                                      {task.resolution}
                                    </Text>
                                  )}
                                  {isLocked && (
                                    <Group gap={4} mt={8} wrap="nowrap">
                                      <IconLock size={13} color="var(--mantine-color-orange-6)" />
                                      <Text size="xs" c="orange">
                                        Esperando que se resuelva la tarea anterior.
                                      </Text>
                                    </Group>
                                  )}
                                </Box>
                                <ActionIcon
                                  variant="subtle"
                                  color="blue"
                                  onClick={() => handleViewTask(task)}
                                  disabled={isLocked}
                                  title={
                                    isLocked
                                      ? 'Bloqueada: primero debe resolverse la tarea anterior'
                                      : 'Ver / resolver tarea'
                                  }
                                  style={{ flexShrink: 0 }}
                                >
                                  <IconEye size={18} />
                                </ActionIcon>
                              </Group>
                            </Paper>
                          </Flex>
                        );
                      })}
                    </Stack>
                    ) : null}

                    {modalOrionByFile.length === 0 && modalTimelineTasks.length === 0 ? (
                      <Text c="dimmed" ta="center">
                        No hay tareas para mostrar
                      </Text>
                    ) : null}
                    </Stack>
                  </ScrollArea.Autosize>
                ) : (
                  <div className="text-center py-8">
                    <Text color="gray">No hay tareas asignadas a esta solicitud</Text>
                  </div>
                )}
              </Modal>
    </>
  );

  /** Field being changed: the same control and buttons in both layouts. */
  const fieldEditor = (fv: (typeof requestFormValues)[number]) => (
    <Stack gap={fv.field_type === TABLE_FIELD_TYPE ? 'sm' : 'xs'} mt={fv.field_type === TABLE_FIELD_TYPE || phone ? 0 : 4}>
      {fv.field_type === TABLE_FIELD_TYPE ? (
        <TableFieldInput
          label={fv.field_label}
          required={false}
          columns={parseTableConfig(fv.config_json).columns}
          rows={editingTableRows}
          onChange={setEditingTableRows}
          companyId={request?.id_company}
          cards={phone === true}
        />
      ) : fv.field_type === 'select' ? (
        <Select
          data={(fv.options || []).map((o) => ({
            value: String(o.id),
            label: o.option_label,
          }))}
          value={editingValue || null}
          onChange={(v) => setEditingValue(v || '')}
          searchable
          clearable
          placeholder='Seleccione una opción'
          aria-label={fv.field_label}
          size={phone ? 'md' : undefined}
        />
      ) : (
        <TextInput
          type={fv.field_type === 'number' ? 'number' : fv.field_type === 'date' ? 'date' : 'text'}
          value={editingValue}
          onChange={(e) => setEditingValue(e.target.value)}
          aria-label={fv.field_label}
          size={phone ? 'md' : undefined}
        />
      )}
      <Group justify='flex-end' gap='xs'>
        <Button variant='outline' size={phone ? 'md' : 'xs'} onClick={cancelEditingField} disabled={savingFieldValue}>
          Cancelar
        </Button>
        <Button
          size={phone ? 'md' : 'xs'}
          leftSection={<IconCheck size={14} />}
          loading={savingFieldValue}
          onClick={() => saveFieldValue(fv)}
        >
          Guardar
        </Button>
      </Group>
    </Stack>
  );

  const answers = requestFormValues.filter(isListedAnswer);
  const editedField = answers.find((fv) => fv.id_form_field != null && fv.id_form_field === editingFieldId);
  const statusId = Number(request.id_status_case ?? request.status_req);
  const canReopen =
    statusId === RETURNED_STATUS_ID && !loadingPermissions && (canEdit || String(request.id_requester ?? '') === String(userId ?? ''));
  const myTask = myOpenTask(modalBusinessTasks, userId);
  const turn: DetailTurn | null = pendingAuthorization
    ? { kind: 'authorize', since: pendingAuthorization.since }
    : userIsCurrentOrionSigner
      ? { kind: 'sign' }
      : myTask
        ? { kind: 'task', name: myTask.task, since: arrivalOf(myTask, modalBusinessTasks, request.created_at) }
        : null;
  const returned = returnNoteOf(notes);
  const startClosing = (state: string) => {
    setResolutionData({ ...resolutionData, estado: state }); // english-check-ignore: legacy state field
    handleStartEditing();
  };
  const openReopen = () => {
    setReopenReason('');
    setReopenError('');
    setReopenModalOpened(true);
  };
  const isPayment = request.process === 'Solicitud de Pago';

  if (phone) {
    return (
      <OrionSignatureProvider>
        <RequestDetailPhone
          key={version}
          requestId={Number(request.id)}
          nav={{ kind: 'request', id: Number(request.id) }}
          company={request.company}
          consecutive={request.consecutive}
          title={request.subject}
          position={positionOf({
            statusId,
            statusName: request.status,
            flow: requestFlows[Number(request.id)],
            tasks: modalBusinessTasks,
            createdAt: request.created_at,
            handler: request.user ?? null,
            requester: request.requester,
            turn,
            canReopen,
            returned,
            closedBy: request.executor_final,
            closedAt: request.date_resolution ?? null,
          })}
          reason={
            statusId === RETURNED_STATUS_ID && returned
              ? { label: 'Motivo', text: returned.reason }
              : request.resolution?.trim()
                ? { label: 'Resolución', text: request.resolution }
                : null
          }
          alerts={
            (updateMessage && !isEditing) || request.sapsend_status || authorizationDecision.problem ? (
              <>
                {authorizationDecision.problem}
                {!isEditing && updateAlert}
                {renderSapsendStatus()}
              </>
            ) : null
          }
          options={
            <>
              {(isAssignedTo(request, userId) || isDocumentPreparer) && (
                <Menu.Item
                  leftSection={<IconTicket size={20} aria-hidden />}
                  onClick={() => {
                    setModalTasksOpened(true);
                    fetchTasksRG(request.id);
                  }}
                >
                  Tareas y responsables
                </Menu.Item>
              )}
              {attachmentRows.length > 0 && !viewOnlyAttachments && (
                <Menu.Item leftSection={<IconDownload size={20} aria-hidden />} disabled={loadingDownload} onClick={downloadAllFilesAsZip}>
                  Descargar todos los archivos
                </Menu.Item>
              )}
              <Menu.Item leftSection={<IconArrowLeft size={20} aria-hidden />} onClick={() => router.push(canEdit ? '/process/request-general/assigned-requests' : '/process/request-general/create-request')}>
                Volver al panel
              </Menu.Item>
              {canClose && !isRequestResolved() && !loadingPermissions && (
                <>
                  <Menu.Divider />
                  <Menu.Item leftSection={<IconCheck size={20} aria-hidden />} onClick={() => startClosing('2')}>
                    Resolver solicitud
                  </Menu.Item>
                  <Menu.Item leftSection={<IconArrowBackUp size={20} aria-hidden />} onClick={() => startClosing('7')}>
                    Devolver
                  </Menu.Item>
                  <Menu.Item leftSection={<IconX size={20} aria-hidden />} color='red' onClick={() => startClosing('3')}>
                    Cancelar solicitud
                  </Menu.Item>
                </>
              )}
            </>
          }
          fileCount={attachmentRows.length}
          notes={notes}
          noteCount={interactionItems.length}
          conversation={noteItems}
          composer={noteComposer}
          description={request.description}
          underDescription={
            <Group mt='xs'>
              <AiSummarizeButton request={request} notes={notes} tasks={taskRQ} />
              <CorreoHiloVinculado requestId={id} />
            </Group>
          }
          facts={
            isVigilanceModuleKey(request.module_key) ? null : (
              <RequestFacts
                answers={answers}
                canEdit={(answer) => {
                  const fv = answers.find((x) => x.id_form_field === answer.id_form_field);
                  return Boolean(fv?.editable) && !isRequestResolved() && !fv?.locked;
                }}
                onEdit={(answer) => {
                  const fv = answers.find((x) => x.id_form_field === answer.id_form_field);
                  if (fv) startEditingField(fv);
                }}
                between={isPayment && <Fact label='Fecha estimada de pago'>{formatEstimatedPaymentDate(request.company, request.created_at)}</Fact>}
              />
            )
          }
          panels={
            <>
              {typePanels}
              {vigilanceReport}
            </>
          }
          files={
            <>
              {orionPanel}
              {attachments}
            </>
          }
          related={relatedCard}
          moreFacts={
            <>
              <Fact label='Solicitante'>{request.requester || '—'}</Fact>
              <Fact label='Asignado a'>{request.user || '—'}</Fact>
              <Fact label='Creada'>{formatDateCO(request.created_at)}</Fact>
              <Fact label='Categoría'>{request.category || '—'}</Fact>
              <Fact label='Proceso'>{request.process || '—'}</Fact>
              <Fact label='Empresa'>{request.company}</Fact>
            </>
          }
          editor={editedField ? { label: editedField.field_label, content: fieldEditor(editedField), onClose: cancelEditingField } : null}
          form={
            isEditing
              ? {
                  title: resolutionData.estado === '7' ? 'Devolver solicitud' : resolutionData.estado === '3' ? 'Cancelar solicitud' : 'Resolver solicitud', // english-check-ignore: legacy state field
                  content: (
                    <>
                      {closeForm}
                      <Stack mt='md'>
                        {updateAlert}
                        <Button color='green' size='md' onClick={handleUpdateRequest} leftSection={<IconCheck size={16} />} loading={isUpdating}>
                          Guardar Cambios
                        </Button>
                        <Button variant='outline' color='gray' size='md' onClick={handleCancelEditing}>
                          Cancelar
                        </Button>
                      </Stack>
                    </>
                  ),
                  onClose: handleCancelEditing,
                }
              : null
          }
          primary={
            canReopen
              ? { label: 'Reabrir solicitud', onClick: openReopen }
              : pendingAuthorization
                ? { label: 'Ir a autorizar', onClick: () => router.push(authorizationHref(Number(request.id), pendingAuthorization.taskId)) }
                : myTask
                  ? { label: 'Resolver tarea', onClick: () => handleViewTask(myTask) }
                  : null
          }
          decision={authorizationDecision.actions}
          canAttach={!isRequestResolved()}
        />
        {authorizationDecision.dialogs}
        {dialogs}
      </OrionSignatureProvider>
    );
  }

  return (
    <OrionSignatureProvider>
    <div className='app-canvas'>
      <div className='max-w-7xl mx-auto py-4 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='6'>
          <Breadcrumbs separator={<IconChevronRight size={14} />} className='mb-3 sm:mb-4 flex-wrap'>
            {breadcrumbItems}
          </Breadcrumbs>

          <Flex
            direction={{ base: 'column', sm: 'row' }}
            justify='space-between'
            align={{ base: 'flex-start', sm: 'center' }}
            gap='xs'
            mb='4'
          >
            <div className='min-w-0'>
              <Title
                order={1}
                fz={{ base: '1.125rem', sm: '1.75rem' }}
                lh={1.25}
                className='font-bold mb-1 flex items-center gap-2 sm:gap-3'
              >
                {/* Logo real de la compañía (si no tiene, el ícono de siempre). */}
                {companyLogoSrc(request.company) ? (
                  <CompanyLogo name={request.company} height={28} />
                ) : (
                  <IconFileDescription className='text-blue-6 shrink-0 w-5 h-5 sm:w-7 sm:h-7' />
                )}
                <span>
                  Solicitud #{request.id}
                  {request.consecutive ? ` · ${request.consecutive}` : ''}
                </span>
              </Title>
              <Text fz={{ base: 'sm', sm: 'md' }} c='dimmed'>
                {request.subject}
              </Text>
            </div>

            <Group className='shrink-0'>
              <Badge color={getStatusColor(request.status)} size='md' radius='sm' variant='light'>
                {request.status}
              </Badge>
            </Group>
          </Flex>

          {isRequestResolved() && (
            <Alert icon={<IconCheck size={16} />} title='Solicitud Resuelta' color='teal' mb='4'>
              Esta solicitud ha sido resuelta y no se puede modificar.
            </Alert>
          )}

          {renderSapsendStatus()}

          {/* Avance del flujo arriba: en qué paso va y qué falta (sin las tareas de firma). */}
          <RequestFlowHeader requestId={request.id} />

          {/* Anterior / Siguiente por la lista de origen (como en Tickets). */}
          <RequestListNavigator kind='request' id={Number(request.id)} />
        </Card>

        {typePanels}
        <div className='mb-6 empty:hidden'>
          <LegalizationCard requestId={request.id} />
        </div>
        {/* Execution history: every step of the flow, including what the AI agents did and decided. */}
        <div className='mb-6'>
          <ExecutionHistoryCard requestId={request.id} />
        </div>

        <div className='flex flex-col lg:flex-row gap-6'>
          <div className='flex-1 order-2 lg:order-1 min-w-0 space-y-5'>
            <Card
              withBorder
              radius='md'
              p='md'
              shadow='sm'
              style={{
                background: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
              }}
            >
              <Title order={4} mb='sm' fw={600} className='flex items-center gap-2'>
                <IconNote size={18} />
                Historial de interacciones
              </Title>

              <ScrollArea
                h={360}
                mb='md'
                offsetScrollbars
                type='auto'
                viewportRef={notesViewportRef}
                styles={{
                  viewport: { paddingRight: 4 },
                }}
              >
                {noteItems}
              </ScrollArea>

              <Divider mb='sm' color='var(--app-border)' />

              {noteComposer}
            </Card>

            {orionPanel}
          </div>

          <div className='w-full lg:w-150 order-1 lg:order-2'>
            <Card shadow='sm' p='xl' radius='md' withBorder>
              <Title order={4} mb='md' className='flex items-center gap-2'>
                <IconFileDescription size={18} />
                Detalles de la Solicitud
              </Title>

              <div className='pb-2'>
                <Text size='sm' color='gray.6' fw={500}>
                  Fecha y Hora de Creación
                </Text>
                <Text size='sm'>{formatDateCO(request.created_at)}</Text>
              </div>

              {(processCategories.find((p) => p.value === request?.process) ?.label || request?.process) == 'Solicitud de Pago' && (
                <div className='pb-2'>
                  <Text size='sm' color='gray.6' fw={500}>
                    Fecha Estimada de Pago
                  </Text>
                  <Text size='sm' tt='capitalize'>
                    {formatEstimatedPaymentDate(request.company, request.created_at)}
                  </Text>
                </div>
              )}

              <div className='pb-2'>
                <Text size='sm' color='gray.6' fw={500}>
                  Solicitante
                </Text>
                <Box mt={4}>
                  <PersonLine name={request.requester} image={request.requester_image} />
                </Box>
              </div>

              <div className='pb-2'>
                <Text size='sm' color='gray.6' fw={500}>
                  Asignado a
                </Text>
                <Box mt={4}>
                  <PersonLine
                    name={request.user}
                    image={request.user === request.assignedUserName ? request.assigned_image : null}
                  />
                </Box>
              </div>

              <Stack gap='md'>
                <div>
                  <Text size='sm' color='gray.6' fw={500}>
                    Compañía
                  </Text>
                  <Card withBorder radius='md' p='md' mt='xs'>
                    <Group wrap='nowrap'>
                      {companyLogoSrc(request?.company) ? <CompanyLogo name={request?.company} height={30} /> : <IconBuilding size={16} />}
                      <Text size='sm'>
                        {companies.find((c) => c.value === request?.id_company?.toString())
                          ?.label || request?.company}
                      </Text>
                    </Group>
                  </Card>
                </div>

                <div>
                  <Text size='sm' color='gray.6' fw={500}>
                    Asunto
                  </Text>

                  <Card withBorder radius='md' p='md' mt='xs'>
                    <Group>
                      <IconFileDescription size={16} />
                      <Text size='sm'>{request?.subject}</Text>
                    </Group>
                  </Card>
                </div>

                <div>
                  <Text size='sm' color='gray.6' fw={500}>
                    Descripción
                  </Text>

                  <Card withBorder radius='md' p='md' mt='xs'>
                    <Text size='sm' className='whitespace-pre-line text-gray-700'>
                      {request.description}
                    </Text>
                  </Card>

                  {/* Resumen con IA local (Summarizer API on-device). Solo se
                      muestra si el navegador soporta la API. */}
                  <Group mt='sm'>
                    <AiSummarizeButton request={request} notes={notes} tasks={taskRQ} />
                    {/* Módulo Correo: hilo de Outlook propio vinculado a esta solicitud. */}
                    <CorreoHiloVinculado requestId={id} />
                  </Group>
                </div>

                <Divider />

                {request?.resolution && request.resolution.trim() !== '' && (
                  <div>
                    <Text fw={600} mb='xs'>
                      Resolución de la Solicitud
                    </Text>
                    <Card withBorder radius='md' p='md' bg='teal.0' className='border-teal-300'>
                      <Stack gap='sm'>
                        <Group>
                          <IconCheck size={20} className='text-teal-6' />
                          <Text size='sm' fw={500} className='text-teal-7'>
                            Resolución Aplicada
                          </Text>
                        </Group>
                        <Text size='sm' className='whitespace-pre-line text-gray-700'>
                          {request.resolution}
                        </Text>
                        {request.date_resolution && (
                          <Group>
                            <IconCalendar size={16} className='text-gray-5' />
                            <Text size='xs' color='gray.6'>
                              Fecha de Resolución: {
                                (() => {
                                  try {
                                    const date = new Date(request.date_resolution);
                                    if (isNaN(date.getTime())) {
                                      return 'Fecha inválida';
                                    }
                                    return new Intl.DateTimeFormat('es-CO', {
                                      day: 'numeric',
                                      month: 'long',
                                      year: 'numeric',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      hour12: true,
                                    }).format(
                                      new Date(date.getTime() + 5 * 60 * 60 * 1000) 
                                    );
                                  } catch (error) {
                                    console.error('Error formatting date:', error);
                                    return 'Fecha inválida';
                                  }
                                })()
                              }
                            </Text>
                            <Group gap={6} wrap='nowrap'>
                              <Text size='xs' color='gray.6' style={{ whiteSpace: 'nowrap' }}>
                                Resuelto Por:
                              </Text>
                              <PersonLine name={request.executor_final} image={request.executor_final_image} />
                            </Group>
                          </Group>
                        )}
                      </Stack>
                    </Card>
                  </div>
                )}

                <div>
                  <Text fw={600} mb='xs'>
                    Información de la Solicitud
                  </Text>
                  <Grid>
                    <Grid.Col span={{ base: 12, md: 6 }}>
                      <Card withBorder radius='md' p='md'>
                        <Group>
                          <IconTag size={16} />
                          <div>
                            <Text size='xs' color='gray.6'>
                              Categoría
                            </Text>

                            <Text size='sm'>
                              {categories.find((c) => c.value === request?.category)?.label ||
                                request?.category}
                            </Text>
                          </div>
                        </Group>
                      </Card>
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, md: 6 }}>
                      <Card withBorder radius='md' p='md'>
                        <Group>
                          <IconProgress size={16} />
                          <div>
                            <Text size='xs' color='gray.6'>
                              Proceso
                            </Text>

                            <Text size='sm'>
                              {processCategories.find((p) => p.value === request?.process)
                                ?.label || request?.process}
                            </Text>
                          </div>
                        </Group>
                      </Card>
                    </Grid.Col>
                  </Grid>
                </div>

                <div>
                  <Group justify='space-between' mb='md'>
                    <Title order={4} className='flex items-center gap-2'>
                      <IconCheck size={18} className='text-green-6' />
                      Resolución de la Solicitud - Finalizar Solicitud
                    </Title>
                  </Group>

                  {closeForm}
                </div>
              </Stack>
            </Card>
          </div>
        </div>

        {vigilanceReport}
        {!isVigilanceModuleKey(request.module_key) &&
          requestFormValues.filter(isListedAnswer).length > 0 && (
          <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
            <Title order={3} mb='md' className='flex items-center gap-2'>
              <IconTag size={20} />
              Información adicional
            </Title>
            <Grid>
              {requestFormValues
                .filter(isListedAnswer)
                .map((fv, fvIndex) => {
                const canEditField = Boolean(fv.editable) && !isRequestResolved() && !fv.locked;
                const isEditingThis = editingFieldId === fv.id_form_field;
                const editButton = canEditField && !isEditingThis && (
                  <ActionIcon
                    variant='subtle'
                    color='blue'
                    onClick={() => startEditingField(fv)}
                    title='Editar campo'
                  >
                    <IconPencil size={16} />
                  </ActionIcon>
                );
                const lockedBadge = fv.locked ? (
                  <Tooltip label='Este campo ya se editó y quedó bloqueado'>
                    <Badge color='gray' variant='light' size='sm' leftSection={<IconLock size={12} />}>
                      Bloqueado
                    </Badge>
                  </Tooltip>
                ) : null;
                if (fv.field_type === TABLE_FIELD_TYPE) {
                  const columns = parseTableConfig(fv.config_json).columns;
                  const rows = parseTableValue(fv.value_text).rows;
                  return (
                    <Grid.Col
                      span={12}
                      key={`rfv-${fvIndex}-${fv.id ?? 'x'}-${fv.id_form_field ?? 'y'}`}
                    >
                      <Card withBorder radius='md' p='md'>
                        <Group justify='space-between' mb='xs'>
                          <Text size='xs' c='dimmed' fw={500} className='uppercase'>
                            {fv.field_label}
                          </Text>
                          <Group gap='xs'>
                            {lockedBadge}
                            {editButton}
                          </Group>
                        </Group>
                        {isEditingThis ? (
                          fieldEditor(fv)
                        ) : (
                          <TableFieldView label={fv.field_label ?? ''} columns={columns} rows={rows} />
                        )}
                      </Card>
                    </Grid.Col>
                  );
                }
                return (
                  <Grid.Col
                    span={{ base: 12, md: 6 }}
                    key={`rfv-sm-${fvIndex}-${fv.id ?? 'x'}-${fv.id_form_field ?? 'y'}`}
                  >
                    <Card withBorder radius='md' p='md'>
                      <Group justify='space-between'>
                        <Text size='xs' c='dimmed' fw={500} className='uppercase'>
                          {fv.field_label}
                        </Text>
                        <Group gap='xs'>
                          {lockedBadge}
                          {editButton}
                        </Group>
                      </Group>
                      {isEditingThis ? (
                        fieldEditor(fv)
                      ) : (
                        <Text size='md' fw={600} mt={4}>
                          {fv.option_label || fv.value_text || '—'}
                        </Text>
                      )}
                    </Card>
                  </Grid.Col>
                );
              })}
            </Grid>
          </Card>
        )}

        {relatedCard}
        {attachmentsCard}
        <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
          {updateAlert}
          <Group justify='space-between'>
            <Group>
              {!isEditing ? (
                <Button
                  color='blue'
                  onClick={handleStartEditing}
                  leftSection={<IconTicket size={16} />}
                  disabled={isRequestResolved() || !canClose || loadingPermissions}
                >
                  {canEdit ? 'Editar Solicitud' : 'Cerrar Solicitud'}
                </Button>
              ) : (
                <>
                  <Button
                    color='green'
                    onClick={handleUpdateRequest}
                    leftSection={<IconCheck size={16} />}
                    loading={isUpdating}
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
              {Number(request.id_status_case ?? request.status_req) === RETURNED_STATUS_ID &&
                (canEdit ||
                  String(request.id_requester ?? '') === String(userId ?? '')) &&
                !loadingPermissions && (
                  <Button
                    color='orange'
                    onClick={() => {
                      setReopenReason('');
                      setReopenError('');
                      setReopenModalOpened(true);
                    }}
                    leftSection={<IconArrowBackUp size={16} />}
                  >
                    Reabrir solicitud
                  </Button>
                )}
              {isRequestResolved() && (
                <Text size='sm' color='dimmed'>
                  Las solicitudes completadas no se pueden modificar.
                </Text>
              )}
              {(isAssignedTo(request, userId) || isDocumentPreparer) && (
                <Button
                  color='blue'
                  onClick={() => {
                    setModalTasksOpened(true);
                    fetchTasksRG(request.id);
                  }}
                  leftSection={<IconTicket size={16} />}
                >
                  Ver Tareas
                </Button>
              )}
            </Group>

            {!canEdit && (
              <Button
                variant='outline'
                onClick={() => router.push('/process/request-general/create-request')}
                leftSection={<IconArrowLeft size={16} />}
              >
                Volver al Panel
              </Button>
            )}

            {canEdit && (
              <Button
                variant='outline'
                onClick={() => router.push('/process/request-general/assigned-requests')}
                leftSection={<IconArrowLeft size={16} />}
              >
                Volver al Panel
              </Button>
            )}
          </Group>
        </Card>

        {dialogs}
      </div>
    </div>
    </OrionSignatureProvider>
  );
}

export default function RequestsViewBoardPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ViewRequestPage />
    </Suspense>
  );
}
