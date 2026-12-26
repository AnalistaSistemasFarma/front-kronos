import 'server-only';
import { COMPANIES } from './engine';

const CODE = /^[A-Z][A-Z0-9_]{1,19}$/;

/**
 * Companies of this installation for the permissions of the agents. AGENT_COMPANIES has their codes, separated by commas;
 * an underscore stands for a space of the name in the table of companies. Without the variable, the list of the catalog.
 */
export function instanceCompanies(value = process.env.AGENT_COMPANIES): string[] {
  const codes = [...new Set((value ?? '').split(',').map((c) => c.trim()).filter((c) => CODE.test(c)))];
  return codes.length ? codes : COMPANIES;
}
