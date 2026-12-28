import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearClientSessionArtifacts } from '../../auth/logout';
import { DRAFT_MAX_AGE_MS, clearRequestDrafts, draftKey, loadDraft, removeDraft, restorableValues, saveDraft, storableValues, type RequestDraft } from '../requestDraft';
import { frequentProcesses, searchProcesses, type ProcessOption } from '../processSearch';
import type { FormField } from '../requestForm';

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
    clear: () => items.clear(),
  };
}

const draft: RequestDraft = {
  data: { subject: 'Aseo', category: '11', process: '102', descripcion: 'Renovar', url: '' }, // english-check-ignore: legacy API field
  values: { 1: 52, 4: '48000000', 30: [{ item: 'Casco' }] },
};
const ana = { userId: 'ana', companyId: '3' };

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: memoryStorage() });
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
});

describe('draft of a request', () => {
  it('belongs to one person and one company, never to a shared key', () => {
    expect(saveDraft(ana, draft)).toBe(true);
    expect(loadDraft(ana)).toEqual(draft);
    expect(loadDraft({ userId: 'ana', companyId: '4' })).toBeNull();
    expect(loadDraft({ userId: 'an', companyId: '3' })).toBeNull();
    expect(draftKey({ userId: '', companyId: '3' })).toBeNull();
    expect(saveDraft({ userId: '', companyId: '3' }, draft)).toBe(false);
    expect(localStorage.length).toBe(1);
  });

  it('ends when it is discarded, emptied, old or broken', () => {
    saveDraft(ana, draft, 1000);
    expect(loadDraft(ana, 1000 + DRAFT_MAX_AGE_MS)).toBeNull();
    expect(localStorage.length).toBe(0);
    saveDraft(ana, draft);
    saveDraft(ana, { data: { ...draft.data, subject: ' ', descripcion: '' }, values: {} }); // english-check-ignore: legacy API field
    expect(localStorage.length).toBe(0);
    saveDraft(ana, draft);
    removeDraft(ana);
    expect(loadDraft(ana)).toBeNull();
    localStorage.setItem(draftKey(ana)!, '{broken');
    expect(loadDraft(ana)).toBeNull();
  });

  it('is removed on sign-out, and another person on the same phone removes it too', () => {
    localStorage.setItem('theme', 'dark');
    saveDraft(ana, draft);
    clearRequestDrafts('luis');
    expect(loadDraft(ana)).toBeNull();
    saveDraft(ana, draft);
    clearRequestDrafts('ana');
    expect(loadDraft(ana)).not.toBeNull();
    clearClientSessionArtifacts();
    expect(loadDraft(ana)).toBeNull();
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('says when the device did not keep it', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(saveDraft(ana, draft)).toBe(false);
  });

  it('restores only the answers that still fit the fields', () => {
    const field = (id: number, field_type: string, options: FormField['options'] = []): FormField => ({ id, field_label: '', field_type, required: false, options, conditions: [] });
    const fields = [field(1, 'select', [{ id: 52, option_label: '' }]), field(2, 'select', [{ id: 60, option_label: '' }]), field(3, 'text'), field(4, 'table'), field(5, 'table')];
    expect(restorableValues(fields, { 1: 52, 2: 61, 3: 'x', 4: [{ a: 1 }], 5: 'x', 99: 'gone' })).toEqual({ 1: 52, 3: 'x', 4: [{ a: 1 }] });
  });
});

describe('signatures', () => {
  it('are neither stored nor restored', () => {
    const fields = [{ id: 9, field_label: '', field_type: 'orion_signature', required: true, options: [], conditions: [] }];
    expect(storableValues(fields, { 3: 'x', 9: 'signature' })).toEqual({ 3: 'x' });
    expect(restorableValues(fields, { 9: 'signature' })).toEqual({});
  });
});

describe('finding a process', () => {
  const option = (value: string, name: string, categoryId: string, category: string, description?: string): ProcessOption => ({ value, name, categoryId, category, description, blocked: false });
  const processes = [option('1', 'Contrato con proveedor', '11', 'Jurídica', 'Elaborar o renovar'), option('2', 'Póliza', '12', 'Financiera'), option('3', 'Póliza', '11', 'Jurídica')];

  it('searches the name, the description and the category without accents', () => {
    expect(searchProcesses(processes, 'juridica renovar').map((p) => p.value)).toEqual(['1']);
    expect(searchProcesses(processes, 'POLIZA').map((p) => p.value)).toEqual(['2', '3']);
  });

  it('offers what the person used the most in that company', () => {
    const used = (process: string, id_category: number, id_company = 3) => ({ process, id_category, id_company });
    const requests = [used('Póliza', 12), used('Contrato con proveedor', 11), used('Contrato con proveedor', 11), used('Póliza', 11, 4), used('Retirado', 11)];
    expect(frequentProcesses(processes, requests, '3').map((p) => p.value)).toEqual(['1', '2']);
  });
});
