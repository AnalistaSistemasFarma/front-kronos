import { NextResponse } from 'next/server';
import { withAuth } from 'next-auth/middleware';
import { isInternalApiPath, isSupplierProtectedPath, SUPPLIER_ROLE } from './lib/proveedor/isolation';
import { isRetiredApiPath } from './lib/security/retiredRoutes';
import { PASSWORD_CHANGE_PAGE, accountSecurityGate } from './lib/auth/account-security/middleware-gate';
import { AGENT_AUDIT_STEP_UP_COOKIE, agentAuditApiGate } from './lib/agent-audit/step-up-gate';

const INTERNAL_PAGES = ['/home', '/dashboard', '/process', '/profile'];

function isInternalPage(pathname: string): boolean {
  return INTERNAL_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// APIs que exigen sesión aquí, además de lo que valide cada ruta (varias no lo hacían).
const SESSION_API_PREFIXES = ['/api/requests-general'];

// Rutas que también aceptan la API key de integración (Authorization: Bearer). Con Bearer
// la valida la propia ruta (requireDashboardAdminOrIntegrationApi); sin Bearer exigen sesión.
const INTEGRATION_KEY_API_PATHS = new Set(['/api/requests-general/view-requests']);

function requiresSessionApi(pathname: string, authorization: string | null): boolean {
  if (INTEGRATION_KEY_API_PATHS.has(pathname) && /^Bearer\s+\S/i.test(authorization || '')) {
    return false;
  }
  return SESSION_API_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export default withAuth(
  async function middleware(req) {
    const { pathname } = req.nextUrl;

    // Rutas retiradas por seguridad (ver lib/security/retiredRoutes.ts): 410 para todos.
    if (isRetiredApiPath(pathname)) {
      return NextResponse.json({ error: 'Ruta retirada' }, { status: 410 });
    }

    if (!req.nextauth.token && requiresSessionApi(pathname, req.headers.get('authorization'))) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    // Account security (2026-12-10): idle / absolute session limit on pages and the forced
    // password change. Never applies to Bearer API keys (lib/auth/account-security/middleware-gate.ts).
    const gate = accountSecurityGate({
      token: req.nextauth.token,
      pathname,
      authorization: req.headers.get('authorization'),
      now: Date.now(),
    });
    if (gate.action === 'login') {
      const login = new URL('/login', req.url);
      login.searchParams.set('reason', gate.reason);
      login.searchParams.set('callbackUrl', `${pathname}${req.nextUrl.search}`);
      return NextResponse.redirect(login);
    }
    if (gate.action === 'change-password-api') {
      return NextResponse.json(
        { error: 'Debe cambiar su contraseña antes de continuar.', code: 'PASSWORD_CHANGE_REQUIRED' },
        { status: 403 }
      );
    }
    if (gate.action === 'change-password-page') {
      return NextResponse.redirect(new URL(PASSWORD_CHANGE_PAGE, req.url));
    }

    // Agent audit module (2026-12-17): its API also needs the module PIN unlock (step-up),
    // on top of the module permission each route checks (lib/agent-audit/step-up-gate.ts).
    const auditRefusal = await agentAuditApiGate({
      pathname,
      authorization: req.headers.get('authorization'),
      token: req.nextauth.token as Record<string, unknown> | null,
      unlockCookie: req.cookies.get(AGENT_AUDIT_STEP_UP_COOKIE)?.value,
      secret: process.env.NEXTAUTH_SECRET,
      now: Date.now(),
    });
    if (auditRefusal) {
      return NextResponse.json(auditRefusal.body, {
        status: auditRefusal.status,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }

    const role = req.nextauth.token?.role;
    const isSupplier = role === SUPPLIER_ROLE;

    if (!isSupplier) return NextResponse.next();

    // AISLAMIENTO DEL ROL: un proveedor NO puede tocar API interna → 403 duro.
    if (isInternalApiPath(pathname)) {
      return NextResponse.json({ error: 'Acceso no permitido' }, { status: 403 });
    }

    // Un proveedor tampoco entra a las páginas internas → lo mandamos a su portal.
    if (isInternalPage(pathname)) {
      return NextResponse.redirect(new URL('/proveedor/portal', req.url));
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        const { pathname } = req.nextUrl;

        // Área EXCLUSIVA de proveedores: exige sesión tipo Proveedor.
        if (isSupplierProtectedPath(pathname)) {
          return token?.role === SUPPLIER_ROLE;
        }

        // Páginas internas protegidas: exigen sesión (comportamiento original).
        if (isInternalPage(pathname)) {
          return !!token;
        }

        // Resto (incluida API interna): dejamos pasar para NO cambiar el
        // comportamiento existente (cada endpoint hace su propia validación); el
        // bloqueo del rol Proveedor se aplica en la función de arriba.
        return true;
      },
    },
    pages: {
      signIn: '/login',
    },
  }
);

export const config = {
  matcher: [
    '/home',
    '/dashboard',
    '/dashboard/:path*',
    '/process',
    '/process/:path*',
    '/profile',
    '/proveedor/portal',
    '/proveedor/portal/:path*',
    '/api/:path*',
  ],
};
