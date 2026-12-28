import { beforeEach, describe, expect, it, vi } from 'vitest';

// The pencil of a field follows the same rule as saving it (update-form-values).
const m = vi.hoisted(() => ({ context: vi.fn(), user: vi.fn(), editable: 1 as number }));

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { email: 'a@example.com' } }) }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/chat/http', () => ({ resolveSessionUser: m.user }));
vi.mock('../../../../lib/pharmacovigilance/access', () => ({ canOpenRequestOutsideModule: async () => true }));
vi.mock('../../../../lib/workflow/fieldEditScope', () => ({
  fieldEditState: (field: { editable: unknown }) => ({ editable: Boolean(field.editable), locked: false }),
  normalizeEditScope: () => 'anyone',
  reviewerOf: async () => null,
}));
vi.mock('../../../../lib/requests-general/requestActor', () => ({
  loadRequestContext: m.context,
  canAddRequestNote: (roles: { any: boolean }) => roles.any,
}));
vi.mock('../../../../lib/mssqlPool', () => {
  const request = () => ({
    input() {
      return this;
    },
    query: async (text: string) => ({ recordset: /pff\.field_label/.test(text) ? [{ id: 1, id_form_field: 11, field_label: 'Valor', editable: m.editable }] : [] }),
  });
  return { sql: { Int: 'INT' }, withMssqlPool: (fn: (pool: unknown) => unknown) => fn({ request }) };
});

import { GET } from '../request-form-values/route';

const read = async () => (await (await GET(new Request('http://x/api?id_request=5'))).json()) as { editable: boolean; field_label: string }[];

beforeEach(() => {
  m.editable = 1;
  m.context.mockReset();
  m.user.mockReset().mockResolvedValue({ id: 'me' });
});

describe('GET request-form-values', () => {
  it('lets a participant edit', async () => {
    m.context.mockResolvedValue({ roles: { any: true }, isVigilance: false });
    expect((await read())[0].editable).toBe(true);
    expect(m.context).toHaveBeenCalledWith(expect.anything(), 5, 'me');
  });

  it('shows the value without the pencil to everybody else', async () => {
    m.context.mockResolvedValue({ roles: { any: false }, isVigilance: false });
    expect((await read())[0]).toMatchObject({ field_label: 'Valor', editable: false });
    m.context.mockResolvedValue(null);
    expect((await read())[0].editable).toBe(false);
    m.user.mockResolvedValue(null);
    expect((await read())[0].editable).toBe(false);
  });

  it('still shows the values when the permission cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.context.mockRejectedValue(new Error('timeout'));
    expect((await read())[0]).toMatchObject({ field_label: 'Valor', editable: false });
  });

  it('does not ask when no field is editable', async () => {
    m.editable = 0;
    expect((await read())[0].editable).toBe(false);
    expect(m.context).not.toHaveBeenCalled();
  });
});
