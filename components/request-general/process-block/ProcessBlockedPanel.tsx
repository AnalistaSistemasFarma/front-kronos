'use client';

import { Alert, Text } from '@mantine/core';
import { IconClockPause } from '@tabler/icons-react';

/** What a person sees instead of the form (or next to it, when the block started while they were filling it). */
export function ProcessBlockedPanel({ message, keepsForm = false }: { message: string; keepsForm?: boolean }) {
  return (
    <Alert icon={<IconClockPause size={20} />} color='orange' variant='light' title='Bloqueado temporalmente' role='alert' data-testid='process-blocked-panel'>
      <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
        {message}
      </Text>
      {keepsForm && (
        <Text size='sm' c='dimmed' mt={4}>
          La solicitud no se creó. Lo que escribió sigue en este formulario mientras no lo cierre.
        </Text>
      )}
    </Alert>
  );
}
