'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Breadcrumbs, Card, Group, Loader, Text, Title } from '@mantine/core';
import SgcSelect from './SgcSelect';
import { IconAlertTriangle, IconChevronRight, IconShieldCheck } from '@tabler/icons-react';
import { SGC_BASE_URL } from '../../lib/sgc/constants';
import type { SgcCompanyAccess } from '../../lib/sgc/permissions';
import { sgcHref, useSgcCompany } from './useSgcCompany';
import { SgcPanelHeader, SgcPanelPage } from './panel/SgcPanelUi';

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
  /**
   * `panel`: the SynerLink Panel kit frame (large title, icon, Panel tokens, dark mode), the same as the biomedical
   * module (2026-12-17, SGC entry page). `card` (default): the original card header.
   */
  layout?: 'card' | 'panel';
}

export default function SgcShell(props: SgcShellProps) {
  return props.layout === 'panel' ? <SgcPanelShell {...props} /> : <SgcCardShell {...props} />;
}

/** Panel kit frame: same access rules, states and test ids as the card frame. */
function SgcPanelShell({ section, subtitle, requireQuality, actions, children }: SgcShellProps) {
  const { estado, company, companyId, setCompanyId } = useSgcCompany();
  const companies = estado.tipo === 'listo' ? estado.companies : [];
  const active = companies.length > 0 ? company : null;
  const denied = Boolean(active && requireQuality && !active.canQuality);
  const title = section ?? 'Documentos';
  const crumbs: Array<{ title: string; href?: string }> = [{ title: 'Procesos', href: '/process' }];
  if (section) crumbs.push({ title: 'Documentos', href: company ? sgcHref(SGC_BASE_URL, company.idCompany) : SGC_BASE_URL }, { title: section });
  else crumbs.push({ title: 'Documentos' });

  return (
    <SgcPanelPage>
      <SgcPanelHeader
        crumbs={crumbs}
        icon={<IconShieldCheck size={24} stroke={2} />}
        title={title}
        subtitle={subtitle ?? 'Gestión documental del sistema validado'}
        titleTestId='sgc-titulo'
        actions={
          active && (companies.length > 1 || (!denied && actions)) ? (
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
              {!denied && actions?.(active)}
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
        children(active)
      )}
    </SgcPanelPage>
  );
}

function SgcCardShell({ section, subtitle, requireQuality, actions, children }: SgcShellProps) {
  const { estado, company, companyId, setCompanyId } = useSgcCompany();

  if (estado.tipo === 'cargando') {
    return (
      <Group justify='center' mt='xl'>
        <Loader />
      </Group>
    );
  }

  if (estado.tipo === 'error') {
    return (
      <Alert color='red' icon={<IconAlertTriangle size={18} />} title='Documentos' mt='md'>
        {estado.mensaje}
      </Alert>
    );
  }

  if (estado.companies.length === 0 || !company) {
    return (
      <Alert color='yellow' icon={<IconAlertTriangle size={18} />} title='Documentos' mt='md' data-testid='sgc-sin-acceso'>
        No tiene acceso a Documentos en ninguna empresa activa.
      </Alert>
    );
  }

  const denied = requireQuality && !company.canQuality;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)' }}>
      <div className='max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8'>
        <Card shadow='sm' p='xl' radius='md' withBorder mb='lg'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} className='mb-4'>
            <Anchor component={Link} href='/process'>
              Procesos
            </Anchor>
            {section ? (
              <Anchor component={Link} href={sgcHref(SGC_BASE_URL, company.idCompany)}>
                Documentos
              </Anchor>
            ) : (
              <Text>Documentos</Text>
            )}
            {section && <Text>{section}</Text>}
          </Breadcrumbs>

          <Group justify='space-between' align='flex-end' wrap='wrap' gap='md'>
            <div>
              <Title order={1} className='text-3xl font-bold mb-2 flex items-center gap-3' data-testid='sgc-titulo'>
                <IconShieldCheck size={32} className='text-blue-600' />
                {section ?? 'Documentos'}
              </Title>
              <Text size='lg' c='dimmed'>
                {subtitle ?? 'Gestión documental del sistema validado'}
              </Text>
            </div>
            <Group gap='sm' align='flex-end'>
              {estado.companies.length > 1 && (
                <SgcSelect
                  label='Empresa'
                  data={estado.companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))}
                  value={companyId}
                  onChange={setCompanyId}
                  allowDeselect={false}
                  w={240}
                />
              )}
              {/* 2026-10-03 (Nicolás): sin las etiquetas de permisos (Consulta, Gestión, Calidad, Flujos validados) en el encabezado. */}
              {!denied && actions?.(company)}
            </Group>
          </Group>
        </Card>

        {denied ? (
          <Alert color='yellow' icon={<IconAlertTriangle size={18} />} title='Solo Aseguramiento de Calidad' data-testid='sgc-solo-calidad'>
            Esta sección es exclusiva de Aseguramiento de Calidad.
          </Alert>
        ) : (
          children(company)
        )}
      </div>
    </div>
  );
}
