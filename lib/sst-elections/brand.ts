/**
 * Company identity of the public voting page: the ballot is printed on "security paper" whose
 * colors, guilloche rosette, border motif and motion come from the company that owns the election.
 * Colors reuse the company themes of lib/my-dashboards/themes.ts (official for GSS and OLP).
 *
 * Pure module (browser and server).
 */

import { DASHBOARD_THEMES, type DashboardTheme } from '@/lib/my-dashboards/themes';

export type BrandMotif = 'network' | 'hexagon' | 'cross' | 'rings' | 'grid' | 'waves' | 'route';

export type ElectionBrand = {
  key: string;
  label: string;
  /** Short mark printed in the center of the seal. */
  mark: string;
  primary: string;
  secondary: string;
  primaryDark: string;
  secondaryDark: string;
  font: string | null;
  /** Horizontal logo for a light background; null = the company name is printed instead. */
  logo: string | null;
  motif: BrandMotif;
  /** Hypotrochoid parameters of the guilloche rosette (integers, so the curve closes). */
  rosette: { R: number; r: number; d: number };
};

type Identity = { match: RegExp; key: string; mark: string; theme: DashboardTheme; logo: string | null; motif: BrandMotif; rosette: ElectionBrand['rosette'] };

const T = DASHBOARD_THEMES;

// Order matters: ONE LATAM ONCO before the generic OneLatam rule.
const IDENTITIES: Identity[] = [
  { match: /one\s*latam\s*onco|\bolp\s*onco\b/i, key: 'olp-onco', mark: 'OLP', theme: T.olp, logo: '/landing/empresas/onelatam-onco.svg', motif: 'hexagon', rosette: { R: 70, r: 18, d: 34 } },
  { match: /onelatam|one latam|\bolp\b/i, key: 'olp', mark: 'OLP', theme: T.olp, logo: '/brands/olp/olp-logo.png', motif: 'hexagon', rosette: { R: 70, r: 22, d: 30 } },
  { match: /farmal[oó]gica/i, key: 'farmalogica', mark: 'FL', theme: T.farmalogica, logo: '/landing/empresas/farmalogica.png', motif: 'cross', rosette: { R: 72, r: 27, d: 40 } },
  { match: /ryan/i, key: 'ryan', mark: 'RYAN', theme: T.ryan, logo: '/landing/empresas/ryan.png', motif: 'rings', rosette: { R: 66, r: 15, d: 26 } },
  { match: /kelab/i, key: 'kelab', mark: 'KL', theme: T.kelab, logo: '/landing/empresas/kelab.png', motif: 'grid', rosette: { R: 64, r: 25, d: 36 } },
  { match: /abamia/i, key: 'abamia', mark: 'AB', theme: T.abamia, logo: '/landing/empresas/abamia.png', motif: 'waves', rosette: { R: 68, r: 21, d: 32 } },
  { match: /meditrack/i, key: 'meditrack', mark: 'MT', theme: T.meditrack, logo: '/landing/empresas/meditrack.png', motif: 'route', rosette: { R: 70, r: 26, d: 38 } },
  { match: /unidossis/i, key: 'unidossis', mark: 'UD', theme: T.gss, logo: '/landing/empresas/unidossis.png', motif: 'cross', rosette: { R: 66, r: 19, d: 30 } },
  { match: /farma\s*dosis/i, key: 'farmadosis', mark: 'FD', theme: T.gss, logo: '/landing/empresas/farmadosis.png', motif: 'cross', rosette: { R: 68, r: 23, d: 34 } },
  { match: /bio\s*select/i, key: 'bioselect', mark: 'BS', theme: T.gss, logo: '/landing/empresas/bioselect.png', motif: 'rings', rosette: { R: 64, r: 17, d: 28 } },
  { match: /^\s*gss\b|group shared services/i, key: 'gss', mark: 'GSS', theme: T.gss, logo: '/landing/empresas/gss.png', motif: 'network', rosette: { R: 72, r: 20, d: 33 } },
];

const MOTIFS: BrandMotif[] = ['network', 'hexagon', 'cross', 'rings', 'grid', 'waves', 'route'];

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function markOf(company: string): string {
  const words = company.replace(/\b(S\.?A\.?S?|LTDA|LABORATORIOS?)\b\.?/gi, '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'SST';
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
}

/** Identity of the company that owns the election; unknown companies get a stable one from their name. */
export function electionBrand(company: string | null | undefined): ElectionBrand {
  const name = String(company ?? '').trim();
  const known = IDENTITIES.find((i) => i.match.test(name));
  if (known) {
    return {
      key: known.key,
      label: known.theme.key === 'gss' && known.key !== 'gss' ? name : known.theme.label,
      mark: known.mark,
      primary: known.theme.primary.light,
      secondary: known.theme.secondary.light,
      primaryDark: known.theme.primary.dark,
      secondaryDark: known.theme.secondary.dark,
      font: known.theme.font,
      logo: known.logo,
      motif: known.motif,
      rosette: known.rosette,
    };
  }
  const h = hash(name || 'sst');
  const gss = T.gss;
  return {
    key: 'generic',
    label: name || 'Empresa',
    mark: markOf(name),
    primary: gss.primary.light,
    secondary: gss.secondary.light,
    primaryDark: gss.primary.dark,
    secondaryDark: gss.secondary.dark,
    font: null,
    logo: null,
    motif: MOTIFS[h % MOTIFS.length],
    rosette: { R: 64 + (h % 9), r: 15 + (h % 11), d: 26 + (h % 13) },
  };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** SVG path of a hypotrochoid centered at (0,0) scaled to fit `radius`. */
export function rosettePath({ R, r, d }: ElectionBrand['rosette'], radius: number, phase = 0): string {
  const turns = r / gcd(R, r);
  const steps = Math.min(2400, Math.round(turns * 180));
  const reach = R - r + d;
  const k = radius / reach;
  let out = '';
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * turns * 2 * Math.PI;
    const x = ((R - r) * Math.cos(t + phase) + d * Math.cos(((R - r) / r) * t)) * k;
    const y = ((R - r) * Math.sin(t + phase) - d * Math.sin(((R - r) / r) * t)) * k;
    out += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return out;
}

/** Tile of the border motif as an SVG data URL (used as a repeating CSS background). */
export function motifTile(motif: BrandMotif, color: string): { url: string; size: number } {
  const c = color.replace('#', '%23');
  const s = `stroke='${c}' fill='none' stroke-width='1.2'`;
  const tiles: Record<BrandMotif, { size: number; body: string }> = {
    network: {
      size: 36,
      body: `<path ${s} d='M4 8L18 18L32 6M18 18L12 32M18 18L34 28'/><circle cx='18' cy='18' r='2.6' fill='${c}'/><circle cx='4' cy='8' r='1.6' fill='${c}'/><circle cx='32' cy='6' r='1.6' fill='${c}'/><circle cx='12' cy='32' r='1.6' fill='${c}'/>`,
    },
    hexagon: { size: 28, body: `<path ${s} d='M14 2L25 8.5V21.5L14 28L3 21.5V8.5Z'/><circle cx='14' cy='15' r='2' fill='${c}'/>` },
    cross: { size: 26, body: `<path stroke='${c}' fill='none' stroke-width='2.2' d='M13 6V20M6 13H20'/>` },
    rings: { size: 30, body: `<circle ${s} cx='15' cy='15' r='10'/><circle ${s} cx='15' cy='15' r='5'/>` },
    grid: { size: 22, body: `<path ${s} d='M0 11H22M11 0V22'/><rect x='8.5' y='8.5' width='5' height='5' fill='${c}'/>` },
    waves: { size: 40, body: `<path ${s} d='M0 12Q10 2 20 12T40 12M0 28Q10 18 20 28T40 28'/>` },
    route: { size: 34, body: `<path ${s} stroke-dasharray='4 4' d='M0 17H34'/><circle cx='17' cy='17' r='3.4' fill='${c}'/>` },
  };
  const t = tiles[motif];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${t.size}' height='${t.size}' viewBox='0 0 ${t.size} ${t.size}'>${t.body}</svg>`;
  return { url: `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'")}")`, size: t.size };
}
