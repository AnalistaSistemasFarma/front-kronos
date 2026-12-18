'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader } from '@mantine/core';
import { companyLogoSrc } from '@/components/ui/CompanyLogo';
import styles from './externalForm.module.css';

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
};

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

const LONG_TEXT = /\b(descripci[oó]n|antecedentes|concomitantes|estudios|observaciones)\b/i;

function groupFields(fields: ExternalField[]) {
  const buckets = new Map<string, ExternalField[]>();
  const other: ExternalField[] = [];

  for (const field of fields) {
    const def = STEP_DEFS.find((s) => s.match.test(field.field_label));
    if (!def) {
      other.push(field);
      continue;
    }
    const list = buckets.get(def.key) || [];
    list.push(field);
    buckets.set(def.key, list);
  }

  const steps = STEP_DEFS.filter((d) => (buckets.get(d.key) || []).length > 0).map((d) => ({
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

  const visibleFields = useMemo(() => {
    const selected = new Set<number>();
    const vis: ExternalField[] = [];
    for (const field of config?.fields || []) {
      const visible =
        field.conditions.length === 0 || field.conditions.some((c) => selected.has(c));
      if (visible) {
        vis.push(field);
        const val = fieldValues[field.id];
        if (field.field_type === 'select' && typeof val === 'number') selected.add(val);
      }
    }
    return vis;
  }, [config, fieldValues]);

  const steps = useMemo(() => groupFields(visibleFields), [visibleFields]);
  const safeStep = Math.min(stepIndex, Math.max(steps.length - 1, 0));
  const current = steps[safeStep];
  const isLast = safeStep >= steps.length - 1;
  const progressPct = steps.length ? ((safeStep + 1) / steps.length) * 100 : 0;
  const isPharmacovigilance = /farmaco|evento advers/i.test(config?.process_name || '');
  const companyName = (config?.company_name || '')
    .replace(/\s+S\.?A\.?S?\.?\s*$/i, '')
    .replace(/\s+DE COLOMBIA\s*$/i, '')
    .trim();
  const isFarmalogica = /farmal[oó]gica/i.test(companyName);
  const isRyan = /laboratorios\s*ryan|\bryan\b/i.test(companyName);
  const isOlp = /onelatam|one\s*latam|\bolp\b/i.test(companyName);
  const brandName =
    companyName ||
    (isFarmalogica ? 'Farmalógica' : isRyan ? 'Laboratorios Ryan' : isOlp ? 'One Latam Pharma' : 'SynerLink');
  const brandSub = isPharmacovigilance ? 'Farmacovigilancia' : 'Formulario externo';
  const kicker = isPharmacovigilance ? 'Reporte de evento adverso' : 'Solicitud externa';
  const successTitle = isPharmacovigilance ? 'Reporte enviado' : 'Solicitud enviada';
  const successLead = isPharmacovigilance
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
      if (!field.required) continue;
      const val = fieldValues[field.id];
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
    if (!privacyOk) {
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
        body: JSON.stringify({ formValues }),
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
      setSubmitted(Number(data.id_request) || 0);
    } catch {
      setSubmitError('No se pudo enviar la solicitud. Intente de nuevo.');
    } finally {
      setSubmitting(false);
    }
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

    if (field.field_type === 'select') {
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <select
            id={`ef-${field.id}`}
            className={`${styles.select} ${err ? styles.invalid : ''}`}
            required={field.required}
            value={typeof raw === 'number' ? String(raw) : ''}
            onChange={(e) =>
              setValue(field.id, e.target.value ? parseInt(e.target.value, 10) : undefined)
            }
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
      return (
        <div key={field.id} className={wrapClass}>
          {label}
          <input
            id={`ef-${field.id}`}
            className={`${styles.control} ${err ? styles.invalid : ''}`}
            type="date"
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
          <div className={styles.stateInner}>
            <div className={styles.successIcon} aria-hidden>
              ✓
            </div>
            <h1 className={styles.title}>{successTitle}</h1>
            <p className={styles.lead}>{successLead}</p>
            {submitted ? <div className={styles.radicado}>Radicado #{submitted}</div> : null}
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
                </div>
              </>
            ) : null}

            {isLast ? (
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
                    {submitting ? 'Enviando…' : submitLabel}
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
