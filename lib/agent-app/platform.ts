export type AgentAppPlatform = 'ios' | 'android' | 'desktop';

/** Phone family. An iPad says it is a Mac, but a Mac has no touch screen. */
export function agentAppPlatform(userAgent: string, maxTouchPoints = 0): AgentAppPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  if (/Android/i.test(userAgent)) return 'android';
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1 ? 'ios' : 'desktop';
}

/** Chrome, Edge and the others on iPhone: they also add to the home screen, but their menu is different. */
export function isSafariOnIos(userAgent: string): boolean {
  return !/CriOS|FxiOS|EdgiOS|OPT\/|OPiOS|DuckDuckGo/i.test(userAgent);
}

/** The page runs as an installed app, not in a tab. */
export function isStandaloneWindow(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
