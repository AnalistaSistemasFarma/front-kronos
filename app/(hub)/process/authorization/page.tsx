'use client';

import { Suspense, useDeferredValue, useMemo, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  Text,
  Badge,
  Button,
  Group,
  TextInput,
  Textarea,
  Select,
  Grid,
  Alert,
  LoadingOverlay,
  Box,
  Collapse,
  Table,
  Stack,
  Loader,
  Checkbox,
  Modal,
  Tooltip,
  ThemeIcon,
  UnstyledButton,
  SimpleGrid,
  Skeleton,
  Pagination,
  SegmentedControl,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconBuilding,
  IconChevronRight,
  IconAlertCircle,
  IconCheck,
  IconX,
  IconFilter,
  IconRefresh,
  IconCalendarEvent,
  IconUser,
  IconShieldCheck,
  IconThumbUp,
  IconThumbDown,
  IconFileText,
  IconEye,
  IconNotes,
  IconListDetails,
  IconProgress,
  IconClock,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import AuthorizationDetailModal from './AuthorizationDetailModal';
import InvoiceAuthorizationModal from './InvoiceAuthorizationModal';
import { decideInvoice, runDecisions, useInvoiceAuthorizations } from './useInvoiceAuthorizations';
import ActionFeedbackHud, { type ActionHudState } from './ActionFeedbackHud';
import styles from './authorization.module.css';
import {
  countByKind,
  isAuthorizationKind,
  kindOf,
  matchesKind,
  type AuthorizationKind,
} from '../../../../lib/authorization/kind';
import { invoiceRowId, mergeByArrival, type InvoiceAuthorizationRow } from '../../../../lib/authorization/invoiceRows';
import { INVOICE_TRACE_MAX } from '../../../../lib/invoices/approval';
import IosSearchField from '../../../../components/ui/IosSearchField';
import type { DocumentFlowTarget } from '../../../../components/orion/DocumentFlowModal';
import {
  FilterPanel,
  RequestsPage,
  StatFilterTile,
} from '../../../../components/request-general/list/RequestListUi';
import { panelStyles as ps } from '../../../../components/ui/panel/Panel';
import requestListStyles from '../../../../components/request-general/list/requestList.module.css';
import {
  isFirmaAuthorizationItem,
  isOrionReviewResolution,
  parseOrionFileIdFromAuthResolution,
  parseOrionFileNameFromResolution,
  parseOrionReviewFileId,
  parseOrionReviewFileName,
} from '../../../../lib/orion/signerAuthMarkers';
import { prefetchDocumentFlow } from '../../../../lib/orion/documentFlowClient';
import { prefetchAuthorizationDetail } from '../../../../lib/authorization/detailPrefetch';
import {
  authorizationPreviewPdfUrl,
  warmAuthorizationPreviewPdf,
} from '../../../../lib/authorization/previewPdf';
import { formatDbDateTime } from '../../../../lib/dbDate';
import { brandText } from '../../../../lib/brand/config';

interface AuthorizationRequest {
  id: number;
  id_request_general: number;
  subject: string;
  company: string;
  id_company: number;
  type_authorization: string;
  task?: string | null;
  requester: string;
  created_at: string;
  /** Cuándo llegó la autorización (paso anterior resuelto o envío a validación). */
  arrived_at: string;
  resolved_at?: string | null;
  status: 'pendiente' | 'autorizado' | 'rechazado' | 'cancelado';
  resolution?: string | null;
  /** Supplier invoice of SAP: it has no task and is decided through the invoice API. */
  invoice?: InvoiceAuthorizationRow['invoice'];
}

interface RawActivity {
  id_task_request: number;
  id_request_general: number;
  id_status: number;
  task: string;
  status_task: string;
  assigned_task: string | null;
  type_authorization: string;
  subject_request: string;
  description: string | null;
  id_company: number;
  company: string;
  created_at: string;
  id_creator_request: string;
  creator_request: string | null;
  resolution?: string | null;
  date_resolution?: string | null;
  arrived_at?: string | null;
}

const STATUS_OPTIONS = [
  { value: '0', label: 'Todos' },
  { value: '4', label: 'Pendiente' },
  { value: '2', label: 'Autorizado' },
  { value: '3', label: 'Rechazado' },
];

const mapStatus = (idStatus: number): AuthorizationRequest['status'] => {
  switch (idStatus) {
    case 2:
      return 'autorizado';
    case 3:
      return 'rechazado';
    case 1:
    case 4:
      return 'pendiente';
    default:
      return 'pendiente';
  }
};

const getStatusLabel = (status: string) => {
  switch (status) {
    case 'pendiente':
      return 'Pendiente';
    case 'autorizado':
      return 'Autorizado';
    case 'rechazado':
      return 'Rechazado';
    case 'cancelado':
      return 'Cancelado';
    default:
      return status;
  }
};

const DATE_CELL_FORMAT: Intl.DateTimeFormatOptions = {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

/** SAP gives the creation day of a draft, without time. */
const DAY_CELL_FORMAT: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };

const rowReference = (row: AuthorizationRequest) =>
  row.invoice ? `Factura · borrador #${row.invoice.docEntry}` : `Solicitud #${row.id_request_general}`;

const resolvedDateLabel = (status: AuthorizationRequest['status']) => {
  switch (status) {
    case 'autorizado':
      return 'Autorizada';
    case 'rechazado':
      return 'Rechazada';
    case 'cancelado':
      return 'Cancelada';
    default:
      return null;
  }
};

const normalizeSearch = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const toLocalDayKey = (value?: string | null): string => {
  if (!value) return '';
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
};

/**
 * List state in sessionStorage (2026-12-02), like the request lists and workflow admin:
 * opening a request and coming back keeps the status tile, search, filters, page and scroll.
 * The selection is NOT saved (nobody approves something they cannot see).
 */
const LIST_STATE_KEY = 'kronos:authorization-list-state';
const LIST_FILTER_KEYS = ['id', 'status', 'company', 'type', 'date_from', 'date_to', 'kind'] as const;
type AuthorizationListFilters = Record<(typeof LIST_FILTER_KEYS)[number], string>;
type AuthorizationListState = {
  filters: AuthorizationListFilters;
  search: string;
  page: number;
  scrollY?: number;
};

const EMPTY_LIST_FILTERS: AuthorizationListFilters = {
  id: '',
  status: '0',
  company: '',
  type: '',
  date_from: '',
  date_to: '',
  kind: '',
};

/** Search + filters signature: when it really changes, the list goes back to page 1. */
const listFilterKey = (search: string, f: AuthorizationListFilters): string =>
  JSON.stringify([search, ...LIST_FILTER_KEYS.map((k) => f[k])]);

function loadAuthorizationListState(): AuthorizationListState | null {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(LIST_STATE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const raw = (parsed.filters ?? {}) as Record<string, unknown>;
    const filters = Object.fromEntries(
      LIST_FILTER_KEYS.map((k) => [k, typeof raw[k] === 'string' ? raw[k] : EMPTY_LIST_FILTERS[k]])
    ) as AuthorizationListFilters;
    if (!filters.status) filters.status = '0';
    if (!isAuthorizationKind(filters.kind)) filters.kind = '';
    const page = Number(parsed.page);
    const scrollY = Number(parsed.scrollY);
    return {
      filters,
      search: typeof parsed.search === 'string' ? parsed.search : '',
      page: Number.isInteger(page) && page > 0 ? page : 1,
      scrollY: Number.isFinite(scrollY) && scrollY > 0 ? scrollY : undefined,
    };
  } catch {
    return null;
  }
}

function saveAuthorizationListState(state: AuthorizationListState): void {
  try {
    window.sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify(state));
  } catch {
    /* sin espacio o modo privado */
  }
}

const QUICK_REJECT_REASONS = [
  'Falta soporte documental',
  'Información incompleta',
  'Valores o datos por corregir',
  'No corresponde al presupuesto',
];

function StatusPill({
  status,
  pop,
}: {
  status: AuthorizationRequest['status'];
  pop?: boolean;
}) {
  const toneClass =
    status === 'autorizado'
      ? styles.statusApproved
      : status === 'rechazado'
        ? styles.statusRejected
        : status === 'pendiente'
          ? styles.statusPending
          : styles.statusMuted;

  const icon =
    status === 'autorizado' ? (
      <IconCheck size={13} stroke={2.4} aria-hidden />
    ) : status === 'rechazado' ? (
      <IconX size={13} stroke={2.4} aria-hidden />
    ) : status === 'pendiente' ? (
      <IconClock size={13} stroke={2.2} aria-hidden />
    ) : (
      <IconAlertCircle size={13} stroke={2.2} aria-hidden />
    );

  return (
    <span className={`${styles.statusPill} ${toneClass} ${pop ? styles.statusPop : ''}`}>
      {icon}
      <span>{getStatusLabel(status)}</span>
    </span>
  );
}

/** Punto verde: Word que le toca validar ahora (al tocarlo abre el tablero del documento). */
function DraftTurnDot() {
    return (
        <Tooltip label='Le toca validar este Word: ábralo para revisarlo en el tablero' withArrow>
            <span
                aria-label='Le toca validar'
                style={{
                    display: 'inline-block',
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    flexShrink: 0,
                    background: 'var(--mantine-color-green-6)',
                    boxShadow: '0 0 0 3px var(--mantine-color-green-light)',
                }}
            />
        </Tooltip>
    );
}

function AuthorizationBoard() {
    const { data: session, status } = useSession();
    const router = useRouter();
    const searchParams = useSearchParams();
    const deepLinkHandledRef = useRef(false);
    const isMobile = useMediaQuery('(max-width: 768px)');
    // La tabla tiene muchas columnas: hasta este ancho (tablet / media pantalla) se ven
    // tarjetas, para que Autorizar y Rechazar no queden escondidos a la derecha.
    const useCardLayout = useMediaQuery('(max-width: 1100px)');

    const [loading, setLoading] = useState(false);
    const [actionSubmitting, setActionSubmitting] = useState(false);
    /** Overlay a pantalla completa tras autorizar firma (hasta navegar al documento). */
    const [openingSignDocument, setOpeningSignDocument] = useState<false | 'sign' | 'review'>(false);
    /** Frosted iOS/macOS style HUD for progress and animated confirmation after actions. */
    const [actionHud, setActionHud] = useState<ActionHudState>(null);
    const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** Rows whose status just changed (flash + pop on the status pill). */
    const [recentOutcomes, setRecentOutcomes] = useState<Record<number, 'autorizado' | 'rechazado'>>({});
    /** Rows fading out when the active filter is "Pending". */
    const [exitingRows, setExitingRows] = useState<Record<number, 'autorizado' | 'rechazado'>>({});
    /** Subtle KPI pulse when the counters change after an action. */
    const [statPulse, setStatPulse] = useState<null | 'ok' | 'reject'>(null);
    const animTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

    useEffect(() => {
        return () => {
            if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
            if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
            animTimersRef.current.forEach((t) => clearTimeout(t));
        };
    }, []);

    const dismissHud = () => {
        if (hudTimerRef.current) {
            clearTimeout(hudTimerRef.current);
            hudTimerRef.current = null;
        }
        setActionHud(null);
    };

    const showDoneHud = (
        tone: 'ok' | 'reject',
        title: string,
        subtitle: string,
        meta?: string,
        autoCloseMs = 2100
    ) => {
        if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
        setActionHud({ phase: 'done', tone, title, subtitle, meta, durationMs: autoCloseMs });
        hudTimerRef.current = setTimeout(() => {
            setActionHud(null);
            hudTimerRef.current = null;
        }, autoCloseMs);
    };

    const triggerRowOutcome = (ids: number[], outcome: 'autorizado' | 'rechazado') => {
        if (ids.length === 0) return;
        const idSet = new Set(ids);
        const nowIso = new Date().toISOString();
        if (ids.some((id) => id < 0)) invoiceInbox.markDecided(idSet, outcome);

        setStatPulse(outcome === 'autorizado' ? 'ok' : 'reject');
        const pulseTimer = setTimeout(() => setStatPulse(null), 620);
        animTimersRef.current.push(pulseTimer);

        if (filters.status === '4') {
            // In "Pending": show the flash and a smooth exit first, then remove it from the view
            // (the row stays in `requests` with its new status so it shows up under Approved/Rejected).
            setTaskRequests((prev) =>
                prev.map((r) =>
                    idSet.has(r.id) ? { ...r, status: outcome, resolved_at: nowIso } : r
                )
            );
            setExitingRows((prev) => {
                const next = { ...prev };
                ids.forEach((id) => {
                    next[id] = outcome;
                });
                return next;
            });
            const exitTimer = setTimeout(() => {
                setExitingRows((prev) => {
                    const next = { ...prev };
                    ids.forEach((id) => {
                        delete next[id];
                    });
                    return next;
                });
            }, 520);
            animTimersRef.current.push(exitTimer);
        } else {
            // In "All" or another status: update in place with a side flash + pill pop.
            setTaskRequests((prev) =>
                prev.map((r) =>
                    idSet.has(r.id) ? { ...r, status: outcome, resolved_at: nowIso } : r
                )
            );
            setRecentOutcomes((prev) => {
                const next = { ...prev };
                ids.forEach((id) => {
                    next[id] = outcome;
                });
                return next;
            });
            const flashTimer = setTimeout(() => {
                setRecentOutcomes((prev) => {
                    const next = { ...prev };
                    ids.forEach((id) => {
                        delete next[id];
                    });
                    return next;
                });
            }, 1950);
            animTimersRef.current.push(flashTimer);
        }
    };

    const [error, setError] = useState<string | null>(null);
    /** Bloqueo al autorizar que debe quedar visible (p. ej. Ventas sin TRM del día en SAP). */
    const [authorizeBlock, setAuthorizeBlock] = useState<string | null>(null);
    const userName = session?.user?.name || '';
    const [userIdInitialized, setUserIdInitialized] = useState(false);
    const [userId, setUserId] = useState<string | null>(null);

    const [taskRequests, setTaskRequests] = useState<AuthorizationRequest[]>([]);
    const invoiceInbox = useInvoiceAuthorizations();
    const requests = useMemo(
        () => mergeByArrival<AuthorizationRequest>(taskRequests, invoiceInbox.rows),
        [taskRequests, invoiceInbox.rows]
    );
    const [activitiesLoaded, setActivitiesLoaded] = useState(false);
    const companyOptions = useMemo(() => {
        const seen = new Map<number, string>();
        requests.forEach((r) => {
            if (r.id_company != null && !seen.has(r.id_company)) seen.set(r.id_company, r.company);
        });
        return Array.from(seen, ([value, label]) => ({ value: value.toString(), label }));
    }, [requests]);
    const typeOptions = useMemo(
        () =>
            Array.from(new Set(requests.map((r) => r.type_authorization).filter(Boolean)))
                .sort((a, b) => a.localeCompare(b, 'es'))
                .map((t) => ({ value: t, label: t })),
        [requests]
    );

    // Por defecto «Todos» (pedido de Juan, 2026-11-13): se ve el historial completo al entrar.
    const [filters, setFilters] = useState<AuthorizationListFilters>({ ...EMPTY_LIST_FILTERS });
    const [searchQuery, setSearchQuery] = useState('');
    const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cancelScheduledSync = () => {
        if (syncTimerRef.current) {
            clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
        }
    };
    const [filtersExpanded, setFiltersExpanded] = useState(false);

    const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

    const [rejectModalOpened, setRejectModalOpened] = useState(false);
    const [authorizeModalOpened, setAuthorizeModalOpened] = useState(false);
    const [rejectReason, setRejectReason] = useState('');
    const [rejectReasonError, setRejectReasonError] = useState(false);
    const [actionTarget, setActionTarget] = useState<number | null>(null);

    const [detailModalOpened, setDetailModalOpened] = useState(false);
    const [detailRequest, setDetailRequest] = useState<AuthorizationRequest | null>(null);
    const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prefetchAcciones = (req: AuthorizationRequest) => {
        if (req.invoice) return;
        const requestId = Number(req.id_request_general);
        if (!Number.isInteger(requestId) || requestId <= 0) return;
        // Debounce: al pasar el mouse por muchas filas no disparamos 4 peticiones por fila.
        if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = setTimeout(() => {
          const withNotes = !(isFirmaAuthorizationRow(req) || isReviewRow(req));
          prefetchAuthorizationDetail(requestId, withNotes, session?.user?.email);
          const flow = flowTargetOf(req);
          if (flow) prefetchDocumentFlow(flow.requestId, flow.fileId);
          // El PDF de la vista previa: el servidor lo deja armado para cuando se abra el detalle.
          warmAuthorizationPreviewPdf(
            authorizationPreviewPdfUrl({
              requestId: requestId,
              resolution: req.resolution,
              isFirma: isFirmaAuthorizationRow(req),
            })
          );
        }, 180);
    };

    const [invoiceTarget, setInvoiceTarget] = useState<InvoiceAuthorizationRow['invoice'] | null>(null);
    const openDetailModal = (req: AuthorizationRequest) => {
        if (req.invoice) {
            setInvoiceTarget(req.invoice);
            return;
        }
        prefetchAcciones(req);
        setDetailRequest(req);
        setDetailModalOpened(true);
    };

    // Documento de una autorización de firma o validación: su recorrido se precarga para el final
    // de «Ver detalle» (el botón «Ver flujo» se quitó el 2026-11-13).
    const flowTargetOf = (req: AuthorizationRequest): DocumentFlowTarget | null => {
        const isReview = isOrionReviewResolution(req.resolution);
        const fileId = isReview ? parseOrionReviewFileId(req.resolution) : parseOrionFileIdFromAuthResolution(req.resolution);
        if (!fileId || !req.id_request_general) return null;
        return {
            requestId: Number(req.id_request_general),
            fileId,
            fileName: isReview ? parseOrionReviewFileName(req.resolution) : parseOrionFileNameFromResolution(req.resolution),
        };
    };

    const [stats, setStats] = useState({
      total: 0,
      pendientes: 0,
      autorizadas: 0,
      rechazadas: 0,
    });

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
                fetchActivities(id);
                void fetchStats(id);
              } else {
                setUserIdInitialized(true);
              }
            });
          } else if (!userName) {
            setUserIdInitialized(true);
          }
        }
    }, [status, session, userName, userId, userIdInitialized, router]);

    const deferredSearchQuery = useDeferredValue(searchQuery);
    const deferredFilterId = useDeferredValue(filters.id);
    const [page, setPage] = useState(1);
    const PAGE_SIZE = 50;

    // Indexed once whenever `requests` changes: avoids recomputing normalization,
    // Orion regexes and Intl date formatting on every keystroke.
    const indexedRequests = useMemo(() => {
        return requests.map((req) => {
            const isFirma = isFirmaAuthorizationItem({
                resolution: req.resolution,
                typeAuthorization: req.type_authorization,
                taskName: req.task,
            });
            const isReview = isOrionReviewResolution(req.resolution);
            const docName = isReview
                ? parseOrionReviewFileName(req.resolution)
                : isFirma
                  ? parseOrionFileNameFromResolution(req.resolution)
                  : null;
            const isDraftReview = isReview && /\.docx$/i.test(docName || '');
            const idText = String(req.id_request_general);
            const searchText = normalizeSearch(
                [
                    `#${idText}`,
                    idText,
                    req.subject,
                    docName || '',
                    req.company,
                    req.requester,
                    req.type_authorization,
                    req.invoice?.summary ?? '',
                    getStatusLabel(req.status),
                ].join(' ')
            );
            return {
                req,
                idText,
                arrivedDay: toLocalDayKey(req.arrived_at),
                arrivedFormatted: formatDbDateTime(req.arrived_at, req.invoice ? DAY_CELL_FORMAT : DATE_CELL_FORMAT),
                resolvedFormatted: req.resolved_at
                    ? formatDbDateTime(req.resolved_at, DATE_CELL_FORMAT)
                    : null,
                isFirma,
                isReview,
                isDraftReview,
                kind: kindOf({ isSignature: isFirma, isReview }),
                docName,
                searchText,
            };
        });
    }, [requests]);

    // Kind switch (signature / other areas): counts over everything loaded, so each option
    // always shows how many it has, whatever the other filters are.
    const kindCounts = useMemo(() => countByKind(indexedRequests), [indexedRequests]);
    const kindFilter: AuthorizationKind = isAuthorizationKind(filters.kind) ? filters.kind : '';

    // Live filter by kind, search, ID, company, type and dates (status is not applied yet)
    // so the KPI tiles always reflect the current universe.
    const baseFilteredIndexed = useMemo(() => {
        const idNeedle = deferredFilterId.replace(/#/g, '').trim();
        const searchNeedle = normalizeSearch(deferredSearchQuery);
        const searchTokens = searchNeedle ? searchNeedle.split(/\s+/).filter(Boolean) : [];

        return indexedRequests.filter((item) => {
            const { req } = item;
            if (!matchesKind(item.kind, kindFilter)) {
                return false;
            }
            if (idNeedle && !item.idText.includes(idNeedle)) {
                return false;
            }
            if (filters.company && String(req.id_company) !== filters.company) {
                return false;
            }
            if (filters.type && req.type_authorization !== filters.type) {
                return false;
            }
            if (filters.date_from || filters.date_to) {
                if (filters.date_from && (!item.arrivedDay || item.arrivedDay < filters.date_from)) {
                    return false;
                }
                if (filters.date_to && (!item.arrivedDay || item.arrivedDay > filters.date_to)) {
                    return false;
                }
            }
            if (searchTokens.length > 0 && !searchTokens.every((tok) => item.searchText.includes(tok))) {
                return false;
            }
            return true;
        });
    }, [
        indexedRequests,
        kindFilter,
        deferredFilterId,
        filters.company,
        filters.type,
        filters.date_from,
        filters.date_to,
        deferredSearchQuery,
    ]);

    const displayStats = useMemo(() => {
        if (!activitiesLoaded) return stats;
        let pendientes = 0;
        let autorizadas = 0;
        let rechazadas = 0;
        for (const { req: r } of baseFilteredIndexed) {
            if (r.status === 'autorizado') autorizadas += 1;
            else if (r.status === 'rechazado') rechazadas += 1;
            else pendientes += 1;
        }
        return {
            total: baseFilteredIndexed.length,
            pendientes,
            autorizadas,
            rechazadas,
        };
    }, [activitiesLoaded, stats, baseFilteredIndexed]);

    const filteredIndexed = useMemo(() => {
        const statusFilter = filters.status || '0';
        if (statusFilter === '0') return baseFilteredIndexed;
        return baseFilteredIndexed.filter(({ req: r }) => {
            if (exitingRows[r.id]) return true;
            if (statusFilter === '4') return r.status === 'pendiente';
            if (statusFilter === '2') return r.status === 'autorizado';
            if (statusFilter === '3') return r.status === 'rechazado';
            return true;
        });
    }, [baseFilteredIndexed, filters.status, exitingRows]);

    const totalPages = Math.max(1, Math.ceil(filteredIndexed.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedIndexed = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredIndexed.slice(start, start + PAGE_SIZE);
    }, [filteredIndexed, safePage]);

    // A real change in search or filters goes back to page 1. While the saved state is being
    // restored (the deferred search arrives one render later) the page is not reset.
    const pageFilterKey = listFilterKey(deferredSearchQuery, { ...filters, id: deferredFilterId });
    const pageFilterKeyRef = useRef(pageFilterKey);
    const restoreTargetKeyRef = useRef<string | null>(null);
    useEffect(() => {
        if (restoreTargetKeyRef.current !== null) {
            if (pageFilterKey === restoreTargetKeyRef.current) restoreTargetKeyRef.current = null;
            pageFilterKeyRef.current = pageFilterKey;
            return;
        }
        if (pageFilterKeyRef.current !== pageFilterKey) setPage(1);
        pageFilterKeyRef.current = pageFilterKey;
    }, [pageFilterKey]);

    // Coming back from a request: restore the saved state (in an effect, not in the initial state,
    // so hydration does not break). A notification link (?highlight=) starts clean.
    const [listStateRestored, setListStateRestored] = useState(false);
    const savedScrollRef = useRef<number | null>(null);
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        // «Le toca a usted» of the home page: only the pending ones, without the saved filters.
        const onlyPending = params.get('pending') === '1';
        if (onlyPending) setFilters({ ...EMPTY_LIST_FILTERS, status: '4' });
        const saved =
            onlyPending || params.has('highlight') || params.has('orionReviewFileId') ? null : loadAuthorizationListState();
        if (saved) {
            const targetKey = listFilterKey(saved.search, saved.filters);
            if (targetKey !== pageFilterKeyRef.current) restoreTargetKeyRef.current = targetKey;
            setFilters(saved.filters);
            setSearchQuery(saved.search);
            setPage(saved.page);
            if (saved.filters.id || saved.filters.company || saved.filters.type || saved.filters.date_from || saved.filters.date_to) {
                setFiltersExpanded(true);
            }
            savedScrollRef.current = saved.scrollY ?? null;
        }
        // From the detail of a request on a phone (?highlight=&request=): only its authorizations.
        const requestId = params.get('request') ?? '';
        if (params.has('highlight') && /^\d+$/.test(requestId)) setFilters({ ...EMPTY_LIST_FILTERS, id: requestId });
        setListStateRestored(true);
    }, []);
    const listStateRef = useRef({ filters, search: searchQuery, page });
    listStateRef.current = { filters, search: searchQuery, page };
    useEffect(() => {
        if (!listStateRestored) return;
        saveAuthorizationListState({ filters, search: searchQuery, page, scrollY: window.scrollY });
    }, [listStateRestored, filters, searchQuery, page]);
    useEffect(() => {
        if (!listStateRestored) return;
        let frame = 0;
        const persistScroll = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() =>
                saveAuthorizationListState({ ...listStateRef.current, scrollY: window.scrollY })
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
        if (!listStateRestored || !activitiesLoaded || requests.length === 0 || y === null) return;
        savedScrollRef.current = null;
        window.setTimeout(() => window.scrollTo({ top: y, behavior: 'auto' }), 60);
    }, [listStateRestored, activitiesLoaded, requests.length]);

    // "Select all" only marks what is visible (the current page), not the other pages.
    const selectableRequests = useMemo(
        () => pagedIndexed.filter(({ req: r }) => r.status === 'pendiente').map(({ req }) => req),
        [pagedIndexed]
    );

    const allSelectableSelected =
        selectableRequests.length > 0 && selectableRequests.every((r) => selectedIds.has(r.id));
    const someSelectableSelected = selectableRequests.some((r) => selectedIds.has(r.id));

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
        }
    };

    const fetchStats = async (id: string) => {
        void id;
        try {
          const response = await fetch(
            '/api/authorization/authorization-activities?counts=1',
            { cache: 'no-store' }
          );
          if (!response.ok) return;
          const body = (await response.json().catch(() => null)) as {
            counts?: { total: number; pendientes: number; autorizadas: number; rechazadas: number };
          } | null;
          if (body?.counts) setStats(body.counts);
        } catch (error) {
          console.error('Error fetching authorization counts:', error);
        }
    };

    const fetchActivities = async (
        id: string,
        options?: { silent?: boolean }
    ) => {
        void id;
        const silent = Boolean(options?.silent);
        if (!silent) setLoading(true);
        setError(null);
        try {
            // Loads all of the user's authorizations (`status=0`); filters and search
            // are applied live while typing, same as in the request lists.
            const response = await fetch(
                '/api/authorization/authorization-activities?status=0',
                { cache: 'no-store' }
            );

            if (!response.ok) {
                const err = await response.json().catch(() => null);
                throw new Error(err?.error || 'No se pudieron cargar las solicitudes');
            }

            const data: RawActivity[] = await response.json();
            const mapped: AuthorizationRequest[] = data.map((a) => ({
                id: a.id_task_request,
                id_request_general: a.id_request_general,
                subject: a.subject_request,
                company: a.company,
                id_company: a.id_company,
                type_authorization: a.type_authorization,
                task: a.task ?? null,
                requester: a.creator_request || '—',
                created_at: a.created_at,
                arrived_at: a.arrived_at || a.created_at,
                resolved_at: a.date_resolution ?? null,
                status: mapStatus(a.id_status),
                resolution: a.resolution ?? null,
            }));

            setTaskRequests(mapped);
            setActivitiesLoaded(true);
        } catch (e) {
            console.error('Error fetching authorization activities:', e);
            if (!silent) {
                setError(e instanceof Error ? e.message : 'Error al cargar solicitudes');
                setTaskRequests([]);
            }
        } finally {
            if (!silent) setLoading(false);
        }
    };

    const applyStatusFilter = (statusValue: string) => {
        // Tapping the active tile again (unless it is "All") goes back to "All", same as in the request lists.
        const nextStatus =
            filters.status === statusValue && statusValue !== '0' ? '0' : statusValue;
        setFilters((prev) => ({ ...prev, status: nextStatus }));
        setSelectedIds(new Set());
    };

    const handleFilterChange = (field: string, value: string) => {
        setFilters((prev) => ({ ...prev, [field]: value }));
        setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
    };

    const clearFilters = () => {
        setFilters({ ...EMPTY_LIST_FILTERS });
        setSearchQuery('');
        setSelectedIds(new Set());
    };

    const toggleSelect = (id: number) => {
        setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
        });
    };

    const toggleSelectAll = () => {
        setSelectedIds((prev) => {
        if (selectableRequests.length > 0 && selectableRequests.every((r) => prev.has(r.id))) {
            return new Set();
        }
        return new Set(selectableRequests.map((r) => r.id));
        });
    };

    const openAuthorizeModal = (target: number | null) => {
        // Validar un Word = revisarlo en su tablero: se abre directo, sin modal de confirmación.
        const row = target != null ? requests.find((r) => r.id === target) : null;
        if (row && isDraftReviewRow(row)) {
            openDraftBoard(row);
            return;
        }
        setActionTarget(target);
        setAuthorizeModalOpened(true);
    };

    const openRejectModal = (target: number | null) => {
        setActionTarget(target);
        setRejectReason('');
        setRejectReasonError(false);
        setRejectModalOpened(true);
    };

    const targetIds = (): number[] =>
        actionTarget !== null ? [actionTarget] : Array.from(selectedIds);

    const updateActivityStatus = async (
        taskId: number,
        idStatus: number,
        resolution: string | null
    ): Promise<{ ok: boolean; error?: string }> => {
        try {
            const response = await fetch('/api/requests-general/update-activities', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: taskId,
                    id_status: idStatus,
                    id_assigned: userId,
                    resolution,
                }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                return {
                    ok: false,
                    error: typeof data.error === 'string' ? data.error : `Error ${response.status}`,
                };
            }
            return { ok: true };
        } catch (e) {
            console.error('Error updating activity', taskId, e);
            return { ok: false, error: 'Error de red al autorizar' };
        }
    };

    const isFirmaAuthorizationRow = (row: AuthorizationRequest) =>
        isFirmaAuthorizationItem({
            resolution: row.resolution,
            typeAuthorization: row.type_authorization,
            taskName: row.task,
        });

    const isReviewRow = (row: AuthorizationRequest) => isOrionReviewResolution(row.resolution);

    /** Validación de un Word: se revisa, comenta y aprueba en el tablero del documento. */
    const isDraftReviewRow = (row: AuthorizationRequest) =>
        isReviewRow(row) && /\.docx$/i.test(parseOrionReviewFileName(row.resolution) || '');

    const openDraftBoard = (row: AuthorizationRequest) => {
        const fileId = parseOrionReviewFileId(row.resolution);
        if (!row.id_request_general || !fileId) {
            toast.error('La tarea no indica el documento a validar');
            return;
        }
        setOpeningSignDocument('review');
        setActionHud({
            phase: 'loading',
            tone: 'info',
            title: 'Abriendo documento para validar…',
            subtitle: 'Podrá revisar el documento, comentar y aprobarlo en el tablero.',
        });
        const qs = new URLSearchParams({ requestId: String(row.id_request_general), fileId });
        router.push(`/process/request-general/draft-board?${qs.toString()}`);
    };

    // Enlace de notificación (?highlight=&orionReviewFileId=): la validación de un Word va directo al tablero.
    useEffect(() => {
        if (deepLinkHandledRef.current || requests.length === 0) return;
        const highlight = Number(searchParams.get('highlight'));
        const reviewFileId = String(searchParams.get('orionReviewFileId') || '').trim();
        if (!highlight && !reviewFileId) return;
        const row =
            requests.find((r) => highlight > 0 && r.id === highlight) ??
            requests.find((r) => reviewFileId && parseOrionReviewFileId(r.resolution) === reviewFileId);
        if (!row) return;
        deepLinkHandledRef.current = true;
        // Se quita el enlace de la URL: al volver del tablero (ya aprobado) no se reabre nada.
        try {
            const url = new URL(window.location.href);
            url.searchParams.delete('highlight');
            url.searchParams.delete('orionReviewFileId');
            window.history.replaceState(window.history.state, '', url.toString());
        } catch {
            /* sin cambio de URL: el ref igual evita repetirlo en esta visita */
        }
        if (row.status === 'pendiente' && isDraftReviewRow(row)) openDraftBoard(row);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requests, searchParams]);

    /** Rechazar desde aquí un Word = devolverlo a la preparadora con el motivo escrito. */
    const returnDraftReview = async (
        row: AuthorizationRequest,
        comment: string
    ): Promise<{ ok: boolean; error?: string }> => {
        const fileId = parseOrionReviewFileId(row.resolution);
        if (!fileId) return { ok: false, error: 'La tarea no indica el documento a validar' };
        try {
            const res = await fetch('/api/integrations/orion/draft', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'return', requestId: row.id_request_general, fileId, comment }),
            });
            const data = await res.json().catch(() => ({}));
            return res.ok
                ? { ok: true }
                : { ok: false, error: typeof data.error === 'string' ? data.error : `Error ${res.status}` };
        } catch {
            return { ok: false, error: 'Error de red al devolver el documento' };
        }
    };

    /** Validación de documento: la decisión la aplica el servicio de revisión (bag + siguiente validador). */
    const decideReview = async (
        row: AuthorizationRequest,
        action: 'approve' | 'return',
        comment: string | null
    ): Promise<{ ok: boolean; error?: string }> => {
        const fileId = parseOrionReviewFileId(row.resolution);
        if (!fileId) return { ok: false, error: 'La tarea no indica el documento a validar' };
        try {
            const res = await fetch('/api/integrations/orion/review', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action,
                    requestId: row.id_request_general,
                    fileId,
                    comment,
                }),
            });
            const data = await res.json().catch(() => ({}));
            return res.ok
                ? { ok: true }
                : { ok: false, error: typeof data.error === 'string' ? data.error : `Error ${res.status}` };
        } catch {
            return { ok: false, error: 'Error de red en la validación' };
        }
    };

    /**
     * Solo autorizaciones de FIRMA navegan a la solicitud (ojito / deep-link).
     * TESORERIA y el resto se gestionan solo en este listado (autorizar / detalle).
     */
    const goToRelatedRequest = (req: AuthorizationRequest) => {
        if (!req.id_request_general) return;
        if (isDraftReviewRow(req)) {
            openDraftBoard(req);
            return;
        }
        // Validación de documento: solo vista previa (solicitud + PDF). Se aprueba o devuelve
        // desde este listado; nunca se abre la firma desde aquí.
        if (isReviewRow(req)) {
            openDetailModal(req);
            return;
        }
        if (!isFirmaAuthorizationRow(req)) return;

        // Pendiente: el usuario debe Autorizar aquí; mientras tanto solo puede previsualizar.
        if (req.status === 'pendiente') {
            openDetailModal(req);
            return;
        }
        const fileId = parseOrionFileIdFromAuthResolution(req.resolution);
        const qs = new URLSearchParams({
            id: String(req.id_request_general),
            from: 'authorization',
            orionAction: 'view',
        });
        if (fileId) qs.set('orionFileId', fileId);
        router.push(`/process/request-general/view-request?${qs.toString()}`);
    };

    /**
     * ¿El 👁 solo abriría la misma ventana de «Ver detalle»? (firma pendiente o validación de PDF).
     * Solo cambia la etiqueta del 👁 («Ver solicitud»); el 👁 vuelve a mostrarse siempre (2026-11-13).
     * El enlace «#número» de la solicitud sí se mantiene.
     */
    const opensPreview = (req: AuthorizationRequest) =>
        (isReviewRow(req) && !isDraftReviewRow(req)) ||
        (isFirmaAuthorizationRow(req) && req.status === 'pendiente');

    const relatedLinkLabel = (req: AuthorizationRequest) =>
        isDraftReviewRow(req)
            ? 'Abrir el tablero del documento'
            : opensPreview(req)
              ? 'Ver solicitud'
              : 'Ir a la solicitud';

    /**
     * Tras autorizar una auth de FIRMA: ir a la misma solicitud para firmar.
     * (El creador-firmante se queda en la solicitud; no se manda a otra pantalla de tarea.)
     */
    const redirectToSignDocument = (params: {
        requestId: number;
        fileId?: string | null;
        action?: 'sign' | 'review';
    }) => {
        const action = params.action ?? 'sign';
        setOpeningSignDocument(action);
        setActionHud({
            phase: 'loading',
            tone: 'info',
            title:
                action === 'review'
                    ? 'Abriendo documento para validar…'
                    : 'Abriendo documento para firmar…',
            subtitle:
                action === 'review'
                    ? 'Podrá revisar el PDF y validarlo o devolverlo.'
                    : 'Se firmará el documento; si faltan datos del sello, se le pedirán.',
        });
        const qs = new URLSearchParams({
            id: String(params.requestId),
            from: 'authorization',
            orionAction: action,
        });
        if (params.fileId) qs.set('orionFileId', params.fileId);
        router.push(`/process/request-general/view-request?${qs.toString()}`);
    };

    const confirmAuthorize = async () => {
        if (!userId) return;
        const ids = targetIds();
        if (ids.length === 0) return;

        const selectedRows = requests.filter((r) => ids.includes(r.id));

        // Validación de documento: la decisión (Validar / Devolver) se toma en la solicitud,
        // revisando el PDF; aquí solo se redirige.
        const reviewRows = selectedRows.filter(isReviewRow);
        if (selectedRows.length === 1 && reviewRows.length === 1) {
            const row = reviewRows[0];
            setAuthorizeModalOpened(false);
            setSelectedIds(new Set());
            if (isDraftReviewRow(row)) {
                openDraftBoard(row);
                return;
            }
            redirectToSignDocument({
                requestId: row.id_request_general,
                fileId: parseOrionReviewFileId(row.resolution),
                action: 'review',
            });
            return;
        }
        if (reviewRows.length > 0) {
            toast(
                'Las validaciones de documentos se autorizan una por una: se abre la solicitud (o el tablero, si es un Word) para revisarlo.',
                { icon: 'ℹ️' }
            );
        }
        const authorizedRows = selectedRows.filter((r) => !isReviewRow(r));
        if (authorizedRows.length === 0) {
            setAuthorizeModalOpened(false);
            return;
        }

        setActionSubmitting(true);
        setAuthorizeModalOpened(false);
        setActionHud({
            phase: 'loading',
            tone: 'ok',
            title:
                authorizedRows.length > 1
                    ? `Autorizando ${authorizedRows.length} solicitudes…`
                    : 'Autorizando solicitud…',
            subtitle: brandText('Confirmando la autorización en SynerLink.'),
        });
        try {
            const results = await runDecisions(authorizedRows, async (row) => {
                    if (row.invoice) {
                        const decided = await decideInvoice(row.invoice, 'authorize', '');
                        return { ...decided, row, isFirma: false, fileId: null };
                    }
                    if (isFirmaAuthorizationRow(row)) {
                        try {
                            const consumeRes = await fetch('/api/integrations/orion/consume-auth', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    taskId: row.id,
                                    requestId: row.id_request_general,
                                    fileId: parseOrionFileIdFromAuthResolution(row.resolution),
                                }),
                            });
                            const consumeData = await consumeRes.json().catch(() => ({}));
                            // Solo éxito real de cierre (no basta success:true con closed:0).
                            if (consumeRes.ok && Number(consumeData.closed) > 0) {
                                return {
                                    ok: true as const,
                                    row,
                                    isFirma: true as const,
                                    fileId:
                                        consumeData.fileId ||
                                        parseOrionFileIdFromAuthResolution(row.resolution),
                                };
                            }
                        } catch (e) {
                            console.error('consume-auth falló, se intenta update-activities', e);
                        }
                    }

                    const updated = await updateActivityStatus(row.id, 2, null);
                    return {
                        ok: updated.ok,
                        error: updated.error,
                        row,
                        isFirma: isFirmaAuthorizationRow(row),
                        fileId: parseOrionFileIdFromAuthResolution(row.resolution),
                    };
            });

            const okResults = results.filter((r) => r.ok);
            const fail = results.length - okResults.length;
            const failMessage = results.find((r) => !r.ok)?.error;
            // The invoice may have been decided by someone else: read SAP again.
            const reloadInvoices = results.some((r) => !r.ok && r.row.invoice);

            setSelectedIds(new Set());
            setAuthorizeBlock(fail > 0 ? failMessage || `${fail} solicitud(es) no se pudieron autorizar` : null);
            if (fail > 0) {
                toast.error(failMessage || `${fail} solicitud(es) no se pudieron autorizar`);
            }

            const singleOk = okResults.length === 1 ? okResults[0] : null;
            // Solo FIRMA (Orion) navega a la solicitud para firmar.
            // TESORERIA y el resto de autorizaciones normales se quedan en este listado.
            const shouldOpenSignFlow =
                Boolean(singleOk?.ok) &&
                Boolean(singleOk?.isFirma) &&
                Boolean(singleOk?.row.id_request_general) &&
                isFirmaAuthorizationRow(singleOk!.row);

            const okIdsArr = okResults.map((r) => r.row.id);
            if (okIdsArr.length > 0) {
                triggerRowOutcome(okIdsArr, 'autorizado');
                setStats((prev) => ({
                    ...prev,
                    pendientes: Math.max(0, prev.pendientes - okIdsArr.length),
                    autorizadas: prev.autorizadas + okIdsArr.length,
                }));
            }
            if (reloadInvoices) void invoiceInbox.reload();

            if (shouldOpenSignFlow && singleOk) {
                setActionSubmitting(false);
                setActionHud({
                    phase: 'done',
                    tone: 'ok',
                    title: 'Autorización confirmada',
                    subtitle: 'Abriendo el documento para firmar…',
                    meta: `Solicitud #${singleOk.row.id_request_general}`,
                });
                void fetchActivities(userId, { silent: true });
                void fetchStats(userId);
                const navTimer = setTimeout(() => {
                    redirectToSignDocument({
                        requestId: singleOk.row.id_request_general!,
                        fileId: singleOk.fileId,
                    });
                }, 480);
                animTimersRef.current.push(navTimer);
                return;
            }

            // TESORERIA / normal (1 o N): autorizar y permanecer en /process/authorization.
            if (okResults.length > 0) {
                const meta =
                    okResults.length === 1
                        ? rowReference(okResults[0].row)
                        : `${okResults.length} solicitudes actualizadas`;
                showDoneHud(
                    'ok',
                    okResults.length > 1 ? 'Solicitudes autorizadas' : 'Solicitud autorizada',
                    fail > 0
                        ? `Se autorizaron ${okResults.length} y ${fail} no pudieron procesarse.`
                        : 'La autorización quedó registrada correctamente.',
                    meta
                );
            } else {
                setActionHud(null);
            }
            setActionSubmitting(false);
            setOpeningSignDocument(false);
            cancelScheduledSync();
            syncTimerRef.current = setTimeout(() => {
                syncTimerRef.current = null;
                void fetchActivities(userId, { silent: true });
                void fetchStats(userId);
            }, 680);
        } catch {
            setActionSubmitting(false);
            setOpeningSignDocument(false);
            setActionHud(null);
        }
    };

    const confirmReject = async () => {
        if (!rejectReason.trim()) {
            setRejectReasonError(true);
            return;
        }
        if (!userId) return;
        const ids = targetIds();
        if (ids.length === 0) return;

        const targetRows = requests.filter((r) => ids.includes(r.id));
        setRejectModalOpened(false);
        setActionSubmitting(true);
        setActionHud({
            phase: 'loading',
            tone: 'reject',
            title:
                ids.length > 1 ? `Rechazando ${ids.length} solicitudes…` : 'Rechazando solicitud…',
            subtitle: 'Registrando el motivo y notificando al solicitante.',
        });

        try {
            const reason = rejectReason.trim();
            const results = await runDecisions(targetRows, (row) =>
                row.invoice
                    ? decideInvoice(row.invoice, 'reject', reason)
                    : isDraftReviewRow(row)
                      ? returnDraftReview(row, reason)
                      : isReviewRow(row)
                        ? decideReview(row, 'return', reason)
                        : updateActivityStatus(row.id, 3, reason)
            );
            const ok = results.filter((r) => r.ok).length;
            const fail = results.length - ok;

            setSelectedIds(new Set());
            if (fail > 0) {
                const invoiceError = results.find((r, i) => !r.ok && targetRows[i].invoice)?.error;
                toast.error(invoiceError || `${fail} solicitud(es) no se pudieron rechazar`);
            }
            const rejectedIdsArr = targetRows.filter((_, i) => results[i]?.ok).map((r) => r.id);
            if (rejectedIdsArr.length > 0) {
                triggerRowOutcome(rejectedIdsArr, 'rechazado');
                setStats((prev) => ({
                    ...prev,
                    pendientes: Math.max(0, prev.pendientes - rejectedIdsArr.length),
                    rechazadas: prev.rechazadas + rejectedIdsArr.length,
                }));
                const firstRow = targetRows.find((r) => rejectedIdsArr.includes(r.id));
                const meta =
                    rejectedIdsArr.length === 1 && firstRow
                        ? rowReference(firstRow)
                        : `${rejectedIdsArr.length} solicitudes rechazadas`;
                showDoneHud(
                    'reject',
                    ok > 1 ? 'Solicitudes rechazadas' : 'Solicitud rechazada',
                    'El motivo fue enviado al solicitante.',
                    meta
                );
            } else {
                setActionHud(null);
            }
            if (results.some((r, i) => !r.ok && targetRows[i].invoice)) void invoiceInbox.reload();
            setActionSubmitting(false);
            cancelScheduledSync();
            syncTimerRef.current = setTimeout(() => {
                syncTimerRef.current = null;
                void fetchActivities(userId, { silent: true });
                void fetchStats(userId);
            }, 680);
        } catch {
            setActionSubmitting(false);
            setActionHud(null);
        }
    };

    const actionTargetIds = targetIds();
    const actionTargetRows = useMemo(
        () => requests.filter((r) => actionTargetIds.includes(r.id)),
        [requests, actionTarget, selectedIds]
    );
    const actionCount = actionTarget !== null ? 1 : selectedIds.size;
    // Una sola autorización de firma: al autorizar se firma el documento (2026-11-19).
    const authorizeSignsDocument =
        actionCount === 1 &&
        actionTargetRows.some((r) => isFirmaAuthorizationRow(r));

    const activeFiltersCount = useMemo(() => {
        let n = 0;
        if (filters.id.trim()) n += 1;
        if (filters.status && filters.status !== '0') n += 1;
        if (filters.company) n += 1;
        if (filters.type) n += 1;
        if (filters.date_from) n += 1;
        if (filters.date_to) n += 1;
        if (filters.kind) n += 1;
        if (searchQuery.trim()) n += 1;
        return n;
    }, [filters, searchQuery]);

    if (status === 'loading') {
        return (
        <RequestsPage>
            <div className='flex items-center justify-center' style={{ minHeight: '60vh' }}>
                <Group gap='sm'>
                    <Loader size='sm' />
                    <Text c='dimmed'>Cargando...</Text>
                </Group>
            </div>
        </RequestsPage>
        );
    }

    const renderRow = (item: (typeof indexedRequests)[number], index: number) => {
        const {
            req,
            isFirma,
            isReview,
            isDraftReview,
            docName,
            arrivedFormatted,
            resolvedFormatted,
        } = item;
        const isPending = req.status === 'pendiente';
        const isLinked = isFirma || isReview;
        const isSelected = selectedIds.has(req.id);
        const recent = recentOutcomes[req.id];
        const exiting = exitingRows[req.id];
        const rowAnimClass = exiting
            ? exiting === 'autorizado'
                ? styles.rowExitingOk
                : styles.rowExitingReject
            : recent
              ? recent === 'autorizado'
                  ? styles.rowFlashOk
                  : styles.rowFlashReject
              : '';
        return (
        <Table.Tr
            key={`auth-row-${req.id}-${req.id_request_general}-${index}`}
            className={`${styles.tableRow} ${isSelected ? styles.tableRowSelected : ''} ${rowAnimClass}`}
        >
            <Table.Td>
            <Checkbox
                checked={isSelected}
                onChange={() => toggleSelect(req.id)}
                disabled={!isPending}
                aria-label={`Seleccionar ${rowReference(req)}`}
            />
            </Table.Td>
            <Table.Td>
            {isLinked ? (
                <UnstyledButton
                    onClick={() => goToRelatedRequest(req)}
                    style={{ display: 'block' }}
                    aria-label={`Abrir solicitud ${req.id_request_general}`}
                >
                    <Group gap={6} wrap='nowrap'>
                        {isPending && isDraftReview ? <DraftTurnDot /> : null}
                        <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
                            #{req.id_request_general}
                        </Text>
                    </Group>
                </UnstyledButton>
            ) : (
                <Text size='sm' fw={700}>
                    #{req.id_request_general}
                </Text>
            )}
            {req.invoice ? (
                <Text size='10px' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                    Borrador SAP
                </Text>
            ) : null}
            </Table.Td>
            <Table.Td style={{ minWidth: 220, maxWidth: 340 }}>
            <Text size='sm' fw={500} lineClamp={2}>
                {req.subject}
            </Text>
            {req.invoice?.summary ? (
                <Text size='xs' c='dimmed' lineClamp={1} mt={4} title={req.invoice.summary}>
                    {req.invoice.summary}
                </Text>
            ) : null}
            {docName ? (
                <Group gap={4} wrap='nowrap' mt={4}>
                    <IconFileText size={13} className='text-gray-400' style={{ flexShrink: 0 }} />
                    <Text size='xs' c='violet' fw={600} lineClamp={1} title={docName}>
                        {docName}
                    </Text>
                </Group>
            ) : null}
            </Table.Td>
            <Table.Td style={{ maxWidth: 220 }}>
            <Group gap={4} wrap='nowrap'>
                <IconBuilding size={14} className='text-gray-400' style={{ flexShrink: 0 }} />
                <Text size='sm' lineClamp={1} title={req.company}>
                {req.company}
                </Text>
            </Group>
            <Group gap={4} wrap='nowrap' mt={4}>
                <IconUser size={14} className='text-gray-400' style={{ flexShrink: 0 }} />
                <Text size='xs' c='dimmed' lineClamp={1} title={req.requester}>
                {req.requester}
                </Text>
            </Group>
            </Table.Td>
            <Table.Td>
            <Group gap={6} wrap='wrap'>
                <Badge variant='light' color={isFirma ? 'violet' : 'indigo'} size='sm' radius='xl'>
                    {req.type_authorization}
                </Badge>
                {isFirma ? (
                    <Badge variant='outline' color='violet' size='xs' radius='xl'>
                        Firma
                    </Badge>
                ) : isReview ? (
                    <Badge variant='outline' color='grape' size='xs' radius='xl'>
                        {isDraftReview ? 'Validación · Word' : 'Validación'}
                    </Badge>
                ) : null}
            </Group>
            </Table.Td>
            <Table.Td>
            <Group gap={4} wrap='nowrap' align='flex-start'>
                <IconCalendarEvent size={14} className='text-gray-400' style={{ marginTop: 3 }} />
                <div>
                  <Text size='xs' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                    {arrivedFormatted}
                  </Text>
                  {resolvedDateLabel(req.status) && resolvedFormatted ? (
                    <Text size='10px' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                      {resolvedDateLabel(req.status)}: {resolvedFormatted}
                    </Text>
                  ) : null}
                </div>
            </Group>
            </Table.Td>
            <Table.Td style={{ whiteSpace: 'nowrap' }}>
                <StatusPill status={req.status} pop={Boolean(recent || exiting)} />
            </Table.Td>
            <Table.Td
              className={styles.stickyActions}
              onMouseEnter={() => prefetchAcciones(req)}
              onFocusCapture={() => prefetchAcciones(req)}
            >
            <Group gap={6} wrap='nowrap'>
                {isLinked ? (
                <Tooltip label={relatedLinkLabel(req)} withArrow>
                <button
                    type='button'
                    className={`${styles.actionBtn} ${styles.actionBtnView}`}
                    onClick={() => goToRelatedRequest(req)}
                    aria-label={relatedLinkLabel(req)}
                >
                    <IconEye size={16} />
                </button>
                </Tooltip>
                ) : null}
                <Tooltip label='Ver detalle' withArrow>
                <button
                    type='button'
                    className={`${styles.actionBtn} ${styles.actionBtnDetail}`}
                    onClick={() => openDetailModal(req)}
                    aria-label='Ver detalle'
                >
                    <IconNotes size={16} />
                </button>
                </Tooltip>
                {isPending && (
                <>
                    <Tooltip label='Autorizar' withArrow>
                    <button
                        type='button'
                        className={`${styles.actionBtn} ${styles.actionBtnApprove}`}
                        onClick={() => openAuthorizeModal(req.id)}
                        aria-label='Autorizar'
                    >
                        <IconThumbUp size={16} />
                    </button>
                    </Tooltip>
                    <Tooltip label='Rechazar' withArrow>
                    <button
                        type='button'
                        className={`${styles.actionBtn} ${styles.actionBtnReject}`}
                        onClick={() => openRejectModal(req.id)}
                        aria-label='Rechazar'
                    >
                        <IconThumbDown size={16} />
                    </button>
                    </Tooltip>
                </>
                )}
            </Group>
            </Table.Td>
        </Table.Tr>
        );
    };

    const renderCard = (item: (typeof indexedRequests)[number], index: number) => {
        const {
            req,
            isFirma,
            isReview,
            isDraftReview,
            docName,
            arrivedFormatted,
            resolvedFormatted,
        } = item;
        const isPending = req.status === 'pendiente';
        const isLinked = isFirma || isReview;
        const isSelected = selectedIds.has(req.id);
        const recent = recentOutcomes[req.id];
        const exiting = exitingRows[req.id];
        const cardAnimClass = exiting
            ? exiting === 'autorizado'
                ? styles.rowExitingOk
                : styles.rowExitingReject
            : recent
              ? recent === 'autorizado'
                  ? styles.rowFlashOk
                  : styles.rowFlashReject
              : '';
        return (
        <div
            key={`auth-card-${req.id}-${req.id_request_general}-${index}`}
            className={`${styles.mobileCard} ${isSelected ? styles.mobileCardSelected : ''} ${cardAnimClass}`}
        >
            <Stack gap='xs'>
            <Group justify='space-between' wrap='nowrap'>
                <Group gap='xs' wrap='nowrap'>
                <Checkbox
                    checked={isSelected}
                    onChange={() => toggleSelect(req.id)}
                    disabled={!isPending}
                    aria-label={`Seleccionar ${rowReference(req)}`}
                />
                {isLinked ? (
                <UnstyledButton onClick={() => goToRelatedRequest(req)}>
                <Group gap={6} wrap='nowrap'>
                    {isPending && isDraftReview ? <DraftTurnDot /> : null}
                    <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
                        #{req.id_request_general}
                    </Text>
                </Group>
                </UnstyledButton>
                ) : (
                <Text size='sm' fw={700}>
                    #{req.id_request_general}
                    {req.invoice ? ' · Borrador SAP' : ''}
                </Text>
                )}
                </Group>
                <StatusPill status={req.status} pop={Boolean(recent || exiting)} />
            </Group>

            <Text size='sm' fw={600} lineClamp={2}>
                {req.subject}
            </Text>

            {req.invoice?.summary ? (
                <Text size='sm' c='dimmed'>{req.invoice.summary}</Text>
            ) : null}

            {docName ? (
                <Group gap={6} wrap='nowrap'>
                    <IconFileText size={14} className='text-gray-400' style={{ flexShrink: 0 }} />
                    <Text size='sm' c='violet' fw={600} lineClamp={2} title={docName}>
                        {docName}
                    </Text>
                </Group>
            ) : null}

            <Group gap={6} wrap='nowrap'>
                <IconBuilding size={14} className='text-gray-400' />
                <Text size='sm' lineClamp={1} title={req.company} style={{ minWidth: 0 }}>{req.company}</Text>
                <Badge
                    variant='light'
                    color={isFirma ? 'violet' : 'indigo'}
                    size='xs'
                    radius='xl'
                    ml='auto'
                >
                {req.type_authorization}
                </Badge>
            </Group>

            <Group gap={6} wrap='nowrap'>
                <IconUser size={14} className='text-gray-400' />
                <Text size='sm' c='dimmed'>{req.requester}</Text>
            </Group>

            <Group gap={6} wrap='nowrap'>
                <IconCalendarEvent size={14} className='text-gray-400' />
                <Text size='xs' c='dimmed'>
                {arrivedFormatted}
                {resolvedDateLabel(req.status) && resolvedFormatted
                  ? ` · ${resolvedDateLabel(req.status)}: ${resolvedFormatted}`
                  : ''}
                </Text>
            </Group>

            {isLinked ? (
            <Button
                size='xs'
                variant='light'
                color='blue'
                radius='xl'
                mt='xs'
                fullWidth
                leftSection={<IconEye size={14} />}
                onClick={() => goToRelatedRequest(req)}
            >
                {relatedLinkLabel(req)}
            </Button>
            ) : null}

            <Button
                size='xs'
                variant='subtle'
                color='gray'
                radius='xl'
                fullWidth
                leftSection={<IconNotes size={14} />}
                onMouseEnter={() => prefetchAcciones(req)}
                onFocus={() => prefetchAcciones(req)}
                onClick={() => openDetailModal(req)}
            >
                Ver detalle
            </Button>
            {isPending && (
                <Group grow mt='xs'>
                <Button
                    size='xs'
                    color='green'
                    variant='light'
                    radius='xl'
                    leftSection={<IconThumbUp size={14} />}
                    onClick={() => openAuthorizeModal(req.id)}
                >
                    Autorizar
                </Button>
                <Button
                    size='xs'
                    color='red'
                    variant='light'
                    radius='xl'
                    leftSection={<IconThumbDown size={14} />}
                    onClick={() => openRejectModal(req.id)}
                >
                    Rechazar
                </Button>
                </Group>
            )}
            </Stack>
        </div>
        );
    };

    return (
        <RequestsPage>
            {/* Encabezado estilo SynerLink (iOS / macOS) */}
            <header className={ps.header}>
                <div style={{ minWidth: 0 }}>
                    <nav className={requestListStyles.crumbs} aria-label='Ruta'>
                        <span className={requestListStyles.crumbs}>
                            <Link href='/process'>Procesos</Link>
                        </span>
                        <span className={requestListStyles.crumbs}>
                            <IconChevronRight size={14} aria-hidden />
                            <span>Autorizaciones</span>
                        </span>
                    </nav>
                    <div className={requestListStyles.titleRow} style={{ marginTop: 10 }}>
                        <span className={styles.headerIcon} aria-hidden>
                            <IconShieldCheck size={24} stroke={2} />
                        </span>
                        <h1 className={ps.largeTitle} style={{ margin: 0 }}>
                            Autorizaciones
                        </h1>
                    </div>
                    <p className={requestListStyles.subtitle}>
                        Autoriza o rechaza solicitudes de forma individual o masiva
                    </p>
                </div>

                <div className={ps.headerControls}>
                    <button
                        type='button'
                        className={styles.refreshBtn}
                        disabled={loading || !userId}
                        onClick={() => {
                            if (!userId) return;
                            void fetchActivities(userId);
                            void fetchStats(userId);
                            void invoiceInbox.reload();
                        }}
                        aria-label='Actualizar listado de autorizaciones'
                    >
                        <IconRefresh size={15} className={loading ? styles.refreshSpin : undefined} />
                        <span>Actualizar</span>
                    </button>
                </div>
            </header>

            {/* Kind switch: signature (legal, Orion) or other areas. The tiles below count within it. */}
            <SegmentedControl
                className={styles.kindSwitch}
                radius='xl'
                value={kindFilter}
                onChange={(value) => handleFilterChange('kind', isAuthorizationKind(value) ? value : '')}
                aria-label='Tipo de autorización'
                data-testid='authorization-kind-switch'
                data={[
                    { value: '', label: `Todas (${kindCounts['']})` },
                    { value: 'signature', label: `Firmas · Jurídico (${kindCounts.signature})` },
                    { value: 'other', label: `Otras áreas (${kindCounts.other})` },
                ]}
            />

            {/* Interactive tiles that filter the list */}
            <div className={requestListStyles.statGrid}>
                <div className={styles.statWrap}>
                    <StatFilterTile
                        icon={<IconListDetails size={20} />}
                        label='Total'
                        value={displayStats.total}
                        tone='info'
                        active={filters.status === '0'}
                        onClick={() => applyStatusFilter('0')}
                        ariaLabel='Mostrar todas las autorizaciones'
                    />
                </div>
                <div
                    className={`${styles.statWrap} ${
                        statPulse === 'ok'
                            ? styles.statPulseOk
                            : statPulse === 'reject'
                              ? styles.statPulseCritical
                              : ''
                    }`}
                >
                    <StatFilterTile
                        icon={<IconProgress size={20} />}
                        label='Pendientes'
                        value={displayStats.pendientes}
                        tone='warning'
                        active={filters.status === '4'}
                        onClick={() => applyStatusFilter('4')}
                        ariaLabel='Mostrar pendientes'
                    />
                </div>
                <div
                    className={`${styles.statWrap} ${statPulse === 'ok' ? styles.statPulseOk : ''}`}
                >
                    <StatFilterTile
                        icon={<IconCheck size={20} />}
                        label='Autorizadas'
                        value={displayStats.autorizadas}
                        tone='ok'
                        active={filters.status === '2'}
                        onClick={() => applyStatusFilter('2')}
                        ariaLabel='Mostrar autorizadas'
                    />
                </div>
                <div
                    className={`${styles.statWrap} ${
                        statPulse === 'reject' ? styles.statPulseCritical : ''
                    }`}
                >
                    <StatFilterTile
                        icon={<IconX size={20} />}
                        label='Rechazadas'
                        value={displayStats.rechazadas}
                        tone='critical'
                        active={filters.status === '3'}
                        onClick={() => applyStatusFilter('3')}
                        ariaLabel='Mostrar rechazadas'
                    />
                </div>
            </div>

            {authorizeBlock && (
            <Alert
                icon={<IconAlertCircle size={20} />}
                title='No se pudo autorizar'
                color='red'
                radius='lg'
                mt='lg'
                withCloseButton
                onClose={() => setAuthorizeBlock(null)}
            >
                {authorizeBlock}
            </Alert>
            )}

            {error && (
            <Alert
                icon={<IconAlertCircle size={20} />}
                title='Error'
                color='red'
                radius='lg'
                mt='lg'
            >
                {error}
            </Alert>
            )}

            {(invoiceInbox.error || invoiceInbox.failedCompanies.length > 0) && (
            <Alert
                icon={<IconAlertCircle size={20} />}
                title='Faltan facturas por mostrar'
                color='yellow'
                radius='lg'
                mt='lg'
            >
                {invoiceInbox.error ||
                    `No se pudo consultar SAP de: ${invoiceInbox.failedCompanies
                        .map((f) => `${f.company} (${f.error})`)
                        .join(' · ')}. Se muestran las demás empresas.`}
            </Alert>
            )}

            {/* Collapsible live filters (same behavior as the request lists) */}
            <FilterPanel
                expanded={filtersExpanded}
                onToggle={() => setFiltersExpanded((prev) => !prev)}
                icon={
                    <>
                        <IconFilter size={18} />
                        {activeFiltersCount > 0 ? (
                            <span className={styles.filterBadge}>{activeFiltersCount}</span>
                        ) : null}
                    </>
                }
            >
                {activeFiltersCount > 0 && !filtersExpanded ? (
                    <Text size='sm' c='dimmed' mt={6}>
                        {activeFiltersCount} filtro{activeFiltersCount === 1 ? '' : 's'} activo
                        {activeFiltersCount === 1 ? '' : 's'}
                    </Text>
                ) : null}
                <Collapse in={filtersExpanded}>
                    <Box mt='md'>
                    <Grid>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <TextInput
                            label='ID Solicitud'
                            placeholder='Ej: 10089'
                            type='text'
                            radius='md'
                            value={filters.id}
                            onChange={(e) => handleFilterChange('id', e.target.value)}
                            leftSection={<IconFilter size={16} />}
                        />
                        </Grid.Col>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <Select
                            label='Estado'
                            placeholder='Todos los estados'
                            radius='md'
                            clearable
                            data={STATUS_OPTIONS}
                            value={filters.status || '0'}
                            onChange={(value) => handleFilterChange('status', value || '0')}
                        />
                        </Grid.Col>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <Select
                            label='Empresa'
                            placeholder='Todas las empresas'
                            radius='md'
                            clearable
                            searchable
                            data={companyOptions}
                            value={filters.company || null}
                            onChange={(value) => handleFilterChange('company', value || '')}
                            leftSection={<IconBuilding size={16} />}
                        />
                        </Grid.Col>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <Select
                            label='Tipo de autorización'
                            placeholder='Todos los tipos'
                            radius='md'
                            clearable
                            searchable
                            data={typeOptions}
                            value={filters.type || null}
                            onChange={(value) => handleFilterChange('type', value || '')}
                            leftSection={<IconShieldCheck size={16} />}
                        />
                        </Grid.Col>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <TextInput
                            label='Fecha Desde'
                            type='date'
                            radius='md'
                            value={filters.date_from}
                            onChange={(e) => handleFilterChange('date_from', e.target.value)}
                            leftSection={<IconCalendarEvent size={16} />}
                        />
                        </Grid.Col>
                        <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                        <TextInput
                            label='Fecha Hasta'
                            type='date'
                            radius='md'
                            value={filters.date_to}
                            onChange={(e) => handleFilterChange('date_to', e.target.value)}
                            leftSection={<IconCalendarEvent size={16} />}
                        />
                        </Grid.Col>
                    </Grid>

                    {activeFiltersCount > 0 && (
                        <Group justify='flex-end' mt='md'>
                            <Button
                                variant='default'
                                radius='xl'
                                leftSection={<IconX size={15} />}
                                onClick={clearFilters}
                            >
                            Limpiar filtros
                            </Button>
                        </Group>
                    )}
                    </Box>
                </Collapse>
            </FilterPanel>

            {/* Tarjeta principal del listado */}
            <section className={styles.tableCard} aria-label='Listado de solicitudes por autorizar'>
                <LoadingOverlay
                    visible={loading && requests.length > 0}
                    zIndex={20}
                    overlayProps={{ blur: 2, radius: 22 }}
                />

                <div className={styles.tableHeader}>
                    <div className={styles.tableTitleGroup}>
                        <IconShieldCheck size={20} style={{ color: 'var(--pn-info)' }} />
                        <h2 className={ps.cardTitle} style={{ margin: 0 }}>
                            Solicitudes por autorizar
                        </h2>
                        <span className={styles.countPill}>{filteredIndexed.length}</span>
                        {invoiceInbox.loading ? (
                            <Tooltip label='Consultando facturas en SAP' withArrow>
                                <Loader size={14} aria-label='Consultando facturas en SAP' />
                            </Tooltip>
                        ) : null}
                    </div>
                    {!useCardLayout && selectableRequests.length > 0 && (
                    <Checkbox
                        label='Seleccionar todo'
                        checked={allSelectableSelected}
                        indeterminate={someSelectableSelected && !allSelectableSelected}
                        onChange={toggleSelectAll}
                    />
                    )}
                </div>

                <Box px='lg' pt='md' pb='sm'>
                    <IosSearchField
                        value={searchQuery}
                        onChange={(val) => {
                            setSearchQuery(val);
                            setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
                        }}
                        placeholder='Buscar por ID, asunto, documento, empresa, tipo o solicitante'
                        ariaLabel='Buscar autorizaciones'
                        meta={
                            searchQuery.trim()
                                ? `${filteredIndexed.length} de ${requests.length} resultado${filteredIndexed.length === 1 ? '' : 's'}`
                                : 'Filtra al instante mientras escribes; no importan tildes ni mayúsculas'
                        }
                    />
                </Box>

                {loading && filteredIndexed.length === 0 ? (
                    <Box p='lg'>
                        <Stack gap='sm'>
                            <Skeleton height={44} radius='md' />
                            <Skeleton height={44} radius='md' />
                            <Skeleton height={44} radius='md' />
                            <Skeleton height={44} radius='md' />
                        </Stack>
                    </Box>
                ) : filteredIndexed.length === 0 ? (
                    <div className={styles.emptyState}>
                        <div className={styles.emptyIconWrap}>
                            <IconShieldCheck size={30} />
                        </div>
                        <Text size='md' fw={600}>
                            No se encontraron solicitudes
                        </Text>
                        <Text size='sm' c='dimmed'>
                            No hay solicitudes que coincidan con los filtros seleccionados
                        </Text>
                        {activeFiltersCount > 0 ? (
                            <Button
                                size='xs'
                                variant='light'
                                radius='xl'
                                mt='xs'
                                onClick={clearFilters}
                            >
                                Limpiar filtros
                            </Button>
                        ) : null}
                    </div>
                ) : useCardLayout ? (
                    <Box p='md'>
                        <Stack gap='sm'>
                        {selectableRequests.length > 0 && (
                            <Checkbox
                            label='Seleccionar todo'
                            checked={allSelectableSelected}
                            indeterminate={someSelectableSelected && !allSelectableSelected}
                            onChange={toggleSelectAll}
                            />
                        )}
                        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
                            {pagedIndexed.map((item, index) => renderCard(item, index))}
                        </SimpleGrid>
                        </Stack>
                    </Box>
                ) : (
                    <div className='overflow-x-auto'>
                    <Table verticalSpacing='sm' horizontalSpacing='md'>
                        <Table.Thead>
                        <Table.Tr>
                            <Table.Th w={44}>
                            <Checkbox
                                checked={allSelectableSelected}
                                indeterminate={someSelectableSelected && !allSelectableSelected}
                                onChange={toggleSelectAll}
                                disabled={selectableRequests.length === 0}
                                aria-label='Seleccionar todo'
                            />
                            </Table.Th>
                            <Table.Th>ID</Table.Th>
                            <Table.Th>Asunto</Table.Th>
                            <Table.Th>Empresa / Solicitante</Table.Th>
                            <Table.Th>Tipo de autorización</Table.Th>
                            <Table.Th>Fecha</Table.Th>
                            <Table.Th>Estado</Table.Th>
                            <Table.Th className={styles.stickyActions}>Acciones</Table.Th>
                        </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {pagedIndexed.map((item, index) => renderRow(item, index))}
                        </Table.Tbody>
                    </Table>
                    </div>
                )}

                {totalPages > 1 && (
                    <Group
                        justify='space-between'
                        align='center'
                        px='lg'
                        py='md'
                        style={{ borderTop: '1px solid var(--pn-hairline)' }}
                    >
                        <Text size='xs' c='dimmed'>
                            Mostrando {(safePage - 1) * PAGE_SIZE + 1}–
                            {Math.min(safePage * PAGE_SIZE, filteredIndexed.length)} de{' '}
                            {filteredIndexed.length}
                        </Text>
                        <Pagination
                            total={totalPages}
                            value={safePage}
                            onChange={(next) => {
                                setPage(next);
                                // Rows marked on another page do not stay hidden behind the action bar.
                                setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
                            }}
                            size='sm'
                            radius='xl'
                        />
                    </Group>
                )}
            </section>

            {invoiceInbox.unassigned.length > 0 && (
                <Text size='xs' c='dimmed' mt='sm'>
                    Facturas sin departamento (no llegan a ninguna bandeja):{' '}
                    {invoiceInbox.unassigned
                        .map(
                            (u) =>
                                `${u.company}: ${u.drafts
                                    .map((d) => `#${d.docEntry}${d.sendDep ? ` (U_SEND_Dep ${d.sendDep})` : ''}`)
                                    .join(', ')}`
                        )
                        .join(' · ')}
                </Text>
            )}

            {/* Dock flotante estilo macOS / iOS para acciones masivas */}
            {selectedIds.size > 0 && (
                <div className={styles.bulkDockWrap} role='region' aria-label='Acciones masivas'>
                    <div className={styles.bulkDock}>
                        <Group gap='xs' wrap='nowrap'>
                            <span className={styles.bulkCountBadge}>{selectedIds.size}</span>
                            <Text size='sm' fw={600}>
                                {selectedIds.size === 1 ? 'seleccionada' : 'seleccionadas'}
                            </Text>
                            <Button
                                size='xs'
                                variant='subtle'
                                color='gray'
                                radius='xl'
                                onClick={() => setSelectedIds(new Set())}
                            >
                                Limpiar
                            </Button>
                        </Group>
                        <Group gap='xs' grow={Boolean(isMobile)}>
                            <Button
                                size='sm'
                                color='green'
                                radius='xl'
                                leftSection={<IconCheck size={16} />}
                                onClick={() => openAuthorizeModal(null)}
                            >
                                Autorizar
                            </Button>
                            <Button
                                size='sm'
                                color='red'
                                variant='light'
                                radius='xl'
                                leftSection={<IconX size={16} />}
                                onClick={() => openRejectModal(null)}
                            >
                                Rechazar
                            </Button>
                        </Group>
                    </div>
                </div>
            )}

            {/* Approval modal */}
            <Modal
                opened={authorizeModalOpened}
                onClose={() => setAuthorizeModalOpened(false)}
                title='Confirmar autorización'
                radius='lg'
                centered
            >
                <Stack gap='md'>
                <Group gap='sm' wrap='nowrap'>
                    <ThemeIcon variant='light' color='green' size={44} radius='xl'>
                    <IconThumbUp size={22} />
                    </ThemeIcon>
                    <div>
                        <Text fw={600} size='md'>
                            ¿Deseas autorizar{' '}
                            {actionCount === 1
                                ? 'esta solicitud'
                                : `${actionCount} solicitudes`}
                            ?
                        </Text>
                        <Text size='xs' c='dimmed'>
                            La decisión quedará registrada de inmediato en el historial.
                        </Text>
                    </div>
                </Group>

                {actionTargetRows.length > 0 && (
                    <div className={styles.modalPreviewList}>
                        {actionTargetRows.slice(0, 5).map((r) => (
                            <div key={r.id} className={styles.modalPreviewItem}>
                                <Text size='xs' fw={700} c='blue' style={{ flexShrink: 0 }}>
                                    #{r.id_request_general}
                                </Text>
                                <Text size='xs' lineClamp={1} style={{ minWidth: 0 }}>
                                    {r.subject}
                                </Text>
                                <Text size='xs' c='dimmed' ml='auto' style={{ flexShrink: 0 }}>
                                    {r.company}
                                </Text>
                            </div>
                        ))}
                        {actionTargetRows.length > 5 && (
                            <Text size='xs' c='dimmed' ta='center'>
                                y {actionTargetRows.length - 5} solicitud(es) más…
                            </Text>
                        )}
                    </div>
                )}

                {authorizeSignsDocument && (
                    <Alert color='violet' variant='light' radius='md' icon={<IconFileText size={16} />}>
                        <Text size='xs'>
                            Al autorizar se firma el documento con su firma y sus datos del sello
                            (Mi perfil → Mi firma). Si le falta alguno (cédula, cargo) o el documento
                            exige huella, se le pedirá antes de firmar.
                        </Text>
                    </Alert>
                )}

                <Group justify='flex-end' mt='xs'>
                    <Button
                        variant='default'
                        radius='xl'
                        onClick={() => setAuthorizeModalOpened(false)}
                        disabled={actionSubmitting || Boolean(openingSignDocument)}
                    >
                    Cancelar
                    </Button>
                    <Button
                        color='green'
                        radius='xl'
                        leftSection={<IconCheck size={16} />}
                        onClick={() => void confirmAuthorize()}
                        loading={actionSubmitting || Boolean(openingSignDocument)}
                    >
                    {authorizeSignsDocument ? 'Autorizar y firmar' : 'Autorizar'}
                    </Button>
                </Group>
                </Stack>
            </Modal>

            {/* Rejection modal (required reason and quick chips) */}
            <Modal
                opened={rejectModalOpened}
                onClose={() => setRejectModalOpened(false)}
                title={`Rechazar ${actionCount} solicitud${actionCount !== 1 ? 'es' : ''}`}
                radius='lg'
                centered
            >
                <Stack gap='md'>
                <Group gap='sm' wrap='nowrap'>
                    <ThemeIcon variant='light' color='red' size={44} radius='xl'>
                        <IconThumbDown size={22} />
                    </ThemeIcon>
                    <Text size='sm' c='dimmed'>
                        Indica el motivo del rechazo. Esta información será visible para el solicitante.
                    </Text>
                </Group>

                {actionTargetRows.length > 0 && (
                    <div className={styles.modalPreviewList}>
                        {actionTargetRows.slice(0, 4).map((r) => (
                            <div key={r.id} className={styles.modalPreviewItem}>
                                <Text size='xs' fw={700} c='red' style={{ flexShrink: 0 }}>
                                    #{r.id_request_general}
                                </Text>
                                <Text size='xs' lineClamp={1} style={{ minWidth: 0 }}>
                                    {r.subject}
                                </Text>
                            </div>
                        ))}
                        {actionTargetRows.length > 4 && (
                            <Text size='xs' c='dimmed' ta='center'>
                                y {actionTargetRows.length - 4} solicitud(es) más…
                            </Text>
                        )}
                    </div>
                )}

                <div>
                    <Text size='xs' fw={600} c='dimmed' mb={6}>
                        Motivos frecuentes
                    </Text>
                    <div className={styles.reasonChipRow}>
                        {QUICK_REJECT_REASONS.map((chip) => (
                            <button
                                key={chip}
                                type='button'
                                className={styles.reasonChip}
                                onClick={() => {
                                    setRejectReason((prev) =>
                                        prev.trim() ? `${prev.trim()}. ${chip}` : chip
                                    );
                                    if (rejectReasonError) setRejectReasonError(false);
                                }}
                            >
                                + {chip}
                            </button>
                        ))}
                    </div>
                </div>

                <Textarea
                    label='Motivo del rechazo'
                    placeholder='Escribe el motivo...'
                    radius='md'
                    required
                    minRows={3}
                    autosize
                    maxLength={actionTargetRows.some((r) => r.invoice) ? INVOICE_TRACE_MAX : undefined}
                    value={rejectReason}
                    error={rejectReasonError ? 'El motivo es obligatorio' : undefined}
                    onChange={(e) => {
                    setRejectReason(e.currentTarget.value);
                    if (rejectReasonError) setRejectReasonError(false);
                    }}
                />
                <Group justify='flex-end'>
                    <Button variant='default' radius='xl' onClick={() => setRejectModalOpened(false)}>
                    Cancelar
                    </Button>
                    <Button
                        color='red'
                        radius='xl'
                        leftSection={<IconX size={16} />}
                        onClick={confirmReject}
                        loading={actionSubmitting}
                    >
                    Rechazar
                    </Button>
                </Group>
                </Stack>
            </Modal>

            {/* HUD cristalino animado tras acciones */}
            <ActionFeedbackHud hud={actionHud} onDismiss={dismissHud} />

            {/* Detail modal (read only) */}
            <AuthorizationDetailModal
                opened={detailModalOpened}
                onClose={() => setDetailModalOpened(false)}
                request={detailRequest}
            />
            <InvoiceAuthorizationModal
                target={invoiceTarget}
                onClose={() => setInvoiceTarget(null)}
                onDecided={(target, outcome) => {
                    setInvoiceTarget(null);
                    setSelectedIds(new Set());
                    triggerRowOutcome([invoiceRowId(target)], outcome);
                }}
            />
        </RequestsPage>
    );
    }

    export default function AuthorizationPage() {
    return (
        <Suspense
        fallback={
            <div className='min-h-screen flex items-center justify-center'>
            <Loader size='lg' />
            </div>
        }
        >
        <AuthorizationBoard />
        </Suspense>
    );
}
