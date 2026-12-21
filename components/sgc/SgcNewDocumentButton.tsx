'use client';

import Link from 'next/link';
import { Button } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { SGC_BASE_URL } from '../../lib/sgc/constants';
import { canCreateDocumentRequest, type SgcCompanyAccess } from '../../lib/sgc/permissions';
import { sgcPanelStyles } from './panel/SgcPanelUi';
import { sgcHref } from './useSgcCompany';

/** Path of the new document request form (step 0 of the document flow). */
export function sgcNewDocumentHref(idCompany: number): string {
  return sgcHref(`${SGC_BASE_URL}/solicitudes/nueva`, idCompany);
}

/**
 * Primary action of the SGC entry page header (2026-12-18): opens the new document request form. Only for people
 * who may create a document request in the company (document management or Quality, the same rule as the server).
 */
export default function SgcNewDocumentButton({ company }: { company: SgcCompanyAccess }) {
  if (!canCreateDocumentRequest(company)) return null;
  return (
    <Button
      component={Link}
      href={sgcNewDocumentHref(company.idCompany)}
      size='md'
      radius='xl'
      leftSection={<IconPlus size={18} stroke={2.2} aria-hidden />}
      className={sgcPanelStyles.primaryAction}
      data-testid='sgc-nuevo-documento'
    >
      Nuevo documento
    </Button>
  );
}
