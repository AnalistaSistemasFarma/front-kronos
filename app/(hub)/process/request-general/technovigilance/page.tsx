'use client';

import { Suspense } from 'react';
import VigilanceInbox from '../../../../../components/pharmacovigilance/VigilanceInbox';

/**
 * TECHNOVIGILANCE REQUESTS (2026-12-20) — events and incidents with medical devices.
 * Same inbox, case logic, e-mails and dossier as pharmacovigilance; its own subprocess.
 */
export default function TechnovigilancePage() {
  return (
    <Suspense fallback={null}>
      <VigilanceInbox program='technovigilance' />
    </Suspense>
  );
}
