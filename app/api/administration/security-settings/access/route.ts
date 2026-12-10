import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { canManageSecuritySettings } from '@/lib/auth/account-security/access';
import { authOptions } from '../../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

/** GET /api/administration/security-settings/access -> { allowed }: shows or hides the Security tab. */
export async function GET() {
  const session = await getServerSession(authOptions);
  const allowed = session?.user?.email ? await canManageSecuritySettings(session.user.email) : false;
  return NextResponse.json({ allowed }, { headers: { 'Cache-Control': 'no-store' } });
}
