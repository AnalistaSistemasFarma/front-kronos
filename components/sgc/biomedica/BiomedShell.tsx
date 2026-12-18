'use client';

import type { ReactNode } from 'react';
import { Alert, Group, Loader, Select } from '@mantine/core';
import { IconAlertTriangle, IconStethoscope } from '@tabler/icons-react';
import { BiomedHeader, BiomedPage } from './BiomedPanelUi';
import { sgcPanelStyles } from '../panel/SgcPanelUi';
import { SGC_BASE_URL } from '../../../lib/sgc/constants';
import type { SgcCompanyAccess } from '../../../lib/sgc/permissions';
import { sgcHref, useSgcCompany } from '../useSgcCompany';
import styles from './biomed.module.css';

/**
 * Frame of the biomedical engineering module on the SynerLink Panel kit (2026-12-15, Nicolás Rivera: the module must
 * look like the rest of SynerLink): breadcrumbs, icon and large title, company picker on the right, content inside the
 * Panel scope (cards, hairline tables and pill tabs). Same access as the SGC frame.
 */
export default function BiomedShell({ children }: { children: (company: SgcCompanyAccess) => ReactNode }) {
  const { estado, company, companyId, setCompanyId } = useSgcCompany();
  return (
    <BiomedPage>
      <BiomedHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Sistema de Gestión de Calidad', href: company ? sgcHref(SGC_BASE_URL, company.idCompany) : SGC_BASE_URL },
          { title: 'Ingeniería biomédica' },
        ]}
        icon={<IconStethoscope size={24} stroke={2} />}
        title='Ingeniería biomédica'
        subtitle='Formatos vigentes del SGC, inventario, mantenimientos y reportes de los equipos biomédicos.'
        actions={
          estado.tipo === 'listo' && estado.companies.length > 1 ? (
            <Select
              aria-label='Empresa'
              radius='xl'
              w={240}
              data={estado.companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))}
              value={companyId}
              onChange={setCompanyId}
              allowDeselect={false}
            />
          ) : undefined
        }
      />
      <div className={`${styles.scope} ${sgcPanelStyles.kit}`}>
        {estado.tipo === 'cargando' && (
          <Group justify='center' mt='xl'>
            <Loader />
          </Group>
        )}
        {estado.tipo === 'error' && (
          <Alert color='red' radius='lg' icon={<IconAlertTriangle size={18} />}>
            {estado.mensaje}
          </Alert>
        )}
        {estado.tipo === 'listo' && (!company ? (
          <Alert color='yellow' radius='lg' icon={<IconAlertTriangle size={18} />} data-testid='sgc-sin-acceso'>
            No tiene acceso al Sistema de Gestión de Calidad en ninguna empresa activa.
          </Alert>
        ) : (
          children(company)
        ))}
      </div>
    </BiomedPage>
  );
}
