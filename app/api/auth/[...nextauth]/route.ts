import { PrismaAdapter } from '@next-auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import NextAuth, { AuthOptions, Session, User } from 'next-auth';
import { JWT } from 'next-auth/jwt';
import AzureADProvider from 'next-auth/providers/azure-ad';
import CredentialsProvider from 'next-auth/providers/credentials';
import { prisma } from '../../../../lib/prisma';
import { normalizeNit, SUPPLIER_ROLE } from '../../../../lib/proveedor/isolation';
import { noteLoginAttempt, withLoginAudit } from '../../../../lib/auth/login-audit/recorder';
import { agentAppOrigin } from '../../../../lib/agent-app/origin';
import { resolveAuthRedirect } from '../../../../lib/auth/safe-redirect';
import { sessionUserCache, type SessionUserRow } from '../../../../lib/auth/sessionUserCache';
import { PASSKEY_CHALLENGE_COOKIE, consumeChallenge, readCookie } from '../../../../lib/auth/passkeys/challenge';
import { PasskeysUnavailableError, verifyLogin } from '../../../../lib/auth/passkeys/service';
import {
  LoginBlockedError,
  beginPasswordLogin,
  failPasswordLogin,
  ssoBlockedByLock,
  succeedPasswordLogin,
} from '../../../../lib/auth/account-security/login-guard';
import { encodeLoginError } from '../../../../lib/auth/account-security/lockout';
import { equalizeMissingUserTiming } from '../../../../lib/auth/account-security/timing';
import { getSecuritySettings } from '../../../../lib/auth/account-security/settings-store';
import {
  SessionExpiredError,
  absoluteExpiresAt,
  isSessionExpiredError,
  sessionExpiry,
} from '../../../../lib/auth/account-security/session-policy';
import { heartbeatRenewsAbsolute, keepAliveConfigFromEnv } from '../../../../lib/auth/account-security/keep-alive-routes';
import { passwordChangeRequirement } from '../../../../lib/auth/account-security/password-policy';
import { passwordChangeRequiredAtLogin, readCredentialState } from '../../../../lib/auth/account-security/password-store';

const azureConfigured =
  Boolean(process.env.AZURE_AD_CLIENT_ID) &&
  process.env.AZURE_AD_CLIENT_ID !== 'your-client-id' &&
  Boolean(process.env.AZURE_AD_CLIENT_SECRET) &&
  process.env.AZURE_AD_CLIENT_SECRET !== 'your-client-secret' &&
  Boolean(process.env.AZURE_AD_TENANT_ID) &&
  process.env.AZURE_AD_TENANT_ID !== 'your-tenant-id';

/**
 * El callback jwt corre en CADA getServerSession (cada API) y antes consultaba [user] siempre.
 * Se guarda la fila por correo unos segundos: rol, tema y foto siguen al día (máx. 60 s de
 * retraso; inmediato con update() o cuando /api/profile la olvida) y la BD deja de recibir
 * una consulta por llamada.
 */
const SESSION_USER_TTL_MS = 60_000;

async function loadSessionUser(email: string, fresh: boolean): Promise<SessionUserRow | undefined> {
  const key = email.trim().toLowerCase();
  const cached = sessionUserCache.get(key);
  if (!fresh && cached && Date.now() - cached.at < SESSION_USER_TTL_MS) return cached.row;

  const rows = await prisma.$queryRaw<SessionUserRow[]>`
    SELECT TOP 1 id, role, image, themePalette, colorScheme, uiFont, nit
    FROM [user]
    WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(LTRIM(RTRIM(${email})))
  `;
  const row = rows[0];
  sessionUserCache.set(key, { row, at: Date.now() });
  return row;
}

export const authOptions: AuthOptions = {
  adapter: PrismaAdapter(prisma),
  secret: process.env.NEXTAUTH_SECRET,
  debug: process.env.NEXTAUTH_DEBUG === 'true',
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        // Login audit: every exit notes the outcome (never the password). withLoginAudit
        // writes it after the response.
        if (!credentials?.email || !credentials?.password) {
          noteLoginAttempt({ identifier: credentials?.email ?? null, success: false, reason: 'DATOS_INCOMPLETOS' });
          return null;
        }
        const emailInput = credentials.email.trim();
        // Account lockout (2026-12-10): a locked identifier or an IP over its limit is refused
        // BEFORE the password is compared. The thrown code reaches the login page as `error`.
        let attemptGuard;
        try {
          attemptGuard = await beginPasswordLogin('credentials', emailInput);
        } catch (error) {
          if (error instanceof LoginBlockedError) {
            noteLoginAttempt({ identifier: emailInput, success: false, reason: error.code });
          }
          throw error;
        }
        // Búsqueda case-insensitive (SQL Server): evita fallos por mayúsculas en el correo.
        const rows = await prisma.$queryRaw<
          Array<{
            id: string;
            name: string | null;
            email: string;
            password: string | null;
            role: string;
            isActive: boolean;
            image: string | null;
          }>
        >`
          SELECT TOP 1 id, name, email, password, role, isActive, image
          FROM [user]
          WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(LTRIM(RTRIM(${emailInput})))
        `;
        const user = rows[0];
        const attempt = { identifier: emailInput, userId: user?.id ?? null, userName: user?.name ?? null };
        if (!user || !user.password) {
          noteLoginAttempt({ ...attempt, success: false, reason: user ? 'SIN_CONTRASENA' : 'USUARIO_NO_EXISTE' });
          await equalizeMissingUserTiming(credentials.password);
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        // ISOLATION: a supplier NEVER signs in through the internal (email) login,
        // aunque tenga correo registrado. El proveedor solo entra por /proveedor/login.
        if (user.role === SUPPLIER_ROLE) {
          noteLoginAttempt({ ...attempt, success: false, reason: 'PROVEEDOR_EN_LOGIN_INTERNO' });
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        if (!user.isActive) {
          noteLoginAttempt({ ...attempt, success: false, reason: 'USUARIO_INACTIVO' });
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        const isPasswordValid = await bcrypt.compare(credentials.password, user.password);
        if (!isPasswordValid) {
          noteLoginAttempt({ ...attempt, success: false, reason: 'CONTRASENA_INCORRECTA' });
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        noteLoginAttempt({ ...attempt, success: true });
        await succeedPasswordLogin(attemptGuard);
        // Password policy (2026-12-10): first login, admin reset or expiry -> forced change.
        const passwordChangeReason = await passwordChangeRequiredAtLogin(user.id, attemptGuard.settings);
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
          ...(passwordChangeReason ? { passwordChangeReason } : {}),
        };
      },
    }),
    // Provider EXCLUSIVO de proveedores: autentica por NIT + contraseña hasheada.
    // Solo autoriza a usuarios con role = 'supplier'; los internos no pueden entrar
    // por aquí (nunca tienen ese rol). El NIT es el identificador del proveedor.
    CredentialsProvider({
      id: 'supplier-nit',
      name: 'proveedor-nit',
      credentials: {
        nit: { label: 'NIT', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        const nit = normalizeNit(credentials?.nit);
        if (!nit || !credentials?.password) {
          noteLoginAttempt({ identifier: nit || credentials?.nit || null, success: false, reason: 'DATOS_INCOMPLETOS' });
          return null;
        }
        // Account lockout also on the supplier login (identifier `nit:<nit>`).
        let attemptGuard;
        try {
          attemptGuard = await beginPasswordLogin('supplier-nit', nit);
        } catch (error) {
          if (error instanceof LoginBlockedError) {
            noteLoginAttempt({ identifier: nit, success: false, reason: error.code });
          }
          throw error;
        }
        // La columna nit tiene índice único filtrado: a lo sumo un proveedor por NIT.
        const user = await prisma.user.findFirst({
          where: { nit, role: SUPPLIER_ROLE, isActive: true },
        });
        const attempt = { identifier: nit, userId: user?.id ?? null, userName: user?.name ?? null };
        if (!user || !user.password) {
          noteLoginAttempt({ ...attempt, success: false, reason: user ? 'SIN_CONTRASENA' : 'NIT_NO_REGISTRADO' });
          await equalizeMissingUserTiming(credentials.password);
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        const isPasswordValid = await bcrypt.compare(credentials.password, user.password);
        if (!isPasswordValid) {
          noteLoginAttempt({ ...attempt, success: false, reason: 'CONTRASENA_INCORRECTA' });
          await failPasswordLogin(attemptGuard, user);
          return null;
        }
        noteLoginAttempt({ ...attempt, success: true });
        await succeedPasswordLogin(attemptGuard);
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
    // Acceso con biométrico (passkeys / WebAuthn, 2026-10-31): Face ID, huella o Windows Hello.
    // El dispositivo firma el reto de /api/passkeys/login/options (cookie cifrada, un solo
    // uso); aquí se verifica la firma con la llave pública guardada en dbo.user_passkey.
    CredentialsProvider({
      id: 'passkey',
      name: 'passkey',
      credentials: {
        response: { label: 'Respuesta del dispositivo', type: 'text' },
      },
      async authorize(credentials, req) {
        let response: unknown = null;
        try {
          response = credentials?.response ? JSON.parse(credentials.response) : null;
        } catch {
          response = null;
        }
        if (!response || typeof response !== 'object') {
          noteLoginAttempt({ identifier: null, success: false, reason: 'DATOS_INCOMPLETOS' });
          return null;
        }
        const headers = (req?.headers ?? {}) as Record<string, string | string[] | undefined>;
        const rawCookie = Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie;
        const challenge = await consumeChallenge(readCookie(rawCookie, PASSKEY_CHALLENGE_COOKIE), 'login');
        if (!challenge) {
          noteLoginAttempt({ identifier: null, success: false, reason: 'PASSKEY_RETO_VENCIDO' });
          return null;
        }
        try {
          const result = await verifyLogin(response as Parameters<typeof verifyLogin>[0], challenge);
          if (!result.ok) {
            noteLoginAttempt({
              identifier: result.identifier,
              userId: result.userId ?? null,
              userName: result.userName ?? null,
              success: false,
              reason: result.reason,
            });
            return null;
          }
          // A locked account is refused here only when lockoutBlocksSso is on (default off).
          const blocked = await ssoBlockedByLock(result.user.email);
          if (blocked) {
            noteLoginAttempt({ identifier: result.user.email, userId: result.user.id, userName: result.user.name, success: false, reason: 'ACCOUNT_LOCKED' });
            throw blocked;
          }
          noteLoginAttempt({ identifier: result.user.email, userId: result.user.id, userName: result.user.name, success: true });
          return result.user;
        } catch (error) {
          if (error instanceof LoginBlockedError) throw error;
          if (!(error instanceof PasskeysUnavailableError)) console.error('[passkey] authorize:', error);
          noteLoginAttempt({ identifier: null, success: false, reason: 'ERROR_INTERNO' });
          return null;
        }
      },
    }),
    ...(azureConfigured
      ? [
          AzureADProvider({
            clientId: process.env.AZURE_AD_CLIENT_ID!,
            clientSecret: process.env.AZURE_AD_CLIENT_SECRET!,
            tenantId: process.env.AZURE_AD_TENANT_ID!,
          }),
        ]
      : []),
  ],
  session: {
    strategy: 'jwt' as const,
  },
  // An expired session (idle or absolute limit) ends by throwing in the jwt callback: NextAuth
  // clears the cookie and answers without a session. That is expected, not an error to log.
  logger: {
    error(code, metadata) {
      if (isSessionExpiredError(metadata)) return;
      const message = (metadata as { message?: unknown } | null)?.message;
      console.error(`[next-auth][error][${code}]`, typeof message === 'string' ? message : '', metadata);
    },
    warn(code) {
      console.warn(`[next-auth][warn][${code}]`);
    },
    debug(code, metadata) {
      if (process.env.NEXTAUTH_DEBUG === 'true') console.log(`[next-auth][debug][${code}]`, metadata);
    },
  },
  callbacks: {
    // Microsoft (Entra ID): refused only when lockoutBlocksSso is on and the email is locked.
    async signIn({ user, account }) {
      if (account?.provider === 'azure-ad') {
        const blocked = await ssoBlockedByLock(user?.email ?? null);
        if (blocked) {
          noteLoginAttempt({ identifier: user?.email ?? null, userName: user?.name ?? null, success: false, reason: 'ACCOUNT_LOCKED' });
          return `/login?error=${encodeURIComponent(encodeLoginError(blocked.code, blocked.minutes))}`;
        }
      }
      return true;
    },
    async jwt({
      token,
      user,
      account,
      trigger,
      session: updateData,
    }: {
      token: JWT;
      user?: User;
      account?: { provider?: string } | null;
      trigger?: string;
      session?: unknown;
    }) {
      // Session limits (2026-12-10): idle timeout and absolute duration from the security settings.
      const security = await getSecuritySettings();
      const now = Date.now();
      if (user) {
        token.authAt = now;
        token.lastActivityAt = now;
        token.authProvider = account?.provider ?? undefined;
        token.passwordChangeReason = (user as { passwordChangeReason?: string }).passwordChangeReason;
      } else {
        // Sessions opened before this change start their clock now (nobody is logged out at deploy).
        if (typeof token.authAt !== 'number') token.authAt = now;
        if (typeof token.lastActivityAt !== 'number') token.lastActivityAt = now;
        const expired = sessionExpiry({ ...token, renewedAt: token.sessionRenewedAt }, security, now);
        if (expired) throw new SessionExpiredError(expired);
        // update() from the browser = real activity (the idle guard heartbeat, profile changes).
        if (trigger === 'update') token.lastActivityAt = now;
        // Keep-alive heartbeat from a 24/7 route (keep-alive-routes.ts): renews the absolute limit.
        if (trigger === 'update' && heartbeatRenewsAbsolute(updateData, keepAliveConfigFromEnv())) {
          token.sessionRenewedAt = now;
        }
      }
      token.idleTimeoutMinutes = security.idleTimeoutMinutes;
      token.idleWarningSeconds = security.idleWarningSeconds;
      token.absoluteSessionHours = security.absoluteSessionHours;
      // After the forced change, update() re-reads the state and lifts the block.
      if (trigger === 'update' && token.passwordChangeReason && typeof token.kronosUserId === 'string') {
        try {
          const state = await readCredentialState(token.kronosUserId);
          token.passwordChangeReason = passwordChangeRequirement(state, security, new Date(now)) ?? undefined;
        } catch (err) {
          console.error('[nextauth] could not re-read the credential state:', err);
        }
      }

      const email = (user?.email ?? token.email) as string | undefined;

      if (email) {
        try {
          // Al iniciar sesión o con update() (cambio de perfil/tema) se lee siempre de la BD;
          // en el resto de llamadas (cada getServerSession) se reutiliza la lectura reciente.
          const fresh = Boolean(user) || trigger === 'update';
          const dbUser = await loadSessionUser(email, fresh);
          token.email = email;
          // Id Kronos (cuid), no el sub de Azure/OIDC.
          if (dbUser?.id) {
            token.kronosUserId = dbUser.id;
            token.sub = dbUser.id;
          }
          token.role = dbUser?.role;
          token.nit = dbUser?.nit ?? undefined;
          token.themePalette = dbUser?.themePalette ?? undefined;
          token.uiFont = dbUser?.uiFont ?? undefined;
          token.colorScheme = dbUser?.colorScheme ?? undefined;
          if (dbUser?.image) {
            token.image = dbUser.image;
          } else if (user?.image) {
            token.image = user.image;
          }
        } catch (err) {
          console.error('[nextauth] jwt callback error:', err);
        }
      }

      return token;
    },
    // Solo redirige dentro del mismo sitio (OWASP H-05): rechaza `//`, `/\`, esquemas y otros hosts.
    async redirect({ url, baseUrl }: { url: string; baseUrl: string }) {
      return resolveAuthRedirect(url, baseUrl, agentAppOrigin());
    },
    async session({ session, token }: { session: Session; token: JWT }) {
      if (token && session.user) {
        const kronosId =
          (token.kronosUserId as string | undefined) ||
          (typeof token.sub === 'string' ? token.sub : undefined);
        if (kronosId) session.user.id = kronosId;
        session.user.image = token.image as string;
        session.user.role = token.role as string | undefined;
        session.user.nit = token.nit as string | undefined;
        session.user.themePalette = token.themePalette as string | undefined;
        session.user.uiFont = token.uiFont as string | undefined;
        session.user.colorScheme = token.colorScheme as string | undefined;
      }
      // What the idle guard and the forced password change page need in the browser.
      const keepAlive = keepAliveConfigFromEnv();
      session.security = {
        idleTimeoutMinutes: typeof token.idleTimeoutMinutes === 'number' ? token.idleTimeoutMinutes : 0,
        idleWarningSeconds: typeof token.idleWarningSeconds === 'number' ? token.idleWarningSeconds : 60,
        absoluteExpiresAt: absoluteExpiresAt(token.authAt, {
          idleTimeoutMinutes: 0,
          absoluteSessionHours: typeof token.absoluteSessionHours === 'number' ? token.absoluteSessionHours : 0,
        }, token.sessionRenewedAt),
        keepAlivePaths: keepAlive.paths,
        keepAliveRenewsAbsolute: keepAlive.renewsAbsolute,
        passwordChangeReason: token.passwordChangeReason ?? null,
      };
      return session;
    },
  },
  events: {
    // Microsoft (Entra ID): el éxito se anota aquí; si Microsoft rechaza o se
    // cancela, NextAuth responde con ?error= y withLoginAudit lo registra como fallo.
    // Para credenciales/NIT ya lo anotó authorize (no se sobrescribe).
    async signIn({ user, account }) {
      if (account?.provider === 'azure-ad') {
        noteLoginAttempt({
          identifier: user?.email ?? null,
          userId: user?.id ?? null,
          userName: user?.name ?? null,
          success: true,
        });
      }
    },
  },
  pages: {
    signIn: '/login',
  },
};

// withLoginAudit: registra cada intento de inicio de sesión (auditoría de seguridad)
// sin frenar ni romper el login. Ver lib/auth/login-audit/recorder.ts.
const handler = withLoginAudit(NextAuth(authOptions));

export { handler as GET, handler as POST };
