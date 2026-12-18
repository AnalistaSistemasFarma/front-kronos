import { NextResponse } from 'next/server';
import {
  agentCodeInScope,
  canAuditAgents,
  getAuditScope,
} from '../../../../../../../lib/chat/audit-access';
import { jsonNoStore, NO_STORE, serverError, unauthorized } from '../../../../../../../lib/chat/http';
import { resolveAuditSessionUser } from '../../../../../../../lib/agent-audit/step-up';
import { leerHojaDeVida } from '../../../../../../../lib/agent-audit/cv-db';
import { leerHojaDeVidaCompleta } from '../../../../../../../lib/agent-audit/cv-completa-db';
import { htmlHojaDeVida, logoGssDataUri } from '../../../../../../../lib/agent-audit/cv-pdf';
import { diaColombia } from '../../../../../../../lib/agent-audit/cv';
import { htmlToPdf } from '../../../../../../../lib/sgc/pdf/render';
import { SgcError } from '../../../../../../../lib/sgc/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * HOJA DE VIDA EN PDF (marca GSS), para entregar a Gobierno de IA.
 *
 *   GET /api/chat/auditoria/hoja-de-vida/<code>/pdf   → sesión + permiso de auditoría.
 *
 * Usa el mismo Chrome headless del SGC (puppeteer, ya instalado: sin
 * dependencias nuevas), con JavaScript apagado y sin red. El HTML se arma en
 * el servidor escapando todo el texto (lib/agent-audit/cv-pdf.ts). Mismo
 * alcance por empresa que la hoja de vida en pantalla.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const user = await resolveAuditSessionUser();
    if (!user) return unauthorized();
    if (!(await canAuditAgents(user.email))) {
      return jsonNoStore(
        { error: 'La auditoría de agentes está reservada a la administración.' },
        { status: 403 }
      );
    }
    const { code } = await params;
    const codigo = decodeURIComponent(code).toLowerCase();
    if (!(await agentCodeInScope(await getAuditScope(user.email), codigo))) {
      return jsonNoStore(
        { error: 'Ese agente está fuera de las empresas que usted puede auditar.' },
        { status: 403 }
      );
    }
    const ficha = await leerHojaDeVida(codigo);
    if (!ficha) return jsonNoStore({ error: 'No existe ese agente.' }, { status: 404 });

    const html = htmlHojaDeVida(ficha, {
      generadoPor: user.email,
      generadoEl: new Date(),
      logo: await logoGssDataUri(),
      completa: await leerHojaDeVidaCompleta(ficha.agente.idAgent),
    });
    let pdf: Uint8Array;
    try {
      pdf = await htmlToPdf(html);
    } catch (err) {
      if (err instanceof SgcError) return jsonNoStore({ error: err.message }, { status: 503 });
      throw err;
    }
    const nombre = `hoja-de-vida-${ficha.agente.code}-${diaColombia(new Date())}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${nombre}"`,
      },
    });
  } catch (error) {
    return serverError('GET /api/chat/auditoria/hoja-de-vida/[code]/pdf', error);
  }
}
