"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Card,
  Center,
  Group,
  Loader,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCpu,
  IconDeviceDesktop,
  IconPlugConnected,
} from "@tabler/icons-react";
import type {
  MachineCapacity,
  MachinesView,
  MachineView,
  Runtime,
} from "../../../../../../lib/agent-audit/machines";
import { brandName } from '../../../../../../lib/brand/config';

/**
 * AGENT AUDIT -> INVENTORY -> MACHINES view: one card per fleet Mac with its
 * RAM gauge, CPU load, agents (colored by runtime, grey when offline) and
 * bridges, a capacity summary and a simple hosts -> agents diagram. The data
 * is refreshed every 10 minutes by scripts/agent-inventory/machine_metrics.py.
 */

const RUNTIME_COLOR: Record<Runtime, string> = {
  "claude-code": "violet",
  openclaw: "teal",
};
const RUNTIME_HEX: Record<Runtime, string> = {
  "claude-code": "#7950f2",
  openclaw: "#12b886",
};
const RUNTIME_LABEL: Record<Runtime, string> = {
  "claude-code": "Claude Code",
  openclaw: "openclaw",
};
const STATUS_LABEL: Record<
  MachineCapacity["status"],
  { text: string; color: string }
> = {
  ok: { text: "Con espacio", color: "green" },
  tight: { text: "Justa", color: "yellow" },
  full: { text: "Llena", color: "red" },
  unreachable: { text: "Sin conexión", color: "gray" },
};
const REFRESH_MS = 60_000;

function gb(bytes: number | null | undefined, digits = 1): string {
  if (bytes === null || bytes === undefined) return "—";
  return `${(bytes / 1024 ** 3).toLocaleString("es-CO", { maximumFractionDigits: digits, minimumFractionDigits: digits })} GB`;
}
function mb(bytes: number): string {
  return `${Math.round(bytes / 1024 ** 2).toLocaleString("es-CO")} MB`;
}
function dateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
function uptimeDays(bootAt: string | null): string {
  if (!bootAt) return "—";
  const d = Math.floor((Date.now() - new Date(bootAt).getTime()) / 86_400_000);
  return `${d} ${d === 1 ? "día" : "días"}`;
}

function RamGauge({ m }: { m: MachineView }) {
  if (!m.memTotalBytes || m.memUsedBytes === null) return null;
  const used = (m.memUsedBytes / m.memTotalBytes) * 100;
  const color = used >= 75 ? "red" : used >= 65 ? "yellow" : "green";
  return (
    <div>
      <Group justify="space-between" gap={4} mb={2}>
        <Text size="xs" c="dimmed">
          RAM usada {gb(m.memUsedBytes)} de {gb(m.memTotalBytes, 0)}
        </Text>
        <Text size="xs" fw={600}>
          libre {gb(m.memTotalBytes - m.memUsedBytes)}
        </Text>
      </Group>
      <div style={{ position: "relative" }}>
        <Progress
          value={Math.min(100, used)}
          color={color}
          size="lg"
          radius="sm"
          aria-label="RAM usada"
        />
        <Tooltip label="Límite: dejar al menos 25 % libre">
          <div
            style={{
              position: "absolute",
              left: "75%",
              top: -3,
              bottom: -3,
              width: 2,
              background: "var(--mantine-color-dark-3)",
            }}
          />
        </Tooltip>
      </div>
    </div>
  );
}

function MachineCard({
  m,
  cap,
}: {
  m: MachineView;
  cap: MachineCapacity | undefined;
}) {
  const status = STATUS_LABEL[cap?.status ?? "unreachable"];
  const cc = m.agents.filter((a) => a.runtime === "claude-code").length;
  const oc = m.agents.length - cc;
  const loadRatio =
    m.load5 !== null && m.cpuCores ? m.load5 / m.cpuCores : null;
  return (
    <Card withBorder radius="md" padding="md" className="chat-surface">
      <Group justify="space-between" wrap="nowrap" mb={4}>
        <Group gap={6} wrap="nowrap">
          <IconDeviceDesktop size={18} />
          <Text fw={700}>{m.label}</Text>
        </Group>
        <Badge color={status.color} variant="light">
          {status.text}
        </Badge>
      </Group>
      <Text size="xs" c="dimmed" mb="xs">
        {[
          m.chip,
          m.cpuCores ? `${m.cpuCores} núcleos` : null,
          m.osVersion ? `macOS ${m.osVersion}` : null,
          `encendida hace ${uptimeDays(m.bootAt)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
        {m.stale && " · dato desactualizado"}
      </Text>

      {!m.reachable ? (
        <Alert color="gray" radius="md" icon={<IconAlertCircle size={16} />}>
          No se pudo leer el equipo{m.error ? `: ${m.error}` : ""}.
        </Alert>
      ) : (
        <Stack gap={8}>
          <RamGauge m={m} />
          <Group gap="lg" wrap="wrap">
            <div>
              <Text size="xs" c="dimmed">
                Carga CPU (5 min)
              </Text>
              <Group gap={4}>
                <IconCpu size={14} />
                <Text
                  size="sm"
                  fw={600}
                  c={loadRatio !== null && loadRatio >= 1 ? "red" : undefined}
                >
                  {m.load5?.toLocaleString("es-CO", {
                    maximumFractionDigits: 2,
                  }) ?? "—"}{" "}
                  / {m.cpuCores ?? "—"}
                </Text>
              </Group>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Agentes
              </Text>
              <Text size="sm" fw={700}>
                {m.agents.length}{" "}
                <Text span size="xs" c="dimmed">
                  ({cc} Claude Code · {oc} openclaw)
                </Text>
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Puentes {brandName()}
              </Text>
              <Group gap={4}>
                <IconPlugConnected size={14} />
                <Text size="sm" fw={600}>
                  {m.bridges}
                </Text>
              </Group>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Swap
              </Text>
              <Text
                size="sm"
                c={(m.swapUsedBytes ?? 0) > 1024 ** 3 ? "orange" : undefined}
              >
                {gb(m.swapUsedBytes)}
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Disco libre
              </Text>
              <Text size="sm">{gb(m.diskFreeBytes, 0)}</Text>
            </div>
          </Group>

          {cap && (
            <Text size="sm">
              {cap.fitClaudeCode > 0 || cap.fitOpenclaw > 0 ? (
                <>
                  Caben <b>~{cap.fitClaudeCode}</b> agentes Claude Code más o{" "}
                  <b>~{cap.fitOpenclaw}</b> openclaw (
                  {mb(cap.openclawCostBytes)} c/u en este equipo).
                </>
              ) : (
                <>No caben más agentes sin pasar el límite del 75 % de RAM.</>
              )}
            </Text>
          )}

          <Group gap={4} wrap="wrap">
            {m.agents.map((a) => (
              <Tooltip
                key={`${a.runtime}-${a.code}`}
                label={`${RUNTIME_LABEL[a.runtime]} · ${a.online ? "en línea" : "fuera de línea"} · ${mb(a.rssBytes)}${a.tokenGroup ? ` · cuota ${a.tokenGroup.slice(0, 6)}` : ""}`}
              >
                <Badge
                  variant={a.online ? "light" : "outline"}
                  color={a.online ? RUNTIME_COLOR[a.runtime] : "gray"}
                  radius="sm"
                  style={{
                    textTransform: "none",
                    textDecoration: a.online ? undefined : "line-through",
                  }}
                >
                  {a.code}
                </Badge>
              </Tooltip>
            ))}
          </Group>

          {cap && cap.warnings.length > 0 && (
            <Stack gap={2}>
              {cap.warnings.map((w) => (
                <Group key={w} gap={4} wrap="nowrap">
                  <IconAlertTriangle
                    size={14}
                    color="var(--mantine-color-orange-6)"
                  />
                  <Text size="xs" c="orange">
                    {w}
                  </Text>
                </Group>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Card>
  );
}

/** Hosts -> agents diagram: SynerLink on top, one column per Mac, one dot per agent. */
function FleetDiagram({ machines }: { machines: MachineView[] }) {
  const n = machines.length;
  if (n === 0) return null;
  const colW = 120;
  const perRow = 6;
  const dot = 16;
  const rows = Math.max(
    1,
    ...machines.map((m) => Math.ceil(m.agents.length / perRow)),
  );
  const width = n * colW;
  const height = 110 + rows * (dot + 4) + 10;
  const hubX = width / 2;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role="img"
      aria-label="Diagrama de equipos y agentes"
      style={{ maxHeight: 360 }}
    >
      <rect
        x={hubX - 60}
        y={4}
        width={120}
        height={26}
        rx={6}
        fill="var(--mantine-color-blue-6)"
      />
      <text
        x={hubX}
        y={21}
        textAnchor="middle"
        fontSize={12}
        fill="white"
        fontWeight={700}
      >
        {brandName()}
      </text>
      {machines.map((m, i) => {
        const cx = i * colW + colW / 2;
        const used =
          m.memTotalBytes && m.memUsedBytes !== null
            ? m.memUsedBytes / m.memTotalBytes
            : null;
        const fill = !m.reachable
          ? "#adb5bd"
          : used !== null && used >= 0.75
            ? "#fa5252"
            : used !== null && used >= 0.65
              ? "#fab005"
              : "#40c057";
        return (
          <g key={m.code}>
            <line
              x1={hubX}
              y1={30}
              x2={cx}
              y2={58}
              stroke="var(--mantine-color-gray-5)"
              strokeWidth={1}
            />
            <rect
              x={cx - 52}
              y={58}
              width={104}
              height={36}
              rx={6}
              fill={fill}
              fillOpacity={0.18}
              stroke={fill}
            />
            <text
              x={cx}
              y={73}
              textAnchor="middle"
              fontSize={11}
              fontWeight={700}
              fill="currentColor"
            >
              {m.code}
            </text>
            <text
              x={cx}
              y={87}
              textAnchor="middle"
              fontSize={9}
              fill="currentColor"
            >
              {m.agents.length} agentes
              {used !== null ? ` · ${Math.round(used * 100)} %` : ""}
            </text>
            {m.agents.map((a, j) => {
              const col = j % perRow;
              const row = Math.floor(j / perRow);
              const x =
                cx - (perRow * (dot + 2)) / 2 + col * (dot + 2) + dot / 2;
              const y = 106 + row * (dot + 4) + dot / 2;
              return (
                <circle
                  key={`${a.runtime}-${a.code}`}
                  cx={x}
                  cy={y}
                  r={dot / 2 - 1}
                  fill={a.online ? RUNTIME_HEX[a.runtime] : "#ced4da"}
                >
                  <title>{`${a.code} · ${RUNTIME_LABEL[a.runtime]} · ${a.online ? "en línea" : "fuera de línea"}`}</title>
                </circle>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

export default function MachinesSection() {
  const [data, setData] = useState<MachinesView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/chat/auditoria/inventario/machines", {
        cache: "no-store",
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(body?.error ?? "No se pudo cargar la vista de máquinas.");
        return;
      }
      setError(null);
      setData(body as MachinesView);
    } catch {
      setError("No se pudo cargar la vista de máquinas.");
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  if (error) {
    return (
      <Alert color="yellow" radius="md" icon={<IconAlertCircle size={18} />}>
        {error}
      </Alert>
    );
  }
  if (!data) {
    return (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );
  }
  if (data.machines.length === 0) {
    return (
      <Text size="sm" c="dimmed" ta="center" py="xl">
        Todavía no hay mediciones de los equipos.
      </Text>
    );
  }

  const { capacity } = data;
  const byCode = new Map(capacity.machines.map((c) => [c.code, c]));
  const best = [...capacity.machines]
    .filter((c) => c.fitClaudeCode > 0)
    .sort((a, b) => b.fitClaudeCode - a.fitClaudeCode);
  const label = (code: string) =>
    data.machines.find((m) => m.code === code)?.label ?? code;

  return (
    <Stack gap="md">
      <Card withBorder radius="md" padding="md" className="chat-surface">
        <Text fw={600} size="sm" mb={6}>
          Capacidad de la flota
        </Text>
        <Group gap="xl" wrap="wrap" mb="xs">
          <div>
            <Text size="xs" c="dimmed">
              Equipos
            </Text>
            <Text fw={700}>{capacity.totals.machines}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Agentes
            </Text>
            <Text fw={700}>
              {capacity.totals.agents}{" "}
              <Text span size="xs" c="dimmed">
                ({capacity.totals.online} en línea)
              </Text>
            </Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Claude Code / openclaw
            </Text>
            <Text>
              {capacity.totals.claudeCode} / {capacity.totals.openclaw}
            </Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Puentes {brandName()}
            </Text>
            <Text>{capacity.totals.bridges}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Caben más (Claude Code)
            </Text>
            <Text
              fw={700}
              c={capacity.totals.fitClaudeCode > 0 ? "green" : "red"}
            >
              ~{capacity.totals.fitClaudeCode} agentes
            </Text>
          </div>
        </Group>
        <Text size="sm">
          {best.length > 0 ? (
            <>
              Dónde poner los próximos agentes:{" "}
              {best.slice(0, 3).map((c, i) => (
                <span key={c.code}>
                  {i > 0 && ", "}
                  <b>{label(c.code)}</b> (~{c.fitClaudeCode})
                </span>
              ))}
              . Cuando la suma baje de 3, hace falta un equipo nuevo.
            </>
          ) : (
            <>
              Ningún equipo tiene espacio: hace falta un equipo nuevo antes de
              crear más agentes.
            </>
          )}
        </Text>
        <Text size="xs" c="dimmed" mt={6}>
          Regla: dejar al menos 25 % de RAM libre y la carga por debajo de los
          núcleos. Cada agente se calcula con el p95 medido de su tipo: Claude
          Code {mb(capacity.costs["claude-code"].p95Bytes)} (promedio{" "}
          {mb(capacity.costs["claude-code"].avgBytes)}), openclaw{" "}
          {mb(capacity.costs.openclaw.p95Bytes)} (promedio{" "}
          {mb(capacity.costs.openclaw.avgBytes)}), incluidos sus conectores y
          puentes. Medido {dateTime(data.sampledAt)}; se actualiza cada 10
          minutos.
        </Text>
        {capacity.sharedTokens.length > 0 && (
          <Text size="xs" c="dimmed" mt={6}>
            Cuotas de Claude compartidas:{" "}
            {capacity.sharedTokens.map((t, i) => (
              <span key={t.tokenGroup}>
                {i > 0 && " · "}
                {t.agents.join(", ")}
              </span>
            ))}
          </Text>
        )}
      </Card>

      <Card withBorder radius="md" padding="md" className="chat-surface">
        <Group justify="space-between" mb={6} wrap="wrap">
          <Text fw={600} size="sm">
            Equipos y agentes
          </Text>
          <Group gap="sm">
            <Badge
              color="violet"
              variant="light"
              style={{ textTransform: "none" }}
            >
              Claude Code
            </Badge>
            <Badge
              color="teal"
              variant="light"
              style={{ textTransform: "none" }}
            >
              openclaw
            </Badge>
            <Badge
              color="gray"
              variant="outline"
              style={{ textTransform: "none" }}
            >
              Fuera de línea
            </Badge>
          </Group>
        </Group>
        <FleetDiagram machines={data.machines} />
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="sm">
        {data.machines.map((m) => (
          <MachineCard key={m.code} m={m} cap={byCode.get(m.code)} />
        ))}
      </SimpleGrid>
    </Stack>
  );
}
