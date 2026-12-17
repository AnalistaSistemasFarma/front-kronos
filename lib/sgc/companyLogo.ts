import fs from 'node:fs';
import path from 'node:path';
import { decodeLogoDataUrl } from './pdf/institutional';

/**
 * COMPANY LOGO for SGC reports (audit review acta). First the logo Quality
 * loaded for the company SGC (sgc.company_config.logo_data_url, the same as
 * the controlled documents); without it, the company brand logo that the app
 * already ships in /public. The map and loader are copied into the SGC module
 * on purpose (module isolation, as the biomedical module did): the SGC does not
 * import other modules.
 */

const BRAND_LOGOS: { match: RegExp; publicPath: string }[] = [
  { match: /farmal[oó]gica/i, publicPath: '/landing/empresas/farmalogica.png' },
  { match: /ryan/i, publicPath: '/landing/empresas/ryan.png' },
  { match: /one\s*latam\s*onco|\bonelatamonco\b/i, publicPath: '/landing/empresas/onelatam-onco.svg' },
  { match: /onelatam|one latam|\bolp\b/i, publicPath: '/brands/olp/olp-logo.png' },
  { match: /kelab/i, publicPath: '/landing/empresas/kelab.png' },
  { match: /abamia/i, publicPath: '/landing/empresas/abamia.png' },
  { match: /meditrack/i, publicPath: '/landing/empresas/meditrack.png' },
  { match: /^\s*gss\b|group shared services/i, publicPath: '/brands/gss/logo-gss.png' },
];

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };

/** Public path of the company's own brand logo (matched by its name), or null. */
export function companyBrandLogoPath(companyName: string): string | null {
  return BRAND_LOGOS.find((l) => l.match.test(companyName))?.publicPath ?? null;
}

/** Reads a file under /public as a data URL; null when missing or not an image. */
export function publicFileDataUrl(publicPath: string | null, root: string = path.join(process.cwd(), 'public')): string | null {
  if (!publicPath) return null;
  const mime = MIME[path.extname(publicPath).toLowerCase()];
  if (!mime) return null;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed paths from BRAND_LOGOS under /public.
    return `data:${mime};base64,${fs.readFileSync(path.join(root, publicPath.replace(/^\/+/, ''))).toString('base64')}`;
  } catch {
    return null;
  }
}

/** Logo of the company for an SGC report, as a data URL (the PDF renderer has no network), or null. */
export function companyReportLogo(sgcLogoDataUrl: string | null | undefined, companyName: string, root?: string): string | null {
  if (decodeLogoDataUrl(sgcLogoDataUrl)) return (sgcLogoDataUrl as string).trim();
  return publicFileDataUrl(companyBrandLogoPath(companyName), root);
}
