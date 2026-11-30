"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Card, Center, Group, Loader, ScrollArea, SimpleGrid, Table, Text } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { Bar } from "react-chartjs-2";
import "../../../../../../lib/charts/register";
import { getChartUiColors, mergeChartOptionsForTheme } from "../../../../../../lib/charts/chartColorScheme";
import type { HiringDto } from "../../../../../../lib/agent-audit/hiring-db";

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


const ROLES_HINT_START =
  "Cargos con 2 o más personas por empresa y área. Primero los de oficina; los operativos o de planta (producción, mantenimiento, microbiología, inspección, ventas de campo…) van al final. «Usan IA» = escribieron a un agente en los últimos";
export default function HiringSection({ companyId, refreshKey, dark }: { companyId: string | null; refreshKey: number; dark: boolean }) {
  const [data, setData] = useState<HiringDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams();
    if (companyId) qs.set("empresa", companyId);
    if (refreshKey > 0) qs.set("refrescar", "1");
    setData(null);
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
  }, [companyId, refreshKey]);

  const ui = getChartUiColors(dark);
  const label = useMemo(() => new Map((data?.companies ?? []).map((c) => [c.key, c.label])), [data]);

  const chart = useMemo(() => {
    if (!data) return null;
    const s = data.series;
    const approx = s.map((p) => p.agentsApprox);
    const line = (color: string) => ({ type: "line" as const, borderColor: color, backgroundColor: color, borderWidth: 2.5, pointRadius: 2, yAxisID: "y1", spanGaps: true });
    return {
      labels: s.map((p) => monthLabel(p.month)),
      datasets: [
        ...data.companies.map((c) => ({
          type: "bar" as const,
          label: `Contrataciones ${c.label}${c.sapAvailable ? "" : " (sin datos de SAP)"}`,
          data: s.map((p) => p.hires[c.key]),
          backgroundColor: (COMPANY_COLORS[c.key] ?? ["#868e96", "#ced4da"])[dark ? 1 : 0],
          stack: "hires",
          yAxisID: "y",
          order: 5,
        })),
        { ...line(dark ? "#e9ecef" : "#343a40"), label: "Contrataciones acumuladas", data: s.map((p) => p.cumulativeHires), order: 1 },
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
  }, [data, dark]);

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

  return (
    <>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm" mb="md">
        {[
          { t: "Contrataciones desde ene 2025", v: num(last?.cumulativeHires), s: "socios de negocio empleados en SAP" },
          { t: "Agentes de IA", v: num(last?.cumulativeAgents), s: last?.agentsApprox ? "aproximado (flota)" : "catálogo de SynerLink" },
          { t: "Personas que trabajan con agentes", v: num(last?.cumulativePeopleAi), s: "han escrito a un agente" },
          { t: "Cobertura con agente (nómina)", v: cov ? pct(cov.total.withAgent, cov.total.people) : "—", s: cov ? `${num(cov.total.withAgent)} de ${num(cov.total.people)} personas` : "base de Talento Humano no disponible" },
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
        <Text size="xs" c="dimmed" mb="sm">
          Barras: contrataciones por mes y empresa (socios de negocio del grupo de empleados creados en SAP ese mes, sin los días de
          carga inicial). Líneas: acumulados desde ene 2025.
        </Text>
        <div style={{ position: "relative", height: 400 }}>
          <Bar data={chart as never} options={options} />
        </div>
        <Text size="xs" c="dimmed" mt="xs">
          GSS, OLP, Kelab y Abamia solo registran desde su arranque en SAP; Meditrack casi no registra empleados. SAP no registra
          retiros (salvo Farmalógica, que congela), así que son contrataciones, no planta neta. Los agentes antes de sep 2026 son
          aproximados según la flota de Telegram (línea punteada).
          {missingSap.length ? ` Sin datos de SAP en esta consulta: ${missingSap.join(", ")}.` : ""}
        </Text>
      </Card>

      <Card withBorder radius="md" padding="md" mb="md" className="chat-surface">
        <Text fw={600} size="sm" mb={2}>
          Cobertura por empresa (hoy)
        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          Personas en nómina (BASE PERSONAL de Talento Humano) frente a personas con un agente asignado, cruzadas por correo.
        </Text>
        {!cov ? (
          <Text size="sm" c="dimmed">
            La base de Talento Humano no respondió.
          </Text>
        ) : (
          <ScrollArea>
            <Table striped withTableBorder fz="sm" miw={420}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Empresa</Table.Th>
                  <Table.Th ta="right">Personas en nómina</Table.Th>
                  <Table.Th ta="right">Con agente</Table.Th>
                  <Table.Th ta="right">Cobertura</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {cov.rows.map((r) => (
                  <Table.Tr key={r.companyKey}>
                    <Table.Td>{label.get(r.companyKey) ?? r.companyKey}</Table.Td>
                    <Table.Td ta="right">{num(r.people)}</Table.Td>
                    <Table.Td ta="right">{num(r.withAgent)}</Table.Td>
                    <Table.Td ta="right">{pct(r.withAgent, r.people)}</Table.Td>
                  </Table.Tr>
                ))}
                <Table.Tr fw={700}>
                  <Table.Td>Total</Table.Td>
                  <Table.Td ta="right">{num(cov.total.people)}</Table.Td>
                  <Table.Td ta="right">{num(cov.total.withAgent)}</Table.Td>
                  <Table.Td ta="right">{pct(cov.total.withAgent, cov.total.people)}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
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
                {data.roles.map((r) => (
                  <Table.Tr key={`${r.companyKey}|${r.area}|${r.role}`}>
                    <Table.Td>{label.get(r.companyKey) ?? r.companyKey}</Table.Td>
                    <Table.Td>{r.area}</Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <span>{r.role}</span>
                        {r.operational && (
                          <Badge size="xs" variant="light" color="gray">
                            operativo/planta
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td ta="right">{num(r.people)}</Table.Td>
                    <Table.Td ta="right">{num(r.withAgent)}</Table.Td>
                    <Table.Td ta="right">{num(r.usingAi)}</Table.Td>
                  </Table.Tr>
                ))}
                {data.singleRoles.map((s) => (
                  <Table.Tr key={`single|${s.companyKey}`} fs="italic">
                    <Table.Td>{label.get(s.companyKey) ?? s.companyKey}</Table.Td>
                    <Table.Td>—</Table.Td>
                    <Table.Td>Cargos unipersonales ({num(s.roles)} cargos)</Table.Td>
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
      <Text size="xs" c="dimmed" mb="lg">
        Datos de contratación y cobertura leídos: {new Date(data.generatedAt).toLocaleString("es-CO")} (se guardan unas horas).
      </Text>
    </>
  );
}
