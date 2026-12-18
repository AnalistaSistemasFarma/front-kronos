/**
 * Pharmacovigilance module constants. No database imports: the hub menu (client side)
 * uses them to hide the marker subprocess.
 */
export const PHARMACOVIGILANCE_MODULE_KEY = 'pharmacovigilance';

export const PHARMACOVIGILANCE_URL = '/process/request-general/pharmacovigilance';
export const PHARMACOVIGILANCE_MANAGE_URL = '/process/request-general/pharmacovigilance/manage';

/** The menu row may be stored with or without the leading slash. */
export function urlVariants(url: string): string[] {
  return [url, url.slice(1)];
}

/** Hidden marker subprocess (it grants a permission, it is not a hub card). */
export function isPharmacovigilanceMarkerSubprocess(subprocess: { subprocess_url?: string | null }): boolean {
  const url = (subprocess.subprocess_url ?? '').trim().toLowerCase().replace(/^\/?/, '/');
  return url === PHARMACOVIGILANCE_MANAGE_URL;
}
