import { isComputerType } from './maintenance';
import { isServerType } from './server';

/**
 * «Software Asociado» of servers and computers (2026-12-23, Cristian Baldion): software of one
 * asset in the two sections of softwareBaseline.ts, which can be copied to other assets. Pure helpers.
 */

/** Asset types with the «Software Asociado» button. */
export const hasSoftwareType = (type: string | null | undefined) => isServerType(type) || isComputerType(type);

export const MAX_DUPLICATE_ITEMS = 500;
export const MAX_DUPLICATE_ASSETS = 2000;

/** Asset that can receive a copy. */
export interface SoftwareTarget {
  id: number;
  name: string;
  label: string;
  serial: string;
  user: string;
  company: string;
  /** Subtype of the asset (portable, desktop, server…), or its type when it has none. */
  category: string;
}

/** Positive unique ids, between 1 and max. Null when not valid. */
export function parseIdList(value: unknown, max: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value.map(Number))];
  if (!ids.length || ids.length > max || ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) return null;
  return ids;
}
