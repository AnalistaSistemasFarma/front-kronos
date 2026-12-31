'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { MAX_PER_DAY, companiesText, dateField, formOf, formTopics, lastDate, readForm, type FormErrors, type PermissionChange, type PermissionForm as Form, type TalkPermission, type TalksData } from '../../../lib/agent-talks/view';
import { Switch } from './parts';
import css from './talks.module.css';

function Field({ label, error, children }: { label: string; error?: string; children: (props: { 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  return (
    <label className={css.field}>
      <span>{label}</span>
      {children(error ? { 'aria-invalid': true, 'aria-describedby': id } : {})}
      {error && <span id={id} className={css.error} style={{ display: 'block' }}>{error}</span>}
    </label>
  );
}

/** Adds a permission, or changes the limits of one. `start` opens it with values that the person already chose. */
export default function PermissionForm({ data, edited, start, busy, onCancel, onSave }: {
  data: TalksData;
  edited: TalkPermission | null;
  start?: Partial<Form>;
  busy: boolean;
  onCancel: () => void;
  onSave: (change: PermissionChange) => void;
}) {
  const [now] = useState(() => new Date());
  const [form, setForm] = useState<Form>(() => ({ ...formOf(edited, data.topics, now, '', data.openByDefault), ...start }));
  const [errors, setErrors] = useState<FormErrors>({});
  const root = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([key]) => !(key in patch))));
  };
  const shown = formTopics(form, data.topics, data.openByDefault);
  const needsCompany = !form.allTopics && form.topics.some((id) => data.topics.find((t) => t.id === id)?.byCompany);
  const agents = (list: TalksData['agents']) => list.map((a) => <option key={a.code} value={a.code}>{a.name}</option>);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const result = readForm(form, edited, data, new Date());
    if ('change' in result) return onSave(result.change);
    setErrors(result.errors);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] button')?.focus());
  };

  return (
    <form ref={root} onSubmit={submit} noValidate data-testid='talks-form'>
      {!edited && (
        <>
          {data.openByDefault && <p className={css.explain}>Abierto por defecto: este permiso reemplaza esa regla para estos dos agentes.</p>}
          <Field label='Quién pregunta' error={errors.from}>
            {(p) => (
              <select {...p} value={form.from} onChange={(e) => set({ from: e.currentTarget.value })}>
                <option value=''>Elija un agente</option>
                {agents(data.agents)}
              </select>
            )}
          </Field>
          <Field label='Quién responde' error={errors.to}>
            {(p) => (
              <select {...p} value={form.to} onChange={(e) => set({ to: e.currentTarget.value })}>
                <option value=''>Elija un agente</option>
                {agents(data.agents.filter((a) => a.canReceive))}
              </select>
            )}
          </Field>
        </>
      )}
      <fieldset className={css.fieldset} data-invalid={Boolean(errors.topics)}>
        <legend>Temas permitidos</legend>
        <ul className={css.topics} style={{ margin: 0 }}>
          <li>
            Todos los temas
            <Switch on={form.allTopics} label='Todos los temas' onFlip={() => set({ allTopics: !form.allTopics, topics: form.topics.filter((id) => data.topics.find((t) => t.id === id)?.explicit) })} testId='talks-all-topics' />
          </li>
          {shown.map((t) => (
            <li key={t.id}>
              {t.label}
              <Switch on={form.topics.includes(t.id)} label={t.label} onFlip={() => set({ topics: form.topics.includes(t.id) ? form.topics.filter((x) => x !== t.id) : [...form.topics, t.id] })} />
            </li>
          ))}
        </ul>
        {data.openByDefault && form.allTopics && !form.until && form.topics.length === 0 && <p className={css.explain}>Sin una fecha de vencimiento, incluye también los temas que necesitan permiso propio.</p>}
        {errors.topics && <p className={css.error}>{errors.topics}</p>}
      </fieldset>
      {needsCompany && (
        <Field label='Empresa' error={errors.company}>
          {(p) => (
            <select {...p} value={form.company} onChange={(e) => set({ company: e.currentTarget.value })}>
              <option value=''>Elija una empresa</option>
              {edited && form.company === 'keep' && <option value='keep'>Sin cambios: {companiesText(edited, data.topics, companyLabel)}</option>}
              <option value='all'>Todas</option>
              {data.companies.map((c) => <option key={c} value={c}>{companyLabel(c)}</option>)}
            </select>
          )}
        </Field>
      )}
      <div className={css.pair}>
        <Field label='Preguntas por día' error={errors.perDay}>
          {(p) => <input {...p} type='number' inputMode='numeric' min={1} max={MAX_PER_DAY} value={form.perDay} onChange={(e) => set({ perDay: e.currentTarget.value })} />}
        </Field>
        <Field label='Vence (opcional)' error={errors.until}>
          {(p) => <input {...p} type='date' min={dateField(now)} max={lastDate(now)} value={form.until} onChange={(e) => set({ until: e.currentTarget.value })} />}
        </Field>
      </div>
      <div className={css.foot}>
        <UnstyledButton type='button' onClick={onCancel}>Cancelar</UnstyledButton>
        <UnstyledButton type='submit' className={css.primary} disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</UnstyledButton>
      </div>
    </form>
  );
}
