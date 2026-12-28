'use client';

import { UnstyledButton } from '@mantine/core';
import css from './phoneScreen.module.css';

/** Group of choices of a phone sheet. */
export default function PhoneChoices<V extends string>({ title, options, isOn, onPick }: { title: string; options: readonly { value: V; label: string }[]; isOn: (value: V) => boolean; onPick: (value: V) => void }) {
  return (
    <div role='group' aria-label={title}>
      <h3 className={css.sheetTitle}>{title}</h3>
      <div className={css.choices}>
        {options.map((o) => (
          <UnstyledButton key={o.value} className={css.choice} aria-pressed={isOn(o.value)} onClick={() => onPick(o.value)}>
            {o.label}
          </UnstyledButton>
        ))}
      </div>
    </div>
  );
}
