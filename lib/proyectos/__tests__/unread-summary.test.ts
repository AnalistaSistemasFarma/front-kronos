import { describe, expect, it } from 'vitest';
import { NO_UNREAD, summarizeUnread, unreadIn } from '../unread-summary';

const items = [
  { idProject: 1, idConversation: 11, noLeidos: 5 },
  { idProject: 1, idConversation: 12, noLeidos: 1 },
  { idProject: 2, idConversation: 21, noLeidos: 3 },
];

describe('unread summary', () => {
  it('counts conversations per project, so the sum is the number of the tab', () => {
    const s = summarizeUnread(items, 3);
    expect([...s.byProject]).toEqual([[1, 2], [2, 1]]);
    expect(s.byConversation.get(11)).toBe(5);
    expect(unreadIn([{ idProject: 1 }, { idProject: 2 }, { idProject: 3 }], s)).toBe(s.total);
    expect(s.hidden).toBe(0);
  });
  it('knows how many conversations the server did not detail', () => {
    expect(summarizeUnread(items, 34)).toMatchObject({ total: 34, hidden: 31 });
    expect(summarizeUnread(items, 0)).toMatchObject({ total: 3, hidden: 0 });
    expect(unreadIn([{ idProject: 1 }], NO_UNREAD)).toBe(0);
  });
});
