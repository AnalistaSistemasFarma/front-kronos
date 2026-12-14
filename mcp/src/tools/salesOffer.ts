/**
 * kronos_create_sales_offer_draft (WRITE, narrow) — 2026-12-14.
 *
 * Approved by Nicolás Rivera (SynerLink prod conv 1, msgs 53082–53105): the ATC - OLP assistant must
 * load sales offers in SynerLink, in bulk, as DRAFTS owned by the person who asks, exactly like
 * «Guardar en borrador» of the sales form. The person reviews and sends them; the business rules run then.
 *
 * The MCP does not hold SAP credentials nor duplicate the sales rules: it resolves WHO asks from the
 * chat message being answered (conversation_id + message_id, never from text the model types; same
 * rule as the projects "turn" reads) and hands the offer to the app endpoint
 * POST /api/sales/offers/agent-draft (shared secret SALES_AGENT_OFFER_SECRET). The app checks the
 * person again (message, assistant assigned in the company, «Ventas · Gestionar ofertas»), rejects a
 * duplicate customer reference, validates customer and lines against SAP and only then creates the
 * Quotation + order Draft, the open «Oferta de venta» request and the sales_offer_draft row.
 *
 * Enabled per key ONLY: registered when the key's allowedTools lists it explicitly and the key has
 * agentCode. The company must be inside the key's scope.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import type { AuthScope } from '../auth.js';
import { ProyectosRechazo } from '../proyectos/nucleo.js';
import { resolverTurnoProyectos } from '../proyectos/turno.js';

export const SALES_OFFER_DRAFT_TOOL = 'kronos_create_sales_offer_draft';
export const SALES_OFFER_TOOLS = [SALES_OFFER_DRAFT_TOOL] as const;
export const MAX_OFFER_LINES = 200;

export class SalesOfferRejection extends Error {}

export function salesOfferEnabled(scope: AuthScope): boolean {
  return Boolean(scope.agentCode) && Array.isArray(scope.allowedTools) && scope.allowedTools.includes(SALES_OFFER_DRAFT_TOOL);
}

/** The company must be in the key's scope (keys with every company accept any). */
export function companyInScope(scope: AuthScope, companyId: number): boolean {
  return Boolean(scope.allCompanies) || (scope.companyIds ?? []).includes(companyId);
}

export interface SalesAppConfig {
  url: string;
  secret: string;
}

/** App endpoint + shared secret. Missing or weak config = the tool answers that it is not available. */
export function loadSalesAppConfig(env: NodeJS.ProcessEnv = process.env): SalesAppConfig | null {
  const base = (env.SALES_MCP_APP_URL ?? env.CHAT_MCP_APP_URL ?? '').trim().replace(/\/+$/, '');
  const secret = (env.SALES_AGENT_OFFER_SECRET ?? '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(base) || secret.length < 32) return null;
  return { url: `${base}/api/sales/offers/agent-draft`, secret };
}

const lineSchema = z.object({
  ItemCode: z.string().trim().min(1).max(50).describe('Código del artículo en SAP.'),
  Quantity: z.number().positive().describe('Cantidad.'),
  UnitPrice: z.number().min(0).optional().describe('Precio de venta unitario. Sin él se usa el precio de lista de SAP.'),
  WarehouseCode: z.string().trim().max(8).optional().describe('Bodega. Sin ella, la bodega por defecto del artículo.'),
  ItemDescription: z.string().trim().max(200).optional().describe('Descripción (solo si la empresa la deja editar).'),
});

export const salesOfferArgs = {
  conversation_id: z.number().int().positive().describe('conversation_id EXACTO del mensaje de la persona que confirmó (cabecera del canal de SynerLink).'),
  message_id: z.number().int().positive().describe('message_id EXACTO de ese mensaje. La oferta queda a nombre de su autor.'),
  companyId: z.number().int().positive().describe('id_company de la empresa (OLP = 3).'),
  header: z.object({
    CardCode: z.string().trim().min(1).max(50).describe('Código del cliente en SAP.'),
    DocDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Fecha de entrega AAAA-MM-DD (hoy o posterior).'),
    NumAtCard: z.string().trim().max(100).optional().describe('Orden de compra o referencia del cliente (obligatoria en OLP).'),
    ShipToCode: z.string().trim().max(50).optional().describe('Punto de entrega (AddressName de BPAddresses). Sin él, el por defecto del cliente.'),
    PayToCode: z.string().trim().max(50).optional(),
    Comments: z.string().max(254).optional().describe('Comentarios para el cliente.'),
    U_SEND_InterComments: z.string().max(254).optional().describe('Comentarios internos.'),
    PickRemark: z.string().max(254).optional().describe('Observaciones de empaque.'),
  }),
  lines: z.array(lineSchema).min(1).max(MAX_OFFER_LINES),
  validate_only: z.boolean().optional().describe('true = solo valida todo (persona, permisos, duplicados, cliente y líneas en SAP) sin crear nada.'),
};

type Args = z.infer<z.ZodObject<typeof salesOfferArgs>>;

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
}

/** Resolves the person from the message, checks the scope and calls the app. Throws SalesOfferRejection. */
export async function createSalesOfferDraft(
  scope: AuthScope,
  args: Args,
  deps: {
    resolveTurn?: typeof resolverTurnoProyectos;
    cfg?: SalesAppConfig | null;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const cfg = deps.cfg === undefined ? loadSalesAppConfig() : deps.cfg;
  if (!cfg) throw new SalesOfferRejection('la creación de ofertas no está configurada en este servidor');
  if (!companyInScope(scope, args.companyId)) throw new SalesOfferRejection('empresa fuera del alcance de la llave');
  let person: { idUser: string };
  try {
    const turn = await (deps.resolveTurn ?? resolverTurnoProyectos)(scope, args.conversation_id, args.message_id);
    person = { idUser: turn.concesion.idUser };
  } catch (err) {
    if (err instanceof ProyectosRechazo) throw new SalesOfferRejection(err.message);
    throw err;
  }
  const resp = await (deps.fetchImpl ?? fetch)(cfg.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sales-mcp-secret': cfg.secret },
    body: JSON.stringify({
      agentCode: String(scope.agentCode).toLowerCase(),
      companyId: args.companyId,
      conversationId: args.conversation_id,
      messageId: args.message_id,
      userId: person.idUser,
      header: args.header,
      lines: args.lines,
      validateOnly: args.validate_only === true,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await resp.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { error: text.slice(0, 500) };
  }
  return { status: resp.status, body };
}

export function registerSalesOfferTool(server: McpServer, ctx: Ctx): void {
  if (!salesOfferEnabled(ctx.scope)) return;
  server.tool(
    SALES_OFFER_DRAFT_TOOL,
    'ESCRITURA acotada. Crea una OFERTA DE VENTA EN BORRADOR en SynerLink a nombre de la persona que le escribe, por el mismo camino que «Guardar en borrador» de la pantalla de Ventas: cotización y borrador de pedido en SAP, solicitud abierta del proceso Oferta de venta y registro en Mis ofertas en borrador. NO envía al flujo: la persona revisa y envía. La persona se deduce del mensaje (conversation_id + message_id), nunca de un correo o nombre del texto. El servidor valida que la persona tenga asignado este asistente y el permiso Ventas · Gestionar ofertas en la empresa, rechaza una OC del cliente ya usada, y valida cliente, punto de entrega, artículos, bodegas y precio de lista contra SAP; si algo falla no escribe nada. Úsela solo después de mostrar el resumen y recibir un sí explícito; una llamada por pedido. Con validate_only=true solo valida.',
    salesOfferArgs,
    async (args) => {
      const base = {
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: SALES_OFFER_DRAFT_TOOL,
        params: {
          conversation_id: args.conversation_id,
          message_id: args.message_id,
          companyId: args.companyId,
          cardCode: args.header.CardCode,
          numAtCard: args.header.NumAtCard ?? null,
          lines: args.lines.length,
          validate_only: args.validate_only === true,
        },
      };
      try {
        const r = await createSalesOfferDraft(ctx.scope, args);
        const ok = r.status >= 200 && r.status < 300;
        await ctx.audit.log({ ...base, outcome: ok ? 'ok' : r.status === 401 || r.status === 403 ? 'denied' : 'error', rows: ok ? 1 : 0, ...(ok ? {} : { error: String(r.body.error ?? r.status) }) });
        return {
          ...(ok ? {} : { isError: true }),
          content: [{ type: 'text' as const, text: JSON.stringify(ok ? r.body : { rechazado: true, http: r.status, ...r.body }, null, 2) }],
        };
      } catch (err) {
        const rejected = err instanceof SalesOfferRejection;
        await ctx.audit.log({ ...base, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
        return {
          isError: true,
          content: [{ type: 'text' as const, text: rejected ? `Rechazado: ${(err as Error).message}` : `Error: no se pudo crear la oferta (${(err as Error).message})` }],
        };
      }
    }
  );
}
