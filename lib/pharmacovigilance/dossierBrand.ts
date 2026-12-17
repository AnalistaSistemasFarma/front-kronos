import fs from 'node:fs';
import path from 'node:path';
import { DASHBOARD_THEMES, type DashboardTheme } from '../my-dashboards/themes';

/**
 * Brand assets for the pharmacovigilance dossier PDF (logo + colors per company).
 * Logos are embedded as data URLs because the PDF renderer blocks network fetches.
 */

export type DossierBrand = {
  companyLabel: string;
  primary: string;
  secondary: string;
  fontFamily: string;
  logoDataUrl: string | null;
};

/** Prefer print-friendly PNG/SVG paths under /public. */
const LOGO_BY_COMPANY: { match: RegExp; publicPath: string }[] = [
  { match: /farmal[oó]gica/i, publicPath: '/landing/empresas/farmalogica.png' },
  { match: /ryan/i, publicPath: '/landing/empresas/ryan.png' },
  { match: /one\s*latam\s*onco|\bonelatamonco\b/i, publicPath: '/landing/empresas/onelatam-onco.svg' },
  { match: /onelatam|one latam|\bolp\b/i, publicPath: '/brands/olp/olp-logo.png' },
  { match: /^\s*gss\b|group shared services/i, publicPath: '/brands/gss/logo-gss.png' },
  { match: /kelab/i, publicPath: '/landing/empresas/kelab.png' },
  { match: /abamia/i, publicPath: '/landing/empresas/abamia.png' },
  { match: /meditrack/i, publicPath: '/landing/empresas/meditrack.png' },
];

function normalizeCompany(name: string): string {
  return name.trim().toUpperCase();
}

export function themeForCompanyName(company: string): DashboardTheme {
  const wanted = normalizeCompany(company);
  for (const theme of Object.values(DASHBOARD_THEMES)) {
    if (theme.companyNames.some((n) => normalizeCompany(n) === wanted || wanted.startsWith(normalizeCompany(n)))) {
      return theme;
    }
  }
  // LABORATORIOS RYAN has a trailing space in the DB; LIKE-style fallback.
  if (/RYAN/.test(wanted)) return DASHBOARD_THEMES.ryan;
  if (/FARMALOGICA/.test(wanted)) return DASHBOARD_THEMES.farmalogica;
  if (/ONELATAM|OLP/.test(wanted)) return DASHBOARD_THEMES.olp;
  return DASHBOARD_THEMES.gss;
}

export function logoPublicPathForCompany(company: string): string | null {
  const theme = themeForCompanyName(company);
  if (theme.officeLogo) return theme.officeLogo;
  return LOGO_BY_COMPANY.find((l) => l.match.test(company))?.publicPath ?? null;
}

/**
 * Logo of the company itself, matched by its name only (never the default
 * GSS theme logo for a company without its own), or null.
 */
export function companyBrandLogoPath(company: string): string | null {
  return LOGO_BY_COMPANY.find((l) => l.match.test(company))?.publicPath ?? null;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

/** Reads a file from /public into a data URL; null when missing. */
export function loadPublicLogoDataUrl(publicPath: string | null | undefined): string | null {
  if (!publicPath || !publicPath.startsWith('/')) return null;
  const abs = path.join(process.cwd(), 'public', publicPath.replace(/^\//, ''));
  try {
    if (!fs.existsSync(abs)) return null;
    const ext = path.extname(abs).toLowerCase();
    const mime = MIME[ext];
    if (!mime) return null;
    const buf = fs.readFileSync(abs);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Full brand pack for the dossier HTML. */
export function resolveDossierBrand(company: string): DossierBrand {
  const theme = themeForCompanyName(company);
  const logoPath = logoPublicPathForCompany(company) ?? theme.officeLogo ?? theme.logo?.light ?? null;
  return {
    companyLabel: theme.label !== 'GSS' ? theme.label : company.trim() || theme.label,
    primary: theme.primary.light,
    secondary: theme.secondary.light,
    fontFamily: theme.font || "Calibri, 'Segoe UI', Arial, sans-serif",
    logoDataUrl: loadPublicLogoDataUrl(logoPath),
  };
}
