'use client';

import type { ComponentType } from 'react';
import { Box, ThemeIcon } from '@mantine/core';
import {
  IconApi,
  IconAppWindow,
  IconChartBar,
  IconHeartbeat,
  IconMail,
  IconRobot,
  IconShieldLock,
  IconShoppingCart,
  IconSignature,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import type { AppIcon, InHouseApp } from '../../lib/it-dashboard/inHouseApps';

const ICONS: Record<AppIcon, ComponentType<{ size?: number; stroke?: number }>> = {
  app: IconAppWindow,
  web: IconWorld,
  api: IconApi,
  mail: IconMail,
  signature: IconSignature,
  chart: IconChartBar,
  cart: IconShoppingCart,
  robot: IconRobot,
  people: IconUsers,
  health: IconHeartbeat,
  shield: IconShieldLock,
};

/** Logo of the application, or the drawing of its kind when it has none. */
export default function InHouseAppIcon({ app, size = 56 }: { app: Pick<InHouseApp, 'icon' | 'logo' | 'name'>; size?: number }) {
  if (app.logo) {
    return (
      <Box
        style={{
          width: size,
          height: size,
          flexShrink: 0,
          borderRadius: 'var(--mantine-radius-md)',
          border: '1px solid var(--mantine-color-default-border)',
          background: '#fff',
          overflow: 'hidden',
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- small data URL, not a static file */}
        <img src={app.logo} alt={`Logo de ${app.name}`} style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 4 }} />
      </Box>
    );
  }
  const Icon = ICONS[app.icon] ?? IconAppWindow;
  return (
    <ThemeIcon size={size} radius='md' variant='light' color='violet'>
      <Icon size={size * 0.55} stroke={1.5} />
    </ThemeIcon>
  );
}
