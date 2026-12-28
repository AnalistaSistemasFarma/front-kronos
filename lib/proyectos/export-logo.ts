import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DashboardTheme } from '../my-dashboards/themes';
import { brandDocumentLogo } from '../brand/assets';

/**
 * PNG logo of an export's brand (2026-12-10), read from /public (fixed theme catalog). Brands
 * without their own logo in the repo keep the GSS logo. Shared by the portfolio export and the
 * project schedule export.
 */
async function readLogo(officeLogo: string | null): Promise<Buffer | null> {
  const brandLogo = officeLogo === '/brands/gss/logo-gss.png' ? brandDocumentLogo('light') : null;
  if (brandLogo) return brandLogo;
  if (!officeLogo || !/^\/brands\/[a-z0-9-]+\/[a-z0-9-]+\.png$/.test(officeLogo)) return null;
  try {
    // The path comes from the fixed theme catalog and was checked by the pattern above.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return await readFile(path.join(process.cwd(), 'public', officeLogo));
  } catch {
    return null;
  }
}

export async function exportBrandLogo(theme: DashboardTheme): Promise<Buffer | null> {
  return (await readLogo(theme.officeLogo)) ?? (theme.key === 'gss' ? null : await readLogo('/brands/gss/logo-gss.png'));
}
