import { describe, it, expect, vi } from 'vitest';

vi.mock('../sap/serviceLayer', () => ({
  sapGet: vi.fn(),
  sapGetAll: vi.fn(),
  sapPost: vi.fn(),
  sapPatch: vi.fn(),
  sapDelete: vi.fn(),
}));

import { buildLogLines, buildUpdateBody, changeLogLines, describeChanges } from './records';
import { SAP_HEALTH_RECORD_FIELDS as F, SAP_HEALTH_RECORD_LOG_FIELDS as LOG } from './sap-contract';

describe('buildLogLines', () => {
  it('builds one row per non-blank comment with date and user', () => {
    expect(buildLogLines('Ana', ['first', '  ', 'second'], '2026-12-16')).toEqual([
      { [LOG.date]: '2026-12-16', [LOG.userName]: 'Ana', [LOG.comment]: 'first' },
      { [LOG.date]: '2026-12-16', [LOG.userName]: 'Ana', [LOG.comment]: 'second' },
    ]);
  });
});

describe('change log lines', () => {
  it('records field, new value and old value in the SAPSEND message format', () => {
    const changes = describeChanges(
      { [F.expiryDate]: '9999-01-01T00:00:00Z', U_Titular: 'A' },
      { [F.expiryDate]: '2030-05-01', U_Titular: 'A' }
    );
    expect(changeLogLines(changes)).toEqual([
      'Se ha modificado el campo "Fecha Vencimiento". Nuevo valor: "2030-05-01". Valor anterior: "9999-01-01".',
    ]);
  });
});

describe('buildUpdateBody', () => {
  const lines = buildLogLines('Ana', 'x', '2026-12-16');

  it('sends changes and log rows in the same PATCH body', () => {
    expect(buildUpdateBody({ U_Obsoleto: 'SI' }, 'RYAN_LOGS_REGSANCollection', lines)).toEqual({
      U_Obsoleto: 'SI',
      RYAN_LOGS_REGSANCollection: lines,
    });
  });

  it('omits the collection when the company has no log collection or no rows', () => {
    expect(buildUpdateBody({ U_Obsoleto: 'SI' }, null, lines)).toEqual({ U_Obsoleto: 'SI' });
    expect(buildUpdateBody({ U_Obsoleto: 'SI' }, 'FAR_LOG_REG_SANICollection', [])).toEqual({ U_Obsoleto: 'SI' });
  });
});
