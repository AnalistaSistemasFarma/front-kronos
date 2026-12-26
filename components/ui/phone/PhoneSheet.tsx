'use client';

import type { ReactNode } from 'react';
import { Drawer } from '@mantine/core';
import css from './phoneScreen.module.css';

/** Sheet that opens from the bottom of a phone screen. */
export default function PhoneSheet({ opened, onClose, title, children }: { opened: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position='bottom'
      size='auto'
      title={title}
      closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }}
      classNames={{ content: css.sheet, header: css.sheetHeader, title: css.sheetHeading, body: css.sheetBody }}
    >
      {children}
    </Drawer>
  );
}
