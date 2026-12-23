/**
 * Asks the page on screen to open one of its conversations without navigating (2026-12-23). The page
 * that can do it calls preventDefault(); otherwise the sender navigates to the link.
 */
export const OPEN_CONVERSATION_EVENT = 'synerlink:open-conversation';
export interface OpenConversationDetail {
  conversationId: number | null;
}
