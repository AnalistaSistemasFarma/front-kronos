'use client';

import type { AnchorHTMLAttributes, MouseEventHandler, ReactNode } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import type { Icon } from '@tabler/icons-react';
import { PHONE_TAB_ORDER } from '../../lib/navigation/phoneTabBar';
import css from './phoneTabBar.module.css';

/**
 * One tab of the phone bottom bar. Each header shortcut (chat, projects, meetings, mail) draws its
 * own tab into the bar, so its permission check and its counter stay in one place.
 */
export default function PhoneTab({
  slot,
  order,
  href,
  icon: TabIcon,
  avatar,
  label,
  badge,
  active = false,
  ariaLabel,
  testId,
  onClick,
  linkProps,
}: {
  /** The bar element (Header): left half, center and right half. */
  slot: HTMLElement;
  /** Position in the bar (PHONE_TAB_ORDER): the tabs mount in any order. */
  order: number;
  href: string;
  icon?: Icon;
  /** Instead of the icon: a raised round button (the person's assistant). */
  avatar?: ReactNode;
  label: string;
  badge?: string | null;
  active?: boolean;
  ariaLabel?: string;
  testId?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  /** Extra attributes and handlers of the link (long press). */
  linkProps?: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>;
}) {
  return createPortal(
    <Link
      {...linkProps}
      href={href}
      prefetch={false}
      className={avatar ? `${css.tab} ${css.raised}` : css.tab}
      style={{ order }}
      aria-label={ariaLabel}
      aria-current={active ? 'page' : undefined}
      data-testid={testId}
      onClick={onClick}
    >
      <span className={css.icon}>
        {avatar ?? (TabIcon && <TabIcon size={24} stroke={1.8} aria-hidden />)}
        {badge && (
          <span className={css.badge} aria-hidden>
            {badge}
          </span>
        )}
      </span>
      <span className={css.label}>{label}</span>
    </Link>,
    slot.children[order < PHONE_TAB_ORDER.agent ? 0 : order === PHONE_TAB_ORDER.agent ? 1 : 2]
  );
}
