'use client';

import React, { useState } from 'react';
import { Badge, Card, Collapse, Group, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronUp, IconTimeline } from '@tabler/icons-react';
import ExecutionHistoryPanel from '../../app/(hub)/process/purchases/ExecutionHistoryPanel';
import type { TimelineEvent } from '../../lib/workflow-sap/history';

/**
 * Execution history of any request ("la corriente del proceso"): human tasks, SAP runs and
 * the steps of AI agents with what went in, what came out and what they decided.
 * Collapsed by default; the header shows how many steps the agents took.
 */
export default function ExecutionHistoryCard({ requestId }: { requestId: number | string | null | undefined }) {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<{ total: number; agent: number } | null>(null);
  if (requestId == null || requestId === '') return null;

  return (
    <Card withBorder radius="md" p="md" shadow="sm" style={{ background: 'var(--app-surface)', borderColor: 'var(--app-border)' }}>
      <UnstyledButton onClick={() => setOpen((o) => !o)} style={{ width: '100%' }} aria-expanded={open}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <IconTimeline size={18} />
            <Text fw={600}>Historial de ejecución</Text>
            {counts && counts.agent > 0 && (
              <Badge size="sm" color="grape" variant="light">
                {counts.agent} {counts.agent === 1 ? 'paso de IA' : 'pasos de IA'}
              </Badge>
            )}
          </Group>
          {open ? <IconChevronUp size={18} /> : <IconChevronDown size={18} />}
        </Group>
      </UnstyledButton>
      <Collapse in={open}>
        <div style={{ marginTop: 12 }}>
          <ExecutionHistoryPanel
            requestId={requestId}
            showTitle={false}
            onLoaded={(events: TimelineEvent[]) =>
              setCounts({ total: events.length, agent: events.filter((e) => e.kind === 'agent').length })
            }
          />
        </div>
      </Collapse>
    </Card>
  );
}
