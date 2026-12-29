'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Center, Loader, Text } from '@mantine/core';
import { useDashboardAdmin } from '../../lib/dashboard/DashboardAdminContext';
import { PROCESS_HUB_URL } from '../../lib/navigation/AppSectionContext';

export default function DashboardAdminGate({ children }: { children: ReactNode }) {
  const { isDashboardAdmin, loadingDashboardAdmin } = useDashboardAdmin();
  const router = useRouter();

  useEffect(() => {
    // The hub mounts this gate for a moment when /process opens from another screen. A replace
    // there goes nowhere new and cancels the navigation the person has just started.
    if (!loadingDashboardAdmin && !isDashboardAdmin && window.location.pathname.startsWith('/dashboard')) {
      router.replace(PROCESS_HUB_URL);
    }
  }, [loadingDashboardAdmin, isDashboardAdmin, router]);

  if (loadingDashboardAdmin) {
    return (
      <Center py='xl' className='min-h-[40vh]'>
        <Loader aria-label='Verificando permisos del dashboard' />
      </Center>
    );
  }

  if (!isDashboardAdmin) {
    return (
      <Center py='xl' className='min-h-[40vh]'>
        <Text c='dimmed' size='sm'>
          Redirigiendo…
        </Text>
      </Center>
    );
  }

  return <>{children}</>;
}
