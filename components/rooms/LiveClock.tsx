'use client';

import React, { useEffect, useState } from 'react';
import { Group, Text } from '@mantine/core';
import { IconClock } from '@tabler/icons-react';

const TIME_FORMAT = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
  timeZone: 'America/Bogota',
});

/**
 * Real-time clock in Bogotá time (12-hour format). Isolated component so the
 * per-second tick does not re-render the whole Rooms page. Renders nothing on
 * the server to avoid a hydration mismatch.
 */
export default function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!now) return null;

  return (
    <Group gap={6} wrap="nowrap" aria-live="off" title="Hora actual (Bogotá)">
      <IconClock size={20} style={{ color: 'var(--mantine-color-dimmed)' }} />
      <Text fw={600} size="lg" style={{ fontFamily: 'var(--font-amount, inherit)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {TIME_FORMAT.format(now)}
      </Text>
    </Group>
  );
}
