import { instanceBrand } from './config';

/** Public address of this installation, without the final slash. */
function publicBaseUrl(): string {
  return (process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
}

/**
 * Logo of an e-mail: the received one, or the logo of the installation brand.
 * E-mail readers need an absolute address; without one the e-mail has no logo.
 */
export function brandEmailLogo(standard: string): string {
  if (!instanceBrand()) return standard;
  const base = publicBaseUrl();
  return base ? `${base}/email/logo-synerlink.png` : '';
}
