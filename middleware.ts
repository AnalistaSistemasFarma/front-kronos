import { NextResponse } from 'next/server';
import type { NextFetchEvent, NextRequest } from 'next/server';
import { type NextRequestWithAuth, withAuth } from 'next-auth/middleware';
import { BRAND_HEADER, isBrandPath } from './lib/brand/paths';
import { isInternalApiPath, isSupplierProtectedPath, SUPPLIER_ROLE } from './lib/proveedor/isolation';
import { isRetiredApiPath } from './lib/security/retiredRoutes';
import { PASSWORD_CHANGE_PAGE, accountSecurityGate } from './lib/auth/account-security/middleware-gate';
import { agentHostRule, isAgentAppHost, isAgentAppHostname, mainAppOrigin, mainAppUrl } from './lib/agent-app/origin';
import { AGENT_APP_PREFIX } from './lib/agent-app/paths';
import { AGENT_AUDIT_STEP_UP_COOKIE, agentAuditApiGate } from './lib/agent-audit/step-up-gate';

const INTERNAL_PAGES = ['/home', '/dashboard', '/process', '/profile', AGENT_APP_PREFIX];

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

const authMiddleware = withAuth(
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

/**
 * Second address, only for the agent apps on Android (lib/agent-app/origin.ts). Null means: follow the
 * normal checks. The main address never enters here.
 */
function agentHostGate(req: NextRequest): NextResponse | null {
  const host = req.headers.get('host');
  if (!host || !isAgentAppHostname(host)) return null;
  const main = mainAppOrigin();
  if (main && new URL(main).host === host.toLowerCase()) return null;

  const { pathname, search } = req.nextUrl;
  // Without the setting this address does not exist, even if the proxy still sends it here.
  const rule = isAgentAppHost(host) ? agentHostRule(pathname) : 'not-found';
  if (rule === 'guarded') return null;
  if (rule === 'public') return isBrandPath(pathname) ? null : NextResponse.next();
  const target = rule === 'main' && ['GET', 'HEAD'].includes(req.method) ? mainAppUrl(`${pathname}${search}`) : null;
  if (target) return NextResponse.redirect(target, { headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ error: 'No encontrado.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Logo, icons, app manifest and service worker of the installation brand
 * (docs/instance-brand.md). Public files: they never go through the session
 * check. Without INSTANCE_BRAND_DIR they are served as always.
 */
export default function middleware(req: NextRequest, event: NextFetchEvent) {
  const { pathname } = req.nextUrl;
  const agentHostAnswer = agentHostGate(req);
  if (agentHostAnswer) return agentHostAnswer;
  if (isBrandPath(pathname)) {
    if (!process.env.INSTANCE_BRAND_DIR) return NextResponse.next();
    // next.config.ts has the rule: a rewrite made here leaves the server when a proxy changes the host or the protocol.
    const headers = new Headers(req.headers);
    headers.set(BRAND_HEADER, '1');
    return NextResponse.next({ request: { headers } });
  }
  return authMiddleware(req as NextRequestWithAuth, event);
}

export const config = {
  matcher: [
    // Keep in sync with lib/brand/paths.ts (checked by lib/brand/__tests__/paths.test.ts).
    '/Logo_Principal.svg',
    '/Logo_Principal_Oscuro.svg',
    '/Logo_Principal_Blanco.svg',
    '/Logo_Principal_Blanco_Ancho.svg',
    '/logo.svg',
    '/logo.png',
    '/email/logo-synerlink.png',
    '/email/logo-synerlink-blanco.png',
    '/portal-th/logo-gss.png',
    '/brands/gss/logo-gss.png',
    '/favicon.ico',
    '/iconocel.png',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/icon-maskable-512.png',
    '/icons/apple-touch-icon.png',
    '/icons/badge-96.png',
    '/sw.js',
    '/offline.html',
    '/manifest.webmanifest',
    '/home',
    '/dashboard',
    '/dashboard/:path*',
    '/process',
    '/process/:path*',
    '/profile',
    '/proveedor/portal',
    '/proveedor/portal/:path*',
    '/a/:path*',
    '/api/:path*',
    // Only for the second address of the agent apps (lib/agent-app/origin.ts, AGENT_HOST_MATCHER_VALUE).
    { source: '/((?!_next/).*)', has: [{ type: 'host', value: 'apps[.-].*' }] },
  ],
};
