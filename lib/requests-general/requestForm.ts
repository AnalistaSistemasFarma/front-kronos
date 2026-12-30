import { ORION_SIGNATURE_FIELD_TYPE } from '../orion/fieldType';
import { TABLE_FIELD_TYPE, filledAtTask, isRowEmpty, parseTableConfig, serializeTableValue, validateTableRows, type TableRow } from './tableField';

/**
 * Rules of the form that creates a request, without React: what is visible, what is missing and what is
 * sent. The computer and the phone use the same functions (2026-12-26). The contract is recorded in
 * e2e/requests/request-form-payloads.json.
 */
export type FormField = {
  id: number;
  field_label: string;
  field_type: string;
  required: boolean;
  options: { id: number; option_label: string }[];
  conditions: number[];
  config_json?: string | null;
};
export type RequiredFile = { id: number; file_label: string; required: boolean; conditions: number[] };
/** Option id for a list, rows for a table, free value for the rest. */
export type FieldValue = number | string | TableRow[];
export type FieldValues = Record<number, FieldValue>;
export type RequestFormData = {
  company: string;
  subject: string;
  category: string;
  process: string;
  descripcion: string; // english-check-ignore: legacy API field
  url: string;
};
export type FormErrors = Record<string, string>;

export const EMPTY_REQUEST_FORM: RequestFormData = {
  company: '',
  subject: '',
  category: '',
  process: '',
  descripcion: '', // english-check-ignore: legacy API field
  url: '',
};
export const SUBJECT_MAX = 254;
export const DESCRIPTION_MAX = 1000;
export const URL_MAX = 1000;
/** Process with its own names for the subject and the description. */
const VACANCY_PROCESS_ID = 4;

export function formLabels(process: string): { subject: string; description: string } {
  return parseInt(process) === VACANCY_PROCESS_ID
    ? { subject: 'Cargo', description: 'Conocimientos - Experiencia' }
    : { subject: 'Asunto', description: 'Descripción Detallada' };
}

/** Answers that the pages list as data of the request: not the signature, nor a table that has its own card. */
export const isListedAnswer = (answer: { field_type?: string | null; config_json?: string | null }) =>
  answer.field_type !== ORION_SIGNATURE_FIELD_TYPE && filledAtTask(answer.config_json) === null;

/** Fields that apply to the answers so far. Only the lists decide on other fields and documents. */
export function visibleFieldsOf(fields: FormField[], values: FieldValues): { visibleFields: FormField[]; selectedOptionIds: Set<number> } {
  const selectedOptionIds = new Set<number>();
  const visibleFields: FormField[] = [];
  for (const field of fields) {
    const visible = field.conditions.length === 0 || field.conditions.some((c) => selectedOptionIds.has(c));
    if (!visible || filledAtTask(field.config_json) !== null) continue;
    visibleFields.push(field);
    const value = values[field.id];
    if (field.field_type === 'select' && typeof value === 'number') selectedOptionIds.add(value);
  }
  return { visibleFields, selectedOptionIds };
}

export function visibleFilesOf<T extends { conditions: number[] }>(files: T[], selectedOptionIds: ReadonlySet<number>): T[] {
  return files.filter((file) => file.conditions.length === 0 || file.conditions.some((c) => selectedOptionIds.has(c)));
}

/** Drops the answers of fields that no longer apply; the same object when there is nothing to drop. */
export function withoutHiddenValues(fields: FormField[], values: FieldValues): FieldValues {
  const visible = new Set(visibleFieldsOf(fields, values).visibleFields.map((f) => f.id));
  const hidden = Object.keys(values)
    .map(Number)
    .filter((id) => !visible.has(id));
  if (hidden.length === 0) return values;
  const next = { ...values };
  for (const id of hidden) delete next[id];
  return next;
}

const rowsOf = (value: FieldValue | undefined): TableRow[] => (Array.isArray(value) ? value : []);

export function fieldErrorsOf(visibleFields: FormField[], values: FieldValues): FormErrors {
  const errors: FormErrors = {};
  for (const field of visibleFields) {
    // The signature is set up after the request exists.
    if (field.field_type === ORION_SIGNATURE_FIELD_TYPE) continue;
    const value = values[field.id];
    if (field.field_type === TABLE_FIELD_TYPE) {
      const tableError = validateTableRows(parseTableConfig(field.config_json).columns, rowsOf(value), field.required, field.field_label);
      if (tableError) errors[`field_${field.id}`] = tableError;
      continue;
    }
    const empty = value === undefined || value === null || value === '';
    if (field.required && empty) {
      errors[`field_${field.id}`] = field.field_type === 'select' ? `Debe seleccionar: ${field.field_label}` : `Debe completar: ${field.field_label}`;
    } else if (field.field_type === 'url' && !empty && typeof value === 'string' && !/^https?:\/\/\S+$/i.test(value.trim())) {
      errors[`field_${field.id}`] = `${field.field_label}: ingrese una URL válida que empiece por http:// o https://`;
    }
  }
  return errors;
}

export function requestFormErrors({
  data,
  visibleFields,
  values,
  visibleFiles,
  filesByDoc,
}: {
  data: RequestFormData;
  visibleFields: FormField[];
  values: FieldValues;
  visibleFiles: RequiredFile[];
  filesByDoc: Record<number, unknown[]>;
}): FormErrors {
  const errors: FormErrors = {};
  if (!data.company) errors.company = 'La empresa es obligatoria';
  if (!data.category) errors.category = 'La categoría es obligatoria';
  if (!data.process) errors.process = 'El proceso es obligatorio';
  if (!data.subject.trim()) errors.subject = 'El asunto es obligatorio';
  const description = data.descripcion.trim(); // english-check-ignore: legacy API field
  if (!description) errors.descripcion = 'La descripción es obligatoria'; // english-check-ignore: legacy API field
  else if (description.length < 10) errors.descripcion = 'La descripción debe tener al menos 10 caracteres'; // english-check-ignore: legacy API field
  Object.assign(errors, fieldErrorsOf(visibleFields, values));
  for (const file of visibleFiles) {
    if (file.required && !(filesByDoc[file.id]?.length > 0)) errors[`file_${file.id}`] = `Debe adjuntar el documento: ${file.file_label}`;
  }
  return errors;
}

/** Answers in the shape of createGeneralRequest.js: the option of a list, the text of the rest. */
export function formValuesPayload(visibleFields: FormField[], values: FieldValues) {
  const filled = visibleFields.filter((field) => {
    const value = values[field.id];
    if (field.field_type === TABLE_FIELD_TYPE) {
      const columns = parseTableConfig(field.config_json).columns;
      return rowsOf(value).some((row) => !isRowEmpty(row, columns));
    }
    return value !== undefined && value !== null && value !== '';
  });
  return filled.map((field) => {
    const value = values[field.id];
    if (field.field_type === TABLE_FIELD_TYPE) {
      const columns = parseTableConfig(field.config_json).columns;
      return { id_field: field.id, value_text: serializeTableValue(rowsOf(value).filter((row) => !isRowEmpty(row, columns))) };
    }
    return field.field_type === 'select' ? { id_field: field.id, id_option: value } : { id_field: field.id, value_text: String(value) };
  });
}

export function createRequestBody(input: { data: RequestFormData; userId: string | null; originTaskId: string | null; visibleFields: FormField[]; values: FieldValues }) {
  const { data } = input;
  return {
    company: data.company,
    subject: data.subject,
    descripcion: data.descripcion, // english-check-ignore: legacy API field
    category: parseInt(data.category),
    process: parseInt(data.process),
    createdby: input.userId,
    url: data.url,
    originTaskId: input.originTaskId || null,
    formValues: formValuesPayload(input.visibleFields, input.values),
  };
}

/** Currency by its type or, in old fields without one, by its name. */
export function isMoneyField(field: Pick<FormField, 'field_type' | 'field_label'>): boolean {
  return field.field_type === 'money' || /valor a pagar|monto/i.test(field.field_label);
}

/** Something would be lost if the form closed now. The company comes filled in, so it does not count. */
export function hasFormContent(data: RequestFormData, values: FieldValues, attachments: number): boolean {
  return Boolean(data.subject.trim() || data.descripcion.trim() || data.url.trim() || data.process) || Object.keys(values).length > 0 || attachments > 0; // english-check-ignore: legacy API field
}
