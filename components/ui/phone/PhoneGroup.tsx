'use client';

import { useId, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import css from './phoneScreen.module.css';

/** Without `onToggle` the group is always open (while searching). */
export default function PhoneGroup({ title, icon, count, signals, open, onToggle, testId, children }: { title: string; /** Small icon before the title. */ icon?: ReactNode; count?: string; /** What happens inside, shown while collapsed. */ signals?: ReactNode; open: boolean; onToggle?: () => void; testId: string; children: ReactNode }) {
  const id = useId();
  if (!onToggle) {
    return (
      <section className={css.group} data-testid={testId}>
        <h2 className={css.groupTitle}>
          {icon}
          {title} {count && <span className={css.count}>{count}</span>}
        </h2>
        {children}
      </section>
    );
  }
  return (
    <section className={css.group} data-testid={testId}>
      <h2 className={css.groupHeading}>
        <UnstyledButton className={css.groupToggle} onClick={onToggle} aria-expanded={open} aria-controls={id}>
          {icon}
          <span>{title}</span>
          {count && <span className={css.count}>{count}</span>}
          {!open && signals}
          <IconChevronDown size={20} stroke={1.8} className={css.chevron} aria-hidden />
        </UnstyledButton>
      </h2>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
