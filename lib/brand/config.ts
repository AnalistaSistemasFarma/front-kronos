/**
 * INSTALLATION BRAND (2026-12-25).
 *
 * The same code can run in another company as a separate installation. That
 * installation sets INSTANCE_BRAND_DIR to a folder OUTSIDE the repository with
 * a brand.json and its images (docs/instance-brand.md). It is read when the
 * server starts, never at build time.
 *
 * Without INSTANCE_BRAND_DIR nothing changes: every helper returns the text or
 * value it received.
 *
 * This module runs in the browser and on the server. On the server it reads the
 * folder; in the browser it reads the global that BrandScript writes in <head>
 * before any other script. The name is limited to a safe set of characters, so
 * it can be placed in HTML, SQL literals and file names without escaping.
 */

export const DEFAULT_BRAND_NAME = 'SynerLink';
export const BRAND_DIR_VARIABLE = 'INSTANCE_BRAND_DIR';
export const BRAND_GLOBAL = '__INSTANCE_BRAND__';
export const MAX_BRAND_FILE_BYTES = 64 * 1024;

/** Part of the brand that the browser receives. Nothing here is private. */
export interface InstanceBrand {
  /** Replaces the product name on screen, in e-mails and in documents. */
  name: string;
  /** Name under the installed app icon. */
  shortName: string;
  /** Small line under the logo. Empty: no line. */
  productLine: string;
  /** Replaces the name of the organization in footers and documents. */
  organization: string;
  description: string;
  colors: { primary: string; secondary: string | null };
}

export type BrandImageKey =
  | 'logoLight'
  | 'logoDark'
  | 'documentLogo'
  | 'documentLogoDark'
  | 'icon'
  | 'icon192'
  | 'iconMaskable'
  | 'appleTouchIcon'
  | 'favicon'
  | 'badge';

export const BRAND_IMAGE_KEYS: readonly BrandImageKey[] = [
  'logoLight',
  'logoDark',
  'documentLogo',
  'documentLogoDark',
  'icon',
  'icon192',
  'iconMaskable',
  'appleTouchIcon',
  'favicon',
  'badge',
];

export interface LoadedBrand {
  dir: string;
  brand: InstanceBrand;
  /** File names as written in brand.json; lib/brand/assets.ts checks each one. */
  images: Partial<Record<BrandImageKey, string>>;
}

const SAFE_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} .,_-]*$/u;
const HEX = /^#[0-9a-f]{6}$/i;

function safeText(value: unknown, max: number, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (text.length > max || !SAFE_TEXT.test(text)) {
    throw new Error(`"${field}" allows up to ${max} letters, digits, spaces and . , _ -`);
  }
  return text;
}

function safeColor(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !HEX.test(value)) throw new Error(`"${field}" must be a #rrggbb color`);
  return value.toLowerCase();
}

/** Validates the content of brand.json. Throws with a clear reason. PURE. */
export function parseBrand(raw: unknown): Omit<LoadedBrand, 'dir'> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('brand.json must be an object');
  const data = raw as Record<string, unknown>;
  const colors = (data.colors && typeof data.colors === 'object' ? data.colors : {}) as Record<string, unknown>;
  const listed = (data.images && typeof data.images === 'object' ? data.images : {}) as Record<string, unknown>;

  const name = safeText(data.name, 40, 'name');
  if (!name) throw new Error('"name" is required');
  const primary = safeColor(colors.primary, 'colors.primary');
  if (!primary) throw new Error('"colors.primary" is required');

  const images: LoadedBrand['images'] = {};
  for (const key of BRAND_IMAGE_KEYS) {
    const file = listed[key];
    if (typeof file === 'string' && file) images[key] = file;
  }
  return {
    brand: {
      name,
      shortName: safeText(data.shortName, 24, 'shortName') || name,
      productLine: safeText(data.productLine, 40, 'productLine'),
      organization: safeText(data.organization, 80, 'organization') || name,
      description: safeText(data.description, 160, 'description'),
      colors: { primary, secondary: safeColor(colors.secondary, 'colors.secondary') },
    },
    images,
  };
}

type FileSystem = typeof import('node:fs');
type PathModule = typeof import('node:path');

/** Node module without an import: this file is also part of the browser bundle. */
export function nodeModule<T>(name: string): T | null {
  const runtime = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  return typeof runtime?.getBuiltinModule === 'function' ? ((runtime.getBuiltinModule(name) as T) ?? null) : null;
}

let cache: { dir: string; value: LoadedBrand | null } | null = null;

/** Server only: the configured brand, or null. Read once per process. */
export function loadedBrand(): LoadedBrand | null {
  if (typeof window !== 'undefined') return null;
  const dir = (process.env.INSTANCE_BRAND_DIR ?? '').trim();
  if (!dir) return null;
  if (cache?.dir === dir) return cache.value;
  const fs = nodeModule<FileSystem>('node:fs');
  const path = nodeModule<PathModule>('node:path');
  if (!fs || !path) return null; // Edge runtime: no file system.
  let value: LoadedBrand | null = null;
  try {
    if (!path.isAbsolute(dir)) throw new Error('the folder must be an absolute path');
    const file = path.join(dir, 'brand.json');
    // Folder set by the administrator of the server, with a fixed file name.
    if (fs.statSync(file).size > MAX_BRAND_FILE_BYTES) throw new Error('brand.json is too large');
    value = { dir, ...parseBrand(JSON.parse(fs.readFileSync(file, 'utf8'))) };
  } catch (error) {
    console.error(`[instance-brand] ${BRAND_DIR_VARIABLE} ignored: ${error instanceof Error ? error.message : 'unreadable'}`);
  }
  cache = { dir, value };
  return value;
}

/** Tests only. */
export function resetBrandCache(): void {
  cache = null;
}

/** The brand of this installation, or null in the standard one. */
export function instanceBrand(): InstanceBrand | null {
  if (typeof window !== 'undefined') {
    return (window as unknown as Record<string, InstanceBrand | undefined>)[BRAND_GLOBAL] ?? null;
  }
  return loadedBrand()?.brand ?? null;
}

export function brandName(): string {
  return instanceBrand()?.name ?? DEFAULT_BRAND_NAME;
}

export function brandOrganization(standard: string): string {
  return instanceBrand()?.organization ?? standard;
}

const ORGANIZATION_NAMES = /\b(?:Group Shared Services(?: Latinoamérica| LATAM)?|Grupo Shared Services LATAM|GSS LATAM)(?![\p{L}\p{N}])/giu;

/** A visible text with the names of this installation. Same text without a brand. */
export function brandText(text: string): string {
  const brand = instanceBrand();
  if (!brand) return text;
  return text
    .replace(ORGANIZATION_NAMES, () => brand.organization)
    .replace(/\bGSS Firma\b/g, () => `${brand.name} Firma`)
    .replace(/\bSynerLink\b/g, () => brand.name);
}
