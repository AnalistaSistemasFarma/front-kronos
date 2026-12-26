import { brandCss } from '../../lib/brand/colors';
import { BRAND_GLOBAL, instanceBrand } from '../../lib/brand/config';

/**
 * Hands the installation brand to the browser before any other script, and the
 * brand scale to the fixed blue utilities. Renders nothing without a brand.
 */
export function BrandScript() {
  const brand = instanceBrand();
  if (!brand) return null;
  const json = JSON.stringify(brand).replace(/</g, '\\u003c');
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: `window.${BRAND_GLOBAL}=${json};` }} />
      <style dangerouslySetInnerHTML={{ __html: brandCss() }} />
    </>
  );
}
