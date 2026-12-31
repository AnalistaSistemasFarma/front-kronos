'use client';

import { RequestIdLabel } from '../../../../../components/request-general/RequestIdLabel';
import { useState, useEffect, useRef, Suspense, useDeferredValue, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
// exportBoardExcel (y con él exceljs, ~900 KB) se carga al tocar Exportar, no al abrir la pantalla.
import { downloadWorkbook } from '@/lib/dashboard/excel/excelHelpers';
import dynamic from 'next/dynamic';
import CompanyLogo from '../../../../../components/ui/CompanyLogo';
import PersonLine from '../../../../../components/ui/PersonLine';
import { ResizableTh, useColumnWidths } from '../../../../../components/ui/ResizableTh';
import { useUiPreference } from '../../../../../components/ui/useUiPreference';
import { PREF_COMPANY_COLORS } from '../../../../../lib/ui/preferences';
import { companyRowStyle } from '../../../../../lib/ui/companyColors';
// The forms of purchases, sales and price lists (SAP) load only when their process is chosen.
const formLoading = () => <Loader size='sm' m='md' aria-label='Cargando el formulario' />;
const PurchaseInlineForm = dynamic(() => import('../../purchases/PurchaseInlineForm'), { ssr: false, loading: formLoading });
const PreviousPurchasesModal = dynamic(() => import('../../purchases/PreviousPurchasesModal'), { ssr: false });
const SalesInlineForm = dynamic(() => import('../../sales/SalesInlineForm'), { ssr: false, loading: formLoading });
const PriceListForm = dynamic(() => import('../../sales/price-lists/PriceListForm'), { ssr: false, loading: formLoading });
import { ProcessBlockedPanel } from '../../../../../components/request-general/process-block/ProcessBlockedPanel';
import { PROCESS_BLOCKED_CODE, type ProcessBlockView } from '../../../../../lib/requests-general/processBlock';
import {
  Avatar,
  Paper,
  Stack,
  Table,
  Tooltip,
  Title,
  Alert,
  NumberInput,
  Button,
  Group,
  Badge,
  Card,
  Text,
  LoadingOverlay,
  Collapse,
  Box,
  Loader,
} from '@mantine/core';
import {
  IconHistory,
  IconAlertCircle,
  IconPlus,
  IconFilter,
  IconX,
  IconCheck,
  IconRefresh,
  IconFileDescription,
  IconCalendarEvent,
  IconFlag,
  IconUser,
  IconClock,
  IconCircleCheckFilled,
  IconCircleDot,
  IconCircle,
  IconProgress,
  IconUserCheck,
  IconDownload,
  IconTrash,
} from '@tabler/icons-react';
import { sendMessage } from '../../../../../components/email/utils/sendMessage';
import type { UploadedFile } from '../../../../../components/ui/FileUpload';
import { isSapField } from '../../../../../lib/requests-general/sapSources';
import { ORION_SIGNATURE_FIELD_TYPE } from '../../../../../lib/orion/fieldType';

function readSelectedCompanyId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem('selectedCompany');
    if (!stored) return null;
    const parsed = JSON.parse(stored) as { id?: number };
    return parsed?.id != null ? String(parsed.id) : null;
  } catch {
    return null;
  }
}
import { useFormAutofill } from './useFormAutofill';
import {
  formatEstimatedPaymentDate,
  formatEstimatedPaymentDateShort,
} from '../../../../../lib/treasury/estimatedPaymentDate';
import toast from 'react-hot-toast';
import {
  FilterPanel,
  ProgressRingTile,
  RequestProgressBar,
  RequestsHeader,
  RequestsPage,
  StatFilterTile,
  LIST_CARD_CLASS,
  LIST_TITLE_CLASS,
} from '../../../../../components/request-general/list/RequestListUi';
import { RequestFlowBar, useRequestFlows } from '../../../../../components/request-general/RequestFlow';
import { panelStyles } from '../../../../../components/ui/panel/Panel';
import AutoRefreshNote from '../../../../../components/ui/AutoRefreshNote';
import IosSearchField from '../../../../../components/ui/IosSearchField';
import { useAutoRefresh } from '../../../../../components/ui/useAutoRefresh';
import { filterByText, requestSearchParts } from '../../../../../lib/requests-general/textSearch';
import { RequestListFilters } from '../../../../../components/request-general/list/RequestListFilters';
import { useRequestListPersistence } from '../../../../../components/request-general/list/useRequestListPersistence';
import { saveRequestListNav } from '../../../../../lib/requests-general/requestListNav';
import { exactIdOf } from '../../../../../lib/requests-general/phoneList';
import RequestsPhoneScreen from '../../../../../components/request-general/phone/RequestsPhoneScreen';
import RequestFormPhone from '../../../../../components/request-general/phone/RequestFormPhone';
import type { CreatedRequest } from '../../../../../components/request-general/phone/RequestCreated';
import type { ProcessOption } from '../../../../../lib/requests-general/processSearch';
import { agoText, fillEmpty, lastRequestOf, previewOf, suggestProcesses, valuesFromSaved, type ProcessPreview, type SavedFieldValue } from '../../../../../lib/requests-general/requestMemory';
import type { LastRequestOffer } from '../../../../../components/request-general/phone/RequestFormPhone';
import { loadDraft, clearRequestDrafts, removeDraft, restorableValues, saveDraft, storableValues, type RequestDraft } from '../../../../../lib/requests-general/requestDraft';
import {
  EMPTY_REQUEST_FORM,
  createRequestBody,
  requestFormErrors,
  visibleFieldsOf,
  visibleFilesOf,
  withoutHiddenValues,
  type FieldValue,
  type FieldValues,
  type FormField,
  type RequestFormData,
  type RequiredFile,
} from '../../../../../lib/requests-general/requestForm';
import { usePhoneScreen } from '../../../../../hooks/usePhoneScreen';
import {
  EMPTY_LIST_FILTERS,
  REQUEST_STATE_OPTIONS,
  buildListOptions,
  countByStatusGroup,
  describeListFilters,
  matchesListFilters,
  splitPeople,
  statusGroupOf,
  type ListFilters,
  type ListRow,
} from '../../../../../lib/requests-general/listFilters';
import {
  buildTaskDisplayBadges,
  getSimplifiedTasksProgress,
} from '@/lib/orion/taskProgress';

interface RequestTask {
  id: number;
  id_request_general: number;
  task: string;
  id_status: number;
  status_task: string;
  resolution?: string | null;
}

interface Ticket {
  /** 2026-12-07: flow consecutive (AU-0002), when the flow has one. */
  consecutive?: string | null;
  id: number;
  description: string;
  user: string;
  status: string;
  created_at: string;
  category: string;
  id_company: number;
  requester: string;
  company: string;
  subject: string;
  email: string;
  process: string;
  id_category: number;
  resolution: string;
  date_resolution: string;
  id_status_case: number;
  executor_final: string;
  id_assigned_category: string;
  id_assigned_process_category: string;
  url: string;
  phone: string;
  identification: string;
  /** Fotos de perfil (user.image) del solicitante y del asignado. */
  requester_image?: string | null;
  user_image?: string | null;
}

interface CompanyData {
  id_company: number;
  company: string;
}

interface CategoryData {
  id: number;
  category: string;
  id_company?: number;
}

interface ProcessCategoryData {
  id_process: number;
  process: string;
  id_category_request: number;
  category: string;
  email?: string;
  description?: string;
  active: number;
  block?: ProcessBlockView | null;
}

interface ConsultResponse {
  companies: CompanyData[];
  categories: CategoryData[];
  processCategories: ProcessCategoryData[];
  assignedUsers: { id: string; name: string }[];
}

interface FolderFile {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  '@microsoft.graph.downloadUrl'?: string;
}

function RequestBoard() {
  // Null until the browser says its width: nothing is painted for either layout yet.
  const phone = usePhoneScreen();
  const { data: session, status } = useSession();
  const userName = session?.user?.name || '';
  const [userId, setUserId] = useState<string | null>(null);
  const [loadingUserId, setLoadingUserId] = useState(false);
  const [userIdInitialized, setUserIdInitialized] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const subprocessId = searchParams.get('subprocess_id');

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [tasksByRequest, setTasksByRequest] = useState<Record<number, RequestTask[]>>({});
  // Flujo completo (en qué paso va) de las solicitudes de la página.
  const { flows: requestFlows } = useRequestFlows(tickets.map((t) => Number(t.id)));
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The list could not be loaded; `error` is only about creating a request. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [modalOpened, setModalOpened] = useState(false);
  const [formData, setFormData] = useState<RequestFormData>(EMPTY_REQUEST_FORM);
  const [createLoading, setCreateLoading] = useState(false);
  /** Temporary block of the chosen process, read when it is chosen: the form is not shown. */
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);
  /** Fields and documents that finished loading, by process; the phone does not send before that. */
  const [fieldsLoaded, setFieldsLoaded] = useState<{ process: string; ok: boolean } | null>(null);
  const [filesLoaded, setFilesLoaded] = useState<{ process: string; ok: boolean } | null>(null);
  /** `company-process` whose own form (purchases, prices, sales) was already looked up. */
  const [entriesChecked, setEntriesChecked] = useState<Record<string, string>>({});
  /** «Usar esos datos»: the latest request of the person for the chosen process, and what happened when copying it. */
  const [lastUse, setLastUse] = useState<{ process: string; requestId: number; state: LastRequestOffer['state'] } | null>(null);
  /** Phone: the request that was just created, for the confirmation. */
  const [created, setCreated] = useState<CreatedRequest | null>(null);
  /** Phone draft: company whose draft is on screen, whether the device keeps it and whether it was restored. */
  const [draftCompany, setDraftCompany] = useState<string | null>(null);
  const [draftKept, setDraftKept] = useState(false);
  /** A new key empties the phone form, with the files its rows hold. */
  const [phoneFormKey, setPhoneFormKey] = useState(0);
  const companyChangingRef = useRef(false);
  const [draftRestored, setDraftRestored] = useState(false);
  /** The block started while the person was filling the form: the server refused and the form stays as it is. */
  const [submitBlock, setSubmitBlock] = useState<string | null>(null);
  /** Advance notice of a scheduled block. */
  const [blockNotice, setBlockNotice] = useState<string | null>(null);
  // Solicitud de compra: se captura en el formulario de Compras (lineas + SAP), no aqui.
  const [isPurchaseProcess, setIsPurchaseProcess] = useState(false);
  // Oferta de venta (sales_company_config.id_process_category_oferta): formulario propio, como Compras.
  const [isSalesProcess, setIsSalesProcess] = useState(false);
  /** «Pedido directo de venta» abre el mismo formulario de Ventas con esa opción ya elegida. */
  const [salesModo, setSalesModo] = useState<'enviar' | 'directo'>('enviar');
  /** Customer price list update (sales_company_config.id_process_category_price_list). */
  const [isPricesProcess, setIsPricesProcess] = useState(false);
  const isSapFormProcess = isPurchaseProcess || isSalesProcess || isPricesProcess;
  const [purchaseNotice, setPurchaseNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [previousOpen, setPreviousOpen] = useState(false);
  /** Preferencias del usuario: fondo por compañía en la tabla y anchos de columna (Perfil). */
  const [companyColors] = useUiPreference<boolean>(PREF_COMPANY_COLORS, false);
  const colWidths = useColumnWidths('mis-solicitudes', { id: 70, asunto: 340, compania: 170, estado: 150, fecha: 170, personas: 300 });
  const isSubmittingRef = useRef(false);

  const linkedProcessParam = searchParams.get('linkedProcess');
  const originTaskParam = searchParams.get('originTask');
  const companyParam = searchParams.get('company');
  const [originTaskId, setOriginTaskId] = useState<string | null>(null);
  const [lockedLinked, setLockedLinked] = useState(false);
  const linkedAppliedRef = useRef(false);
  /** Opened from a task, and its process is not on screen yet. */
  const linkedPending = Boolean(linkedProcessParam) && !linkedAppliedRef.current;

  const [companies, setCompany] = useState<{ value: string; label: string }[]>([]);
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const [processCategories, setProcessCategories] = useState<
    {
      value: string;
      label: string;
      name: string;
      id_category_request: number;
      email?: string;
      description?: string;
      block?: ProcessBlockView | null;
    }[]
  >([]);
  const [assignedUsers, setAssignedUsers] = useState<{ value: string; label: string }[]>([]);
  const [formDataLoading, setFormDataLoading] = useState(false);
  const [formDataError, setFormDataError] = useState<string | null>(null);
  const [idUser, setIdUser] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<UploadedFile[]>([]);
  const [folderContents, setFolderContents] = useState([]);

  const [requiredFiles, setRequiredFiles] = useState<RequiredFile[]>([]);
  const [filesByDoc, setFilesByDoc] = useState<Record<number, UploadedFile[]>>({});
  const [loadingProcessFiles, setLoadingProcessFiles] = useState(false);

  const [formFields, setFormFields] = useState<FormField[]>([]);
  const [fieldValues, setFieldValues] = useState<FieldValues>({});
  // Customer and items propose country, Incoterm, presentation… from the master (only empty values).
  useFormAutofill(formFields, fieldValues, setFieldValues);
  /** Process on screen now: an answer about an earlier one arrives late and is ignored. */
  const processRef = useRef('');
  processRef.current = formData.process;
  /** Answers of a draft, waiting for the fields of their process. */
  const pendingValuesRef = useRef<{ process: string; values: FieldValues } | null>(null);

  // Filtros iguales a los de Asignadas: se aplican al instante sobre TODAS las solicitudes
  // cargadas (la lista se pide completa una vez; nada se filtra por página).
  const [filters, setFilters] = useState<ListFilters>(EMPTY_LIST_FILTERS);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  // Buscador libre (id, asunto, empresa, categoría, proceso, estado, personas) sobre la lista cargada.
  const [searchInput, setSearchInput] = useState('');
  const deferredSearch = useDeferredValue(searchInput);
  const ticketRows = useMemo(
    () =>
      tickets.map((t) => ({
        ticket: t,
        row: {
          requestId: t.id,
          group: statusGroupOf(t.id_status_case, t.status),
          statusId: t.id_status_case,
          companyId: String(t.id_company ?? ''),
          company: t.company,
          process: t.process,
          people: splitPeople(t.user),
          createdAt: t.created_at,
        } satisfies ListRow,
      })),
    [tickets]
  );
  // «Estado» exacto (Abierto, Cancelado, Resuelto, Devuelta): el filtro que había antes del panel.
  const listOptions = useMemo(
    () => ({ ...buildListOptions(ticketRows.map((x) => x.row)), states: REQUEST_STATE_OPTIONS }),
    [ticketRows]
  );
  // Búsqueda + filtros del panel; el estado se aplica aparte para que las tarjetas no cambien.
  const matchingRows = useMemo(() => {
    // The phone has no ID filter: «#4806» in the search asks for that request only.
    const exactId = phone ? exactIdOf(deferredSearch) : null;
    const found = exactId
      ? ticketRows.filter((x) => String(x.ticket.id) === exactId)
      : filterByText(ticketRows, deferredSearch, (x) => requestSearchParts(x.ticket));
    return found.filter((x) => matchesListFilters(x.row, filters, { ignoreStatus: true }));
  }, [ticketRows, deferredSearch, filters, phone]);
  const statusCounts = useMemo(() => countByStatusGroup(matchingRows.map((x) => x.row)), [matchingRows]);
  const visibleTickets = useMemo(
    () => matchingRows.filter((x) => matchesListFilters(x.row, filters)).map((x) => x.ticket),
    [matchingRows, filters]
  );
  const clearListFilters = () => {
    setFilters(EMPTY_LIST_FILTERS);
    setSearchInput('');
  };
  // Filtros y búsqueda se conservan al volver del detalle (breadcrumb o atrás).
  useRequestListPersistence(
    'create-request',
    { filters, search: searchInput },
    (saved) => {
      setFilters(saved.filters);
      setSearchInput(saved.search);
    },
    !loading
  );
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) {
      router.push('/login');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const loadInitialData = async () => {
      await fetchFormData(controller.signal);
      if (cancelled || userIdInitialized) return;

      const sessionUserId = session.user?.id ? String(session.user.id) : null;
      if (sessionUserId) {
        setUserId(sessionUserId);
        setUserIdInitialized(true);
        await fetchTicketsWithUserId(sessionUserId);
        return;
      }

      if (userName) {
        const id = await getUserIdByName(userName, controller.signal);
        if (cancelled) return;
        if (id) {
          setUserId(String(id));
          setUserIdInitialized(true);
          await fetchTicketsWithUserId(String(id));
        } else {
          setUserIdInitialized(true);
        }
      } else {
        setUserIdInitialized(true);
      }
    };

    void loadInitialData();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [session, status, router]);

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

  useEffect(() => {
    if (linkedAppliedRef.current) return;
    if (!linkedProcessParam) return;
    if (processCategories.length === 0) return;
    const proc = processCategories.find((p) => p.value === String(linkedProcessParam));
    if (!proc) return;
    linkedAppliedRef.current = true;

    const targetCompany = companyParam || formData.company || '';
    if (targetCompany) {
      void fetchCategoriesByCompanyOnLoad(targetCompany);
    }
    setFormData((prev) => ({
      ...prev,
      company: targetCompany || prev.company,
      category: String(proc.id_category_request),
      process: String(linkedProcessParam),
    }));
    setOriginTaskId(originTaskParam);
    setLockedLinked(true);
    setModalOpened(true);
  }, [processCategories, linkedProcessParam, companyParam, originTaskParam, formData.company]);

  useEffect(() => {
  }, [formData.process, formData.company]);

  useEffect(() => {
    if (formData.process) {
      fetchProcessFiles(formData.process);
      fetchProcessFields(formData.process);
    } else {
      setRequiredFiles([]);
      setFilesByDoc({});
      setFormFields([]);
      setFieldValues({});
    }
  }, [formData.process]);

  // Only when the process changes: a block that starts later must not unmount a half-filled form.
  useEffect(() => {
    setSubmitBlock(null);
    setBlockNotice(null);
    const id = formData.process;
    setSelectedBlock(processCategories.find((p) => p.value === id)?.block?.message ?? null);
    if (!id) return;
    let cancelled = false;
    fetch(`/api/requests-general/process-block?id=${id}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        setSelectedBlock(d.block?.message ?? null);
        setBlockNotice(d.notice ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.process]);

  /**
   * Fields and documents of a process, asked once while the page is open: going back to a process (or choosing
   * it again for the next request) is instant. A failed answer is forgotten, so «Reintentar» asks again.
   */
  const processCatalogRef = useRef(new Map<string, Promise<unknown>>());
  const cachedJson = <T,>(url: string): Promise<T> => {
    const cache = processCatalogRef.current;
    let pending = cache.get(url);
    if (!pending) {
      pending = fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${url} answered ${r.status}`);
        return r.json();
      });
      pending.catch(() => cache.delete(url));
      cache.set(url, pending);
    }
    return pending as Promise<T>;
  };

  const fetchProcessFiles = async (processId: string) => {
    try {
      setLoadingProcessFiles(true);
      const data = await cachedJson<{ id: number; file_label: string; required: boolean | number; conditions: number[] }[]>(
        `/api/requests-general/process-files?id_process=${processId}`
      );
      if (processRef.current !== processId) return;
      setRequiredFiles(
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
      setFilesByDoc({});
      setFilesLoaded({ process: processId, ok: true });
    } catch (err) {
      console.error('Error fetching process files:', err);
      if (processRef.current !== processId) return;
      setFilesLoaded({ process: processId, ok: false });
      setRequiredFiles([]);
      setFilesByDoc({});
    } finally {
      setLoadingProcessFiles(false);
    }
  };

  const fetchProcessFields = async (processId: string) => {
    try {
      const data = await cachedJson<
        { id: number; field_label: string; field_type?: string; required: boolean | number; options: { id: number; option_label: string }[]; conditions: number[]; config_json?: string | null }[]
      >(`/api/requests-general/process-fields?id_process=${processId}`);
      if (processRef.current !== processId) return;
      const fields: FormField[] = data.map(
          (f: {
            id: number;
            field_label: string;
            field_type?: string;
            required: boolean | number;
            options: { id: number; option_label: string }[];
            conditions: number[];
            config_json?: string | null;
          }) => ({
            id: f.id,
            field_label: f.field_label,
            field_type: f.field_type || 'select',
            required: Boolean(f.required),
            options: f.options || [],
            conditions: f.conditions || [],
            config_json: f.config_json ?? null,
          })
        );
      setFormFields(fields);
      const pending = pendingValuesRef.current;
      pendingValuesRef.current = null;
      setFieldValues(pending?.process === processId ? restorableValues(fields, pending.values) : {});
      setFieldsLoaded({ process: processId, ok: true });
    } catch (err) {
      console.error('Error fetching process fields:', err);
      if (processRef.current !== processId) return;
      setFieldsLoaded({ process: processId, ok: false });
      setFormFields([]);
      setFieldValues({});
    }
  };

  const { visibleFields, selectedOptionIds } = visibleFieldsOf(formFields, fieldValues);
  // La firma digital se configura después de crear la solicitud; no se muestra al crearla.
  const displayedFields = visibleFields.filter((f) => f.field_type !== ORION_SIGNATURE_FIELD_TYPE);

  const visibleRequiredFiles = visibleFilesOf(requiredFiles, selectedOptionIds);

  useEffect(() => {
    setFieldValues((prev) => withoutHiddenValues(formFields, prev));
  }, [formFields, fieldValues]);

  /** Puts a saved draft on screen. Its answers wait for the fields when the process has to load them. */
  const showDraft = (companyId: string, saved: RequestDraft) => {
    const process = processCategories.find((p) => p.value === saved.data.process);
    pendingValuesRef.current = process ? { process: process.value, values: saved.values } : null;
    if (process && processRef.current === process.value) setFieldValues(restorableValues(formFields, saved.values));
    setFormData({
      ...saved.data,
      company: companyId,
      category: process ? String(process.id_category_request) : '',
      process: process?.value ?? '',
    });
    setDraftRestored(true);
    setDraftCompany(companyId);
  };

  // Phone: opening the form shows the draft of this person in this company, when there is one.
  useEffect(() => {
    if (!phone || !modalOpened || created || lockedLinked || linkedPending || companyChangingRef.current) return;
    if (!userId || !formData.company || draftCompany !== null || processCategories.length === 0) return;
    // A shared phone never keeps the text of the person before.
    clearRequestDrafts(userId);
    const saved = loadDraft({ userId, companyId: formData.company });
    if (saved) showDraft(formData.company, saved);
    else setDraftCompany(formData.company);
     
  }, [phone, modalOpened, created, lockedLinked, linkedPending, userId, formData.company, draftCompany, processCategories]);

  useEffect(() => {
    if (!phone || !modalOpened || created || lockedLinked || isSapFormProcess || !userId || !draftCompany || draftCompany !== formData.company) {
      setDraftKept(false);
      return;
    }
    const { company, ...data } = formData;
    const pending = pendingValuesRef.current;
    const values = pending?.process === formData.process ? pending.values : fieldValues;
    setDraftKept(saveDraft({ userId, companyId: company }, { data, values: storableValues(formFields, values) }));
  }, [phone, modalOpened, created, lockedLinked, isSapFormProcess, userId, draftCompany, formData, formFields, fieldValues]);

  const fetchTickets = async () => {
    if (!userId) {
      console.log('fetchTickets: No se puede ejecutar sin userId');
      return;
    }
    await fetchTicketsWithUserId(userId);
  };

  const fetchTasksForTickets = async (ticketsToUse: Ticket[]) => {
    try {
      // Solo las tareas de las solicitudes listadas, en lotes de 500 ids (límite de la ruta);
      // antes se descargaba la tabla completa de tareas.
      const ticketIds = new Set(ticketsToUse.map((t) => t.id));
      const ids = [...ticketIds];
      const batches: number[][] = [];
      for (let i = 0; i < ids.length; i += 500) batches.push(ids.slice(i, i + 500));
      const responses = await Promise.all(
        batches.map((batch) =>
          fetch('/api/requests-general/activities-requets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: batch }),
          })
        )
      );
      if (responses.some((r) => !r.ok)) throw new Error('Failed to fetch request tasks');

      const data: RequestTask[] = (
        await Promise.all(responses.map((r) => r.json() as Promise<RequestTask[]>))
      ).flat();
      const grouped: Record<number, RequestTask[]> = {};

      for (const task of data) {
        if (!ticketIds.has(task.id_request_general)) continue;
        (grouped[task.id_request_general] ||= []).push(task);
      }

      setTasksByRequest(grouped);
    } catch (err) {
      console.error('Error fetching request tasks:', err);
    }
  };

  /**
   * Trae TODAS las solicitudes de la persona (todos los estados); los filtros y el buscador se
   * aplican aquí sobre la lista completa. `silent`: refresca sin tapar la pantalla (automático).
   */
  const fetchTicketsWithUserId = async (userIdToUse: string, silent = false) => {
    try {
      if (silent) setRefreshing(true);
      else setLoading(true);

      const params = new URLSearchParams();
      params.append('idUser', userIdToUse.toString());

      const url = `/api/requests-general?${params.toString()}`;

      const response = await fetch(url);

      if (!response.ok) throw new Error('Failed to fetch tickets');

      const data = await response.json();
      setTickets(data);
      setLoadError(null);
      setLastUpdated(new Date());
      fetchTasksForTickets(data);
    } catch (err) {
      console.error('Error fetching tickets:', err);
      // En el refresco automático un fallo de red no tapa la tabla; se reintenta en el siguiente.
      if (!silent) setLoadError('No se pudieron cargar las solicitudes.');
    } finally {
      if (silent) setRefreshing(false);
      else setLoading(false);
    }
  };

  // Refresco automático cada 30 s (y al volver a la pestaña); los filtros quedan como están.
  useAutoRefresh(() => {
    if (userId) void fetchTicketsWithUserId(userId, true);
  });


  const getUserIdByName = async (
    userName: string,
    signal?: AbortSignal
  ): Promise<string | null> => {
    // La sesión ya trae el id de Kronos (callback jwt, buscado por correo): sin viaje extra al
    // servidor ni búsqueda por NOMBRE, que con dos personas homónimas podía traer el id equivocado.
    if (session?.user?.id) return session.user.id;
    if (!session || status !== 'authenticated') {
      return null;
    }

    if (!userName || userName.trim() === '') {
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
        signal,
      });

      if (!response.ok) {
        if (response.status === 499) return null;
        const errorData = await response.json().catch(() => ({}));
        console.error('Error al obtener ID de usuario:', errorData.error);
        return null;
      }

      const data = await response.json();
      return data.success ? String(data.userId) : null;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      console.error('Error en la llamada al endpoint:', error);
      return null;
    } finally {
      setLoadingUserId(false);
    }
  };

  const fetchFormData = async (signal?: AbortSignal) => {
    try {
      setFormDataLoading(true);
      setFormDataError(null);

      const response = await fetch(`/api/requests-general/consult-request`, { signal });

      if (response.ok) {
        const data: ConsultResponse = await response.json();
        setCompany(
          data.companies.map((c) => ({ value: c.id_company.toString(), label: c.company }))
        );

        const defaultCompanyId =
          readSelectedCompanyId() ??
          (data.companies.length === 1 ? String(data.companies[0].id_company) : '');

        if (defaultCompanyId) {
          const companyIdNum = Number(defaultCompanyId);
          setCategories(
            data.categories
              .filter((c: CategoryData) => c.id_company === companyIdNum)
              .map((c: CategoryData) => ({ value: c.id.toString(), label: c.category }))
          );
          setFormData((prev) => ({
            ...prev,
            company: defaultCompanyId,
          }));
        } else {
          setCategories([]);
        }

        setProcessCategories(
          data.processCategories
            .filter((p) => p.active === 1)
            .map((p) => ({
              value: p.id_process.toString(),
              label: p.description ? `${p.process} - ${p.description}` : p.process,
              name: p.process,
              id_category_request: p.id_category_request,
              email: p.email,
              description: p.description,
              block: p.block ?? null,
            }))
        );
        if (data.assignedUsers) {
          setAssignedUsers(data.assignedUsers.map((u) => ({ value: u.name, label: u.name })));
        }
      } else if (response.status !== 499) {
        console.error('Frontend - fetchFormData failed with status:', response.status);
        setFormDataError('Error al cargar los datos del formulario. Inténtalo de nuevo.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      console.error('Error fetching form data:', err);
      setFormDataError('Error al cargar los datos del formulario. Inténtalo de nuevo.');
    } finally {
      setFormDataLoading(false);
    }
  };

  const fetchCategoriesByCompanyOnLoad = async (
    companyId: string,
    signal?: AbortSignal
  ) => {
    try {
      const url = `/api/requests-general/consult-request?companyId=${companyId}`;
      const response = await fetch(url, { signal });

      if (response.ok) {
        const data = await response.json();
        setCategories(
          data.categories.map((c: CategoryData) => ({ value: c.id.toString(), label: c.category }))
        );
      } else if (response.status !== 499) {
        console.error(
          'Frontend - fetchCategoriesByCompanyOnLoad failed with status:',
          response.status
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      console.error('Error fetching categories by company on load:', err);
    }
  };

  const fetchCategoriesByCompany = async (companyId: string): Promise<boolean> => {
    try {
      setFormDataLoading(true);
      const url = `/api/requests-general/consult-request?companyId=${companyId}`;
      const response = await fetch(url);

      if (response.ok) {
        const data = await response.json();
        setCategories(
          data.categories.map((c: CategoryData) => ({ value: c.id.toString(), label: c.category }))
        );
        setFormData((prev) => ({ ...prev, category: '', process: '' }));
        return true;
      } else {
        console.error('Frontend - fetchCategoriesByCompany failed with status:', response.status);
      }
    } catch (err) {
      console.error('Error fetching categories by company:', err);
    } finally {
      setFormDataLoading(false);
    }
    return false;
  };

  const handleFormChange = (field: string, value: string) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));

    if (formErrors[field]) {
      setFormErrors((prev) => ({
        ...prev,
        [field]: '',
      }));
    }
  };

  const validateForm = () => {
    const errors = requestFormErrors({
      data: formData,
      visibleFields,
      values: fieldValues,
      visibleFiles: visibleRequiredFiles,
      filesByDoc,
    });
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const setFieldValue = (fieldId: number, value: FieldValue | undefined) => {
    setFieldValues((prev) => {
      const next = { ...prev };
      if (value === undefined) delete next[fieldId];
      else next[fieldId] = value;
      return next;
    });
    setFormErrors((prev) => (prev[`field_${fieldId}`] ? { ...prev, [`field_${fieldId}`]: '' } : prev));
  };

  const setDocumentFiles = (fileId: number, files: UploadedFile[]) => {
    setFilesByDoc((prev) => ({ ...prev, [fileId]: files }));
    if (files.length > 0) setFormErrors((prev) => (prev[`file_${fileId}`] ? { ...prev, [`file_${fileId}`]: '' } : prev));
  };

  useEffect(() => {
    if (!formData.company || !formData.process) {
      setIsPurchaseProcess(false);
      return;
    }
    let cancelled = false;
    // Asked once per company and process while the page is open.
    cachedJson<Record<string, unknown>>(`/api/purchases/entry?companyId=${formData.company}&processId=${formData.process}`)
      .then((d) => {
        if (!cancelled) setIsPurchaseProcess(Boolean(d?.isPurchase));
      })
      .catch(() => {
        if (!cancelled) setIsPurchaseProcess(false);
      })
      .finally(() => {
        if (!cancelled) setEntriesChecked((prev) => ({ ...prev, purchases: `${formData.company}-${formData.process}` }));
      });
    return () => {
      cancelled = true;
    };
  }, [formData.company, formData.process]);

  useEffect(() => {
    if (!formData.company || !formData.process) {
      setIsPricesProcess(false);
      return;
    }
    let cancelled = false;
    // Asked once per company and process while the page is open.
    cachedJson<Record<string, unknown>>(`/api/prices/entry?companyId=${formData.company}&processId=${formData.process}`)
      .then((d) => { if (!cancelled) setIsPricesProcess(Boolean(d?.isPrices)); })
      .catch(() => { if (!cancelled) setIsPricesProcess(false); })
      .finally(() => {
        if (!cancelled) setEntriesChecked((prev) => ({ ...prev, prices: `${formData.company}-${formData.process}` }));
      });
    return () => {
      cancelled = true;
    };
  }, [formData.company, formData.process]);

  useEffect(() => {
    if (!formData.company || !formData.process) {
      setIsSalesProcess(false);
      return;
    }
    let cancelled = false;
    // Asked once per company and process while the page is open.
    cachedJson<Record<string, unknown>>(`/api/sales/entry?companyId=${formData.company}&processId=${formData.process}`)
      .then((d) => {
        if (!cancelled) {
          setIsSalesProcess(Boolean(d?.isSales));
          setSalesModo(d?.modo === 'directo' ? 'directo' : 'enviar');
        }
      })
      .catch(() => {
        if (!cancelled) setIsSalesProcess(false);
      })
      .finally(() => {
        if (!cancelled) setEntriesChecked((prev) => ({ ...prev, sales: `${formData.company}-${formData.process}` }));
      });
    return () => {
      cancelled = true;
    };
  }, [formData.company, formData.process]);

  const handleCreateTicketWithValidation = async () => {
    if (isSubmittingRef.current) return;
    // La solicitud de compra no se crea por el formulario generico (se haria sin borrador en SAP).
    if (isSapFormProcess || selectedBlock) return;
    if (!validateForm()) return;
    await handleCreateTicket();
  };

  const openCreatedRequest = ({ id, subject }: { id: number; subject: string }) => {
    try {
      // english-check-ignore: legacy API field
      sessionStorage.setItem('selectedRequest', JSON.stringify({ id, subject, description: formData.descripcion }));
    } catch {
      sessionStorage.removeItem('selectedRequest');
    }
    router.replace(`/process/request-general/view-request?id=${id}&from=create-request`);
  };

  const handleCreateTicket = async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    /** The request exists and the page is leaving: the button stays locked, or a second tap would create another one. */
    let leaving = false;

    try {
      setCreateLoading(true);
      setError(null);
      setSubmitBlock(null);

      let response: Response;
      try {
        response = await fetch('/api/requests-general/create-request', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(createRequestBody({ data: formData, userId, originTaskId, visibleFields, values: fieldValues })),
        });
      } catch (networkErr) {
        console.error('Error de red al crear la solicitud:', networkErr);
        // Without an answer the request may exist: on a phone that is common, so the text says how to check.
        setError(
          phone
            ? 'No hubo respuesta. Antes de intentar de nuevo, revise en Solicitudes si quedó creada.'
            : 'No se pudo crear la solicitud. Intente de nuevo.'
        );
        if (!phone) toast.error('No se pudo crear la solicitud. Intente de nuevo.');
        return;
      }

      if (!response.ok) {
        let detail = '';
        try {
          const errorData = await response.json();
          detail = errorData.error || '';
          if (errorData.code === PROCESS_BLOCKED_CODE) {
            setSubmitBlock(detail);
            if (!phone) toast.error(detail, { duration: 10000 });
            return;
          }
        } catch {
        }
        console.error('Fallo al crear la solicitud:', detail);
        setError('No se pudo crear la solicitud. Intente de nuevo.');
        if (!phone) toast.error('No se pudo crear la solicitud. Intente de nuevo.');
        return;
      }

      const newTicket = await response.json();
      const requestId = Number(newTicket.id_request);
      // Refrescar campana (encargado/asignado en la misma sesión la ve al instante).
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('synerlink:notifications-refresh'));
      }
      const filesToUpload: { file: File; label?: string }[] = [
        ...visibleRequiredFiles.flatMap((doc) =>
          (filesByDoc[doc.id] || []).map((f) => ({ file: f.file, label: doc.file_label }))
        ),
        ...attachedFiles.map((file) => ({ file: file.file })),
      ];

      let uploadOk = true;
      if (filesToUpload.length > 0) {
        try {
          await uploadRequestFiles(requestId, filesToUpload);

          // SAPSEND: reenviar los adjuntos (si es solicitud de tesorería). No bloquea; el servidor
          // aplica el gate y lee los archivos desde OneDrive.
          void fetch('/api/requests-general/sapsend-files', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: requestId }),
          }).catch((e) => console.error('Error enviando archivos a SAPSEND:', e));
        } catch (uploadErr) {
          uploadOk = false;
          console.error('Error al subir archivos:', uploadErr);
          if (!phone) toast.error(
            `Solicitud #${requestId} creada, pero NO se pudieron subir los archivos. ` +
              `Cárguelos en la vista de la solicitud.`,
            { duration: 10000 }
          );
        }
      }

      // Notificación en segundo plano: no retrasa la llegada a la solicitud.
      void sendRequestEmailNotification(
        requestId,
        formData.subject,
        parseInt(formData.process)
      ).catch((notifyErr) => {
        console.error('Error en notificación por correo:', notifyErr);
      });

      if (uploadOk && !phone) {
        toast.success(`Solicitud #${requestId} creada correctamente.`);
      }

      if (phone && Number.isInteger(requestId) && requestId > 0) {
        if (userId && !lockedLinked) removeDraft({ userId, companyId: formData.company });
        setDraftCompany(null);
        setCreated({
          id: requestId,
          subject: formData.subject,
          processId: formData.process,
          optionIds: [...selectedOptionIds],
          uploadFailed: !uploadOk,
        });
        void fetchTicketsWithUserId(userId ?? '', true);
        return;
      }

      // Ir de inmediato a la solicitud creada (creador marca PDFs / sigue el flujo).
      if (Number.isInteger(requestId) && requestId > 0) {
        leaving = true;
        openCreatedRequest({ id: requestId, subject: formData.subject });
        return;
      }

      setFormData(EMPTY_REQUEST_FORM);

      setAttachedFiles([]);
      setFilesByDoc({});
      setRequiredFiles([]);
      setFormFields([]);
      setFieldValues({});

      fetchTickets();
      setModalOpened(false);
    } finally {
      if (!leaving) {
        setCreateLoading(false);
        isSubmittingRef.current = false;
      }
    }
  };

  /**
   * Sube los adjuntos de la solicitud recién creada por el servidor (upload-attachments →
   * <raíz>/TEC/SG/Request-<id>): el token de Graph nunca llega al navegador. Un archivo por
   * pedido, como FileUpload; el servidor limpia el nombre y evita sobrescribir.
   */
  async function uploadRequestFiles(requestId: number, files: { file: File; label?: string }[]) {
    try {
      if (!files?.length) return;

      const uploadNames = files.map((file) =>
        file.label ? `${file.label} - ${file.file.name}` : file.file.name
      );

      const results = await Promise.allSettled(
        files.map(async (file, index) => {
          const form = new FormData();
          form.append('requestId', String(requestId));
          form.append('storagePath', 'SG');
          form.append('entityType', 'Request');
          form.append('files', file.file, uploadNames[index]);
          const res = await fetch('/api/requests-general/upload-attachments', {
            method: 'POST',
            body: form,
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            errors?: string[];
          };
          if (!res.ok || data.errors?.length) {
            throw new Error(data.errors?.[0] || data.error || `HTTP ${res.status}`);
          }
          return data;
        })
      );

      const failed: string[] = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          console.log(`Archivo subido: ${uploadNames[index]}`, result.value);
        } else {
          console.log(`Error al subir el archivo: ${uploadNames[index]}`, result.reason);
          failed.push(uploadNames[index]);
        }
      });

      if (failed.length > 0) {
        throw new Error(
          `No se pudieron subir ${failed.length} archivo(s): ${failed.join(', ')}`
        );
      }
    } catch (error) {
      console.error('Error en uploadRequestFiles:', error);
      throw error;
    }
  }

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
      const selectedProcess = processCategories.find((p) => p.value === processId.toString());
      const assignedEmail = selectedProcess?.email;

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

  if (status === 'loading' || loading) {
    return (
      <div
        style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}
        className='flex items-center justify-center'
      >
        <Group gap='sm'>
          <Loader size='sm' />
          <Text c='dimmed'>Cargando...</Text>
        </Group>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'abierto':
        return 'green';
      case 'cancelado':
        return 'gray';
      case 'resuelto':
        return 'blue';
      case 'devuelta':
      case 'devuelto':
        return 'orange';
      default:
        return 'gray';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'abierto':
        return IconProgress;
      case 'cancelado':
        return IconX;
      case 'resuelto':
        return IconCircleCheckFilled;
      default:
        return IconClock;
    }
  };

  const getTaskVisual = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'resuelto':
        return { color: 'green', Icon: IconCircleCheckFilled };
      case 'abierto':
        return { color: 'orange', Icon: IconCircleDot };
      case 'sin empezar':
        return { color: 'gray', Icon: IconCircle };
      default:
        return { color: 'red', Icon: IconCircle };
    }
  };

  const getTasksProgress = (tasks: RequestTask[]) => getSimplifiedTasksProgress(tasks);

  const getGlobalTasksProgress = () => {
    const allTasks = Object.values(tasksByRequest).flat();
    return getTasksProgress(allTasks);
  };

  async function exportToExcel() {
    if (exporting) return;
    // Se exporta exactamente lo que se ve (filtros + buscador), sobre toda la lista.
    const exportTickets = visibleTickets;
    if (exportTickets.length === 0) {
      toast.error('No hay solicitudes con los filtros actuales');
      return;
    }
    setExporting(true);
    try {
      const { boardExportFilename, buildBoardWorkbook } = await import('@/lib/request-general/exportBoardExcel');
      const ids = exportTickets.map((ticket) => ticket.id);
      const grouped: Record<number, RequestTask[]> = {};
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        const response = await fetch('/api/requests-general/activities-requets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: batch }),
        });
        if (!response.ok) throw new Error('tareas');
        const data = (await response.json()) as RequestTask[];
        for (const task of data) {
          (grouped[task.id_request_general] ||= []).push(task);
        }
      }

      const workbook = await buildBoardWorkbook({
        module: 'Mis solicitudes',
        filters: [
          ...describeListFilters(filters, listOptions),
          { label: 'Búsqueda', value: searchInput.trim() || 'Ninguna' },
        ],
        requests: exportTickets.map((ticket) => ({
          id: ticket.id,
          subject: ticket.subject,
          process: ticket.process,
          category: ticket.category,
          company: ticket.company,
          status: ticket.status,
          requester: ticket.requester,
          assigned: ticket.user,
          createdAt: ticket.created_at,
          description: ticket.description,
          resolution: ticket.resolution,
          dateResolution: ticket.date_resolution,
          executor: ticket.executor_final,
          tasks: grouped[ticket.id] ?? [],
        })),
      });

    // Hoja extra: "Solicitudes de Pago". Trae los campos extra (pivote de
    // request_form_value) para las solicitudes del proceso "Solicitud de Pago"
    // que estén en el panel. El endpoint filtra por proceso, así que basta con
    // mandarle los ids de los tickets cargados.
    try {
      const ids = tickets.map((t) => t.id).filter((n) => Number.isInteger(n));
      if (ids.length > 0) {
        const response = await fetch('/api/requests-general/payment-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });

        if (response.ok) {
          const paymentRows: Array<{
            id_solicitud: number;
            asunto?: string | null;
            empresa?: string | null;
            subempresa?: string | null;
            creador_solicitud?: string | null;
            estado?: string | null;
            fecha_creación_solicitud?: string | null;
            tipo_solicitud?: string | null;
            subtipo_solicitud?: string | null;
            valor_pagar?: string | null;
            fecha_solicitada_pago?: string | null;
            acreedor?: string | null;
          }> = await response.json().catch(() => []);

          if (Array.isArray(paymentRows) && paymentRows.length > 0) {
            const splitAcreedor = (value?: string | null) => {
              const r = String(value || '').trim();
              const idx = r.indexOf(' - ');
              if (idx === -1) return { doc: '', name: r };
              return { doc: r.slice(0, idx).trim(), name: r.slice(idx + 3).trim() };
            };
            const formatReqDate = (raw?: string | null) => {
              if (!raw) return '';
              const d = new Date(raw);
              if (isNaN(d.getTime())) return String(raw);
              return new Intl.DateTimeFormat('es-CO', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                timeZone: 'UTC',
              }).format(d);
            };

            const paySheet = workbook.addWorksheet('Solicitudes de Pago');
            paySheet.columns = [
              { key: 'id', header: 'ID Solicitud', width: 12 },
              { key: 'empresa', header: 'Empresa', width: 24 },
              { key: 'subempresa', header: 'Subempresa', width: 22 },
              { key: 'tipo', header: 'Tipo', width: 22 },
              { key: 'subtipo', header: 'Subtipo', width: 24 },
              { key: 'documento', header: 'Documento', width: 16 },
              { key: 'acreedor', header: 'Acreedor', width: 30 },
              { key: 'valor', header: 'Valor a Pagar', width: 16 },
              { key: 'fecha_solicitada', header: 'Fecha Solicitada de Pago', width: 22 },
              { key: 'fecha_estimada', header: 'Fecha Estimada de Pago', width: 24 },
              { key: 'estado', header: 'Estado', width: 16 },
              { key: 'solicitante', header: 'Solicitante', width: 24 },
              { key: 'asunto', header: 'Asunto', width: 30 },
            ];

            paymentRows.forEach((r) => {
              const a = splitAcreedor(r.acreedor);
              const valor = Number(String(r.valor_pagar ?? '').replace(/[^\d.-]/g, ''));
              paySheet.addRow({
                id: r.id_solicitud,
                empresa: r.empresa ?? '',
                subempresa: r.subempresa ?? '',
                tipo: r.tipo_solicitud ?? '',
                subtipo: r.subtipo_solicitud ?? '',
                documento: a.doc,
                acreedor: a.name,
                valor: Number.isFinite(valor) ? valor : '',
                fecha_solicitada: formatReqDate(r.fecha_solicitada_pago),
                fecha_estimada: formatEstimatedPaymentDateShort(
                  r.empresa,
                  r.fecha_creación_solicitud
                ),
                estado: r.estado ?? '',
                solicitante: r.creador_solicitud ?? '',
                asunto: r.asunto ?? '',
              });
            });

            paySheet.getRow(1).font = { bold: true };
            paySheet.getColumn('valor').numFmt = '#,##0';
          }
        } else {
          console.error('No se pudo obtener el reporte de pagos:', response.status);
        }
      }
    } catch (e) {
      console.error('Error generando la hoja de Solicitudes de Pago:', e);
    }

      await downloadWorkbook(workbook, boardExportFilename('Mis-solicitudes'));
      toast.success('Excel descargado');
    } catch (err) {
      console.error(err);
      toast.error('No se pudo generar el informe');
    } finally {
      setExporting(false);
    }
  }

  const globalProgress = getGlobalTasksProgress();

  const closeForm = () => {
    setModalOpened(false);
    setFormErrors({});
    setAttachedFiles([]);
    setError(null);
    setLastUse(null);
    pendingValuesRef.current = null;
    // The categories on screen are those of this company, so the company stays.
    setFormData((prev) => ({ ...EMPTY_REQUEST_FORM, company: prev.company }));
    setSubmitBlock(null);
    setCreated(null);
    setDraftCompany(null);
    setDraftRestored(false);
    // The next request is not of the task that opened this one.
    setOriginTaskId(null);
    setLockedLinked(false);
  };

  const closeSapForm = ({ ok, message }: { ok: boolean; message: string }) => {
    closeForm();
    setPurchaseNotice({ ok, message });
    fetchTickets();
  };

  const processOptionOf = (p: (typeof processCategories)[number]): ProcessOption => ({
    value: p.value,
    name: p.name,
    description: p.description,
    categoryId: String(p.id_category_request),
    category: categories.find((c) => c.value === String(p.id_category_request))?.label ?? '',
    blocked: Boolean(p.block),
  });
  const chosenProcess = processCategories.find((p) => p.value === formData.process);
  const processOptions = processCategories.map(processOptionOf).filter((p) => p.category !== '');
  const suggestions = suggestProcesses(processOptions, tickets, formData.company);
  /** Hover on a process: its documents and fields, from the same answers the form uses (asked once). */
  const describeProcess = async (process: ProcessOption): Promise<ProcessPreview> => {
    const [files, fields] = await Promise.allSettled([
      cachedJson<{ file_label: string; required: boolean | number; conditions?: number[] | null }[]>(`/api/requests-general/process-files?id_process=${process.value}`),
      cachedJson<{ field_label: string; field_type?: string | null; required: boolean | number }[]>(`/api/requests-general/process-fields?id_process=${process.value}`),
    ]);
    // One answer is enough to say something; without both, the hover says it could not.
    if (files.status === 'rejected' && fields.status === 'rejected') throw files.reason;
    const list = <T,>(answer: PromiseSettledResult<T[]>): T[] | null => (answer.status === 'fulfilled' && Array.isArray(answer.value) ? answer.value : null);
    return previewOf(process, list(files), list(fields), tickets, formData.company);
  };

  const lastRequest = chosenProcess && !lockedLinked ? lastRequestOf(tickets, formData.company, processOptionOf(chosenProcess)) : null;
  const lastOffer: LastRequestOffer | null = lastRequest
    ? {
        id: lastRequest.id,
        subject: lastRequest.subject,
        ago: agoText(lastRequest.created_at),
        state: lastUse?.process === formData.process && lastUse.requestId === lastRequest.id ? lastUse.state : 'idle',
      }
    : null;

  /** Copies subject, description, link and answers of that request, only where the form is still empty. */
  const copyLastRequest = async () => {
    if (!lastRequest) return;
    const process = formData.process;
    const mark = (state: LastRequestOffer['state']) => setLastUse({ process, requestId: lastRequest.id, state });
    mark('loading');
    try {
      const response = await fetch(`/api/requests-general/request-form-values?id_request=${lastRequest.id}`);
      if (!response.ok) throw new Error(`request-form-values answered ${response.status}`);
      const saved: SavedFieldValue[] = await response.json();
      if (processRef.current !== process) return;
      setFormData((prev) => ({
        ...prev,
        subject: prev.subject.trim() ? prev.subject : lastRequest.subject.slice(0, 254),
        descripcion: prev.descripcion.trim() ? prev.descripcion : (lastRequest.description ?? '').slice(0, 1000), // english-check-ignore: legacy API field
        url: prev.url.trim() ? prev.url : (lastRequest.url ?? ''),
      }));
      setFieldValues((prev) => fillEmpty(prev, valuesFromSaved(formFields, saved)));
      setFormErrors({});
      mark('done');
    } catch (err) {
      console.error('Error copying the last request:', err);
      if (processRef.current === process) mark('failed');
    }
  };

  const entryKey = `${formData.company}-${formData.process}`;
  const fieldsStatus =
    fieldsLoaded?.process !== formData.process ||
    filesLoaded?.process !== formData.process ||
    ['purchases', 'prices', 'sales'].some((kind) => entriesChecked[kind] !== entryKey)
      ? 'loading'
      : fieldsLoaded.ok && filesLoaded.ok
        ? 'ready'
        : 'failed';

  const discardDraft = () => {
    if (userId) removeDraft({ userId, companyId: formData.company });
    pendingValuesRef.current = null;
    setFormData((prev) => ({ ...EMPTY_REQUEST_FORM, company: prev.company }));
    setFieldValues({});
    setFormErrors({});
    setError(null);
    setSubmitBlock(null);
    setAttachedFiles([]);
    setDraftRestored(false);
    setPhoneFormKey((key) => key + 1);
  };

  /** Phone: another company brings its own draft; without one, the text the person already wrote goes with it. */
  const changeCompanyOnPhone = async (companyId: string) => {
    const previous = draftCompany;
    companyChangingRef.current = true;
    setDraftCompany(null);
    setFormDataError(null);
    setFormData((prev) => ({ ...prev, company: companyId }));
    const loaded = await fetchCategoriesByCompany(companyId);
    companyChangingRef.current = false;
    if (!loaded) {
      // Never offer the processes of the previous company.
      setCategories([]);
      setFormData((prev) => ({ ...prev, category: '', process: '' }));
      setFormDataError('No se pudieron cargar los procesos.');
      return;
    }
    const saved = userId ? loadDraft({ userId, companyId }) : null;
    if (saved) {
      setAttachedFiles([]);
      setPhoneFormKey((key) => key + 1);
      showDraft(companyId, saved);
      return;
    }
    if (previous && userId) removeDraft({ userId, companyId: previous });
    setDraftRestored(false);
    setDraftCompany(companyId);
  };

  const paymentNote =
    (chosenProcess?.label || '').split(' - ')[0] === 'Solicitud de Pago' ? (
      <Alert icon={<IconCalendarEvent size={20} />} color='blue' variant='light' title='Fecha estimada de pago'>
        <Text size='sm' tt='capitalize'>
          {formatEstimatedPaymentDate(companies.find((c) => c.value === formData.company)?.label || '', new Date())}
        </Text>
        <Text size='xs' c='dimmed' mt={4}>
          Estimación según la fecha de creación; puede variar.
        </Text>
      </Alert>
    ) : null;

  const sapForm = isSapFormProcess ? (
    <>
      {isPurchaseProcess && (
        <PurchaseInlineForm
          companyId={formData.company}
          subject={formData.subject}
          onDone={closeSapForm}
        />
      )}

      {isPricesProcess && (
        <PriceListForm
          key={formData.company}
          companyId={formData.company}
          onDone={closeSapForm}
        />
      )}

      {isSalesProcess && (
        <SalesInlineForm
          key={`${formData.company}-${salesModo}`}
          companyId={formData.company}
          subject={formData.subject}
          initialModo={salesModo}
          onDone={closeSapForm}
        />
      )}
    </>
  ) : null;

  const noticeAlert = purchaseNotice && (
    <Alert
      color={purchaseNotice.ok ? 'green' : 'yellow'}
      withCloseButton
      onClose={() => setPurchaseNotice(null)}
      mb='md'
    >
      {purchaseNotice.message}
    </Alert>
  );

  const board = phone ? (
    <RequestsPhoneScreen
      requests={visibleTickets}
      total={tickets.length}
      flows={requestFlows}
      loadError={loadError}
      onRetry={() => void fetchTickets()}
      notice={noticeAlert}
      search={searchInput}
      onSearch={setSearchInput}
      filters={filters}
      onFilters={setFilters}
      onClear={clearListFilters}
      options={listOptions}
      counts={statusCounts}
      progress={globalProgress}
      exporting={exporting}
      onExport={() => void exportToExcel()}
      onPreviousPurchases={() => setPreviousOpen(true)}
      onCreate={() => setModalOpened(true)}
      companyColors={companyColors}
      hrefOf={(ticket) => `/process/request-general/view-request?id=${ticket.id}&from=create-request`}
      onOpen={(ticket, inOrder) => {
        sessionStorage.setItem('selectedRequest', JSON.stringify(ticket));
        saveRequestListNav(
          'create-request',
          inOrder.map((t) => ({ kind: 'request' as const, id: Number(t.id) })),
          { kind: 'request', id: Number(ticket.id) }
        );
      }}
      refreshing={refreshing}
      lastUpdated={lastUpdated}
      taskProgress={(ticket) => (tasksByRequest[ticket.id]?.length ? getTasksProgress(tasksByRequest[ticket.id]) : null)}
    />
  ) : (
    <RequestsPage>
      <RequestsHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Solicitudes Generales' },
          { title: 'Panel de Solicitudes' },
        ]}
        title='Solicitudes Generales'
        subtitle='Gestión y seguimiento de solicitudes generales'
        actions={
          <>
            <Button
              variant='default'
              radius='xl'
              leftSection={<IconDownload size={16} />}
              loading={exporting}
              onClick={() => exportToExcel()}
            >
              Descargar Excel
            </Button>
            {/* Provisional: solicitudes de compra creadas antes en SAPSEND (todas las empresas), para consultar y duplicar. */}
            <Button
              variant='light'
              color='grape'
              radius='xl'
              leftSection={<IconHistory size={16} />}
              onClick={() => setPreviousOpen(true)}
            >
              Solicitudes de compra anteriores
            </Button>
            <Button
              radius='xl'
              leftSection={<IconPlus size={16} />}
              onClick={() => setModalOpened(true)}
            >
              Crear Nueva Solicitud
            </Button>
          </>
        }
      />

      <RequestListFilters
        filters={filters}
        onChange={setFilters}
        onClear={clearListFilters}
        counts={statusCounts}
        showReturned
        options={listOptions}
        progress={globalProgress}
      />

      {loadError && (
        <Alert icon={<IconAlertCircle size={20} />} title='Error' color='red' radius='lg' mt='md'>
          {loadError}
        </Alert>
      )}

        {/* Enhanced Table */}
        <Card shadow='sm' withBorder className={LIST_CARD_CLASS}>
          <LoadingOverlay visible={loading} />

          <Group justify='space-between' align='center' mb='xs' wrap='wrap'>
            <Title order={3} className={LIST_TITLE_CLASS}>
              <IconFileDescription size={20} />
              Lista de Solicitudes
            </Title>
            <AutoRefreshNote refreshing={refreshing} lastUpdated={lastUpdated} />
          </Group>

          <Box mb='md'>
            <IosSearchField
              value={searchInput}
              onChange={setSearchInput}
              placeholder='Buscar ID, asunto, empresa, categoría, estado o persona'
              ariaLabel='Buscar solicitudes'
              meta={
                visibleTickets.length !== tickets.length
                  ? `${visibleTickets.length} de ${tickets.length} solicitud(es)`
                  : 'Busca en todas tus solicitudes; no importan tildes ni mayúsculas'
              }
            />
          </Box>

          {/* Celular: tarjetas con el mismo logo, fotos y color por compañía de la tabla. */}
          <Stack gap='xs' hiddenFrom='md' p='xs' data-testid='mis-solicitudes-mobile-list'>
            {visibleTickets.length === 0 ? (
              <Text size='sm' c='dimmed' ta='center' py='xl'>
                {tickets.length > 0 ? 'Ninguna solicitud coincide con los filtros o la búsqueda' : 'Aún no tienes solicitudes; crea una nueva'}
              </Text>
            ) : (
              visibleTickets.map((ticket) => {
                const StatusIcon = getStatusIcon(ticket.status);
                const open = () => {
                  sessionStorage.setItem('selectedRequest', JSON.stringify(ticket));
                  saveRequestListNav(
                    'create-request',
                    visibleTickets.map((t) => ({ kind: 'request' as const, id: Number(t.id) })),
                    { kind: 'request', id: Number(ticket.id) }
                  );
                  window.open(`/process/request-general/view-request?id=${ticket.id}&from=create-request`);
                };
                return (
                  <Paper
                    key={ticket.id}
                    withBorder
                    radius='md'
                    p='sm'
                    role='button'
                    tabIndex={0}
                    onClick={open}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') open();
                    }}
                    style={{ cursor: 'pointer', ...companyRowStyle(ticket.company, companyColors) }}
                  >
                    <Group justify='space-between' wrap='nowrap' gap='xs' mb={4}>
                      <RequestIdLabel id={ticket.id} consecutive={ticket.consecutive} prefix='#' />
                      <Badge color={getStatusColor(ticket.status)} variant='light' size='sm' leftSection={<StatusIcon size={12} />} styles={{ label: { overflow: 'visible' } }}>
                        {ticket.status}
                      </Badge>
                    </Group>
                    <Text size='sm' fw={600} lineClamp={2} style={{ overflowWrap: 'anywhere' }}>
                      {ticket.subject}
                    </Text>
                    {requestFlows[ticket.id] ? (
                      <div style={{ marginTop: 6 }}>
                        <RequestFlowBar flow={requestFlows[ticket.id]} />
                      </div>
                    ) : null}
                    <Group gap={8} mt={6} wrap='nowrap' align='center'>
                      <CompanyLogo name={ticket.company} height={24} />
                      <Text size='xs' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                        {[ticket.category, ticket.created_at ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(new Date(ticket.created_at).getTime() + 5 * 60 * 60 * 1000)) : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Group>
                    <Stack gap={4} mt={6}>
                      <PersonLine name={ticket.requester} image={ticket.requester_image} role='requester' />
                      <PersonLine name={ticket.user} image={ticket.user_image} dimmed role='assignee' />
                    </Stack>
                  </Paper>
                );
              })
            )}
          </Stack>

          <Box visibleFrom='md' className='overflow-x-auto'>
            <Table striped={!companyColors} highlightOnHover style={{ tableLayout: 'fixed', minWidth: colWidths.total }}>
              <Table.Thead>
                <Table.Tr>
                  <ResizableTh col='id' width={colWidths.widths.id} onResize={colWidths.setWidth}>ID</ResizableTh>
                  <ResizableTh col='asunto' width={colWidths.widths.asunto} onResize={colWidths.setWidth}>Asunto</ResizableTh>
                  <ResizableTh col='compania' width={colWidths.widths.compania} onResize={colWidths.setWidth}>Compañía / Categoría</ResizableTh>
                  <ResizableTh col='estado' width={colWidths.widths.estado} onResize={colWidths.setWidth}>Estado</ResizableTh>
                  <ResizableTh col='fecha' width={colWidths.widths.fecha} onResize={colWidths.setWidth}>Fecha</ResizableTh>
                  <ResizableTh col='personas' width={colWidths.widths.personas} onResize={colWidths.setWidth}>Solicitante / Asignado</ResizableTh>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visibleTickets.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={6} className='text-center py-12 text-gray-500'>
                      <div className='flex flex-col items-center gap-3'>
                        <IconFileDescription size={48} className='text-gray-300' />
                        <Text size='lg' fw={500}>
                          No se encontraron solicitudes
                        </Text>
                        <Text size='sm' c='gray.5'>
                          {tickets.length > 0
                            ? 'Ninguna solicitud coincide con los filtros o la búsqueda'
                            : 'Aún no tienes solicitudes; crea una nueva'}
                        </Text>
                      </div>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  visibleTickets.map((ticket) => (
                    <Table.Tr
                      key={ticket.id}
                      className='cursor-pointer transition-colors'
                      style={companyRowStyle(ticket.company, companyColors)}
                      onClick={() => {
                        sessionStorage.setItem('selectedRequest', JSON.stringify(ticket));
                        saveRequestListNav(
                          'create-request',
                          visibleTickets.map((t) => ({ kind: 'request' as const, id: Number(t.id) })),
                          { kind: 'request', id: Number(ticket.id) }
                        );
                        window.open(
                          `/process/request-general/view-request?id=${ticket.id}&from=create-request`
                        );
                      }}
                    >
                      <Table.Td>
                        <RequestIdLabel id={ticket.id} consecutive={ticket.consecutive} />
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' fw={500} lineClamp={2}>
                          {ticket.subject}
                        </Text>
                        {requestFlows[ticket.id] ? (
                          <div style={{ marginTop: 8 }}>
                            <RequestFlowBar flow={requestFlows[ticket.id]} />
                          </div>
                        ) : null}
                        {tasksByRequest[ticket.id]?.length ? (
                          <Stack gap={6} mt={8}>
                            {requestFlows[ticket.id] ? null : (
                              <RequestProgressBar {...getTasksProgress(tasksByRequest[ticket.id])} />
                            )}
                            <Group gap={6} wrap='wrap'>
                              {buildTaskDisplayBadges(tasksByRequest[ticket.id]).map((badge) => {
                                const { color, Icon } = getTaskVisual(badge.statusKey);
                                return (
                                  <Tooltip
                                    key={badge.key}
                                    label={`${badge.label} · ${badge.statusLabel}`}
                                    withArrow
                                  >
                                    <Badge
                                      variant='light'
                                      color={color}
                                      size='sm'
                                      radius='sm'
                                      styles={{
                                        root: {
                                          textTransform: 'none',
                                          fontWeight: 500,
                                          cursor: 'default',
                                        },
                                        label: {
                                          overflow: 'hidden',
                                          textOverflow: 'ellipsis',
                                        },
                                      }}
                                      leftSection={<Icon size={13} />}
                                    >
                                      {badge.label}
                                    </Badge>
                                  </Tooltip>
                                );
                              })}
                            </Group>
                          </Stack>
                        ) : null}
                      </Table.Td>
                      <Table.Td>
                        <Stack gap={2}>
                          <CompanyLogo name={ticket.company} />
                          <Text size='xs' c='dimmed'>
                            {ticket.category}
                          </Text>
                        </Stack>
                      </Table.Td>
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>
                        {(() => {
                          const StatusIcon = getStatusIcon(ticket.status);
                          return (
                            <Badge
                              color={getStatusColor(ticket.status)}
                              variant='light'
                              size='sm'
                              leftSection={<StatusIcon size={12} />}
                              styles={{ label: { overflow: 'visible' } }}
                            >
                              {ticket.status}
                            </Badge>
                          );
                        })()}
                      </Table.Td>
                      <Table.Td>
                        <Text size='sm' c='dimmed'>
                          {(() => {
                            const raw = ticket.created_at;
                            if (!raw) return 'Sin fecha';

                            const date = new Date(raw);
                            if (isNaN(date.getTime())) return 'Fecha inválida';

                            const adjusted = new Date(date.getTime() + 5 * 60 * 60 * 1000);

                            return new Intl.DateTimeFormat('es-CO', {
                              day: 'numeric',
                              month: 'long',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            }).format(adjusted);
                          })()}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Stack gap={4}>
                          <PersonLine name={ticket.requester} image={ticket.requester_image} role='requester' />
                          <PersonLine name={ticket.user} image={ticket.user_image} dimmed role='assignee' />
                        </Stack>
                      </Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Box>
        </Card>

        {noticeAlert}
    </RequestsPage>
  );

  return (
    <div style={phone === null ? { visibility: 'hidden' } : undefined}>
      {board}
        <PreviousPurchasesModal
          opened={previousOpen}
          onClose={() => setPreviousOpen(false)}
          onCreated={(message) => {
            setPreviousOpen(false);
            setPurchaseNotice({ ok: true, message });
            fetchTickets();
          }}
        />
        {phone !== null && (
          <RequestFormPhone
            key={phoneFormKey}
            desktop={!phone}
            expand={isSapFormProcess && !selectedBlock}
            lastRequest={lastOffer}
            onUseLast={() => void copyLastRequest()}
            describeProcess={describeProcess}
            documentCounts={Object.fromEntries(visibleRequiredFiles.map((doc) => [doc.id, filesByDoc[doc.id]?.length ?? 0]))}
            opened={modalOpened}
            onClose={closeForm}
            data={formData}
            onData={handleFormChange}
            companies={companies}
            onCompany={(companyId) => void changeCompanyOnPhone(companyId)}
            processes={processOptions}
            process={chosenProcess ? processOptionOf(chosenProcess) : null}
            frequent={suggestions}
            catalogLoading={formDataLoading}
            catalogError={formDataError}
            onCatalogRetry={() => void (processCategories.length === 0 ? fetchFormData() : changeCompanyOnPhone(formData.company))}
            onProcess={(process) => {
              pendingValuesRef.current = null;
              setFormErrors({});
              setError(null);
              setFormData((prev) => ({ ...prev, category: process.categoryId, process: process.value }));
            }}
            locked={lockedLinked}
            status={fieldsStatus}
            onFieldsRetry={() => {
              setFieldsLoaded(null);
              setFilesLoaded(null);
              void fetchProcessFiles(formData.process);
              void fetchProcessFields(formData.process);
            }}
            fields={displayedFields}
            values={fieldValues}
            onValue={setFieldValue}
            files={visibleRequiredFiles}
            onDocument={setDocumentFiles}
            onAttachments={setAttachedFiles}
            attachmentCount={attachedFiles.length + visibleRequiredFiles.reduce((n, doc) => n + (filesByDoc[doc.id]?.length ?? 0), 0)}
            errors={formErrors}
            before={
              <>
                {paymentNote}
                {blockNotice && (
                  <Alert color='blue' variant='light' p='xs' data-testid='process-block-notice'>
                    <Text size='sm'>{blockNotice}</Text>
                  </Alert>
                )}
              </>
            }
            replacement={selectedBlock ? <ProcessBlockedPanel message={selectedBlock} /> : sapForm}
            submitProblem={submitBlock || error}
            sending={createLoading}
            onSubmit={() => void handleCreateTicketWithValidation()}
            draft={{ kept: draftKept, restored: draftRestored }}
            onDiscard={discardDraft}
            created={created}
            onOpenCreated={() => created && openCreatedRequest(created)}
          />
        )}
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
