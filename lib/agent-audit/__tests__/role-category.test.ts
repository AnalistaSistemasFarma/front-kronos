import { describe, expect, it } from "vitest";
import {
  RoleCategoryResolver,
  defaultRoleCategory,
  normalizeTaxId,
  parseRoleCategoryInput,
} from "../role-category";
import {
  classifiedShare,
  coverageByCompanyAndType,
  coverageForFilter,
  hiresByMonthAndType,
  hiresForFilter,
  buildMonthlySeries,
  roleCatalog,
  roleOpportunities,
  runningTotal,
  type BasePerson,
} from "../hiring-model";
import { rolesByIdFromSheet } from "../../portal/base-personal";

// Staff type by role (Nicolás Rivera, 2026-12-03). All people and IDs below are made up.

describe("defaultRoleCategory", () => {
  it.each([
    ["Gerente de Calidad", "office"],
    ["JEFE DE PRODUCCIÓN", "plant"],
    ["Coordinador de mantenimiento", "plant"],
    ["Director financiero", "office"],
    ["Operario de envase", "plant"],
    ["Auxiliar de bodega", "plant"],
    ["Técnico de servicios generales", "plant"],
    ["Analista de microbiología", "quality_lab"],
    ["Inspector de calidad", "quality_lab"],
    ["Analista de asuntos regulatorios", "quality_lab"],
    ["Analista de química", "quality_lab"],
    ["Representante de ventas", "field_sales"],
    ["KAM institucional", "field_sales"],
    ["Ingeniero biomédico", "field_sales"],
    ["Analista contable", "office"],
    ["Auxiliar de tesorería", "office"],
    ["Asistente de gerencia", "office"],
  ])("%s → %s", (role, expected) => {
    expect(defaultRoleCategory(role)).toBe(expected);
  });

  it("matches KAM only as a word", () => {
    expect(defaultRoleCategory("ANALISTA KAMBIO")).toBe("office");
  });
});

describe("RoleCategoryResolver", () => {
  const resolver = new RoleCategoryResolver([
    { companyKey: "*", role: "auxiliar de tesoreria", category: "plant" },
    { companyKey: "GSS", role: "AUXILIAR DE TESORERÍA", category: "field_sales" },
    { companyKey: "GSS", role: "X", category: "bogus" as never },
  ]);
  it("specific company beats '*', which beats the rule", () => {
    expect(resolver.resolve("GSS", "Auxiliar de tesorería")).toEqual({ category: "field_sales", source: "company" });
    expect(resolver.resolve("RYAN", "AUXILIAR DE TESORERIA")).toEqual({ category: "plant", source: "all" });
    expect(resolver.resolve("RYAN", "Operario")).toEqual({ category: "plant", source: "rule" });
    expect(resolver.resolve("GSS", "X")).toEqual({ category: "office", source: "rule" });
  });
});

describe("normalizeTaxId", () => {
  it.each([
    ["1.010.101.010", "1010101010"],
    ["1010101010", "1010101010"],
    [" 1010101010 ", "1010101010"],
    ["900.123.456-7", "900123456"],
    ["900123456 - 7", "900123456"],
    ["CC 1010101010", "1010101010"],
    ["0012345678", "12345678"],
    [1010101010, "1010101010"],
    ["", ""],
    [null, ""],
    ["123", ""],
    ["PE1234567", "1234567"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizeTaxId(raw)).toBe(expected);
  });
});

describe("parseRoleCategoryInput", () => {
  it("accepts a valid body and normalizes the role", () => {
    expect(parseRoleCategoryInput({ companyKey: "GSS", role: "Analista contable", category: "office" })).toEqual({
      ok: true,
      value: { companyKey: "GSS", role: "ANALISTA CONTABLE", category: "office" },
    });
    expect(parseRoleCategoryInput({ companyKey: "*", role: "x", category: null })).toMatchObject({ ok: true });
  });
  it.each([
    [null],
    [[]],
    [{ companyKey: "GSS", role: "A", category: "office", extra: 1 }],
    [{ companyKey: "gss", role: "A", category: "office" }],
    [{ companyKey: "GSS'; DROP", role: "A", category: "office" }],
    [{ companyKey: "GSS", role: "", category: "office" }],
    [{ companyKey: "GSS", role: "A".repeat(201), category: "office" }],
    [{ companyKey: "GSS", role: "A", category: "admin" }],
    [{ companyKey: "GSS", role: "A" }],
  ])("rejects %j", (body) => {
    expect(parseRoleCategoryInput(body).ok).toBe(false);
  });
});

const p = (empresa: string, cargo: string, correo: string): BasePerson => ({ empresa, area: "X", cargo, correo });

describe("aggregations by staff type", () => {
  const base = [
    p("GSS", "Analista contable", "a@x.com"),
    p("GSS", "Analista contable", "b@x.com"),
    p("GSS", "Operario", "c@x.com"),
    p("Farmalogica S.A.", "Analista de microbiologia", "d@x.com"),
    p("Farmalogica S.A.", "Gerente general", "e@x.com"),
  ];
  const agents = new Set(["a@x.com", "e@x.com"]);

  it("covers per company and type and filters it", () => {
    const rows = coverageByCompanyAndType(base, agents);
    expect(rows).toEqual([
      { companyKey: "FARMALOGICA", category: "office", people: 1, withAgent: 1 },
      { companyKey: "FARMALOGICA", category: "quality_lab", people: 1, withAgent: 0 },
      { companyKey: "GSS", category: "office", people: 2, withAgent: 1 },
      { companyKey: "GSS", category: "plant", people: 1, withAgent: 0 },
    ]);
    expect(coverageForFilter(rows, "office")).toEqual([
      { companyKey: "GSS", people: 2, withAgent: 1 },
      { companyKey: "FARMALOGICA", people: 1, withAgent: 1 },
    ]);
    expect(coverageForFilter(rows, "all").map((r) => r.people)).toEqual([3, 2]);
  });

  it("applies catalog overrides to coverage and roles", () => {
    const resolver = new RoleCategoryResolver([{ companyKey: "GSS", role: "ANALISTA CONTABLE", category: "field_sales" }]);
    const rows = coverageByCompanyAndType(base, agents, resolver);
    expect(rows.find((r) => r.companyKey === "GSS" && r.category === "field_sales")?.people).toBe(2);
    const { roles, singles } = roleOpportunities(base, agents, new Set(), resolver);
    expect(roles.map((r) => [r.role, r.category, r.operational])).toEqual([["ANALISTA CONTABLE", "field_sales", true]]);
    expect(singles.map((s) => [s.companyKey, s.category, s.roles]).sort()).toEqual([
      ["FARMALOGICA", "office", 1],
      ["FARMALOGICA", "quality_lab", 1],
      ["GSS", "plant", 1],
    ]);
  });

  it("lists the role catalog without counts for single-person roles", () => {
    const resolver = new RoleCategoryResolver([{ companyKey: "*", role: "OPERARIO", category: "quality_lab" }]);
    const cat = roleCatalog(base, resolver);
    expect(cat).toEqual([
      { companyKey: "FARMALOGICA", role: "ANALISTA DE MICROBIOLOGIA", people: null, suggested: "quality_lab", category: "quality_lab", source: "rule" },
      { companyKey: "FARMALOGICA", role: "GERENTE GENERAL", people: null, suggested: "office", category: "office", source: "rule" },
      { companyKey: "GSS", role: "ANALISTA CONTABLE", people: 2, suggested: "office", category: "office", source: "rule" },
      { companyKey: "GSS", role: "OPERARIO", people: null, suggested: "plant", category: "quality_lab", source: "all" },
    ]);
    expect(JSON.stringify(cat)).not.toContain("@");
  });
});

describe("hires by staff type", () => {
  const resolver = new RoleCategoryResolver();
  const records = [
    { date: "2026-03-05", roleCompanyKey: "GSS", role: "OPERARIO" }, // initial load day of GSS
    { date: "2026-03-10", roleCompanyKey: "GSS", role: "OPERARIO" },
    { date: "2026-03-11T00:00:00Z", roleCompanyKey: "GSS", role: "ANALISTA CONTABLE" },
    { date: "2026-04-01", roleCompanyKey: null, role: null },
    { date: "2024-12-01", roleCompanyKey: "GSS", role: "OPERARIO" },
  ];

  it("counts per month and type with the same exclusions", () => {
    const got = hiresByMonthAndType(records, "GSS", resolver);
    expect(got["2026-03"]).toEqual({ office: 1, plant: 1, quality_lab: 0, field_sales: 0, unclassified: 0 });
    expect(got["2026-04"].unclassified).toBe(1);
    expect(Object.keys(got).sort()).toEqual(["2026-03", "2026-04"]);
  });

  it("feeds the series, the filter and the classified share", () => {
    const typed = hiresByMonthAndType(records, "GSS", resolver);
    const series = buildMonthlySeries(["2026-03", "2026-04"], { GSS: { "2026-03": 2, "2026-04": 1 }, KELAB: null }, [], [], { GSS: typed, KELAB: null });
    expect(series[0].hiresByType.KELAB).toBeNull();
    expect(hiresForFilter(series[0].hiresByType.GSS, "all")).toBe(2);
    expect(hiresForFilter(series[0].hiresByType.GSS, "office")).toBe(1);
    expect(hiresForFilter(series[1].hiresByType.GSS, "office")).toBe(0);
    expect(hiresForFilter(null, "office")).toBeNull();
    expect(classifiedShare(series, ["GSS", "KELAB"])).toEqual({ total: 3, classified: 2 });
    expect(runningTotal([1, null, 2])).toEqual([1, 1, 3]);
  });
});

describe("rolesByIdFromSheet", () => {
  const header = ["Empresa", "Cédula", "Apellidos y Nombres", "Área / Dependencia", "Cargo", "Correo corporativo", "Estado Activo SI/ NO"];
  it("maps normalized IDs to company and role; active rows win", () => {
    const map = rolesByIdFromSheet([
      header,
      ["GSS", "1.010.101.010", "PERSONA UNO", "TI", "ANALISTA", "", "SI"],
      ["Ryan", 2020202020, "PERSONA DOS", "PRODUCCION", "OPERARIO", "", "NO"],
      ["Ryan", "2020202020", "PERSONA DOS", "PRODUCCION", "AUXILIAR DE PRODUCCION", "", "SI"],
      ["Ryan", "3030303030", "PERSONA TRES", "X", "", "", "SI"],
      ["Ryan", "", "PERSONA CUATRO", "X", "ANALISTA", "", "SI"],
    ]);
    expect([...map.entries()]).toEqual([
      ["1010101010", { empresa: "GSS", cargo: "ANALISTA" }],
      ["2020202020", { empresa: "Ryan", cargo: "AUXILIAR DE PRODUCCION" }],
    ]);
  });
  it("is empty without an ID column", () => {
    expect(rolesByIdFromSheet([["Empresa", "Apellidos y Nombres", "Área", "Cargo", "Correo"], ["GSS", "A", "B", "C", ""]]).size).toBe(0);
  });
});
