'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  FileButton,
  Group,
  Modal,
  ScrollArea,
  Select,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconDeviceFloppy, IconDownload, IconEdit, IconFileSpreadsheet, IconPlus, IconSearch, IconShieldLock, IconTrash } from '@tabler/icons-react';
import { VPN_HEADERS, VPN_USERNAME_MAX, readVpnSheet, vpnStateLabel, type VpnSheet, type VpnUser } from '../../lib/it-dashboard/vpnUsers';
import { ErrorAlert, messageOf, send } from './SoftwareListModal';
import { formatNumber } from './assetFormat';

const API = '/api/it-dashboard/software/vpn-users';
const COMBOBOX = { zIndex: 600, withinPortal: true } as const;
const MODAL_Z = 400;
/** Rows drawn at once; the search reaches all of them. */
const VISIBLE_ROWS = 200;
const MAX_FILE_MB = 5;

type Company = { id: number; name: string };

/** Text of an Excel cell: plain, rich text, link or formula. */
function cellText(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  const v = value as { text?: unknown; result?: unknown; richText?: Array<{ text: string }> };
  if (v.richText) return v.richText.map((r) => r.text).join('');
  if (v.text != null) return cellText(v.text);
  return v.result != null ? cellText(v.result) : '';
}

function UserForm({
  user,
  companies,
  defaultCompanyId,
  onSaved,
}: {
  user: VpnUser | null;
  companies: Company[];
  defaultCompanyId: number | null;
  onSaved: (text: string) => void;
}) {
  const company = user?.companyId ?? defaultCompanyId;
  const [username, setUsername] = useState(user?.username ?? '');
  const [companyId, setCompanyId] = useState<string | null>(company == null ? null : String(company));
  const [state, setState] = useState(user && !user.enabled ? 'disabled' : 'enabled');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = { username, companyId: Number(companyId), enabled: state === 'enabled' };
      await send(API, user ? 'PUT' : 'POST', user ? { id: user.id, ...body } : body);
      onSaved(user ? 'Cambios guardados.' : 'Usuario VPN registrado.');
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      {error ? <ErrorAlert text={error} /> : null}
      <TextInput label='Usuario' required value={username} maxLength={VPN_USERNAME_MAX} onChange={(e) => setUsername(e.currentTarget.value)} />
      <Select
        label='Empresa'
        required
        placeholder='Elija'
        data={companies.map((c) => ({ value: String(c.id), label: c.name }))}
        value={companyId}
        onChange={setCompanyId}
        searchable
        comboboxProps={COMBOBOX}
      />
      <Select
        label='Estado'
        required
        data={[
          { value: 'enabled', label: vpnStateLabel(true) },
          { value: 'disabled', label: vpnStateLabel(false) },
        ]}
        value={state}
        onChange={(v) => setState(v ?? 'enabled')}
        allowDeselect={false}
        comboboxProps={COMBOBOX}
      />
      <Group justify='flex-end'>
        <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => void save()} loading={saving} disabled={!username.trim() || !companyId}>
          {user ? 'Guardar cambios' : 'Registrar'}
        </Button>
      </Group>
    </Stack>
  );
}

/** Reads the Excel file in the browser, shows what will be imported and sends only the valid rows. */
function ImportForm({ companies, defaultCompanyId, onSaved }: { companies: Company[]; defaultCompanyId: number | null; onSaved: (text: string) => void }) {
  const [sheet, setSheet] = useState<VpnSheet | null>(null);
  const [fileName, setFileName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const downloadTemplate = async () => {
    setError(null);
    try {
      const { default: ExcelJS } = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Usuarios VPN');
      ws.addRow([...VPN_HEADERS]);
      ws.getRow(1).font = { bold: true };
      ws.addRow(['usuario.ejemplo', companies[0]?.name ?? '', vpnStateLabel(true)]);
      ws.columns.forEach((c) => {
        c.width = 30;
      });
      const buffer = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'plantilla-usuarios-vpn.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo generar la plantilla.');
    }
  };

  const readFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setSheet(null);
    setFileName(file.name);
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setError(`El archivo supera ${MAX_FILE_MB} MB.`);
      return;
    }
    try {
      const { default: ExcelJS } = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const cells: string[][] = [];
      for (let r = 1; r <= (ws?.rowCount ?? 0); r++) {
        const line: string[] = [];
        for (let c = 1; c <= ws.columnCount; c++) line.push(cellText(ws.getRow(r).getCell(c).value));
        cells.push(line);
      }
      const result = readVpnSheet(cells, companies, defaultCompanyId);
      if ('error' in result) setError(result.error);
      else setSheet(result);
    } catch {
      setError('No se pudo leer el archivo. Debe ser un Excel .xlsx; puede usar la plantilla.');
    }
  };

  const run = async () => {
    if (!sheet) return;
    setSaving(true);
    setError(null);
    try {
      const r = await send(API, 'POST', { action: 'import', rows: sheet.valid });
      onSaved(`Importación lista: ${r.created ?? 0} nuevos, ${r.updated ?? 0} con estado actualizado y ${r.unchanged ?? 0} sin cambios.`);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Stack gap='sm'>
      <Text size='sm' c='dimmed'>
        El archivo debe tener las columnas Usuario, Empresa y Estado. Si el usuario ya existe en la empresa, solo se actualiza su estado.
      </Text>
      <Group gap='xs'>
        <Button variant='light' leftSection={<IconDownload size={16} />} onClick={() => void downloadTemplate()}>
          Descargar plantilla
        </Button>
        <FileButton onChange={(f) => void readFile(f)} accept='.xlsx'>
          {(props) => (
            <Button {...props} variant='default' leftSection={<IconFileSpreadsheet size={16} />}>
              Elegir archivo
            </Button>
          )}
        </FileButton>
        <Text size='xs' c='dimmed'>
          {fileName}
        </Text>
      </Group>
      {error ? <ErrorAlert text={error} /> : null}
      {sheet ? (
        <>
          <Text size='sm' fw={600}>
            {`${formatNumber(sheet.valid.length)} para importar · ${formatNumber(sheet.errors.length)} con error`}
          </Text>
          {sheet.errors.length ? (
            <Alert color='orange' variant='light' title='Estas filas no se importarán'>
              <ScrollArea.Autosize mah={180} type='auto'>
                {sheet.errors.map((e) => (
                  <Text key={e.row} size='xs'>{`Fila ${e.row}: ${e.error}`}</Text>
                ))}
              </ScrollArea.Autosize>
            </Alert>
          ) : null}
        </>
      ) : null}
      <Group justify='flex-end'>
        <Button leftSection={<IconCheck size={16} />} onClick={() => void run()} loading={saving} disabled={!sheet?.valid.length}>
          {`Importar${sheet?.valid.length ? ` (${formatNumber(sheet.valid.length)})` : ''}`}
        </Button>
      </Group>
    </Stack>
  );
}

/** «USUARIOS VPN» section of the Software list (2026-12-23): user, company and state. */
export default function VpnUsersSection({ companyId, companies }: { companyId: number | null; companies: Company[] }) {
  const [users, setUsers] = useState<VpnUser[] | null>(null);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'form'; user: VpnUser | null } | { mode: 'import' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const j = await send(`${API}${companyId == null ? '' : `?company=${companyId}`}`, 'GET');
      setUsers((j.users ?? []) as VpnUser[]);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSaved = (text: string) => {
    setDialog(null);
    setNotice(text);
    void load();
  };

  const remove = async (u: VpnUser) => {
    if (!window.confirm(`¿Eliminar a «${u.username}» de los usuarios VPN de ${u.company}? Solo se borra de este listado, no de la VPN.`)) return;
    setDeletingId(u.id);
    setError(null);
    try {
      await send(`${API}?id=${u.id}`, 'DELETE');
      onSaved('Usuario eliminado.');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setDeletingId(null);
    }
  };

  const q = query.trim().toLowerCase();
  const filtered = (users ?? []).filter(
    (u) => (!q || `${u.username} ${u.company}`.toLowerCase().includes(q)) && (!state || u.enabled === (state === 'enabled'))
  );
  const enabledCount = (users ?? []).filter((u) => u.enabled).length;

  return (
    <Stack gap={6}>
      <Group justify='space-between' gap='xs'>
        <Group gap='xs'>
          <ThemeIcon size='sm' radius='md' variant='light' color='indigo'>
            <IconShieldLock size={14} />
          </ThemeIcon>
          <Title order={6} c='indigo'>
            USUARIOS VPN
          </Title>
          <Badge size='xs' variant='light' color='indigo'>
            {users?.length ?? 0}
          </Badge>
          {users?.length ? (
            <Text size='xs' c='dimmed'>
              {`${formatNumber(enabledCount)} habilitados · ${formatNumber(users.length - enabledCount)} deshabilitados`}
            </Text>
          ) : null}
        </Group>
        <Group gap='xs'>
          <Button size='compact-xs' variant='light' leftSection={<IconFileSpreadsheet size={12} />} onClick={() => setDialog({ mode: 'import' })}>
            Importar Excel
          </Button>
          <Button size='compact-xs' leftSection={<IconPlus size={12} />} onClick={() => setDialog({ mode: 'form', user: null })}>
            Registrar usuario
          </Button>
        </Group>
      </Group>
      {error ? <ErrorAlert text={error} /> : null}
      {notice ? (
        <Alert icon={<IconCheck size={18} />} color='teal' variant='light' p='xs' withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      ) : null}
      {!users ? (
        error ? null : <Skeleton height={60} />
      ) : !users.length ? (
        <Text size='xs' c='dimmed' pl='xs'>
          No hay usuarios VPN registrados.
        </Text>
      ) : (
        <>
          <Group gap='xs'>
            <TextInput
              size='xs'
              placeholder='Buscar usuario o empresa'
              aria-label='Buscar usuario VPN'
              leftSection={<IconSearch size={12} />}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              style={{ flex: 1 }}
            />
            <Select
              size='xs'
              placeholder='Todos los estados'
              aria-label='Filtrar por estado'
              data={[
                { value: 'enabled', label: vpnStateLabel(true) },
                { value: 'disabled', label: vpnStateLabel(false) },
              ]}
              value={state}
              onChange={setState}
              clearable
              w={170}
              comboboxProps={COMBOBOX}
            />
          </Group>
          <ScrollArea.Autosize mah={320} type='auto'>
            <Table fz='xs' striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Usuario</Table.Th>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th w={70} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filtered.slice(0, VISIBLE_ROWS).map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>{u.username}</Table.Td>
                    <Table.Td>{u.company}</Table.Td>
                    <Table.Td>
                      <Badge size='xs' variant='light' color={u.enabled ? 'teal' : 'red'}>
                        {vpnStateLabel(u.enabled)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap='nowrap'>
                        <Tooltip label='Editar' withArrow>
                          <ActionIcon size='sm' variant='subtle' aria-label={`Editar ${u.username}`} onClick={() => setDialog({ mode: 'form', user: u })}>
                            <IconEdit size={15} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label='Eliminar' withArrow>
                          <ActionIcon
                            size='sm'
                            variant='subtle'
                            color='red'
                            aria-label={`Eliminar ${u.username}`}
                            loading={deletingId === u.id}
                            onClick={() => void remove(u)}
                          >
                            <IconTrash size={15} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
          {filtered.length > VISIBLE_ROWS ? (
            <Text size='xs' c='dimmed'>{`Se muestran ${VISIBLE_ROWS} de ${formatNumber(filtered.length)}. Use la búsqueda para ver los demás.`}</Text>
          ) : null}
        </>
      )}
      <Modal
        opened={dialog != null}
        onClose={() => setDialog(null)}
        title={dialog?.mode === 'import' ? 'Importar usuarios VPN' : dialog?.mode === 'form' && dialog.user ? 'Editar usuario VPN' : 'Registrar usuario VPN'}
        size={dialog?.mode === 'import' ? 'lg' : 'md'}
        radius='md'
        centered
        zIndex={MODAL_Z}
      >
        {dialog?.mode === 'form' ? (
          <UserForm user={dialog.user} companies={companies} defaultCompanyId={companyId} onSaved={onSaved} />
        ) : dialog?.mode === 'import' ? (
          <ImportForm companies={companies} defaultCompanyId={companyId} onSaved={onSaved} />
        ) : null}
      </Modal>
    </Stack>
  );
}
