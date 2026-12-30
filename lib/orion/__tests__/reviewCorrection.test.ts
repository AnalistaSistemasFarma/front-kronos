import { describe, expect, it } from 'vitest';
import {
  approvalsForCorrectedVersion,
  autoApproveSubmitter,
  currentPendingApproval,
  type OrionReviewValidator,
} from '../reviewState';
import type { OrionReviewState } from '../types';

const ana: OrionReviewValidator = { userId: 'u-ana', email: 'ana@x.com', name: 'Ana', order: 1 };
const beto: OrionReviewValidator = { userId: 'u-beto', email: 'beto@x.com', name: 'Beto', order: 2 };
const caro: OrionReviewValidator = { userId: 'u-caro', email: 'caro@x.com', name: 'Caro', order: 3 };

/** PDF round 1 with 3 sequential validators: Ana approved, Beto returned it, Caro never got her turn. */
function returnedByBeto(): OrionReviewState {
  return {
    status: 'DEVUELTO_CORRECCION',
    versionLabel: 'v1.0',
    round: 1,
    returnReason: 'Valor del anexo',
    returnedBy: 'beto@x.com',
    approvals: [
      { userId: 'u-ana', email: 'ana@x.com', name: 'Ana', order: 1, decision: 'APROBADO', decidedAt: '2026-12-15T10:00:00.000Z', comment: 'OK' },
      { userId: 'u-beto', email: 'beto@x.com', name: 'Beto', order: 2, decision: 'DEVUELTO', decidedAt: '2026-12-15T11:00:00.000Z', comment: 'Valor del anexo' },
      { userId: 'u-caro', email: 'caro@x.com', name: 'Caro', order: 3, decision: 'PENDIENTE' },
    ],
  };
}

describe('PDF corrected after a return (2026-12-16)', () => {
  it('keeps the approvals; whoever asked for the correction reviews first, then the ones not decided yet', () => {
    const approvals = approvalsForCorrectedVersion(returnedByBeto(), [ana, beto, caro], 'v1.1');
    expect(approvals.map((a) => [a.email, a.decision, a.correctedIn ?? null])).toEqual([
      ['ana@x.com', 'APROBADO', null],
      ['beto@x.com', 'PENDIENTE', 'v1.1'],
      ['caro@x.com', 'PENDIENTE', null],
    ]);
    expect(approvals[0]).toMatchObject({ decidedAt: '2026-12-15T10:00:00.000Z', comment: 'OK' });
    const review: OrionReviewState = { status: 'EN_VALIDACION', approvals, versionLabel: 'v1.1' };
    expect(currentPendingApproval(review)?.email).toBe('beto@x.com');
  });

  it('uploading the correction never approves whoever asked for it, even when the preparer is that validator', () => {
    const approvals = approvalsForCorrectedVersion(returnedByBeto(), [ana, beto, caro], 'v1.1');
    const review = autoApproveSubmitter(
      { status: 'EN_VALIDACION', approvals, versionLabel: 'v1.1' },
      { userId: 'u-beto', email: 'beto@x.com', name: 'Beto' },
      '2026-12-16T09:00:00.000Z'
    );
    expect(review.status).toBe('EN_VALIDACION');
    expect(currentPendingApproval(review)?.email).toBe('beto@x.com');
  });

  it('a preparer who is also a validator still self-approves the steps she had not decided', () => {
    const approvals = approvalsForCorrectedVersion(returnedByBeto(), [ana, beto, caro], 'v1.1');
    const review = autoApproveSubmitter(
      { status: 'EN_VALIDACION', approvals, versionLabel: 'v1.1' },
      { userId: 'u-caro', email: 'caro@x.com', name: 'Caro' },
      '2026-12-16T09:00:00.000Z'
    );
    expect(review.approvals.map((a) => [a.email, a.decision])).toEqual([
      ['ana@x.com', 'APROBADO'],
      ['beto@x.com', 'PENDIENTE'],
      ['caro@x.com', 'APROBADO'],
    ]);
  });

  it('a new validator chosen for the corrected version starts pending', () => {
    // resolveDocumentValidators numbers the chosen validators by position.
    const dani: OrionReviewValidator = { userId: 'u-dani', email: 'dani@x.com', name: 'Dani', order: 2 };
    const approvals = approvalsForCorrectedVersion(returnedByBeto(), [ana, dani, { ...beto, order: 3 }], 'v1.1');
    expect(approvals.map((a) => [a.email, a.order, a.decision])).toEqual([
      ['ana@x.com', 1, 'APROBADO'],
      ['dani@x.com', 2, 'PENDIENTE'],
      ['beto@x.com', 3, 'PENDIENTE'],
    ]);
  });
});
