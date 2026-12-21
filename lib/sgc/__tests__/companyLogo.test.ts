import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { companyBrandLogoPath, companyReportLogo, publicFileDataUrl } from '../companyLogo';

const png = fs.readFileSync(path.join(process.cwd(), 'public/brands/olp/olp-logo.png'));
const pngDataUrl = `data:image/png;base64,${png.toString('base64')}`;

describe('company logo for SGC reports', () => {
  it('maps each group company to its own brand logo, never another company default', () => {
    expect(companyBrandLogoPath('ONELATAMPHARMA')).toBe('/brands/olp/olp-logo.png');
    expect(companyBrandLogoPath('FARMALOGICA S.A.')).toBe('/landing/empresas/farmalogica.png');
    expect(companyBrandLogoPath('LABORATORIOS RYAN ')).toBe('/landing/empresas/ryan.png');
    expect(companyBrandLogoPath('KELAB')).toBe('/landing/empresas/kelab.png');
    expect(companyBrandLogoPath('ABAMIA')).toBe('/landing/empresas/abamia.png');
    expect(companyBrandLogoPath('MEDITRACK')).toBe('/landing/empresas/meditrack.png');
    expect(companyBrandLogoPath('ONE LATAM ONCO')).toBe('/landing/empresas/onelatam-onco.svg');
    expect(companyBrandLogoPath('GSS')).toBe('/brands/gss/logo-gss.png');
    expect(companyBrandLogoPath('COMPANY AUDIT 127 CI')).toBeNull();
  });

  it('every mapped logo exists in /public', () => {
    for (const name of ['ONELATAMPHARMA', 'FARMALOGICA', 'RYAN', 'KELAB', 'ABAMIA', 'MEDITRACK', 'ONE LATAM ONCO', 'GSS']) {
      expect(publicFileDataUrl(companyBrandLogoPath(name))).toMatch(/^data:image\/(png|svg\+xml);base64,/);
    }
  });

  it('reads public files as data URLs; missing files, unknown types and no path give null', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sgc-logo-'));
    fs.writeFileSync(path.join(dir, 'a.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
    expect(publicFileDataUrl('/a.jpg', dir)).toBe('data:image/jpeg;base64,/9j/');
    expect(publicFileDataUrl('/missing.png', dir)).toBeNull();
    expect(publicFileDataUrl('/a.gif', dir)).toBeNull();
    expect(publicFileDataUrl(null, dir)).toBeNull();
  });

  it('the SGC logo of the company comes first; without a valid one, the brand logo; else null', () => {
    expect(companyReportLogo(` ${pngDataUrl} `, 'KELAB')).toBe(pngDataUrl);
    expect(companyReportLogo(null, 'KELAB')).toMatch(/^data:image\/png;base64,/);
    expect(companyReportLogo('data:image/png;base64,AAAA', 'ONELATAMPHARMA')).toBe(`data:image/png;base64,${png.toString('base64')}`);
    expect(companyReportLogo(undefined, 'COMPANY AUDIT 127 CI')).toBeNull();
  });
});
