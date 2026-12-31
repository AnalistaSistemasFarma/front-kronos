/**
 * Install prompt of Chrome. The browser announces it once, often before React starts, so a small script in
 * the page keeps it; after the sign-in the page arrives without a reload and only the listener here hears it.
 */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type PromptWindow = Window & { agentAppPrompt?: InstallPromptEvent | null };
const READY = 'agent-app-prompt';

export const INSTALL_PROMPT_SCRIPT = `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.agentAppPrompt=e;dispatchEvent(new Event('${READY}'))});`;

export const currentInstallPrompt = (): InstallPromptEvent | null => (window as PromptWindow).agentAppPrompt ?? null;

/** Each announcement works once. */
export function takeInstallPrompt(): InstallPromptEvent | null {
  const event = currentInstallPrompt();
  (window as PromptWindow).agentAppPrompt = null;
  return event;
}

export function onInstallPrompt(notify: () => void): () => void {
  const keep = (event: Event) => {
    event.preventDefault();
    (window as PromptWindow).agentAppPrompt = event as InstallPromptEvent;
    notify();
  };
  window.addEventListener('beforeinstallprompt', keep);
  window.addEventListener(READY, notify);
  return () => {
    window.removeEventListener('beforeinstallprompt', keep);
    window.removeEventListener(READY, notify);
  };
}
