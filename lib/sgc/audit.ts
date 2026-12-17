import type { PrismaClient } from '../../app/generated/prisma';
import { readClientOrigin } from './clientOrigin';

/**
 * Registro de auditoría del SGC (sgc.audit_log, SOLO INSERCIÓN: un trigger de
 * la base rechaza UPDATE y DELETE). Quién, qué, cuándo (hora del servidor),
 * desde dónde (IP sin puerto y navegador) y el antes/después.
 */

export const SGC_AUDIT_ACTIONS = {
  documentoCarga: 'documento.carga',
  documentoConsulta: 'documento.consulta',
  documentoDescarga: 'documento.descarga',
  documentoImpresion: 'documento.impresion',
  documentoEdicion: 'documento.edicion',
  documentoAnulacion: 'documento.anulacion',
  accesoOtorgado: 'acceso.otorgado',
  accesoRevocado: 'acceso.revocado',
  maestroCreado: 'maestro.creado',
  maestroEditado: 'maestro.editado',
  guiaCodificacionEditada: 'guia_codificacion.editada',
  accesoDenegado: 'acceso.denegado',
  // Sprint 2: flujos validados, Tareas documentales y Autorizaciones SGC.
  flujoConfigurado: 'flujo.configurado',
  flujoPublicado: 'flujo.publicado',
  matrizEditada: 'matriz.editada',
  autorizacionConfigurada: 'autorizacion.configurada',
  solicitudCreada: 'solicitud.creada',
  solicitudCancelada: 'solicitud.cancelada',
  solicitudFormulario: 'solicitud.formulario',
  tareaDecision: 'tarea.decision',
  tareaReasignada: 'tarea.reasignada',
  firmantesCambiados: 'solicitud.firmantes',
  notaAgregada: 'solicitud.nota',
  adjuntoCargado: 'solicitud.adjunto',
  adjuntoRetirado: 'solicitud.adjunto_retirado',
  adjuntoDescarga: 'solicitud.adjunto_descarga',
  // Sprint 3: firma electrónica propia, PDF controlado, Calidad y borrador en la app.
  firmaRegistrada: 'firma.registrada',
  firmaReautenticacionFallida: 'firma.reautenticacion_fallida',
  firmaRechazada: 'firma.rechazada',
  firmaConsentimiento: 'firma.consentimiento',
  // COD-15: personal signature password of the people who log in with Microsoft.
  signaturePasswordSet: 'firma.contrasena_definida',
  signaturePasswordChanged: 'firma.contrasena_cambiada',
  signaturePasswordReset: 'firma.contrasena_restablecida',
  firmaMaestroRegistrado: 'firma.maestro_registrado',
  firmaMaestroRevocado: 'firma.maestro_revocado',
  chequeoCalidad: 'calidad.chequeo',
  pdfControladoGenerado: 'documento.pdf_controlado',
  pdfControladoError: 'documento.pdf_controlado_error',
  pdfControladoVerificado: 'documento.pdf_verificado',
  borradorGuardado: 'solicitud.borrador_guardado',
  reporteAuditoria: 'documento.reporte_auditoria',
  // Sprint 4: divulgación, capacitación y vigencia.
  alcanceAgregado: 'divulgacion.alcance_agregado',
  alcanceRetirado: 'divulgacion.alcance_retirado',
  lectoresAsignados: 'divulgacion.lectores_asignados',
  lecturaAbierta: 'divulgacion.lectura_abierta',
  lecturaFinal: 'divulgacion.lectura_final',
  lecturaExcluida: 'divulgacion.lectura_excluida',
  divulgacionRecordatorio: 'divulgacion.recordatorio',
  divulgacionCerrada: 'divulgacion.cerrada',
  capacitacionRegistrada: 'capacitacion.registrada',
  capacitacionResultados: 'capacitacion.resultados',
  documentoVigente: 'documento.vigente',
  versionObsoleta: 'documento.version_obsoleta',
  versionAnuladaSinVigencia: 'documento.version_anulada',
  verificacionQr: 'documento.verificacion_qr',
  cargoPersonaAgregada: 'cargo.persona_agregada',
  cargoPersonaRetirada: 'cargo.persona_retirada',
  // Sprint 5: relaciones, vencimientos, iCal y solicitudes de acceso.
  relacionAgregada: 'relacion.agregada',
  relacionRetirada: 'relacion.retirada',
  vencimientoConfigurado: 'vencimiento.configurado',
  vencimientoAviso: 'vencimiento.aviso',
  vencimientoAvisoOmitido: 'vencimiento.aviso_omitido',
  vencimientoEscalado: 'vencimiento.escalado',
  vencimientoEjecucion: 'vencimiento.ejecucion',
  lecturaRecordatorioAutomatico: 'divulgacion.recordatorio_automatico',
  icalCreado: 'ical.creado',
  icalRevocado: 'ical.revocado',
  icalConsulta: 'ical.consulta',
  accesoSolicitado: 'acceso.solicitado',
  accesoSolicitudDecidida: 'acceso.solicitud_decidida',
  accesoSolicitudCancelada: 'acceso.solicitud_cancelada',
  // Correcciones de Calidad OLP (2026-10-03).
  firmasUbicadas: 'documento.firmas_ubicadas',
  revisionMenorCalidad: 'borrador.revision_menor_calidad',
  lecturaNoEntendi: 'divulgacion.no_entendi',
  lecturaUmbral: 'divulgacion.umbral_lectura',
  empresaConfigurada: 'configuracion.empresa',
  // Sprint 8: encabezado obligatorio, codificación con herencia y listado maestro.
  listadoMaestroImportado: 'listado_maestro.importado',
  documentoImportado: 'documento.importado',
  // Sprint 9: archivos del listado, relaciones por código, cierre de la carga inicial y correo.
  cargaMasivaArchivos: 'listado_maestro.carga_archivos',
  relacionPropuesta: 'relacion.propuesta',
  relacionConfirmada: 'relacion.confirmada',
  // 2026-10-19: documentos padre e hijos (relacionar con el padre por arrastre o botón, y la relación que se crea sola).
  relacionPadreAsignado: 'relacion.padre_asignado',
  relacionAutomatica: 'relacion.automatica',
  cargaInicialCerrada: 'carga_inicial.cerrada',
  correoResumenDiario: 'correo.resumen_diario',
  // Sprint 10: capacitación opcional por solicitud, material previo y recapacitación.
  capacitacionBandera: 'capacitacion.bandera',
  capacitacionRecapacitacion: 'capacitacion.recapacitacion',
  // Sprint 11: copias no controladas y protección del visor.
  copiaNoControladaSolicitada: 'copia_no_controlada.solicitada',
  copiaNoControladaDecidida: 'copia_no_controlada.decidida',
  visorEvento: 'documento.visor_evento',
  // Sprint 12: aprobadores autorizados y firmante sustituto.
  aprobadorAutorizado: 'aprobador.autorizado',
  aprobadorRevocado: 'aprobador.revocado',
  firmanteSustituido: 'firmante.sustituido',
  // Sprint 13: firma propia.
  firmaPropiaRegistrada: 'firma.propia_registrada',
  firmaPropiaValidada: 'firma.propia_validada',
  // Generador de documentos desde plantillas aprobadas por Calidad (2026-10-10).
  generadorPlantillaPropuesta: 'generador.plantilla_propuesta',
  generadorPlantillaDecidida: 'generador.plantilla_decidida',
  generadorPlantillaRetirada: 'generador.plantilla_retirada',
  generadorVistaPrevia: 'generador.vista_previa',
  generadorDocumento: 'generador.documento_generado',
  generadorDocumentoAnulado: 'generador.documento_anulado',
  // S16: plantillas de encabezado por tipo documental.
  encabezadoPlantilla: 'encabezado.plantilla',
  // S17–S18: evaluaciones propias en SynerLink.
  evaluacionBanco: 'evaluacion.banco',
  evaluacionIntento: 'evaluacion.intento',
  // COD-10 / COD-11 (OLP validation): master list export, company audit trail and its signed periodic review.
  listadoMaestroExportado: 'listado_maestro.exportado',
  companyAuditQueried: 'auditoria.consulta_empresa',
  auditReviewSigned: 'auditoria.revision_firmada',
  // PDF report (acta) of a signed periodic review, downloaded from the audit trail screen.
  auditReviewReportDownloaded: 'auditoria.acta_revision_descargada',
} as const;

export type SgcAuditAction = (typeof SGC_AUDIT_ACTIONS)[keyof typeof SGC_AUDIT_ACTIONS];

export interface SgcAuditEntry {
  idCompany: number | null;
  actorEmail: string | null;
  action: SgcAuditAction;
  entity: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  detail?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export type SgcAuditDb = Pick<PrismaClient, 'sgcAuditLog'>;

const MAX_DETAIL = 1000;

function toJson(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
}

/** Fila lista para insertar (pura; se prueba sin base). */
export function buildAuditRow(entry: SgcAuditEntry) {
  return {
    id_company: entry.idCompany,
    actor_email: entry.actorEmail,
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
    before_json: toJson(entry.before),
    after_json: toJson(entry.after),
    detail: entry.detail ? entry.detail.slice(0, MAX_DETAIL) : null,
  };
}

/** Origen (IP/navegador) de la petición, para adjuntarlo a la entrada. */
export function auditOrigin(request: Request): { ip: string | null; userAgent: string | null } {
  const { clientIp, userAgent } = readClientOrigin(request);
  return { ip: clientIp, userAgent };
}

/** Inserta la entrada de auditoría. */
export async function writeSgcAudit(db: SgcAuditDb, entry: SgcAuditEntry): Promise<void> {
  await db.sgcAuditLog.create({ data: buildAuditRow(entry) });
}
