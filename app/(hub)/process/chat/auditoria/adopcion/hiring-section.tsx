"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Center, Collapse, Group, Loader, ScrollArea, SegmentedControl, Select, SimpleGrid, Table, Text, TextInput } from "@mantine/core";
import { IconAlertCircle, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { Bar } from "react-chartjs-2";
import "../../../../../../lib/charts/register";
import { getChartUiColors, mergeChartOptionsForTheme } from "../../../../../../lib/charts/chartColorScheme";
import type { HiringDto } from "../../../../../../lib/agent-audit/hiring-db";
import {
  classifiedShare,
  coverageForFilter,
  hiresByTypeForMonth,
  hiresForFilter,
  runningTotal,
  type StaffTypeFilter,
} from "../../../../../../lib/agent-audit/hiring-model";
import { HIRE_CATEGORIES, ROLE_CATEGORIES, ROLE_CATEGORY_LABELS, type HireCategory, type RoleCategory } from "../../../../../../lib/agent-audit/role-category";
import { brandText } from '../../../../../../lib/brand/config';

/**
 * GROUP HIRING VS AI (requested by Nicolás Rivera, 2026-11-30): monthly hires per company (SAP employee business
 * partners) against cumulative agents and people working with agents; coverage per company and roles with 2+
 * people. Single-person roles are never listed (only totals). THE GATE IS IN THE ENDPOINT.
 */

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const monthLabel = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return `${MONTHS[mm - 1]} ${String(y).slice(2)}`;
};
const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("es-CO"));
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString("es-CO", { maximumFractionDigits: 1 })} %` : "—");

const COMPANY_COLORS: Record<string, [string, string]> = {
  FARMALOGICA: ["#1c7ed6", "#74c0fc"],
  RYAN: ["#e8590c", "#ffa94d"],
  GSS: ["#2b8a3e", "#69db7c"],
  OLP: ["#7048e8", "#b197fc"],
  KELAB: ["#c2255c", "#f783ac"],
  ABAMIA: ["#0c8599", "#66d9e8"],
  MEDITRACK: ["#868e96", "#ced4da"],
};

const TYPE_COLORS: Record<HireCategory, [string, string]> = {
  office: ["#1c7ed6", "#74c0fc"],
  plant: ["#e8590c", "#ffa94d"],
  quality_lab: ["#7048e8", "#b197fc"],
  field_sales: ["#2b8a3e", "#69db7c"],
  unclassified: ["#adb5bd", "#868e96"],
};

const STAFF_FILTER_OPTIONS = [
  { value: "all", label: "Todos" },
  ...ROLE_CATEGORIES.map((c) => ({ value: c, label: ROLE_CATEGORY_LABELS[c] })),
];
const CATEGORY_OPTIONS = ROLE_CATEGORIES.map((c) => ({ value: c, label: ROLE_CATEGORY_LABELS[c] }));
const SOURCE_LABELS = { company: "ajustado (empresa)", all: "ajustado (todas)", rule: "regla" } as const;
const TEXT = {
  staffType: "Tipo de personal",
  barsBy: "Barras por",
  byCompany: "Empresa",
  byType: "Tipo de personal",
  catalogTitle: "Catálogo de cargos",
  catalogHint:
    "Tipo de personal de cada cargo de la base de Talento Humano. Por defecto lo sugiere una regla sobre el nombre del cargo; cámbielo aquí y aplica a cobertura, cargos y contrataciones. Los cargos de una sola persona aparecen sin conteo.",
  catalogSearch: "Buscar cargo",
  catalogAllCompanies: "Aplicar a todas las empresas",
  catalogThisCompany: "Solo esta empresa",
  catalogReset: "Volver a la regla",
  catalogSaveError: "No se pudo guardar la categoría del cargo.",
  officeCoverage: "Cobertura personal administrativo",
};

const ROLES_HINT_START =
  "Cargos con 2 o más personas por empresa y área. Primero los de oficina; los operativos o de planta (producción, mantenimiento, microbiología, inspección, ventas de campo…) van al final. «Usan IA» = escribieron a un agente en los últimos";
export default function HiringSection({ companyId, refreshKey, dark }: { companyId: string | null; refreshKey: number; dark: boolean }) {
  const [data, setData] = useState<HiringDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [staffType, setStaffType] = useState<StaffTypeFilter>("all");
  const [barsBy, setBarsBy] = useState<"company" | "type">("type");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogScopeAll, setCatalogScopeAll] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams();
    if (companyId) qs.set("empresa", companyId);
    if (refreshKey > 0) qs.set("refrescar", "1");
    if (reloadKey === 0) setData(null);
    fetch(`/api/chat/auditoria/adopcion/hiring?${qs}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error ?? "No se pudo cargar la contratación del grupo.");
        if (alive) {
          setData(j);
          setError(null);
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [companyId, refreshKey, reloadKey]);

  const saveCategory = useCallback(
    async (company: string, role: string, category: RoleCategory | null, targetKey?: string) => {
      const id = `${company}|${role}`;
      setSaving(id);
      setSaveError(null);
      try {
        const r = await fetch("/api/chat/auditoria/adopcion/role-category", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyKey: targetKey ?? (catalogScopeAll ? "*" : company), role, category }),
        });
        const j = await r.json().catch(() => null);
        if (!r.ok) throw new Error(j?.error ?? TEXT.catalogSaveError);
        setReloadKey((k) => k + 1);
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(null);
      }
    },
    [catalogScopeAll],
  );

  const ui = getChartUiColors(dark);
  const label = useMemo(() => new Map((data?.companies ?? []).map((c) => [c.key, c.label])), [data]);

  const chart = useMemo(() => {
    if (!data) return null;
    const s = data.series;
    const keys = data.companies.filter((c) => c.sapAvailable).map((c) => c.key);
    const approx = s.map((p) => p.agentsApprox);
    const line = (color: string) => ({ type: "line" as const, borderColor: color, backgroundColor: color, borderWidth: 2.5, pointRadius: 2, yAxisID: "y1", spanGaps: true });
    const typed = s.map((p) => hiresByTypeForMonth(p, keys));
    const filtered = typed.map((t) => hiresForFilter(t, staffType) ?? 0);
    const types: HireCategory[] = staffType === "all" ? HIRE_CATEGORIES : [staffType];
    const bars =
      barsBy === "company"
        ? data.companies.map((c) => ({
            type: "bar" as const,
            label: `Contrataciones ${c.label}${c.sapAvailable ? "" : " (sin datos de SAP)"}`,
            data: s.map((p) => hiresForFilter(p.hiresByType?.[c.key], staffType)),
            backgroundColor: (COMPANY_COLORS[c.key] ?? ["#868e96", "#ced4da"])[dark ? 1 : 0],
            stack: "hires",
            yAxisID: "y",
            order: 5,
          }))
        : types.map((t) => ({
            type: "bar" as const,
            label: `Contrataciones ${ROLE_CATEGORY_LABELS[t].toLowerCase()}`,
            data: typed.map((x) => x[t]),
            backgroundColor: TYPE_COLORS[t][dark ? 1 : 0],
            stack: "hires",
            yAxisID: "y",
            order: 5,
          }));
    const filterLabel = staffType === "all" ? "" : ` (${ROLE_CATEGORY_LABELS[staffType].toLowerCase()})`;
    return {
      labels: s.map((p) => monthLabel(p.month)),
      datasets: [
        ...bars,
        { ...line(dark ? "#e9ecef" : "#343a40"), label: `Contrataciones acumuladas${filterLabel}`, data: runningTotal(filtered), order: 1 },
        ...(staffType === "office"
          ? []
          : [
              {
                ...line(dark ? "#74c0fc" : "#1971c2"),
                borderDash: [4, 3],
                label: "Contrataciones administrativas acumuladas",
                data: runningTotal(typed.map((t) => t.office)),
                order: 1,
              },
            ]),
        {
          ...line(dark ? "#ffd43b" : "#f08c00"),
          label: "Agentes de IA acumulados (punteado = aproximado, flota)",
          data: s.map((p) => p.cumulativeAgents),
          segment: { borderDash: (ctx: { p1DataIndex: number }) => (approx[ctx.p1DataIndex] ? [6, 4] : undefined) },
          order: 1,
        },
        { ...line(dark ? "#51cf66" : "#2f9e44"), label: "Personas que trabajan con agentes (acumulado)", data: s.map((p) => p.cumulativePeopleAi), order: 1 },
      ],
    };
  }, [data, dark, staffType, barsBy]);

  const typedCoverage = useMemo(() => {
    const rows = data?.coverageByType;
    if (!rows) return null;
    const byCompany = coverageForFilter(rows, staffType);
    const sum = (list: { people: number; withAgent: number }[]) => ({
      people: list.reduce((a, r) => a + r.people, 0),
      withAgent: list.reduce((a, r) => a + r.withAgent, 0),
    });
    const office = sum(rows.filter((r) => r.category === "office"));
    const companies = [...new Set(rows.map((r) => r.companyKey))].sort();
    return { rows, byCompany, total: sum(byCompany), office, companies };
  }, [data, staffType]);

  const options = useMemo(
    () =>
      mergeChartOptionsForTheme<"bar">(
        {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { position: "bottom", labels: { boxWidth: 12 } },
            tooltip: { filter: (it) => it.parsed.y !== null && !(it.dataset.type === "bar" && it.parsed.y === 0) },
          },
          scales: {
            x: { stacked: true, grid: { display: false }, ticks: { color: ui.label, maxRotation: 0, autoSkipPadding: 8 } },
            y: { stacked: true, beginAtZero: true, grid: { color: ui.grid }, ticks: { color: ui.label }, title: { display: true, text: "Contrataciones del mes", color: ui.label } },
            y1: { position: "right", beginAtZero: true, grid: { display: false }, ticks: { color: ui.label }, title: { display: true, text: "Acumulado", color: ui.label } },
          },
        },
        dark,
      ),
    [dark, ui],
  );

  if (error)
    return (
      <Alert color="red" radius="md" icon={<IconAlertCircle size={18} />} mb="md">
        {error}
      </Alert>
    );
  if (!data || !chart)
    return (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );

  const last = data.series[data.series.length - 1];
  const cov = data.coverage;
  const missingSap = data.companies.filter((c) => !c.sapAvailable).map((c) => c.label);
  const share = classifiedShare(
    data.series,
    data.companies.filter((c) => c.sapAvailable).map((c) => c.key),
  );
  const officeCov = typedCoverage?.office;
  const roles = staffType === "all" ? data.roles : data.roles.filter((r) => r.category === staffType);
  const singles = staffType === "all" ? data.singleRoles : data.singleRoles.filter((r) => r.category === staffType);
  const q = catalogQuery.trim().toUpperCase();
  const catalog = data.roleCatalog.filter((r) => (staffType === "all" || r.category === staffType) && (!q || r.role.includes(q)));

  return (
    <>
      <Group mb="md" gap="md" align="flex-end">
        <div>
          <Text size="xs" c="dimmed" mb={4}>
            {TEXT.staffType}
          </Text>
          <SegmentedControl size="xs" value={staffType} onChange={(v) => setStaffType(v as StaffTypeFilter)} data={STAFF_FILTER_OPTIONS} />
        </div>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="sm" mb="md">
        {[
          { t: "Contrataciones desde ene 2025", v: num(last?.cumulativeHires), s: "socios de negocio empleados en SAP" },
          { t: "Agentes de IA", v: num(last?.cumulativeAgents), s: last?.agentsApprox ? "aproximado (flota)" : brandText("catálogo de SynerLink") },
          { t: "Personas que trabajan con agentes", v: num(last?.cumulativePeopleAi), s: "han escrito a un agente" },
          { t: "Cobertura con agente (nómina)", v: cov ? pct(cov.total.withAgent, cov.total.people) : "—", s: cov ? `${num(cov.total.withAgent)} de ${num(cov.total.people)} personas` : "base de Talento Humano no disponible" },
          {
            t: TEXT.officeCoverage,
            v: officeCov ? pct(officeCov.withAgent, officeCov.people) : "—",
            s: officeCov ? `${num(officeCov.withAgent)} de ${num(officeCov.people)} administrativos` : "base de Talento Humano no disponible",
          },
        ].map((x) => (
          <Card key={x.t} withBorder radius="md" padding="sm" className="chat-surface">
            <Text size="xs" c="dimmed">
              {x.t}
            </Text>
            <Text fw={800} size="xl">
              {x.v}
            </Text>
            <Text size="xs" c="dimmed">
              {x.s}
            </Text>
          </Card>
        ))}
      </SimpleGrid>

      <Card withBorder radius="md" padding="md" mb="md" className="chat-surface">
        <Text fw={600} size="sm">
          Cómo crece la contratación del grupo vs cómo crece la IA
        </Text>
        <Group justify="space-between" align="flex-start" mb="sm" gap="sm">
          <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 240 }}>
            Barras: contrataciones por mes (socios de negocio del grupo de empleados creados en SAP ese mes, sin los días de carga
            inicial), por empresa o por tipo de personal. El tipo sale del cargo en la base de Talento Humano, cruzando la cédula del
            socio de negocio con la de la base (solo en el servidor). Líneas: acumulados desde ene 2025.
          </Text>
          <Group gap={6} align="center">
            <Text size="xs" c="dimmed">
              {TEXT.barsBy}
            </Text>
            <SegmentedControl
              size="xs"
              value={barsBy}
              onChange={(v) => setBarsBy(v as "company" | "type")}
              data={[
                { value: "type", label: TEXT.byType },
                { value: "company", label: TEXT.byCompany },
              ]}
            />
          </Group>
        </Group>
        <div style={{ position: "relative", height: 400 }}>
          <Bar data={chart as never} options={options} />
        </div>
        <Text size="xs" c="dimmed" mt="xs">
          GSS, OLP, Kelab y Abamia solo registran desde su arranque en SAP; Meditrack casi no registra empleados. SAP no registra
          retiros (salvo Farmalógica, que congela), así que son contrataciones, no planta neta. Los agentes antes de sep 2026 son
          aproximados según la flota de Telegram (línea punteada).
          {missingSap.length ? ` Sin datos de SAP en esta consulta: ${missingSap.join(", ")}.` : ""}
          {share.total > 0
            ? ` Clasificadas por tipo: ${pct(share.classified, share.total)} (${num(share.classified)} de ${num(share.total)}); el resto («Sin clasificar») son retirados que ya no están en la base o socios sin cédula.`
            : ""}
        </Text>
      </Card>

      <Card withBorder radius="md" padding="md" mb="md" className="chat-surface">
        <Text fw={600} size="sm" mb={2}>
          Cobertura por empresa (hoy)
        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          Personas en nómina (BASE PERSONAL de Talento Humano) frente a personas con un agente asignado, cruzadas por correo.
        </Text>
        {!cov || !typedCoverage ? (
          <Text size="sm" c="dimmed">
            La base de Talento Humano no respondió.
          </Text>
        ) : (
          <ScrollArea>
            <Table striped withTableBorder fz="sm" miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Empresa</Table.Th>
                  {(staffType === "all" ? ROLE_CATEGORIES : [staffType]).map((c) => (
                    <Table.Th key={c} ta="right">
                      {ROLE_CATEGORY_LABELS[c]}
                    </Table.Th>
                  ))}
                  <Table.Th ta="right">{staffType === "all" ? "Total" : "Cobertura"}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {typedCoverage.byCompany.map((r) => (
                  <Table.Tr key={r.companyKey}>
                    <Table.Td>{label.get(r.companyKey) ?? r.companyKey}</Table.Td>
                    {(staffType === "all" ? ROLE_CATEGORIES : [staffType]).map((c) => {
                      const cell = typedCoverage.rows.find((x) => x.companyKey === r.companyKey && x.category === c);
                      return (
                        <Table.Td key={c} ta="right">
                          {cell ? `${num(cell.withAgent)} / ${num(cell.people)} · ${pct(cell.withAgent, cell.people)}` : "—"}
                        </Table.Td>
                      );
                    })}
                    <Table.Td ta="right" fw={600}>
                      {`${num(r.withAgent)} / ${num(r.people)} · ${pct(r.withAgent, r.people)}`}
                    </Table.Td>
                  </Table.Tr>
                ))}
                <Table.Tr fw={700}>
                  <Table.Td>Total</Table.Td>
                  {(staffType === "all" ? ROLE_CATEGORIES : [staffType]).map((c) => {
                    const list = typedCoverage.rows.filter((x) => x.category === c);
                    const people = list.reduce((a, x) => a + x.people, 0);
                    const withAgent = list.reduce((a, x) => a + x.withAgent, 0);
                    return (
                      <Table.Td key={c} ta="right">
                        {`${num(withAgent)} / ${num(people)} · ${pct(withAgent, people)}`}
                      </Table.Td>
                    );
                  })}
                  <Table.Td ta="right">{`${num(typedCoverage.total.withAgent)} / ${num(typedCoverage.total.people)} · ${pct(typedCoverage.total.withAgent, typedCoverage.total.people)}`}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
            <Text size="xs" c="dimmed" mt={4}>
              Cada celda: con agente / personas · cobertura. Sobre toda la nómina: {pct(cov.total.withAgent, cov.total.people)}; sobre el
              personal administrativo: {typedCoverage.office.people ? pct(typedCoverage.office.withAgent, typedCoverage.office.people) : "—"}.
            </Text>
            {cov.outsideBase > 0 && (
              <Text size="xs" c="dimmed" mt={4}>
                Además, {num(cov.outsideBase)} personas con agente no aparecen en la base de Talento Humano.
              </Text>
            )}
          </ScrollArea>
        )}
      </Card>

      <Card withBorder radius="md" padding="md" mb="md" className="chat-surface">
        <Text fw={600} size="sm" mb={2}>
          Cargos con varias personas: oportunidad de cobertura con agentes
        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          {ROLES_HINT_START}
          {data.aiRecentDays} días. Los cargos de una sola persona no se listan.
        </Text>
        {!cov ? (
          <Text size="sm" c="dimmed">
            La base de Talento Humano no respondió.
          </Text>
        ) : (
          <ScrollArea h={460}>
            <Table striped withTableBorder stickyHeader fz="sm" miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th>Área</Table.Th>
                  <Table.Th>Cargo</Table.Th>
                  <Table.Th ta="right">Personas</Table.Th>
                  <Table.Th ta="right">Con agente</Table.Th>
                  <Table.Th ta="right">Usan IA</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {roles.map((r) => (
                  <Table.Tr key={`${r.companyKey}|${r.area}|${r.role}`}>
                    <Table.Td>{label.get(r.companyKey) ?? r.companyKey}</Table.Td>
                    <Table.Td>{r.area}</Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <span>{r.role}</span>
                        {r.category !== "office" && (
                          <Badge size="xs" variant="light" color="gray">
                            {ROLE_CATEGORY_LABELS[r.category]}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td ta="right">{num(r.people)}</Table.Td>
                    <Table.Td ta="right">{num(r.withAgent)}</Table.Td>
                    <Table.Td ta="right">{num(r.usingAi)}</Table.Td>
                  </Table.Tr>
                ))}
                {singles.map((s) => (
                  <Table.Tr key={`single|${s.companyKey}|${s.category}`} fs="italic">
                    <Table.Td>{label.get(s.companyKey) ?? s.companyKey}</Table.Td>
                    <Table.Td>—</Table.Td>
                    <Table.Td>
                      {`Cargos unipersonales · ${ROLE_CATEGORY_LABELS[s.category].toLowerCase()} (${num(s.roles)} cargos)`}
                    </Table.Td>
                    <Table.Td ta="right">{num(s.roles)}</Table.Td>
                    <Table.Td ta="right">{num(s.withAgent)}</Table.Td>
                    <Table.Td ta="right">{num(s.usingAi)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>
      <Card withBorder radius="md" padding="md" mb="md" className="chat-surface">
        <Group justify="space-between" style={{ cursor: "pointer" }} onClick={() => setCatalogOpen((o) => !o)}>
          <Text fw={600} size="sm">
            {`${TEXT.catalogTitle} (${num(data.roleCatalog.length)})`}
          </Text>
          {catalogOpen ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
        </Group>
        <Collapse in={catalogOpen}>
          <Text size="xs" c="dimmed" mt={4} mb="sm">
            {TEXT.catalogHint}
          </Text>
          <Group mb="sm" gap="sm" align="flex-end">
            <TextInput size="xs" placeholder={TEXT.catalogSearch} value={catalogQuery} onChange={(e) => setCatalogQuery(e.currentTarget.value)} />
            {data.canEditAllCompanies && (
              <SegmentedControl
                size="xs"
                value={catalogScopeAll ? "all" : "company"}
                onChange={(v) => setCatalogScopeAll(v === "all")}
                data={[
                  { value: "company", label: TEXT.catalogThisCompany },
                  { value: "all", label: TEXT.catalogAllCompanies },
                ]}
              />
            )}
          </Group>
          {saveError && (
            <Alert color="red" radius="md" mb="sm" icon={<IconAlertCircle size={16} />}>
              {saveError}
            </Alert>
          )}
          <ScrollArea h={420}>
            <Table striped withTableBorder stickyHeader fz="sm" miw={720}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Cargo</Table.Th>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th ta="right">Personas</Table.Th>
                  <Table.Th>Sugerida</Table.Th>
                  <Table.Th>Categoría</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {catalog.map((r) => {
                  const id = `${r.companyKey}|${r.role}`;
                  return (
                    <Table.Tr key={id}>
                      <Table.Td>{r.role}</Table.Td>
                      <Table.Td>{label.get(r.companyKey) ?? r.companyKey}</Table.Td>
                      <Table.Td ta="right">{r.people === null ? "" : num(r.people)}</Table.Td>
                      <Table.Td>{ROLE_CATEGORY_LABELS[r.suggested]}</Table.Td>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Select
                            size="xs"
                            w={190}
                            data={CATEGORY_OPTIONS}
                            value={r.category}
                            allowDeselect={false}
                            disabled={saving === id}
                            onChange={(v) => v && v !== r.category && saveCategory(r.companyKey, r.role, v as RoleCategory)}
                          />
                          {(r.source === "company" || (r.source === "all" && data.canEditAllCompanies)) && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              disabled={saving === id}
                              onClick={() => saveCategory(r.companyKey, r.role, null, r.source === "all" ? "*" : r.companyKey)}
                              title={SOURCE_LABELS[r.source]}
                            >
                              {TEXT.catalogReset}
                            </Button>
                          )}
                          {saving === id && <Loader size="xs" />}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Collapse>
      </Card>
      <Text size="xs" c="dimmed" mb="lg">
        Datos de contratación y cobertura leídos: {new Date(data.generatedAt).toLocaleString("es-CO")} (se guardan unas horas).
      </Text>
    </>
  );
}
