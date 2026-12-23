import type sqlTypes from 'mssql';
import { prisma } from '../prisma';
import { sql } from '../mssqlPool';
import { getCorreoAccess } from '../correo/db';
import { correoDeps } from '../correo/runtime';
import { enviarNuevo, linkSentThread } from '../correo/service';
import { listTemplates, recordEvent } from './casesDb';
import type { VigilanceProgram } from './constants';
import { loadCompanyContact } from './contacts';
import { storedLocalToUtcIso } from './dossier';
import type { FormValue } from './fields';
import { pickAckTemplate, startFirstContact, type FirstContactResult } from './firstContact';
import { canSendFromMailbox, loadProgramMailbox, sharedMailboxAccess } from './mailbox';
import { privacyPolicyUrl } from './privacyPolicy';

/**
 * Server wiring of the first contact (see firstContact.ts). Called by the public form submit after the
 * request is created; never throws (the report is already saved).
 */
export async function runFirstContact(
  pool: sqlTypes.ConnectionPool,
  requestId: number,
  program: VigilanceProgram,
  values: FormValue[]
): Promise<FirstContactResult | null> {
  try {
    const deps = correoDeps();
    return await startFirstContact(
      { requestId, program, values },
      {
        mode: deps.cfg.modo,
        loadContext: async (id) => {
          const r = await pool.request().input('id', sql.Int, id).query<{ id_company: number; company: string; consecutive: string | null; created_at: Date }>(`
            SELECT TOP 1 rg.id_company, c.company, rg.consecutive, rg.created_at
            FROM requests_general rg INNER JOIN company c ON c.id_company = rg.id_company
            WHERE rg.id = @id
          `);
          const row = r.recordset[0];
          if (!row) return null;
          return {
            companyId: row.id_company,
            company: row.company.trim(),
            consecutive: row.consecutive,
            receivedAt: storedLocalToUtcIso(row.created_at) ?? new Date().toISOString(),
          };
        },
        contactOf: async (companyId) => {
          const c = await loadCompanyContact(pool, companyId);
          return c ? { userId: c.userId, name: c.name, email: c.email } : null;
        },
        ackTemplate: async (companyId, prog) => {
          const t = await listTemplates(pool, [companyId], false, prog);
          const picked = pickAckTemplate(t.templates, prog);
          return picked ? { id: picked.id, subject: picked.subject, body: picked.body } : null;
        },
        sharedMailbox: async (companyId, prog, contact) => {
          const box = await loadProgramMailbox(pool, companyId, prog);
          if (!box || !canSendFromMailbox(deps.cfg, box.mailbox)) return null;
          return sharedMailboxAccess(box, { idUser: contact.userId, name: contact.name });
        },
        mailAccess: (email) => getCorreoAccess(prisma, email),
        privacyPolicyUrl: (company) => privacyPolicyUrl(company, process.env.NEXTAUTH_URL),
        send: async (access, mail) => {
          // english-check-ignore: input contract of the existing Correo module (lib/correo/service.ts)
          const r = await enviarNuevo(deps, access, { para: [mail.to], cc: [], cco: [], asunto: mail.subject, texto: mail.text, adjuntos: [], ip: null, trackThread: true }); // english-check-ignore: Correo module contract
          return r.sent;
        },
        link: (access, sent, id, subject) => linkSentThread(deps, access, sent, id, subject),
        record: (event) => recordEvent(pool, event),
      }
    );
  } catch (err) {
    // Tables not installed or any other failure: the report is saved; the team writes by hand.
    console.error('Vigilance first contact failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
