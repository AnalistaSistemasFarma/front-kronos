'use client';

import React from 'react';
import { Tabs } from '@mantine/core';
import {
  IconBook2,
  IconBuildingCommunity,
  IconCalendarDue,
  IconChecklist,
  IconCopy,
  IconFileCertificate,
  IconFileExport,
  IconFilePlus,
  IconFileUpload,
  IconGitBranch,
  IconHierarchy2,
  IconKey,
  IconListDetails,
  IconBinaryTree2,
  IconTopologyStar3,
  IconSettings,
  IconShieldCheck,
  IconSignature,
  IconStethoscope,
} from '@tabler/icons-react';
import SgcModuleCard, { type SgcModuleCardProps } from '../../../../components/sgc/SgcModuleCard';
import { sgcPanelStyles } from '../../../../components/sgc/panel/SgcPanelUi';
import { PanelSection } from '../../../../components/ui/panel/Panel';
import SgcPendingBoard from '../../../../components/sgc/SgcPendingBoard';
import SgcShell from '../../../../components/sgc/SgcShell';
import { sgcHref } from '../../../../components/sgc/useSgcCompany';
import { useSgcFetch } from '../../../../components/sgc/useSgcFetch';
import { SGC_BASE_URL } from '../../../../lib/sgc/constants';
import type { SgcCompanyAccess } from '../../../../lib/sgc/permissions';

/**
 * SGC documental — página de entrada (tablero de accesos).
 *
 * Módulo AISLADO del Sistema de Gestión de Calidad: ruta, APIs (/api/sgc/**),
 * tablas (esquema SQL `sgc`) y permisos propios. Se recorre como el sistema de
 * referencia (pestañas por dimensión del SGC y tablero de accesos), pero con
 * la línea de diseño GSS/SynerLink. Solo ve el módulo quien tenga el permiso
 * en una empresa ACTIVA en el SGC (al inicio, solo One Latam Pharma).
 *
 * 2026-12-17: on the SynerLink Panel kit (same standard as the biomedical module). The access cards are grouped in
 * three sections that follow the original order: consultation, Quality Assurance only, and the document flow.
 */

const DIMENSIONS = [
  { value: 'documentos', label: 'Documentos', enabled: true },
  { value: 'cambios', label: 'Control de cambios', enabled: false },
  { value: 'mejora', label: 'Mejora (CAPA)', enabled: false },
  { value: 'auditoria', label: 'Auditoría', enabled: false },
  { value: 'capacitacion', label: 'Capacitación', enabled: false },
] as const;

interface AccessGroups {
  consultation: SgcModuleCardProps[];
  quality: SgcModuleCardProps[];
  flow: SgcModuleCardProps[];
}

function documentAccessGroups(company: SgcCompanyAccess, selfSignature = false, generator = false): AccessGroups {
  const id = company.idCompany;
  const consultation: SgcModuleCardProps[] = [
    {
      title: 'Listado maestro',
      description: 'Documentos vigentes por área y proceso, con código y versión siempre visibles.',
      icon: <IconListDetails size={24} />,
      sprint: 'Sprint 1',
      href: sgcHref(`${SGC_BASE_URL}/listado`, id),
    },
    {
      title: 'Documentación por área',
      description: 'Área → tipo documental (manual, procedimiento, instructivo…) → documento.',
      icon: <IconBuildingCommunity size={24} />,
      sprint: 'Calidad',
      href: sgcHref(`${SGC_BASE_URL}/areas`, id),
    },
    {
      title: 'Mapa de documentos',
      description: 'Tipo de proceso → proceso → tipo documental → documento.',
      icon: <IconHierarchy2 size={24} />,
      sprint: 'Sprint 1',
      href: sgcHref(`${SGC_BASE_URL}/mapa`, id),
    },
    {
      title: 'Manuales',
      description: 'Manual de calidad y manuales de cada área, en visor de solo consulta.',
      icon: <IconBook2 size={24} />,
      sprint: 'Sprint 1',
      href: sgcHref(`${SGC_BASE_URL}/listado`, id, { tipo: 'MA' }),
    },
    {
      title: 'Mapa de relaciones',
      description: 'Documentos conectados (procedimiento padre, formatos, anexos, referencias) en un mapa que se arrastra y acerca.',
      icon: <IconTopologyStar3 size={24} />,
      sprint: 'Sprint 5',
      href: sgcHref(`${SGC_BASE_URL}/relaciones`, id),
    },
    {
      title: 'Árbol documental',
      description: 'Cada procedimiento y lo que se desprende de él (formatos, instructivos, anexos), con estado y versión vigente. Vista del auditor.',
      icon: <IconBinaryTree2 size={24} />,
      sprint: 'Padres e hijos',
      href: sgcHref(`${SGC_BASE_URL}/arbol`, id),
    },
    {
      title: 'Calendario de vencimientos',
      description: 'Próximos vencimientos de la vigencia, avisos anticipados y «Mis vencimientos».',
      icon: <IconCalendarDue size={24} />,
      sprint: 'Sprint 5',
      href: sgcHref(`${SGC_BASE_URL}/vencimientos`, id),
    },
    {
      title: 'Copias no controladas',
      description: 'Pida una copia imprimible de un formato (con marca y vencimiento); la autoriza Calidad.',
      icon: <IconCopy size={24} />,
      sprint: 'Sprint 11',
      href: sgcHref(`${SGC_BASE_URL}/copias`, id),
    },
    // 2026-10-10: «Generador de documentos» solo cuando la empresa lo encendió.
    ...(generator
      ? [
          {
            title: 'Generador de documentos',
            description: 'Genere cartas, políticas y otros documentos desde plantillas aprobadas por Calidad, llenando solo los campos permitidos.',
            icon: <IconFileExport size={24} />,
            sprint: 'Generador',
            href: sgcHref(`${SGC_BASE_URL}/generador`, id),
            ...(company.canQuality ? { badge: 'Calidad aprueba' } : {}),
          },
        ]
      : []),
    // Sprint 13: «Mi firma» solo cuando la empresa encendió la firma propia (aval de Adriana Cárdenas).
    ...(selfSignature
      ? [
          {
            title: 'Mi firma',
            description: 'Registre su firma (dibujada o imagen); Aseguramiento de Calidad la valida antes de usarla.',
            icon: <IconSignature size={24} />,
            sprint: 'Sprint 13',
            href: sgcHref(`${SGC_BASE_URL}/mi-firma`, id),
          },
        ]
      : []),
    {
      title: 'Solicitudes de acceso',
      description: 'Pida consultar un documento de otra área, con justificación.',
      icon: <IconKey size={24} />,
      sprint: 'Sprint 5',
      href: sgcHref(`${SGC_BASE_URL}/accesos`, id),
      ...(company.canQuality ? { badge: 'Calidad decide' } : {}),
    },
  ];
  const quality: SgcModuleCardProps[] = [];
  if (company.canQuality) {
    quality.push(
      {
        title: 'Carga de documentos vigentes',
        description: 'Alta administrativa de los documentos vigentes con su PDF controlado.',
        icon: <IconFileUpload size={24} />,
        sprint: 'Sprint 1',
        href: sgcHref(`${SGC_BASE_URL}/carga`, id),
        badge: 'Calidad',
      },
      {
        // COD-11: company-wide audit trail and its signed periodic review.
        title: 'Registro de auditoría',
        description: 'Trazabilidad de toda la empresa con filtros y exportación, y revisión periódica firmada.',
        icon: <IconShieldCheck size={24} />,
        sprint: 'Validación',
        href: sgcHref(`${SGC_BASE_URL}/auditoria`, id),
        badge: 'Calidad',
      },
      {
        title: 'Configuración',
        description: 'Guía de codificación, tipos de proceso, procesos y tipos documentales.',
        icon: <IconSettings size={24} />,
        sprint: 'Sprint 1',
        href: sgcHref(`${SGC_BASE_URL}/configuracion`, id),
        badge: 'Calidad',
      },
      {
        // 2026-11-06: módulo aparte (los ingenieros biomédicos entran con su permiso, desde el menú de Procesos).
        title: 'Ingeniería biomédica',
        description: 'Formatos vigentes del SGC diligenciados por los ingenieros biomédicos; Calidad elige cuáles.',
        icon: <IconStethoscope size={24} />,
        sprint: 'Gestión de Calidad',
        href: sgcHref(`${SGC_BASE_URL}/biomedica`, id),
        badge: 'Calidad',
      }
    );
  }
  const flow: SgcModuleCardProps[] = [
    {
      title: 'Solicitudes documentales',
      description: 'Nuevo documento, nueva versión o modificación de un vigente.',
      icon: <IconFilePlus size={24} />,
      sprint: 'Sprint 2',
      href: sgcHref(`${SGC_BASE_URL}/solicitudes`, id),
    },
    {
      title: 'Tareas documentales',
      description: 'Elaboración, revisión y aprobación, igual que una tarea de SynerLink.',
      icon: <IconChecklist size={24} />,
      sprint: 'Sprint 2',
      href: sgcHref(`${SGC_BASE_URL}/tareas`, id),
    },
    {
      title: 'Autorizaciones',
      description: 'Aprobaciones y verificación de Calidad, con su propio registro.',
      icon: <IconShieldCheck size={24} />,
      sprint: 'Sprint 2',
      href: sgcHref(`${SGC_BASE_URL}/autorizaciones`, id),
    },
    ...(company.canAdminFlows || company.canQuality
      ? [
          {
            title: 'Administración de flujos validados',
            description: 'Flujos, versiones, matriz de responsables y registro de cambios.',
            icon: <IconGitBranch size={24} />,
            sprint: 'Sprint 2',
            href: sgcHref(`${SGC_BASE_URL}/flujos`, id),
            badge: company.canAdminFlows ? 'Flujos' : 'Calidad',
          },
        ]
      : []),
    {
      title: 'Firma electrónica',
      description: company.canQuality
        ? 'Maestro de firmas de la inducción; se firma en cada tarea con reautenticación, motivo y sello de tiempo.'
        : 'Elaboró, revisó y aprobó se firman en la tarea con su contraseña, motivo y sello de tiempo.',
      icon: <IconFileCertificate size={24} />,
      sprint: 'Sprint 3',
      href: sgcHref(`${SGC_BASE_URL}/${company.canQuality ? 'firmas' : 'tareas'}`, id),
      ...(company.canQuality ? { badge: 'Calidad' } : {}),
    },
  ];
  return { consultation, quality, flow };
}

function CardGrid({ cards }: { cards: SgcModuleCardProps[] }) {
  return (
    <div className={sgcPanelStyles.moduleGrid}>
      {cards.map((a) => (
        <SgcModuleCard key={a.title} {...a} />
      ))}
    </div>
  );
}

function DocumentCards({ company }: { company: SgcCompanyAccess }) {
  const own = useSgcFetch<{ enabled: boolean }>(`/api/sgc/signature/own?company=${company.idCompany}`);
  const generator = useSgcFetch<{ enabled: boolean }>(`/api/sgc/generator?company=${company.idCompany}`);
  const groups = documentAccessGroups(company, Boolean(own.data?.enabled), Boolean(generator.data?.enabled));
  return (
    <div>
      <PanelSection title='Consulta' hint='Documentos vigentes, mapas y vencimientos'>
        <CardGrid cards={groups.consultation} />
      </PanelSection>
      {groups.quality.length > 0 && (
        <PanelSection title='Aseguramiento de Calidad' hint='Solo para Calidad'>
          <CardGrid cards={groups.quality} />
        </PanelSection>
      )}
      <PanelSection title='Flujo documental' hint='Solicitudes, tareas, autorizaciones y firma'>
        <CardGrid cards={groups.flow} />
      </PanelSection>
    </div>
  );
}

export default function SgcDocumentalPage() {
  return (
    <SgcShell layout='panel'>
      {(company) => (
        <div className={sgcPanelStyles.hub}>
          <Tabs defaultValue='documentos' keepMounted={false}>
            <Tabs.List>
              {DIMENSIONS.map((d) => (
                <Tabs.Tab key={d.value} value={d.value} disabled={!d.enabled}>
                  {d.label}
                </Tabs.Tab>
              ))}
            </Tabs.List>

            <Tabs.Panel value='documentos' className={sgcPanelStyles.tabPanel}>
              {/* Sprint 9: «Mis pendientes del SGC» (in-app notices instead of e-mails). */}
              <SgcPendingBoard idCompany={company.idCompany} />
              <DocumentCards company={company} />
              <p className={sgcPanelStyles.footNote}>
                Módulo en construcción por sprints. Las demás dimensiones del SGC se habilitan con los siguientes flujos
                validados.
              </p>
            </Tabs.Panel>
          </Tabs>
        </div>
      )}
    </SgcShell>
  );
}
