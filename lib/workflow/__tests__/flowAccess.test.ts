import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MSG_NOT_MANAGER, MSG_RESTRICTED, decideFlowEdit } from '../flowAccess';

/** Restricted access of flows (2026-11-24): who changes a flow and who manages its access. */
describe('Workflows · restricted access', () => {
  const base = { isSystemAdmin: false, isWorkflowManager: false, restricted: false, isEditor: false };

  it('without the workflow-administration permission nobody designs or changes a flow (before, any logged-in user could)', () => {
    expect(decideFlowEdit(base)).toEqual({ canEdit: false, canManageAccess: false, reason: MSG_NOT_MANAGER });
    expect(decideFlowEdit({ ...base, isEditor: true, restricted: true })).toMatchObject({ canEdit: false, reason: MSG_NOT_MANAGER });
  });

  it('without restriction, workflow administrators change flows; only the system administrator manages access', () => {
    expect(decideFlowEdit({ ...base, isWorkflowManager: true })).toEqual({ canEdit: true, canManageAccess: false, reason: null });
    expect(decideFlowEdit({ ...base, isSystemAdmin: true })).toEqual({ canEdit: true, canManageAccess: true, reason: null });
  });

  it('a restricted flow is only changed by its editors and the system administrator', () => {
    expect(decideFlowEdit({ ...base, isWorkflowManager: true, restricted: true })).toEqual({ canEdit: false, canManageAccess: false, reason: MSG_RESTRICTED });
    expect(decideFlowEdit({ ...base, isWorkflowManager: true, restricted: true, isEditor: true })).toEqual({ canEdit: true, canManageAccess: false, reason: null });
    expect(decideFlowEdit({ ...base, isSystemAdmin: true, restricted: true })).toEqual({ canEdit: true, canManageAccess: true, reason: null });
  });
});

describe('Workflows · restricted access · SQL', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
  const test = read('prisma/manual/2026-11-24-workflow-restricted-access-TEST.sql');
  const prod = read('prisma/manual/2026-11-24-workflow-restricted-access-PROD.sql');
  const rollback = read('prisma/manual/2026-11-24-workflow-restricted-access-rollback.sql');
  const body = (s: string) => s.slice(s.indexOf('BEGIN TRY'));

  it('TEST and PROD carry the same body, with their database guard first', () => {
    expect(body(test)).toBe(body(prod));
    expect(test.indexOf("DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')")).toBeLessThan(test.indexOf('BEGIN TRY'));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('BEGIN TRY'));
  });

  it('only additive (NOT NULL DEFAULT 0 flags = current behavior), insert-only change log and rollback behind a flag', () => {
    const b = body(prod);
    expect(b).not.toMatch(/DROP |DELETE FROM|UPDATE dbo\./);
    expect(b).toContain('restricted_access BIT NOT NULL CONSTRAINT DF_process_category_restricted DEFAULT 0');
    expect(b).toContain('sgc_templates_only BIT NOT NULL CONSTRAINT DF_process_category_sgc_only DEFAULT 0');
    expect(b).toContain('CONSTRAINT UQ_process_category_editor UNIQUE (id_process_category, id_user)');
    expect(b).toContain('process_category_change_log_insert_only');
    expect(rollback).toContain("SESSION_CONTEXT(N'workflow_restricted_access_rollback_accepts_loss')");
    expect(rollback.indexOf('THROW 51814')).toBeLessThan(rollback.indexOf('DROP TABLE'));
  });

  it('the new objects are in the list checked by the blue/green deploy', () => {
    const o = JSON.parse(read('prisma/manual/objetos-requeridos.json')) as { columnas: string[][]; tablas: string[] };
    expect(o.columnas).toEqual(expect.arrayContaining([['process_category', 'restricted_access'], ['process_category', 'sgc_templates_only']]));
    expect(o.tablas).toEqual(expect.arrayContaining(['process_category_editor', 'process_category_change_log']));
  });
});
