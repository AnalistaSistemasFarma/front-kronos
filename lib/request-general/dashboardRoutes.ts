import { isPermisosAgentesMarkerSubprocess } from '../proyectos/permisos-agentes-rules';
import {
  isOrionFirmaPrepareSubprocess,
  isOrionFirmaSignSubprocess,
} from '../orion/access';
import { isDeleteAttachmentsSubprocess } from '../attachments/access';
import { isValentineWallSubprocess } from '../valentine/constants';
import { isSgcPermissionMarkerSubprocess } from '../sgc/constants';
import { isOtPermissionMarkerSubprocess } from '../bitacora-proceso/constants';
import {
  isAuditConfigureMarkerSubprocess,
  isAuditConversationsMarkerSubprocess,
} from '../chat/audit-constants';
import { isLoginAuditMarkerSubprocess } from '../auth/login-audit/constants';
import { isProjectsConfigMarkerSubprocess } from '../proyectos/config-agentes-rules';
import { isPurchasesWriteMarkerSubprocess } from '../purchases/fields';
import { isTeamTasksSubprocess } from './teamTasksAccess';
import { isRoomsMarkerSubprocess } from '../rooms/permissions';
import { isPharmacovigilanceMarkerSubprocess } from '../pharmacovigilance/constants';
import { isPortalPublishMarkerSubprocess } from '../portal-publications/constants';

export const DASHBOARD_SOLICITANTE_URL = '/process/request-general/dashboard-solicitante';
export const DASHBOARD_SOLICITADO_URL = '/process/request-general/dashboard-solicitado';

export function isHubHiddenRequestDashboardSubprocess(subprocess: {
  subprocess?: string | null;
  subprocess_url?: string | null;
}): boolean {
  if (
    // Permisos de los agentes en Proyectos (2026-10-20): marcador, no página.
    isPermisosAgentesMarkerSubprocess(subprocess) ||
    isOrionFirmaPrepareSubprocess(subprocess) ||
    isOrionFirmaSignSubprocess(subprocess) ||
    isDeleteAttachmentsSubprocess(subprocess) ||
    isValentineWallSubprocess(subprocess) ||
    isSgcPermissionMarkerSubprocess(subprocess) ||
    isOtPermissionMarkerSubprocess(subprocess) ||
    isAuditConversationsMarkerSubprocess(subprocess) ||
    isAuditConfigureMarkerSubprocess(subprocess) ||
    isLoginAuditMarkerSubprocess(subprocess) ||
    isProjectsConfigMarkerSubprocess(subprocess) ||
    // Permiso de escritura de Compras (2026-10-22): marcador, no página.
    isPurchasesWriteMarkerSubprocess(subprocess) ||
    // Rooms (2026-11-17): book/admin levels are markers, not pages.
    isRoomsMarkerSubprocess(subprocess) ||
    // Pharmacovigilance export/manage level (2026-12-15): marker, not a page.
    isPharmacovigilanceMarkerSubprocess(subprocess) ||
    // Publish to the national fund (2026-12-29): marker, not a page.
    isPortalPublishMarkerSubprocess(subprocess) ||
    isTeamTasksSubprocess(subprocess)
  ) {
    return true;
  }

  const url = (subprocess.subprocess_url ?? '').toLowerCase().trim();
  if (
    url === DASHBOARD_SOLICITADO_URL.toLowerCase() ||
    url === DASHBOARD_SOLICITANTE_URL.toLowerCase() ||
    url.includes('/dashboard-solicitado') ||
    url.includes('/dashboard-solicitante')
  ) {
    return true;
  }

  const name = (subprocess.subprocess ?? '').toLowerCase().trim();
  return (
    name === 'dashboard solicitado' ||
    name.includes('dashboard solicitado') ||
    name === 'dashboard personal' ||
    name.includes('dashboard personal') ||
    name === 'dashboard solicitante' ||
    name.includes('dashboard solicitante') ||
    name === 'dashboard solicitudes' ||
    name.includes('dashboard solicitudes')
  );
}
