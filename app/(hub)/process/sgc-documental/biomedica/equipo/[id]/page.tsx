'use client';

import { Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Alert, Container, Loader } from '@mantine/core';
import BiomedLifeRecord from '../../../../../../../components/sgc/biomedica/BiomedLifeRecord';

/**
 * Equipment page opened by the QR label of a pump (2026-12-15, CCAA meeting): the life record with «Nuevo mantenimiento»,
 * usable from the phone. Login and the module permission are required (the API checks them).
 */
function EquipmentPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const equipmentId = Number(params.id);
  const idCompany = Number(search.get('company'));
  if (!Number.isInteger(equipmentId) || equipmentId < 1 || !Number.isInteger(idCompany) || idCompany < 1) {
    return <Alert color='orange'>El código QR no es válido.</Alert>;
  }
  return (
    <Container size='md' py='md' data-testid='biomed-equipment-page'>
      <BiomedLifeRecord idCompany={idCompany} equipmentId={equipmentId} onClose={() => router.push('/process/sgc-documental/biomedica')} onChanged={() => undefined} />
    </Container>
  );
}

export default function BiomedEquipmentPage() {
  return (
    <Suspense fallback={<Loader />}>
      <EquipmentPage />
    </Suspense>
  );
}
