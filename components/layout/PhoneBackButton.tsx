'use client';

import { usePathname } from 'next/navigation';
import { ActionIcon } from '@mantine/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { useHistoryNav } from '../../hooks/useHistoryNav';
import { hasPhoneBackArrow } from '../../lib/navigation/phoneTabBar';

/**
 * Back arrow of the phone header: the installed app has no browser buttons. Not in the page a tab opens
 * or with its own arrow, nor when there is nowhere to go back to (the tabs are then the way out).
 */
export default function PhoneBackButton() {
  const pathname = usePathname();
  const { available, goBack } = useHistoryNav();
  if (!hasPhoneBackArrow(pathname) || !available.back) return null;
  return (
    <ActionIcon variant='subtle' color='gray' size={44} onClick={goBack} aria-label='Atrás' data-testid='phone-back'>
      <IconChevronLeft size={24} aria-hidden />
    </ActionIcon>
  );
}
