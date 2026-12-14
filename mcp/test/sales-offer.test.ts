import { describe, expect, it, vi } from 'vitest';
import type { AuthScope } from '../src/auth.js';
import { scopeFromDbEntry, toolRequiresAgentCode } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { ProyectosRechazo } from '../src/proyectos/nucleo.js';
import {
  companyInScope,
  createSalesOfferDraft,
  loadSalesAppConfig,
  SALES_OFFER_DRAFT_TOOL,
  SalesOfferRejection,
  salesOfferEnabled,
} from '../src/tools/salesOffer.js';

const scope = (over: Partial<AuthScope> = {}): AuthScope => ({
  agent: 'proy-atcolp',
  role: 'agent',
  allCompanies: false,
  companyIds: [3],
  allowedTools: [SALES_OFFER_DRAFT_TOOL],
  agentCode: 'atcolp',
  ...over,
});

const args = {
  conversation_id: 11,
  message_id: 22,
  companyId: 3,
  header: { CardCode: 'C900', DocDueDate: '2026-12-20', NumAtCard: 'OC-1' },
  lines: [{ ItemCode: 'A1', Quantity: 2 }],
};

const cfg = { url: 'http://app.local/api/sales/offers/agent-draft', secret: 's'.repeat(40) };
const turn = vi.fn(async () => ({ agente: {} as never, concesion: { idUser: 'person-1' } as never }));

describe('kronos_create_sales_offer_draft', () => {
  it('is known, needs agentCode and is file-key only', () => {
    expect(KNOWN_TOOLS.has(SALES_OFFER_DRAFT_TOOL)).toBe(true);
    expect(toolRequiresAgentCode(SALES_OFFER_DRAFT_TOOL)).toBe(true);
    expect(salesOfferEnabled(scope())).toBe(true);
    expect(salesOfferEnabled(scope({ agentCode: undefined }))).toBe(false);
    expect(salesOfferEnabled(scope({ allowedTools: undefined }))).toBe(false);
    const db = scopeFromDbEntry({ id: 1, name: 'x', keyHash: 'h', allCompanies: false, companyIds: [3], allowedTools: [SALES_OFFER_DRAFT_TOOL], agentCode: 'atcolp' } as never);
    expect(db.allowedTools).toEqual([]);
  });

  it('config rejects a file key that allows it without agentCode', () => {
    const keys = JSON.stringify([{ agent: 'a', key: 'k'.repeat(32), companyIds: [3], allowedTools: [SALES_OFFER_DRAFT_TOOL] }]);
    expect(() => loadConfig({ MCP_API_KEYS: keys } as NodeJS.ProcessEnv)).toThrow(/agentCode/);
  });

  it('loads the app endpoint only with a strong secret', () => {
    expect(loadSalesAppConfig({ CHAT_MCP_APP_URL: 'http://127.0.0.1:3000/', SALES_AGENT_OFFER_SECRET: 's'.repeat(40) } as NodeJS.ProcessEnv)).toEqual({
      url: 'http://127.0.0.1:3000/api/sales/offers/agent-draft',
      secret: 's'.repeat(40),
    });
    expect(loadSalesAppConfig({ CHAT_MCP_APP_URL: 'http://x', SALES_AGENT_OFFER_SECRET: 'short' } as NodeJS.ProcessEnv)).toBeNull();
    expect(loadSalesAppConfig({ SALES_AGENT_OFFER_SECRET: 's'.repeat(40) } as NodeJS.ProcessEnv)).toBeNull();
  });

  it('checks the company scope', () => {
    expect(companyInScope(scope(), 3)).toBe(true);
    expect(companyInScope(scope(), 1)).toBe(false);
    expect(companyInScope(scope({ allCompanies: true, companyIds: [] }), 1)).toBe(true);
  });

  it('sends the person resolved from the message, never from the arguments', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true, idRequest: 7 }), { status: 201 }));
    const r = await createSalesOfferDraft(scope(), args, { resolveTurn: turn, cfg, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toEqual({ status: 201, body: { ok: true, idRequest: 7 } });
    expect(turn).toHaveBeenCalledWith(expect.objectContaining({ agentCode: 'atcolp' }), 11, 22);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(cfg.url);
    expect((init.headers as Record<string, string>)['x-sales-mcp-secret']).toBe(cfg.secret);
    expect(JSON.parse(String(init.body))).toMatchObject({ agentCode: 'atcolp', userId: 'person-1', companyId: 3, conversationId: 11, messageId: 22, validateOnly: false });
  });

  it('rejects an unproven turn, an out-of-scope company and a missing config without calling the app', async () => {
    const fetchImpl = vi.fn();
    const badTurn = vi.fn(async () => {
      throw new ProyectosRechazo('No autorizado');
    });
    await expect(createSalesOfferDraft(scope(), args, { resolveTurn: badTurn, cfg, fetchImpl })).rejects.toBeInstanceOf(SalesOfferRejection);
    await expect(createSalesOfferDraft(scope(), { ...args, companyId: 1 }, { resolveTurn: turn, cfg, fetchImpl })).rejects.toThrow(/alcance/);
    await expect(createSalesOfferDraft(scope(), args, { resolveTurn: turn, cfg: null, fetchImpl })).rejects.toThrow(/configurada/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('passes the app rejection through', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Ya existe la solicitud #3902' }), { status: 409 }));
    const r = await createSalesOfferDraft(scope(), { ...args, validate_only: true }, { resolveTurn: turn, cfg, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.status).toBe(409);
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)).validateOnly).toBe(true);
  });
});
