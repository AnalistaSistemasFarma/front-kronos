import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { ConnectionSnapshot, type Snapshot } from '../../../components/chat/controls/ConnectionsCard';

const render = (snapshot: Snapshot | null) => renderToStaticMarkup(createElement(MantineProvider, null, createElement(ConnectionSnapshot, { snapshot })));

describe('connections of the other agents', () => {
  it('is hidden when its table does not exist', () => {
    expect(render(null)).not.toContain('agent-other-connections');
  });

  it('is shown with a published photo', () => {
    expect(render({ takenAt: '2026-12-30T12:00:00Z', agents: [] })).toContain('data-testid="agent-other-connections"');
  });
});
