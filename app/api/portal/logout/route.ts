import { NextResponse } from 'next/server';
import { COOKIE_SESION } from '../../../../lib/portal/config';

// api-auth-audit: public Portal TH logout: only clears the portal session cookie

/** Cierra la sesión del portal. */
export async function POST() {
  const respuesta = NextResponse.json({ ok: true });
  respuesta.cookies.set({ name: COOKIE_SESION, value: '', path: '/', maxAge: 0 });
  return respuesta;
}
