import { describe, expect, it } from 'vitest';
import {
  loadPublicLogoDataUrl,
  logoPublicPathForCompany,
  resolveDossierBrand,
  themeForCompanyName,
} from '../dossierBrand';

describe('dossierBrand', () => {
  it('picks OLP / Ryan / Farmalogica themes from company names', () => {
    expect(themeForCompanyName('ONELATAMPHARMA').key).toBe('olp');
    expect(themeForCompanyName('LABORATORIOS RYAN ').key).toBe('ryan');
    expect(themeForCompanyName('FARMALOGICA S.A.').key).toBe('farmalogica');
  });

  it('resolves a printable logo path and embeds it as a data URL', () => {
    expect(logoPublicPathForCompany('ONELATAMPHARMA')).toBe('/brands/olp/olp-logo.png');
    expect(logoPublicPathForCompany('FARMALOGICA S.A.')).toBe('/landing/empresas/farmalogica.png');
    expect(logoPublicPathForCompany('LABORATORIOS RYAN')).toBe('/landing/empresas/ryan.png');

    const brand = resolveDossierBrand('ONELATAMPHARMA');
    expect(brand.companyLabel).toBe('One Latam Pharma');
    expect(brand.primary).toBe('#005ea8');
    expect(brand.logoDataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('returns null for an unknown public path', () => {
    expect(loadPublicLogoDataUrl('/landing/empresas/no-existe.png')).toBeNull();
    expect(loadPublicLogoDataUrl('https://evil.example/x.png')).toBeNull();
  });
});
