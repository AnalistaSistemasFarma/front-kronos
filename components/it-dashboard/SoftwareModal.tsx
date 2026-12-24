'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Grid,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  ActionIcon,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCopy,
  IconTrash,
  IconBell,
  IconCheck,
  IconDeviceFloppy,
  IconLicense,
  IconListCheck,
  IconMail,
  IconPlus,
  IconX,
} from '@tabler/icons-react';
import {
  GENERATION_PERIODS,
  LICENSE_TYPE_GROUPS,
  SOFTWARE_CATEGORIES,
  categoryLabel,
  hasNoPurchase,
  hasRenewals,
  MAX_NOTIFY_EMAILS,
  isEmail,
  nextGenerationDate,
  SOFTWARE_KINDS,
  SOFTWARE_TEXT_LIMITS,
  expiryState,
  softwareTotalCost,
  type SoftwareInput,
  type SoftwareItem,
} from '../../lib/it-dashboard/software';
import ChangeControlPanel from './ChangeControlPanel';
import ExpiryCalendar from './ExpiryCalendar';
import SoftwareUpdatesPanel from './SoftwareUpdatesPanel';
import AssetAttachmentsPanel from './AssetAttachmentsPanel';
import SoftwareSections from './SoftwareSections';
import SoftwareBaselineModal from './SoftwareBaselineModal';
import VpnUsersSection from './VpnUsersSection';
import DuplicateDialog from './DuplicateDialog';
import InHouseAppsPanel from './InHouseAppsPanel';

type FieldErrors = Partial<Record<keyof SoftwareInput, string>>;
type FormState = Omit<SoftwareInput, 'companyId' | 'kind' | 'licenses' | 'cost' | 'areaId' | 'generationMonths'> & {
  companyId: string;
  kind: string;
  areaId: string;
  generationMonths: string;
  licenses: number | string;
  cost: number | string;
};

const EMPTY_FORM: FormState = {
  companyId: '',
  kind: 'software',
  description: '',
  provider: '',
  purchaseDate: '',
  expirationDate: '',
  licenses: '',
  assignedTo: '',
  cost: '',
  licenseType: '',
  notifyEmails: [],
  platformEmail: '',
  category: '',
  providerUrl: '',
  version: '',
  lastUpdateDate: '',
  areaId: '',
  generationDate: '',
  generationMonths: '',
};

/**
 * «Correos de notificación»: one input + «Agregar» button, and the added
 * e-mails below as removable chips (several allowed, up to MAX_NOTIFY_EMAILS).
 */
function NotifyEmailsField({
  value,
  onChange,
  error,
}: {
  value: string[];
  onChange: (list: string[]) => void;
  error?: string;
}) {
  const [draft, setDraft] = useState('');
  const [local, setLocal] = useState<string | null>(null);

  const add = () => {
    const parts = draft
      .split(/[,;\s]+/)
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length) return;
    const bad = parts.find((p) => !isEmail(p));
    if (bad) {
      setLocal(`Correo no válido: ${bad}`);
      return;
    }
    const next = Array.from(new Set([...value, ...parts]));
    if (next.length > MAX_NOTIFY_EMAILS) {
      setLocal(`Máximo ${MAX_NOTIFY_EMAILS} correos`);
      return;
    }
    onChange(next);
    setDraft('');
    setLocal(null);
  };

  return (
    <Stack gap={6}>
      <Group gap='xs' align='flex-end' wrap='nowrap'>
        <TextInput
          label='Correos de notificación'
          description='Se les envía un aviso 30, 15 y 5 días antes del vencimiento. Puede agregar varios.'
          placeholder='correo@empresa.com'
          leftSection={<IconBell size={16} />}
          value={draft}
          error={local ?? error}
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            setLocal(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          style={{ flex: 1 }}
        />
        <Button variant='light' leftSection={<IconPlus size={14} />} onClick={add} disabled={!draft.trim()}>
          Agregar
        </Button>
      </Group>
      {value.length ? (
        <Group gap={6}>
          {value.map((email) => (
            <Badge
              key={email}
              variant='light'
              size='lg'
              tt='none'
              rightSection={
                <ActionIcon
                  size='xs'
                  variant='transparent'
                  aria-label={`Quitar ${email}`}
                  onClick={() => onChange(value.filter((v) => v !== email))}
                >
                  <IconX size={12} />
                </ActionIcon>
              }
            >
              {email}
            </Badge>
          ))}
        </Group>
      ) : (
        <Text size='xs' c='dimmed'>
          Aún no hay correos de notificación.
        </Text>
      )}
    </Stack>
  );
}

/* Register / edit form. */
function SoftwareForm({
  initial,
  companies,
  areas,
  lockedCompanyId,
  onCancel,
  onSaved,
  onDuplicated,
  onDeleted,
}: {
  onDuplicated?: () => void;
  onDeleted?: (id: number) => void;
  initial: SoftwareItem | null;
  companies: Array<{ id: number; name: string }>;
  areas: Array<{ id: number; name: string }>;
  lockedCompanyId: number | null;
  onCancel: () => void;
  onSaved: (item: SoftwareItem, created: boolean) => void;
}) {
  const [form, setForm] = useState<FormState>(() =>
    initial
      ? {
          companyId: String(initial.companyId),
          kind: initial.kind,
          description: initial.description,
          provider: initial.provider,
          purchaseDate: initial.purchaseDate,
          expirationDate: initial.expirationDate,
          licenses: initial.licenses ?? '',
          assignedTo: initial.assignedTo,
          cost: initial.cost ?? '',
          licenseType: initial.licenseType,
          notifyEmails: initial.notifyEmails,
          platformEmail: initial.platformEmail,
          category: initial.category,
          providerUrl: initial.providerUrl,
          version: initial.version,
          lastUpdateDate: initial.lastUpdateDate,
          areaId: initial.areaId ? String(initial.areaId) : '',
          generationDate: initial.generationDate,
          generationMonths: initial.generationMonths ? String(initial.generationMonths) : '',
        }
      : { ...EMPTY_FORM, companyId: lockedCompanyId ? String(lockedCompanyId) : '' }
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Delete the record (2026-12-18): asks first; its updates, manuals and links go with it.
  const remove = async () => {
    if (!initial) return;
    const what = initial.kind === 'certificado' ? 'el certificado' : initial.kind === 'dominio' ? 'el dominio' : 'el software';
    if (!window.confirm(`¿Eliminar ${what} «${initial.description}»? También se borran su historial de actualizaciones, manuales y vínculos. No se puede deshacer.`)) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/it-dashboard/software/${initial.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${json.error ?? 'No se pudo eliminar el registro.'}${json.detail ? ` Detalle: ${json.detail}` : ''}`);
      onDeleted?.(initial.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setDeleting(false);
    }
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((cur) => ({ ...cur, [key]: value }));

  const save = async () => {
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      const body = {
        ...form,
        companyId: Number(form.companyId) || 0,
        licenses: form.licenses === '' ? null : form.licenses,
        cost: form.cost === '' ? null : form.cost,
        areaId: form.areaId ? Number(form.areaId) : null,
        generationMonths: form.generationMonths ? Number(form.generationMonths) : null,
        // Software without renewals (open source / free / development) keeps no license type or notices.
        ...(renewals ? {} : { licenseType: '', expirationDate: '', notifyEmails: [] }),
        // Free / open source / development have no purchase or cost; free has no licenses either (2026-12-11).
        ...(noPurchase ? { purchaseDate: '', cost: null } : {}),
        ...(noLicenses ? { licenses: null } : {}),
      };
      const res = await fetch(initial ? `/api/it-dashboard/software/${initial.id}` : '/api/it-dashboard/software', {
        method: initial ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.fields) setErrors(json.fields as FieldErrors);
        throw new Error(`${json.error ?? 'No se pudo guardar el software.'}${json.detail ? ` Detalle: ${json.detail}` : ''}`);
      }
      onSaved(json.item as SoftwareItem, !initial);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setSaving(false);
    }
  };

  const companyOptions = companies.map((c) => ({ value: String(c.id), label: c.name }));
  const isSoftware = form.kind === 'software';
  const renewals = hasRenewals(form.kind, form.category);
  const noPurchase = hasNoPurchase(form.kind, form.category);
  const noLicenses = isSoftware && form.category === 'free';
  const disabledHint = `No aplica para software ${categoryLabel(form.category)}`;

  return (
    <Stack gap='sm'>
      {error ? (
        <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' title='Error'>
          {error}
        </Alert>
      ) : null}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <Select
          label='Empresa'
          required
          data={companyOptions}
          value={form.companyId || null}
          onChange={(v) => set('companyId', v ?? '')}
          disabled={lockedCompanyId != null && !initial}
          error={errors.companyId}
          searchable
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
        <Select
          label='Tipo'
          required
          data={[...SOFTWARE_KINDS]}
          value={form.kind || null}
          onChange={(v) => set('kind', v ?? '')}
          error={errors.kind}
          allowDeselect={false}
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
        {isSoftware ? (
          <Select
            label='Categoría'
            required
            description='Solo el licenciado tiene renovaciones'
            placeholder='Elija'
            data={SOFTWARE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
            value={form.category || null}
            onChange={(v) => set('category', (v ?? '') as FormState['category'])}
            error={errors.category}
            comboboxProps={{ zIndex: 500, withinPortal: true }}
          />
        ) : null}
        <Select
          label='Área'
          placeholder='Área a la que está asignado'
          data={areas.map((a) => ({ value: String(a.id), label: a.name }))}
          value={form.areaId || null}
          onChange={(v) => set('areaId', v ?? '')}
          error={errors.areaId}
          searchable
          clearable
          comboboxProps={{ zIndex: 500, withinPortal: true }}
        />
        <TextInput
          label='Descripción'
          required
          placeholder='Microsoft 365 Business, certificado SSL *.gsslatam.com…'
          value={form.description}
          maxLength={SOFTWARE_TEXT_LIMITS.description}
          error={errors.description}
          onChange={(e) => set('description', e.currentTarget.value)}
          style={{ gridColumn: '1 / -1' }}
        />
        <TextInput
          label='Proveedor'
          placeholder='Microsoft, Sectigo, distribuidor…'
          value={form.provider}
          maxLength={SOFTWARE_TEXT_LIMITS.provider}
          error={errors.provider}
          onChange={(e) => set('provider', e.currentTarget.value)}
        />
        <TextInput
          label='URL del proveedor'
          placeholder='https://portal.proveedor.com'
          value={form.providerUrl}
          maxLength={SOFTWARE_TEXT_LIMITS.providerUrl}
          error={errors.providerUrl}
          onChange={(e) => set('providerUrl', e.currentTarget.value)}
        />
        <TextInput
          label='Versión / actualización'
          placeholder='Versión instalada o última actualización'
          value={form.version}
          maxLength={SOFTWARE_TEXT_LIMITS.version}
          error={errors.version}
          onChange={(e) => set('version', e.currentTarget.value)}
        />
        <TextInput
          type='date'
          label='Fecha de la última actualización'
          value={form.lastUpdateDate}
          error={errors.lastUpdateDate}
          onChange={(e) => set('lastUpdateDate', e.currentTarget.value)}
        />
        <TextInput
          label='Asignado a'
          placeholder='Persona, área o servidor'
          value={form.assignedTo}
          maxLength={SOFTWARE_TEXT_LIMITS.assignedTo}
          error={errors.assignedTo}
          onChange={(e) => set('assignedTo', e.currentTarget.value)}
        />
        <TextInput
          type='date'
          label='Fecha de compra'
          disabled={noPurchase}
          description={noPurchase ? disabledHint : undefined}
          value={noPurchase ? '' : form.purchaseDate}
          error={errors.purchaseDate}
          onChange={(e) => set('purchaseDate', e.currentTarget.value)}
        />
        {renewals ? (
          <TextInput
            type='date'
            label='Fecha de vencimiento'
            value={form.expirationDate}
            error={errors.expirationDate}
            onChange={(e) => set('expirationDate', e.currentTarget.value)}
          />
        ) : null}
        {/* Certificates (2026-12-23): the next date is computed from the generation date and the period. */}
        {form.kind === 'certificado' ? (
          <>
            <TextInput
              type='date'
              label='Fecha de generación del certificado'
              value={form.generationDate}
              error={errors.generationDate}
              onChange={(e) => set('generationDate', e.currentTarget.value)}
            />
            <Select
              label='Generar de nuevo'
              placeholder='Elija cada cuánto'
              data={GENERATION_PERIODS.map((p) => ({ value: String(p.months), label: p.label }))}
              value={form.generationMonths || null}
              onChange={(v) => set('generationMonths', v ?? '')}
              error={errors.generationMonths}
              clearable
              comboboxProps={{ zIndex: 500, withinPortal: true }}
            />
            <TextInput
              type='date'
              label='Fecha de próxima generación del certificado'
              description='Se calcula con la fecha de generación y el periodo elegido'
              readOnly
              variant='filled'
              value={nextGenerationDate(form.generationDate, Number(form.generationMonths) || null)}
              style={{ gridColumn: '1 / -1' }}
            />
          </>
        ) : null}
        <NumberInput
          label='Número de licencias'
          disabled={noLicenses}
          description={noLicenses ? disabledHint : undefined}
          min={0}
          allowDecimal={false}
          thousandSeparator='.'
          decimalSeparator=','
          value={noLicenses ? '' : form.licenses}
          error={errors.licenses}
          onChange={(v) => set('licenses', v)}
        />
        <NumberInput
          label='Costo UND'
          description={noPurchase ? disabledHint : 'Costo de cada licencia'}
          disabled={noPurchase}
          min={0}
          prefix='$ '
          thousandSeparator='.'
          decimalSeparator=','
          decimalScale={2}
          value={noPurchase ? '' : form.cost}
          error={errors.cost}
          onChange={(v) => set('cost', v)}
        />
        {/* Costo total = licencias × costo UND, computed (2026-12-04). */}
        <NumberInput
          label='Costo total'
          description={noPurchase ? disabledHint : 'Número de licencias × costo UND'}
          disabled={noPurchase}
          readOnly
          variant='filled'
          prefix='$ '
          thousandSeparator='.'
          decimalSeparator=','
          decimalScale={2}
          value={noPurchase ? '' : (softwareTotalCost(form.licenses, form.cost) ?? '')}
          placeholder='—'
        />
        {renewals ? (
          <Select
            label='Tipo de licencia'
            placeholder='Elija'
            data={LICENSE_TYPE_GROUPS}
            value={form.licenseType || null}
            onChange={(v) => set('licenseType', (v ?? '') as FormState['licenseType'])}
            error={errors.licenseType}
            clearable
            comboboxProps={{ zIndex: 500, withinPortal: true }}
          />
        ) : null}
        <TextInput
          label='Correo de registro en plataforma'
          description='Cuenta con la que se registró en la plataforma del proveedor'
          placeholder='licencias@gsslatam.com'
          leftSection={<IconMail size={16} />}
          value={form.platformEmail}
          error={errors.platformEmail}
          onChange={(e) => set('platformEmail', e.currentTarget.value)}
        />
      </SimpleGrid>
      {renewals ? (
        <NotifyEmailsField
          value={form.notifyEmails}
          onChange={(list) => {
            setErrors((cur) => ({ ...cur, notifyEmails: undefined }));
            set('notifyEmails', list);
          }}
          error={errors.notifyEmails}
        />
      ) : null}
      <Group justify='flex-end' gap='xs' mt='xs'>
        {initial ? (
          <Button
            variant='subtle'
            color='red'
            leftSection={<IconTrash size={16} />}
            onClick={() => void remove()}
            loading={deleting}
            disabled={saving}
          >
            Eliminar
          </Button>
        ) : null}
        {initial ? (
          <Button variant='light' leftSection={<IconCopy size={16} />} onClick={() => setDuplicating(true)} disabled={saving || deleting} mr='auto'>
            Duplicar
          </Button>
        ) : null}
        <Button variant='default' leftSection={<IconArrowLeft size={16} />} onClick={onCancel} disabled={saving}>
          Volver
        </Button>
        <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => void save()} loading={saving}>
          {initial ? 'Guardar cambios' : 'Registrar'}
        </Button>
      </Group>
      {initial ? (
        <DuplicateDialog
          opened={duplicating}
          onClose={() => setDuplicating(false)}
          title={initial.description}
          companies={companies}
          currentCompanyId={initial.companyId}
          sections={SOFTWARE_KINDS.map((k) => ({ value: k.value, label: k.label }))}
          currentSection={initial.kind}
          onDuplicate={async (companyId, section) => {
            // Copy of the saved record (not unsaved edits) into another company / section.
            const copyRenewals = hasRenewals(section, section === 'software' ? initial.category : '');
            const body = {
              companyId,
              kind: section,
              description: initial.description,
              provider: initial.provider,
              purchaseDate: initial.purchaseDate,
              expirationDate: copyRenewals ? initial.expirationDate : '',
              licenses: initial.licenses,
              assignedTo: initial.assignedTo,
              cost: initial.cost,
              licenseType: copyRenewals ? initial.licenseType : '',
              notifyEmails: copyRenewals ? initial.notifyEmails : [],
              platformEmail: initial.platformEmail,
              category: section === 'software' ? initial.category : '',
              providerUrl: initial.providerUrl,
              version: initial.version,
              lastUpdateDate: initial.lastUpdateDate,
              areaId: initial.areaId ?? null,
              generationDate: initial.generationDate,
              generationMonths: initial.generationMonths,
            };
            const res = await fetch('/api/it-dashboard/software', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
              const fields = json.fields ? Object.values(json.fields as Record<string, string>).filter(Boolean).join(' · ') : '';
              return { companyId, ok: false, error: fields || json.error || 'No se pudo copiar.' };
            }
            onDuplicated?.();
            return { companyId, ok: true };
          }}
        />
      ) : null}
    </Stack>
  );
}

/**
 * «Software» window: software and certificates of the selected company (or
 * all), with expiry status, and the «Registrar software» form.
 */
export default function SoftwareModal({
  opened,
  onClose,
  companyId,
  companyName,
  companies,
  onChanged,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
  companies: Array<{ id: number; name: string }>;
  /** Called after a save so the dashboard refreshes its counter. */
  onChanged: () => void;
}) {
  const [items, setItems] = useState<SoftwareItem[] | null>(null);
  const [areas, setAreas] = useState<Array<{ id: number; name: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'list' | 'new' | SoftwareItem>('list');
  const [changesFor, setChangesFor] = useState<SoftwareItem | null>(null);
  const [baselineOpened, setBaselineOpened] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Licensed software or own applications (2026-12-23). */
  const [view, setView] = useState<'records' | 'apps'>('records');
  /** Bumped after duplicating, to reload the list without leaving the form. */
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!opened) return;
    setMode('list');
    setChangesFor(null);
    setBaselineOpened(false);
    setNotice(null);
    setView('records');
  }, [opened, companyId]);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setError(null);
    const q = companyId == null ? '' : `?company=${companyId}`;
    fetch(`/api/it-dashboard/software${q}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar el software.');
        if (!cancelled) {
          setItems((json.items ?? []) as SoftwareItem[]);
          setAreas((json.areas ?? []) as Array<{ id: number; name: string }>);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [opened, companyId, reloadKey]);

  const counts = useMemo(() => {
    const list = items ?? [];
    return {
      expired: list.filter((i) => expiryState(i.expirationDate) === 'expired').length,
      soon: list.filter((i) => expiryState(i.expirationDate) === 'soon').length,
    };
  }, [items]);

  const onSaved = (item: SoftwareItem, created: boolean) => {
    setItems((cur) => {
      const list = cur ?? [];
      const visible = companyId == null || item.companyId === companyId;
      const rest = list.filter((i) => i.id !== item.id);
      return visible ? [item, ...rest] : rest;
    });
    setNotice(created ? 'Software registrado.' : 'Cambios guardados.');
    setMode('list');
    onChanged();
  };

  const title = changesFor
    ? `Detalle · ${changesFor.description}`
    : mode === 'new'
      ? 'Registrar software'
      : typeof mode === 'object'
        ? `Editar · ${mode.description}`
        : 'Software';

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnEscape={!baselineOpened}
      size={mode === 'list' || changesFor ? '80rem' : 'xl'}
      radius='md'
      centered
      title={
        <Group gap='sm' wrap='nowrap'>
          <ThemeIcon variant='light' radius='md' size='lg'>
            <IconLicense size={20} />
          </ThemeIcon>
          <Stack gap={0}>
            <Text fw={700}>{title}</Text>
            <Text size='xs' c='dimmed'>
              {companyName}
            </Text>
          </Stack>
        </Group>
      }
    >
      {mode === 'list' && !changesFor ? (
        <SegmentedControl
          mb='sm'
          data={[
            { value: 'records', label: 'Licencias y certificados' },
            { value: 'apps', label: 'Software propio' },
          ]}
          value={view}
          onChange={(v) => setView(v as typeof view)}
        />
      ) : null}
      {changesFor ? (
        <Stack gap='sm'>
          <Group>
            <Button size='xs' variant='subtle' leftSection={<IconArrowLeft size={14} />} onClick={() => setChangesFor(null)}>
              Volver al listado
            </Button>
          </Group>
          {/* Detail of a record (2026-12-01): updates, manuals and change control. */}
          <SoftwareUpdatesPanel softwareId={changesFor.id} />
          <AssetAttachmentsPanel
            assetId={changesFor.id}
            baseUrl={`/api/it-dashboard/knowledge?type=software&id=${changesFor.id}`}
            title='Manual y configuración'
            emptyText='Aún no hay manuales ni archivos de configuración.'
            notePlaceholder='Manual de instalación, configuración, licencia…'
          />
          <ChangeControlPanel targetType='software' targetId={changesFor.id} companyId={changesFor.companyId} />
        </Stack>
      ) : mode !== 'list' ? (
        <SoftwareForm
          key={typeof mode === 'object' ? mode.id : 'new'}
          initial={typeof mode === 'object' ? mode : null}
          companies={companies}
          areas={areas}
          lockedCompanyId={companyId}
          onCancel={() => setMode('list')}
          onSaved={onSaved}
          onDuplicated={() => {
            setReloadKey((k) => k + 1);
            onChanged();
          }}
          onDeleted={(id) => {
            setItems((cur) => (cur ?? []).filter((i) => i.id !== id));
            setNotice('Registro eliminado.');
            setMode('list');
            onChanged();
          }}
        />
      ) : view === 'apps' ? (
        <InHouseAppsPanel key={companyId ?? 'all'} companyId={companyId} companies={companies} />
      ) : error ? (
        <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light' title='Error al cargar'>
          {error}
        </Alert>
      ) : !items ? (
        <Skeleton height={260} />
      ) : (
        <Stack gap='sm'>
          {notice ? (
            <Alert icon={<IconCheck size={18} />} color='teal' variant='light' withCloseButton onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          ) : null}
          {/* Layout requested 2026-11-30: sections list on the left, compact calendar on the right. */}
          <Grid gutter='md' align='flex-start'>
            <Grid.Col span={{ base: 12, md: 8 }} order={{ base: 2, md: 1 }}>
              <SoftwareSections
                items={items}
                showCompany={companyId == null}
                onEdit={(i) => setMode(i)}
                onChanges={(i) => setChangesFor(i)}
              >
                <VpnUsersSection companyId={companyId} companies={companies} />
              </SoftwareSections>
            </Grid.Col>
            <Grid.Col span={{ base: 12, md: 4 }} order={{ base: 1, md: 2 }}>
              <Stack gap='sm'>
                <Button leftSection={<IconPlus size={16} />} onClick={() => setMode('new')} fullWidth>
                  Registrar software
                </Button>
                {/* Reference software and specialized software (2026-12-23). */}
                <Button variant='light' leftSection={<IconListCheck size={16} />} onClick={() => setBaselineOpened(true)} fullWidth>
                  Línea Base
                </Button>
                <SoftwareBaselineModal
                  opened={baselineOpened}
                  onClose={() => setBaselineOpened(false)}
                  companyId={companyId}
                  companyName={companyName}
                  companies={companies}
                />
                <ExpiryCalendar items={items} onOpen={(i) => setMode(i)} />
                {counts.expired > 0 || counts.soon > 0 ? (
                  <Alert icon={<IconAlertCircle size={18} />} color={counts.expired > 0 ? 'red' : 'orange'} variant='light' p='xs'>
                    {counts.expired > 0 ? `${counts.expired} vencido(s)` : ''}
                    {counts.expired > 0 && counts.soon > 0 ? ' · ' : ''}
                    {counts.soon > 0 ? `${counts.soon} por vencer en los próximos 30 días` : ''}
                  </Alert>
                ) : null}
              </Stack>
            </Grid.Col>
          </Grid>
        </Stack>
      )}
    </Modal>
  );
}
