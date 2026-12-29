'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
// Solo tipos: la librería (~900 KB) se descarga al exportar/importar, no al abrir la pantalla.
import type ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import Link from 'next/link';
import {
  Title,
  Paper,
  Stack,
  Alert,
  Breadcrumbs,
  Anchor,
  TextInput,
  Select,
  Button,
  Group,
  Modal,
  Textarea,
  Grid,
  Card,
  Text,
  Divider,
  LoadingOverlay,
  ActionIcon,
  Tooltip,
  Collapse,
  Box,
  Flex,
} from '@mantine/core';
import { ReportsChart } from '../../../../../components/help-desk/ReportsChart';
import { HelpDeskDashboardLinkButton } from '../../../../../components/help-desk/HelpDeskDashboardLinkButton';
import { HelpDeskCasesTable } from '../../../../../components/help-desk/HelpDeskCasesTable';
import {
  HelpDeskTicketsFilters,
} from '../../../../../components/help-desk/HelpDeskTicketsFilters';
import { useHelpDeskAccess } from '../../../../../components/help-desk/hooks/useHelpDeskAccess';
import { getRequesterPanelUrl } from '../../../../../lib/help-desk/subprocessRoles';
import {
  DEFAULT_TICKETS_BOARD_FILTERS,
  loadTicketsBoardState,
  saveTicketsBoardState,
  type TicketsBoardFilters,
} from '../../../../../lib/help-desk/ticketsBoardStorage';
import type { HelpDeskCaseListItem } from '../../../../../lib/help-desk/types';
import { normalizeCaseListItem } from '../../../../../lib/help-desk/contactEmail';
import {
  isTechnicianUnassignedDisplay,
  TECHNICIAN_UNASSIGNED_VALUE,
} from '../../../../../lib/help-desk/requesterSql';
import {
  IconAlertCircle,
  IconChevronRight,
  IconPlus,
  IconFilter,
  IconX,
  IconCheck,
  IconRefresh,
  IconTicket,
  IconCalendarEvent,
  IconUser,
  IconFlag,
  IconClock,
  IconBuilding,
  IconDownload,
} from '@tabler/icons-react';
import { WRAP_LABEL } from '@/lib/phone-bar-button';

type Ticket = HelpDeskCaseListItem;

interface CompanyData {
  id_company: number;
  company: string;
}

interface ConsultResponse {
  companies: CompanyData[];
}

/** Cases drawn per page: drawing every case at once made the filters slow. */
const TICKETS_PAGE_SIZE = 50;

function TicketsBoard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const subprocessId = searchParams.get('subprocess_id');
  const { isOperator, isRequester, loading: loadingHelpDeskAccess } = useHelpDeskAccess();

  useEffect(() => {
    if (status === 'loading' || loadingHelpDeskAccess) return;
    if (!session) {
      router.push('/login');
      return;
    }
    if (!isOperator) {
      if (isRequester) {
        router.replace(getRequesterPanelUrl());
      } else {
        router.replace('/process');
      }
    }
  }, [session, status, router, isOperator, isRequester, loadingHelpDeskAccess]);

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [companies, setCompany] = useState<{ value: string; label: string }[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [tableRefreshing, setTableRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const hasLoadedOnce = useRef(false);
  const [filters, setFilters] = useState<TicketsBoardFilters>(DEFAULT_TICKETS_BOARD_FILTERS);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [boardHydrated, setBoardHydrated] = useState(false);
  const scrollRestoredRef = useRef(false);
  const initialDataLoadedRef = useRef(false);
  const skipFilterFetchRef = useRef(true);
  const previousPathRef = useRef<string | null>(null);
  const filtersRef = useRef(filters);
  const searchRef = useRef(debouncedSearch);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  useEffect(() => {
    searchRef.current = debouncedSearch;
  }, [debouncedSearch]);
  const [modalOpened, setModalOpened] = useState(false);
  const [formData, setFormData] = useState({
    requestType: '',
    priority: '',
    technician: '',
    category: '',
    site: '',
    asunto: '',
    subcategory: '',
    department: '',
    activity: '',
    description: '',
    company: '',
  });
  const [createLoading, setCreateLoading] = useState(false);

  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const [subcategories, setSubcategories] = useState<{ value: string; label: string }[]>([]);
  const [activities, setActivities] = useState<{ value: string; label: string }[]>([]);
  const [technicals, setTechnicals] = useState<{ value: string; label: string }[]>([]);
  const [departments, setDepartments] = useState<{ value: string; label: string }[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [loadingTechnicals, setLoadingTechnicals] = useState(false);
  const [technicalsError, setTechnicalsError] = useState<string | null>(null);
  const [idUser, setIdUser] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const saved = loadTicketsBoardState();
    if (saved) {
      setFilters(saved.filters);
      if (saved.tickets?.length) {
        setTickets(saved.tickets);
        setInitialLoading(false);
        hasLoadedOnce.current = true;
      }
    }
    setBoardHydrated(true);
  }, []);

  useEffect(() => {
    if (!boardHydrated || status === 'loading' || loadingHelpDeskAccess) return;
    if (!session) {
      router.push('/login');
      return;
    }
    if (!isOperator) return;
    if (initialDataLoadedRef.current) return;

    initialDataLoadedRef.current = true;

    fetchOptions();
    fetchFormData();
    fetchSubprocessUsers();

    const saved = loadTicketsBoardState();
    if (saved?.tickets?.length) {
      void fetchTickets({ silent: true });
    } else {
      void fetchTickets();
    }
  }, [boardHydrated, session, status, isOperator, loadingHelpDeskAccess]);

  useEffect(() => {
    if (!boardHydrated) return;

    // No mezclar filtros nuevos con tickets viejos en sesión (causaba ver
    // técnicos asignados con el filtro "Sin asignar" aún activo).
    saveTicketsBoardState({
      filters,
      filtersExpanded,
      scrollY: window.scrollY,
    });
  }, [boardHydrated, filters, filtersExpanded]);

  // Los casos solo se guardan cuando cambian (no al abrir/cerrar filtros): serializar el
  // listado completo bloqueaba la pantalla.
  const filtersExpandedRef = useRef(filtersExpanded);
  useEffect(() => {
    filtersExpandedRef.current = filtersExpanded;
  }, [filtersExpanded]);

  useEffect(() => {
    if (!boardHydrated) return;
    saveTicketsBoardState({
      filters: filtersRef.current,
      filtersExpanded: filtersExpandedRef.current,
      scrollY: window.scrollY,
      tickets,
    });
  }, [boardHydrated, tickets]);

  useEffect(() => {
    if (!boardHydrated) return;

    // Solo la posición (sin casos) y cuando el scroll se detiene, no en cada evento.
    let timer: number | undefined;
    const persistScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        saveTicketsBoardState({
          filters: filtersRef.current,
          filtersExpanded: filtersExpandedRef.current,
          scrollY: window.scrollY,
        });
      }, 250);
    };

    window.addEventListener('scroll', persistScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', persistScroll);
    };
  }, [boardHydrated]);

  useEffect(() => {
    if (!boardHydrated || initialLoading || scrollRestoredRef.current) return;

    const saved = loadTicketsBoardState();
    if (saved?.scrollY && saved.scrollY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: saved.scrollY, behavior: 'auto' });
      });
    }
    scrollRestoredRef.current = true;
  }, [boardHydrated, initialLoading]);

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

  const fetchOptions = async () => {
    try {
      setLoadingOptions(true);
      const [categoriesRes, departmentsRes] = await Promise.all([
        fetch('/api/help-desk/categories'),
        fetch('/api/help-desk/departments'),
      ]);

      if (categoriesRes.ok) {
        const categoriesData: { id_category: number; category: string }[] =
          await categoriesRes.json();
        setCategories(
          categoriesData.map((cat) => ({ value: cat.id_category.toString(), label: cat.category }))
        );
      }

      if (departmentsRes.ok) {
        const departmentsData: { id_department: number; department: string }[] =
          await departmentsRes.json();
        setDepartments(
          departmentsData.map((dep) => ({
            value: dep.id_department.toString(),
            label: dep.department,
          }))
        );
      }
    } catch (error) {
      console.error('Error fetching options:', error);
    } finally {
      setLoadingOptions(false);
    }
  };

  const fetchFormData = async () => {
    try {
      setLoadingOptions(true);

      const response = await fetch(`/api/requests-general/consult-request`);

      if (response.ok) {
        const data: ConsultResponse = await response.json();
        setCompany(
          data.companies.map((c) => ({ value: c.id_company.toString(), label: c.company }))
        );
      } else {
        console.error('Frontend - fetchFormData failed with status:', response.status);
      }
    } catch (err) {
      console.error('Error fetching form data:', err);
    } finally {
      setLoadingOptions(false);
    }
  };

  const fetchSubcategories = async (categoryId: string) => {
    console.log('Frontend - fetchSubcategories called with categoryId:', categoryId);
    try {
      const response = await fetch(`/api/help-desk/subcategories?category_id=${categoryId}`);
      console.log('Frontend - fetchSubcategories response status:', response.status);
      if (response.ok) {
        const data: { id_subcategory: number; subcategory: string }[] = await response.json();
        console.log('Frontend - fetchSubcategories received data:', data);
        setSubcategories(
          data.map((sub) => ({ value: sub.id_subcategory.toString(), label: sub.subcategory }))
        );
        console.log(
          'Frontend - subcategories state updated:',
          data.map((sub) => ({ value: sub.id_subcategory.toString(), label: sub.subcategory }))
        );
      } else {
        console.error('Frontend - fetchSubcategories failed with status:', response.status);
      }
    } catch (error) {
      console.error('Error fetching subcategories:', error);
    }
  };

  const fetchSubprocessUsers = async (signal?: AbortSignal) => {
    try {
      setLoadingTechnicals(true);
      setTechnicalsError(null);

      const response = await fetch('/api/help-desk/technical', { signal });

      if (response.ok) {
        const data: {
          id_subprocess_user_company: number;
          subprocess: string;
          id_company_user: number;
          name: string;
        }[] = await response.json();

        if (Array.isArray(data) && data.length > 0) {
          setTechnicals(
            data.map((item) => ({
              value: item.id_subprocess_user_company.toString(),
              label: item.name,
            }))
          );
        } else {
          setTechnicals([]);
        }
      } else if (response.status !== 499) {
        const errorText = await response.text();
        console.error('fetchSubprocessUsers failed:', response.status, errorText);
        setTechnicalsError('No se pudieron cargar los técnicos. Intente nuevamente.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (error instanceof Error && error.message === 'aborted') return;
      console.error('Error fetching subprocess users:', error);
      setTechnicalsError('Error de conexión al cargar técnicos. Verifique su conexión e intente nuevamente.');
    } finally {
      setLoadingTechnicals(false);
    }
  };

  const handleRetryTechnicals = async () => {
    await fetchSubprocessUsers();
  };

  const fetchActivities = async (subcategoryId: string) => {
    try {
      const response = await fetch(`/api/help-desk/activities?subcategory_id=${subcategoryId}`);
      if (response.ok) {
        const data: { id_activity: number; activity: string }[] = await response.json();
        setActivities(
          data.map((act) => ({ value: act.id_activity.toString(), label: act.activity }))
        );
      }
    } catch (error) {
      console.error('Error fetching activities:', error);
    }
  };

  const fetchTicketsAbortRef = useRef<AbortController | null>(null);

  const fetchTickets = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? hasLoadedOnce.current;
    // Si el usuario filtra mientras la carga inicial sigue en curso, la consulta vieja se
    // cancela: así no ocupa conexión ni pisa el resultado del filtro al llegar tarde.
    fetchTicketsAbortRef.current?.abort();
    const controller = new AbortController();
    fetchTicketsAbortRef.current = controller;
    try {
      if (silent) {
        setTableRefreshing(true);
      } else {
        setInitialLoading(true);
      }

      const activeFilters = filtersRef.current;
      const activeSearch = searchRef.current;
      const params = new URLSearchParams();
      if (subprocessId) params.append('subprocess_id', subprocessId);
      if (activeFilters.priority) params.append('priority', activeFilters.priority);
      const searchById = activeSearch.length > 0 && /^\d+$/.test(activeSearch);
      if (searchById) {
        params.append('status', '0');
      } else if (activeFilters.status) {
        params.append('status', activeFilters.status);
      }
      if (activeFilters.assigned_user) params.append('assigned_user', activeFilters.assigned_user);
      if (activeFilters.date_from) params.append('date_from', activeFilters.date_from);
      if (activeFilters.date_to) params.append('date_to', activeFilters.date_to);
      if (activeFilters.technician) params.append('technician', activeFilters.technician);
      if (activeFilters.company) params.append('company', activeFilters.company);
      if (activeSearch) params.append('search', activeSearch);

      const response = await fetch(`/api/help-desk/tickets?${params.toString()}`, {
        signal: controller.signal,
      });

      if (!response.ok) {
        let message = 'Error al cargar los casos';
        try {
          const body = await response.json();
          if (body?.error) message = body.error;
        } catch {
          // ignore parse errors
        }
        throw new Error(message);
      }

      const data = await response.json();
      if (controller.signal.aborted) return;
      const normalizedTickets = Array.isArray(data)
        ? data.map((ticket: Ticket) => normalizeCaseListItem(ticket))
        : data;
      // El guardado en sesión lo hace el efecto de `tickets` (una sola vez por cambio).
      setTickets(normalizedTickets);
      setError(null);
      hasLoadedOnce.current = true;
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('Error fetching tickets:', err);
      setError('No se pudieron cargar los casos. Por favor intente nuevamente.');
    } finally {
      // Solo la consulta vigente apaga los indicadores de carga.
      if (fetchTicketsAbortRef.current === controller) {
        fetchTicketsAbortRef.current = null;
        setInitialLoading(false);
        setTableRefreshing(false);
      }
    }
  }, [subprocessId]);

  useEffect(() => () => fetchTicketsAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!boardHydrated || !initialDataLoadedRef.current) return;
    if (status === 'loading' || loadingHelpDeskAccess || !session || !isOperator) return;
    if (skipFilterFetchRef.current) {
      skipFilterFetchRef.current = false;
      return;
    }
    void fetchTickets({ silent: true });
  }, [
    boardHydrated,
    session,
    status,
    isOperator,
    loadingHelpDeskAccess,
    filters,
    debouncedSearch,
    fetchTickets,
  ]);

  useEffect(() => {
    if (!boardHydrated || !initialDataLoadedRef.current) return;
    if (!pathname.includes('/help-desk/create-ticket')) return;

    const previous = previousPathRef.current;
    previousPathRef.current = pathname;

    if (previous && previous !== pathname && previous.includes('/help-desk/view-ticket')) {
      setFiltersExpanded(false);
      void fetchTickets({ silent: true });
    }
  }, [pathname, boardHydrated, fetchTickets]);

  const handleFilterChange = (field: keyof TicketsBoardFilters, value: string) => {
    setFilters((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleClearAllFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setFilters({ ...DEFAULT_TICKETS_BOARD_FILTERS });
  };

  /** Defensa UI: con "Sin asignar" no mostrar filas que ya tienen nombre de técnico. */
  const displayedTickets = useMemo(() => {
    if (filters.technician !== TECHNICIAN_UNASSIGNED_VALUE) return tickets;
    return tickets.filter((t) => isTechnicianUnassignedDisplay(t.nombreTecnico));
  }, [tickets, filters.technician]);

  const handleFormChange = (field: string, value: string) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));

    if (field === 'category' && value) {
      fetchSubcategories(value);
      setFormData((prev) => ({
        ...prev,
        subcategory: '',
        activity: '',
      }));
      setSubcategories([]);
      setActivities([]);
    } else if (field === 'subcategory' && value) {
      fetchActivities(value);
      setFormData((prev) => ({
        ...prev,
        activity: '',
      }));
      setActivities([]);
    }
  };

  const handleCreateTicket = async () => {
    try {
      setCreateLoading(true);
      const response = await fetch('/api/help-desk/create_ticket', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requestType: formData.requestType,
          priority: formData.priority,
          technician: formData.technician,
          category: formData.category,
          site: formData.site,
          requester: idUser,
          asunto: formData.asunto,
          subcategory: formData.subcategory,
          department: formData.department,
          activity: formData.activity,
          description: formData.description,
          company: formData.company,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Error al crear el caso');
      }

      const newTicket = await response.json();

      setTickets((prev) => [newTicket, ...prev]);

      setFormData({
        requestType: '',
        priority: '',
        technician: '',
        category: '',
        site: '',
        asunto: '',
        subcategory: '',
        department: '',
        activity: '',
        description: '',
        company: '',
      });
      setTechnicalsError(null);

      fetchTickets({ silent: true });
      setModalOpened(false);
    } catch (err) {
      console.error('Error creating ticket:', err);
      setError('Error al crear el caso. Por favor intente nuevamente.');
    } finally {
      setCreateLoading(false);
    }
  };

  if (status === 'loading' || initialLoading || loadingHelpDeskAccess) {
    return (
      <div className='min-h-screen flex items-center justify-center'>
        <div>Cargando...</div>
      </div>
    );
  }

  if (!session || !isOperator) {
    return null;
  }

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    { title: 'Tickets', href: '#' },
  ].map((item, index) =>
    item.href !== '#' ? (
      <Link key={index} href={item.href} passHref>
        <Anchor component='span' className='hover:text-blue-600 transition-colors'>
          {item.title}
        </Anchor>
      </Link>
    ) : (
      <span key={index} className='text-gray-500'>
        {item.title}
      </span>
    )
  );

  const validateForm = () => {
    const errors: Record<string, string> = {};

    if (!formData.requestType) {
      errors.requestType = 'El tipo de solicitud es obligatorio';
    }
    if (!formData.priority) {
      errors.priority = 'La prioridad es obligatoria';
    }
    if (!formData.asunto.trim()) {
      errors.asunto = 'El asunto es obligatorio';
    }
    if (!formData.category) {
      errors.category = 'La categoría es obligatoria';
    }
    if (!formData.subcategory) {
      errors.subcategory = 'La subcategoría es obligatoria';
    }
    if (!formData.department) {
      errors.department = 'El departamento es obligatorio';
    }
    if (!formData.activity) {
      errors.activity = 'La actividad es obligatoria';
    }
    if (!formData.site) {
      errors.site = 'El sitio es obligatorio';
    }
    if (!formData.description.trim()) {
      errors.description = 'La descripción es obligatoria';
    } else if (formData.description.trim().length < 10) {
      errors.description = 'La descripción debe tener al menos 10 caracteres';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleCreateTicketWithValidation = async () => {
    if (!validateForm()) {
      return;
    }
    await handleCreateTicket();
  };

  async function exportToExcel() {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Datos');

    const headers = Object.keys(tickets[0]);
    worksheet.columns = headers.map((header) => ({
      header,
      key: header,
      width: 20,
    }));

    tickets.forEach((row) => worksheet.addRow(row));

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    saveAs(blob, 'InformeCasos.xlsx');
  }

  return (
    <div className='app-canvas'>
      <div className='max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8'>
        {/* Header Section */}
        <Card shadow='sm' p='xl' radius='md' withBorder mb='6'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} className='mb-4'>
            {breadcrumbItems}
          </Breadcrumbs>

          <Flex justify='space-between' align='center' mb='4' wrap='wrap' gap='md'>
            <div>
              <Title
                order={1}
                className='text-3xl font-bold text-gray-900 mb-2 flex items-center gap-3'
              >
                <IconTicket size={32} className='text-blue-600' />
                Tickets
              </Title>
              <Text size='lg' color='gray.6'>
                Gestión y seguimiento de casos de soporte técnico
              </Text>
            </div>

            <Group>
              <HelpDeskDashboardLinkButton />
              <Button
                onClick={() => setModalOpened(true)}
                size='lg'
                {...WRAP_LABEL}
                leftSection={<IconPlus size={18} />}
                className='bg-blue-600 hover:bg-blue-700'
              >
                Crear Nuevo Caso
              </Button>
            </Group>
          </Flex>

          {/* Stats Cards */}
          <Grid>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder className='bg-blue-50 border-blue-200'>
                <Group>
                  <IconTicket size={24} className='text-blue-600' />
                  <div>
                    <Text size='xs' color='blue.6'>
                      Total de Casos
                    </Text>
                    <Text size='lg' fw={600}>
                      {tickets.length}
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder className='bg-green-50 border-green-200'>
                <Group>
                  <IconCheck size={24} className='text-green-600' />
                  <div>
                    <Text size='xs' color='green.6'>
                      Resueltos
                    </Text>
                    <Text size='lg' fw={600}>
                      {
                        tickets.filter(
                          (t) =>
                            t.status?.toLowerCase() === 'resuelto' ||
                            t.status?.toLowerCase() === 'cerrado'
                        ).length
                      }
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder className='bg-yellow-50 border-yellow-200'>
                <Group>
                  <IconClock size={24} className='text-yellow-600' />
                  <div>
                    <Text size='xs' color='yellow.6'>
                      En Progreso
                    </Text>
                    <Text size='lg' fw={600}>
                      {tickets.filter((t) => t.status?.toLowerCase() === 'abierto').length}
                    </Text>
                  </div>
                </Group>
              </Card>
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
              <Card p='md' radius='md' withBorder className='bg-green-50 border-green-200'>
                <Group>
                  <Button
                    {...WRAP_LABEL}
                    onClick={() => exportToExcel()}
                    size='lg'
                    leftSection={<IconDownload size={18} />}
                    className='bg-green-500 hover:bg-green-700'
                  >
                    Descargar XLSX
                  </Button>
                </Group>
              </Card>
            </Grid.Col>
          </Grid>
        </Card>

        {isOperator && <ReportsChart className='mb-6' />}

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

        <HelpDeskTicketsFilters
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          isSearching={tableRefreshing}
          filters={filters}
          onFilterChange={handleFilterChange}
          technicals={technicals}
          loadingTechnicals={loadingTechnicals}
          companies={companies}
          loadingCompanies={loadingOptions}
          filtersExpanded={filtersExpanded}
          onToggleExpanded={() => setFiltersExpanded((v) => !v)}
          onClearAll={handleClearAllFilters}
          resultCount={displayedTickets.length}
        />

        <Card shadow='sm' radius='md' withBorder className='overflow-hidden' p='lg'>
          <LoadingOverlay visible={tableRefreshing} zIndex={50} overlayProps={{ blur: 1 }} />

          <Title order={3} mb='md' className='flex items-center gap-2'>
            <IconTicket size={20} />
            Lista de Casos
          </Title>

          <HelpDeskCasesTable
            tickets={displayedTickets}
            showRequester
            pageSize={TICKETS_PAGE_SIZE}
            emptyMessage={
              debouncedSearch || filters.technician
                ? 'No hay casos con estos criterios'
                : 'No se encontraron casos'
            }
            emptyHint={
              debouncedSearch || filters.technician
                ? 'Prueba otro ID, nombre de solicitante o técnico'
                : 'Intenta ajustar los filtros'
            }
          />
        </Card>

        <Modal
          opened={modalOpened}
          onClose={() => {
            setModalOpened(false);
            setFormErrors({});
            setTechnicalsError(null);
          }}
          title={
            <Group>
              <IconPlus size={20} />
              <Text size='lg' fw={600}>
                Crear Nuevo Caso
              </Text>
            </Group>
          }
          size='xl'
          radius='md'
          overlayProps={{ blur: 4 }}
        >
          <LoadingOverlay visible={createLoading} />

          <Stack>
            <Grid>
              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Tipo de Solicitud'
                  placeholder='Seleccione el tipo de solicitud'
                  data={[
                    { value: 'Incidente', label: 'Incidente' },
                    { value: 'Solicitud', label: 'Solicitud' },
                  ]}
                  value={formData.requestType}
                  onChange={(value) => {
                    setFormData({ ...formData, requestType: value || '' });
                    if (formErrors.requestType) {
                      setFormErrors({ ...formErrors, requestType: '' });
                    }
                  }}
                  error={formErrors.requestType}
                  required
                  leftSection={<IconTicket size={16} />}
                />
              </Grid.Col>

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Prioridad'
                  placeholder='Seleccione la prioridad'
                  data={[
                    { value: 'Baja', label: 'Baja' },
                    { value: 'Media', label: 'Media' },
                    { value: 'Alta', label: 'Alta' },
                  ]}
                  value={formData.priority}
                  onChange={(value) => {
                    setFormData({ ...formData, priority: value || '' });
                    if (formErrors.priority) {
                      setFormErrors({ ...formErrors, priority: '' });
                    }
                  }}
                  error={formErrors.priority}
                  required
                  leftSection={<IconFlag size={16} />}
                />
              </Grid.Col>
              
              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Empresa Solicitante'
                  placeholder='Seleccione la empresa'
                  data={companies}
                  value={formData.company}
                  onChange={(value) => {
                    handleFormChange('company', value || '');
                  }}
                  error={formErrors.company}
                  required
                  leftSection={<IconBuilding size={16} />}
                  disabled={loadingOptions}
                />
              </Grid.Col>

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Sitio'
                  placeholder='Seleccione el sitio'
                  data={[
                    { value: 'Administrativa', label: 'Administrativa' },
                    { value: 'Planta', label: 'Planta' },
                    { value: 'Celta', label: 'Celta' },
                  ]}
                  value={formData.site}
                  onChange={(value) => {
                    setFormData({ ...formData, site: value || '' });
                    if (formErrors.site) {
                      setFormErrors({ ...formErrors, site: '' });
                    }
                  }}
                  error={formErrors.site}
                  required
                  leftSection={<IconBuilding size={16} />}
                />
              </Grid.Col>

            </Grid>

            <TextInput
              label='Asunto'
              placeholder='Ingrese un asunto claro y conciso'
              value={formData.asunto}
              onChange={(e) => {
                setFormData({ ...formData, asunto: e.target.value });
                if (formErrors.asunto) {
                  setFormErrors({ ...formErrors, asunto: '' });
                }
              }}
              error={formErrors.asunto}
              required
              maxLength={100}
              description='Máximo 100 caracteres'
            />

            <Grid>
              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Categoría'
                  placeholder='Seleccione la categoría'
                  data={categories}
                  value={formData.category}
                  onChange={(value) => {
                    handleFormChange('category', value || '');
                    if (formErrors.category) {
                      setFormErrors({ ...formErrors, category: '' });
                    }
                  }}
                  error={formErrors.category}
                  required
                  disabled={loadingOptions}
                  leftSection={<IconFilter size={16} />}
                />
              </Grid.Col>

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Subcategoría'
                  placeholder='Seleccione la subcategoría'
                  data={subcategories}
                  value={formData.subcategory}
                  onChange={(value) => {
                    handleFormChange('subcategory', value || '');
                    if (formErrors.subcategory) {
                      setFormErrors({ ...formErrors, subcategory: '' });
                    }
                  }}
                  error={formErrors.subcategory}
                  required
                  disabled={!formData.category || loadingOptions}
                  leftSection={<IconFilter size={16} />}
                />
              </Grid.Col>
            </Grid>

            <Grid>
              
              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Actividad'
                  placeholder='Seleccione la actividad'
                  data={activities}
                  value={formData.activity}
                  onChange={(value) => {
                    handleFormChange('activity', value || '');
                    if (formErrors.activity) {
                      setFormErrors({ ...formErrors, activity: '' });
                    }
                  }}
                  error={formErrors.activity}
                  required
                  disabled={!formData.subcategory || loadingOptions}
                  leftSection={<IconFilter size={16} />}
                />
              </Grid.Col>

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Departamento'
                  placeholder='Seleccione el departamento'
                  data={departments}
                  value={formData.department}
                  onChange={(value) => {
                    handleFormChange('department', value || '');
                    if (formErrors.department) {
                      setFormErrors({ ...formErrors, department: '' });
                    }
                  }}
                  error={formErrors.department}
                  required
                  disabled={loadingOptions}
                  leftSection={<IconBuilding size={16} />}
                />
              </Grid.Col>

              
            </Grid>

            <Grid>
              

              <Grid.Col span={{ base: 12, md: 6 }}>
                <Select
                  label='Técnico Asignado'
                  placeholder={
                    loadingTechnicals
                      ? 'Cargando técnicos...'
                      : technicals.length === 0 && !loadingTechnicals && !technicalsError
                        ? 'No hay técnicos disponibles'
                        : 'Seleccione el técnico (opcional)'
                  }
                  data={technicals}
                  value={formData.technician}
                  onChange={(value) => {
                    if (value === '' || technicals.some(t => t.value === value)) {
                      handleFormChange('technician', value || '');
                    }
                  }}
                  disabled={loadingOptions || loadingTechnicals || (technicals.length === 0 && !technicalsError)}
                  leftSection={<IconUser size={16} />}
                  clearable
                  description={
                    technicalsError
                      ? 'Error al cargar técnicos'
                      : technicals.length === 0 && !loadingTechnicals && !technicalsError
                        ? 'No se encontraron técnicos disponibles en este momento'
                        : 'Puede dejarse sin asignar'
                  }
                  error={technicalsError}
                  rightSection={loadingTechnicals ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div> : null}
                />
                {technicalsError && (
                  <Group justify="flex-end" mt="xs">
                    <Button
                      variant="subtle"
                      size="xs"
                      onClick={handleRetryTechnicals}
                      loading={loadingTechnicals}
                      leftSection={<IconRefresh size={12} />}
                    >
                      Reintentar
                    </Button>
                  </Group>
                )}
              </Grid.Col>
            </Grid>

            <Textarea
              label='Descripción Detallada'
              placeholder='Describa detalladamente el problema o solicitud. Incluya toda la información relevante para una mejor atención.'
              value={formData.description}
              onChange={(e) => {
                setFormData({ ...formData, description: e.target.value });
                if (formErrors.description) {
                  setFormErrors({ ...formErrors, description: '' });
                }
              }}
              error={formErrors.description}
              required
              minRows={5}
              maxLength={1000}
              description='Mínimo 10 caracteres, máximo 1000 caracteres'
              autosize
            />

            <Divider />

            <Group justify='flex-end' gap='md'>
              <Button
                variant='outline'
                onClick={() => {
                  setModalOpened(false);
                  setFormErrors({});
                }}
                size='md'
              >
                Cancelar
              </Button>
              <Button
                onClick={handleCreateTicketWithValidation}
                loading={createLoading}
                size='md'
                leftSection={<IconPlus size={16} />}
                className='bg-blue-600 hover:bg-blue-700'
              >
                Crear Caso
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
      <TicketsBoard />
    </Suspense>
  );
}
