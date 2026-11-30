/**
 * NEXO GSS — respuestas de error de las rutas de administración de vistas y usuarios de reportes
 * (2026-11-30). Sin detalles técnicos al cliente; el resto lo resuelve adminErrorResponse.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import { NO_STORE, adminErrorResponse } from '../api-permissions/access';
import { isUniqueViolation } from '../api-permissions/db';
import { ReportConflictError, isMissingReportTablesError } from './db';

export function reportErrorResponse(error: unknown, context: string, duplicateMessage: string): NextResponse {
  if (error instanceof ReportConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
  }
  if (isUniqueViolation(error)) {
    return NextResponse.json({ error: duplicateMessage }, { status: 409, headers: NO_STORE });
  }
  if (isMissingReportTablesError(error)) {
    console.error(`[nexo-gss] Error (${context}): faltan las tablas nexo_report_*`);
    return NextResponse.json(
      { error: 'Falta aplicar en esta base el script de vistas y reportes (2026-11-30-nexo-gss-vistas-reportes).' },
      { status: 503, headers: NO_STORE }
    );
  }
  return adminErrorResponse(error, `nexo-gss:${context}`);
}
