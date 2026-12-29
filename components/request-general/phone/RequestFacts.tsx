'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconLock, IconPencil } from '@tabler/icons-react';
import { fechaCortaIso } from '../../../lib/proyectos/cronograma-rules';
import { isMoneyField } from '../../../lib/requests-general/requestForm';
import { isLegalizationTable, legalizationTotal } from '../../../lib/legalizations/requestTable';
import { TABLE_FIELD_TYPE, parseTableConfig, parseTableValue } from '../../../lib/requests-general/tableField';
import css from './requestDetail.module.css';

export type FormAnswer = {
  id_form_field?: number;
  field_label: string;
  field_type?: string | null;
  config_json?: string | null;
  option_label: string | null;
  value_text: string | null;
  locked?: boolean;
};

const LONG = 34;
const pesos = (value: number) => `$ ${value.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;

/** Only for the screen: the saved value is never changed. */
export function answerText(answer: FormAnswer): string {
  const text = answer.option_label || answer.value_text || '';
  if (!text) return '—';
  const type = answer.field_type ?? 'text';
  if (isMoneyField({ field_type: type, field_label: answer.field_label }) && /^[\d.]+$/.test(text) && Number.isFinite(Number(text))) {
    return pesos(Number(text));
  }
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(text)) return fechaCortaIso(text, 0).replace('.', '');
  return text;
}

export function Fact({ label, amount = false, long, end, children }: { label: string; amount?: boolean; long?: boolean; end?: ReactNode; children: ReactNode }) {
  const isLong = long ?? (typeof children === 'string' && children.length > LONG);
  return (
    <div className={css.fact} data-amount={amount ? 'true' : undefined} data-long={isLong ? 'true' : undefined}>
      <dt>{label}</dt>
      <dd>
        {typeof children === 'string' ? <span>{children}</span> : children}
        {end}
      </dd>
    </div>
  );
}

function cellText(value: unknown, type: string): string {
  if (value === true) return 'Sí';
  if (value === false) return 'No';
  if (value === undefined || value === null || value === '') return '—';
  return type === 'money' && Number.isFinite(Number(value)) ? pesos(Number(value)) : String(value);
}

/** Answers of the form. Amounts go first: they are what an approver looks for. */
export default function RequestFacts({ answers, canEdit, onEdit, between }: { answers: FormAnswer[]; canEdit: (answer: FormAnswer) => boolean; onEdit: (answer: FormAnswer) => void; /** Facts that are not answers, after the amounts. */ between?: ReactNode }) {
  const amount = (a: FormAnswer) => isMoneyField({ field_type: a.field_type ?? 'text', field_label: a.field_label });
  const end = (answer: FormAnswer) =>
    canEdit(answer) ? (
      <UnstyledButton className={css.iconButton} onClick={() => onEdit(answer)} title='Editar campo' aria-label={`Editar ${answer.field_label}`}>
        <IconPencil size={18} aria-hidden />
      </UnstyledButton>
    ) : answer.locked ? (
      <IconLock size={16} role='img' aria-label='Este campo ya se editó y quedó bloqueado' />
    ) : null;

  const rowsOf = (list: FormAnswer[]) =>
      list.map((answer, index) => {
        const key = `${answer.id_form_field ?? 'x'}-${index}`;
        if (answer.field_type !== TABLE_FIELD_TYPE) {
          return (
            <Fact key={key} label={answer.field_label} amount={amount(answer)} end={end(answer)}>
              {answerText(answer)}
            </Fact>
          );
        }
        const { columns } = parseTableConfig(answer.config_json);
        const { rows } = parseTableValue(answer.value_text);
        const total = isLegalizationTable(answer.field_label ?? '', columns) ? legalizationTotal(columns, rows) : 0;
        return (
          <Fact key={key} label={answer.field_label} long end={end(answer)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              {columns.length === 0 || rows.length === 0 ? (
                <span className={css.muted}>Sin datos</span>
              ) : (
                rows.map((row, i) => (
                  <div key={i} className={css.tableRow}>
                    {columns.map((column) => (
                      <div key={column.key} style={{ overflowWrap: 'anywhere' }}>
                        <span className={css.muted}>{column.label}:</span> {cellText(row[column.key], column.type)}
                      </div>
                    ))}
                  </div>
                ))
              )}
              {total > 0 && <strong>Total: {pesos(total)}</strong>}
            </div>
          </Fact>
        );
      });

  return (
    <dl className={css.facts} data-testid='request-facts'>
      {rowsOf(answers.filter(amount))}
      {between}
      {rowsOf(answers.filter((a) => !amount(a)))}
    </dl>
  );
}
