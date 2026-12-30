import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import ChatMarkdown from '../../../components/chat/ChatMarkdown';

const render = (content: string) => renderToStaticMarkup(createElement(MantineProvider, null, createElement(ChatMarkdown, { content })));

describe('fenced blocks', () => {
  it('wraps a text block and keeps the lines of code', () => {
    expect(render('```text\na long sentence\n```')).toContain('class="chat-md__code-block chat-md__code-block--wrap"');
    expect(render('```sql\nSELECT 1\n```')).toContain('class="chat-md__code-block"');
  });
});
