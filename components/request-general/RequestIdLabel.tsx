'use client';

import { Stack, Text } from '@mantine/core';

/**
 * Request number in the lists (2026-12-07): the flow consecutive (AU-0002) when the flow has one, with the internal id
 * below; otherwise the id as before.
 */
export function RequestIdLabel({ id, consecutive, prefix = '' }: { id: number | string; consecutive?: string | null; prefix?: string }) {
  if (!consecutive) {
    return (
      <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)'>
        {prefix}
        {id}
      </Text>
    );
  }
  return (
    <Stack gap={0}>
      <Text size='sm' fw={700} c='var(--mantine-color-blue-light-color)' style={{ whiteSpace: 'nowrap' }}>
        {consecutive}
      </Text>
      <Text size='xs' c='dimmed'>
        #{id}
      </Text>
    </Stack>
  );
}
