import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMaintenanceFields, SELECTABLE_MAINTENANCE_KINDS, MAINTENANCE_KIND_LABELS } from '../lifeRecord';
import { describeSgcPermissionMarker, isSgcPermissionMarkerSubprocess } from '../../sgc/constants';
import { BIOMED_ADMIN_SUBPROCESS_URL } from '../access';

describe('Biomedical · metrology inside the maintenance (2026-12-15)', () => {
  it('new maintenance is preventive or corrective; old metrological records keep their label', () => {
    expect([...SELECTABLE_MAINTENANCE_KINDS]).toEqual(['preventive', 'corrective']);
    expect(() => parseMaintenanceFields({ performedOn: '2026-12-01', kind: 'metrological' })).toThrow('metrológicas van dentro');
    expect(parseMaintenanceFields({ performedOn: '2026-12-01', kind: 'corrective' }).kind).toBe('corrective');
    expect(MAINTENANCE_KIND_LABELS.metrological).toBe('Metrológico');
  });
});

describe('Biomedical · administrators permission marker', () => {
  it('is a permission marker (no menu card) with its description', () => {
    expect(isSgcPermissionMarkerSubprocess({ subprocess_url: BIOMED_ADMIN_SUBPROCESS_URL })).toBe(true);
    expect(isSgcPermissionMarkerSubprocess({ subprocess_url: '/process/sgc-documental/biomedica' })).toBe(false);
    expect(describeSgcPermissionMarker(`${BIOMED_ADMIN_SUBPROCESS_URL}/`)).toMatch(/reprogramar/);
  });
});

describe('Biomedical · schedule administrators SQL', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  it('TEST and PROD repeat the migration block after their guard; the marker insert is idempotent; rollback behind a flag', () => {
    const migration = read('prisma/migrations/20261215150000_biomed_schedule_admin/migration.sql');
    const test = read('prisma/manual/2026-12-15-biomed-schedule-admin-TEST.sql');
    const prod = read('prisma/manual/2026-12-15-biomed-schedule-admin-PROD.sql');
    const rollback = read('prisma/manual/2026-12-15-biomed-schedule-admin-rollback.sql');
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(ddlBlock(migration)).not.toMatch(/DROP |DELETE FROM|UPDATE \[dbo\]/);
    for (const s of [test, prod]) expect(s).toMatch(/IF NOT EXISTS \(SELECT 1 FROM \[dbo\]\.\[subprocess\] WHERE subprocess_url = N'\/process\/sgc-documental\/biomedica\/admin'\)/);
    expect(rollback).toContain("SESSION_CONTEXT(N'biomed_schedule_admin_rollback_accepts_loss')");
  });
});
