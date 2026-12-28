/**
 * Company brand themes ("Línea gráfica") of "Mis tableros" (2026-12-10, Nicolás Rivera, SynerLink
 * conv 6 msg 1757). A page stores one theme key (generated_page.theme); the owner may choose ONLY
 * among the companies they belong to (company_user); everyone who opens the page sees its theme.
 *
 * Sources:
 *   - GSS: the app's own look (Logo_Principal.svg) and the gss-design tokens (#1a3c6e institutional blue).
 *   - OLP: olp-design (brand guidelines 2026): blue #005ea8, violet #794ab8, gray #bfbfbf; Arial in
 *     documents; real logo (public/brands/olp).
 *   - Farmalógica, Ryan, Kelab, Abamia, Meditrack: the repo has NO official brand manual for them.
 *     They use the GSS look with the company accent of gss-design and the logo stored in
 *     company.company_logo when there is one (today only Farmalógica and Ryan). Pending: official
 *     palette, typeface and logo of each.
 *
 * Pure module (browser and server).
 */

import { brandButtonColor } from '../brand/colors';
import { instanceBrand } from '../brand/config';
import { tuneAccent } from '../theme/customPalette';

export type ThemeKey = 'gss' | 'olp' | 'farmalogica' | 'ryan' | 'kelab' | 'abamia' | 'meditrack';

export interface DashboardTheme {
  key: ThemeKey;
  label: string;
  /** dbo.company.company values (trimmed, upper case) that grant this theme. */
  companyNames: readonly string[];
  /** Brand colors (light mode / dark mode). */
  primary: { light: string; dark: string };
  secondary: { light: string; dark: string };
  /** Categorical chart palette (light / dark). */
  palette: { light: readonly string[]; dark: readonly string[] };
  /** CSS font stack; null = the app font. */
  font: string | null;
  /** Font for Office exports (PowerPoint). */
  officeFont: string;
  /** Logo in /public (light and dark backgrounds); null = use company.company_logo or the name. */
  logo: { light: string; dark: string } | null;
  /** PNG logo in /public for Office exports (PowerPoint); null = no logo on the slides. */
  officeLogo: string | null;
  /** Official brand assets are in the repo. False = GSS look with the company accent (pending). */
  official: boolean;
}

const GSS_PALETTE_LIGHT = ['#1a3c6e', '#2f5a98', '#2a8a5f', '#c2742c', '#7c4cc2', '#1f7a8c', '#8a4a6b', '#7a9bc6'] as const;
const GSS_PALETTE_DARK = ['#7a9bc6', '#9db8de', '#5cc79a', '#e8a566', '#b294e6', '#5fc1d3', '#d08fb0', '#c9d7ea'] as const;

/** The base theme of "Mis tableros" with the name and colors of the installation brand, if any. */
function installationTheme(standard: DashboardTheme): DashboardTheme {
  const brand = instanceBrand();
  const button = brandButtonColor();
  if (!brand || !button) return standard;
  const soft = tuneAccent(brand.colors.primary, '#161e33', 'dark');
  return {
    ...standard,
    label: brand.name,
    companyNames: [...new Set([brand.name.toUpperCase(), brand.organization.toUpperCase()])],
    primary: { light: button, dark: soft },
    secondary: { light: button, dark: soft },
    palette: {
      light: [button, ...standard.palette.light.slice(1)],
      dark: [soft, ...standard.palette.dark.slice(1)],
    },
    logo: { light: '/Logo_Principal.svg', dark: '/Logo_Principal_Blanco_Ancho.svg' },
  };
}

function accentTheme(key: ThemeKey, label: string, companyNames: string[], accent: string, accentDark: string): DashboardTheme {
  return {
    key,
    label,
    companyNames,
    primary: { light: accent, dark: accentDark },
    secondary: { light: '#1a3c6e', dark: '#7a9bc6' },
    palette: {
      light: [accent, ...GSS_PALETTE_LIGHT.filter((c) => c !== accent)],
      dark: [accentDark, ...GSS_PALETTE_DARK.filter((c) => c !== accentDark)],
    },
    font: null,
    officeFont: 'Calibri',
    logo: null,
    officeLogo: null,
    official: false,
  };
}

export const DASHBOARD_THEMES: Record<ThemeKey, DashboardTheme> = {
  gss: installationTheme({
    key: 'gss',
    label: 'GSS',
    companyNames: ['GSS'],
    primary: { light: '#1a3c6e', dark: '#7a9bc6' },
    secondary: { light: '#2f5a98', dark: '#9db8de' },
    palette: { light: GSS_PALETTE_LIGHT, dark: GSS_PALETTE_DARK },
    font: null,
    officeFont: 'Calibri',
    // Corporate logo (own blue background): same image in light and dark mode.
    logo: { light: '/brands/gss/logo-gss.png', dark: '/brands/gss/logo-gss.png' },
    officeLogo: '/brands/gss/logo-gss.png',
    official: true,
  }),
  olp: {
    key: 'olp',
    label: 'One Latam Pharma',
    companyNames: ['ONELATAMPHARMA', 'ONELATAMONCO'],
    primary: { light: '#005ea8', dark: '#5cc1ee' },
    secondary: { light: '#794ab8', dark: '#b9a0f3' },
    palette: {
      light: ['#005ea8', '#794ab8', '#0a9ee0', '#8b5fe0', '#004a85', '#5cc1ee', '#6a3da8', '#bfbfbf'],
      dark: ['#5cc1ee', '#b9a0f3', '#0a9ee0', '#946fef', '#d3ecf9', '#8b5fe0', '#ece3fb', '#bfbfbf'],
    },
    font: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
    officeFont: 'Arial',
    logo: { light: '/brands/olp/olp-logo.png', dark: '/brands/olp/olp-logo-white.svg' },
    officeLogo: '/brands/olp/olp-logo.png',
    official: true,
  },
  farmalogica: accentTheme('farmalogica', 'Farmalógica', ['FARMALOGICA S.A.', 'FARMALOGICA'], '#2a8a5f', '#5cc79a'),
  ryan: accentTheme('ryan', 'Laboratorios Ryan', ['LABORATORIOS RYAN'], '#7c4cc2', '#b294e6'),
  kelab: accentTheme('kelab', 'Kelab', ['KELAB'], '#8a4a6b', '#d08fb0'),
  abamia: accentTheme('abamia', 'Abamia', ['ABAMIA'], '#4a6b8a', '#9bb6cf'),
  meditrack: accentTheme('meditrack', 'Meditrack', ['MEDITRACK'], '#1f7a8c', '#5fc1d3'),
};

export const THEME_KEYS = Object.keys(DASHBOARD_THEMES) as ThemeKey[];
export const DEFAULT_THEME: ThemeKey = 'gss';

export function isThemeKey(value: unknown): value is ThemeKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DASHBOARD_THEMES, value);
}

/** Theme of a stored value (unknown or empty = GSS). */
export function themeOf(value: unknown): DashboardTheme {
  return isThemeKey(value) ? DASHBOARD_THEMES[value] : DASHBOARD_THEMES[DEFAULT_THEME];
}

function normalizeCompany(name: string): string {
  return name.trim().toUpperCase();
}

/** Themes an owner may choose: those of the companies they belong to (company_user), in catalog order. */
export function allowedThemes(ownerCompanyNames: readonly string[]): ThemeKey[] {
  const mine = new Set(ownerCompanyNames.map(normalizeCompany));
  return THEME_KEYS.filter((k) => DASHBOARD_THEMES[k].companyNames.some((c) => mine.has(normalizeCompany(c))));
}

export type ThemeCheck = { ok: true; theme: ThemeKey | null } | { ok: false; reason: string; status: 400 | 403 };

/**
 * Server-side validation of a theme chosen by the owner (app and MCP dashboard_save).
 * undefined/null = keep the current one. Unknown key = 400. A company the owner is not in = 403.
 */
export function checkTheme(value: unknown, ownerCompanyNames: readonly string[]): ThemeCheck {
  if (value === undefined || value === null || value === '') return { ok: true, theme: null };
  if (!isThemeKey(value)) return { ok: false, reason: `línea gráfica desconocida: ${String(value).slice(0, 40)}`, status: 400 };
  if (!allowedThemes(ownerCompanyNames).includes(value)) {
    return { ok: false, reason: `la persona no pertenece a la empresa de la línea gráfica ${DASHBOARD_THEMES[value].label}`, status: 403 };
  }
  return { ok: true, theme: value };
}

/** CSS custom properties of a theme for one color scheme (set on the dashboard wrapper). */
export function themeCssVars(theme: DashboardTheme, dark: boolean): Record<string, string> {
  const mode = dark ? 'dark' : 'light';
  return {
    '--dash-brand': theme.primary[mode],
    '--dash-brand-2': theme.secondary[mode],
    ...(theme.font ? { '--dash-font': theme.font } : {}),
  };
}
