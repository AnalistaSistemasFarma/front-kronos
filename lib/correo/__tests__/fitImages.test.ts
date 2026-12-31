import { describe, expect, it } from 'vitest';
import { fitImages } from '../fitImages';
import { sanitizeEmailHtml } from '../sanitize';

const SRC = 'data:image/png;base64,AAAA';

describe('fitImages', () => {
  it('keeps the limit of Outlook but never above the available width', () => {
    const { html } = sanitizeEmailHtml(`<img size="3495947" src="${SRC}" style="max-width:786px">`);
    expect(fitImages(html)).toContain('max-width:min(100%,786px) !important');
  });

  it('keeps the shape of an image with both sides fixed', () => {
    const out = fitImages(`<img src="${SRC}" width="408" height="147" style="width:408.824px;height:147px;max-width:648px">`);
    expect(out).toContain('max-width:min(100%,648px) !important;height:auto !important;aspect-ratio:408.824/147');
  });

  it('reads the sizes that Word writes in points and inches', () => {
    expect(fitImages(`<img src="${SRC}" width="600" height="300" style="width:6.25in;height:3.125in">`)).toContain('height:auto !important;aspect-ratio:600/300');
    expect(fitImages(`<img src="${SRC}" style="width:450pt;height:225pt;max-width:450pt">`)).toContain('max-width:min(100%,450pt) !important;height:auto !important;aspect-ratio:600/300');
    expect(fitImages(`<img src="${SRC}" style="width:100%;height:300px">`)).not.toContain('aspect-ratio');
  });

  it('limits an image without style or with another limit', () => {
    expect(fitImages(`<img src="${SRC}">`)).toBe(`<img src="${SRC}" style="max-width:100% !important">`);
    expect(fitImages(`<img src="${SRC}" style="max-width:none">`)).toContain('max-width:none;max-width:100% !important');
    expect(fitImages(`<img src="${SRC}" style="min-width:600px">`)).toContain('min-width:0 !important');
  });

  it('does not change the height when only the height is fixed', () => {
    expect(fitImages(`<img src="${SRC}" height="40">`)).not.toContain('aspect-ratio');
  });

  it('changes nothing else', () => {
    const html = '<p style="max-width:786px">img</p><table width="600"><tr><td>A</td></tr></table>';
    expect(fitImages(html)).toBe(html);
  });
});
