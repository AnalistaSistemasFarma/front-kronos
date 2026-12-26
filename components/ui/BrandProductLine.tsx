import { instanceBrand } from '../../lib/brand/config';

/** Small product line under the logo. Only in an installation whose brand asks for it. */
export default function BrandProductLine() {
  const line = instanceBrand()?.productLine;
  if (!line) return null;
  return (
    <p className='m-0 mt-1 text-center text-xs tracking-wide' style={{ color: 'var(--app-text-muted)' }}>
      {line}
    </p>
  );
}
