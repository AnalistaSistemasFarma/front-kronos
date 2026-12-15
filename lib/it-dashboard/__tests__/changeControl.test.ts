import { describe, expect, it } from 'vitest';
import {
  cleanSearch,
  isChangeControlAssetType,
  isChangeTargetType,
  newRequestHref,
  requestHref,
  requestStatusInfo,
} from '../changeControl';

describe('change control helpers', () => {
  it('applies to servers and Fortinet only', () => {
    expect(isChangeControlAssetType('SERVIDOR')).toBe(true);
    expect(isChangeControlAssetType('FORTINET')).toBe(true);
    expect(isChangeControlAssetType('COMPUTADORES')).toBe(false);
    expect(isChangeControlAssetType(null)).toBe(false);
  });

  it('target types', () => {
    expect(isChangeTargetType('software')).toBe(true);
    expect(isChangeTargetType('asset')).toBe(true);
    expect(isChangeTargetType('user')).toBe(false);
  });

  it('status groups of general requests', () => {
    expect(requestStatusInfo(2).label).toBe('Completada');
    expect(requestStatusInfo(3).label).toBe('Cancelada');
    expect(requestStatusInfo(1).label).toBe('En curso');
    expect(requestStatusInfo(null).label).toBe('En curso');
  });

  it('links and search text', () => {
    expect(requestHref(10)).toBe('/process/request-general/view-request?id=10&from=general-requests');
    expect(newRequestHref(1, 289)).toBe('/process/request-general/create-request?company=1&linkedProcess=289');
    expect(newRequestHref(null, null)).toBe('/process/request-general/create-request');
    expect(cleanSearch('  actualización   SAP ')).toBe('actualización SAP');
    expect(cleanSearch('x'.repeat(100))).toHaveLength(80);
  });
});
