import { prisma } from '../../../../lib/prisma';
import { pendingSignatures, signMaintenance, signedReportsHtml } from '../../../../lib/biomedica/clientSignature';
import { getCorreoAccess } from '../../../../lib/correo/db';
import { correoDeps } from '../../../../lib/correo/runtime';
import { enviarNuevo } from '../../../../lib/correo/service';
import { htmlToPdf } from '../../../../lib/sgc/pdf/render';
import { errorResponse, jsonNoStore, rateLimitResponse, readJson } from '../../sgc/_lib/context';
import { biomedInventoryContext } from '../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/** GET ?company=&ids=1,2 — maintenance of those equipment (last 30 days) still without the customer signature (2026-12-15). */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedInventoryContext(request, p.get('company'));
    if (c instanceof Response) return c;
    return jsonNoStore({ items: await pendingSignatures(prisma, c.access, String(p.get('ids') ?? '').split(',')) });
  } catch (error) {
    return errorResponse(error, 'biomedica:client-signature:pending');
  }
}

/**
 * POST { company, maintenanceIds, signerName, signerDocument?, signerRole?, signerEmail?, signaturePng, sendEmail? } — the customer
 * signs once for all those reports. With sendEmail, the signed PDF goes to the customer from the engineer's own mailbox
 * (Correo module); if that is not possible the signature stays and the PDF can be downloaded.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const signed = await signMaintenance(prisma, c.access, body, c.actor);
    let emailed = false;
    let emailError: string | null = null;
    if (body.sendEmail === true) {
      try {
        const report = await signedReportsHtml(prisma, c.access, signed.id);
        if (!report.signerEmail) throw new Error('Falta el correo del cliente.');
        const mailAccess = await getCorreoAccess(prisma, c.email);
        if (!mailAccess) throw new Error('Su usuario no tiene el módulo Correo: descargue el PDF y envíelo.');
        const pdf = Buffer.from(await htmlToPdf(report.html));
        // The Correo module API keeps its Spanish field names (legacy contract).
        await enviarNuevo(correoDeps(), mailAccess, {
          para: [report.signerEmail], // english-check-ignore: legacy Correo API field
          cc: [],
          cco: [],
          asunto: `Reportes de mantenimiento firmados · ${report.count} equipo(s)`,
          texto: `Buen día.\n\nAdjuntamos los ${report.count} reporte(s) de mantenimiento firmados en la visita de hoy${report.customer ? ` a ${report.customer}` : ''}.\n\nCordialmente,\n\n${c.access.companyName} · Ingeniería biomédica`,
          adjuntos: [{ nombre: `reportes-mantenimiento-${signed.id}.pdf`, tipo: 'application/pdf', bytes: pdf }], // english-check-ignore: legacy Correo API field
          ip: c.actor.ip,
        });
        emailed = true;
      } catch (e) {
        emailError = e instanceof Error ? e.message.slice(0, 300) : 'No se pudo enviar el correo.';
      }
    }
    return jsonNoStore({ ...signed, emailed, emailError });
  } catch (error) {
    return errorResponse(error, 'biomedica:client-signature');
  }
}
