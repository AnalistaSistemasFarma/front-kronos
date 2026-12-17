'use client';

import { Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Alert, Loader } from '@mantine/core';
import { IconStethoscope } from '@tabler/icons-react';
import { BiomedHeader, BiomedPage } from '../../../../../../../components/sgc/biomedica/BiomedPanelUi';
import { sgcPanelStyles } from '../../../../../../../components/sgc/panel/SgcPanelUi';
import styles from '../../../../../../../components/sgc/biomedica/biomed.module.css';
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
    <BiomedPage>
      <BiomedHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Ingeniería biomédica', href: '/process/sgc-documental/biomedica' }, { title: 'Equipo' }]}
        icon={<IconStethoscope size={24} stroke={2} />}
        title='Hoja de vida del equipo'
      />
      <div className={`${styles.scope} ${sgcPanelStyles.kit}`} data-testid='biomed-equipment-page'>
        <BiomedLifeRecord idCompany={idCompany} equipmentId={equipmentId} onClose={() => router.push('/process/sgc-documental/biomedica')} onChanged={() => undefined} />
      </div>
    </BiomedPage>
  );
}

export default function BiomedEquipmentPage() {
  return (
    <Suspense fallback={<Loader />}>
      <EquipmentPage />
    </Suspense>
  );
}
