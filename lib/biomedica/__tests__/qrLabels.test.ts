import { describe, expect, it } from 'vitest';
import { equipmentUrl, qrLabelsHtml, qrSvg } from '../qrLabels';

const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const db = { biomedEquipo: { findMany: async () => [{ id_biomed_equipo: 7, serie: 'SK<1>', equipo: 'BOMBA', modelo: 'VP5' }] } }; // english-check-ignore: legacy Prisma model

describe('Biomedical QR labels (2026-12-15)', () => {
  it('each QR opens the equipment page of its company', async () => {
    expect(equipmentUrl('https://synerlink/', 3, 7)).toBe('https://synerlink/process/sgc-documental/biomedica/equipo/7?company=3');
    expect(qrSvg('https://synerlink/x', 30)).toMatch(/^<svg[^>]+width="30mm"/);
    const html = await qrLabelsHtml(db as never, access, [7], 'https://synerlink');
    expect(html).toContain('SK&lt;1&gt;');
    expect(html.match(/class="label"/g)).toHaveLength(1);
    await expect(qrLabelsHtml(db as never, access, [], 'https://synerlink')).rejects.toThrow('al menos un equipo');
    await expect(qrLabelsHtml(db as never, access, [7, 8], 'https://synerlink')).rejects.toMatchObject({ status: 409 });
  });
});
