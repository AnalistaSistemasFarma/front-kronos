/**
 * Vigilance module constants (pharmacovigilance and technovigilance). No database imports:
 * the hub menu (client side) uses them to hide the marker subprocesses.
 *
 * Both programs share the same case logic (statuses, history, e-mails, dossier); each one has
 * its own category marker (category_request.module_key), menu card and permissions, so the
 * pharmacovigilance team and the technovigilance team work on separate inboxes.
 */
export const PHARMACOVIGILANCE_MODULE_KEY = 'pharmacovigilance';
export const TECHNOVIGILANCE_MODULE_KEY = 'technovigilance';

export type VigilanceProgram = typeof PHARMACOVIGILANCE_MODULE_KEY | typeof TECHNOVIGILANCE_MODULE_KEY;

export type VigilanceProgramConfig = {
  key: VigilanceProgram;
  /** UI copy. */
  label: string;
  moduleTitle: string;
  reportNoun: string;
  url: string;
  manageUrl: string;
};

export const VIGILANCE_PROGRAMS: Record<VigilanceProgram, VigilanceProgramConfig> = {
  pharmacovigilance: {
    key: PHARMACOVIGILANCE_MODULE_KEY,
    label: 'Farmacovigilancia',
    moduleTitle: 'Solicitudes Farmacovigilancia',
    reportNoun: 'Reporte de evento adverso',
    url: '/process/request-general/pharmacovigilance',
    manageUrl: '/process/request-general/pharmacovigilance/manage',
  },
  technovigilance: {
    key: TECHNOVIGILANCE_MODULE_KEY,
    label: 'Tecnovigilancia',
    moduleTitle: 'Solicitudes Tecnovigilancia',
    reportNoun: 'Reporte de evento o incidente con dispositivo médico',
    url: '/process/request-general/technovigilance',
    manageUrl: '/process/request-general/technovigilance/manage',
  },
};

export const VIGILANCE_MODULE_KEYS: VigilanceProgram[] = [PHARMACOVIGILANCE_MODULE_KEY, TECHNOVIGILANCE_MODULE_KEY];

export function isVigilanceModuleKey(value: unknown): value is VigilanceProgram {
  return typeof value === 'string' && (VIGILANCE_MODULE_KEYS as string[]).includes(value);
}

/** Program from a query parameter; anything unknown is pharmacovigilance (historic default). */
export function programFromParam(value: string | null | undefined): VigilanceProgram {
  return isVigilanceModuleKey(value) ? value : PHARMACOVIGILANCE_MODULE_KEY;
}

export const PHARMACOVIGILANCE_URL = VIGILANCE_PROGRAMS.pharmacovigilance.url;
export const PHARMACOVIGILANCE_MANAGE_URL = VIGILANCE_PROGRAMS.pharmacovigilance.manageUrl;

/** The menu row may be stored with or without the leading slash. */
export function urlVariants(url: string): string[] {
  return [url, url.slice(1)];
}

/** Hidden marker subprocesses (they grant a permission, they are not hub cards). */
export function isPharmacovigilanceMarkerSubprocess(subprocess: { subprocess_url?: string | null }): boolean {
  const url = (subprocess.subprocess_url ?? '').trim().toLowerCase().replace(/^\/?/, '/');
  return VIGILANCE_MODULE_KEYS.some((k) => url === VIGILANCE_PROGRAMS[k].manageUrl);
}
