"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Table, Text, Tooltip } from "@mantine/core";
import { IconAlertCircle, IconCircleCheck, IconRefresh } from "@tabler/icons-react";
import type { RegistryEntry } from "../../../../../../lib/agent-audit/injection-rules";

/**
 * Tab «Fuentes contaminadas»: sources (domains, URLs, senders, files…) where fleet agents found
 * hidden instructions aimed at AI agents. Administration only (the API enforces it).
 */

const SEVERITY_LABELS: Record<string, string> = { critico: "Crítica", alto: "Alta", medio: "Media", bajo: "Baja" };
const SEVERITY_COLORS: Record<string, string> = { critico: "red", alto: "orange", medio: "yellow", bajo: "gray" };
const TYPE_LABELS: Record<string, string> = {
  domain: "Dominio",
  url: "URL",
  sender: "Remitente",
  file: "Archivo",
  request: "Solicitud",
  other: "Otro",
};
const formatDateTime = (v: string) => new Date(v).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" });

export default function InjectionSources() {
  const [sources, setSources] = useState<RegistryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/chat/auditoria/injection-findings", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error ?? "No se pudo cargar el registro de fuentes contaminadas.");
      setSources(j.sources ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const markHandled = async (s: RegistryEntry) => {
    const key = `${s.sourceType}:${s.source}`;
    setSaving(key);
    try {
      const r = await fetch("/api/chat/auditoria/injection-findings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: s.ids, status: "resuelto" }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error ?? "No se pudo guardar.");
      setNotice(`${s.source}: marcada como atendida. No se reabre sola durante 30 días.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <Text className="ios-process-hub__subtitle" mb="lg">
        Fuentes contaminadas (inyección de instrucciones): dominios, enlaces, remitentes o archivos donde los agentes
        encontraron instrucciones ocultas dirigidas a la inteligencia artificial. Todos los agentes consultan este registro
        para no seguir esas instrucciones.
      </Text>
      {notice && (
        <Alert color="green" radius="md" mb="md" icon={<IconCircleCheck size={18} />} withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert color="red" radius="md" mb="md" icon={<IconAlertCircle size={18} />} withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      <Card withBorder radius="md" padding="md" className="chat-surface">
        <Group justify="space-between" mb="sm">
          <Text fw={700}>Fuentes contaminadas abiertas: {sources?.length ?? 0}</Text>
          <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => void load()}>
            Actualizar
          </Button>
        </Group>
        {!sources && !error ? (
          <Center py="lg">
            <Loader size="sm" />
          </Center>
        ) : !sources || sources.length === 0 ? (
          <Center py="lg">
            <Text size="sm">Ningún agente ha reportado fuentes contaminadas abiertas.</Text>
          </Center>
        ) : (
          <Table.ScrollContainer minWidth={900}>
            <Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Severidad</Table.Th>
                  <Table.Th>Fuente</Table.Th>
                  <Table.Th>Agentes</Table.Th>
                  <Table.Th>Motivos</Table.Th>
                  <Table.Th>Fechas</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {sources.map((s) => {
                  const key = `${s.sourceType}:${s.source}`;
                  return (
                    <Table.Tr key={key} style={{ verticalAlign: "top" }}>
                      <Table.Td>
                        <Badge color={SEVERITY_COLORS[s.severity] ?? "gray"} variant="light">
                          {SEVERITY_LABELS[s.severity] ?? s.severity}
                        </Badge>
                      </Table.Td>
                      <Table.Td style={{ maxWidth: 380 }}>
                        <Text size="sm" fw={600} style={{ wordBreak: "break-all" }}>
                          {s.source}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {TYPE_LABELS[s.sourceType] ?? s.sourceType} · {s.count} {s.count === 1 ? "reporte" : "reportes"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{s.agents.join(", ")}</Text>
                      </Table.Td>
                      <Table.Td style={{ maxWidth: 260 }}>
                        <Group gap={4}>
                          {s.reasons.length === 0 ? (
                            <Text size="xs" c="dimmed">
                              —
                            </Text>
                          ) : (
                            s.reasons.map((r) => (
                              <Badge key={r} size="xs" variant="outline" color="gray">
                                {r}
                              </Badge>
                            ))
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">Primera vez {formatDateTime(s.firstSeenAt)}</Text>
                        <Text size="xs" c="dimmed">
                          Última vez {formatDateTime(s.lastSeenAt)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label="Si es un falso positivo o ya se atendió. No se reabre sola durante 30 días.">
                          <Button size="xs" variant="light" loading={saving === key} onClick={() => void markHandled(s)}>
                            Marcar como atendida / no aplica
                          </Button>
                        </Tooltip>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </>
  );
}
