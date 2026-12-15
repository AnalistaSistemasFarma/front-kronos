'use client';

import { Box, Text } from '@mantine/core';
import AgentTaskTable from './AgentTaskTable';
import WorkingRobot from './WorkingRobot';
import type { AgentTaskDto } from '../../lib/chat/client';
import { plainStatusLabel } from '../../lib/chat/status-label';

/**
 * THE ONE PLACE that says what an agent is doing (2026-12-04, Nicolás msg 47334).
 *
 * Before, three indicators showed at once: the header line under the avatar, an in-thread row
 * (avatar + animated logo + emoji + label) and the anchored «Sub-agente en curso» box. Like the
 * Tars app, the thread now only has the agent's own chat bubbles (its narration); the live status
 * goes here, anchored above the composer: a small working robot, «Trabajando» and the current
 * label, plus one row per running sub-agent. In a group, one block per busy agent, with its name.
 */
export interface WorkingEntry {
  key: string | number;
  /** Agent name, only in groups and projects with several agents. */
  name?: string | null;
  /** Current status label in Spanish («Consultando SAP…»), or null when only sub-agents run. */
  label: string | null;
  tasks: AgentTaskDto[];
}

export default function AgentWorkingPanel({ entries }: { entries: WorkingEntry[] }) {
  const visible = entries.filter((e) => e.label || e.tasks.length > 0);
  if (visible.length === 0) return null;

  return (
    <Box className='chat-thread__subagentes chat-working' role='status' aria-live='polite' data-testid='chat-working'>
      {visible.map((entry) => {
        const label = plainStatusLabel(entry.label);
        const n = entry.tasks.length;
        const title = n === 0 ? 'Trabajando' : n === 1 ? 'Sub-agente en curso' : `${n} sub-agentes en curso`;
        return (
          <Box key={entry.key} className='chat-working__entry'>
            <div className='chat-working__head'>
              <span className='chat-working__robot'>
                <WorkingRobot size={18} />
              </span>
              <Text component='span' size='xs' fw={600} className='chat-working__title'>
                {entry.name ? `${entry.name} · ${title}` : title}
              </Text>
              {label && (
                <Text component='span' size='xs' className='chat-working__label' key={label}>
                  {label}
                </Text>
              )}
            </div>
            {n > 0 && <AgentTaskTable tasks={entry.tasks} bare />}
          </Box>
        );
      })}
    </Box>
  );
}
