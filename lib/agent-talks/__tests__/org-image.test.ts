import { createElement } from 'react';
import { MantineProvider } from '@mantine/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import OrgCanvas, { Badge } from '../../../components/chat/talks/OrgCanvas';
import type { OrgScreen } from '../../../components/chat/talks/OrgPanels';
import type { OrgAgent } from '../org-view';

vi.mock('../../../components/chat/talks/talks.module.css', () => ({ default: {} }));
vi.mock('../../../components/chat/talks/orgChart.module.css', () => ({ default: {} }));
vi.mock('../../../components/ui/phone/phoneScreen.module.css', () => ({ default: {} }));

const agent = (code: string, name: string, avatarUrl: string | null, avatarVersion: number | null = null): OrgAgent => ({ code, name, avatarUrl, avatarVersion, area: null, operator: null, connected: true, canReceive: true, blocked: false, companies: [], allCompanies: false });
const html = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(createElement(MantineProvider, null, element));
const badge = (a: OrgAgent) => html(createElement(Badge, { agent: a, size: 48 }));

describe('the image of an agent', () => {
  it.each([
    ['/api/avatar/agent/demo?v=1', null, 'src="/api/avatar/agent/demo?v=1"'],
    ['/agents/nova.jpg', null, 'src="/agents/nova.jpg"'],
    [null, 7, 'src="/api/chat/agents/demo/avatar?v=7"'],
  ])('shows the image %s (uploaded version %s) and not the initials', (url, version, src) => {
    const card = badge(agent('demo', 'Demo Example', url, version));
    expect(card).toContain(src);
    expect(card).not.toContain('>DE<');
  });
  it('without an image, shows the initials', () => {
    const card = badge(agent('demo', 'Demo Example', null));
    expect(card).not.toContain('<img');
    expect(card).toContain('>DE<');
  });
  it('the cards of the chart use the image of each agent', () => {
    const agents = [agent('lead', 'Lead One', '/api/avatar/agent/lead?v=1'), agent('demo', 'Demo Example', '/agents/nova.jpg'), agent('other', 'Other Two', null)];
    const draft = { bosses: { demo: 'lead' }, lines: [] };
    const data = { agents, topics: [], blocked: [], canEdit: false };
    const screen = { data, draft, agentOf: (code: string) => agents.find((a) => a.code === code), nameOf: (code: string) => code, picked: () => false, choose: () => {} } as unknown as OrgScreen;
    const chart = html(createElement(OrgCanvas, { screen, closed: new Set<string>(), selected: null, onClear: () => {}, onFold: () => {}, onDrop: () => {} }));
    expect(chart).toContain('src="/api/avatar/agent/lead?v=1"');
    expect(chart).toContain('src="/agents/nova.jpg"');
    expect(chart.match(/<img/g)).toHaveLength(2);
  });
});
