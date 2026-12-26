'use client';

import React, { useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Group, Loader, Modal, MultiSelect, NumberInput, Stack, Table, Tabs, Text, TextInput, Textarea } from '@mantine/core';
import SgcSelect from '../../../../../components/sgc/SgcSelect';
import { IconAlertTriangle, IconCheck, IconEdit, IconPlus, IconSettings } from '@tabler/icons-react';
import SgcCargoMembers from '../../../../../components/sgc/SgcCargoMembers';
import SgcSharedAccounts from '../../../../../components/sgc/SgcSharedAccounts';
import SgcApprovers from '../../../../../components/sgc/SgcApprovers';
import SgcCompanySettings from '../../../../../components/sgc/SgcCompanySettings';
import SgcHeaderTemplates from '../../../../../components/sgc/SgcHeaderTemplates';
import { SGC_DRAFT_EXTENSIONS, SGC_DRAFT_EXTENSION_LABELS } from '../../../../../lib/sgc/headerTemplates';
import SgcShell from '../../../../../components/sgc/SgcShell';
import { sgcSend, useSgcFetch } from '../../../../../components/sgc/useSgcFetch';
import { SGC_CHILD_CODING_TOKENS, SGC_CODING_TOKENS, buildChildCode, buildDocumentCode, parseChildTypeCodes, validateCodingGuide } from '../../../../../lib/sgc/coding';
import type { SgcCatalogs } from '../../../../../lib/sgc/db/catalogs';
import type { SgcCompanyAccess } from '../../../../../lib/sgc/permissions';

/**
 * CONFIGURACIÓN DEL SGC de la empresa (solo Aseguramiento de Calidad): guía de
 * codificación, tipos de proceso, procesos (con su departamento dueño) y tipos
 * documentales. Es lo configurable por empresa (skill sgc-activar-empresa).
 * Cada cambio exige motivo y queda en la auditoría; nada se borra, se
 * desactiva.
 */

const COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'grape', 'violet', 'indigo', 'cyan', 'gray'];

type Entity = 'process-types' | 'processes' | 'document-types';
type Form = Record<string, string | number | boolean | null>;

function Configuracion({ company }: { company: SgcCompanyAccess }) {
  const catalogs = useSgcFetch<SgcCatalogs>(`/api/sgc/catalogs?company=${company.idCompany}&all=1`);
  // S16 (R31): plantillas de encabezado para elegir la de cada tipo documental.
  const templates = useSgcFetch<{ templates: { id: number; code: string; name: string; isActive: boolean; isDefault: boolean }[] }>(`/api/sgc/header-templates?company=${company.idCompany}`);
  const [feedback, setFeedback] = useState<{ color: 'green' | 'red'; text: string } | null>(null);
  const [editing, setEditing] = useState<{ entity: Entity; form: Form } | null>(null);
  const [guide, setGuide] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  const data = catalogs.data;
  if (catalogs.error) {
    return (
      <Alert color='red' icon={<IconAlertTriangle size={18} />}>
        {catalogs.error}
      </Alert>
    );
  }
  if (!data) {
    return (
      <Group justify='center' my='xl'>
        <Loader />
      </Group>
    );
  }

  const guideForm: Form = guide ?? {
    prefix: data.codingGuide?.prefix ?? '',
    pattern: data.codingGuide?.pattern ?? '{PREFIJO}-{PROCESO}-{TIPO}-{CONSECUTIVO}',
    sequenceDigits: data.codingGuide?.sequenceDigits ?? 3,
    // Sprint 8: herencia del número del padre (formatos e instructivos de un procedimiento).
    childPattern: data.codingGuide?.childPattern ?? '',
    childTypeCodes: (data.codingGuide?.childTypeCodes ?? []).join(', '),
    childSequenceDigits: data.codingGuide?.childSequenceDigits ?? 2,
    reason: '',
  };
  const childPattern = String(guideForm.childPattern ?? '').trim();
  const guideInput = {
    prefix: String(guideForm.prefix),
    pattern: String(guideForm.pattern),
    sequenceDigits: Number(guideForm.sequenceDigits),
    childPattern: childPattern || null,
    childTypeCodes: parseChildTypeCodes(String(guideForm.childTypeCodes ?? '')),
    childSequenceDigits: Number(guideForm.childSequenceDigits),
  };
  const guideErrors = validateCodingGuide(guideInput);
  const example = guideErrors.length
    ? null
    : buildDocumentCode(guideInput, { processTypeCode: 'M', processCode: 'GC', documentTypeCode: 'PR' }, 1);
  const childType = guideInput.childTypeCodes[0] ?? 'FO';
  const childExample = guideErrors.length || !childPattern || !example
    ? null
    : buildChildCode(guideInput, { processTypeCode: 'M', processCode: 'GC', documentTypeCode: childType }, { code: example, sequence: 1 }, 1);

  const save = async (entity: Entity | 'coding-guide', form: Form) => {
    setBusy(true);
    setFeedback(null);
    try {
      await sgcSend(`/api/sgc/config/${entity}`, 'POST', { ...form, company: company.idCompany });
      setFeedback({ color: 'green', text: 'Cambio guardado y registrado en la auditoría.' });
      setEditing(null);
      setGuide(null);
      catalogs.reload();
    } catch (e) {
      setFeedback({ color: 'red', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const set = (k: string, v: string | number | boolean | null) => editing && setEditing({ ...editing, form: { ...editing.form, [k]: v } });
  const typeName = (id: number) => data.processTypes.find((t) => t.id === id)?.name ?? '—';

  const activeBadge = (active: boolean) => (
    <Badge size='xs' color={active ? 'green' : 'gray'} variant='light'>
      {active ? 'Activo' : 'Inactivo'}
    </Badge>
  );

  const editButton = (entity: Entity, form: Form) => (
    <Button size='xs' variant='subtle' leftSection={<IconEdit size={14} />} onClick={() => setEditing({ entity, form: { ...form, reason: '' } })}>
      Editar
    </Button>
  );

  return (
    <Stack gap='lg'>
      {feedback && (
        <Alert
          color={feedback.color}
          icon={feedback.color === 'green' ? <IconCheck size={18} /> : <IconAlertTriangle size={18} />}
          withCloseButton
          onClose={() => setFeedback(null)}
          data-testid='sgc-feedback'
        >
          {feedback.text}
        </Alert>
      )}

      <Tabs defaultValue='guia' keepMounted={false}>
        <Tabs.List mb='md'>
          <Tabs.Tab value='guia'>Guía de codificación</Tabs.Tab>
          <Tabs.Tab value='tipos-proceso'>Tipos de proceso</Tabs.Tab>
          <Tabs.Tab value='procesos'>Procesos</Tabs.Tab>
          <Tabs.Tab value='tipos-documentales'>Tipos documentales</Tabs.Tab>
          <Tabs.Tab value='cargos'>Personas por cargo</Tabs.Tab>
          <Tabs.Tab value='aprobadores'>Aprobadores autorizados</Tabs.Tab>
          <Tabs.Tab value='cuentas-compartidas'>Cuentas compartidas</Tabs.Tab>
          <Tabs.Tab value='encabezados'>Encabezados</Tabs.Tab>
          <Tabs.Tab value='empresa'>Encabezado y divulgación</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value='guia'>
          <Card withBorder radius='md' p='lg' shadow='xs'>
            <Stack>
              <Text size='sm' c='dimmed'>
                Marcas disponibles: {SGC_CODING_TOKENS.map((t) => `{${t}}`).join(' ')}. El consecutivo se lleva por la parte del código que va antes
                de {'{CONSECUTIVO}'}. Cambiar la guía no recodifica los documentos existentes.
              </Text>
              <Group align='flex-end' wrap='wrap'>
                <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Prefijo' value={String(guideForm.prefix)} onChange={(e) => setGuide({ ...guideForm, prefix: e.currentTarget.value.toUpperCase() })} w={120} />
                <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Patrón' value={String(guideForm.pattern)} onChange={(e) => setGuide({ ...guideForm, pattern: e.currentTarget.value })} w={380} ff='monospace' />
                <NumberInput label='Dígitos' min={1} max={6} value={Number(guideForm.sequenceDigits)} onChange={(v) => setGuide({ ...guideForm, sequenceDigits: Number(v) })} w={100} />
              </Group>
              <Text size='sm' fw={600} mt='xs'>
                Herencia del número del documento padre
              </Text>
              <Text size='sm' c='dimmed'>
                Opcional. Los tipos indicados (por ejemplo formatos e instructivos) toman el número de su documento padre. Marcas:{' '}
                {SGC_CHILD_CODING_TOKENS.map((t) => `{${t}}`).join(' ')}. Vacío = sin herencia.
              </Text>
              <Group align='flex-end' wrap='wrap'>
                <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Patrón de herencia' placeholder='{CODIGO_PADRE}-{TIPO}{CONSECUTIVO}' value={String(guideForm.childPattern ?? '')} onChange={(e) => setGuide({ ...guideForm, childPattern: e.currentTarget.value })} w={380} ff='monospace' data-testid='sgc-guia-herencia' />
                <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Tipos que heredan' placeholder='FO, IN' value={String(guideForm.childTypeCodes ?? '')} onChange={(e) => setGuide({ ...guideForm, childTypeCodes: e.currentTarget.value.toUpperCase() })} w={180} />
                <NumberInput label='Dígitos' min={1} max={6} value={Number(guideForm.childSequenceDigits)} onChange={(v) => setGuide({ ...guideForm, childSequenceDigits: Number(v) })} w={100} />
              </Group>
              {example ? (
                <Text size='sm'>
                  Ejemplo (proceso GC, procedimiento): <Text span ff='monospace' fw={700}>{example}</Text>
                  {childExample && (
                    <>
                      {' '}
                      · su {childType}: <Text span ff='monospace' fw={700} data-testid='sgc-guia-ejemplo-hijo'>{childExample}</Text>
                    </>
                  )}
                </Text>
              ) : (
                <Alert color='yellow' icon={<IconAlertTriangle size={18} />}>
                  {guideErrors.join(' ')}
                </Alert>
              )}
              <Textarea autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Motivo del cambio' value={String(guideForm.reason ?? '')} onChange={(e) => setGuide({ ...guideForm, reason: e.currentTarget.value })} minRows={2} />
              {data.codingGuide?.updatedBy && (
                <Text size='xs' c='dimmed'>
                  Último cambio: {data.codingGuide.updatedBy} · {data.codingGuide.updatedAt.slice(0, 10)}
                </Text>
              )}
              <Group justify='flex-end'>
                <Button loading={busy} disabled={!!guideErrors.length} onClick={() => save('coding-guide', guideForm)}>
                  Guardar guía
                </Button>
              </Group>
            </Stack>
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value='tipos-proceso'>
          <Card withBorder radius='md' p='lg' shadow='xs'>
            <Group justify='flex-end' mb='sm'>
              <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => setEditing({ entity: 'process-types', form: { code: '', name: '', color: 'blue', sortOrder: 0, isActive: true, reason: '' } })}>
                Nuevo tipo de proceso
              </Button>
            </Group>
            <Table verticalSpacing='xs'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Código</Table.Th>
                  <Table.Th>Nombre</Table.Th>
                  <Table.Th>Orden</Table.Th>
                  <Table.Th>Estado</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.processTypes.map((t) => (
                  <Table.Tr key={t.id}>
                    <Table.Td ff='monospace'>{t.code}</Table.Td>
                    <Table.Td>
                      <Badge color={t.color} variant='light'>
                        {t.name}
                      </Badge>
                    </Table.Td>
                    <Table.Td>{t.sortOrder}</Table.Td>
                    <Table.Td>{activeBadge(t.isActive)}</Table.Td>
                    <Table.Td>{editButton('process-types', { id: t.id, code: t.code, name: t.name, color: t.color, sortOrder: t.sortOrder, isActive: t.isActive })}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value='procesos'>
          <Card withBorder radius='md' p='lg' shadow='xs'>
            <Group justify='flex-end' mb='sm'>
              <Button
                size='xs'
                leftSection={<IconPlus size={14} />}
                onClick={() => setEditing({ entity: 'processes', form: { idProcessType: data.processTypes[0]?.id ?? null, code: '', name: '', idDepartment: null, sortOrder: 0, isActive: true, reason: '' } })}
              >
                Nuevo proceso
              </Button>
            </Group>
            <Table.ScrollContainer minWidth={700}>
              <Table verticalSpacing='xs'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Código</Table.Th>
                    <Table.Th>Proceso</Table.Th>
                    <Table.Th>Tipo de proceso</Table.Th>
                    <Table.Th>Departamento dueño</Table.Th>
                    <Table.Th>Estado</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.processes.map((p) => (
                    <Table.Tr key={p.id}>
                      <Table.Td ff='monospace'>{p.code}</Table.Td>
                      <Table.Td>{p.name}</Table.Td>
                      <Table.Td>{typeName(p.idProcessType)}</Table.Td>
                      <Table.Td>{p.department ?? '—'}</Table.Td>
                      <Table.Td>{activeBadge(p.isActive)}</Table.Td>
                      <Table.Td>
                        {editButton('processes', { id: p.id, idProcessType: p.idProcessType, code: p.code, name: p.name, idDepartment: p.idDepartment, sortOrder: p.sortOrder, isActive: p.isActive })}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value='tipos-documentales'>
          <Card withBorder radius='md' p='lg' shadow='xs'>
            <Group justify='flex-end' mb='sm'>
              <Button
                size='xs'
                leftSection={<IconPlus size={14} />}
                onClick={() => setEditing({ entity: 'document-types', form: { code: '', name: '', pluralName: '', requiresTraining: true, reviewMonths: 36, alertMonths: 2, sortOrder: 0, isActive: true, idHeaderTemplate: null, draftExtensions: 'docx', generatorGuide: false, isParentType: false, reason: '' } })}
              >
                Nuevo tipo documental
              </Button>
            </Group>
            <Table.ScrollContainer minWidth={700}>
              <Table verticalSpacing='xs'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Código</Table.Th>
                    <Table.Th>Tipo</Table.Th>
                    <Table.Th>Revisión</Table.Th>
                    <Table.Th>Alerta</Table.Th>
                    <Table.Th>Capacitación</Table.Th>
                    <Table.Th>Borrador</Table.Th>
                    <Table.Th>Encabezado</Table.Th>
                    <Table.Th>Estado</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.documentTypes.map((t) => (
                    <Table.Tr key={t.id}>
                      <Table.Td ff='monospace'>{t.code}</Table.Td>
                      <Table.Td>
                        {t.name} <Text span c='dimmed' size='xs'>({t.pluralName})</Text>
                      </Table.Td>
                      <Table.Td>{t.reviewMonths} meses</Table.Td>
                      <Table.Td>{t.alertMonths} meses antes</Table.Td>
                      <Table.Td>{t.requiresTraining ? 'Obligatoria' : 'No'}</Table.Td>
                      <Table.Td>{(t.draftExtensions ?? ['docx']).map((x) => (x === 'xlsx' ? 'Excel' : 'Word')).join(' y ')}</Table.Td>
                      <Table.Td>{t.idHeaderTemplate ? templates.data?.templates.find((x) => x.id === t.idHeaderTemplate)?.name ?? `#${t.idHeaderTemplate}` : 'Por defecto'}</Table.Td>
                      <Table.Td>
                        {activeBadge(t.isActive)}
                        {t.generatorGuide && (
                          <Badge ml={4} variant='light' color='grape' data-testid='sgc-tipo-generador-guia'>
                            Plantilla guía
                          </Badge>
                        )}
                        {(data.parentTypeCodes ?? []).includes(t.code) && (
                          <Badge ml={4} variant='light' color='blue' data-testid='sgc-tipo-padre' title={t.isParentType ? 'Marcado como tipo padre' : 'Tipo padre por defecto (procedimiento): ningún tipo está marcado'}>
                            Documento padre
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {editButton('document-types', {
                          id: t.id,
                          code: t.code,
                          name: t.name,
                          pluralName: t.pluralName,
                          requiresTraining: t.requiresTraining,
                          reviewMonths: t.reviewMonths,
                          alertMonths: t.alertMonths,
                          sortOrder: t.sortOrder,
                          isActive: t.isActive,
                          idHeaderTemplate: t.idHeaderTemplate ?? null,
                          draftExtensions: (t.draftExtensions ?? ['docx']).join(','),
                          generatorGuide: !!t.generatorGuide,
                          isParentType: !!t.isParentType,
                        })}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value='cargos'>
          <SgcCargoMembers idCompany={company.idCompany} />
        </Tabs.Panel>

        <Tabs.Panel value='cuentas-compartidas'>
          <SgcSharedAccounts idCompany={company.idCompany} />
        </Tabs.Panel>

        <Tabs.Panel value='aprobadores'>
          <SgcApprovers idCompany={company.idCompany} processes={(data?.processes ?? []).filter((p) => p.isActive).map((p) => ({ id: p.id, code: p.code, name: p.name }))} departments={data?.departments ?? []} />
        </Tabs.Panel>

        <Tabs.Panel value='encabezados'>
          <SgcHeaderTemplates idCompany={company.idCompany} />
        </Tabs.Panel>

        <Tabs.Panel value='empresa'>
          <SgcCompanySettings idCompany={company.idCompany} />
        </Tabs.Panel>
      </Tabs>

      <Modal opened={!!editing} onClose={() => setEditing(null)} title={editing?.form.id ? 'Editar' : 'Nuevo'} centered>
        {editing && (
          <Stack>
            {editing.entity === 'processes' && (
              <SgcSelect
                label='Tipo de proceso'
                data={data.processTypes.map((t) => ({ value: String(t.id), label: t.name }))}
                value={editing.form.idProcessType ? String(editing.form.idProcessType) : null}
                onChange={(v) => set('idProcessType', v ? Number(v) : null)}
                allowDeselect={false}
              />
            )}
            <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Código' value={String(editing.form.code ?? '')} onChange={(e) => set('code', e.currentTarget.value.toUpperCase())} ff='monospace' />
            <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Nombre' value={String(editing.form.name ?? '')} onChange={(e) => set('name', e.currentTarget.value)} />
            {editing.entity === 'document-types' && (
              <>
                <TextInput autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Nombre en plural (carpeta del mapa)' value={String(editing.form.pluralName ?? '')} onChange={(e) => set('pluralName', e.currentTarget.value)} />
                <Group grow>
                  <NumberInput label='Revisión (meses)' min={1} max={120} value={Number(editing.form.reviewMonths)} onChange={(v) => set('reviewMonths', Number(v))} />
                  <NumberInput label='Alerta (meses antes)' min={0} max={24} value={Number(editing.form.alertMonths)} onChange={(v) => set('alertMonths', Number(v))} />
                </Group>
                <Checkbox label='Capacitación obligatoria' checked={!!editing.form.requiresTraining} onChange={(e) => set('requiresTraining', e.currentTarget.checked)} />
                {/* S16 (R32, D17): formatos del borrador (Excel sin convertirlo a Word) y (R31, D20) plantilla de encabezado. */}
                <MultiSelect
                  label='Formatos del borrador'
                  description='El borrador de un documento nuevo o de una nueva versión. Excel se compone tal cual (nunca se convierte a Word).'
                  data={SGC_DRAFT_EXTENSIONS.map((x) => ({ value: x, label: SGC_DRAFT_EXTENSION_LABELS[x] }))}
                  value={String(editing.form.draftExtensions ?? 'docx').split(',').filter(Boolean)}
                  onChange={(v) => set('draftExtensions', v.length ? v.join(',') : 'docx')}
                  data-testid='sgc-tipo-formatos-borrador'
                />
                <SgcSelect
                  label='Plantilla de encabezado'
                  description='Sin plantilla propia, el tipo usa la plantilla por defecto de la empresa (pestaña «Encabezados»).'
                  data={[{ value: '', label: 'Por defecto de la empresa' }, ...(templates.data?.templates ?? []).filter((x) => x.isActive).map((x) => ({ value: String(x.id), label: `${x.name} (${x.code})` }))]}
                  value={editing.form.idHeaderTemplate ? String(editing.form.idHeaderTemplate) : ''}
                  onChange={(v) => set('idHeaderTemplate', v ? Number(v) : null)}
                  allowDeselect={false}
                  data-testid='sgc-tipo-plantilla-encabezado'
                />
                {/* S19 (R34): el Generador es solo para documentos sin codificación. */}
                <Checkbox
                  label='Plantilla guía del Generador (sin codificación)'
                  description='Los vigentes de este tipo pueden ser origen de una plantilla del Generador y lo que se genera no lleva código documental. Los documentos codificados van por solicitud.'
                  checked={!!editing.form.generatorGuide}
                  onChange={(e) => set('generatorGuide', e.currentTarget.checked)}
                  data-testid='sgc-tipo-generador-guia-check'
                />
                {/* 2026-10-19 (documentos padre e hijos): el procedimiento es padre y no tiene padre. */}
                <Checkbox
                  label='Tipo padre (documento padre, sin padre)'
                  description='Sus documentos no tienen padre y de ellos se desprenden los hijos (formatos, instructivos…), que heredan su número. Si ningún tipo está marcado, el padre es el Procedimiento.'
                  checked={!!editing.form.isParentType}
                  onChange={(e) => set('isParentType', e.currentTarget.checked)}
                  data-testid='sgc-tipo-padre-check'
                />
              </>
            )}
            {editing.entity === 'processes' && (
              <SgcSelect
                label='Departamento dueño'
                data={data.departments.map((x) => ({ value: String(x.id), label: x.name }))}
                value={editing.form.idDepartment ? String(editing.form.idDepartment) : null}
                onChange={(v) => set('idDepartment', v ? Number(v) : null)}
                clearable
                searchable
              />
            )}
            {editing.entity === 'process-types' && (
              <SgcSelect label='Color' data={COLORS} value={String(editing.form.color ?? 'blue')} onChange={(v) => set('color', v ?? 'blue')} allowDeselect={false} />
            )}
            <NumberInput label='Orden' min={0} max={999} value={Number(editing.form.sortOrder ?? 0)} onChange={(v) => set('sortOrder', Number(v))} />
            <Checkbox label='Activo' checked={editing.form.isActive !== false} onChange={(e) => set('isActive', e.currentTarget.checked)} />
            <Textarea autoComplete='off' data-1p-ignore='true' data-lpignore='true' label='Motivo del cambio' description='Queda en la auditoría (control de cambios).' value={String(editing.form.reason ?? '')} onChange={(e) => set('reason', e.currentTarget.value)} minRows={2} />
            <Button loading={busy} onClick={() => save(editing.entity, editing.form)}>
              Guardar
            </Button>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

export default function ConfiguracionSgcPage() {
  return (
    <SgcShell
      icon={<IconSettings size={24} stroke={2} />} section='Configuración' subtitle='Maestros de la empresa: codificación, procesos y tipos documentales' requireQuality>
      {(company) => <Configuracion company={company} />}
    </SgcShell>
  );
}
