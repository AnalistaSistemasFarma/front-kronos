'use client';

import { Input, NumberInput, Select, TextInput, UnstyledButton } from '@mantine/core';
import { IconLink, IconTag } from '@tabler/icons-react';
import SapOptionSelect from '../../app/(hub)/process/request-general/create-request/SapOptionSelect';
import TableFieldInput from '../../app/(hub)/process/request-general/create-request/TableFieldInput';
import { isMoneyField, type FieldValue, type FormField } from '../../lib/requests-general/requestForm';
import { isSapField } from '../../lib/requests-general/sapSources';
import { TABLE_FIELD_TYPE, parseTableConfig } from '../../lib/requests-general/tableField';
import css from './phone/requestForm.module.css';

/**
 * One field of the process in the form that creates a request. The computer and the phone use this
 * component, so what each type stores is the same; `phone` only changes how it looks.
 */
export default function RequestFieldInput({
  field,
  value,
  onChange,
  companyId,
  error,
  phone = false,
}: {
  field: FormField;
  value: FieldValue | undefined;
  /** Undefined removes the answer. */
  onChange: (value: FieldValue | undefined) => void;
  companyId?: number;
  error?: string;
  phone?: boolean;
}) {
  const { required, field_type: type } = field;
  const label = phone && !required ? <OptionalLabel text={field.field_label} /> : field.field_label;
  const common = { label, required, error, ...(phone ? { size: 'md' as const, withAsterisk: false } : {}) };
  const textValue = typeof value === 'string' ? value : '';
  const setText = (text: string) => onChange(text || undefined);
  const numberProps = {
    ...common,
    value: value === undefined || value === '' ? '' : (value as number | string),
    onChange: (next: number | string) => onChange(next === '' || next === null || next === undefined ? undefined : next),
    leftSection: phone ? undefined : <IconTag size={16} />,
    ...(phone ? { inputMode: 'decimal' as const, hideControls: true } : {}),
  };
  const tag = phone ? undefined : <IconTag size={16} />;

  if (type === TABLE_FIELD_TYPE) {
    return (
      <TableFieldInput
        label={field.field_label}
        required={required}
        columns={parseTableConfig(field.config_json).columns}
        rows={Array.isArray(value) ? value : []}
        onChange={(rows) => onChange(rows.length > 0 ? rows : undefined)}
        companyId={companyId}
        error={error}
        cards={phone}
      />
    );
  }
  if (isMoneyField(field)) {
    return <NumberInput {...numberProps} placeholder='Ingrese el valor' thousandSeparator='.' decimalSeparator=',' decimalScale={0} allowNegative={false} hideControls min={0} {...(phone ? { inputMode: 'numeric' as const } : {})} />;
  }
  if (type === 'select') {
    return (
      <Select
        {...common}
        placeholder='Seleccione una opción'
        data={field.options.map((o) => ({ value: o.id.toString(), label: o.option_label }))}
        value={typeof value === 'number' ? value.toString() : null}
        onChange={(next) => onChange(next ? parseInt(next) : undefined)}
        clearable
        leftSection={tag}
      />
    );
  }
  if (isSapField(type)) {
    return <SapOptionSelect {...common} source={type} companyId={companyId} value={typeof value === 'string' ? value : undefined} onChange={setText} />;
  }
  if (type === 'number') {
    return <NumberInput {...numberProps} placeholder='Ingrese un valor' />;
  }
  if (type === 'date') {
    return <TextInput {...common} type='date' value={textValue} onChange={(e) => setText(e.currentTarget.value)} leftSection={tag} />;
  }
  if (type === 'yesno') {
    if (phone) {
      return (
        <Input.Wrapper {...common} labelElement='div'>
          <div className={css.yesNo} role='group' aria-label={field.field_label}>
            {['Sí', 'No'].map((option) => (
              <UnstyledButton key={option} className={css.yesNoOption} aria-pressed={value === option} onClick={() => setText(value === option ? '' : option)}>
                {option}
              </UnstyledButton>
            ))}
          </div>
        </Input.Wrapper>
      );
    }
    return (
      <Select
        {...common}
        placeholder='Seleccione Sí o No'
        data={[
          { value: 'Sí', label: 'Sí' },
          { value: 'No', label: 'No' },
        ]}
        value={typeof value === 'string' ? value : null}
        onChange={(next) => setText(next || '')}
        clearable
        leftSection={tag}
      />
    );
  }
  if (type === 'url') {
    return <TextInput {...common} type='url' placeholder='https://…' value={textValue} onChange={(e) => setText(e.currentTarget.value)} leftSection={phone ? undefined : <IconLink size={16} />} />;
  }
  return <TextInput {...common} placeholder='Ingrese el valor' value={textValue} onChange={(e) => setText(e.currentTarget.value)} leftSection={tag} />;
}

/** On a phone only the optional fields are marked: almost every field is required. */
export function OptionalLabel({ text }: { text: string }) {
  return (
    <>
      {text} <span className={css.optional}>opcional</span>
    </>
  );
}
