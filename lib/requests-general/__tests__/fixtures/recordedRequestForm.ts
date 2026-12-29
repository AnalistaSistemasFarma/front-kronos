import { ORION_SIGNATURE_FIELD_TYPE } from '../../../orion/fieldType';
import { TABLE_FIELD_TYPE, isRowEmpty, parseTableConfig, serializeTableValue, validateTableRows, type TableRow } from '../../tableField';
import type { FormField, RequestFormData, RequiredFile } from '../../requestForm';

type Values = Record<number, number | string | TableRow[]>;

/**
 * Code of the form as it was in the page on 2026-12-25 (commit 2cfbcece), copied without changes so the tests
 * can compare its answers with lib/requests-general/requestForm.ts. Do not fix or tidy it.
 */
export function recordedRequestForm(formData: RequestFormData, formFields: FormField[], requiredFiles: RequiredFile[], fieldValues: Values, filesByDoc: Record<number, unknown[]>) {
  let lastErrors: Record<string, string> = {};
  let pruned = fieldValues;
  const setFieldValues = (change: (prev: Values) => Values) => {
    pruned = change(fieldValues);
  };

  const computeVisibility = () => {
    const selected = new Set<number>();
    const visibleFields: typeof formFields = [];
    for (const field of formFields) {
      const visible =
        field.conditions.length === 0 || field.conditions.some((c) => selected.has(c));
      if (visible) {
        visibleFields.push(field);
        const val = fieldValues[field.id];
        if (field.field_type === 'select' && typeof val === 'number') selected.add(val);
      }
    }
    return { visibleFields, selectedOptionIds: selected };
  };


  const { visibleFields, selectedOptionIds } = computeVisibility();

  const isFileVisible = (doc: { conditions: number[] }) =>
    doc.conditions.length === 0 || doc.conditions.some((c) => selectedOptionIds.has(c));

  const visibleRequiredFiles = requiredFiles.filter(isFileVisible);

  const collectVisibleFieldErrors = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    for (const field of visibleFields) {
      if (field.field_type === ORION_SIGNATURE_FIELD_TYPE) continue;
      const val = fieldValues[field.id];
      if (field.field_type === TABLE_FIELD_TYPE) {
        const columns = parseTableConfig(field.config_json).columns;
        const rows = Array.isArray(val) ? (val as TableRow[]) : [];
        const tableError = validateTableRows(columns, rows, field.required, field.field_label);
        if (tableError) errors[`field_${field.id}`] = tableError;
        continue;
      }
      const empty = val === undefined || val === null || val === '';
      if (field.required && empty) {
        errors[`field_${field.id}`] =
          field.field_type === 'select'
            ? `Debe seleccionar: ${field.field_label}`
            : `Debe completar: ${field.field_label}`;
      } else if (
        field.field_type === 'url' &&
        !empty &&
        typeof val === 'string' &&
        !/^https?:\/\/\S+$/i.test(val.trim())
      ) {
        errors[`field_${field.id}`] =
          `${field.field_label}: ingrese una URL válida que empiece por http:// o https://`;
      }
    }
    return errors;
  };

  const validateForm = () => {
    const errors: Record<string, string> = {};

    if (!formData.company) {
      errors.company = 'La empresa es obligatoria';
    }
    if (!formData.category) {
      errors.category = 'La categoría es obligatoria';
    }
    if (!formData.process) {
      errors.process = 'El proceso es obligatorio';
    }

    if (!formData.subject.trim()) {
      errors.subject = 'El asunto es obligatorio';
    }
    if (!formData.descripcion.trim()) { // english-check-ignore: legacy API field
      errors.descripcion = 'La descripción es obligatoria'; // english-check-ignore: legacy API field
    } else if (formData.descripcion.trim().length < 10) { // english-check-ignore: legacy API field
      errors.descripcion = 'La descripción debe tener al menos 10 caracteres'; // english-check-ignore: legacy API field
    }

    Object.assign(errors, collectVisibleFieldErrors());

    for (const doc of visibleRequiredFiles) {
      if (doc.required && !(filesByDoc[doc.id]?.length > 0)) {
        errors[`file_${doc.id}`] = `Debe adjuntar el documento: ${doc.file_label}`;
      }
    }

    lastErrors = errors;
    return Object.keys(errors).length === 0;
  };

  const buildFormValuesPayload = () =>
    visibleFields
      .filter((f) => {
        const v = fieldValues[f.id];
        if (f.field_type === TABLE_FIELD_TYPE) {
          const columns = parseTableConfig(f.config_json).columns;
          const rows = Array.isArray(v) ? (v as TableRow[]) : [];
          return rows.some((r) => !isRowEmpty(r, columns));
        }
        return v !== undefined && v !== null && v !== '';
      })
      .map((f) => {
        const v = fieldValues[f.id];
        if (f.field_type === TABLE_FIELD_TYPE) {
          const columns = parseTableConfig(f.config_json).columns;
          const rows = (Array.isArray(v) ? (v as TableRow[]) : []).filter(
            (r) => !isRowEmpty(r, columns)
          );
          return { id_field: f.id, value_text: serializeTableValue(rows) };
        }
        return f.field_type === 'select'
          ? { id_field: f.id, id_option: v }
          : { id_field: f.id, value_text: String(v) };
      });

  const prune = () => {
    const selected = new Set<number>();
    const visibleIds = new Set<number>();
    for (const field of formFields) {
      const visible =
        field.conditions.length === 0 || field.conditions.some((c) => selected.has(c));
      if (visible) {
        visibleIds.add(field.id);
        const val = fieldValues[field.id];
        if (field.field_type === 'select' && typeof val === 'number') selected.add(val);
      }
    }
    const toRemove = Object.keys(fieldValues)
      .map(Number)
      .filter((id) => !visibleIds.has(id));
    if (toRemove.length > 0) {
      setFieldValues((prev: Values) => {
        const next = { ...prev };
        toRemove.forEach((id) => delete next[id]);
        return next;
      });
    }
  };

  const valid = validateForm();
  prune();
  return {
    valid,
    errors: lastErrors,
    visibleFieldIds: visibleFields.map((f) => f.id),
    visibleFileIds: visibleRequiredFiles.map((f) => f.id),
    formValues: buildFormValuesPayload(),
    pruned,
  };
}
