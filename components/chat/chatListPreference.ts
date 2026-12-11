/**
 * Desktop chat: the conversation list hidden with Ctrl+B / Cmd+B (2026-12-04). Shared by the chat
 * page (ChatWorkspace) and the floating window, which grows already centered when maximizing so
 * the page does not first show the thread edge to edge. Remembered per browser.
 */
export const CHAT_LIST_HIDDEN_KEY = 'kronos:chat-list-hidden';

export function readChatListHidden(): boolean {
  try {
    return window.localStorage.getItem(CHAT_LIST_HIDDEN_KEY) === '1';
  } catch {
    return false; // private mode
  }
}

export function saveChatListHidden(hidden: boolean): void {
  try {
    window.localStorage.setItem(CHAT_LIST_HIDDEN_KEY, hidden ? '1' : '0');
  } catch {
    /* private mode */
  }
}
