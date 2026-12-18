import {
  agentCodeInScope,
  canAuditAgents,
  canConfigureAgents,
  getAuditScope,
} from '../../../../../../lib/chat/audit-access';
import { jsonNoStore, serverError, unauthorized } from '../../../../../../lib/chat/http';
import { resolveAuditSessionUser } from '../../../../../../lib/agent-audit/step-up';
import { leerHojaDeVida } from '../../../../../../lib/agent-audit/cv-db';
import { leerHojaDeVidaCompleta } from '../../../../../../lib/agent-audit/cv-completa-db';

export const dynamic = 'force-dynamic';

/**
 * HOJA DE VIDA DE UN AGENTE (Auditoría de agentes, F2).
 *
 *   GET /api/chat/auditoria/hoja-de-vida/<code>   → sesión + permiso de auditoría.
 *
 * Propósito, dueño, usuarios asignados, inventario vigente, reglas, métricas,
 * historial, hallazgos y resúmenes semanales. NO devuelve el texto de las
 * conversaciones: solo conteos y fechas (ver lib/agent-audit/cv-db.ts).
 * `puedeConfigurar` le dice a la pantalla si muestra el botón de editar; la
 * reja real está en PUT …/perfil. Fuera de la administración, solo agentes
 * de las empresas del usuario (getAuditScope): si no, 403.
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
    // Incremento 1 (2026-10-20): credencial por huella, arranque, rotación,
    // gobierno, casos vinculados, hallazgos de Gobierno IA y calidad de respuesta.
    const completa = await leerHojaDeVidaCompleta(ficha.agente.idAgent);
    return jsonNoStore({ ...ficha, completa, puedeConfigurar: await canConfigureAgents(user.email) });
  } catch (error) {
    return serverError('GET /api/chat/auditoria/hoja-de-vida/[code]', error);
  }
}
