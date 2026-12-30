import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { Code: string };
const sap = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, beforePost: (_table: string, _row: Row) => undefined as void }));

/** Small Service Layer: keeps the rows, sorts and filters what these functions ask for. */
vi.mock('../sap/serviceLayer', () => {
  class SapError extends Error {}
  const read = (path: string): Row[] => {
    const [table, search = ''] = path.split('?');
    const filter = /\$filter=(.*?)(&\$|$)/.exec(search)?.[1] ?? '';
    let rows = [...(sap.tables[table] ?? [])].sort((a, b) => a.Code.localeCompare(b.Code));
    const [, field, value] = /^(\w+) eq '?([^']*)'?$/.exec(filter) ?? [];
    const [, textField, text] = /^contains\((\w+),'(.*)'\)$/.exec(filter) ?? [];
    if (field) rows = rows.filter((r) => String(r[field]) === value);
    if (textField) rows = rows.filter((r) => String(r[textField]).includes(text));
    if (search.includes('Code desc')) rows.reverse();
    return search.includes('$top=1') ? rows.slice(0, 1) : rows;
  };
  return {
    SapError,
    sapGet: async (_s: unknown, path: string) => ({ value: read(path) }),
    sapGetAll: async (_s: unknown, path: string) => read(path),
    sapPost: async (_s: unknown, table: string, row: Row) => {
      sap.beforePost(table, row);
      if (sap.tables[table].some((r) => r.Code === row.Code)) throw new SapError('This entry already exists');
      sap.tables[table].push(row);
    },
    sapDelete: async (_s: unknown, path: string) => {
      const [, table, code] = /^(\w+)\('(.*)'\)$/.exec(path)!;
      sap.tables[table] = sap.tables[table].filter((r) => r.Code !== code);
    },
  };
});

import { SapError, type SapSession } from '../sap/serviceLayer';
import { findDraft, readAccountingUse, writeDraft } from './sapDraft';

const HEADER = 'U_HBT_LEGENC';
const LINE = 'U_HBT_LEGDET';
const session = { companyDB: 'z_PRUEBAS_DEMO' } as SapSession;
const draft = { total: 300, header: { U_Estado: 1, U_VlrTotal: 300, U_Comentario: 'SOLICITUD SYNERLINK 5' }, lines: [{ U_VlrTotal: 100 }, { U_VlrTotal: 200 }] }; // english-check-ignore: SAP field name
const codes = (table: string) => sap.tables[table].map((r) => r.Code);

beforeEach(() => {
  sap.tables = {
    [HEADER]: [
      { Code: '0000000790', U_Estado: 3, U_CardCode: '1LG', U_AcctCode: '01', U_Series: 23 }, // english-check-ignore: SAP field name
      { Code: '0000000791', U_Estado: 3, U_CardCode: '2LG', U_AcctCode: '02', U_Series: 23 }, // english-check-ignore: SAP field name
      { Code: '0000000792', U_Estado: 3, U_CardCode: '3LG', U_AcctCode: '02', U_Series: 23 }, // english-check-ignore: SAP field name
    ],
    [LINE]: [{ Code: '0000007104', U_CodeLegEnc: '0000000792', U_CodeIva: 'IMP_CONS', U_AplicaIvaMayVlr: 'Y' }],
  };
  sap.beforePost = () => undefined;
});

describe('writeDraft', () => {
  it('numbers the header and the lines after the last ones, and is found by its number or its mark', async () => {
    expect(await writeDraft(session, 5, draft)).toBe('0000000793');
    expect(codes(LINE)).toEqual(['0000007104', '0000007105', '0000007106']);
    const expected = { code: '0000000793', state: 1, total: 300, linesTotal: 300, lines: 2 };
    expect(await findDraft(session, 5)).toMatchObject(expected);
    expect(await findDraft(session, 5, '0000000793')).toMatchObject(expected);
    expect(await findDraft(session, 6)).toBeNull();
  });
  it('writes nothing in a database that is not a test one', async () => {
    await expect(writeDraft({ companyDB: 'DEMO' } as SapSession, 5, draft)).rejects.toThrow('no apunta a una base de pruebas');
    expect(codes(HEADER)).toHaveLength(3);
  });
  it('takes the next number when somebody else took it first', async () => {
    let taken = false;
    sap.beforePost = (table, row) => {
      if (table !== HEADER || taken) return;
      taken = true;
      sap.tables[HEADER].push({ Code: row.Code, U_Estado: 1, U_Comentario: 'manual' }); // english-check-ignore: SAP field name
    };
    expect(await writeDraft(session, 5, draft)).toBe('0000000794');
    expect(codes(HEADER)).toContain('0000000793');
  });
  it('leaves nothing behind when a line fails, and does not touch the work of others', async () => {
    let taken = false;
    sap.beforePost = (table, row) => {
      if (table === HEADER && !taken) {
        taken = true;
        sap.tables[HEADER].push({ Code: row.Code, U_Estado: 1, U_Comentario: 'manual' }); // english-check-ignore: SAP field name
      }
      if (row.U_VlrTotal === 200) throw new SapError('SAP is down', 500);
    };
    await expect(writeDraft(session, 5, draft)).rejects.toThrow('SAP is down');
    expect(codes(HEADER)).toEqual(['0000000790', '0000000791', '0000000792', '0000000793']);
    expect(codes(LINE)).toEqual(['0000007104']);
  });
  it('removes the header when SAP created it but the answer was lost', async () => {
    sap.beforePost = (table, row) => {
      if (table !== HEADER) return;
      sap.tables[HEADER].push(row);
      throw new Error('socket hang up');
    };
    await expect(writeDraft(session, 5, draft)).rejects.toThrow('socket hang up');
    expect(codes(HEADER)).toHaveLength(3);
  });
  it('a cancelled draft does not count', async () => {
    await writeDraft(session, 5, draft);
    sap.tables[HEADER][3].U_Estado = 4; // english-check-ignore: SAP field name
    expect(await findDraft(session, 5, '0000000793')).toBeNull();
  });
});

it('takes the account from the person first, then from the company', async () => {
  expect(await readAccountingUse(session, '1LG')).toEqual({ headerAccount: '01', series: 23, taxesToCost: new Set(['IMP_CONS']) });
  expect((await readAccountingUse(session, '9LG')).headerAccount).toBe('02');
});
