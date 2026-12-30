'use client';

import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import {
  isClosedStatusId,
  showClosureNotification,
} from '../../../../../lib/notifications/showClosureNotification';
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
  Box,
  TagsInput,
  Tooltip,
  Modal,
  MultiSelect,
  ScrollArea,
  Table,
  Pagination,
} from '@mantine/core';
import {
  IconCalendar,
  IconUser,
  IconBuilding,
  IconNote,
  IconChevronRight,
  IconAlertCircle,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconX,
  IconFlag,
  IconTicket,
  IconFilter,
  IconClock,
  IconUpload,
  IconFile,
  IconFileText,
  IconFileSpreadsheet,
  IconPhoto,
  IconAt,
  IconEye,
  IconDownload,
  IconDeviceLaptop,
  IconSearch,
} from '@tabler/icons-react';
import Link from 'next/link';
import { sendMessage } from '../../../../../components/email/utils/sendMessage';
import { useHelpDeskAccess } from '../../../../../components/help-desk/hooks/useHelpDeskAccess';
import { getOperatorPanelUrl, getRequesterPanelUrl } from '../../../../../lib/help-desk/subprocessRoles';
import {
  CONTACT_EMAIL_PLACEHOLDER,
  getCaseContactEmail,
} from '../../../../../lib/help-desk/contactEmail';
import { syncTicketContactEmailInSession } from '../../../../../lib/help-desk/ticketsBoardStorage';
import { formatTicketDateTime, ticketNowIso } from '../../../../../lib/help-desk/dates';
import FileUpload, { UploadedFile } from '../../../../../components/ui/FileUpload';
import TestAttachmentDeleteButton from '../../../../../components/attachments/TestAttachmentDeleteButton';

interface Ticket {
  id_case: number;
  case_type: string;
  subject_case: string;
  priority: string;
  category: string;
  subcategory: string;
  activity: string;
  department: string;
  place?: string;
  description: string;
  status: string;
  id_department?: string;
  id_category?: string;
  id_subcategory?: string;
  id_activity?: string;
  id_technical?: string;
  creation_date: string;
  nombreTecnico: string;
  subprocess_id: number;
  id_status_case: number;
  resolution?: string;
  end_date?: string;
  company?: string;
  email?: string;
  requester_email?: string;
}

interface Note {
  id_note: number;
  note: string;
  createdBy: string;
  creation_date?: string;
}

interface Option {
  value: string;
  label: string;
}

interface Subcategory {
  id_subcategory: number;
  subcategory: string;
  id_category: number | null;
}

interface Activity {
  id_activity: number;
  activity: string;
  id_subcategory: number | null;
}

interface FolderFile {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  webUrl?: string;
  '@microsoft.graph.downloadUrl'?: string;
}

function parseTicketDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed.includes('T') ? trimmed : `${trimmed}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeTicketPayload(data: unknown, ticketId?: string): Ticket | null {
  let raw: Ticket | null = null;
  if (data && typeof data === 'object' && !Array.isArray(data) && 'id_case' in data) {
    raw = data as Ticket;
  } else if (Array.isArray(data)) {
    const targetId = ticketId ? Number(ticketId) : NaN;
    raw = Number.isNaN(targetId)
      ? (data[0] ?? null)
      : (data.find((item) => item?.id_case === targetId) ?? data[0] ?? null);
  }
  if (!raw) return null;

  return {
    ...raw,
    email: getCaseContactEmail(raw),
    requester_email:
      typeof raw.requester_email === 'string' ? raw.requester_email.trim() : raw.requester_email,
  };
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

const ASSET_CATALOG_URL = '/api/assets';

const TICKET_ASSETS_URL = (caseId: number) => `/api/help-desk/assets-assigned/consult-asset-assigned?caseId=${caseId}`;

const SAVE_TICKET_ASSETS_URL = '/api/help-desk/assets-assigned/create';

interface AssetOption {
  id: string;
  company: string;
  assetType: string;
  equipmentType: string;
  user: string;
  serial: string;
  label: string;
  model: string;
}

interface AssetFilters {
  company: string;
  assetType: string;
  equipmentType: string;
  user: string;
  serial: string;
  label: string;
  model: string;
}

const EMPTY_ASSET_FILTERS: AssetFilters = {
  company: '',
  assetType: '',
  equipmentType: '',
  user: '',
  serial: '',
  label: '',
  model: '',
};

/** Assets drawn per page in «Asignar activos»: drawing the whole catalog made filtering slow. */
const ASSET_MODAL_PAGE_SIZE = 30;

function toAssetOption(row: Record<string, unknown>): AssetOption {
  const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  return {
    id: text(row.id),
    company: text(row.empresa),
    assetType: text(row.tipo_activo),
    equipmentType: text(row.tipo_equipo),
    user: text(row.usuario),
    serial: text(row.serial),
    label: text(row.etiqueta),
    model: text(row.modelo),
  };
}

function assetDisplayName(asset: AssetOption) {
  const code = asset.label || asset.serial || `#${asset.id}`;
  return asset.model ? `${code} - ${asset.model}` : code;
}

function uniqueValues(assets: AssetOption[], key: keyof AssetOption) {
  return Array.from(new Set(assets.map((asset) => asset[key]).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
}

interface AssignAssetsModalProps {
  opened: boolean;
  onClose: () => void;
  assets: AssetOption[];
  loading: boolean;
  saving: boolean;
  initialSelectedIds: string[];
  onSave: (assetIds: string[]) => void;
}

function AssignAssetsModal({
  opened,
  onClose,
  assets,
  loading,
  saving,
  initialSelectedIds,
  onSave,
}: AssignAssetsModalProps) {
  const [filters, setFilters] = useState<AssetFilters>(EMPTY_ASSET_FILTERS);
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  // Typing stays fluid: the list is filtered with the deferred value, not on every key press.
  const deferredFilters = useDeferredValue(filters);

  useEffect(() => {
    if (opened) {
      setDraftIds(initialSelectedIds);
      setFilters(EMPTY_ASSET_FILTERS);
    }
  }, [opened, initialSelectedIds]);

  useEffect(() => {
    setPage(1);
  }, [deferredFilters]);

  const setFilter = (key: keyof AssetFilters, value: string) =>
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'assetType') next.equipmentType = '';
      return next;
    });

  const filteredAssets = useMemo(() => {
    const f = deferredFilters;
    const serial = f.serial.trim().toLowerCase();
    const label = f.label.trim().toLowerCase();
    const model = f.model.trim().toLowerCase();
    return assets.filter(
      (asset) =>
        (!f.company || asset.company === f.company) &&
        (!f.assetType || asset.assetType === f.assetType) &&
        (!f.equipmentType || asset.equipmentType === f.equipmentType) &&
        (!f.user || asset.user === f.user) &&
        (!serial || asset.serial.toLowerCase().includes(serial)) &&
        (!label || asset.label.toLowerCase().includes(label)) &&
        (!model || asset.model.toLowerCase().includes(model))
    );
  }, [assets, deferredFilters]);

  const pageCount = Math.max(1, Math.ceil(filteredAssets.length / ASSET_MODAL_PAGE_SIZE));
  const pagedAssets = useMemo(
    () => filteredAssets.slice((page - 1) * ASSET_MODAL_PAGE_SIZE, page * ASSET_MODAL_PAGE_SIZE),
    [filteredAssets, page]
  );

  // Filter options are computed once per catalog, not on every key press.
  const companyOptions = useMemo(() => uniqueValues(assets, 'company'), [assets]);
  const assetTypeOptions = useMemo(() => uniqueValues(assets, 'assetType'), [assets]);
  const userOptions = useMemo(() => uniqueValues(assets, 'user'), [assets]);
  const equipmentTypeOptions = useMemo(
    () =>
      uniqueValues(
        filters.assetType ? assets.filter((asset) => asset.assetType === filters.assetType) : assets,
        'equipmentType'
      ),
    [assets, filters.assetType]
  );

  const draftSet = new Set(draftIds);
  const allFilteredSelected =
    filteredAssets.length > 0 && filteredAssets.every((asset) => draftSet.has(asset.id));
  const someFilteredSelected = filteredAssets.some((asset) => draftSet.has(asset.id));

  const toggleAsset = (assetId: string) =>
    setDraftIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );

  const toggleAllFiltered = () => {
    const filteredIds = filteredAssets.map((asset) => asset.id);
    setDraftIds((prev) =>
      allFilteredSelected
        ? prev.filter((id) => !filteredIds.includes(id))
        : Array.from(new Set([...prev, ...filteredIds]))
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap='xs'>
          <IconDeviceLaptop size={20} />
          <Text size='lg' fw={600}>
            Asignar activos
          </Text>
        </Group>
      }
      size='90%'
      radius='md'
      overlayProps={{ blur: 4 }}
    >
      <LoadingOverlay visible={loading || saving} />

      <Stack>
        <Grid>
          <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
            <Select
              label='Empresa'
              placeholder='Todas'
              data={companyOptions}
              value={filters.company || null}
              onChange={(value) => setFilter('company', value ?? '')}
              searchable
              clearable
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
            <Select
              label='Tipo Activo'
              placeholder='Todos'
              data={assetTypeOptions}
              value={filters.assetType || null}
              onChange={(value) => setFilter('assetType', value ?? '')}
              searchable
              clearable
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
            <Select
              label='Tipo Equipo'
              placeholder='Todos'
              data={equipmentTypeOptions}
              value={filters.equipmentType || null}
              onChange={(value) => setFilter('equipmentType', value ?? '')}
              searchable
              clearable
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
            <Select
              label='Usuario'
              placeholder='Todos'
              data={userOptions}
              value={filters.user || null}
              onChange={(value) => setFilter('user', value ?? '')}
              searchable
              clearable
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Serial'
              placeholder='Buscar serial'
              value={filters.serial}
              onChange={(event) => setFilter('serial', event.currentTarget.value)}
              leftSection={<IconSearch size={16} />}
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Etiqueta'
              placeholder='Buscar etiqueta'
              value={filters.label}
              onChange={(event) => setFilter('label', event.currentTarget.value)}
              leftSection={<IconSearch size={16} />}
            />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <TextInput
              label='Modelo'
              placeholder='Buscar modelo'
              value={filters.model}
              onChange={(event) => setFilter('model', event.currentTarget.value)}
              leftSection={<IconSearch size={16} />}
            />
          </Grid.Col>
        </Grid>

        <Group justify='space-between'>
          <Text size='sm' c='dimmed'>
            {filteredAssets.length} activos encontrados
          </Text>
          <Group gap='xs'>
            <Badge variant='light' size='lg'>
              {draftIds.length} seleccionados
            </Badge>
            <Button
              variant='subtle'
              size='xs'
              onClick={() => setFilters(EMPTY_ASSET_FILTERS)}
              leftSection={<IconX size={14} />}
            >
              Limpiar filtros
            </Button>
          </Group>
        </Group>

        <ScrollArea h={420} type='auto' offsetScrollbars>
          <Table striped highlightOnHover stickyHeader withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={40}>
                  <Checkbox
                    aria-label='Seleccionar todos los activos filtrados'
                    checked={allFilteredSelected}
                    indeterminate={someFilteredSelected && !allFilteredSelected}
                    onChange={toggleAllFiltered}
                    disabled={filteredAssets.length === 0}
                  />
                </Table.Th>
                <Table.Th>Empresa</Table.Th>
                <Table.Th>Tipo Activo</Table.Th>
                <Table.Th>Tipo Equipo</Table.Th>
                <Table.Th>Usuario</Table.Th>
                <Table.Th>Serial</Table.Th>
                <Table.Th>Etiqueta</Table.Th>
                <Table.Th>Modelo</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filteredAssets.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={8}>
                    <Text size='sm' c='dimmed' ta='center' py='lg'>
                      {loading ? 'Cargando activos...' : 'No hay activos con esos filtros.'}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                pagedAssets.map((asset) => {
                  const selected = draftSet.has(asset.id);
                  return (
                    <Table.Tr
                      key={asset.id}
                      onClick={() => toggleAsset(asset.id)}
                      style={{ cursor: 'pointer' }}
                      bg={selected ? 'var(--mantine-primary-color-light)' : undefined}
                    >
                      <Table.Td>
                        <Checkbox
                          aria-label={`Seleccionar ${assetDisplayName(asset)}`}
                          checked={selected}
                          onChange={() => toggleAsset(asset.id)}
                          onClick={(event) => event.stopPropagation()}
                        />
                      </Table.Td>
                      <Table.Td>{asset.company || '-'}</Table.Td>
                      <Table.Td>{asset.assetType || '-'}</Table.Td>
                      <Table.Td>{asset.equipmentType || '-'}</Table.Td>
                      <Table.Td>{asset.user || '-'}</Table.Td>
                      <Table.Td>{asset.serial || '-'}</Table.Td>
                      <Table.Td>{asset.label || '-'}</Table.Td>
                      <Table.Td>{asset.model || '-'}</Table.Td>
                    </Table.Tr>
                  );
                })
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>

        {pageCount > 1 && (
          <Group justify='space-between' gap='sm'>
            <Text size='sm' c='dimmed'>
              Mostrando {(page - 1) * ASSET_MODAL_PAGE_SIZE + 1}–
              {Math.min(page * ASSET_MODAL_PAGE_SIZE, filteredAssets.length)} de {filteredAssets.length}
            </Text>
            <Pagination value={page} onChange={setPage} total={pageCount} size='sm' siblings={1} />
          </Group>
        )}

        <Divider />

        <Group justify='flex-end'>
          <Button variant='outline' color='gray' onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            color='green'
            leftSection={<IconCheck size={16} />}
            loading={saving}
            onClick={() => onSave(draftIds)}
          >
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ViewTicketPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get('id');
  
  const statusMap: Record<string, string> = {
    '1': 'Abierto',
    '2': 'Resuelto',
    '3': 'Cancelado',
    '4': 'En Progreso',
  };
  
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [ticketsList, setTicketsList] = useState<Ticket[]>([]);
  const [currentTicketIndex, setCurrentTicketIndex] = useState<number | null>(null);
  const [categories, setCategories] = useState<Option[]>([]);
  const [subcategories, setSubcategories] = useState<Option[]>([]);
  const [activities, setActivities] = useState<Option[]>([]);
  const [technicals, setTechnicals] = useState<Option[]>([]);
  const [departments, setDepartments] = useState<Option[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [folderContents, setFolderContents] = useState<FolderFile[]>([]);
  const [newNote, setNewNote] = useState('');
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [showResolution, setShowResolution] = useState(false);
  const [resolutionData, setResolutionData] = useState({
    estado: '',
    resolucion: '',
    notificarPorCorreo: false,
    correo: '',
  });
  const [availableEmails, setAvailableEmails] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [selectedNoteEmails, setSelectedNoteEmails] = useState<string[]>([]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isEditing, setIsEditing] = useState(false);
  const [originalTicket, setOriginalTicket] = useState<Ticket | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const { data: session, status } = useSession();
  const userName = session?.user?.name || '';
  const { isOperator: canManageTickets } = useHelpDeskAccess();
  const ticketsPanelUrl = getOperatorPanelUrl();
  const cameFromTicketsPanel = ticketsList.length > 0;
  const backPanelUrl =
    cameFromTicketsPanel || canManageTickets ? ticketsPanelUrl : getRequesterPanelUrl();
  const [userId, setUserId] = useState<number | null>(null);
  const [loadingUserId, setLoadingUserId] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<UploadedFile[]>([]);

  const [noteData, setNoteData] = useState({
    notificarPorCorreo: false,
    correo: '',
  });

  const [assetCatalog, setAssetCatalog] = useState<AssetOption[]>([]);
  const [assetCatalogLoaded, setAssetCatalogLoaded] = useState(false);
  const [loadingAssetCatalog, setLoadingAssetCatalog] = useState(false);
  const [assignedAssetIds, setAssignedAssetIds] = useState<string[]>([]);
  const [assetModalOpened, setAssetModalOpened] = useState(false);
  const [savingAssets, setSavingAssets] = useState(false);

  useEffect(() => {
    if (!canManageTickets && isEditing) {
      setIsEditing(false);
    }
  }, [canManageTickets, isEditing]);

  const navigateToPreviousTicket = () => {
    if (currentTicketIndex !== null && currentTicketIndex > 0) {
      const previousIndex = currentTicketIndex - 1;
      const previousTicket =
        normalizeTicketPayload(ticketsList[previousIndex]) ?? ticketsList[previousIndex];
      setTicket(previousTicket);
      setOriginalTicket(previousTicket);
      setCurrentTicketIndex(previousIndex);
      sessionStorage.setItem('selectedTicket', JSON.stringify(previousTicket));
      router.push(`/process/help-desk/view-ticket?id=${previousTicket.id_case}`);
    }
  };

  const navigateToNextTicket = () => {
    if (currentTicketIndex !== null && currentTicketIndex < ticketsList.length - 1) {
      const nextIndex = currentTicketIndex + 1;
      const nextTicket = normalizeTicketPayload(ticketsList[nextIndex]) ?? ticketsList[nextIndex];
      setTicket(nextTicket);
      setOriginalTicket(nextTicket);
      setCurrentTicketIndex(nextIndex);
      sessionStorage.setItem('selectedTicket', JSON.stringify(nextTicket));
      router.push(`/process/help-desk/view-ticket?id=${nextTicket.id_case}`);
    }
  };

  const isTicketResolved = () => {
    return ticket?.id_status_case === 2 || ticket?.status?.toLowerCase() === 'resuelto';
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  useEffect(() => {
    const storedTicketRaw = sessionStorage.getItem('selectedTicket');
    const storedTicketsListRaw = sessionStorage.getItem('ticketsList');
    const urlTicketId = id ? Number(id) : null;

    const applyTicketsList = (ticketData: Ticket) => {
      if (!storedTicketsListRaw) {
        setTicketsList([]);
        setCurrentTicketIndex(null);
        return;
      }
      const list: Ticket[] = JSON.parse(storedTicketsListRaw);
      const currentIndex = list.findIndex((t) => t.id_case === ticketData.id_case);
      if (currentIndex >= 0) {
        setTicketsList(list);
        setCurrentTicketIndex(currentIndex);
      } else {
        setTicketsList([]);
        setCurrentTicketIndex(null);
      }
    };

    const loadTicketFromStorage = (ticketData: Ticket) => {
      const normalized = normalizeTicketPayload(ticketData) ?? ticketData;
      setTicket(normalized);
      setOriginalTicket(normalized);
      applyTicketsList(normalized);
      setError(null);
      setLoading(false);
    };

    const fetchTicketById = (ticketId: string) => {
      setLoading(true);
      setError(null);
      fetch(`/api/help-desk/tickets?id=${ticketId}`)
        .then((res) => {
          if (!res.ok) throw new Error('Error al cargar el caso');
          return res.json();
        })
        .then((data: unknown) => {
          const ticketData = normalizeTicketPayload(data, ticketId);
          if (!ticketData) throw new Error('Caso no encontrado');
          setTicket(ticketData);
          setOriginalTicket(ticketData);
          sessionStorage.setItem('selectedTicket', JSON.stringify(ticketData));
          applyTicketsList(ticketData);
          setLoading(false);
        })
        .catch((err) => {
          console.error('Error fetching ticket:', err);
          setError('No se pudo cargar el caso. Por favor intente nuevamente.');
          setLoading(false);
        });
    };

    // Siempre cargar desde API cuando hay ?id= (evita caché con correos inferidos).
    if (urlTicketId && !Number.isNaN(urlTicketId)) {
      fetchTicketById(String(urlTicketId));
      return;
    }

    if (storedTicketRaw) {
      loadTicketFromStorage(JSON.parse(storedTicketRaw) as Ticket);
      return;
    }

    setLoading(false);
    setError('No se especificó un caso.');
  }, [id]);

  useEffect(() => {
    if (ticket?.id_case) {
      const storedFiles = localStorage.getItem(`ticket-${ticket.id_case}-files`);
      if (storedFiles) {
        try {
          const parsedFiles = JSON.parse(storedFiles);
          setAttachedFiles(parsedFiles);
        } catch (error) {
          console.error('Error loading stored files:', error);
        }
      }
    }
  }, [ticket?.id_case]);

  useEffect(() => {
    if (ticket?.id_case && attachedFiles.length > 0) {
      localStorage.setItem(`ticket-${ticket.id_case}-files`, JSON.stringify(attachedFiles));
    } else if (ticket?.id_case) {
      localStorage.removeItem(`ticket-${ticket.id_case}-files`);
    }
  }, [attachedFiles, ticket?.id_case]);

  // Depende del id del caso, no del objeto `ticket`: cada edición hace setTicket({...ticket})
  // y antes eso volvía a pedir categorías, departamentos, técnicos y notas.
  const ticketCaseId = ticket?.id_case;
  useEffect(() => {
    if (ticketCaseId) {
      fetchOptions();
      fetchNotes();
    }
  }, [ticketCaseId]);

  useEffect(() => {
    if (ticketCaseId && canManageTickets) {
      fetchSubprocessUsers();
    }
  }, [ticketCaseId, canManageTickets]);

  useEffect(() => {
    if (ticket?.id_category && !isEditing) {
      fetchSubcategories(ticket.id_category);
    }
    if (ticket?.id_subcategory && !isEditing) {
      fetchActivities(ticket.id_subcategory);
    }
  }, [ticket?.id_category, ticket?.id_subcategory, isEditing]);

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

  useEffect(() => {
    if (status === 'authenticated' && userName && !userId) {
      getUserIdByName(userName).then((id) => {
        if (id) {
          setUserId(id);
          console.log('ID de usuario obtenido:', id);
        }
      });
    }
  }, [status, userName, userId, getUserIdByName]);

  const fetchUsersWithEmails = async () => {
    try {
      setLoadingUsers(true);
      const response = await fetch('/api/requests-general/users-emails');
      if (response.ok) {
        const data = await response.json();
        const emails: string[] = (data.users || [])
          .map((user: { email: string }) => user.email?.trim())
          .filter((email: string): email is string => Boolean(email));
        setAvailableEmails([...new Set(emails)]);
      } else {
        console.error('Error al cargar usuarios:', response.statusText);
      }
    } catch (error) {
      console.error('Error cargando usuarios:', error);
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (status === 'authenticated') {
      fetchUsersWithEmails();
    }
  }, [status]);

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

  const fetchSubcategories = async (categoryId: string) => {
    try {
      const response = await fetch(`/api/help-desk/subcategories?category_id=${categoryId}`);
      if (response.ok) {
        const data: Subcategory[] = await response.json();
        setSubcategories(
          data.map((sub) => ({
            value: sub.id_subcategory.toString(),
            label: sub.subcategory,
          }))
        );
      }
    } catch (error) {
      console.error('Error fetching subcategories:', error);
    }
  };

  const fetchSubprocessUsers = async (retry = 0) => {
    try {
      const response = await fetch('/api/help-desk/technical');

      if (response.ok) {
        const data: {
          id_subprocess_user_company: number;
          subprocess: string;
          id_company_user: number;
          name: string;
        }[] = await response.json();

        setTechnicals(
          data.map((item) => ({
            value: item.id_subprocess_user_company.toString(),
            label: item.name,
          }))
        );
      } else if (response.status === 500 && retry < 1) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return fetchSubprocessUsers(retry + 1);
      } else if (response.status !== 499) {
        console.error('fetchSubprocessUsers failed:', response.status);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (error instanceof Error && error.message === 'aborted') return;
      console.error('Error fetching subprocess users:', error);
    }
  };

  const fetchActivities = async (subcategoryId: string) => {
    try {
      const response = await fetch(`/api/help-desk/activities?subcategory_id=${subcategoryId}`);
      if (response.ok) {
        const data: Activity[] = await response.json();
        setActivities(
          data.map((act) => ({
            value: act.id_activity.toString(),
            label: act.activity,
          }))
        );
      }
    } catch (error) {
      console.error('Error fetching activities:', error);
    }
  };

  const fetchNotes = async () => {
    if (!ticket?.id_case) return;

    try {
      setLoadingNotes(true);
      const response = await fetch(`/api/help-desk/notes?id_case=${ticket.id_case}`);

      if (response.ok) {
        const data: Note[] = await response.json();
        setNotes(data);
      } else {
        console.error('Error al cargar notas');
      }
    } catch (error) {
      console.error('Error fetching notes:', error);
    } finally {
      setLoadingNotes(false);
    }
  };

  /**
   * Archivos recién subidos (id → archivo y momento de subida) que el listado de OneDrive aún
   * puede no devolver: se muestran igual durante 2 minutos para que no "desaparezcan".
   */
  const recentUploadsRef = useRef(new Map<string, { file: FolderFile; at: number }>());

  const withRecentUploads = (listed: FolderFile[]): FolderFile[] => {
    const listedIds = new Set(listed.map((f) => String(f.id)));
    const now = Date.now();
    const extras: FolderFile[] = [];
    for (const [id, entry] of recentUploadsRef.current) {
      if (listedIds.has(id) || now - entry.at > 120_000) recentUploadsRef.current.delete(id);
      else extras.push(entry.file);
    }
    return [...listed, ...extras];
  };

  const handleUploadComplete = (uploaded: UploadedFile) => {
    const item = uploaded.graphItem;
    if (item?.id) {
      const file: FolderFile = {
        id: item.id,
        name: item.name || uploaded.file.name,
        size: item.size ?? uploaded.file.size,
        lastModifiedDateTime: item.lastModifiedDateTime || new Date().toISOString(),
        webUrl: item.webUrl,
        ...(item['@microsoft.graph.downloadUrl']
          ? { '@microsoft.graph.downloadUrl': item['@microsoft.graph.downloadUrl'] }
          : {}),
      };
      recentUploadsRef.current.set(String(file.id), { file, at: Date.now() });
      setFolderContents((prev: FolderFile[]) =>
        prev.some((f) => String(f.id) === String(file.id)) ? prev : [...prev, file]
      );
    }
    // Confirmar con OneDrive cuando ya haya indexado el archivo.
    window.setTimeout(() => void fetchFolderContents(), 1500);
    window.setTimeout(() => void fetchFolderContents(), 5000);
  };

  // Botón de pruebas (solo testing/local): el archivo ya se borró en OneDrive, quitarlo de la lista.
  const handleTestAttachmentDeleted = (fileId: string) => {
    recentUploadsRef.current.delete(String(fileId));
    setFolderContents((prev) => prev.filter((f) => String(f.id) !== String(fileId)));
  };

  const fetchFolderContents = async () => {
    if (!ticket?.id_case) return;

    try {
      // Lista el servidor (Ticket-<id> en MA): el token de Graph no sale del servidor.
      const response = await fetch(
        `/api/requests-general/list-attachments?requestId=${encodeURIComponent(String(ticket.id_case))}&storagePath=MA&entityType=Ticket`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        files?: FolderFile[];
      };
      if (!response.ok) {
        throw new Error(data.error || `Error listando adjuntos (HTTP ${response.status})`);
      }
      setFolderContents(withRecentUploads(Array.isArray(data.files) ? data.files : []));
    } catch (error) {
      console.error('Error al listar los archivos de la carpeta:', error);
      setFolderContents(withRecentUploads([]));
    }
  };

  useEffect(() => {
    if (ticket?.id_case) {
      fetchFolderContents();
    }
  }, [ticket?.id_case]);

  const loadAssetCatalog = async () => {
    if (assetCatalogLoaded || loadingAssetCatalog) return;
    try {
      setLoadingAssetCatalog(true);
      const response = await fetch(ASSET_CATALOG_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const rows: Record<string, unknown>[] = Array.isArray(data) ? data : [];
      setAssetCatalog(rows.map(toAssetOption));
      setAssetCatalogLoaded(true);
    } catch (err) {
      console.error('Error loading asset catalog:', err);
      toast.error('No se pudieron cargar los activos.');
    } finally {
      setLoadingAssetCatalog(false);
    }
  };

  const fetchTicketAssets = async (caseId: number) => {
    try {
      const response = await fetch(TICKET_ASSETS_URL(caseId));
      if (!response.ok) {
        setAssignedAssetIds([]);
        return;
      }
      const data = await response.json();
      // The endpoint returns one row per assignment: [{ id, assetId }].
      const rows: { assetId?: unknown }[] = Array.isArray(data) ? data : [];
      const assetIds = Array.from(
        new Set(
          rows
            .map((row) => row?.assetId)
            .filter((assetId) => assetId !== null && assetId !== undefined)
            .map(String)
        )
      );
      setAssignedAssetIds(assetIds);
    } catch (err) {
      console.error('Error loading ticket assets:', err);
      setAssignedAssetIds([]);
    }
  };

  useEffect(() => {
    if (ticket?.id_case) {
      fetchTicketAssets(ticket.id_case);
    }
  }, [ticket?.id_case]);

  // The asset catalog (/api/assets) needs the Activos subprocess or the technician
  // role: requesters see the assigned assets by id ("Activo #id").
  useEffect(() => {
    if (canManageTickets && assignedAssetIds.length > 0) loadAssetCatalog();
  }, [canManageTickets, assignedAssetIds]);

  const openAssetModal = () => {
    setAssetModalOpened(true);
    loadAssetCatalog();
  };

  const handleSaveTicketAssets = async (assetIds: string[]) => {
    if (!ticket?.id_case) return;
    const payload = { caseId: ticket.id_case, assetIds: assetIds.map(Number) };
    try {
      setSavingAssets(true);
      const response = await fetch(SAVE_TICKET_ASSETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }
      setAssignedAssetIds(assetIds);
      setAssetModalOpened(false);
      toast.success('Activos asignados correctamente.');
    } catch (err) {
      console.error('Error saving ticket assets:', err, payload);
      toast.error(err instanceof Error ? err.message : 'No se pudieron guardar los activos asignados.');
    } finally {
      setSavingAssets(false);
    }
  };

  const assetById = new Map(assetCatalog.map((asset) => [asset.id, asset]));
  const assignedAssetOptions = assignedAssetIds.map((assetId) => {
    const asset = assetById.get(assetId);
    return { value: assetId, label: asset ? assetDisplayName(asset) : `Activo #${assetId}` };
  });
  const canAssignAssets = canManageTickets && !isTicketResolved();

  const handleAddNote = async () => {
    if (!newNote.trim() || !ticket?.id_case || !userId) return;

    try {
      const response = await fetch('/api/help-desk/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id_case: ticket.id_case,
          note: newNote.trim(),
          created_by: userId,
        }),
      });

      if (response.ok) {
        setNewNote('');
        await fetchNotes();

        if (noteData.notificarPorCorreo) {
          const recipients = selectedNoteEmails.map((email) => email.trim()).filter(Boolean);
          const invalid = recipients.filter((email) => !isValidEmail(email));
          if (recipients.length === 0) {
            toast.error('Agregue al menos un correo electrónico para notificar.');
          } else if (invalid.length > 0) {
            toast.error(`Correo(s) inválido(s): ${invalid.join(', ')}`);
          } else {
            await sendNoteEmailNotification(recipients.join('; '));
          }
        }

        setNoteData({ notificarPorCorreo: false, correo: '' });
        setSelectedNoteEmails([]);
      } else {
        const errorData = await response.json();
        console.error('Error al agregar nota:', errorData.error);
        toast.error(errorData.error || 'No se pudo agregar la nota');
      }
    } catch (error) {
      console.error('Error adding note:', error);
    }
  };

  const handleFormChange = (field: string, value: string) => {
    setTicket((prev) => {
      if (!prev) return prev;
      const updatedTicket = { ...prev, [field]: value };

      if (field === 'id_category' && value) {
        fetchSubcategories(value);
        updatedTicket.id_subcategory = '';
        updatedTicket.id_activity = '';
        setSubcategories([]);
        setActivities([]);
      } else if (field === 'id_subcategory' && value) {
        fetchActivities(value);
        updatedTicket.id_activity = '';
        setActivities([]);
      }

      return updatedTicket;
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
    if (!canManageTickets) return;
    setIsEditing(true);
    setUpdateMessage(null);
  };

  const handleCancelEditing = () => {
    if (originalTicket) {
      setTicket(originalTicket);
    }
    setIsEditing(false);
    setFormErrors({});
    setUpdateMessage(null);
  };

  const validateFields = (): boolean => {
    const errors: Record<string, string> = {};

    if (!ticket?.case_type) {
      errors.case_type = 'El tipo de caso es requerido';
    }
    if (!ticket?.priority) {
      errors.priority = 'La prioridad es requerida';
    }
    if (!ticket?.id_category) {
      errors.id_category = 'La categoría es requerida';
    }
    if (!ticket?.id_subcategory) {
      errors.id_subcategory = 'La subcategoría es requerida';
    }
    if (!ticket?.id_activity) {
      errors.id_activity = 'La actividad es requerida';
    }
    if (!ticket?.id_department) {
      errors.id_department = 'El departamento es requerido';
    }

    if (ticket?.email?.trim() && !isValidEmail(ticket.email)) {
      errors.email = 'Ingrese un correo electrónico válido';
    }

    if (resolutionData.estado) {
      if (!hasValidCriticalFields()) {
        errors.criticalFields =
          'Para resolver o cancelar el caso, debe modificar los siguientes campos: Técnico Asignado, Categoría, Subcategoría, Actividad y Prioridad.';
      }
    }

    if (resolutionData.notificarPorCorreo) {
      const recipients = selectedEmails.map((email) => email.trim()).filter(Boolean);
      if (recipients.length === 0) {
        errors.correo = 'Agregue al menos un correo electrónico para enviar la notificación';
      } else {
        const invalid = recipients.filter((email) => !isValidEmail(email));
        if (invalid.length > 0) {
          errors.correo = `Correo(s) inválido(s): ${invalid.join(', ')}`;
        }
      }
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const sendEmailNotification = async (recipients: string): Promise<boolean> => {
    if (!process.env.API_EMAIL) {
      console.error('Error: La variable de entorno API_EMAIL no está configurada');
      setUpdateMessage({
        type: 'error',
        text: 'Error de configuración: No se puede enviar la notificación por correo. Contacte al administrador.',
      });
      return false;
    }

    try {
      const message = `Actualización del Caso #${ticket?.id_case} - ${ticket?.subject_case}`;
      const emails = recipients;

      const table: Array<Record<string, string | number | undefined>> = [
        {
          'ID del Caso': ticket?.id_case,
          Asunto: ticket?.subject_case,
          Articulo: ticket?.activity,
          Departamento: ticket?.department,
          Empresa: ticket?.company,
          'Fecha de Creación': formatTicketDateTime(ticket?.creation_date, 'N/A'),
        },
      ];

      if (resolutionData.resolucion) {
        table.push({
          Resolución: resolutionData.resolucion,
        });
      }

      const outro = `Este es un mensaje automático del sistema de Mesa de Ayuda. El caso #${ticket?.id_case} ha sido actualizado. Si tiene alguna pregunta, por favor contacte al administrador del sistema.`;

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

  const sendNoteEmailNotification = async (recipients: string): Promise<boolean> => {
    if (!process.env.API_EMAIL) {
      console.error('Error: La variable de entorno API_EMAIL no está configurada');
      return false;
    }

    try {
      const message = `Nueva Nota en Caso #${ticket?.id_case} - ${ticket?.subject_case}`;
      const emails = recipients;

      const table: Array<Record<string, string | number | undefined>> = [
        {
          'ID del Caso': ticket?.id_case,
          Asunto: ticket?.subject_case,
          Nota: newNote,
          'Creado por': userName,
          'Fecha de Creación': formatTicketDateTime(ticket?.creation_date, 'N/A'),
        },
      ];

      const outro = `Este es un mensaje automático del sistema de Mesa de Ayuda. Se ha agregado una nueva nota al caso #${ticket?.id_case}. Si tiene alguna pregunta, por favor contacte al administrador del sistema.`;

      const result = await sendMessage(
        message,
        emails,
        table,
        outro,
        'https://farmalogica.com.co/imagenes/logos/logo20.png',
        []
      );

      console.log('Notificación por correo de nota enviada exitosamente:', result);
      return true;
    } catch (error) {
      console.error('Error al enviar la notificación por correo de nota:', error);
      return false;
    }
  };

  const hasValidCriticalFields = (): boolean => {
    if (!ticket) return false;

    const hasInvalidTechnical = ticket.id_technical === null;
    const hasInvalidCategory = ticket.id_category == '10';
    const hasInvalidSubcategory = ticket.id_subcategory == '288';
    const hasInvalidActivity = ticket.id_activity == '230';
    const hasInvalidPriority = ticket.priority === 'Sin Asignar';

    if (
      hasInvalidTechnical ||
      hasInvalidCategory ||
      hasInvalidSubcategory ||
      hasInvalidActivity ||
      hasInvalidPriority
    ) {
      return false;
    }

    return true;
  };

  const handleUpdateCase = async () => {
    if (!canManageTickets) return;
    if (!validateFields()) {
      return;
    }

    setIsUpdating(true);
    setUpdateMessage(null);

    try {
      // Los archivos ya se suben a Graph directamente desde el componente FileUpload
      // (autoUpload), por lo que aquí solo se actualiza el caso en la base de datos.
      const updateData = {
        id_case: ticket?.id_case,
        status: resolutionData.estado || ticket?.id_status_case,
        priority: ticket?.priority,
        case_type: ticket?.case_type,
        id_category: ticket?.id_category,
        place: ticket?.place,
        id_subcategory: ticket?.id_subcategory,
        id_activity: ticket?.id_activity,
        id_department: ticket?.id_department,
        id_technical: ticket?.id_technical,
        resolucion: resolutionData.resolucion,
        email: ticket?.email?.trim() || null,
      };

      const response = await fetch('/api/help-desk/update_ticket', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updateData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Error al actualizar el caso');
      }

      const result = await response.json();

      let emailSent = true;
      if (resolutionData.notificarPorCorreo) {
        const recipients = selectedEmails.map((email) => email.trim()).filter(Boolean);
        emailSent = await sendEmailNotification(recipients.join('; '));
      }

      if (emailSent) {
        setUpdateMessage({
          type: 'success',
          text: resolutionData.notificarPorCorreo
            ? 'Caso actualizado exitosamente y notificación por correo enviada'
            : 'Caso actualizado exitosamente',
        });
      }

      if (resolutionData.estado) {
        setTicket((prev) => {
          if (!prev) return null;
          const statusText = statusMap[resolutionData.estado] || prev.status;
          const statusId = parseInt(resolutionData.estado) || prev.id_status_case;
          const isClosing = statusId === 2 || statusId === 3;
          const isReopening = statusId === 1 || statusId === 4;
          return {
            ...prev,
            status: statusText,
            id_status_case: statusId,
            end_date: isClosing
              ? prev.end_date ?? ticketNowIso()
              : isReopening
                ? undefined
                : prev.end_date,
          };
        });
      }

      setOriginalTicket(ticket ? { ...ticket, email: ticket.email?.trim() || '' } : null);
      setIsEditing(false);

      if (ticket?.id_case) {
        syncTicketContactEmailInSession(ticket.id_case, ticket.email);
        setTicketsList((prev) =>
          prev.map((item) =>
            item.id_case === ticket.id_case
              ? { ...item, email: ticket.email?.trim() || undefined }
              : item
          )
        );
      }

      if (attachedFiles.length > 0) {
        setTimeout(() => fetchFolderContents(), 2000);
      }

      if (resolutionData.estado) {
        const closedStatus = parseInt(resolutionData.estado, 10);
        if (isClosedStatusId(closedStatus)) {
          showClosureNotification({
            type: 'ticket',
            id: ticket?.id_case,
            subject: ticket?.subject_case,
            status: closedStatus === 3 ? 'cancelled' : 'resolved',
            // Help desk tickets have no flow: they never belong to the SGC.
            celebrated: true,
          });
        }

        setResolutionData({
          ...resolutionData,
          estado: '',
          resolucion: '',
          notificarPorCorreo: false,
          correo: '',
        });
        setSelectedEmails([]);
        setShowResolution(false);
      }
    } catch (error) {
      console.error('Error updating case:', error);
      setUpdateMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Error al actualizar el caso',
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case 'alta':
        return 'red';
      case 'media':
        return 'yellow';
      case 'baja':
        return 'green';
      default:
        return 'gray';
    }
  };

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'abierto':
        return 'green';
      case 'en progreso':
        return 'blue';
      case 'cerrado':
        return 'gray';
      case 'resuelto':
        return 'teal';
      default:
        return 'gray';
    }
  };

  const getPriorityIcon = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case 'alta':
        return <IconFlag size={14} color='red' />;
      case 'media':
        return <IconFlag size={14} color='yellow' />;
      case 'baja':
        return <IconFlag size={14} color='green' />;
      default:
        return <IconFlag size={14} />;
    }
  };

  const breadcrumbItems = [
    { title: 'Procesos', href: '/process' },
    { title: 'Mesa de Ayuda', href: backPanelUrl },
    { title: 'Detalle del Caso', href: '#' },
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
          <Text size='lg' color='gray.6'>
            Cargando detalles del caso...
          </Text>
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
            onClick={() => router.push(backPanelUrl)}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver al Panel de Casos
          </Button>
        </Card>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className='app-canvas flex items-center justify-center'>
        <Card shadow='sm' p='xl' radius='md' withBorder className='max-w-md'>
          <Text size='lg' fw={500} mb='md' className='text-center'>
            Caso no encontrado
          </Text>
          <Button
            fullWidth
            onClick={() => router.push(backPanelUrl)}
            leftSection={<IconArrowLeft size={16} />}
          >
            Volver al Panel de Casos
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className='app-canvas'>
      <div className='max-w-6xl mx-auto py-4 sm:py-8 px-3 sm:px-6 lg:px-8'>
        {/* Header */}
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
                <IconTicket className='text-blue-6 shrink-0 w-5 h-5 sm:w-7 sm:h-7' />
                <span>Caso #{ticket.id_case}</span>
              </Title>
              <Text fz={{ base: 'sm', sm: 'md' }} c='dimmed'>
                {ticket.subject_case}
              </Text>
            </div>

            <Group gap='xs' wrap='wrap' className='shrink-0'>
              <Badge color={getStatusColor(ticket.status)} size='md' radius='sm' variant='light'>
                {ticket.status}
              </Badge>
              <Badge
                color={getPriorityColor(ticket.priority)}
                size='md'
                radius='sm'
                variant='light'
                leftSection={getPriorityIcon(ticket.priority)}
              >
                {ticket.priority}
              </Badge>
            </Group>
          </Flex>

          {isTicketResolved() && (
            <Alert icon={<IconCheck size={16} />} title='Caso Resuelto' color='teal' mb='4'>
              Este caso ha sido marcado como resuelto y no se puede modificar. Si necesita realizar
              cambios, contacte al administrador del sistema.
            </Alert>
          )}

          {ticketsList.length > 0 && (
            <Flex justify='space-between' align='center' mt='4'>
              <ActionIcon
                variant='subtle'
                size='lg'
                onClick={navigateToPreviousTicket}
                disabled={currentTicketIndex === 0}
                aria-label='Ticket Anterior'
              >
                <IconArrowLeft size={24} />
              </ActionIcon>

              <Text size='sm' color='gray.6'>
                {currentTicketIndex !== null ? `${currentTicketIndex + 1} de ${ticketsList.length}` : ''}
              </Text>

              <ActionIcon
                variant='subtle'
                size='lg'
                onClick={navigateToNextTicket}
                disabled={currentTicketIndex === ticketsList.length - 1}
                aria-label='Siguiente Ticket'
              >
                <IconArrowRight size={24} />
              </ActionIcon>
            </Flex>
          )}

        </Card>

        <Grid>
          <Grid.Col span={{ base: 12, lg: 8 }}>
            <Card shadow='sm' p='xl' radius='md' withBorder className='h-full'>
              <Title order={3} mb='md' className='flex items-center gap-2'>
                <IconNote size={20} />
                Detalles del Caso - {ticket.company}
              </Title>

              <Stack>
                <div>
                  <Text fw={600} mb='xs'>
                    Tipo de Solicitud
                  </Text>
                  <Select
                    data={['Incidente', 'Solicitud']}
                    value={ticket.case_type}
                    onChange={(val) => setTicket({ ...ticket, case_type: val ?? '' })}
                    leftSection={<IconTicket size={16} />}
                    disabled={!isEditing || isTicketResolved()}
                    error={formErrors.case_type}
                  />
                </div>

                <div>
                  <Text fw={600} mb='xs'>
                    Descripción del Caso
                  </Text>
                  <Card withBorder radius='md' p='md'>
                    <Text size='sm' className='whitespace-pre-line text-gray-700'>
                      {ticket.description}
                    </Text>
                  </Card>
                </div>

                <Divider />

                {/* Notas del caso */}
                <Card shadow='sm' p='lg' radius='md' withBorder>
                  <Title order={4} mb='md' className='flex items-center gap-2'>
                    <IconNote size={18} className='text-blue-6' />
                    Notas del Caso
                  </Title>

                  {notes.length > 0 ? (
                    <div className='max-h-40 overflow-y-auto border border-gray-200 rounded-md p-3 mb-3 bg-gray-50'>
                      <Stack gap='xs'>
                        {notes.map((note) => (
                          <div
                            key={note.id_note}
                            className='border-b border-gray-200 pb-2 last:border-b-0'
                          >
                            <Text size='sm' className='text-gray-700 mb-1'>
                              {note.note}
                            </Text>
                            <div className='flex justify-between items-center'>
                              <Text size='xs' color='gray.6'>
                                Creado por: {note.createdBy}
                              </Text>
                              {parseTicketDate(note.creation_date) && (
                                <Text size='xs' color='gray.6'>
                                  {new Intl.DateTimeFormat('es-CO', {
                                    day: 'numeric',
                                    month: 'long',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: true,
                                  }).format(
                                    new Date(
                                      parseTicketDate(note.creation_date)!.getTime() + 5 * 60 * 60 * 1000 // +5 horas
                                    )
                                  )}
                                </Text>
                              )}
                            </div>
                          </div>
                        ))}
                      </Stack>
                    </div>
                  ) : (
                    <Text size='sm' color='dimmed' mb='xs'>
                      {loadingNotes ? 'Cargando notas...' : 'No hay notas registradas.'}
                    </Text>
                  )}

                  <Stack gap='sm'>
                    <Textarea
                      placeholder='Escribe una nota...'
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      minRows={2}
                      disabled={!userId || loadingUserId || isTicketResolved()}
                    />
                    <Checkbox
                      label='¿Notificar por correo electrónico?'
                      checked={noteData.notificarPorCorreo}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        if (checked) {
                          const contactEmail = ticket.email?.trim();
                          const defaults =
                            contactEmail && isValidEmail(contactEmail) ? [contactEmail] : [];
                          setSelectedNoteEmails(defaults);
                          setNoteData({
                            notificarPorCorreo: true,
                            correo: defaults.join('; '),
                          });
                        } else {
                          setSelectedNoteEmails([]);
                          setNoteData({ notificarPorCorreo: false, correo: '' });
                        }
                      }}
                      disabled={!userId || loadingUserId || isTicketResolved()}
                      mb='sm'
                    />
                    {noteData.notificarPorCorreo && (
                      <TagsInput
                        label='Correos electrónicos'
                        placeholder='Escribe o selecciona correos y presiona Enter'
                        description='Puedes agregar varios correos. Selecciona de la lista o escribe uno nuevo.'
                        data={availableEmails}
                        value={selectedNoteEmails}
                        onChange={(values) => {
                          setSelectedNoteEmails(values);
                          setNoteData({
                            ...noteData,
                            correo: values.join('; '),
                          });
                        }}
                        clearable
                        disabled={loadingUsers || isTicketResolved()}
                        leftSection={<IconAt size={16} />}
                        mb='sm'
                      />
                    )}
                    <Group justify='flex-end'>
                      <ActionIcon
                        variant='filled'
                        color='blue'
                        onClick={handleAddNote}
                        disabled={!userId || loadingUserId || !newNote.trim() || isTicketResolved()}
                      >
                        <IconCheck size={16} />
                      </ActionIcon>
                    </Group>
                  </Stack>
                  {isTicketResolved() && (
                    <Text size='xs' color='dimmed' mt='xs'>
                      No se pueden agregar notas a casos resueltos.
                    </Text>
                  )}
                  {(!userId || loadingUserId) && !isTicketResolved() && (
                    <Text size='xs' color='orange.6' mt='xs'>
                      {loadingUserId
                        ? 'Cargando información del usuario...'
                        : 'No se pudo identificar al usuario actual'}
                    </Text>
                  )}
                </Card>

                <Divider />

                {/* Resolución del caso */}
                <Card shadow='sm' p='lg' radius='md' withBorder>
                  <Group justify='space-between' mb='md'>
                    <Title order={4} className='flex items-center gap-2'>
                      <IconCheck size={18} className='text-green-6' />
                      Resolución del Caso
                    </Title>
                    {!isTicketResolved() && canManageTickets && (
                      <ActionIcon variant='subtle' onClick={() => setShowResolution(!showResolution)}>
                        {showResolution ? <IconX size={16} /> : <IconCheck size={16} />}
                      </ActionIcon>
                    )}
                  </Group>

                  {/* Mostrar información de resolución si el caso está resuelto */}
                  {isTicketResolved() && (
                    <Card withBorder radius='md' p='md' bg='teal.0' mb='md'>
                      <Stack gap='sm'>
                        <Text fw={600}>Información de Resolución</Text>
                        <Text size='sm' className='whitespace-pre-line text-gray-700'>
                          {ticket.resolution}
                        </Text>
                        {ticket.end_date && (
                          <Text size='xs'>
                            Fecha de resolución: {formatTicketDateTime(ticket.end_date)}
                          </Text>
                        )}
                      </Stack>
                    </Card>
                  )}

                  {!isTicketResolved() && canManageTickets && showResolution && (
                    <Stack>
                      <Select
                        label='Estado del caso'
                        placeholder='Selecciona estado'
                        data={[
                          { value: '2', label: 'Resuelto' },
                          { value: '3', label: 'Cancelado' },
                        ]}
                        value={resolutionData.estado}
                        onChange={(val) =>
                          setResolutionData({ ...resolutionData, estado: val || '' })
                        }
                        error={formErrors.estado}
                        disabled={!isEditing}
                      />
                      {formErrors.criticalFields && (
                        <Alert icon={<IconAlertCircle size={16} />} title='Error' color='red'>
                          {formErrors.criticalFields}
                        </Alert>
                      )}
                      <Checkbox
                        label='¿Notificar por correo electrónico?'
                        checked={resolutionData.notificarPorCorreo}
                        onChange={(e) => {
                          const checked = e.currentTarget.checked;
                          if (checked) {
                            const contactEmail = ticket.email?.trim();
                            const defaults =
                              contactEmail && isValidEmail(contactEmail) ? [contactEmail] : [];
                            setSelectedEmails(defaults);
                            setResolutionData({
                              ...resolutionData,
                              notificarPorCorreo: true,
                              correo: defaults.join('; '),
                            });
                          } else {
                            setSelectedEmails([]);
                            setResolutionData({
                              ...resolutionData,
                              notificarPorCorreo: false,
                              correo: '',
                            });
                          }
                        }}
                        disabled={!isEditing}
                        mb='sm'
                      />
                      {resolutionData.notificarPorCorreo && (
                        <TagsInput
                          label='Correos electrónicos'
                          placeholder='Escribe o selecciona correos y presiona Enter'
                          description='Puedes agregar varios correos. Selecciona de la lista o escribe uno nuevo.'
                          data={availableEmails}
                          value={selectedEmails}
                          onChange={(values) => {
                            setSelectedEmails(values);
                            setResolutionData({
                              ...resolutionData,
                              correo: values.join('; '),
                            });
                          }}
                          clearable
                          disabled={!isEditing || loadingUsers}
                          leftSection={<IconAt size={16} />}
                          error={formErrors.correo}
                          mb='sm'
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
                        autosize
                        minRows={6}
                        maxRows={15}
                        error={formErrors.resolucion}
                        disabled={!isEditing}
                      />
                    </Stack>
                  )}
                </Card>
              </Stack>
            </Card>
          </Grid.Col>

          <Grid.Col span={{ base: 12, lg: 4 }}>
            <Stack gap='md'>
              {/* Información General */}
              <Card shadow='sm' p='lg' radius='md' withBorder>
                <Title order={4} mb='md' className='flex items-center gap-2'>
                  <IconCalendar size={18} />
                  Información General
                </Title>

                <Stack gap='sm'>
                  <div>
                    <Text size='sm' color='gray.6'>
                      Fecha de Creación
                    </Text>
                    <Text fw={500}>
                      {formatTicketDateTime(ticket.creation_date)}
                    </Text>
                  </div>

                  {ticket.end_date && (
                    <div>
                      <Text size='sm' color='gray.6'>
                        Fecha de Cierre
                      </Text>
                      <Text fw={500}>{formatTicketDateTime(ticket.end_date)}</Text>
                    </div>
                  )}

                  <div>
                    <Text size='sm' color='gray.6'>
                      Departamento
                    </Text>
                    <Select
                      data={departments}
                      value={ticket.id_department?.toString() || ''}
                      onChange={(val) => setTicket({ ...ticket, id_department: val ?? '' })}
                      leftSection={<IconBuilding size={16} />}
                      disabled={!isEditing || loadingOptions || isTicketResolved()}
                      error={formErrors.id_department}
                    />
                  </div>

                  <div>
                    <Text size='sm' color='gray.6'>
                      Sitio
                    </Text>
                    <Select
                      data={[
                        { value: 'Administrativa', label: 'Administrativa' },
                        { value: 'Planta', label: 'Planta' },
                        { value: 'Celta', label: 'Celta' },
                      ]}
                      value={ticket.place || ''}
                      onChange={(val) => setTicket({ ...ticket, place: val ?? '' })}
                      leftSection={<IconBuilding size={16} />}
                      disabled={!isEditing || isTicketResolved()}
                    />
                  </div>

                  <div>
                    <Text size='sm' color='gray.6'>
                      Técnico Asignado
                    </Text>
                    <Select
                      data={technicals}
                      value={ticket.id_technical?.toString() || ''}
                      onChange={(val) => setTicket({ ...ticket, id_technical: val ?? '' })}
                      leftSection={<IconUser size={16} />}
                      disabled={!isEditing || loadingOptions || isTicketResolved()}
                      clearable
                      placeholder='Sin asignar'
                    />
                  </div>

                  <div>
                    <Text size='sm' color='gray.6'>
                      Activos Asignados
                    </Text>
                    <MultiSelect
                      data={assignedAssetOptions}
                      value={assignedAssetIds}
                      readOnly
                      placeholder={assignedAssetIds.length ? undefined : 'Sin activos asignados'}
                      leftSection={<IconDeviceLaptop size={16} />}
                      onClick={canAssignAssets ? openAssetModal : undefined}
                      styles={{ input: { cursor: canAssignAssets ? 'pointer' : 'default' } }}
                    />
                    {canAssignAssets && (
                      <Button
                        variant='light'
                        size='xs'
                        mt='xs'
                        leftSection={<IconDeviceLaptop size={14} />}
                        onClick={openAssetModal}
                      >
                        Asignar activos
                      </Button>
                    )}
                  </div>
                </Stack>
              </Card>

              <AssignAssetsModal
                opened={assetModalOpened}
                onClose={() => setAssetModalOpened(false)}
                assets={assetCatalog}
                loading={loadingAssetCatalog}
                saving={savingAssets}
                initialSelectedIds={assignedAssetIds}
                onSave={handleSaveTicketAssets}
              />

              {/* Categorización */}
              <Card shadow='sm' p='lg' radius='md' withBorder>
                <Title order={4} mb='md' className='flex items-center gap-2'>
                  <IconFilter size={18} />
                  Categorización
                </Title>

                <Stack gap='sm'>
                  <Select
                    label='Categoría'
                    data={categories}
                    value={ticket.id_category?.toString() || ''}
                    onChange={(val) => handleFormChange('id_category', val ?? '')}
                    leftSection={<IconFilter size={16} />}
                    disabled={!isEditing || loadingOptions || isTicketResolved()}
                    error={formErrors.id_category}
                  />
                  <Select
                    label='Subcategoría'
                    data={subcategories}
                    value={ticket.id_subcategory?.toString() || ''}
                    onChange={(val) => handleFormChange('id_subcategory', val ?? '')}
                    leftSection={<IconFilter size={16} />}
                    disabled={
                      !isEditing || !ticket.id_category || loadingOptions || isTicketResolved()
                    }
                    error={formErrors.id_subcategory}
                  />
                  <Select
                    label='Actividad'
                    data={activities}
                    value={ticket.id_activity?.toString() || ''}
                    onChange={(val) => handleFormChange('id_activity', val ?? '')}
                    leftSection={<IconFilter size={16} />}
                    disabled={
                      !isEditing ||
                      !ticket.id_subcategory ||
                      loadingOptions ||
                      isTicketResolved()
                    }
                    error={formErrors.id_activity}
                  />
                  <Select
                    label='Prioridad'
                    data={['Baja', 'Media', 'Alta']}
                    value={ticket.priority}
                    onChange={(val) => setTicket({ ...ticket, priority: val ?? '' })}
                    leftSection={<IconFlag size={16} />}
                    disabled={!isEditing || isTicketResolved()}
                    error={formErrors.priority}
                  />
                </Stack>
              </Card>

              {/* Contacto del solicitante */}
              <Card shadow='sm' p='lg' radius='md' withBorder>
                <Title order={4} mb='md' className='flex items-center gap-2'>
                  <IconAt size={18} />
                  Contacto del solicitante
                </Title>

                <TextInput
                  label='Correo electrónico'
                  placeholder={CONTACT_EMAIL_PLACEHOLDER}
                  type='email'
                  value={ticket.email ?? ''}
                  onChange={(e) => {
                    const nextEmail = e.target.value;
                    setTicket((prev) => (prev ? { ...prev, email: nextEmail } : prev));
                  }}
                  leftSection={<IconAt size={16} />}
                  disabled={!isEditing || isTicketResolved()}
                  error={formErrors.email}
                  description='Correo de la persona relacionada con el caso. Se usa para las notificaciones por email.'
                />
              </Card>
            </Stack>
          </Grid.Col>
        </Grid>

        {/* File Attachments */}
        <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
          <Title order={3} mb='md' className='flex items-center gap-2'>
            <IconUpload size={20} />
            Archivos Adjuntos
          </Title>

          {/* Archivos existentes */}
          {folderContents.length > 0 && (
            <Stack gap='sm' mb='md'>
              <Text size='sm' fw={500}>
                Archivos existentes en el ticket ({folderContents.length})
              </Text>
              {folderContents.map((file: FolderFile) => (
                <Card key={file.id} withBorder p='sm'>
                  <Flex align='center' gap='sm'>
                    <Box c='blue'>
                      {file.name.toLowerCase().endsWith('.pdf') && <IconFileText size={20} />}
                      {(file.name.toLowerCase().endsWith('.doc') ||
                        file.name.toLowerCase().endsWith('.docx')) && <IconFileText size={20} />}
                      {(file.name.toLowerCase().endsWith('.xls') ||
                        file.name.toLowerCase().endsWith('.xlsx')) && (
                        <IconFileSpreadsheet size={20} />
                      )}
                      {(file.name.toLowerCase().endsWith('.png') ||
                        file.name.toLowerCase().endsWith('.jpg') ||
                        file.name.toLowerCase().endsWith('.jpeg')) && <IconPhoto size={20} />}
                      {!file.name
                        .toLowerCase()
                        .match(/\.(pdf|doc|docx|xls|xlsx|png|jpg|jpeg)$/) && <IconFile size={20} />}
                    </Box>
                    <Box style={{ flex: 1 }}>
                      <Text size='sm' fw={500} lineClamp={1}>
                        {file.name}
                      </Text>
                      <Text size='xs' c='dimmed'>
                        {file.size ? formatFileSize(file.size) : 'Tamaño desconocido'}
                      </Text>
                      {file.lastModifiedDateTime && (
                        <Text size='xs' c='dimmed'>
                          Subido: {new Date(file.lastModifiedDateTime).toLocaleDateString('es-CO')}
                        </Text>
                      )}
                    </Box>
                    <Group gap='xs'>
                      <Badge color='teal' size='sm'>
                        Almacenado
                      </Badge>
                      {file.webUrl ? (
                        <Tooltip label='Ver en línea (sin descargar)'>
                          <ActionIcon
                            variant='subtle'
                            color='blue'
                            size='sm'
                            component='a'
                            href={file.webUrl}
                            target='_blank'
                            rel='noopener noreferrer'
                            aria-label={`Ver en línea ${file.name}`}
                          >
                            <IconEye size={16} />
                          </ActionIcon>
                        </Tooltip>
                      ) : null}
                      {file['@microsoft.graph.downloadUrl'] || file.webUrl ? (
                        <Tooltip label='Descargar'>
                          <ActionIcon
                            variant='subtle'
                            color='blue'
                            size='sm'
                            component='a'
                            href={file['@microsoft.graph.downloadUrl'] || file.webUrl}
                            target='_blank'
                            rel='noopener noreferrer'
                            aria-label={`Descargar archivo ${file.name}`}
                          >
                            <IconDownload size={16} />
                          </ActionIcon>
                        </Tooltip>
                      ) : null}
                      <TestAttachmentDeleteButton
                        requestId={ticket.id_case}
                        fileId={String(file.id)}
                        fileName={file.name}
                        storagePath='MA'
                        entityType='Ticket'
                        onDeleted={handleTestAttachmentDeleted}
                      />
                    </Group>
                  </Flex>
                </Card>
              ))}
            </Stack>
          )}

          <FileUpload
            ticketId={ticket.id_case}
            onFilesChange={setAttachedFiles}
            onUploadComplete={handleUploadComplete}
            disabled={!canManageTickets || isTicketResolved()}
          />
        </Card>

        {/* Actions */}
        <Card shadow='sm' p='lg' radius='md' withBorder mt='6'>
          {/* Mensaje de actualización */}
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
            <Group>
              {canManageTickets &&
                (!isEditing ? (
                  <Button
                    color='blue'
                    onClick={handleStartEditing}
                    leftSection={<IconTicket size={16} />}
                    disabled={isTicketResolved()}
                  >
                    Editar Caso
                  </Button>
                ) : (
                  <>
                    <Button
                      color='green'
                      onClick={handleUpdateCase}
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
                ))}
              {canManageTickets && isTicketResolved() && (
                <Text size='sm' color='dimmed'>
                  Los casos resueltos no se pueden modificar.
                </Text>
              )}
            </Group>

            <Button
              variant='outline'
              onClick={() => router.push(backPanelUrl)}
              leftSection={<IconArrowLeft size={16} />}
            >
              {cameFromTicketsPanel || canManageTickets ? 'Volver al Panel' : 'Volver a Mis tickets'}
            </Button>
          </Group>
        </Card>
      </div>
    </div>
  );
}

export default function TicketsViewBoardPage() {
  return (
    <Suspense fallback={<div>Cargando..</div>}>
      <ViewTicketPage />
    </Suspense>
  );
}
