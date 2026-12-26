import type { BrandImageKey } from './config';

/**
 * Public files that show the standard logo, and the brand image that replaces
 * each one. middleware.ts sends these paths to app/api/instance-brand only when
 * INSTANCE_BRAND_DIR is set. PURE: the middleware runs without a file system.
 */
export const BRAND_IMAGE_PATHS: Readonly<Record<string, BrandImageKey>> = {
  '/Logo_Principal.svg': 'logoLight',
  '/Logo_Principal_Oscuro.svg': 'logoLight',
  '/Logo_Principal_Blanco.svg': 'logoDark',
  '/Logo_Principal_Blanco_Ancho.svg': 'logoDark',
  '/logo.svg': 'logoLight',
  '/logo.png': 'documentLogo',
  '/email/logo-synerlink.png': 'documentLogo',
  '/email/logo-synerlink-blanco.png': 'documentLogoDark',
  '/portal-th/logo-gss.png': 'documentLogoDark',
  '/brands/gss/logo-gss.png': 'documentLogo',
  '/favicon.ico': 'favicon',
  '/iconocel.png': 'icon',
  '/icons/icon-192.png': 'icon192',
  '/icons/icon-512.png': 'icon',
  '/icons/icon-maskable-512.png': 'iconMaskable',
  '/icons/apple-touch-icon.png': 'appleTouchIcon',
  '/icons/badge-96.png': 'badge',
};

/** Files built from a template of the repository. */
export const BRAND_TEXT_PATHS: ReadonlySet<string> = new Set(['/sw.js', '/offline.html', '/manifest.webmanifest']);

export function isBrandPath(pathname: string): boolean {
  return Object.hasOwn(BRAND_IMAGE_PATHS, pathname) || BRAND_TEXT_PATHS.has(pathname);
}

/** middleware.ts sets this header on the request when the installation has a brand. From outside it only gives the same public file. */
export const BRAND_HEADER = 'x-instance-brand';

/** Rules of next.config.ts. */
export function brandRewrites() {
  return [...Object.keys(BRAND_IMAGE_PATHS), ...BRAND_TEXT_PATHS].map((source) => ({
    source,
    has: [{ type: 'header' as const, key: BRAND_HEADER, value: '1' }],
    destination: `/api/instance-brand?asset=${source}`,
  }));
}
