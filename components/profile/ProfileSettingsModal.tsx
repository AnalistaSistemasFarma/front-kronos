'use client';

import { Modal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import ProfileSettingsPanel, { type ProfileSectionKey } from './ProfileSettingsPanel';

/**
 * «Configuración» window opened from the header user menu (Perfil / Personalización).
 * Loaded on demand by the header (next/dynamic): it is heavy and the header is on every page.
 */
export default function ProfileSettingsModal({
  opened,
  section,
  onClose,
}: {
  opened: boolean;
  section: ProfileSectionKey;
  onClose: () => void;
}) {
  const isPhone = useMediaQuery('(max-width: 640px)');

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title='Configuración'
      size={1040}
      radius={16}
      fullScreen={Boolean(isPhone)}
      centered
      padding={0}
      overlayProps={{ backgroundOpacity: 0.35, blur: 2 }}
      styles={{
        // Slightly translucent frosted glass: the page behind shows through, blurred.
        content: {
          background: 'color-mix(in srgb, var(--app-surface, var(--mantine-color-body)) 80%, transparent)',
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          border: '1px solid color-mix(in srgb, var(--app-border, var(--mantine-color-default-border)) 70%, transparent)',
          // Phone: header and body share the screen, so the body never needs to guess the header height.
          ...(isPhone ? { display: 'flex', flexDirection: 'column', overflow: 'hidden' } : {}),
        },
        header: {
          padding: isPhone ? 'max(6px, env(safe-area-inset-top)) 8px 6px 16px' : '14px 18px',
          background: 'transparent',
          borderBottom: '1px solid var(--app-border, var(--mantine-color-default-border))',
          minHeight: 0,
        },
        title: { fontWeight: 600, fontSize: 16 },
        close: isPhone ? { flex: 'none', width: 44, height: 44, '--cb-icon-size': '20px' } : {},
        body: isPhone ? { flex: 1, minHeight: 0 } : { height: 'min(720px, calc(100dvh - 160px))' },
      }}
    >
      <ProfileSettingsPanel initialSection={section} fill />
    </Modal>
  );
}
