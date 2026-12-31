'use client';

import type { ReactNode } from 'react';
import { Modal, UnstyledButton } from '@mantine/core';
import { IconUsers } from '@tabler/icons-react';
import PhoneSheet from '../../ui/phone/PhoneSheet';
import { companyLogoSrc } from '../../ui/CompanyLogo';
import AgentAvatar from '../AgentAvatar';
import type { Note, TalkAgent } from '../../../lib/agent-talks/view';
import css from './talks.module.css';

export function Face({ agent, code, name, size = 44 }: { agent?: Pick<TalkAgent, 'avatarUrl' | 'avatarVersion'>; code: string | null; name: string; size?: number }) {
  if (code === null) {
    return (
      <span className={css.everyone}>
        <IconUsers size={22} aria-hidden />
      </span>
    );
  }
  return <AgentAvatar code={code} displayName={name} avatarUrl={agent?.avatarUrl ?? null} avatarVersion={agent?.avatarVersion ?? null} size={size} showStatus={false} withTooltip={false} />;
}

/** A square logo with text and wide margins is not readable at this size: here goes its symbol, cut from the same file. */
const SYMBOLS: Record<string, string> = { '/landing/empresas/meditrack.png': '/landing/empresas/meditrack-icon.png' };

/** The logo of a company on a light plate, so it reads the same in the two themes. The name always goes next to it as text. */
export function CompanyMark({ name }: { name: string | undefined }) {
  const logo = companyLogoSrc(name);
  const src = logo && (SYMBOLS[logo] ?? logo);
  // eslint-disable-next-line @next/next/no-img-element -- small static logos
  return src ? <img className={css.mark} src={src} alt='' draggable={false} /> : null;
}

export function Notes({ notes }: { notes: Note[] }) {
  return (
    <span className={css.sub}>
      {notes.map((note, i) => (
        <span key={note.text} data-tone={note.tone}>
          {i > 0 && ' '}
          {note.text}
        </span>
      ))}
    </span>
  );
}

export function Switch({ on, label, busy, onFlip, testId }: { on: boolean; label: string; busy?: boolean; onFlip: () => void; testId?: string }) {
  return (
    <UnstyledButton className={css.switch} role='switch' aria-checked={on} aria-label={label} disabled={busy} onClick={onFlip} data-testid={testId}>
      <i />
    </UnstyledButton>
  );
}

export function Facts({ rows }: { rows: Array<[string, ReactNode] | null | false> }) {
  return (
    <dl className={css.facts}>
      {rows.map((row) => row && (
        <div key={row[0]}>
          <dt>{row[0]}</dt>
          <dd>{row[1]}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A sheet from the bottom on a phone, a dialog on a computer. */
export function Dialog({ wide, opened, onClose, title, children }: { wide: boolean; opened: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const body = <div className={css.surface}>{children}</div>;
  if (!wide) return <PhoneSheet opened={opened} onClose={onClose} title={title}>{body}</PhoneSheet>;
  return (
    <Modal opened={opened} onClose={onClose} title={title} size={440} centered radius={20} closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }} styles={{ content: { background: 'var(--app-surface-raised, var(--surface-muted))' }, header: { background: 'var(--app-surface-raised, var(--surface-muted))' }, title: { fontSize: '1.25rem', fontWeight: 700 } }}>
      {body}
    </Modal>
  );
}
