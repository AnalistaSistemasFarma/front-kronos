'use client';

import { Suspense, useEffect, useState, type CSSProperties } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { isAgentAppHostname } from '../../lib/agent-app/origin';
import { TextInput, Button } from '@mantine/core';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import {
  IconArrowRight,
  IconAt,
  IconEye,
  IconEyeOff,
  IconFingerprint,
  IconLock,
  IconMoon,
  IconSun,
} from '@tabler/icons-react';
import { useTheme } from '../../components/providers';
import LoginMoleculePanel from '../../components/login/LoginMoleculePanel';
import { brandColor } from '../../lib/brand/colors';
import { getSafeCallbackUrl } from '../../lib/auth/logout';
import { loginErrorMessage } from '../../lib/auth/account-security/lockout';
import { logoutReasonMessage } from '../../lib/auth/account-security/session-policy';
import { brandName, instanceBrand } from '../../lib/brand/config';
import css from './login.module.css';

/** Same value as --login-panel in login.module.css; an installation brand replaces it. */
const PANEL_COLOR = '#113562';
const FIELD_CLASSES = { label: css.label, input: css.input, section: css.section };

function LoginForm() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    // A passkey belongs to the main address: the second one of the agent apps cannot read it.
    setPasskeySupported(browserSupportsWebAuthn() && !isAgentAppHostname(window.location.hostname));
  }, []);

  // Messages that arrive in the URL: a lock refused by Microsoft (?error=ACCOUNT_LOCKED:n).
  const urlError = searchParams.get('error');
  const logoutReason = searchParams.get('reason');
  useEffect(() => {
    const lockMessage = loginErrorMessage(urlError);
    if (lockMessage) toast.error(lockMessage, { id: 'login-url-error', duration: 10000 });
  }, [urlError]);
  // Automatic logout (idle or absolute session limit).
  useEffect(() => {
    const message = logoutReasonMessage(logoutReason);
    if (message) toast(message, { id: 'login-logout-reason', duration: 10000 });
  }, [logoutReason]);

  const goAfterLogin = () => {
    const callbackUrl = getSafeCallbackUrl(
      searchParams.get('callbackUrl'),
      typeof window !== 'undefined' ? window.location.origin : undefined
    );
    router.push(callbackUrl);
  };

  // Acceso con biométrico (passkeys): Face ID, huella o Windows Hello. La persona no
  // escribe el correo: el dispositivo ofrece la llave que tenga para SynerLink.
  const handlePasskey = async () => {
    setPasskeyLoading(true);
    try {
      const optRes = await fetch('/api/passkeys/login/options', { method: 'POST' });
      const optionsJSON = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        toast.error(optionsJSON.error || 'El acceso con biométrico no está disponible en este momento.');
        return;
      }
      const response = await startAuthentication({ optionsJSON });
      const result = await signIn('passkey', { response: JSON.stringify(response), redirect: false });
      if (result?.error) {
        toast.error(
          loginErrorMessage(result.error) ??
            'No se pudo entrar con el biométrico. Si es la primera vez, actívelo en Mi perfil después de entrar con su contraseña.',
          { duration: 8000 }
        );
      } else {
        goAfterLogin();
      }
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      toast.error(
        name === 'NotAllowedError'
          ? 'Se canceló el ingreso con biométrico.'
          : 'No se pudo entrar con el biométrico. Si es la primera vez, actívelo en Mi perfil después de entrar con su contraseña.'
      );
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      });

      if (result?.error) {
        // Lock or IP limit: clear message with the minutes left (it never says whether the account exists).
        const lockMessage = loginErrorMessage(result.error);
        if (lockMessage) toast.error(lockMessage, { duration: 10000 });
        else toast.error('El correo o la contraseña no coinciden. Revíselos e intente de nuevo.');
      } else {
        goAfterLogin();
      }
    } catch {
      toast.error('No se pudo iniciar sesión por un problema de conexión. Intente de nuevo en unos minutos.');
    } finally {
      setLoading(false);
    }
  };

  const brand = instanceBrand();
  const tagline = brand ? brand.productLine : 'Portal de servicios';

  return (
    <main
      className={`login-page ${css.page}`}
      style={
        brand
          ? ({
              '--login-panel': brandColor(PANEL_COLOR),
              '--login-button': brandColor(PANEL_COLOR),
              '--login-shape': '#ffffff',
              '--login-on-button': '#ffffff',
            } as CSSProperties)
          : undefined
      }
      aria-labelledby='login-title'
    >
      {/* Brand panel: a band on top on the phone, the left side of the page on desktop. */}
      <div className={css.panel}>
        <LoginMoleculePanel variant='band' className={css.phoneShapes} />
        <LoginMoleculePanel className={css.desktopShapes} />
        <div className={brand ? css.brandLogo : css.logo}>
          <img src='/Logo_Principal_Blanco_Ancho.svg' alt={brandName()} decoding='async' />
        </div>
        {tagline && <p className={css.tagline}>{tagline}</p>}
        {/* Owner of the standard product: another installation shows only its own logo. */}
        {!brand && (
          <img src='/brands/gss/logo-gss-white.png' alt='Group Shared Services' className={css.ownerLogo} decoding='async' />
        )}
      </div>

      <button
        type='button'
        onClick={toggleTheme}
        aria-label={isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
        className={css.themeToggle}
      >
        {isDark ? <IconSun size={22} /> : <IconMoon size={22} />}
      </button>

      <div className={css.sheet}>
        <div className={css.form}>
          {/* Desktop only: on the phone the same logo is in the corner of the band. */}
          {!brand && <div role='img' aria-label='Group Shared Services' className={css.formLogo} />}
          <h1 id='login-title' className={css.title}>
            Inicie sesión
          </h1>

          <form onSubmit={handleSubmit} className={css.fields}>
            <TextInput
              size='md'
              label='Correo electrónico'
              placeholder='tu@email.com'
              type='email'
              required
              withAsterisk={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              leftSection={<IconAt size={18} />}
              aria-label='Correo electrónico'
              autoComplete='email'
              classNames={FIELD_CLASSES}
            />
            <TextInput
              size='md'
              label='Contraseña'
              placeholder='Su contraseña'
              type={visible ? 'text' : 'password'}
              required
              withAsterisk={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              leftSection={<IconLock size={18} />}
              rightSectionWidth={52}
              rightSection={
                <button
                  type='button'
                  onClick={() => setVisible(!visible)}
                  className={css.reveal}
                  aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {visible ? <IconEyeOff size={22} /> : <IconEye size={22} />}
                </button>
              }
              aria-label='Contraseña'
              autoComplete='current-password'
              classNames={FIELD_CLASSES}
            />
            <Button
              type='submit'
              loading={loading}
              fullWidth
              className={`${css.button} ${css.primary}`}
              rightSection={!loading && <IconArrowRight size={18} className={css.arrow} />}
            >
              {loading ? 'Iniciando sesión...' : 'Iniciar sesión'}
            </Button>
          </form>

          {passkeySupported && (
            <>
              <div className={css.divider} role='separator'>
                <span>o</span>
              </div>
              <Button
                type='button'
                variant='default'
                fullWidth
                loading={passkeyLoading}
                disabled={loading}
                leftSection={<IconFingerprint size={22} />}
                onClick={() => void handlePasskey()}
                className={`${css.button} ${css.secondary}`}
              >
                Entrar con Face ID o huella
              </Button>
            </>
          )}
        </div>

        <p className={css.legal}>© {new Date().getFullYear()} Portal de servicios. Todos los derechos reservados.</p>
      </div>
    </main>
  );
}

export default function Login() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
