import 'next-auth';
import 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    user: {
      id?: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      role?: string;
      /** NIT del proveedor (solo presente cuando role === 'supplier'). */
      nit?: string;
      themePalette?: string;
      uiFont?: string;
      colorScheme?: string;
    };
    /** Account security (2026-12-10): idle guard and forced password change. */
    security?: {
      idleTimeoutMinutes: number;
      idleWarningSeconds: number;
      /** Epoch ms of the absolute end of the session, or null. */
      absoluteExpiresAt: number | null;
      /** first_login | admin_reset | expired, or null when no change is pending. */
      passwordChangeReason: string | null;
      /** Routes that keep the session alive while open (24/7 plant screens). */
      keepAlivePaths?: string[];
      /** Whether the keep-alive heartbeat also renews the absolute limit. */
      keepAliveRenewsAbsolute?: boolean;
    };
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    role?: string;
    /** NIT del proveedor (solo presente cuando role === 'supplier'). */
    nit?: string;
    themePalette?: string;
    colorScheme?: string;
    /** Account security (2026-12-10): epoch ms of the sign-in and of the last real activity. */
    authAt?: number;
    lastActivityAt?: number;
    /** Epoch ms of the last keep-alive renewal (absolute limit counts from here). */
    sessionRenewedAt?: number;
    authProvider?: string;
    idleTimeoutMinutes?: number;
    idleWarningSeconds?: number;
    absoluteSessionHours?: number;
    passwordChangeReason?: string;
  }
}
