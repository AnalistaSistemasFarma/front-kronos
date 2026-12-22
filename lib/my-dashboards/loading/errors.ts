/**
 * Backend error -> what the person reads in the block, and how far the problem reaches.
 * Technical detail only goes to the server log.
 */
import { SapError } from '../../sap/serviceLayer';
import { SapLoginError } from '../db';
import { SourceUserError } from '../types';
import { SliceLoadError } from './slice-loader';
import type { SliceRef } from './slices';

const NETWORK = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE/;

export function describeLoadError(error: unknown, ref: SliceRef): SliceLoadError {
  if (error instanceof SourceUserError) return new SliceLoadError(error.message.replace(/\.$/, ''));
  const cause = error instanceof SapLoginError ? error.original : error;
  const text = cause instanceof Error ? cause.message : String(cause);
  const code = String((cause as { code?: unknown } | null)?.code ?? '');
  console.error(`[my-dashboards] ${ref.sourceKey} company ${ref.company.id}:`, code, text.slice(0, 200));
  if (NETWORK.test(code) || NETWORK.test(text)) return new SliceLoadError('no hay conexión con el servidor de SAP', 'lane');
  if (cause instanceof SapError && cause.status === 504) return new SliceLoadError('SAP no respondió a tiempo', error instanceof SapLoginError ? 'lane' : 'company');
  if (error instanceof SapLoginError) return new SliceLoadError('SAP no aceptó la conexión', 'company');
  return new SliceLoadError('SAP no pudo entregar los datos');
}
