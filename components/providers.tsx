'use client';

import { MantineProvider } from '@mantine/core';
import type { Session } from 'next-auth';
import { SessionProvider, useSession } from 'next-auth/react';
import { usePathname } from 'next/navigation';
import {
  ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  APP_THEME_STORAGE_KEY,
  applyAppThemeToDocument,
  applyLandingAppearanceToDocument,
  isPublicLandingPath,
  readStoredAppTheme,
  type AppTheme,
} from '../lib/theme/constants';
import {
  DEFAULT_PALETTE_KEY,
  PALETTE_STORAGE_KEY,
  applyPaletteAppearanceToDocument,
  applyPaletteToDocument,
  isValidPaletteKey,
  paletteButtonHex,
  paletteDarkScale,
  paletteSecondaryHex,
  paletteSoftVariantText,
  readStoredPalette,
  resolvePrimaryColor,
} from '../lib/theme/palettes';
import { isSavingAppearance, saveAppearance } from '../lib/theme/appearanceSave';
import { mantineTupleFromHex } from '../lib/theme/customPalette';
import { duoMantineTuple, findDuoPalette } from '../lib/theme/duoPalettes';
import { UserProvider } from '../lib/user-context';
import { SapProvider } from '../lib/sap-context';
import FloatingSessionBars from './chat/FloatingSessionBars';
import IdleSessionGuard from './auth/IdleSessionGuard';
import CursorStyle from './theme/CursorStyle';
import {
  appCssVariablesResolver,
  buildDarkTheme,
  buildLightTheme,
} from '../lib/theme/mantineTheme';
import { runThemeTransition } from '../lib/theme/motion';
import {
  DEFAULT_FONT_KEY,
  FONT_STORAGE_KEY,
  isValidFontKey,
  readStoredFont,
} from '../lib/theme/fonts';
import { PERSONAL_FONT_PATHS, prepareFont, showFont, storePaint, type FontDetails } from '../lib/theme/fontPaint';

interface ThemeContextType {
  theme: AppTheme;
  toggleTheme: () => void;
  /** Modo claro/oscuro explícito */
  setThemeMode: (mode: AppTheme) => void;
  /** Clave de la paleta de color activa */
  palette: string;
  /** Cambia la paleta de color activa */
  setPalette: (key: string) => void;
  /** Clave de la tipografía activa */
  font: string;
  /** Cambia la tipografía activa */
  /**
   * Loads a font and then applies it. Rejects, and keeps the current one, when it cannot be
   * loaded. Returns null when a later choice replaced this one.
   */
  setFont: (key: string) => Promise<FontDetails | null>;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

function ThemeProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSession();
  const pathname = usePathname();
  const isLanding = isPublicLandingPath(pathname);
  const [theme, setTheme] = useState<AppTheme>('light');
  const [palette, setPaletteState] = useState<string>(DEFAULT_PALETTE_KEY);
  const [font, setFontState] = useState<string>(DEFAULT_FONT_KEY);
  const [mounted, setMounted] = useState(false);
  const visualTheme: AppTheme = isLanding ? 'light' : theme;
  const visualPalette = isLanding ? DEFAULT_PALETTE_KEY : palette;
  // La portada es pública y no debe heredar preferencias de nadie.
  const visualFont = isLanding ? DEFAULT_FONT_KEY : font;
  // Google families and weights are personal: public pages keep the fonts they always had.
  const personalFont = PERSONAL_FONT_PATHS.test(pathname ?? '');
  const fontTurn = useRef(0);

  // Estado inicial desde localStorage (antes de que llegue la sesión)
  useEffect(() => {
    setTheme(readStoredAppTheme() ?? 'light');
    setPaletteState(readStoredPalette() ?? DEFAULT_PALETTE_KEY);
    // Desde localStorage primero: así la tipografía no pega un salto visible
    // mientras llega la sesión.
    setFontState(readStoredFont() ?? DEFAULT_FONT_KEY);
    setMounted(true);
  }, []);

  // El perfil (sesión) es la fuente de verdad para apariencia autenticada.
  const sessionPalette = session?.user?.themePalette;
  const sessionColorScheme = session?.user?.colorScheme;
  const sessionFont = session?.user?.uiFont;
  useEffect(() => {
    // The refresh after the last save brings the final values.
    if (!mounted || isSavingAppearance()) return;
    if (isValidPaletteKey(sessionPalette)) {
      setPaletteState(sessionPalette);
    }
    if (sessionColorScheme === 'light' || sessionColorScheme === 'dark') {
      setTheme(sessionColorScheme);
    }
    if (isValidFontKey(sessionFont)) {
      setFontState(sessionFont);
    }
  }, [sessionPalette, sessionColorScheme, sessionFont, mounted]);

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem(APP_THEME_STORAGE_KEY, theme);
    if (isLanding) {
      applyLandingAppearanceToDocument();
      return;
    }
    document.documentElement.removeAttribute('data-landing');
    applyAppThemeToDocument(theme);
  }, [theme, mounted, isLanding]);

  // Debe correr DESPUÉS del efecto de tema: el tinte/acento de la paleta
  // sobrescribe las variables base de superficie/acento por modo.
  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem(PALETTE_STORAGE_KEY, palette);
    if (isLanding) {
      applyLandingAppearanceToDocument();
      return;
    }
    applyPaletteToDocument(palette);
    applyPaletteAppearanceToDocument(palette, theme);
  }, [palette, theme, mounted, isLanding]);

  // Independiente del tema y de la paleta: la tipografía solo redefine
  // --font-sans en :root, y de ahí la toman el CSS propio y Mantine.
  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem(FONT_STORAGE_KEY, font);
    return showFont(visualFont, personalFont);
  }, [font, visualFont, personalFont, mounted]);

  /**
   * Persiste claro/oscuro en el perfil para que no se pierda al navegar. Sin update(): pone la
   * sesión en "cargando" y el encabezado y el menú parpadean. /api/profile ya hace que el
   * servidor lea el tema nuevo, y aquí el tema ya está aplicado.
   */
  const persistColorScheme = (mode: AppTheme) => {
    if (!session?.user) return;
    // If it fails, the page already shows the new mode and the next change saves it again.
    void saveAppearance({ colorScheme: mode });
  };

  const setThemeMode = (mode: AppTheme) => {
    if (mode === theme) return;
    runThemeTransition(() => setTheme(mode));
  };
  const toggleTheme = () => {
    runThemeTransition(() => {
      setTheme((prev) => {
        const next: AppTheme = prev === 'light' ? 'dark' : 'light';
        persistColorScheme(next);
        return next;
      });
    });
  };
  const setPalette = (key: string) => {
    if (isValidPaletteKey(key)) setPaletteState(key);
  };
  const setFont = async (key: string) => {
    const turn = ++fontTurn.current;
    const details = await prepareFont(key);
    if (turn !== fontTurn.current) return null;
    storePaint(details.paint);
    setFontState(key);
    return details;
  };

  const primaryColor = resolvePrimaryColor(visualPalette);
  const mantineTheme = useMemo(() => {
    // Free color theme: the scale is anchored on the exact chosen color for this mode.
    // Two-tone palettes keep their original scale and Mantine's default shade.
    const mode = visualTheme === 'dark' ? 'dark' : 'light';
    const hex = paletteButtonHex(visualPalette, mode);
    const duo = findDuoPalette(visualPalette);
    const customColors = hex ? mantineTupleFromHex(hex) : duo ? duoMantineTuple(duo.accent) : undefined;
    const exactShade = Boolean(hex);
    // Free theme with a secondary color: its scale for the secondary pieces.
    const secondaryHex = paletteSecondaryHex(visualPalette, mode);
    const secondaryColors = secondaryHex ? mantineTupleFromHex(secondaryHex) : undefined;
    return visualTheme === 'dark'
      ? buildDarkTheme(
          primaryColor,
          customColors,
          paletteDarkScale(visualPalette) ?? undefined,
          secondaryColors,
          exactShade,
          paletteSoftVariantText(visualPalette)
        )
      : buildLightTheme(primaryColor, customColors, secondaryColors, exactShade);
  }, [visualTheme, primaryColor, visualPalette]);

  return (
    <ThemeContext.Provider
      value={{ theme, toggleTheme, setThemeMode, palette, setPalette, font, setFont }}
    >
      <MantineProvider
        theme={mantineTheme}
        forceColorScheme={visualTheme}
        cssVariablesResolver={appCssVariablesResolver}
        defaultColorScheme='light'
      >
        {children}
      </MantineProvider>
    </ThemeContext.Provider>
  );
}

export function Providers({
  children,
  session,
}: {
  children: ReactNode;
  /** Sesión leída en el servidor (app/layout.tsx): evita pedir /api/auth/session al cargar. */
  session?: Session | null;
}) {
  return (
    <SessionProvider session={session} refetchOnWindowFocus={false}>
      <ThemeProvider>
        <UserProvider>
          <SapProvider>
            {children}
            {/* App-level voice call and meeting recording controls: survive navigation. */}
            <FloatingSessionBars />
            {/* Idle timeout and absolute session limit (account security, 2026-12-10). */}
            <IdleSessionGuard />
            <CursorStyle />
          </SapProvider>
        </UserProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}
