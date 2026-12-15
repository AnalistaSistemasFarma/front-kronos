import { describe, expect, it, vi } from 'vitest';
import { parentChildError } from '../hierarchy';
import { SGC_REFERENCE_HINT, filterGraph, referenceConflict, type SgcGraphEdge, type SgcGraphNode } from '../relations';
import { addDocumentRelation } from '../db/relations';
import type { SgcDb } from '../db/catalogs';

/**
 * REFERENCE relation (2026-12-14): a non-hierarchical link between documents
 * that cite each other. Sample codes are EXAMPLE data (no database is read).
 */

const doc = (id: number, code: string, documentTypeCode: string, status = 'vigente') => ({ id, code, documentTypeCode, status });

// Two procedures: neither can be the parent of the other, but they may reference each other.
const nonConformities = doc(1, 'OLP-GC-05-PR', 'PR');
const technicalVisit = doc(2, 'OLP-GC-09-PR', 'PR');
const form = doc(3, 'OLP-GC-05-FR-001', 'FR');

describe('SGC · reference relation · pure rules', () => {
  it('a forbidden parent/child link suggests relating the documents as Referencia', () => {
    const codes = ['PR'];
    expect(parentChildError(nonConformities, technicalVisit, codes, new Map())).toContain(SGC_REFERENCE_HINT);
    expect(parentChildError(form, technicalVisit, codes, new Map())).toContain(SGC_REFERENCE_HINT);
    expect(parentChildError(technicalVisit, form, codes, new Map([[form.id, nonConformities.id]]))).toContain(SGC_REFERENCE_HINT);
    // Allowed or trivial cases do not carry the hint.
    expect(parentChildError(nonConformities, form, codes, new Map())).toBeNull();
    expect(parentChildError(nonConformities, nonConformities, codes, new Map())).not.toContain(SGC_REFERENCE_HINT);
  });

  it('a reference cannot point to itself nor be duplicated in either direction', () => {
    const a = { id: 1, code: 'A' };
    const b = { id: 2, code: 'B' };
    expect(referenceConflict(a, a, [])).toMatch(/sí mismo/);
    expect(referenceConflict(a, b, [])).toBeNull();
    expect(referenceConflict(a, b, [{ source: 1, target: 2, type: 'referencia' }])).toMatch(/ya existe/);
    expect(referenceConflict(a, b, [{ source: 2, target: 1, type: 'referencia' }])).toMatch(/ya existe/);
    // A hierarchical link between the same pair does not block a reference.
    expect(referenceConflict(a, b, [{ source: 1, target: 2, type: 'procedimiento_padre' }])).toBeNull();
  });

  it('the map can hide reference edges without touching the hierarchy', () => {
    const node = (id: number): SgcGraphNode => ({
      id,
      code: `D${id}`,
      title: `Doc ${id}`,
      versionNumber: 1,
      status: 'vigente',
      idProcessType: 1,
      processTypeCode: 'M',
      processType: 'Misional',
      processTypeColor: 'blue',
      idProcess: 1,
      process: 'P',
      idDepartment: null,
      idDocumentType: 1,
      documentTypeCode: 'PR',
    });
    const nodes = [node(1), node(2), node(3)];
    const edges: SgcGraphEdge[] = [
      { id: 10, source: 1, target: 3, type: 'procedimiento_padre', note: null },
      { id: 11, source: 1, target: 2, type: 'referencia', note: null },
    ];
    expect(filterGraph(nodes, edges, {}).edges.map((e) => e.id)).toEqual([10, 11]);
    expect(filterGraph(nodes, edges, { hideReferences: true }).edges.map((e) => e.id)).toEqual([10]);
    expect(filterGraph(nodes, edges, { hideReferences: true, onlyConnected: true }).nodes.map((n) => n.id)).toEqual([1, 3]);
  });
});

// ---------------------------------------------------------------------------
// addDocumentRelation with an in-memory fake database.
// ---------------------------------------------------------------------------

type Rel = { id_document_relation: number; id_company: number; id_source_document: number; id_target_document: number; relation_type: string; is_active: boolean; status: string };

function fakeDb(existing: Rel[] = []) {
  const docs = [nonConformities, technicalVisit, form].map((d) => ({ id_document: d.id, id_company: 3, code: d.code, status: d.status, documentType: { code: d.documentTypeCode } }));
  const relations = [...existing];
  const matches = (r: Rel, w: Record<string, unknown>): boolean => {
    if (w.id_company !== undefined && r.id_company !== w.id_company) return false;
    if (w.is_active !== undefined && r.is_active !== w.is_active) return false;
    if (w.status !== undefined && r.status !== w.status) return false;
    const type = w.relation_type as string | { in: string[] } | undefined;
    if (typeof type === 'string' && r.relation_type !== type) return false;
    if (type && typeof type === 'object' && !type.in.includes(r.relation_type)) return false;
    const or = w.OR as Record<string, unknown>[] | undefined;
    if (or && !or.some((c) => Object.entries(c).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v))) return false;
    return true;
  };
  const create = vi.fn(async ({ data }: { data: Omit<Rel, 'id_document_relation' | 'is_active'> }) => {
    const row = { ...data, id_document_relation: 100 + relations.length, is_active: true } as Rel;
    relations.push(row);
    return row;
  });
  const tx = {
    sgcDocument: {
      findUniqueOrThrow: async ({ where }: { where: { id_document: number } }) => docs.find((d) => d.id_document === where.id_document)!,
    },
    sgcDocumentType: { findMany: async () => [{ code: 'PR', name: 'Procedimiento', is_parent_type: true }, { code: 'FR', name: 'Formato', is_parent_type: false }] },
    sgcDocumentRelation: { findMany: async ({ where }: { where: Record<string, unknown> }) => relations.filter((r) => matches(r, where)), create },
    sgcAuditLog: { create: vi.fn(async () => ({})) },
  };
  const db = {
    sgcDocument: {
      findUnique: async ({ where }: { where: { id_document: number } }) => docs.find((d) => d.id_document === where.id_document) ?? null,
      findFirst: async ({ where }: { where: { id_document?: number; code?: string } }) => docs.find((d) => (where.code ? d.code === where.code : d.id_document === where.id_document)) ?? null,
    },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return { db: db as unknown as SgcDb, create, relations };
}

const quality = [{ idCompany: 3, companyName: 'OLP', canRead: true, canManage: true, canQuality: true, canAdminFlows: false }];
const reader = [{ ...quality[0], canQuality: false, canManage: false }];
const actor = { email: 'qa.sgc@gsslatam.com', ip: '10.0.0.1', userAgent: 'vitest' };
const reason = 'Both procedures cite each other';

describe('SGC · reference relation · addDocumentRelation', () => {
  it('two procedures can be related as Referencia (no parent/child rule applies)', async () => {
    const { db, create } = fakeDb();
    const saved = await addDocumentRelation(db, quality, { idSource: 1, idTarget: 2, type: 'referencia', reason }, actor);
    expect(saved.relation_type).toBe('referencia');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('the same two procedures cannot be related as parent/child; the error suggests Referencia', async () => {
    const { db, create } = fakeDb();
    await expect(addDocumentRelation(db, quality, { idSource: 1, idTarget: 2, type: 'procedimiento_padre', reason }, actor)).rejects.toThrow(SGC_REFERENCE_HINT);
    expect(create).not.toHaveBeenCalled();
  });

  it('a duplicated reference (same or reverse direction) is rejected with 409', async () => {
    const { db, create } = fakeDb([{ id_document_relation: 50, id_company: 3, id_source_document: 2, id_target_document: 1, relation_type: 'referencia', is_active: true, status: 'confirmada' }]);
    await expect(addDocumentRelation(db, quality, { idSource: 1, idTarget: 2, type: 'referencia', reason }, actor)).rejects.toMatchObject({ status: 409 });
    expect(create).not.toHaveBeenCalled();
  });

  it('a document cannot reference itself and only Quality may add references', async () => {
    const { db } = fakeDb();
    await expect(addDocumentRelation(db, quality, { idSource: 1, idTarget: 1, type: 'referencia', reason }, actor)).rejects.toThrow(/consigo mismo/);
    await expect(addDocumentRelation(db, reader, { idSource: 1, idTarget: 2, type: 'referencia', reason }, actor)).rejects.toMatchObject({ status: 403 });
  });
});
