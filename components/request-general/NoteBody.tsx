'use client';

import { Text } from '@mantine/core';
import ChatMarkdown from '../chat/ChatMarkdown';
import { isRichNote } from '../../lib/requests-general/noteFormat';

/**
 * Body of a note in the request interaction history.
 * Rich notes (Markdown, tables, OpenUI blocks) use the chat renderer and its security policy;
 * plain notes stay as plain text with their line breaks.
 */
export default function NoteBody({ text, className }: { text: string | null | undefined; className?: string }) {
  if (isRichNote(text)) {
    return <ChatMarkdown content={text ?? ''} className={['request-note-md', className].filter(Boolean).join(' ')} />;
  }
  return (
    <Text size='sm' className={['whitespace-pre-line', className].filter(Boolean).join(' ')} style={{ lineHeight: 1.5 }}>
      {text}
    </Text>
  );
}
