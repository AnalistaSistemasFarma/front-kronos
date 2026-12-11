import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { describePasswordPolicy, passwordPolicyFromSettings } from '@/lib/auth/account-security/password-policy';
import { getSecuritySettings } from '@/lib/auth/account-security/settings-store';
import { authOptions } from '../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

/** GET -> the current password rules (for the change, create and reset forms). Session required. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const policy = passwordPolicyFromSettings(await getSecuritySettings());
  return NextResponse.json({ policy, rules: describePasswordPolicy(policy) }, { headers: { 'Cache-Control': 'no-store' } });
}
