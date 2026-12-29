import { describe, expect, it } from 'vitest';
import { notificationParts } from '../notificationText';

/**
 * One case per wording that a sender writes today (invented data). When a sender changes its text,
 * the panel falls back to title and body: add the new wording here and in notificationText.ts.
 */
const S = ' · SynerLink';
type Case = [title: string, body: string, subject: string, event: string, reference: string | null, detail: string | null, action: boolean];
const CASES: Case[] = [
  // lib/notificationEvents.js
  [`Solicitud creada${S}`, 'Tu solicitud #12 — Acceso al tablero fue registrada correctamente.', 'Acceso al tablero', 'Solicitud creada', '#12', null, false],
  [`Nueva solicitud${S}`, '#12 — Acceso al tablero', 'Acceso al tablero', 'Solicitud nueva', '#12', null, true],
  [`Actividad asignada${S}`, 'Tienes una actividad en la solicitud #12 — Acceso al tablero', 'Acceso al tablero', 'Actividad asignada', '#12', null, true],
  [`Actividad asignada${S}`, '#12 · Aprobar acceso — Acceso — tablero', 'Acceso — tablero', 'Actividad asignada: Aprobar acceso', '#12', null, true],
  [`Actividad resuelta${S}`, '#12 · Aprobar acceso — Acceso al tablero', 'Acceso al tablero', 'Actividad resuelta: Aprobar acceso', '#12', null, false],
  [`Recordatorio${S}`, 'Persona Uno le recuerda: #12 · Entregar informe — Informe anual', 'Informe anual', 'Persona Uno le recuerda', '#12', 'Entregar informe', true],
  [`Solicitud resuelta${S}`, '#12 — Cambio de equipo (portátil) (resuelta)', 'Cambio de equipo (portátil)', 'Solicitud resuelta', '#12', null, false],
  [`Solicitud cancelada${S}`, '#12 — Cambio de equipo (cancelada)', 'Cambio de equipo', 'Solicitud cancelada', '#12', null, false],
  [`Acciones por vencer${S}`, 'AU-0001 — No conformidad: respaldos: 1 por vencer: Probar la copia (2026-12-29)', 'No conformidad: respaldos', '1 acción por vencer', 'AU-0001', 'Probar la copia (2026-12-29)', true],
  [`Acciones vencidas${S}`, '#12 — No conformidad: 2 vencida(s): Uno (2026-12-01); Dos (2026-12-02) · 1 por vencer: Tres (2026-12-29)', 'No conformidad', '2 acciones vencidas y 1 por vencer', '#12', 'Uno (2026-12-01); Dos (2026-12-02); Tres (2026-12-29)', true],
  ['Ticket reasignado · Mesa de ayuda', '#7 — Impresora sin conexión', 'Impresora sin conexión', 'Caso reasignado a usted', '#7', null, true],
  ['Ticket resuelto · Mesa de ayuda', '#7 — Impresora sin conexión (resuelto)', 'Impresora sin conexión', 'Caso resuelto', '#7', null, false],
  ['Ticket cancelado · Mesa de ayuda', '#7 — Impresora sin conexión (cancelado)', 'Impresora sin conexión', 'Caso cancelado', '#7', null, false],
  ['Le toca firmar: contrato.pdf', 'Solicitud #12 · Documento: contrato.pdf · Contrato de aseo · Abra Autorizaciones, autorice y firme este archivo.', 'contrato.pdf', 'Le toca firmar', '#12', null, true],
  [`Le toca firmar${S}`, 'Solicitud #12 · Contrato de aseo · Abra Autorizaciones, autorice y firme este archivo.', 'Contrato de aseo', 'Le toca firmar', '#12', null, true],
  ['Incluido como firmante · contrato.pdf', 'Solicitud #12 · Documento: contrato.pdf · Contrato · Recibirá aviso en Autorizaciones cuando sea su turno.', 'contrato.pdf', 'Lo incluyeron como firmante', '#12', null, false],
  [`Documento enviado a firma${S}`, 'Solicitud #12 · contrato.pdf — Contrato de aseo. El flujo de firma comenzó.', 'contrato.pdf', 'Enviado a firma', '#12', null, false],
  [`Firma avanzada${S}`, 'Solicitud #12 · contrato.pdf: Jefe de área (Persona Uno) completó su firma.', 'contrato.pdf', 'Jefe de área (Persona Uno) completó su firma', '#12', null, false],
  [`Siguiente firmante${S}`, 'Solicitud #12 · contrato.pdf: turno de uno@example.com.', 'contrato.pdf', 'Turno de uno@example.com', '#12', null, false],
  [`Documento firmado por completo${S}`, 'Solicitud #12 — Contrato de aseo. Todos los firmantes completaron la firma.', 'Contrato de aseo', 'Firmado por todos', '#12', null, false],
  [`Documento rechazado${S}`, 'Solicitud #12 · contrato.pdf. Un firmante rechazó el documento.', 'contrato.pdf', 'Un firmante lo rechazó', '#12', null, false],
  [`Documento devuelto${S}`, 'Solicitud #12. Devuelto para corrección.', 'Solicitud #12', 'Devuelto para corregir', null, null, false],
  // lib/orion
  ['Firmar: contrato.pdf', 'Solicitud #12 · Documento: contrato.pdf · Contrato · Autorice en Autorizaciones para ver y firmar este PDF.', 'contrato.pdf', 'Le toca firmar', '#12', null, true],
  ['Firmar (2 firmas): contrato.pdf', 'Solicitud #12 · Documento: contrato.pdf', 'contrato.pdf', 'Le toca firmar 2 veces', '#12', null, true],
  [`Autorizar firma${S}`, 'Solicitud #12 · Autorice en Autorizaciones para ver y firmar este PDF.', 'Solicitud #12', 'Le toca firmar', null, null, true],
  ['Le falta firmar: contrato.pdf (firma 2 de 3)', 'Solicitud #12 · Ya firmó 1. Abra la solicitud y toque Tu turno para firmar de nuevo.', 'contrato.pdf', 'Le falta la firma 2 de 3', '#12', null, true],
  ['Le falta una firma (2 de 3)', 'Solicitud #12 · Ya firmó 1. Abra la solicitud y toque Tu turno para firmar de nuevo.', 'Solicitud #12', 'Le falta la firma 2 de 3', null, null, true],
  ['Validar: contrato.docx', 'Solicitud #12 · Documento: contrato.docx · Versión v1 · Paso 1 de 2 · Contrato', 'contrato.docx', 'Le toca validar', '#12', null, true],
  [`Validar documento${S}`, 'Solicitud #12 · Paso 1 de 2 · Contrato', 'Solicitud #12', 'Le toca validar', null, null, true],
  ['Documento para validar: contrato.docx', 'Solicitud #12 · versión v1. Ábralo en el tablero para revisarlo.', 'contrato.docx', 'Le toca validar', '#12', null, true],
  ['Nueva versión para validar: contrato.docx', 'Solicitud #12 · Persona Uno corrigió el documento (versión v2).', 'contrato.docx', 'Nueva versión para validar', '#12', null, true],
  ['Validado internamente: contrato.docx', 'Solicitud #12 · versión v1. Listo para enviarlo al cliente.', 'contrato.docx', 'Validado, listo para el cliente', '#12', null, true],
  ['Devuelto para corrección: contrato.docx', 'Solicitud #12 · Persona Uno: falta la fecha', 'contrato.docx', 'Devuelto para corregir', '#12', 'Persona Uno: falta la fecha', true],
  ['Aprobado para firma: contrato.docx', 'Solicitud #12 · Ya puede preparar el documento, ubicar el visto bueno de los validadores y asignar firmantes.', 'contrato.docx', 'Aprobado para firma', '#12', null, true],
  ['Le toca corregir: contrato.docx', 'Solicitud #12 · Persona Uno: falta la fecha', 'contrato.docx', 'Le toca corregir', '#12', 'Persona Uno: falta la fecha', true],
  ['Corrección pedida: contrato.docx', 'Solicitud #12 · Persona Uno: falta la fecha', 'contrato.docx', 'Pidieron una corrección', '#12', 'Persona Uno: falta la fecha', false],
  ['El cliente rechazó el borrador: contrato.docx', 'Solicitud #12 · Persona Uno: sin descripción', 'contrato.docx', 'El cliente rechazó el borrador', '#12', 'Persona Uno: sin descripción', true],
  ['Aprobado por el cliente: contrato.docx', 'Solicitud #12 · ya puede convertirlo a PDF y preparar la firma.', 'contrato.docx', 'Aprobado por el cliente', '#12', null, true],
  ['Enviar enlace al siguiente aprobador: contrato.docx', 'Solicitud #12 · no se pudo enviar automáticamente a Persona Uno.', 'contrato.docx', 'Envíe el enlace al siguiente aprobador', '#12', 'no se pudo enviar automáticamente a Persona Uno.', true],
  ['Persona Uno le hizo una pregunta: contrato.docx', 'Solicitud #12 · Marca 3 · ¿Es la fecha final?', 'contrato.docx', 'Persona Uno le hizo una pregunta', '#12', 'Marca 3 · ¿Es la fecha final?', false],
  ['Persona Uno respondió la marca 3: contrato.docx', 'Solicitud #12 · Sí', 'contrato.docx', 'Persona Uno respondió la marca 3', '#12', 'Sí', false],
  ['Persona Uno reabrió la marca 3: contrato.docx', 'Solicitud #12 · La corrección no quedó como se pidió.', 'contrato.docx', 'Persona Uno reabrió la marca 3', '#12', 'La corrección no quedó como se pidió.', false],
  ['Persona Uno validó contrato.docx', 'Solicitud #12 · versión v1 · validaron 1 de 2.', 'contrato.docx', 'Persona Uno lo validó', '#12', 'versión v1 · validaron 1 de 2.', false],
  // Invoices, purchases, SAPSEND
  ['Autorización de factura pendiente', 'Factura F-1 · Proveedor S.A.S. · Valor $ 100', 'Factura F-1 · Proveedor S.A.S.', 'Le toca autorizar', null, 'Valor $ 100', true],
  ['Factura autorizada', 'Factura F-1 · Proveedor · Valor $ 100', 'Factura F-1 · Proveedor', 'Factura autorizada', null, 'Valor $ 100', false],
  ['Factura no autorizada', 'Factura F-1 · Proveedor · Valor $ 100 · Motivo: duplicada', 'Factura F-1 · Proveedor', 'Factura no autorizada', null, 'Valor $ 100 · Motivo: duplicada', false],
  [`Solicitud de compra para cotizar${S}`, 'El borrador #9 paso a cotizacion. Motivo: faltan precios', 'Solicitud de compra #9', 'Le toca cotizar', null, 'Motivo: faltan precios', true],
  [`Error de envío a SAPSEND${S}`, 'La solicitud #12 no se pudo enviar a SAPSEND: sin conexión', 'Solicitud #12', 'Error de envío a SAPSEND', null, 'sin conexión', false],
  [`Error de autorización en SAPSEND${S}`, 'Solicitud #12: sin permiso', 'Solicitud #12', 'Error de autorización en SAPSEND', null, 'sin permiso', false],
  [`Archivos no enviados a SAPSEND${S}`, 'Solicitud #12: No se pudieron enviar: a.pdf', 'Solicitud #12', 'Archivos no enviados a SAPSEND', null, 'No se pudieron enviar: a.pdf', false],
  // Projects
  ['Persona Uno lo mencionó · Traslado de bodega', '¿Puede revisar esto?', 'Traslado de bodega', 'Persona Uno lo mencionó', null, '¿Puede revisar esto?', false],
  // lib/sgc
  [`Tarea documental asignada${S}`, '#12 · Elaborar — Limpieza de áreas', 'Limpieza de áreas', 'Tarea asignada: Elaborar', '#12', null, true],
  [`Autorización pendiente en Documentos${S}`, '#12 · Aprobar — Limpieza de áreas', 'Limpieza de áreas', 'Le toca autorizar: Aprobar', '#12', null, true],
  [`Documento devuelto a elaboración${S}`, '#12 · Revisar — falta el anexo', 'Revisar', 'Devuelto a elaboración', '#12', 'falta el anexo', true],
  [`Solicitud documental cancelada${S}`, '#12 — Limpieza de áreas', 'Limpieza de áreas', 'Solicitud documental cancelada', '#12', null, false],
  [`Nueva nota en solicitud documental${S}`, '#12 — Va adelantada', 'Solicitud #12', 'Nota nueva', null, 'Va adelantada', false],
  [`Solicitud documental avanzó${S}`, '#12 · Divulgación iniciada (4 lector(es)) — Limpieza de áreas', 'Limpieza de áreas', 'Avanzó: Divulgación iniciada (4 lector(es))', '#12', null, false],
  [`Lectura obligatoria de documento${S}`, '#12 · Lea el documento hasta el final y firme «Leído» — Limpieza de áreas', 'Limpieza de áreas', 'Le toca leer y firmar', '#12', null, true],
  [`Recordatorio: lectura obligatoria pendiente${S}`, '#12 · Tiene pendiente leer y firmar «Leído» — Limpieza de áreas', 'Limpieza de áreas', 'Tiene pendiente leer y firmar', '#12', null, true],
  [`Avance de lectura de un documento${S}`, '#12 · Leyó el 80 % — Limpieza de áreas', 'Limpieza de áreas', 'Avance de lectura', '#12', 'Leyó el 80 %', false],
  [`Una persona no entendió un documento${S}`, '#12 · uno@example.com no entendió «PR-01 V2»: el paso 3', 'PR-01 V2', 'Una persona no lo entendió', '#12', 'el paso 3', true],
  [`Revisión menor de Calidad en un documento${S}`, '#12 · Calidad hizo una revisión menor: ortografía', 'Solicitud #12', 'Calidad hizo una revisión menor', null, 'ortografía', false],
  [`Documento vigente${S}`, 'PR-01 V2 está vigente desde 2026-12-20 — Limpieza de áreas', 'Limpieza de áreas', 'Vigente desde 2026-12-20', 'PR-01 V2', null, false],
  [`Creación de documento no autorizada${S}`, '#12 · Limpieza de áreas — ya existe', 'Limpieza de áreas', 'Calidad no autorizó crearlo', '#12', 'ya existe', false],
  [`Solicitud de copia no controlada${S}`, 'uno@example.com pide una copia no controlada de PR-01 (Cliente).', 'Copia no controlada de PR-01', 'Le toca decidir', null, 'uno@example.com (Cliente)', true],
  [`Su copia no controlada fue decidida${S}`, 'Su copia no controlada de PR-01 fue AUTORIZADA hasta el 2026-12-30: auditoría', 'Copia no controlada de PR-01', 'Autorizada', null, 'hasta el 2026-12-30: auditoría', false],
  [`Su copia no controlada fue decidida${S}`, 'Su copia no controlada de PR-01 fue RECHAZADA: no aplica', 'Copia no controlada de PR-01', 'Rechazada', null, 'no aplica', false],
  [`Plantilla del generador por aprobar${S}`, 'uno@example.com propone la plantilla «Acta» v2 (FO-01).', 'Acta', 'Plantilla por aprobar', null, 'v2 (FO-01)', true],
  [`Su plantilla del generador fue decidida${S}`, 'La plantilla «Acta» v2 fue APROBADA por Calidad: completa', 'Acta', 'Plantilla aprobada', 'v2', 'por Calidad: completa', false],
  // Process log
  [`Fue designado inspector de una bitácora${S}`, 'Persona Uno abrió la bitácora N.º 5 (Crema (50 g), lote L1) y lo designó inspector. Después del cierre le corresponde su visto bueno.', 'Bitácora N.º 5 · Crema (50 g)', 'Lo designaron inspector', null, 'Lote L1', true],
  [`Fue designado jefe de producción de una bitácora${S}`, 'Persona Uno abrió la bitácora N.º 5 (Crema, lote L1) y lo designó jefe de producción.', 'Bitácora N.º 5 · Crema', 'Lo designaron jefe de producción', null, 'Lote L1', true],
  [`Bitácora pendiente de su visto bueno${S}`, 'Persona Uno cerró la bitácora N.º 5 (Crema, lote L1) (Cerró). Ábrala para dar su visto bueno como inspector.', 'Bitácora N.º 5 · Crema', 'Le toca dar el visto bueno', null, 'Lote L1', true],
  // Administration
  ['Cuenta bloqueada por intentos fallidos', 'Persona Uno: 5 intentos fallidos; bloqueada hasta las 10:30.', 'Persona Uno', 'Cuenta bloqueada', null, '5 intentos fallidos; bloqueada hasta las 10:30.', false],
  [`Alerta crítica: La memoria del servidor está al 95 %${S}`, 'Queda poca. Qué puede pasar: se cierra.', 'La memoria del servidor está al 95 %', 'Alerta crítica', null, 'Queda poca. Qué puede pasar: se cierra.', false],
  ['PRUEBAS · Tarea de Asistente requiere atención', 'Solicitud #12, Revisar contrato: el asistente no respondió a tiempo.', 'Revisar contrato', 'Tarea de Asistente requiere atención', '#12', 'El asistente no respondió a tiempo.', true],
];

describe('texts of the bell notifications', () => {
  it.each(CASES)('%s | %s', (title, body, subject, event, reference, detail, action) => {
    expect(notificationParts({ title, body })).toMatchObject({ subject, event, reference, detail, action });
  });

  it.each([
    [`Un aviso que nadie conoce${S}`, 'Texto  libre', 'Un aviso que nadie conoce', 'Texto libre'],
    // A known title with another body: nothing is guessed.
    [`Solicitud resuelta${S}`, 'Se resolvió', 'Solicitud resuelta', 'Se resolvió'],
    ['', 'Solo texto', 'Solo texto', null],
    ['Solo título', '', 'Solo título', null],
  ])('keeps the present texts when the wording is unknown: %s', (title, body, subject, detail) => {
    expect(notificationParts({ title, body })).toEqual({ subject, event: null, detail, reference: null, icon: 'general', action: false });
  });

  it('accepts missing texts', () => {
    expect(notificationParts({ title: null, body: undefined }).subject).toBeTruthy();
  });
});
