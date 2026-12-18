'use client';

import type { ReactNode } from 'react';
import { Alert, Group, Loader } from '@mantine/core';
import SgcSelect from './SgcSelect';
import { IconAlertTriangle, IconShieldCheck } from '@tabler/icons-react';
import { SGC_BASE_URL } from '../../lib/sgc/constants';
import type { SgcCompanyAccess } from '../../lib/sgc/permissions';
import { sgcHref, useSgcCompany } from './useSgcCompany';
import { SgcPanelHeader, SgcPanelPage, sgcPanelStyles } from './panel/SgcPanelUi';

/**
 * Marco común de las páginas del SGC documental (línea GSS/SynerLink):
 * migas, título, empresa y permisos. Resuelve el acceso (dos llaves) y solo
 * muestra el contenido si la persona tiene acceso a una empresa activa (y,
 * con `requireQuality`, si es de Aseguramiento de Calidad).
 */
export interface SgcShellProps {
  section?: string;
  subtitle?: string;
  requireQuality?: boolean;
  actions?: (company: SgcCompanyAccess) => ReactNode;
  children: (company: SgcCompanyAccess) => ReactNode;
  /** Icon of the page header (the same icon as its card on the SGC entry page); the shield by default. */
  icon?: ReactNode;
}

/**
 * Since 2026-12-17 every SGC page uses the SynerLink Panel kit frame (large title, icon box, Panel tokens, dark
 * mode), the same standard as the biomedical module. Mantine cards, tables, tabs, badges and buttons inside take the
 * Panel look through `kit` and `extras` (components/sgc/panel/sgcPanel.module.css).
 */
export default function SgcShell(props: SgcShellProps) {
  return <SgcPanelShell {...props} />;
}

/** Panel kit frame: same access rules, states and test ids as the card frame. */
function SgcPanelShell({ section, subtitle, requireQuality, actions, children, icon }: SgcShellProps) {
  const { estado, company, companyId, setCompanyId } = useSgcCompany();
  const companies = estado.tipo === 'listo' ? estado.companies : [];
  const active = companies.length > 0 ? company : null;
  const denied = Boolean(active && requireQuality && !active.canQuality);
  const title = section ?? 'Documentos';
  const crumbs: Array<{ title: string; href?: string }> = [{ title: 'Procesos', href: '/process' }];
  if (section) crumbs.push({ title: 'Documentos', href: company ? sgcHref(SGC_BASE_URL, company.idCompany) : SGC_BASE_URL }, { title: section });
  else crumbs.push({ title: 'Documentos' });
  // Page actions only when the person may see the page content; a callback that returns null leaves no empty slot.
  const pageActions = active && !denied ? (actions?.(active) ?? null) : null;

  return (
    <SgcPanelPage className={`${sgcPanelStyles.kit} ${sgcPanelStyles.extras}`}>
      <SgcPanelHeader
        crumbs={crumbs}
        icon={icon ?? <IconShieldCheck size={24} stroke={2} />}
        title={title}
        subtitle={subtitle ?? 'Gestión documental del sistema validado'}
        titleTestId='sgc-titulo'
        actions={
          active && (companies.length > 1 || pageActions) ? (
            <>
              {companies.length > 1 && (
                <SgcSelect
                  aria-label='Empresa'
                  radius='xl'
                  data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))}
                  value={companyId}
                  onChange={setCompanyId}
                  allowDeselect={false}
                  w={240}
                />
              )}
              {pageActions}
            </>
          ) : undefined
        }
      />
      {estado.tipo === 'cargando' ? (
        <Group justify='center' mt='xl'>
          <Loader />
        </Group>
      ) : estado.tipo === 'error' ? (
        <Alert color='red' radius='lg' icon={<IconAlertTriangle size={18} />} title='Documentos'>
          {estado.mensaje}
        </Alert>
      ) : !active ? (
        <Alert color='yellow' radius='lg' icon={<IconAlertTriangle size={18} />} title='Documentos' data-testid='sgc-sin-acceso'>
          No tiene acceso a Documentos en ninguna empresa activa.
        </Alert>
      ) : denied ? (
        <Alert color='yellow' radius='lg' icon={<IconAlertTriangle size={18} />} title='Solo Aseguramiento de Calidad' data-testid='sgc-solo-calidad'>
          Esta sección es exclusiva de Aseguramiento de Calidad.
        </Alert>
      ) : (
        <div className={sgcPanelStyles.content}>{children(active)}</div>
      )}
    </SgcPanelPage>
  );
}
