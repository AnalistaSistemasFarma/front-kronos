/** Pure rules of the zoom in the phone file viewer (2026-12-28). */

export interface ZoomRange {
  min: number;
  max: number;
}

export const DOCUMENT_ZOOM: ZoomRange = { min: 1, max: 5 };
/** Wide sheets need to get smaller, not only bigger. */
export const SHEET_ZOOM: ZoomRange = { min: 0.5, max: 3 };
export const TEXT_ZOOM: ZoomRange = { min: 1, max: 3 };

export function clampZoom(value: number, { min, max }: ZoomRange): number {
  if (!Number.isFinite(value)) return min;
  // Two decimals: the percentage shown is always the one applied.
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

/** Next step of the «+» and «–» buttons, always on a multiple of 25 %. */
export function stepZoom(value: number, direction: 1 | -1, range: ZoomRange): number {
  const units = Math.round(value * 100) / 25;
  const next = direction > 0 ? Math.floor(units + 1) : Math.ceil(units - 1);
  return clampZoom((next * 25) / 100, range);
}

export function zoomPercent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

/** Scroll offset that keeps the same content point under the finger after a size change. */
export function anchoredScroll(scroll: number, focal: number, before: number, after: number): number {
  if (before <= 0) return scroll;
  return Math.max(0, (scroll + focal) * (after / before) - focal);
}

/** Largest canvas an iPhone keeps drawing reliably; bigger ones come out blank. */
const MAX_CANVAS_PIXELS = 8_000_000;

/** Canvas size for a page: as sharp as the screen, never over the pixel budget. */
export function canvasSize(cssWidth: number, ratio: number, density: number): { width: number; height: number } {
  const wanted = Math.max(1, cssWidth * density);
  const most = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(ratio, 0.01));
  const width = Math.max(1, Math.floor(Math.min(wanted, most)));
  return { width, height: Math.max(1, Math.round(width * ratio)) };
}
