'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Button, Group, Loader } from '@mantine/core';
import { IconHierarchy2, IconTopologyStar3 } from '@tabler/icons-react';
import { sgcHref } from '../../../../../components/sgc/useSgcCompany';
import { SGC_BASE_URL } from '../../../../../lib/sgc/constants';
import SgcShell from '../../../../../components/sgc/SgcShell';
import SgcRelationProposals from '../../../../../components/sgc/relations/SgcRelationProposals';
import type { SgcCompanyAccess } from '../../../../../lib/sgc/permissions';

/**
 * MAPA DE RELACIONES tipo Obsidian del SGC (Sprint 5). Se carga solo en el
 * navegador (React Flow mide el lienzo con el DOM).
 * Sprint 9: Calidad ve encima «Relacionar documentos» (propuestas por código).
 */
const SgcRelationMap = dynamic(() => import('../../../../../components/sgc/relations/SgcRelationMap'), {
  ssr: false,
  loading: () => (
    <Group justify='center' my='xl'>
      <Loader />
    </Group>
  ),
});

function Relaciones({ company }: { company: SgcCompanyAccess }) {
  const [version, setVersion] = useState(0);
  return (
    <>
      {company.canQuality && <SgcRelationProposals idCompany={company.idCompany} onChanged={() => setVersion((v) => v + 1)} />}
      <SgcRelationMap key={version} company={company} />
    </>
  );
}

export default function SgcRelacionesPage() {
  return (
    <SgcShell
      icon={<IconTopologyStar3 size={24} stroke={2} />}
      section='Mapa de relaciones'
      subtitle='Documentos conectados: procedimiento padre, formatos, anexos y referencias. Arrastre, acerque y busque por código.'
      actions={(company) => (
        <Button component={Link} href={sgcHref(`${SGC_BASE_URL}/arbol`, company.idCompany)} variant='light' leftSection={<IconHierarchy2 size={16} />}>
          Árbol documental
        </Button>
      )}
    >
      {(company) => <Relaciones company={company} />}
    </SgcShell>
  );
}
