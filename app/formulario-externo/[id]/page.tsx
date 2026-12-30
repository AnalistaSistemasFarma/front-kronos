'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader } from '@mantine/core';
import { companyLogoSrc } from '@/components/ui/CompanyLogo';
import { PRIVACY_POLICY_LINK_TEXT, privacyPolicyPath } from '@/lib/pharmacovigilance/privacyPolicy';
import styles from './externalForm.module.css';
import {
  INITIALS_LABEL,
  INITIALS_MAX,
  dateBounds,
  dateError,
  isHiddenByAnswers,
  normalizeInitials,
} from '@/lib/pharmacovigilance/externalForm';
import { placesUrl, searchPlaces, type PlaceTuple } from '@/lib/pharmacovigilance/places';
import {
  institutionAnswer,
  matchOption,
  type BatchOption,
  type InstitutionOption,
  type ItemOption,
} from '@/lib/pharmacovigilance/sapLookups';
import { SuggestInput, type SuggestOption } from './SuggestInput';
import { EVIDENCE_ACCEPT, MAX_EVIDENCE_FILES, evidenceFileError } from '@/lib/pharmacovigilance/publicUpload';
import { brandText } from '../../../lib/brand/config';

// Public form (no login): shows only the fields of a process marked is_external.
// Multi-step layout grouped by field labels; advanced types fall back to text.

interface ExternalOption {
  id: number;
  option_label: string;
}

interface ExternalField {
  id: number;
  field_label: string;
  field_type: string;
  required: boolean;
  config_json?: string | null;
  options: ExternalOption[];
  conditions: number[];
}

interface ExternalFormConfig {
  process_name: string;
  company_name?: string | null;
  company_logo?: string | null;
  fields: ExternalField[];
  /** Temporary block in force: the form is not shown. */
  block?: { message: string } | null;
  /** Signed time the form was opened; the submit requires it (anti-abuse). */
  form_token?: string | null;
}

/* Prefer local landing logos (same as solicitudes). Avoid remote anniversary marks like logofarma25. */
const FARMALOGICA_LOGO_FALLBACK = '/landing/empresas/farmalogica-icono.png';
const RYAN_LOGO_FALLBACK = '/landing/empresas/ryan.png';
const OLP_LOGO_FALLBACK = '/landing/empresas/onelatam-pharma.svg';

type StepDef = {
  key: string;
  title: string;
  hint: string;
  match: RegExp;
  /** Lower is tried first when a label could match several steps (display order is the array order). */
  priority?: number;
};

// Small dots that burst around the check on the success screen (positions in the CSS, by order).
const SUCCESS_SPARKS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

const STEP_DEFS: StepDef[] = [
  {
    key: 'origin',
    title: 'Origen del reporte',
    hint: 'Indique dónde ocurrió el evento.',
    match: /\b(pa[ií]s|municipio|distrito|comuna|ciudad)\b/i,
  },
  {
    key: 'patient',
    title: 'Datos del paciente',
    hint: 'Información básica de quien presentó el evento.',
    match: /\b(iniciales|edad|peso|talla|grupo etario|reci[eé]n nacido|infante|sexo|embaraz)/i,
  },
  {
    key: 'event',
    title: 'Evento adverso',
    hint: 'Describa qué ocurrió y cuándo.',
    match: /\b(descripci[oó]n del evento|fecha del evento|resultado del evento|evento serio|seriedad)\b/i,
  },
  {
    key: 'medicine',
    title: 'Medicamento sospechoso',
    hint: 'Datos del medicamento relacionado con el evento.',
    match:
      /\b(medicamento|indicaci[oó]n|dosis|frecuencia|tratamiento|v[ií]a de administraci[oó]n|registro sanitario|lote|diluyente|acci[oó]n tomada)\b/i,
  },
  {
    key: 'history',
    title: 'Historial y estudios',
    hint: 'Antecedentes, otros medicamentos y exámenes (si aplica).',
    match: /\b(antecedentes|concomitantes|estudios|laboratorio|historial)\b/i,
  },
  {
    key: 'reporter',
    title: 'Datos del reportante',
    hint: 'Quién envía el reporte y cómo contactarlo.',
    match: /\b(reportante|profesi[oó]n|instituci[oó]n|tel[eé]fono|correo)\b/i,
  },
];

// Technovigilance form: the same 7 sections as the One Latam Pharma website form.
const TECHNO_STEP_DEFS: StepDef[] = [
  {
    key: 'type',
    title: 'Tipo de reporte',
    hint: 'Clasificación inicial del reporte.',
    match: /clasificaci[oó]n inicial|tipo de reporte/i,
    priority: 1,
  },
  {
    key: 'reporter',
    title: 'Información del reportante',
    hint: 'Quién reporta, desde dónde y cómo contactarlo.',
    match:
      /\b(pa[ií]s|municipio|ciudad|reportante|correo|tel[eé]fono|cargo|profesi[oó]n|distribuidor|tercero|acta|instituci[oó]n)\b/i,
    priority: 5,
  },
  {
    key: 'case',
    title: 'Información del caso',
    hint: 'Qué ocurrió, cuándo y qué se hizo.',
    match: /\b(evento|incidente|desenlace|acciones|aparici[oó]n|manifiesta)\b/i,
    priority: 6,
  },
  {
    key: 'device',
    title: 'Producto involucrado',
    hint: 'Datos del dispositivo médico relacionado con el evento.',
    match:
      /\b(producto|dispositivo|fabricante|lote|registro sanitario|serial|modelo|software|udi|vencimiento|colocaci[oó]n|retiro)\b/i,
    priority: 4,
  },
  {
    key: 'patient',
    title: 'Paciente afectado',
    hint: 'Datos básicos del paciente (si aplica).',
    match: /\b(iniciales|edad|estatura|talla|peso|sexo|diagn[oó]stico)/i,
    priority: 3,
  },
  {
    key: 'evidence',
    title: 'Evidencias y soportes',
    hint: 'Reporte ante el INVIMA y observaciones.',
    match: /\b(invima|observaciones|evidencia|soporte)/i,
    priority: 2,
  },
  {
    key: 'consent',
    title: 'Autorizaciones y envío',
    hint: 'Confirme las autorizaciones para enviar el reporte.',
    match: /^\s*(autorizo|declaro)\b/i,
    priority: 0,
  },
];

// Pharmacovigilance «smart» fields, matched by label like the steps above.
const COUNTRY_LABEL = /^\s*pa[ií]s\b/i;
const MUNICIPALITY_LABEL = /\bmunicipio\b/i;
const DRUG_LABEL = /nombre del medicamento/i;
const LOT_LABEL = /n[uú]mero de lote/i;
const REGISTRATION_LABEL = /registro sanitario/i;
const DOSE_LABEL = /^\s*dosis\b/i;
const ROUTE_LABEL = /^\s*v[ií]a de administraci[oó]n/i;
const INSTITUTION_LABEL = /^\s*instituci[oó]n\b/i;
// Consent questions of the form (one option such as «Sí, autorizo»): shown as a checkbox.
const CONSENT_LABEL = /^\s*(autorizo|declaro)\b/i;
const DATA_CONSENT_LABEL = /^\s*autorizo\b.*datos/i;

const LONG_TEXT = /\b(descripci[oó]n|antecedentes|concomitantes|estudios|observaciones)\b/i;

function groupFields(fields: ExternalField[], defs: StepDef[] = STEP_DEFS) {
  const buckets = new Map<string, ExternalField[]>();
  const other: ExternalField[] = [];
  const byPriority = [...defs].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

  for (const field of fields) {
    const def = byPriority.find((s) => s.match.test(field.field_label));
    if (!def) {
      other.push(field);
      continue;
    }
    const list = buckets.get(def.key) || [];
    list.push(field);
    buckets.set(def.key, list);
  }

  const steps = defs.filter((d) => (buckets.get(d.key) || []).length > 0).map((d) => ({
    key: d.key,
    title: d.title,
    hint: d.hint,
    fields: buckets.get(d.key) || [],
  }));

  if (other.length) {
    steps.push({
      key: 'extra',
      title: 'Información adicional',
      hint: 'Complete los datos restantes.',
      fields: other,
    });
  }

  if (steps.length === 0) {
    return [
      {
        key: 'all',
        title: 'Formulario',
        hint: 'Complete los campos y envíe su solicitud.',
        fields,
      },
    ];
  }

  return steps;
}

function isWideField(field: ExternalField) {
  if (LONG_TEXT.test(field.field_label)) return true;
  if (field.field_type === 'text' && /descripci|anteced|concomit|estudio|acci[oó]n/i.test(field.field_label)) {
    return true;
  }
  return false;
}

export default function ExternalFormPage() {
  const params = useParams();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id as string);

  const [config, setConfig] = useState<ExternalFormConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fieldValues, setFieldValues] = useState<Record<number, number | string>>({});
  const [formErrors, setFormErrors] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<number | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [privacyOk, setPrivacyOk] = useState(false);
  /** Honeypot: hidden from people; only bots fill it. */
  const [website, setWebsite] = useState('');
  // Evidence (photos/video/PDF) uploaded right after the report is created.
  const [evidence, setEvidence] = useState<File[]>([]);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<{ ok: string[]; failed: string[] } | null>(null);
  // Product picked from SAP (fills registration, route and suggests lots and dose).
  const [pickedItem, setPickedItem] = useState<ItemOption | null>(null);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const placesCache = useRef(new Map<string, PlaceTuple[]>());

  useEffect(() => {
    if (!id) return;
    let active = true;
    (async () => {
      try {
        setLoading(true);
        const res = await fetch(`/api/public/external-form/${id}`);
        if (!active) return;
        if (res.status === 404) {
          setLoadError('Este formulario no está disponible.');
          return;
        }
        if (!res.ok) {
          setLoadError('No se pudo cargar el formulario. Intente más tarde.');
          return;
        }
        const data: ExternalFormConfig = await res.json();
        if (data.block) {
          setLoadError(data.block.message);
          return;
        }
        setConfig(data);
      } catch {
        if (active) setLoadError('No se pudo cargar el formulario. Intente más tarde.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [id]);

  // Technovigilance (medical devices) uses the same smart form as pharmacovigilance.
  const isTechnovigilance = /tecno|dispositivo m[eé]dico/i.test(config?.process_name || '');
  const isPharmacovigilance = isTechnovigilance || /farmaco|evento advers/i.test(config?.process_name || '');

  // Current answer of the first field whose label matches (option label for selects).
  const answerByLabel = useMemo(() => {
    const fields = config?.fields || [];
    return (pattern: RegExp): string | null => {
      const field = fields.find((f) => pattern.test(f.field_label));
      if (!field) return null;
      const v = fieldValues[field.id];
      if (v === undefined || v === '') return null;
      if (field.field_type === 'select') return field.options.find((o) => o.id === v)?.option_label ?? null;
      return String(v);
    };
  }, [config, fieldValues]);

  const visibleFields = useMemo(() => {
    const selected = new Set<number>();
    const vis: ExternalField[] = [];
    for (const field of config?.fields || []) {
      const visible =
        (field.conditions.length === 0 || field.conditions.some((c) => selected.has(c))) &&
        // Smart form: e.g. no pregnancy question for a male patient.
        !(isPharmacovigilance && isHiddenByAnswers(field.field_label, answerByLabel));
      if (visible) {
        vis.push(field);
        const val = fieldValues[field.id];
        if (field.field_type === 'select' && typeof val === 'number') selected.add(val);
      }
    }
    return vis;
  }, [config, fieldValues, isPharmacovigilance, answerByLabel]);

  const steps = useMemo(
    () => groupFields(visibleFields, isTechnovigilance ? TECHNO_STEP_DEFS : STEP_DEFS),
    [visibleFields, isTechnovigilance]
  );
  const safeStep = Math.min(stepIndex, Math.max(steps.length - 1, 0));
  const current = steps[safeStep];
  const isLast = safeStep >= steps.length - 1;
  const progressPct = steps.length ? ((safeStep + 1) / steps.length) * 100 : 0;
  const companyName = (config?.company_name || '')
    .replace(/\s+S\.?A\.?S?\.?\s*$/i, '')
    .replace(/\s+DE COLOMBIA\s*$/i, '')
    .trim();
  const isFarmalogica = /farmal[oó]gica/i.test(companyName);
  const isRyan = /laboratorios\s*ryan|\bryan\b/i.test(companyName);
  const isOlp = /onelatam|one\s*latam|\bolp\b/i.test(companyName);
  const brandName =
    companyName ||
    (isFarmalogica ? 'Farmalógica' : isRyan ? 'Laboratorios Ryan' : isOlp ? 'One Latam Pharma' : brandText('SynerLink'));
  const brandSub = isTechnovigilance ? 'Tecnovigilancia' : isPharmacovigilance ? 'Farmacovigilancia' : 'Formulario externo';
  const kicker = isTechnovigilance
    ? 'Reporte de evento o incidente con dispositivo médico'
    : isPharmacovigilance
      ? 'Reporte de evento adverso'
      : 'Solicitud externa';
  const successTitle = isPharmacovigilance ? 'Reporte enviado' : 'Solicitud enviada';
  // Personal-data policy PDF of the company (vigilance forms): opened from the consent and the final screen.
  const policyHref = isPharmacovigilance ? privacyPolicyPath(config?.company_name) : null;
  const policyLink = policyHref ? (
    <a className={styles.policyLink} href={policyHref} target="_blank" rel="noopener noreferrer">
      {PRIVACY_POLICY_LINK_TEXT} (PDF)
    </a>
  ) : null;
  const successLead = isTechnovigilance
    ? 'Recibimos su reporte de tecnovigilancia. El equipo lo revisará y hará seguimiento según corresponda.'
    : isPharmacovigilance
      ? 'Recibimos su reporte de farmacovigilancia. El equipo lo revisará y hará seguimiento según corresponda.'
      : 'Hemos recibido su solicitud correctamente. El área encargada la revisará.';
  const submitLabel = isPharmacovigilance ? 'Enviar reporte' : 'Enviar solicitud';
  const localLogo =
    companyLogoSrc(config?.company_name) ||
    (isOlp
      ? OLP_LOGO_FALLBACK
      : isRyan
        ? RYAN_LOGO_FALLBACK
        : isFarmalogica
          ? FARMALOGICA_LOGO_FALLBACK
          : null);
  // Prefer local brand assets used in solicitudes over company.company_logo (often anniversary SVG).
  const logoFallback = localLogo;
  const logoSrc = localLogo || config?.company_logo || null;
  const themeClass = isOlp
    ? styles.themeOlp
    : isRyan
      ? styles.themeRyan
      : isFarmalogica
        ? styles.themeFarmalogica
        : '';
  const pageClass = `${styles.page}${themeClass ? ` ${themeClass}` : ''}`;

  const isMoneyField = (label: string) => /valor a pagar|monto/i.test(label);

  const setValue = (fieldId: number, value: number | string | undefined) => {
    setFieldValues((prev) => {
      const next = { ...prev };
      if (value === undefined || value === '' || value === null) delete next[fieldId];
      else next[fieldId] = value;
      return next;
    });
    setFormErrors((prev) => {
      if (!prev[fieldId]) return prev;
      const next = { ...prev };
      delete next[fieldId];
      return next;
    });
  };

  const validateFields = (fields: ExternalField[]) => {
    const errors: Record<number, string> = {};
    for (const field of fields) {
      const val = fieldValues[field.id];
      if (isPharmacovigilance && field.field_type === 'date' && typeof val === 'string') {
        const dateErr = dateError(val, dateBounds(field.field_label, answerByLabel));
        if (dateErr) {
          errors[field.id] = dateErr;
          continue;
        }
      }
      if (!field.required) continue;
      const empty = val === undefined || val === null || val === '';
      if (empty) {
        errors[field.id] =
          field.field_type === 'select'
            ? `Debe seleccionar: ${field.field_label}`
            : `Debe completar: ${field.field_label}`;
      }
    }
    setFormErrors((prev) => {
      const kept = { ...prev };
      for (const f of fields) delete kept[f.id];
      return { ...kept, ...errors };
    });
    return Object.keys(errors).length === 0;
  };

  const goNext = () => {
    if (!current) return;
    if (!validateFields(current.fields)) return;
    setSubmitError(null);
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };

  const goPrev = () => {
    setSubmitError(null);
    setStepIndex((i) => Math.max(i - 1, 0));
  };

  const handleSubmit = async () => {
    setSubmitError(null);
    if (!validateFields(visibleFields)) {
      const firstBadStep = steps.findIndex((s) =>
        s.fields.some((f) => f.required && (fieldValues[f.id] === undefined || fieldValues[f.id] === ''))
      );
      if (firstBadStep >= 0) setStepIndex(firstBadStep);
      return;
    }
    if (!privacyOk && !hasDataConsentField) {
      setSubmitError('Debe aceptar el tratamiento de datos personales para enviar el reporte.');
      return;
    }

    try {
      setSubmitting(true);
      const formValues = visibleFields
        .filter((f) => {
          const v = fieldValues[f.id];
          return v !== undefined && v !== null && v !== '';
        })
        .map((f) => {
          const v = fieldValues[f.id];
          return f.field_type === 'select'
            ? { id_field: f.id, id_option: v }
            : { id_field: f.id, value_text: String(v) };
        });

      const res = await fetch(`/api/public/external-form/${id}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formValues, form_token: config?.form_token ?? null, website }),
      });

      if (!res.ok) {
        let detail = 'No se pudo enviar la solicitud. Intente de nuevo.';
        try {
          const data = await res.json();
          if (data?.error) detail = data.error;
        } catch {
          /* noop */
        }
        setSubmitError(detail);
        return;
      }

      const data = await res.json();
      const newId = Number(data.id_request) || 0;
      if (evidence.length > 0) setUploadResult(await uploadEvidence(data.upload_token));
      setSubmitted(newId);
    } catch {
      setSubmitError('No se pudo enviar la solicitud. Intente de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  const fieldByLabel = (pattern: RegExp, type?: string) =>
    (config?.fields || []).find((f) => pattern.test(f.field_label) && (!type || f.field_type === type)) ?? null;

  const lookupSap = async <T,>(params: Record<string, string>): Promise<T[]> => {
    const res = await fetch(`/api/public/external-form/${id}/sap-lookup?${new URLSearchParams(params)}`);
    if (!res.ok) throw new Error('lookup');
    const data = (await res.json()) as { results?: T[] };
    return data.results ?? [];
  };

  const loadPlaces = async (q: string): Promise<SuggestOption<string>[]> => {
    const url = placesUrl(answerByLabel(COUNTRY_LABEL));
    if (!url) {
      // «Otro» (or a country without its own list): search the cities and towns of the whole world.
      const res = await fetch(`/api/public/places?${new URLSearchParams({ q })}`);
      if (!res.ok) throw new Error('places');
      const data = (await res.json()) as { results?: { name: string; label: string; region: string; country: string }[] };
      return (data.results ?? []).map((p) => ({
        key: p.label,
        label: p.name,
        sub: [p.region, p.country].filter(Boolean).join(', '),
        data: p.label,
      }));
    }
    let list = placesCache.current.get(url);
    if (!list) {
      const res = await fetch(url);
      if (!res.ok) throw new Error('places');
      list = (await res.json()) as PlaceTuple[];
      placesCache.current.set(url, list);
    }
    return searchPlaces(list, q, 15).map((p) => ({ key: p.label, label: p.name, sub: p.region, data: p.label }));
  };

  const pickItem = (item: ItemOption) => {
    setPickedItem(item);
    setBatches([]);
    const drug = fieldByLabel(DRUG_LABEL);
    if (drug) setValue(drug.id, item.name);
    const reg = fieldByLabel(REGISTRATION_LABEL);
    if (reg && item.sanitaryRegistration) setValue(reg.id, item.sanitaryRegistration);
    const route = fieldByLabel(ROUTE_LABEL, 'select');
    if (route && item.route && fieldValues[route.id] === undefined) {
      const opt = matchOption(route.options, item.route);
      if (opt) setValue(route.id, opt.id);
    }
    if (item.code) {
      lookupSap<BatchOption>({ kind: 'batch', itemCode: item.code })
        .then(setBatches)
        .catch(() => setBatches([]));
    }
  };

  // Dose ideas from the product data (the reporter can always type another).
  const doseHints = pickedItem
    ? [pickedItem.strength, pickedItem.dosageForm && `1 ${pickedItem.dosageForm.toLowerCase()}`].filter(Boolean)
    : [];

  // The form already asks for the data-processing consent (technovigilance): no extra checkbox.
  const hasDataConsentField = Boolean(isPharmacovigilance && fieldByLabel(DATA_CONSENT_LABEL));

  const addEvidence = (list: FileList | null) => {
    if (!list) return;
    const next = [...evidence];
    let err: string | null = null;
    for (const file of Array.from(list)) {
      if (next.length >= MAX_EVIDENCE_FILES) {
        err = `Máximo ${MAX_EVIDENCE_FILES} archivos.`;
        break;
      }
      const bad = evidenceFileError(file.name, file.type, file.size);
      if (bad) err = bad;
      else next.push(file);
    }
    setEvidence(next);
    setEvidenceError(err);
  };

  const uploadEvidence = async (token: unknown): Promise<{ ok: string[]; failed: string[] }> => {
    const ok: string[] = [];
    const failed: string[] = [];
    if (typeof token !== 'string') return { ok, failed: evidence.map((f) => f.name) };
    for (const [i, file] of evidence.entries()) {
      setUploadNote(`Subiendo archivos ${i + 1} de ${evidence.length}…`);
      try {
        const body = new FormData();
        body.append('token', token);
        body.append('file', file, file.name);
        const res = await fetch(`/api/public/external-form/${id}/attachments`, { method: 'POST', body });
        if (res.ok) ok.push(file.name);
        else failed.push(file.name);
      } catch {
        failed.push(file.name);
      }
    }
    setUploadNote(null);
    return { ok, failed };
  };

  const renderEvidencePicker = () => (
    <div className={styles.span2}>
      <label className={styles.fieldLabel} htmlFor="ef-evidence">
        Adjuntar evidencias (opcional)
      </label>
      <input
        id="ef-evidence"
        className={styles.control}
        type="file"
        multiple
        accept={EVIDENCE_ACCEPT}
        onChange={(e) => {
          addEvidence(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <div className={styles.fieldHint}>
        Fotos o video de la falla, o documentos en PDF. Máximo {MAX_EVIDENCE_FILES} archivos de 25 MB.
      </div>
      {evidence.length > 0 ? (
        <ul className={styles.evidenceList}>
          {evidence.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span>
                {f.name} · {(f.size / 1024 / 1024).toFixed(1)} MB
              </span>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => setEvidence((list) => list.filter((_, j) => j !== i))}
              >
                Quitar
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {evidenceError ? <div className={styles.errorText}>{evidenceError}</div> : null}
    </div>
  );

  const renderSmartField = (
    field: ExternalField,
    raw: number | string | undefined,
    err: string | undefined,
    wrapClass: string | undefined
  ) => {
    const label = field.field_label;
    const text = typeof raw === 'string' ? raw : '';
    const head = (
      <label className={styles.fieldLabel} htmlFor={`ef-${field.id}`}>
        {label}
        {field.required ? <span className={styles.req}>*</span> : null}
      </label>
    );
    const tail = (hint?: string) => (
      <>
        {hint ? <div className={styles.fieldHint}>{hint}</div> : null}
        {err ? <div className={styles.errorText}>{err}</div> : null}
      </>
    );

    if (MUNICIPALITY_LABEL.test(label)) {
      const country = answerByLabel(COUNTRY_LABEL);
      // Countries with their own list search it in the browser; any other country searches the world list.
      const hasList = Boolean(country);
      const worldSearch = Boolean(country) && !placesUrl(country);
      return (
        <div key={field.id} className={wrapClass}>
          {head}
          <SuggestInput<string>
            id={`ef-${field.id}`}
            value={text}
            minChars={2}
            invalid={Boolean(err)}
            placeholder={country ? 'Escriba para buscar…' : 'Elija primero el país'}
            onChange={(v) => setValue(field.id, v)}
            onPick={(o) => setValue(field.id, o.data)}
            load={hasList ? loadPlaces : async () => []}
          />
          {tail(worldSearch ? 'Busque la ciudad o municipio de cualquier país. Si no aparece, escríbalo completo.' : undefined)}
        </div>
      );
    }

    if (DRUG_LABEL.test(label)) {
      return (
        <div key={field.id} className={wrapClass}>
          {head}
          <SuggestInput<ItemOption>
            id={`ef-${field.id}`}
            value={text}
            invalid={Boolean(err)}
            placeholder="Escriba el nombre o código del producto"
            onChange={(v) => {
              setValue(field.id, v);
              if (pickedItem && v !== pickedItem.name) {
                setPickedItem(null);
                setBatches([]);
              }
            }}
            onPick={(o) => pickItem(o.data)}
            load={async (q) =>
              (await lookupSap<ItemOption>({ kind: 'item', q })).map((it) => ({
                key: it.code,
                label: it.name,
                sub: [it.code, it.sanitaryRegistration && `Reg. ${it.sanitaryRegistration}`, it.strength]
                  .filter(Boolean)
                  .join(' · '),
                data: it,
              }))
            }
          />
          {tail(
            pickedItem
              ? [pickedItem.activeIngredient, pickedItem.dosageForm, pickedItem.presentation].filter(Boolean).join(' · ') ||
                  undefined
              : 'Al elegir el producto se llenan el registro sanitario y la vía, y se sugieren los lotes.'
          )}
        </div>
      );
    }

    if (LOT_LABEL.test(label) || DOSE_LABEL.test(label)) {
      const isLot = LOT_LABEL.test(label);
      const listId = `ef-${field.id}-options`;
      const hasOptions = isLot ? batches.length > 0 : doseHints.length > 0;
      return (
        <div key={field.id} className={wrapClass}>
          {head}
          <input
            id={`ef-${field.id}`}
            className={`${styles.control} ${err ? styles.invalid : ''}`}
            type="text"
            autoComplete="off"
            list={hasOptions ? listId : undefined}
            required={field.required}
            value={text}
            onChange={(e) => setValue(field.id, e.currentTarget.value)}
            placeholder={isLot ? (hasOptions ? 'Elija o escriba el lote' : 'Ingrese el lote') : 'Ej.: 500 mg'}
          />
          {hasOptions ? (
            <datalist id={listId}>
              {isLot
                ? batches.map((b) => (
                    <option key={b.batch} value={b.batch}>
                      {b.expirationDate ? `Vence ${b.expirationDate}` : ''}
                    </option>
                  ))
                : doseHints.map((d) => <option key={d} value={d} />)}
            </datalist>
          ) : null}
          {tail(
            isLot && hasOptions
              ? 'Lotes del producto elegido. Si no aparece, escríbalo como está en la caja.'
              : !isLot && hasOptions
                ? 'Sugerencias según el producto elegido.'
                : undefined
          )}
        </div>
      );
    }

    if (INSTITUTION_LABEL.test(label)) {
      return (
        <div key={field.id} className={wrapClass}>
          {head}
          <SuggestInput<InstitutionOption>
            id={`ef-${field.id}`}
            value={text}
            invalid={Boolean(err)}
            placeholder="Escriba el nombre de la institución"
            onChange={(v) => setValue(field.id, v)}
            onPick={(o) => setValue(field.id, institutionAnswer(o.data))}
            load={async (q) =>
              (await lookupSap<InstitutionOption>({ kind: 'institution', q })).map((i, idx) => ({
                key: `${i.name}-${idx}`,
                label: i.name,
                sub: i.city,
                data: i,
              }))
            }
          />
          {tail('Si no aparece, escríbala a mano.')}
        </div>
      );
    }

    return null;
  };

  const renderField = (field: ExternalField) => {
    const raw = fieldValues[field.id];
    const err = formErrors[field.id];
    const wide = isWideField(field);
    const wrapClass = wide ? `${styles.span2}` : undefined;

    const label = (
      <label className={styles.fieldLabel} htmlFor={`ef-${field.id}`}>
        {field.field_label}
        {field.required ? <span className={styles.req}>*</span> : null}
      </label>
    );

    if (isPharmacovigilance && field.field_type === 'select' && field.options.length === 1 && CONSENT_LABEL.test(field.field_label)) {
      const only = field.options[0];
      return (
        <div key={field.id} className={styles.span2}>
          <label className={styles.privacy}>
            <input
              id={`ef-${field.id}`}
              type="checkbox"
              checked={raw === only.id}
              onChange={(e) => setValue(field.id, e.target.checked ? only.id : undefined)}
            />
            <span className={styles.privacyText}>
              {field.field_label}
              {field.required ? <span className={styles.req}>*</span> : null}
            </span>
          </label>
          {DATA_CONSENT_LABEL.test(field.field_label) ? policyLink : null}
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    if (field.field_type === 'select') {
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <select
            id={`ef-${field.id}`}
            className={`${styles.select} ${err ? styles.invalid : ''}`}
            required={field.required}
            value={typeof raw === 'number' ? String(raw) : ''}
            onChange={(e) => {
              setValue(field.id, e.target.value ? parseInt(e.target.value, 10) : undefined);
              // A new country invalidates the municipality typed for the previous one.
              if (isPharmacovigilance && COUNTRY_LABEL.test(field.field_label)) {
                const muni = fieldByLabel(MUNICIPALITY_LABEL);
                if (muni) setValue(muni.id, undefined);
              }
            }}
          >
            <option value="">Seleccione una opción</option>
            {field.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.option_label}
              </option>
            ))}
          </select>
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    if (isMoneyField(field.field_label) || field.field_type === 'number') {
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <input
            id={`ef-${field.id}`}
            className={`${styles.control} ${err ? styles.invalid : ''}`}
            type="number"
            inputMode="decimal"
            required={field.required}
            value={raw === undefined || raw === '' ? '' : String(raw)}
            onChange={(e) => {
              const v = e.target.value;
              setValue(field.id, v === '' ? undefined : Number(v));
            }}
          />
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    if (field.field_type === 'date') {
      // Pharmacovigilance dates cannot be in the future (end of treatment not before its start).
      const bounds = isPharmacovigilance ? dateBounds(field.field_label, answerByLabel) : null;
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <input
            id={`ef-${field.id}`}
            className={`${styles.control} ${err ? styles.invalid : ''}`}
            type="date"
            min={bounds?.min}
            max={bounds?.max}
            required={field.required}
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => setValue(field.id, e.currentTarget.value)}
          />
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    if (LONG_TEXT.test(field.field_label) || field.field_label.length > 40) {
      return (
        <div key={field.id} className={styles.span2}>
          {label}
          <textarea
            id={`ef-${field.id}`}
            className={`${styles.textarea} ${err ? styles.invalid : ''}`}
            required={field.required}
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => setValue(field.id, e.currentTarget.value)}
            placeholder="Escriba aquí…"
          />
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    const smart = isPharmacovigilance ? renderSmartField(field, raw, err, wrapClass) : null;
    if (smart) return smart;

    if (isPharmacovigilance && INITIALS_LABEL.test(field.field_label)) {
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <input
            id={`ef-${field.id}`}
            className={`${styles.control} ${err ? styles.invalid : ''}`}
            type="text"
            autoComplete="off"
            maxLength={INITIALS_MAX}
            required={field.required}
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => setValue(field.id, normalizeInitials(e.currentTarget.value))}
            placeholder="Ingrese las primeras letras del nombre y apellidos"
          />
          <div className={styles.fieldHint}>
            Ejemplo: Pedro Alfonso Fernández → PAF. Máximo {INITIALS_MAX} letras.
          </div>
          {err ? <div className={styles.errorText}>{err}</div> : null}
        </div>
      );
    }

    return (
      <div key={field.id} className={wrapClass}>
        {label}
        <input
          id={`ef-${field.id}`}
          className={`${styles.control} ${err ? styles.invalid : ''}`}
          type="text"
          required={field.required}
          value={typeof raw === 'string' ? raw : ''}
          onChange={(e) => setValue(field.id, e.currentTarget.value)}
          placeholder="Ingrese el valor"
        />
        {err ? <div className={styles.errorText}>{err}</div> : null}
      </div>
    );
  };

  if (loading) {
    return (
      <div className={styles.stateCard}>
        <div className={styles.stateInner}>
          <Loader size="sm" color="teal" />
          <p className={styles.lead} style={{ marginTop: '0.85rem' }}>
            Cargando formulario…
          </p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className={styles.stateCard}>
        <div className={styles.stateInner}>
          <h1 className={styles.title}>No disponible</h1>
          <p className={styles.lead}>{loadError}</p>
        </div>
      </div>
    );
  }

  if (submitted !== null) {
    return (
      <div className={pageClass}>
        <div className={styles.stateCard}>
          <div className={`${styles.stateInner} ${styles.successCard}`} role="status">
            <div className={styles.successIcon} aria-hidden>
              <span className={styles.successRipple} />
              {SUCCESS_SPARKS.map((spark) => (
                <span key={spark} className={styles.successSpark} />
              ))}
              <svg className={styles.successSvg} viewBox="0 0 52 52" focusable="false">
                <circle className={styles.successCircle} cx="26" cy="26" r="24" fill="none" />
                <path className={styles.successCheck} fill="none" d="M15 27.5l7.5 7.5L37.5 19" />
              </svg>
            </div>
            <h1 className={`${styles.title} ${styles.successReveal}`}>{successTitle}</h1>
            <p className={`${styles.lead} ${styles.successReveal}`}>{successLead}</p>
            {submitted ? (
              <div className={`${styles.radicado} ${styles.successReveal} ${styles.successStamp}`}>Radicado #{submitted}</div>
            ) : null}
            {uploadResult && uploadResult.ok.length > 0 ? (
              <p className={styles.lead}>Se adjuntaron {uploadResult.ok.length} archivo(s).</p>
            ) : null}
            {uploadResult && uploadResult.failed.length > 0 ? (
              <p className={styles.lead}>
                No se pudieron adjuntar: {uploadResult.failed.join(', ')}. Puede enviarlos respondiendo el correo de acuse
                de recibo.
              </p>
            ) : null}
            {policyLink}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <div className={styles.shell}>
        <div className={styles.brandBar}>
          <div className={styles.brandMark}>
            {logoSrc ? (
              <div className={styles.logoWrap}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.logo}
                  src={logoSrc}
                  alt={`Logo ${brandName}`}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (logoFallback && !img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = logoFallback;
                      return;
                    }
                    img.style.display = 'none';
                  }}
                />
              </div>
            ) : null}
            <div className={styles.brandText}>
              <span className={styles.brandName}>{brandName}</span>
              <span className={styles.brandSub}>{brandSub}</span>
            </div>
          </div>
          <span className={styles.secureHint}>Formulario seguro · sin inicio de sesión</span>
        </div>

        <header className={styles.hero}>
          <div className={styles.kicker}>{kicker}</div>
          <h1 className={styles.title}>{config?.process_name || 'Solicitud'}</h1>
          <p className={styles.lead}>
            Complete el formulario por pasos. Al enviarlo se crea la solicitud automáticamente.
          </p>
        </header>

        <div className={styles.card}>
          <input
            type="text"
            name="website"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }}
          />
          {steps.length > 1 ? (
            <div className={styles.steps} role="tablist" aria-label="Pasos del formulario">
              {steps.map((step, idx) => {
                const done = idx < safeStep;
                const active = idx === safeStep;
                return (
                  <button
                    key={step.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.stepChip} ${active ? styles.stepChipActive : ''} ${done ? styles.stepChipDone : ''}`}
                    onClick={() => {
                      if (idx <= safeStep) setStepIndex(idx);
                    }}
                  >
                    <span className={styles.stepIndex}>{done ? '✓' : idx + 1}</span>
                    {step.title}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className={styles.progressTrack} aria-hidden>
            <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
          </div>

          <div className={styles.body}>
            {submitError ? <div className={styles.alert}>{submitError}</div> : null}

            {current ? (
              <>
                <h2 className={styles.sectionTitle}>{current.title}</h2>
                <p className={styles.sectionHint}>{current.hint}</p>
                <div className={styles.grid}>
                  {current.fields.length === 0 ? (
                    <p className={styles.sectionHint}>No hay campos en este paso.</p>
                  ) : (
                    current.fields.map(renderField)
                  )}
                  {/* Evidence: in «Evidencias y soportes» (technovigilance), else on the last step. */}
                  {isPharmacovigilance && (current.key === 'evidence' || (isLast && !steps.some((st) => st.key === 'evidence')))
                    ? renderEvidencePicker()
                    : null}
                </div>
              </>
            ) : null}

            {isLast && !hasDataConsentField ? (
              <label className={styles.privacy}>
                <input
                  type="checkbox"
                  checked={privacyOk}
                  onChange={(e) => setPrivacyOk(e.target.checked)}
                />
                <span className={styles.privacyText}>
                  {isPharmacovigilance
                    ? `Autorizo el tratamiento de mis datos personales para la gestión de farmacovigilancia y el seguimiento del reporte, de acuerdo con la política de privacidad de ${brandName}.`
                    : 'Autorizo el tratamiento de mis datos personales para gestionar esta solicitud.'}
                </span>
              </label>
            ) : null}
            {isLast && !hasDataConsentField ? policyLink : null}

            <div className={styles.footer}>
              <span className={styles.brandSub}>
                Paso {safeStep + 1} de {steps.length}
              </span>
              <div className={styles.navBtns}>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={goPrev}
                  disabled={safeStep === 0 || submitting}
                >
                  Anterior
                </button>
                {isLast ? (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    onClick={handleSubmit}
                    disabled={submitting}
                  >
                    {submitting ? (uploadNote ?? 'Enviando…') : submitLabel}
                  </button>
                ) : (
                  <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={goNext}>
                    Siguiente
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
