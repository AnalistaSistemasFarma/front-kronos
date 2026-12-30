import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import { mailCapabilities, type CorreoConfig } from '../correo/config'; // english-check-ignore: existing Correo module export
import type { AccesoCorreo } from '../correo/db';
import { isEmailAddress } from './cases';
import { isMissingObject } from './casesDb';
import { VIGILANCE_PROGRAMS, isVigilanceModuleKey, type VigilanceProgram } from './constants';

/**
 * SHARED MAILBOX of a vigilance program (2026-12-22). Each company can give one Microsoft 365 shared
 * mailbox per program (for example farmacovigilancia@… and tecnovigilancia@…). When it is configured,
 * every case e-mail (the automatic acknowledgement and the ones written from the case) leaves from it and
 * the reporter's replies are read from it, so the whole team works on the same conversation and nobody
 * needs the e-mail in a personal mailbox. Without it, the previous behaviour stays (personal mailbox of
 * the company contact / of the person who writes).
 * The address only comes from the table `pharmacovigilance_program_mailbox`, written by TI with SQL:
 * never from the browser.
 */

type Pool = sqlTypes.ConnectionPool;

export type ProgramMailbox = { companyId: number; company: string; program: VigilanceProgram; mailbox: string };

export function normalizeMailbox(value: unknown): string | null {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return isEmailAddress(v) ? v : null;
}

/** Shared mailbox of the program for the company, or null (not configured or table not installed). */
export async function loadProgramMailbox(pool: Pool, companyId: number, program: VigilanceProgram): Promise<ProgramMailbox | null> {
  if (!Number.isInteger(companyId) || companyId <= 0) return null;
  try {
    const r = await pool
      .request()
      .input('company', sql.Int, companyId)
      .input('module', sql.NVarChar(40), program)
      .query<{ mailbox: string; company: string }>(`
        SELECT TOP 1 pm.mailbox, c.company
        FROM pharmacovigilance_program_mailbox pm
        INNER JOIN company c ON c.id_company = pm.id_company
        WHERE pm.id_company = @company AND pm.module_key = @module
      `);
    const row = r.recordset[0];
    const mailbox = normalizeMailbox(row?.mailbox);
    return row && mailbox ? { companyId, company: String(row.company || '').trim(), program, mailbox } : null;
  } catch (err) {
    if (isMissingObject(err)) return null;
    throw err;
  }
}

/** The configured program mailbox with this address (used to read the replies of its threads), or null. */
export async function findProgramMailbox(pool: Pool, mailbox: string): Promise<ProgramMailbox | null> {
  const address = normalizeMailbox(mailbox);
  if (!address) return null;
  try {
    const r = await pool
      .request()
      .input('mailbox', sql.NVarChar(320), address)
      .query<{ id_company: number; company: string; module_key: string; mailbox: string }>(`
        SELECT TOP 1 pm.id_company, c.company, pm.module_key, pm.mailbox
        FROM pharmacovigilance_program_mailbox pm
        INNER JOIN company c ON c.id_company = pm.id_company
        WHERE LOWER(LTRIM(RTRIM(pm.mailbox))) = @mailbox
      `);
    const row = r.recordset[0];
    if (!row || !isVigilanceModuleKey(row.module_key)) return null;
    return { companyId: row.id_company, company: String(row.company || '').trim(), program: row.module_key, mailbox: address };
  } catch (err) {
    if (isMissingObject(err)) return null;
    throw err;
  }
}

/**
 * Whether SynerLink may send FROM the shared mailbox: Correo send must be on globally and in the mailbox's
 * tenant (CORREO_<K>_ENVIO; OLP runs read-only until its Graph app gets Mail.Send). When it cannot, the
 * mailbox is ignored for sending and e-mails keep leaving from the personal mailbox, so configuring the
 * mailbox before the permission exists never stops the acknowledgements.
 */
export function canSendFromMailbox(cfg: CorreoConfig, mailbox: string): boolean {
  return mailCapabilities(cfg, mailbox).envio;
}

/**
 * Correo access that acts ON the shared mailbox (Microsoft Graph application permission). `idUser` is the
 * SynerLink person who acts (or the company contact for the automatic acknowledgement): it goes to the
 * Correo audit and to the thread link, so every action keeps its author.
 */
export function sharedMailboxAccess(box: ProgramMailbox, actor: { idUser: string; name: string }): AccesoCorreo {
  const company = { idCompany: box.companyId, companyName: box.company };
  return {
    idUser: actor.idUser,
    nombre: actor.name || `${VIGILANCE_PROGRAMS[box.program].label} · ${box.company}`,
    email: box.mailbox,
    empresas: [company],
    empresasSolicitud: [company], // english-check-ignore: existing AccesoCorreo field
  };
}
