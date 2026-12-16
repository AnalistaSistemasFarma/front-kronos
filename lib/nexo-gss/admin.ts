/**
 * NEXO GSS — error responses of the admin routes for report views and report users
 * (2026-11-30). No technical details go to the client; adminErrorResponse handles the rest.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import { NO_STORE, adminErrorResponse } from '../api-permissions/access';
import { isUniqueViolation } from '../api-permissions/db';
import { ReportConflictError, isMissingReportTablesError, isMissingViewPeopleTableError } from './db';

export function reportErrorResponse(error: unknown, context: string, duplicateMessage: string): NextResponse {
  if (error instanceof ReportConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
  }
  if (isUniqueViolation(error)) {
    return NextResponse.json({ error: duplicateMessage }, { status: 409, headers: NO_STORE });
  }
  if (isMissingViewPeopleTableError(error)) {
    console.error(`[nexo-gss] Error (${context}): falta nexo_report_view_person`);
    return NextResponse.json(
      { error: 'Falta aplicar en esta base el script de personas por vista (2026-12-14-nexo-report-view-people).' },
      { status: 503, headers: NO_STORE }
    );
  }
  if (isMissingReportTablesError(error)) {
    console.error(`[nexo-gss] Error (${context}): faltan las tablas nexo_report_*`);
    return NextResponse.json(
      { error: 'Falta aplicar en esta base el script de vistas y reportes (2026-11-30-nexo-gss-report-views).' },
      { status: 503, headers: NO_STORE }
    );
  }
  return adminErrorResponse(error, `nexo-gss:${context}`);
}
