import { createElement } from 'react';
import { MantineProvider } from '@mantine/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NoticeBody, Notices, type Shared } from '../../../components/chat/talks/ReportNotices';
import { KEEP_MS, needsRefresh, nextState, readAnswer, type NoticeState } from '../notice-states';
import type { ReportNotice } from '../notice-text';

vi.mock('../../../components/chat/talks/talks.module.css', () => ({ default: {} }));

const TEXT = 'The delivery arrives on Friday';
const notice = (text: string | null): ReportNotice => ({ idMessage: 40, kind: 'new', reports: [{ id: 12, fromName: 'Asker', person: 'Sender', urgent: false, topicLabel: 'Otro', company: null, text, hidden: false, at: '2030-01-10T12:00:00.000Z' }] });
const reply = (status: number, body: unknown = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const given = (text: string | null) => reply(200, { notices: [notice(text)], known: [40] });
/** The answers of the server to one open tab, one for each minute. */
async function openTab(answers: Array<Response | null>): Promise<NoticeState[]> {
  const states: NoticeState[] = [];
  let read = 0;
  for (const [minute, res] of answers.entries()) {
    const answer = await readAnswer(res);
    if (typeof answer === 'object') read = minute;
    states.push(nextState(40, states.at(-1) ?? 'loading', answer, (minute - read) * 60_000));
  }
  return states;
}
const screen = (state: NoticeState) => {
  const value: Shared = { of: new Map([[40, state]]), sent: [], retry: () => {}, seen: async () => true };
  const body = createElement(NoticeBody, { message: { id: 40 } } as Parameters<typeof NoticeBody>[0], 'Reporte 12.');
  return renderToStaticMarkup(createElement(MantineProvider, null, createElement(Notices.Provider, { value }, body)));
};
const hasText = async (answers: Array<Response | null>) => (await openTab(answers)).map((state) => screen(state).includes(TEXT));

describe('a text in an open tab', () => {
  it('goes away when the server gives the message without a text', async () => {
    expect(await hasText([given(TEXT), given(null)])).toEqual([true, false]);
    expect(await hasText([given(TEXT), reply(200, { notices: [], known: [40] })])).toEqual([true, false]);
    expect(await hasText([given(TEXT), reply(200, { notices: [], known: [] })])).toEqual([true, false]);
  });
  it.each([401, 403, 404])('goes away with a %i and comes back without a reload', async (status) => {
    expect(await hasText([given(TEXT), reply(status), reply(status), reply(500), given(TEXT)])).toEqual([true, false, false, false, true]);
    const refused = (await openTab([given(TEXT), reply(status)]))[1];
    expect(screen(refused)).toContain('Reporte 12.');
    expect(needsRefresh(refused)).toBe(true);
  });
  it('stays with a short failure and goes away when the failure goes on', async () => {
    expect(KEEP_MS).toBe(180_000);
    expect(await hasText([given(TEXT), reply(500), null, given(TEXT), reply(200, 'not json'), null])).toEqual(Array(6).fill(true));
    const states = await openTab([given(TEXT), reply(500), null, reply(502), given(TEXT)]);
    expect(states.map((s) => screen(s).includes(TEXT))).toEqual([true, true, true, false, true]);
    expect(screen(states[3])).toContain('No se pudo cargar el texto.');
    expect(needsRefresh(states[3])).toBe(true);
  });
  it('is not asked again when nothing can change', () => {
    expect([notice(null), 'line', 'none', 'loading'].map((s) => needsRefresh(s as NoticeState))).toEqual([false, false, false, false]);
    expect(needsRefresh(notice(TEXT))).toBe(true);
  });
});
