'use client';

import { createContext, useContext } from 'react';

/**
 * How an OpenUI button in a chat message talks back: it posts a normal reply
 * message in the same conversation (exactly as if the person had typed it).
 * Nothing runs on the server from the UI itself; the agent receives the reply
 * and applies its usual permission checks.
 *
 * Without a provider (read-only project, audit pages) buttons are disabled and
 * show the reply the person can type instead.
 */
export type ChatUiActions = {
  sendReply: (text: string) => Promise<boolean>;
};

const ChatUiActionsContext = createContext<ChatUiActions | null>(null);

export const ChatUiActionsProvider = ChatUiActionsContext.Provider;

export function useChatUiActions(): ChatUiActions | null {
  return useContext(ChatUiActionsContext);
}
