/**
 * Chat DOCKED next to a page (2026-12-10, "Mis tableros" > "Editar con IA").
 *
 * While a page docks a chat, the floating chat window of the header rail (AgentChatPanel) must not
 * show the same assistant a second time:
 *   - opening the dock fires DOCKED_CHAT_OPENED_EVENT and the rail closes its floating window;
 *   - clicking an ASSISTANT in the rail while docked fires the cancelable DOCKED_CHAT_SWITCH_EVENT;
 *     the dock switches to that assistant and cancels it, so no floating window opens.
 * People and group chats still open in the floating window (they are other conversations).
 */
export const DOCKED_CHAT_BODY_CLASS = 'dashboard-chat-docked';
export const DOCKED_CHAT_OPENED_EVENT = 'synerlink:docked-chat-opened';
export const DOCKED_CHAT_SWITCH_EVENT = 'synerlink:docked-chat-switch';

export interface DockedChatSwitchDetail {
  idAgent: number;
}

export function isChatDocked(): boolean {
  return typeof document !== 'undefined' && document.body.classList.contains(DOCKED_CHAT_BODY_CLASS);
}

/** Asks the docked chat to take an assistant; true when it did (the caller then opens nothing). */
export function offerAgentToDockedChat(idAgent: number): boolean {
  if (!isChatDocked()) return false;
  const event = new CustomEvent<DockedChatSwitchDetail>(DOCKED_CHAT_SWITCH_EVENT, { detail: { idAgent }, cancelable: true });
  return !window.dispatchEvent(event);
}
