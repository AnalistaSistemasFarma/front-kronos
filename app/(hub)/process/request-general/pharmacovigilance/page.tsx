'use client';

import { Suspense } from 'react';
import VigilanceInbox from '../../../../../components/pharmacovigilance/VigilanceInbox';

/** PHARMACOVIGILANCE REQUESTS — dashboard and inbox (shared with technovigilance). */
export default function PharmacovigilancePage() {
  return (
    <Suspense fallback={null}>
      <VigilanceInbox program='pharmacovigilance' />
    </Suspense>
  );
}
