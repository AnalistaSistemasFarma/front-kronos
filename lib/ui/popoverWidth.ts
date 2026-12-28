/**
 * Width for a Popover that must never be wider than the phone: a fixed `width={400}` leaves the
 * right side off a 390px screen, because floating-ui moves the panel but does not shrink it.
 * The 16px keep a small gap on both sides.
 */
export const popoverWidth = (px: number) => `min(${px}px, calc(100vw - 16px))`;

/** Same idea for the height of its scrolling list; `reserved` is everything else on the screen. */
export const popoverListHeight = (px: number, reserved: number) => `min(${px}px, calc(100dvh - ${reserved}px))`;

/**
 * For the ScrollArea of a panel: its content grows to the longest word, so one link or file name
 * without spaces made the whole list wider than the panel. `anywhere` lets that word break.
 */
export const BREAK_LONG_WORDS = { overflowWrap: 'anywhere' } as const;
