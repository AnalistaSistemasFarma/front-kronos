import { describe, expect, it } from 'vitest';
import { collectElectronicInvoices, eInvoicePath, safeViewerUrl, toElectronicInvoice } from './electronicInvoice';
import { attachElectronicInvoices, toChainDoc } from './documentChain';

const VIEWER = 'https://plataforma.facture.co/publicViewer/public-viewer/OTAxNzEzNjA1Lzg4YmNhYmJi=';

const sapRow = (extra: Record<string, unknown> = {}) => ({
  DocEntry: 4948,
  U_HBT_VisorPublico: VIEWER,
  U_HBT_DetalleEstado: 'Enviado',
  U_HBT_EstadoCE: 3,
  U_HBT_ResCodigo: 'R404',
  U_HBT_ResDesLarga: 'Documento procesado por el proveedor tecnológico.',
  U_HBT_FechaEnvCE: '2026-12-14T00:00:00Z',
  U_HBT_FechaAceCE: null,
  ...extra,
});

describe('safeViewerUrl', () => {
  it('keeps a https facture.co link', () => {
    expect(safeViewerUrl(VIEWER)).toBe(VIEWER);
    expect(safeViewerUrl('https://facture.co/x')).toBe('https://facture.co/x');
  });
  it('hides links of other domains or schemes', () => {
    expect(safeViewerUrl('https://evil.com/publicViewer')).toBeNull();
    expect(safeViewerUrl('https://facture.co.evil.com/x')).toBeNull();
    expect(safeViewerUrl('https://evilfacture.co/x')).toBeNull();
    expect(safeViewerUrl('http://plataforma.facture.co/x')).toBeNull();
    expect(safeViewerUrl('javascript:alert(1)')).toBeNull();
    expect(safeViewerUrl('https://user:pw@plataforma.facture.co/x')).toBeNull();
  });
  it('returns null without a value', () => {
    expect(safeViewerUrl(null)).toBeNull();
    expect(safeViewerUrl('')).toBeNull();
    expect(safeViewerUrl('not a url')).toBeNull();
  });
});

describe('toElectronicInvoice', () => {
  it('maps the real invoice 4948 of OLP', () => {
    expect(toElectronicInvoice(sapRow())).toEqual({
      viewerUrl: VIEWER,
      electronicStatus: 'Enviado',
      tone: 'info',
      detail: 'Documento procesado por el proveedor tecnológico.',
      sentAt: '2026-12-14',
      acceptedAt: null,
    });
  });
  it('hides a viewer of another domain but keeps the status', () => {
    const e = toElectronicInvoice(sapRow({ U_HBT_VisorPublico: 'https://example.com/viewer' }))!;
    expect(e.viewerUrl).toBeNull();
    expect(e.electronicStatus).toBe('Enviado');
  });
  it('falls back to the status code and marks DIAN approval', () => {
    expect(toElectronicInvoice(sapRow({ U_HBT_DetalleEstado: null, U_HBT_EstadoCE: 2 }))!.electronicStatus).toBe('Archivo XML generado');
    const ok = toElectronicInvoice(sapRow({ U_HBT_DetalleEstado: 'Aprobado', U_HBT_EstadoCE: 4, U_HBT_ResCodigo: 'R406' }))!;
    expect(ok.electronicStatus).toBe('Aprobado por la DIAN');
    expect(ok.tone).toBe('success');
  });
  it('returns null when the document has no e-invoice data', () => {
    expect(toElectronicInvoice({ DocEntry: 1 })).toBeNull();
  });
});

describe('eInvoicePath', () => {
  it('selects only the needed fields, ordered by key', () => {
    const p = eInvoicePath('Invoices', [4948, 4948, 0])!;
    expect(p).toBe(
      'Invoices?$select=DocEntry,U_HBT_VisorPublico,U_HBT_DetalleEstado,U_HBT_EstadoCE,U_HBT_ResCodigo,U_HBT_ResDesLarga,U_HBT_FechaEnvCE,U_HBT_FechaAceCE&$filter=DocEntry eq 4948&$orderby=DocEntry'
    );
    expect(eInvoicePath('CreditNotes', [])).toBeNull();
  });
});

describe('attachElectronicInvoices', () => {
  it('adds the data to each document', async () => {
    const docs = [toChainDoc('invoice', { DocEntry: 4948 }), toChainDoc('invoice', { DocEntry: 5000 })];
    await attachElectronicInvoices(docs, 'Invoices', async () => [sapRow()]);
    expect(docs[0].eInvoice?.viewerUrl).toBe(VIEWER);
    expect(docs[1].eInvoice).toBeNull();
  });
  it('keeps the chain when the company has no U_HBT fields', async () => {
    const docs = [toChainDoc('invoice', { DocEntry: 4948 })];
    await attachElectronicInvoices(docs, 'Invoices', async () => {
      throw new Error('Property U_HBT_VisorPublico of Invoices is invalid');
    });
    expect(docs[0].eInvoice).toBeUndefined();
  });
  it('collects by DocEntry', () => {
    expect([...collectElectronicInvoices([sapRow(), { DocEntry: 7 }]).keys()]).toEqual([4948]);
  });
});
