import { describe, expect, it } from "vitest";
import {
  agentsCumulative,
  buildMonthlySeries,
  coverageByCompany,
  cumulativeByMonth,
  hiresByMonth,
  isOperationalRole,
  monthRange,
  roleOpportunities,
  type BasePerson,
} from "../hiring-model";

describe("monthRange", () => {
  it("crosses the year", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
});

describe("hiresByMonth", () => {
  it("leaves out the initial-load days of the company", () => {
    const dates = ["2026-03-05T00:00:00Z", "2026-03-06", "2026-03-06", "2026-03-10", "2026-04-01"];
    expect(hiresByMonth(dates, "GSS")).toEqual({ "2026-03": 1, "2026-04": 1 });
    // Another company keeps those days.
    expect(hiresByMonth(dates, "FARMALOGICA")).toEqual({ "2026-03": 4, "2026-04": 1 });
  });
  it("ignores months before the start", () => {
    expect(hiresByMonth(["2024-12-31", "2025-01-01"], "RYAN")).toEqual({ "2025-01": 1 });
  });
});

describe("cumulative series", () => {
  it("counts events up to the end of each month", () => {
    expect(cumulativeByMonth(["2026-09", "2026-10", "2026-11"], ["2026-08-01", "2026-10-03", "2026-10-30", "2026-11-02"])).toEqual([1, 3, 4]);
  });

  it("mixes the fleet constant with the DB catalog", () => {
    const months = ["2026-03", "2026-04", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
    const db = [...Array(30).fill("2026-09-15"), ...Array(30).fill("2026-10-02")];
    const got = agentsCumulative(months, db);
    expect(got).toEqual([
      { value: null, approx: false },
      { value: 11, approx: true },
      { value: 35, approx: true },
      { value: 49, approx: true }, // DB 30 < fleet 49
      { value: 60, approx: false }, // DB 60 > fleet 54
      { value: 66, approx: true }, // DB 60 < fleet 66
      { value: 66, approx: true }, // fleet carried forward
    ]);
  });

  it("builds stacked hires and cumulative hires; companies without SAP data stay null", () => {
    const series = buildMonthlySeries(
      ["2025-01", "2025-02"],
      { RYAN: { "2025-01": 2, "2025-02": 1 }, GSS: { "2025-02": 3 }, KELAB: null },
      [],
      ["2025-02-10"],
    );
    expect(series[0]).toMatchObject({ totalHires: 2, cumulativeHires: 2, hires: { RYAN: 2, GSS: 0, KELAB: null }, cumulativePeopleAi: 0 });
    expect(series[1]).toMatchObject({ totalHires: 4, cumulativeHires: 6, cumulativePeopleAi: 1, cumulativeAgents: null });
  });
});

const p = (empresa: string, area: string, cargo: string, correo: string): BasePerson => ({ empresa, area, cargo, correo });

describe("coverage and roles", () => {
  const base = [
    p("GSS", "Tecnología", "Analista de sistemas", "a@x.com"),
    p("GSS", "Tecnologia", "ANALISTA DE SISTEMAS", "B@x.com"),
    p("GSS", "Gerencia", "Gerente general", "c@x.com"),
    p("Farmalogica S.A.", "Producción", "Operario", "d@x.com"),
    p("Farmalogica S.A.", "Producción", "Operario", "e@x.com"),
    p("Farmalogica S.A.", "Producción", "Operario", "f@x.com"),
  ];
  const agents = new Set(["b@x.com", "c@x.com", "z@x.com"]);
  const ai = new Set(["a@x.com", "c@x.com"]);

  it("counts people with an agent per company and outside the base", () => {
    const cov = coverageByCompany(base, agents);
    expect(cov.rows).toEqual([
      { companyKey: "GSS", people: 3, withAgent: 2 },
      { companyKey: "FARMALOGICA", people: 3, withAgent: 0 },
    ]);
    expect(cov.outsideBase).toBe(1);
  });

  it("never lists single-person roles and puts office roles first", () => {
    const { roles, singles } = roleOpportunities(base, agents, ai);
    expect(roles.map((r) => [r.companyKey, r.role, r.people, r.withAgent, r.usingAi, r.operational])).toEqual([
      ["GSS", "ANALISTA DE SISTEMAS", 2, 1, 1, false],
      ["FARMALOGICA", "OPERARIO", 3, 0, 0, true],
    ]);
    expect(roles.some((r) => r.role === "GERENTE GENERAL")).toBe(false);
    expect(singles).toEqual([{ companyKey: "GSS", category: "office", roles: 1, withAgent: 1, usingAi: 1 }]);
  });

  it("flags plant roles by keyword", () => {
    expect(isOperationalRole("Control de calidad", "Analista de microbiología")).toBe(true);
    expect(isOperationalRole("Contabilidad", "Auxiliar contable")).toBe(false);
  });
});
