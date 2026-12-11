'use client';

import { useEffect, useState } from 'react';

/** Current password rules (Spanish lines) from the security settings, for the password forms. */
export function usePasswordPolicyRules(enabled = true): string[] {
  const [rules, setRules] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/account-security/password-policy', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { rules?: string[] } | null) => {
        if (!cancelled && Array.isArray(body?.rules)) setRules(body.rules);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return rules;
}
