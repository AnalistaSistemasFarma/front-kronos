/**
 * Personal-data policy that each company publishes for its vigilance forms (PDF under public/). The
 * reporter can open it from the consent of the form, from the confirmation screen and from the link at the
 * end of the acknowledgement e-mail. A company without a PDF here keeps the consent text only.
 */

const POLICIES: { company: RegExp; path: string }[] = [
  { company: /onelatam|one\s*latam|\bolp\b/i, path: '/pharmacovigilance/policies/onelatampharma-proteccion-datos.pdf' },
];

export const PRIVACY_POLICY_LINK_TEXT = 'Ver la política de tratamiento de datos personales';

/** Site path of the company's policy PDF, or null when it has none. */
export function privacyPolicyPath(companyName: string | null | undefined): string | null {
  const name = String(companyName ?? '');
  return POLICIES.find((p) => p.company.test(name))?.path ?? null;
}

/** Absolute link of the policy (for e-mails), or null without policy or without a valid http(s) base URL. */
export function privacyPolicyUrl(companyName: string | null | undefined, baseUrl: string | null | undefined): string | null {
  const path = privacyPolicyPath(companyName);
  if (!path || !baseUrl) return null;
  try {
    const url = new URL(path, baseUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
