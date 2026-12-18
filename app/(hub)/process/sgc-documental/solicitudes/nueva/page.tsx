'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, TextInput, Textarea } from '@mantine/core';
import SgcSelect from '../../../../../../components/sgc/SgcSelect';
import { IconAlertCircle, IconChevronRight, IconFilePlus, IconInfoCircle, IconSend } from '@tabler/icons-react';
import SgcShell from '../../../../../../components/sgc/SgcShell';
import { sgcPanelStyles as styles } from '../../../../../../components/sgc/panel/SgcPanelUi';
import { sgcSend, useSgcFetch } from '../../../../../../components/sgc/useSgcFetch';
import type { SgcCatalogs } from '../../../../../../lib/sgc/db/catalogs';
import { canCreateDocumentRequest, type SgcCompanyAccess } from '../../../../../../lib/sgc/permissions';
import type { SgcFormFieldDefinition } from '../../../../../../lib/sgc/flows/definition';
import { inheritsParentNumber } from '../../../../../../lib/sgc/coding';
import { fieldErrorKey, submitNewRequest, validateNewRequest, type SgcNewRequestErrors, type SgcNewRequestState } from '../../../../../../lib/sgc/newRequestForm';
import { SgcCopyRequestForm } from '../../../../../../components/sgc/SgcUncontrolledCopies';

/**
 * Document request (step 0 of the flow): new document, new version or change of a current one, with its
 * justification. The requester does NOT choose the author (2026-10-05): the server assigns it from the process
 * responsibility matrix or, as a fallback, Quality Assurance.
 *
 * 2026-12-18: same fields, rules and API, presented on the SynerLink Panel kit (numbered section cards, helper
 * texts, a message under each field before sending, the flow steps as a read-only stepper and pill buttons). It is
 * opened from «Nuevo documento» on the SGC entry page and from «Nueva solicitud» on the request list.
 */
interface FormInfo {
  flow: { code: string; name: string; version: number };
  /** S15: with DOC v7 the requester writes the document and Quality first authorizes its creation. */
  roleModel?: 'calidad_asigna' | 'solicitante_elabora';
  requestTypes: { value: string; label: string }[];
  fields: SgcFormFieldDefinition[];
  steps: { key: string; name: string; isEnabled: boolean }[];
}

/** Numbered card of the form (Panel kit). */
function FormSection({ step, title, hint, children, testId }: { step: number; title: string; hint?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className={styles.formSection} aria-labelledby={`sgc-new-section-${step}`} data-testid={testId}>
      <div className={styles.formSectionHead}>
        <span className={styles.stepNumber} aria-hidden>
          {step}
        </span>
        <div style={{ minWidth: 0 }}>
          <h2 id={`sgc-new-section-${step}`} className={styles.formSectionTitle}>
            {title}
          </h2>
          {hint ? <p className={styles.formSectionHint}>{hint}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Steps of the current flow version, the first one highlighted (where this request starts). */
function FlowSteps({ steps }: { steps: FormInfo['steps'] }) {
  return (
    <ol className={styles.flowSteps} aria-label='Pasos del flujo documental' data-testid='sgc-nueva-pasos'>
      {steps.map((s, i) => (
        <li key={s.key} style={{ display: 'contents' }}>
          {i > 0 ? (
            <span className={styles.flowArrow} aria-hidden>
              <IconChevronRight size={14} />
            </span>
          ) : null}
          <span className={`${styles.flowStep}${i === 0 ? ` ${styles.flowStepFirst}` : ''}`}>
            <span className={styles.flowStepIndex}>{i + 1}.</span>
            {s.name}
            {s.isEnabled ? '' : ' (Sprint 4)'}
          </span>
        </li>
      ))}
    </ol>
  );
}

function NewRequestForm({ company }: { company: SgcCompanyAccess }) {
  const router = useRouter();
  const id = company.idCompany;
  const form = useSgcFetch<FormInfo>(`/api/sgc/requests/form?company=${id}`);
  const catalogs = useSgcFetch<SgcCatalogs>(`/api/sgc/catalogs?company=${id}`);
  const docs = useSgcFetch<{ documents: { idDocument: number; code: string; title: string; versionNumber: number | null; documentType?: { code: string } }[] }>(`/api/sgc/documents?company=${id}`);
  // Sprint 5: «Iniciar nueva versión» from the calendar or the document card arrives with ?tipo=nueva_version&documento=<id>.
  const [prefill] = useState(() => {
    if (typeof window === 'undefined') return { tipo: null as string | null, documento: null as string | null };
    const q = new URLSearchParams(window.location.search);
    const tipo = q.get('tipo');
    return { tipo: tipo === 'nueva_version' || tipo === 'modificacion' || tipo === 'copia_no_controlada' ? tipo : null, documento: /^\d+$/.test(q.get('documento') ?? '') ? q.get('documento') : null };
  });
  const [requestType, setRequestType] = useState<string | null>(prefill.tipo ?? 'nuevo');
  const [idProcess, setIdProcess] = useState<string | null>(null);
  const [idDocumentType, setIdDocumentType] = useState<string | null>(null);
  const [idDocument, setIdDocument] = useState<string | null>(prefill.tipo ? prefill.documento : null);
  const [idParentDocument, setIdParentDocument] = useState<string | null>(null);
  // Sprint 10: the requester SUGGESTS whether training is needed (the document creator or Quality confirms it).
  const [requiresTraining, setRequiresTraining] = useState<string>('tipo');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Field messages appear after the first send attempt and then follow each change.
  const [attempted, setAttempted] = useState(false);

  const selectedDoc = docs.data?.documents.find((d) => String(d.idDocument) === idDocument);
  // Sprint 8: a form or instruction inherits the number of its parent document (coding guide).
  const selectedType = catalogs.data?.documentTypes.find((t) => String(t.id) === idDocumentType) ?? null;
  const guide = catalogs.data?.codingGuide ?? null;
  const inherits = Boolean(requestType === 'nuevo' && guide && selectedType && inheritsParentNumber(guide, selectedType.code));
  // 2026-10-19 (parent and child documents): a procedure (parent type) has no parent; other types may point to
  // their parent (mandatory when they inherit the number) and, once approved, the parent → child relation is created.
  const parentTypeCodes = catalogs.data?.parentTypeCodes ?? [];
  const isParentType = Boolean(selectedType && parentTypeCodes.includes(selectedType.code));
  const canHaveParent = Boolean(requestType === 'nuevo' && selectedType && !isParentType);
  const parentOptions = (docs.data?.documents ?? []).filter((d) => !d.documentType || parentTypeCodes.includes(d.documentType.code));
  const [subjectTouched, setSubjectTouched] = useState(false);
  const suggestedSubject = selectedDoc && requestType === 'nueva_version' ? `Nueva versión de ${selectedDoc.code} (V${(selectedDoc.versionNumber ?? 0) + 1})` : '';
  const effectiveSubject = subjectTouched || !prefill.tipo ? subject : subject || suggestedSubject;
  const fields = form.data?.fields ?? [];
  const rules = { canHaveParent, parentRequired: inherits, fields };
  const state: SgcNewRequestState = { requestType, idProcess, idDocumentType, idDocument, idParentDocument, requiresTraining, subject: effectiveSubject, description, values };
  const errors: SgcNewRequestErrors = attempted ? validateNewRequest(state, rules) : {};
  const errorCount = Object.keys(errors).length;

  if (!canCreateDocumentRequest(company)) {
    return (
      <Alert color='yellow' icon={<IconAlertCircle size={16} />}>
        Crear solicitudes documentales requiere el permiso de gestión documental del SGC.
      </Alert>
    );
  }

  const submit = async () => {
    setAttempted(true);
    setError(null);
    if (Object.keys(validateNewRequest(state, rules)).length > 0) return;
    setSaving(true);
    try {
      const res = await submitNewRequest(sgcSend, id, state, rules);
      router.push(`/process/sgc-documental/solicitudes/${res.idRequest}?empresa=${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  const isCopy = requestType === 'copia_no_controlada';
  const docSectionHint =
    requestType === 'nuevo'
      ? 'Ubique el documento en el mapa del SGC: el proceso y el tipo documental definen su código.'
      : 'Elija el documento vigente que quiere actualizar. Solo aparecen los que usted puede consultar.';

  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // The uncontrolled copy has its own send button (it does not start the document flow).
        if (!isCopy) void submit();
      }}
      data-testid='sgc-nueva-formulario'
    >
      {form.data?.roleModel === 'solicitante_elabora' && (
        <Alert color='blue' variant='light' icon={<IconInfoCircle size={18} />} data-testid='sgc-nueva-modelo-v7'>
          Usted elaborará el documento: Aseguramiento de Calidad primero autoriza su creación (o la rechaza si ya existe un documento que cubre el tema). Luego usted carga el borrador y asigna a los revisores y aprobadores de su departamento.
        </Alert>
      )}
      {(error || form.error) && (
        <Alert color='red' icon={<IconAlertCircle size={18} />} title='No se pudo crear la solicitud' data-testid='sgc-nueva-error'>
          {error ?? form.error}
        </Alert>
      )}
      {errorCount > 0 && (
        <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />} data-testid='sgc-nueva-errores' role='alert'>
          {errorCount === 1 ? 'Revise el campo marcado antes de crear la solicitud.' : `Revise los ${errorCount} campos marcados antes de crear la solicitud.`}
        </Alert>
      )}

      <FormSection
        step={1}
        title='Tipo de solicitud'
        hint={
          form.data ? (
            <>
              Inicia el flujo «{form.data.flow.name}» versión {form.data.flow.version}.
            </>
          ) : (
            'Elija qué necesita: un documento nuevo, una nueva versión o una modificación de un vigente.'
          )
        }
      >
        <div className={styles.fieldGrid}>
          <div className={styles.fieldFull}>
            <SgcSelect
              label='Tipo de solicitud'
              size='md'
              data={[...(form.data?.requestTypes ?? []), { value: 'copia_no_controlada', label: 'Copia no controlada de un documento vigente' }]}
              value={requestType}
              onChange={setRequestType}
              allowDeselect={false}
              required
              error={errors.requestType}
              data-testid='sgc-nueva-tipo'
            />
          </div>
          {form.data && form.data.steps.length > 0 && !isCopy && (
            <div className={styles.fieldFull}>
              <FlowSteps steps={form.data.steps} />
            </div>
          )}
        </div>
      </FormSection>

      {/* Sprint 11: the uncontrolled copy is requested from the same form (it goes to Quality, not to the document flow). */}
      {isCopy ? (
        <FormSection step={2} title='Copia no controlada' hint='Calidad autoriza la copia imprimible, con marca y vencimiento. No inicia el flujo documental.'>
          <SgcCopyRequestForm idCompany={id} initialDocument={prefill.documento} onDone={() => router.push(`/process/sgc-documental/copias?empresa=${id}`)} />
        </FormSection>
      ) : (
        <>
          <FormSection step={2} title={requestType === 'nuevo' ? 'Ubicación del documento' : 'Documento vigente'} hint={docSectionHint} testId='sgc-nueva-seccion-documento'>
            {requestType === 'nuevo' ? (
              <div className={styles.fieldGrid}>
                <SgcSelect
                  label='Proceso'
                  size='md'
                  required
                  searchable
                  data={(catalogs.data?.processes ?? []).map((p) => ({ value: String(p.id), label: `${p.code} · ${p.name}` }))}
                  value={idProcess}
                  onChange={setIdProcess}
                  error={errors.idProcess}
                  data-testid='sgc-nueva-proceso'
                />
                <SgcSelect
                  label='Tipo documental'
                  size='md'
                  required
                  data={(catalogs.data?.documentTypes ?? []).map((t) => ({ value: String(t.id), label: `${t.code} · ${t.name}` }))}
                  value={idDocumentType}
                  onChange={setIdDocumentType}
                  error={errors.idDocumentType}
                  data-testid='sgc-nueva-tipo-documental'
                />
                {canHaveParent && (
                  <div className={styles.fieldFull}>
                    <SgcSelect
                      label='Documento padre'
                      size='md'
                      description={
                        inherits
                          ? `Un ${selectedType?.name.toLowerCase() ?? 'documento'} hereda el número de su documento padre (por ejemplo, el procedimiento). Al aprobarse, queda relacionado con él.`
                          : 'Opcional: el procedimiento del que se desprende. Al aprobarse, el documento queda relacionado con él.'
                      }
                      required={inherits}
                      clearable={!inherits}
                      searchable
                      data={parentOptions.map((d) => ({ value: String(d.idDocument), label: `${d.code} · ${d.title}` }))}
                      value={idParentDocument}
                      onChange={setIdParentDocument}
                      error={errors.idParentDocument}
                      nothingFoundMessage='No hay documentos padre vigentes que usted pueda consultar'
                      data-testid='sgc-nueva-padre'
                    />
                  </div>
                )}
                {isParentType && (
                  <div className={styles.fieldFull}>
                    <Alert color='blue' variant='light' icon={<IconInfoCircle size={18} />} data-testid='sgc-nueva-tipo-padre'>
                      Un {selectedType?.name.toLowerCase()} es documento padre: no tiene padre. De él se desprenden sus formatos e instructivos, que heredan su número.
                    </Alert>
                  </div>
                )}
              </div>
            ) : (
              <SgcSelect
                label='Documento vigente'
                size='md'
                required
                searchable
                data={(docs.data?.documents ?? []).map((d) => ({ value: String(d.idDocument), label: `${d.code} · V${d.versionNumber ?? '-'} · ${d.title}` }))}
                value={idDocument}
                onChange={setIdDocument}
                error={errors.idDocument}
                nothingFoundMessage='No hay documentos vigentes que usted pueda consultar'
                data-testid='sgc-nueva-documento'
              />
            )}
          </FormSection>

          <FormSection step={3} title='Datos del documento' hint='El nombre y la justificación quedan en la solicitud y en la trazabilidad del documento.'>
            <div className={styles.fieldGrid}>
              <div className={styles.fieldFull}>
                <TextInput
                  autoComplete='off'
                  data-1p-ignore='true'
                  data-lpignore='true'
                  size='md'
                  label='Nombre del documento'
                  description='Es el nombre con el que el documento queda en el listado maestro y en su encabezado.'
                  required
                  value={effectiveSubject}
                  onChange={(e) => {
                    setSubjectTouched(true);
                    setSubject(e.currentTarget.value);
                  }}
                  error={errors.subject}
                  placeholder={selectedDoc ? `Nueva versión de ${selectedDoc.code}` : 'Procedimiento de…'}
                  data-testid='sgc-nueva-asunto'
                />
              </div>
              <div className={styles.fieldFull}>
                <Textarea
                  autoComplete='off'
                  data-1p-ignore='true'
                  data-lpignore='true'
                  size='md'
                  label='Justificación'
                  description='Explique por qué se necesita: el cambio, la norma o el hallazgo que lo origina.'
                  required
                  minRows={3}
                  autosize
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                  error={errors.description}
                  data-testid='sgc-nueva-justificacion'
                />
              </div>
              <div className={styles.fieldFull}>
                <SgcSelect
                  label='¿Requiere capacitación?'
                  size='md'
                  description={form.data?.roleModel === 'solicitante_elabora' ? 'Usted la prepara y la dicta como creador del documento. Los formatos y los manuales de uso suelen requerirla.' : 'Su sugerencia: la confirma quien crea el documento o Calidad. Los formatos y los manuales de uso suelen requerirla.'}
                  data={[
                    { value: 'tipo', label: 'Según el tipo documental' },
                    { value: 'si', label: 'Sí, requiere capacitación' },
                    { value: 'no', label: 'No requiere capacitación' },
                  ]}
                  value={requiresTraining}
                  onChange={(v) => setRequiresTraining(v ?? 'tipo')}
                  allowDeselect={false}
                  data-testid='sgc-nueva-capacitacion'
                />
              </div>
            </div>
          </FormSection>

          {fields.length > 0 && (
            <FormSection step={4} title='Información del flujo' hint='Campos que pide la versión vigente del flujo documental.'>
              <div className={styles.fieldGrid}>
                {fields.map((f) =>
                  f.type === 'seleccion' || f.type === 'si_no' ? (
                    <SgcSelect
                      key={f.key}
                      label={f.label}
                      size='md'
                      description={f.helpText ?? undefined}
                      required={f.required}
                      data={f.type === 'si_no' ? [{ value: 'si', label: 'Sí' }, { value: 'no', label: 'No' }] : f.options.map((o) => ({ value: o, label: o }))}
                      value={values[f.key] ?? null}
                      onChange={(v) => setValues((p) => ({ ...p, [f.key]: v ?? '' }))}
                      error={errors[fieldErrorKey(f.key)]}
                      data-testid={`sgc-campo-${f.key}`}
                    />
                  ) : f.type === 'texto_largo' ? (
                    <div key={f.key} className={styles.fieldFull}>
                      <Textarea
                        autoComplete='off'
                        data-1p-ignore='true'
                        data-lpignore='true'
                        size='md'
                        label={f.label}
                        description={f.helpText ?? undefined}
                        required={f.required}
                        autosize
                        minRows={2}
                        value={values[f.key] ?? ''}
                        onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.currentTarget.value }))}
                        error={errors[fieldErrorKey(f.key)]}
                        data-testid={`sgc-campo-${f.key}`}
                      />
                    </div>
                  ) : (
                    <TextInput
                      autoComplete='off'
                      data-1p-ignore='true'
                      data-lpignore='true'
                      key={f.key}
                      size='md'
                      label={f.label}
                      description={f.helpText ?? undefined}
                      required={f.required}
                      type={f.type === 'numero' ? 'number' : f.type === 'fecha' ? 'date' : 'text'}
                      value={values[f.key] ?? ''}
                      onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.currentTarget.value }))}
                      error={errors[fieldErrorKey(f.key)]}
                      data-testid={`sgc-campo-${f.key}`}
                    />
                  )
                )}
              </div>
            </FormSection>
          )}

          <div className={styles.formActions}>
            <Button variant='default' size='md' radius='xl' onClick={() => router.back()} data-testid='sgc-nueva-cancelar'>
              Cancelar
            </Button>
            <Button type='submit' size='md' radius='xl' leftSection={<IconSend size={18} />} loading={saving} data-testid='sgc-nueva-crear'>
              Crear solicitud
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

export default function SgcNewRequestPage() {
  return (
    <SgcShell icon={<IconFilePlus size={24} stroke={2} />} section='Nueva solicitud documental' subtitle='Paso 0 del flujo documental: registre la necesidad y su justificación.'>
      {(company) => <NewRequestForm company={company} />}
    </SgcShell>
  );
}
