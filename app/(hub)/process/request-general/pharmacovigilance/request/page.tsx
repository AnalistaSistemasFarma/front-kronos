'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Group, Loader } from '@mantine/core';

/**
 * Legacy case URL → the normal request screen, where pharmacovigilance case
 * actions live inside the solicitud (PharmacovigilanceCasePanel).
 */
function Redirect() {
  const router = useRouter();
  const sp = useSearchParams();
  const id = sp.get('id');

  useEffect(() => {
    const q = id ? `id=${encodeURIComponent(id)}&from=pharmacovigilance` : 'from=pharmacovigilance';
    router.replace(`/process/request-general/view-request?${q}`);
  }, [id, router]);

  return (
    <Group justify='center' py='xl'>
      <Loader size='sm' />
    </Group>
  );
}

export default function PharmacovigilanceRequestRedirectPage() {
  return (
    <Suspense fallback={null}>
      <Redirect />
    </Suspense>
  );
}
