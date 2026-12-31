'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader, Modal, TextInput, Textarea, UnstyledButton } from '@mantine/core';
import { IconAlertCircle, IconArrowLeft, IconCircle, IconCircleCheckFilled, IconHistory, IconX } from '@tabler/icons-react';
import FileUpload, { type UploadedFile } from '../../ui/FileUpload';
import { DESCRIPTION_MAX, SUBJECT_MAX, URL_MAX, formLabels, hasFormContent, type FieldValue, type FieldValues, type FormErrors, type FormField, type RequestFormData, type RequiredFile } from '../../../lib/requests-general/requestForm';
import type { ProcessOption } from '../../../lib/requests-general/processSearch';
import { TABLE_FIELD_TYPE } from '../../../lib/requests-general/tableField';
import type { ProcessPreview, ProcessSuggestion } from '../../../lib/requests-general/requestMemory';
import RequestFieldInput, { OptionalLabel } from '../RequestFieldInput';
import ProcessPicker from './ProcessPicker';
import RequestCreated, { type CreatedRequest } from './RequestCreated';
import { useVisibleArea } from './useVisibleArea';
import css from './requestForm.module.css';

/** The latest request of the person for the chosen process, offered to fill the form again. */
export type LastRequestOffer = {
  id: number;
  subject: string;
  ago: string;
  state: 'idle' | 'loading' | 'done' | 'failed';
};

/**
 * Form that creates a request (phone 2026-12-26, computer too since 2026-12-30): what the person needs first,
 * then only the fields of that process. The state, the validation and the sending belong to the page.
 */
export default function RequestFormPhone({
  desktop = false,
  expand = false,
  lastRequest = null,
  onUseLast,
  documentCounts = {},
  describeProcess,
  opened,
  onClose,
  data,
  onData,
  companies,
  onCompany,
  processes,
  process,
  frequent,
  catalogLoading,
  catalogError,
  onCatalogRetry,
  onProcess,
  locked,
  status,
  onFieldsRetry,
  fields,
  values,
  onValue,
  files,
  onDocument,
  onAttachments,
  attachmentCount,
  errors,
  before,
  replacement,
  submitProblem,
  sending,
  onSubmit,
  draft,
  onDiscard,
  created,
  onOpenCreated,
}: {
  /** Centered window on a computer instead of the full screen of a phone. */
  desktop?: boolean;
  /** Computer: the whole screen, for the forms with long tables (purchases, sales, price lists). */
  expand?: boolean;
  lastRequest?: LastRequestOffer | null;
  onUseLast?: () => void;
  /** Files chosen for each required document. */
  documentCounts?: Record<number, number>;
  /** What a process asks for, shown on hover before choosing it. */
  describeProcess?: (process: ProcessOption) => Promise<ProcessPreview>;
  opened: boolean;
  onClose: () => void;
  data: RequestFormData;
  onData: (key: 'subject' | 'descripcion' | 'url', value: string) => void; // english-check-ignore: legacy API field
  companies: { value: string; label: string }[];
  onCompany: (companyId: string) => void;
  processes: ProcessOption[];
  /** The chosen one, also when a task opened the form. */
  process: ProcessOption | null;
  frequent: ProcessSuggestion[];
  catalogLoading: boolean;
  catalogError: string | null;
  onCatalogRetry: () => void;
  onProcess: (process: ProcessOption) => void;
  /** Opened from a task: the company and the process are fixed. */
  locked: boolean;
  /** Fields and documents of the chosen process. */
  status: 'loading' | 'ready' | 'failed';
  onFieldsRetry: () => void;
  fields: FormField[];
  values: FieldValues;
  onValue: (fieldId: number, value: FieldValue | undefined) => void;
  files: RequiredFile[];
  onDocument: (fileId: number, files: UploadedFile[]) => void;
  onAttachments: (files: UploadedFile[]) => void;
  attachmentCount: number;
  errors: FormErrors;
  /** Notices over the fields. */
  before?: ReactNode;
  /** Instead of the fields: a blocked process, or a process with its own form. */
  replacement?: ReactNode;
  submitProblem: ReactNode;
  sending: boolean;
  onSubmit: () => void;
  /** Whether the text is kept on this phone, and whether it came from there. */
  draft: { kept: boolean; restored: boolean };
  onDiscard: () => void;
  created: CreatedRequest | null;
  onOpenCreated: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const fieldsRef = useRef<HTMLDivElement>(null);
  // Only phones have a keyboard that covers the button.
  useVisibleArea(opened && !desktop);

  useEffect(() => {
    if (opened) return;
    setChanging(false);
    setCategory(null);
    setLinkOpen(false);
  }, [opened]);

  const choosing = !locked && (!data.process || changing);
  const labels = formLabels(data.process);
  const description = data.descripcion; // english-check-ignore: legacy API field
  const descriptionError = errors.descripcion; // english-check-ignore: legacy API field
  const problems = Object.values(errors).filter(Boolean).length;

  const goToFirstProblem = () => {
    const field = fieldsRef.current?.querySelector('[data-problem]');
    field?.scrollIntoView({ block: 'center' });
    field?.querySelector<HTMLElement>('input:not([type=file]), textarea, button')?.focus({ preventScroll: true });
  };
  // The page fills `errors` when the person taps the button: only then the form moves.
  const submittedRef = useRef(false);
  useEffect(() => {
    if (!submittedRef.current) return;
    submittedRef.current = false;
    if (problems > 0) goToFirstProblem();
  }, [errors, problems]);

  const back = () => {
    if (choosing && category) setCategory(null);
    else if (choosing && data.process) setChanging(false);
    else if (choosing || locked) onClose();
    else setChanging(true);
  };
  /** 16 px where one types on a phone (the iPhone zooms in below that), 14 px on a computer like every other form. */
  const inputSize = desktop ? 'sm' : 'md';
  const closes = locked || (choosing && !category && !data.process);
  const problemOf = (key: string) => (errors[key] ? { 'data-problem': true } : {});

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={!desktop || expand}
      // Tables with many columns need the width of the window.
      size={desktop ? (!choosing && fields.some((f) => f.field_type === TABLE_FIELD_TYPE) ? '90vw' : 'min(1040px, 94vw)') : undefined}
      centered={desktop}
      radius={desktop && !expand ? 22 : undefined}
      overlayProps={desktop ? { blur: 4 } : undefined}
      withCloseButton={false}
      padding={0}
      transitionProps={desktop ? undefined : { duration: 0 }}
      // A click outside closes the window only while nothing would be lost.
      closeOnClickOutside={desktop && !hasFormContent(data, values, attachmentCount)}
      classNames={desktop ? { content: `${css.content} ${expand ? '' : css.desktopContent}`, body: css.modalBody } : { inner: css.inner, content: css.content, body: css.modalBody }}
      aria-label={created ? 'Solicitud creada' : 'Nueva solicitud'}
    >
      {created ? (
        <RequestCreated request={created} onOpen={onOpenCreated} onClose={onClose} />
      ) : (
        <div className={`${css.form} ${desktop ? css.desktop : ''}`} data-request-form data-testid='request-form-phone'>
          <div className={css.bar}>
            <UnstyledButton className={css.iconButton} onClick={back} aria-label={closes ? 'Cerrar' : 'Volver'} disabled={sending}>
              {closes ? <IconX size={24} aria-hidden /> : <IconArrowLeft size={24} aria-hidden />}
            </UnstyledButton>
            <h1 className={css.barTitle}>Nueva solicitud</h1>
            {!closes && (
              <UnstyledButton className={css.iconButton} onClick={onClose} aria-label='Cerrar' disabled={sending}>
                <IconX size={24} aria-hidden />
              </UnstyledButton>
            )}
          </div>

          {choosing && (
            <div className={css.scroll}>
              <ProcessPicker
                inputSize={inputSize}
                companies={companies}
                companyId={data.company}
                onCompany={onCompany}
                processes={processes}
                frequent={frequent}
                loading={catalogLoading}
                error={catalogError}
                onRetry={onCatalogRetry}
                category={category}
                onCategory={setCategory}
                describe={describeProcess}
                onPick={(picked) => {
                  setCategory(null);
                  setChanging(false);
                  if (picked.value !== data.process) onProcess(picked);
                }}
              />
            </div>
          )}

          {/* It stays mounted while the person looks at other processes: the chosen files live here. */}
          <div className={css.scroll} hidden={choosing} ref={fieldsRef}>
            {data.process && (
              <div className={css.chosen}>
                <div>
                  <h2>{process?.name ?? 'Proceso'}</h2>
                  <span className={css.muted}>{[process?.category, companies.find((c) => c.value === data.company)?.label].filter(Boolean).join(' · ')}</span>
                </div>
                {!locked && (
                  <UnstyledButton className={css.link} onClick={() => setChanging(true)} aria-label='Cambiar proceso' disabled={sending}>
                    Cambiar
                  </UnstyledButton>
                )}
              </div>
            )}
            {draft.restored && !replacement && (
              <div className={css.draft} data-testid='draft-restored'>
                <p>Este es su borrador, guardado en este celular. Los archivos no se guardan: adjúntelos de nuevo.</p>
                <UnstyledButton className={css.link} onClick={onDiscard}>
                  Descartar
                </UnstyledButton>
              </div>
            )}
            {lastRequest && !draft.restored && !replacement && (
              <div className={css.memory} data-testid='request-last-offer'>
                <IconHistory size={20} aria-hidden className={css.memoryIcon} />
                <p>
                  {lastRequest.state === 'done' ? (
                    <>Listo: copiamos lo de su solicitud #{lastRequest.id}. Revise y ajuste lo que cambió.</>
                  ) : lastRequest.state === 'failed' ? (
                    <>No se pudieron traer los datos de la #{lastRequest.id}.</>
                  ) : (
                    <>
                      La última vez ({lastRequest.ago}) pidió la <b>#{lastRequest.id}</b> «{lastRequest.subject}».
                    </>
                  )}
                </p>
                {lastRequest.state !== 'done' && (
                  <UnstyledButton className={css.memoryButton} onClick={onUseLast} disabled={lastRequest.state === 'loading' || status !== 'ready' || sending}>
                    {lastRequest.state === 'loading' && <Loader size={14} color='currentColor' />}
                    {lastRequest.state === 'failed' ? 'Reintentar' : 'Usar esos datos'}
                  </UnstyledButton>
                )}
              </div>
            )}
            {replacement ?? (
              <div className={css.fields}>
                {status === 'ready' && files.length > 0 && (
                  <div className={css.checklist} data-testid='request-documents-checklist'>
                    <span className={css.checklistTitle}>Este proceso pide</span>
                    <ul>
                      {files.map((file) => {
                        const ready = (documentCounts[file.id] ?? 0) > 0;
                        return (
                          <li key={file.id} data-ready={ready || undefined}>
                            {ready ? <IconCircleCheckFilled size={16} aria-hidden /> : <IconCircle size={16} aria-hidden />}
                            <span>{file.file_label}</span>
                            <em>{ready ? 'Adjunto' : file.required ? 'Obligatorio' : 'Opcional'}</em>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {before}
                <div {...problemOf('subject')}>
                  <TextInput label={labels.subject} size={inputSize} required withAsterisk={false} maxLength={SUBJECT_MAX} value={data.subject} onChange={(e) => onData('subject', e.currentTarget.value)} error={errors.subject} />
                </div>
                <div {...problemOf('descripcion') /* english-check-ignore: legacy API field */}>
                  <Textarea
                    label={labels.description === 'Descripción Detallada' ? 'Descripción' : labels.description}
                    placeholder='Cuente qué necesita y para cuándo'
                    size={inputSize}
                    required
                    withAsterisk={false}
                    autosize
                    minRows={3}
                    maxRows={10}
                    maxLength={DESCRIPTION_MAX}
                    value={description}
                    onChange={(e) => onData('descripcion', e.currentTarget.value) /* english-check-ignore: legacy API field */}
                    error={descriptionError}
                  />
                  <p className={css.counter}>{description.trim().length < 10 ? 'Mínimo 10 caracteres' : `${description.length} de 1.000`}</p>
                </div>

                {status === 'loading' && <Loader size='sm' aria-label='Cargando los campos del proceso' />}
                {status === 'failed' && (
                  <div role='alert'>
                    No se pudieron cargar los campos de este proceso.{' '}
                    <UnstyledButton className={css.link} onClick={onFieldsRetry}>
                      Reintentar
                    </UnstyledButton>
                  </div>
                )}
                {status === 'ready' &&
                  fields.map((field) => (
                    <div key={field.id} {...problemOf(`field_${field.id}`)} className={field.field_type === TABLE_FIELD_TYPE ? css.wideField : css.field}>
                      <RequestFieldInput phone={!desktop} field={field} value={values[field.id]} onChange={(value) => onValue(field.id, value)} companyId={Number(data.company) || undefined} error={errors[`field_${field.id}`]} />
                    </div>
                  ))}

                <section>
                  <h3 className={css.sectionTitle}>Documentos</h3>
                  {status === 'ready' &&
                    files.map((file) => (
                      <div key={file.id} {...problemOf(`file_${file.id}`)}>
                        <FileUpload
                          ticketId={0}
                          autoUpload={false}
                          onFilesChange={(list) => onDocument(file.id, list)}
                          compact={{ title: file.file_label, hint: file.required ? 'Obligatorio' : 'Opcional', error: errors[`file_${file.id}`] ? 'Falta este documento' : undefined }}
                        />
                      </div>
                    ))}
                  <FileUpload ticketId={0} autoUpload={false} onFilesChange={onAttachments} compact={{ title: files.length > 0 ? 'Otro archivo' : 'Archivo', hint: 'Opcional' }} />
                  {linkOpen || data.url ? (
                    <TextInput mt='sm' type='url' inputMode='url' size={inputSize} label={<OptionalLabel text='Enlace' />} placeholder='https://…' maxLength={URL_MAX} value={data.url} onChange={(e) => onData('url', e.currentTarget.value)} />
                  ) : (
                    <UnstyledButton className={css.link} onClick={() => setLinkOpen(true)}>
                      Agregar un enlace
                    </UnstyledButton>
                  )}
                </section>
                {draft.kept && (
                  <p className={css.muted} style={{ margin: 0 }}>
                    {attachmentCount > 0 ? 'Si cierra, el texto queda en este celular; los archivos no.' : 'Si cierra, el texto queda guardado en este celular.'}
                  </p>
                )}
              </div>
            )}
          </div>

          {!choosing && !replacement && (
            <div className={css.footer}>
              {submitProblem && (
                <div className={css.problem} role='alert'>
                  <IconAlertCircle size={20} aria-hidden />
                  <span>{submitProblem}</span>
                </div>
              )}
              {!submitProblem && problems > 0 && (
                <UnstyledButton className={css.problem} onClick={goToFirstProblem} data-testid='form-problems'>
                  <IconAlertCircle size={20} aria-hidden />
                  <span>{problems === 1 ? 'Revise 1 dato' : `Revise ${problems} datos`}</span>
                  <em>Ir al primero</em>
                </UnstyledButton>
              )}
              {desktop && (
                <UnstyledButton className={css.cancel} onClick={onClose} disabled={sending}>
                  Cancelar
                </UnstyledButton>
              )}
              <UnstyledButton
                className={css.submit}
                disabled={sending || status !== 'ready'}
                onClick={() => {
                  submittedRef.current = true;
                  onSubmit();
                }}
              >
                {sending && <Loader size={20} color='currentColor' />}
                {sending ? 'Creando…' : 'Crear solicitud'}
              </UnstyledButton>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
