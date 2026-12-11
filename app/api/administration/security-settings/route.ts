import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { readClientOrigin } from '@/lib/chat/client-origin';
import { canManageSecuritySettings } from '@/lib/auth/account-security/access';
import {
  DEFAULT_SECURITY_SETTINGS,
  SecuritySettingsValidationError,
  validateSettingsPatch,
} from '@/lib/auth/account-security/settings';
import {
  getSecuritySettings,
  listSecuritySettingsAudit,
  updateSecuritySettings,
} from '@/lib/auth/account-security/settings-store';
import { authOptions } from '../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

async function gate(): Promise<{ email: string } | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401, headers: NO_STORE });
  if (!(await canManageSecuritySettings(email))) {
    return NextResponse.json({ error: 'No tiene permiso para la configuración de seguridad' }, { status: 403, headers: NO_STORE });
  }
  return { email };
}

/** GET -> current settings, defaults and the last changes (audit). */
export async function GET() {
  const who = await gate();
  if (who instanceof NextResponse) return who;
  const [settings, audit] = await Promise.all([
    getSecuritySettings({ fresh: true }),
    listSecuritySettingsAudit(100).catch((error) => {
      console.error('[account-security] Could not read the settings audit:', error);
      return [];
    }),
  ]);
  return NextResponse.json({ settings, defaults: DEFAULT_SECURITY_SETTINGS, audit }, { headers: NO_STORE });
}

/** PUT { setting: value, ... } -> validates, saves and audits each change (who, when, old -> new). */
export async function PUT(request: NextRequest) {
  const who = await gate();
  if (who instanceof NextResponse) return who;
  const body = await request.json().catch(() => null);
  try {
    const patch = validateSettingsPatch(body);
    const result = await updateSecuritySettings(patch, who.email, readClientOrigin(request).clientIp);
    return NextResponse.json({ settings: result.settings, changes: result.changes }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof SecuritySettingsValidationError) {
      return NextResponse.json({ error: error.message, errors: error.errors }, { status: 400, headers: NO_STORE });
    }
    console.error('[account-security] Could not save the settings:', error);
    return NextResponse.json({ error: 'No se pudo guardar la configuración de seguridad' }, { status: 500, headers: NO_STORE });
  }
}
