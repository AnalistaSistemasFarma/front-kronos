import { describe, expect, it } from 'vitest';
import {
  mergeServerCatalogs,
  parseServerCatalogResponse,
  REPORT_PASSWORD_ALPHABET,
  REPORT_PASSWORD_LENGTH,
  buildReportConfigBody,
  isReportPasswordHash,
  isReportUserName,
  isReportViewName,
  parseReportFields,
  parseReportOrder,
  parseReportUserCreateBody,
  parseReportUserPatch,
  parseReportViewBody,
  parseViewColumnsResponse,
  passwordFromRandomBytes,
  type ReportUserRow,
  type ReportViewRow,
} from './rules';

const HASH = `$2b$12$${'a'.repeat(53)}`;

describe('Nexo GSS: nombres de vista y usuario', () => {
  it('vista: debe terminar en B1SLQuery y empezar con letra o _', () => {
    expect(isReportViewName('OLP_InventarioB1SLQuery')).toBe(true);
    expect(isReportViewName('_xB1SLQuery')).toBe(true);
    expect(isReportViewName('B1SLQuery')).toBe(false);
    expect(isReportViewName('OLP_Inventario')).toBe(false);
    expect(isReportViewName('1VistaB1SLQuery')).toBe(false);
    expect(isReportViewName('Vista-1B1SLQuery')).toBe(false);
    expect(isReportViewName(`A${'b'.repeat(90)}B1SLQuery`)).toBe(true);
    expect(isReportViewName(`A${'b'.repeat(91)}B1SLQuery`)).toBe(false);
  });

  it('usuario: 3 a 50 caracteres de letras, números, punto, guion o _', () => {
    expect(isReportUserName('reporte-inventario-olp')).toBe(true);
    expect(isReportUserName('ab')).toBe(false);
    expect(isReportUserName('a'.repeat(51))).toBe(false);
    expect(isReportUserName('con espacio')).toBe(false);
    expect(isReportUserName('ñandú')).toBe(false);
  });

  it('hash: bcrypt $2a$/$2b$ con costo >= 10', () => {
    expect(isReportPasswordHash(HASH)).toBe(true);
    expect(isReportPasswordHash(`$2a$10$${'a'.repeat(53)}`)).toBe(true);
    expect(isReportPasswordHash(`$2b$09$${'a'.repeat(53)}`)).toBe(false);
    expect(isReportPasswordHash(`$2y$12$${'a'.repeat(53)}`)).toBe(false);
    expect(isReportPasswordHash(`$2b$12$${'a'.repeat(52)}`)).toBe(false);
  });
});

describe('Nexo GSS: campos y orden', () => {
  it('campos: acepta tildes, rechaza repetidos, vacíos y más de 200', () => {
    expect(parseReportFields(['Llave', 'Descripción', '_x1'])).toEqual({ ok: true, value: ['Llave', 'Descripción', '_x1'] });
    expect(parseReportFields([]).ok).toBe(false);
    expect(parseReportFields(['A', 'A']).ok).toBe(false);
    expect(parseReportFields(['1A']).ok).toBe(false);
    expect(parseReportFields(['Con espacio']).ok).toBe(false);
    expect(parseReportFields(Array.from({ length: 201 }, (_, i) => `C${i}`)).ok).toBe(false);
    expect(parseReportFields(Array.from({ length: 200 }, (_, i) => `C${i}`)).ok).toBe(true);
  });

  it('orden: normaliza espacios y DESC, exige campos de la lista', () => {
    const fields = ['Tipo', 'NDocumento', 'Linea', 'Fecha'];
    expect(parseReportOrder('Tipo,NDocumento,Linea', fields)).toEqual({ ok: true, value: 'Tipo,NDocumento,Linea' });
    expect(parseReportOrder(' Fecha  DESC , Tipo', fields)).toEqual({ ok: true, value: 'Fecha desc,Tipo' });
    expect(parseReportOrder([{ field: 'Fecha', desc: true }], fields)).toEqual({ ok: true, value: 'Fecha desc' });
    expect(parseReportOrder('Otro', fields).ok).toBe(false);
    expect(parseReportOrder('Tipo,Tipo desc', fields).ok).toBe(false);
    expect(parseReportOrder('', fields).ok).toBe(false);
    expect(parseReportOrder('Fecha asc', fields).ok).toBe(false);
    expect(parseReportOrder('A,B,C,D,E,F', ['A', 'B', 'C', 'D', 'E', 'F']).ok).toBe(false);
  });

  it('cuerpo de vista: valida todo y deja el orden canónico', () => {
    expect(
      parseReportViewBody({ name: ' OLP_InventarioB1SLQuery ', company: 'ONELATAM', fields: ['Llave', 'OnHand'], order: 'Llave' })
    ).toEqual({
      ok: true,
      value: { name: 'OLP_InventarioB1SLQuery', company: 'ONELATAM', fields: ['Llave', 'OnHand'], order: 'Llave', active: true },
    });
    expect(parseReportViewBody({ name: 'OLP_InventarioB1SLQuery', company: 'OTRA', fields: ['Llave'], order: 'Llave' }).ok).toBe(false);
    expect(parseReportViewBody({ name: 'OLP_InventarioB1SLQuery', company: 'GSS', fields: ['Llave'], order: 'OnHand' }).ok).toBe(false);
    expect(parseReportViewBody(null).ok).toBe(false);
  });
});

describe('Nexo GSS: cuerpos de usuarios', () => {
  it('crear: nombre, empresa y vistas (ids sin repetir)', () => {
    expect(parseReportUserCreateBody({ name: 'rep.olp', company: 'ONELATAM', viewIds: [3, 3, 1] })).toEqual({
      ok: true,
      value: { name: 'rep.olp', company: 'ONELATAM', viewIds: [3, 1] },
    });
    expect(parseReportUserCreateBody({ name: 'rep.olp', company: 'ONELATAM', viewIds: [0] }).ok).toBe(false);
    expect(parseReportUserCreateBody({ name: 'r', company: 'ONELATAM' }).ok).toBe(false);
  });

  it('editar: activo y/o vistas; sin cambios es error', () => {
    expect(parseReportUserPatch({ active: false })).toEqual({ ok: true, value: { active: false } });
    expect(parseReportUserPatch({ viewIds: [2] })).toEqual({ ok: true, value: { viewIds: [2] } });
    expect(parseReportUserPatch({}).ok).toBe(false);
    expect(parseReportUserPatch({ active: 'si' }).ok).toBe(false);
  });
});

describe('Nexo GSS: contraseña', () => {
  it('alfabeto de 64 símbolos sin I, O, l, 0 ni 1', () => {
    expect(REPORT_PASSWORD_ALPHABET).toHaveLength(64);
    expect(new Set(REPORT_PASSWORD_ALPHABET).size).toBe(64);
    expect(REPORT_PASSWORD_ALPHABET).not.toMatch(/[IOl01]/);
  });

  it('24 caracteres, uno por byte, todos del alfabeto', () => {
    const bytes = Uint8Array.from({ length: 24 }, (_, i) => i * 11);
    const password = passwordFromRandomBytes(bytes);
    expect(password).toHaveLength(REPORT_PASSWORD_LENGTH);
    for (const ch of password) expect(REPORT_PASSWORD_ALPHABET).toContain(ch);
    expect(passwordFromRandomBytes(new Uint8Array(24).fill(255))).toBe('*'.repeat(24));
    expect(() => passwordFromRandomBytes(new Uint8Array(10))).toThrow();
  });
});

describe('Nexo GSS: documento de configuración', () => {
  const view = (name: string, company: string, extra: Partial<ReportViewRow> = {}): ReportViewRow => ({
    name,
    company,
    orderBy: 'Llave',
    fieldsJson: JSON.stringify(['Llave', 'ItemCode']),
    active: true,
    ...extra,
  });
  const user = (name: string, company: string, viewNames: string[], extra: Partial<ReportUserRow> = {}): ReportUserRow => ({
    name,
    company,
    passwordHash: HASH,
    active: true,
    viewNames,
    ...extra,
  });

  it('solo activas; el usuario recibe solo vistas activas de SU empresa', () => {
    const result = buildReportConfigBody(
      [
        view('OLP_InventarioB1SLQuery', 'ONELATAM'),
        view('FAR_VentasB1SLQuery', 'FARMALOGICA'),
        view('OLP_ViejaB1SLQuery', 'ONELATAM', { active: false }),
      ],
      [
        user('reporte-olp', 'ONELATAM', ['OLP_InventarioB1SLQuery', 'FAR_VentasB1SLQuery', 'OLP_ViejaB1SLQuery']),
        user('inactivo', 'ONELATAM', ['OLP_InventarioB1SLQuery'], { active: false }),
        user('sin-vistas', 'GSS', ['OLP_InventarioB1SLQuery']),
      ]
    );
    expect(result).toEqual({
      ok: true,
      views: [
        { name: 'FAR_VentasB1SLQuery', company: 'FARMALOGICA', order: 'Llave', fields: ['Llave', 'ItemCode'] },
        { name: 'OLP_InventarioB1SLQuery', company: 'ONELATAM', order: 'Llave', fields: ['Llave', 'ItemCode'] },
      ],
      users: [{ name: 'reporte-olp', company: 'ONELATAM', views: ['OLP_InventarioB1SLQuery'], hash: HASH }],
      skipped: [],
    });
  });

  it('omite filas que no cumplen las reglas (falla cerrado)', () => {
    const result = buildReportConfigBody(
      [
        view('MalaB1SLQuery', 'ONELATAM', { fieldsJson: 'no es json' }),
        view('OrdenMaloB1SLQuery', 'ONELATAM', { orderBy: 'Otro' }),
        view('OLP_InventarioB1SLQuery', 'ONELATAM'),
      ],
      [
        user('hash-malo', 'ONELATAM', ['OLP_InventarioB1SLQuery'], { passwordHash: 'texto' }),
        user('Repetido', 'ONELATAM', ['OLP_InventarioB1SLQuery']),
        user('repetido', 'ONELATAM', ['OLP_InventarioB1SLQuery']),
      ]
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.views.map((v) => v.name)).toEqual(['OLP_InventarioB1SLQuery']);
    expect(result.users.map((u) => u.name)).toEqual(['Repetido']);
    expect(result.skipped).toEqual(['vista MalaB1SLQuery', 'vista OrdenMaloB1SLQuery', 'usuario hash-malo', 'usuario repetido']);
  });

  it('más de 200 vistas activas = error (no se envía)', () => {
    const views = Array.from({ length: 201 }, (_, i) => view(`V${i}B1SLQuery`, 'GSS'));
    expect(buildReportConfigBody(views, []).ok).toBe(false);
  });
});

describe('Nexo GSS: columnas de una vista', () => {
  it('lee el formato del contrato y marca los nombres no publicables', () => {
    expect(
      parseViewColumnsResponse({
        value: [
          { name: 'Llave', type: 'nvarchar' },
          { name: 'OnHand', type: '' },
          { name: 'Con espacio', type: 'int' },
          { name: 'Llave', type: 'nvarchar' },
        ],
      })
    ).toEqual([
      { name: 'Llave', type: 'nvarchar', allowed: true },
      { name: 'OnHand', type: '', allowed: true },
      { name: 'Con espacio', type: 'int', allowed: false },
    ]);
    expect(parseViewColumnsResponse({ value: [{ type: 'x' }] })).toBeNull();
    expect(parseViewColumnsResponse({ error: { code: 404 } })).toBeNull();
  });
});

describe('parseServerCatalogResponse', () => {
  const body = {
    views: [{ name: 'OLP_InventarioB1SLQuery', companies: ['ONELATAM'], fields: ['Llave', 'ItemCode'], order: 'Llave' }],
    users: [{ name: 'reporte-inventario-olp', company: 'ONELATAM', views: ['OLP_InventarioB1SLQuery'] }],
  };

  it('reads the views and users configured on the Nexo GSS server', () => {
    expect(parseServerCatalogResponse(body)).toEqual({
      views: [{ ...body.views[0], servers: [] }],
      users: [{ ...body.users[0], servers: [] }],
    });
    expect(parseServerCatalogResponse({ views: [], users: [] })).toEqual({ views: [], users: [] });
  });

  it('rejects unexpected shapes', () => {
    expect(parseServerCatalogResponse(null)).toBeNull();
    expect(parseServerCatalogResponse({ views: [] })).toBeNull();
    expect(parseServerCatalogResponse({ ...body, views: [{ ...body.views[0], name: 'OUSR' }] })).toBeNull();
    expect(parseServerCatalogResponse({ ...body, views: [{ ...body.views[0], fields: 'Llave' }] })).toBeNull();
    expect(parseServerCatalogResponse({ ...body, users: [{ name: '', company: 'ONELATAM', views: [] }] })).toBeNull();
  });

  it('never carries extra properties such as a hash', () => {
    const parsed = parseServerCatalogResponse({ ...body, users: [{ ...body.users[0], hash: 'x' }] });
    expect(parsed?.users[0]).not.toHaveProperty('hash');
  });
});

describe('mergeServerCatalogs', () => {
  const view = { name: 'OLP_InventarioB1SLQuery', companies: ['ONELATAM'], fields: ['Llave'], order: 'Llave', servers: [] };
  const user = { name: 'reporte-inventario-olp', company: 'ONELATAM', views: ['OLP_InventarioB1SLQuery'], servers: [] };

  it('lists each view once with every server that has it, and users only where they exist', () => {
    const merged = mergeServerCatalogs([
      { server: 'Pruebas (.230)', catalog: { views: [view], users: [] } },
      { server: 'Espejo (.09)', catalog: { views: [view], users: [user] } },
    ]);
    expect(merged.views).toEqual([{ ...view, servers: ['Pruebas (.230)', 'Espejo (.09)'] }]);
    expect(merged.users).toEqual([{ ...user, servers: ['Espejo (.09)'] }]);
  });

  it('keeps apart a user that differs between servers', () => {
    const merged = mergeServerCatalogs([
      { server: 'A', catalog: { views: [], users: [user] } },
      { server: 'B', catalog: { views: [], users: [{ ...user, views: ['OLP_IND_VentasB1SLQuery'] }] } },
    ]);
    expect(merged.users.map((u) => u.servers)).toEqual([['A'], ['B']]);
  });
});
