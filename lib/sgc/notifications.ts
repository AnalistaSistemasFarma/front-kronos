/**
 * Notificaciones del SGC (push + campana), con eventos PROPIOS del módulo.
 *
 * Reutiliza la utilidad compartida lib/notifications.js (permitida por el
 * plan: «Notificaciones push/correo — Reutiliza; eventos propios en
 * lib/sgc/notifications.ts»). Los textos siguen el patrón de SynerLink
 * («Actividad asignada · SynerLink») para que una tarea documental se
 * notifique igual que una tarea general.
 */
import { brandText } from '../brand/config';

export interface SgcNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export interface SgcNotification {
  emails: string[];
  payload: SgcNotificationPayload;
}

export type SgcNotifier = (notifications: SgcNotification[]) => Promise<void>;

export const SGC_NOTIFICATION_TITLES = {
  tareaAsignada: brandText('Tarea documental asignada · SynerLink'),
  autorizacionPendiente: brandText('Autorización pendiente en Documentos · SynerLink'),
  devuelta: brandText('Documento devuelto a elaboración · SynerLink'),
  cancelada: brandText('Solicitud documental cancelada · SynerLink'),
  nota: brandText('Nueva nota en solicitud documental · SynerLink'),
  avance: brandText('Solicitud documental avanzó · SynerLink'),
  // Sprint 4
  lecturaAsignada: brandText('Lectura obligatoria de documento · SynerLink'),
  lecturaRecordatorio: brandText('Recordatorio: lectura obligatoria pendiente · SynerLink'),
  capacitacionPendiente: brandText('Capacitación documental pendiente · SynerLink'),
  documentoVigente: brandText('Documento vigente · SynerLink'),
  // Correcciones de Calidad (2026-10-03)
  revisionMenor: brandText('Revisión menor de Calidad en un documento · SynerLink'),
  lecturaUmbral: brandText('Avance de lectura de un documento · SynerLink'),
  lecturaNoEntendi: brandText('Una persona no entendió un documento · SynerLink'),
  // Sprint 11: copias no controladas.
  copiaNoControlada: brandText('Solicitud de copia no controlada · SynerLink'),
  copiaNoControladaDecidida: brandText('Su copia no controlada fue decidida · SynerLink'),
  // Generador de documentos (2026-10-10).
  plantillaPropuesta: brandText('Plantilla del generador por aprobar · SynerLink'),
  plantillaDecidida: brandText('Su plantilla del generador fue decidida · SynerLink'),
  // S15 (R15): Calidad no autorizó la creación del documento.
  creacionNoAutorizada: brandText('Creación de documento no autorizada · SynerLink'),
} as const;

export function taskUrl(idTask: number): string {
  return `/process/sgc-documental/tareas/${idTask}`;
}

export function requestUrl(idRequest: number): string {
  return `/process/sgc-documental/solicitudes/${idRequest}`;
}

/** Quita vacíos y repetidos, y nunca se notifica a quien hizo la acción. */
export function recipients(emails: readonly (string | null | undefined)[], exclude?: string | null): string[] {
  const ex = exclude?.trim().toLowerCase();
  return [...new Set(emails.map((e) => e?.trim().toLowerCase()).filter((e): e is string => !!e && e !== ex))];
}

/** No hace nada (pruebas y rutas que no notifican). */
export const noopNotifier: SgcNotifier = async () => {};

/** Notificador real: guarda en la campana y envía push. Nunca rompe la acción. */
export const sgcNotifier: SgcNotifier = async (notifications) => {
  if (notifications.length === 0) return;
  try {
    const { createAndSendNotifications } = await import('../notifications.js');
    await Promise.all(
      notifications
        .filter((n) => n.emails.length > 0)
        .map((n) => createAndSendNotifications(n.emails, n.payload).catch((e: unknown) => console.error('[sgc/notificaciones]', e)))
    );
  } catch (error) {
    console.error('[sgc/notificaciones]', error);
  }
};
