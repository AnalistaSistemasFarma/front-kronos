import { describe, expect, it } from 'vitest';
import { DOCUMENT_ZOOM, SHEET_ZOOM, anchoredScroll, canvasSize, clampZoom, stepZoom, zoomPercent } from '../viewer-zoom';

describe('phone viewer zoom', () => {
  it('stays in range and shows the applied percentage', () => {
    expect(clampZoom(9, DOCUMENT_ZOOM)).toBe(5);
    expect(clampZoom(0.2, SHEET_ZOOM)).toBe(0.5);
    expect(clampZoom(Number.NaN, DOCUMENT_ZOOM)).toBe(1);
    expect(zoomPercent(clampZoom(1.3749, DOCUMENT_ZOOM))).toBe('137 %');
  });
  it('steps to the next multiple of 25 %', () => {
    expect(stepZoom(1, 1, DOCUMENT_ZOOM)).toBe(1.25);
    expect(stepZoom(1.37, 1, DOCUMENT_ZOOM)).toBe(1.5);
    expect(stepZoom(1.37, -1, DOCUMENT_ZOOM)).toBe(1.25);
    expect(stepZoom(1, -1, DOCUMENT_ZOOM)).toBe(1);
    expect(stepZoom(1, -1, SHEET_ZOOM)).toBe(0.75);
  });
  it('keeps the point under the finger', () => {
    // Content point 300 (scroll 100 + finger 200) doubles to 600.
    expect(anchoredScroll(100, 200, 1000, 2000)).toBe(400);
    expect(anchoredScroll(0, 200, 2000, 1000)).toBe(0);
    expect(anchoredScroll(50, 200, 0, 1000)).toBe(50);
  });
  it('never asks for a canvas an iPhone leaves blank', () => {
    expect(canvasSize(360, 1.4, 2)).toEqual({ width: 720, height: 1008 });
    const big = canvasSize(1800, 1.4, 3);
    expect(big.width * big.height).toBeLessThanOrEqual(8_000_000);
  });
});
