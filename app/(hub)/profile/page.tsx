'use client';

import { Suspense, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Container, LoadingOverlay, Title } from '@mantine/core';
import ProfileSettingsPanel, { type ProfileSectionKey } from '../../../components/profile/ProfileSettingsPanel';

const SECTIONS: readonly ProfileSectionKey[] = ['cuenta', 'seguridad', 'apariencia', 'avatar', 'asistentes', 'firma', 'inicio'];

/**
 * Full-page version of the «Configuración» window (the header user menu opens it as a modal).
 * `?seccion=apariencia` opens a given section.
 */
function ProfileSettingsContent() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const requested = params?.get('seccion') as ProfileSectionKey | null;
  const initialSection = requested && SECTIONS.includes(requested) ? requested : 'cuenta';

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) router.push('/login');
  }, [session, status, router]);

  if (status === 'loading' || !session) {
    return (
      <Container size='lg' py='xl'>
        <LoadingOverlay visible />
      </Container>
    );
  }

  return (
    <Container size='lg' py='xl'>
      <Title order={2} mb='lg'>
        Configuración
      </Title>
      <ProfileSettingsPanel initialSection={initialSection} />
    </Container>
  );
}

// useSearchParams needs a Suspense boundary so the page can still be prerendered.
export default function ProfileSettingsPage() {
  return (
    <Suspense fallback={null}>
      <ProfileSettingsContent />
    </Suspense>
  );
}
