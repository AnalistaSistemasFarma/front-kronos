'use client';

import SoftwareListModal from './SoftwareListModal';

const API = '/api/it-dashboard/software/baseline';

/** «Línea Base» window of Software: reference software and «Software Especializado» (2026-12-23). */
export default function SoftwareBaselineModal({
  opened,
  onClose,
  companyId,
  companyName,
  companies,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
  companies: Array<{ id: number; name: string }>;
}) {
  return (
    <SoftwareListModal
      opened={opened}
      onClose={onClose}
      api={API}
      listUrl={companyId == null ? API : `${API}?company=${companyId}`}
      title='Línea Base'
      subtitle={companyName}
      labels={{ baseline: 'Línea Base', specialized: 'Software Especializado' }}
      perCompany
      companyId={companyId}
      companies={companies}
      zIndex={400}
    />
  );
}
