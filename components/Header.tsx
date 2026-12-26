'use client';

import { useSession, signOut } from 'next-auth/react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Menu, Avatar, Loader, ActionIcon, UnstyledButton } from '@mantine/core';
import {
  IconHome,
  IconMoon,
  IconSun,
  IconMenu2,
  IconX,
  IconChevronDown,
  IconChartBar,
  IconClipboardList,
  IconUserCheck,
  IconChartLine,
} from '@tabler/icons-react';
import { useState, useEffect, useContext, useMemo } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { useTheme } from './providers';
import NotificationBell from './NotificationBell';
import CorreoHeaderIcon from './correo/CorreoHeaderIcon';
import ProyectosHeaderIcon from './proyectos/ProyectosHeaderIcon';
import FormacionHeaderIcon from './formacion/FormacionHeaderIcon';
import MeetingsHeaderIcon from './meetings/MeetingsHeaderIcon';
import ChatRail from './chat/ChatRail';
import ChatPulse from './chat/ChatPulse';
import InAppToastHost from './notifications/InAppToastHost';
import dynamic from 'next/dynamic';
import { isValentineWallSeason } from '../lib/valentine/constants';
import type { ProfileSectionKey } from './profile/ProfileSettingsPanel';

// El muro de San Valentín solo existe en febrero: fuera de temporada no se descarga su código
// (componente, CSS, animaciones) ni se pregunta /api/valentine-wall/access en cada página.
const ValentineWallRoot = dynamic(() => import('./valentine/ValentineWallRoot'), { ssr: false });
// «Configuración» window (Perfil / Personalización): heavy, so it loads only when opened.
const ProfileSettingsModal = dynamic(() => import('./profile/ProfileSettingsModal'), { ssr: false });
import {
  AppSectionContext,
  type AppSection,
  type AppSectionContextValue,
} from '../lib/navigation/AppSectionContext';
import { DASHBOARD_TAB_URL } from '../lib/dashboard/DashboardTabContext';
import { PROCESS_HUB_URL, isHubInstantSwapRoute } from '../lib/navigation/AppSectionContext';
import { useDashboardAdminOptional } from '../lib/dashboard/DashboardAdminContext';
import { useRequestRoleNavOptional } from '../lib/request-general/SolicitadoNavContext';
import { buildLogoutCallbackUrl, clearClientSessionArtifacts } from '../lib/auth/logout';
import { finishMeetingRecordingForLogout } from '../lib/meeting-recorder/recorder-browser';
import { DASHBOARDS_REGISTRO, type DashboardKey } from '../lib/dashboards/registro';
import { useDashboardsPermitidos } from '../lib/dashboards/useDashboardsPermitidos';

import { PHONE_TAB_BAR_CLASS, PHONE_TAB_BAR_QUERY, PHONE_TAB_ORDER } from '../lib/navigation/phoneTabBar';
import PhoneBackButton from './layout/PhoneBackButton';
import PhoneTab from './layout/PhoneTab';
import tabBarCss from './layout/phoneTabBar.module.css';

const CHAT_URL = '/process/chat';

function useAppSectionOptional(): AppSectionContextValue | null {
  return useContext(AppSectionContext);
}

export default function Header() {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const sectionCtx = useAppSectionOptional();
  const dashboardAdmin = useDashboardAdminOptional();
  const roleNav = useRequestRoleNavOptional();
  const isDashboardAdmin = dashboardAdmin?.isDashboardAdmin ?? false;
  const loadingDashboardAdmin = dashboardAdmin?.loadingDashboardAdmin ?? false;
  const hasSolicitanteAccess = roleNav?.hasSolicitanteAccess ?? false;
  const hasSolicitadoAccess = roleNav?.hasSolicitadoAccess ?? false;
  const hasEquipoAccess = roleNav?.hasEquipoAccess ?? false;
  const loadingRoleNav = roleNav?.loadingRoleNav ?? false;
  const solicitanteUrl =
    roleNav?.solicitanteUrl ?? '/process/request-general/dashboard-solicitante';
  const solicitadoBaseUrl =
    roleNav?.solicitadoUrl ?? '/process/request-general/dashboard-solicitado';
  const { theme, toggleTheme } = useTheme();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<ProfileSectionKey | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = (section: ProfileSectionKey) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };
  const showDashboardNav = !loadingDashboardAdmin && isDashboardAdmin;
  const showSolicitanteNav = !loadingRoleNav && hasSolicitanteAccess;
  // El Dashboard personal también lo ve el líder sin el permiso: entra directo a «Mi equipo».
  const showSolicitadoNav = !loadingRoleNav && (hasSolicitadoAccess || hasEquipoAccess);
  const solicitadoUrl =
    hasSolicitadoAccess || !hasEquipoAccess ? solicitadoBaseUrl : `${solicitadoBaseUrl}/equipo`;
  const [dashMenuOpen, setDashMenuOpen] = useState(false);
  // Submenú «Dashboard» del menú MÓVIL, con estado PROPIO (hotfix 2026-11-12). Antes
  // compartía `dashMenuOpen` con el <Menu> de escritorio: en el celular ese <Menu> sigue
  // montado (oculto) y, al abrirse, el primer toque en una subentrada contaba como «clic
  // afuera» y lo cerraba en el touchstart; la lista se desmontaba antes del click y el
  // toque caía en «Procesos». Por eso desde el menú móvil no se llegaba a los dashboards.
  const [mobileDashOpen, setMobileDashOpen] = useState(false);
  // En el celular el logo lleva al chat cuando el usuario lo tiene (lo informa ChatRail,
  // que ya consulta el permiso: no se duplica la petición).
  const [chatDisponible, setChatDisponible] = useState(false);
  // Phone, every page: the shortcuts move from the header to a bottom tab bar, and the theme switch to the
  // profile menu (lib/navigation/phoneTabBar.ts).
  const tabBar = Boolean(useMediaQuery(PHONE_TAB_BAR_QUERY));
  const [tabSlot, setTabSlot] = useState<HTMLElement | null>(null);
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!tabBar) return;
    document.documentElement.classList.add(PHONE_TAB_BAR_CLASS);
    return () => document.documentElement.classList.remove(PHONE_TAB_BAR_CLASS);
  }, [tabBar]);
  const isSolicitanteActive = pathname.startsWith(solicitanteUrl);
  const isSolicitadoActive = pathname.startsWith(solicitadoBaseUrl);
  // Dashboards con permiso propio (lib/dashboards/registro.ts), por subproceso y empresa.
  const dashboardsPermitidos = useDashboardsPermitidos();
  const isRegistroDashActive = DASHBOARDS_REGISTRO.some((d) => pathname.startsWith(d.href));
  const isRoleDashActive = isSolicitanteActive || isSolicitadoActive || isRegistroDashActive;

  const homeUrl = showSolicitadoNav
    ? solicitadoUrl
    : showSolicitanteNav
      ? solicitanteUrl
      : isDashboardAdmin
        ? DASHBOARD_TAB_URL.solicitudes
        : PROCESS_HUB_URL;

  const handleSignOut = () => {
    // A meeting being recorded is closed first, while the session can still upload its audio.
    void finishMeetingRecordingForLogout().then(() => {
      clearClientSessionArtifacts();
      return signOut({
        callbackUrl: buildLogoutCallbackUrl(),
      });
    });
  };

  const activeSection: AppSection | null = sectionCtx
    ? sectionCtx.activeSection
    : pathname.startsWith('/dashboard')
      ? 'dashboard'
      : pathname.startsWith('/process')
        ? 'process'
        : null;

  // «Inicio» is the module list. Between the dashboard and the list the hub swaps panels without navigating,
  // and Next does not see that change, so the section decides there (see goToSection).
  const inHub = Boolean(sectionCtx) && isHubInstantSwapRoute(pathname);
  const isHomeActive = inHub ? activeSection === 'process' : pathname === PROCESS_HUB_URL;

  useEffect(() => {
    setIsMobileMenuOpen(false);
    setDashMenuOpen(false);
    setMobileDashOpen(false);
  }, [pathname]);

  const dashboardItems = useMemo(() => {
    const items: Array<{
      key: 'admin' | 'solicitante' | 'solicitado' | DashboardKey;
      label: string;
      href: string;
      active: boolean;
      icon: typeof IconChartBar;
    }> = [];

    if (showDashboardNav) {
      items.push({
        key: 'admin',
        label: 'Admin del equipo',
        href: DASHBOARD_TAB_URL.solicitudes,
        active: !isRoleDashActive && activeSection === 'dashboard',
        icon: IconChartBar,
      });
    }
    if (showSolicitanteNav) {
      items.push({
        key: 'solicitante',
        label: 'Solicitudes',
        href: solicitanteUrl,
        active: isSolicitanteActive,
        icon: IconClipboardList,
      });
    }
    if (showSolicitadoNav) {
      items.push({
        key: 'solicitado',
        label: 'Personal',
        href: solicitadoUrl,
        active: isSolicitadoActive,
        icon: IconUserCheck,
      });
    }
    for (const d of DASHBOARDS_REGISTRO) {
      if (!dashboardsPermitidos.includes(d.key)) continue;
      items.push({
        key: d.key,
        label: d.label,
        href: d.href,
        active: pathname.startsWith(d.href),
        icon: IconChartLine,
      });
    }
    return items;
  }, [
    dashboardsPermitidos,
    pathname,
    showDashboardNav,
    showSolicitanteNav,
    showSolicitadoNav,
    solicitanteUrl,
    solicitadoUrl,
    isSolicitanteActive,
    isSolicitadoActive,
    isRoleDashActive,
    activeSection,
  ]);

  const isDashboardGroupActive = dashboardItems.some((item) => item.active);
  const hasManyDashboards = dashboardItems.length > 1;
  const singleDashboard = dashboardItems.length === 1 ? dashboardItems[0] : null;

  const goToSection = (section: AppSection) => {
    if (section === 'dashboard' && !isDashboardAdmin) return;
    const url = section === 'dashboard' ? DASHBOARD_TAB_URL.solicitudes : PROCESS_HUB_URL;
    // Cambio instantáneo (sin navegar) SOLO entre Dashboard y el inicio de Procesos, donde
    // AppHubShell ya tiene los dos paneles montados. Desde otra pantalla (una solicitud, el
    // chat…) NO sirve: setActiveSection hace history.replaceState con el estado interno de Next
    // (__NA) y Next ignora ese cambio, así que la barra decía /process pero la página no
    // cambiaba ("el botón Procesos queda pegado"). Ahí se navega normal, con entrada en el
    // historial para que "Atrás" vuelva a la pantalla anterior.
    if (sectionCtx && isHubInstantSwapRoute(pathname)) {
      sectionCtx.setActiveSection(section);
    } else {
      router.push(url);
    }
    setIsMobileMenuOpen(false);
  };

  const navLinkClass = (section: AppSection) =>
    `app-nav-link px-3 py-2 rounded-md text-sm font-medium transition-colors ${
      !isRoleDashActive && activeSection === section ? 'app-nav-link--active' : ''
    }`;

  const logoSrc =
    theme === 'dark' ? '/Logo_Principal_Blanco_Ancho.svg' : '/Logo_Principal.svg';

  const dashTriggerClass = `app-nav-link app-nav-dash px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
    isDashboardGroupActive ? 'app-nav-link--active' : ''
  }`;

  const openDashboardItem = (item: (typeof dashboardItems)[number]) => {
    setDashMenuOpen(false);
    setMobileDashOpen(false);
    setIsMobileMenuOpen(false);
    if (item.key === 'admin') {
      goToSection('dashboard');
      return;
    }
    router.push(item.href);
  };

  const dashItemIcon = (item: (typeof dashboardItems)[number]) => {
    const Icon = item.icon;
    return <Icon size={18} stroke={1.8} className='app-macos-menu__icon' />;
  };

  return (
    <>
      {isMobileMenuOpen && (
        <div
          // Above the phone tab bar (45), below the header and this menu (50).
          className='fixed inset-0 z-[48] bg-black/50 md:hidden'
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      <header className='app-header'>
        <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'>
          <div className='flex justify-between items-center h-16'>
            <div className='flex items-center md:hidden'>
              <ActionIcon
                variant='subtle'
                color='gray'
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                aria-label={isMobileMenuOpen ? 'Cerrar menú' : 'Abrir menú'}
                aria-expanded={isMobileMenuOpen}
                aria-controls='mobile-menu'
              >
                {isMobileMenuOpen ? <IconX size={20} /> : <IconMenu2 size={20} />}
              </ActionIcon>
              {tabBar && <PhoneBackButton />}
            </div>

            {/* Celular: el logo lleva al chat (si el usuario lo tiene); el botón ☰ abre el menú.
                Sin chat, el logo hace lo mismo que en escritorio. */}
            {chatDisponible && (
              <div className='flex flex-1 min-w-0 items-center justify-center px-3 md:hidden'>
                <Link
                  className='block min-w-0'
                  href={CHAT_URL}
                  aria-label='Ir al chat'
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <Image
                    src={logoSrc}
                    alt='Logo'
                    width={1980}
                    height={100}
                    className='h-12 w-auto max-md:max-w-full max-md:object-contain'
                  />
                </Link>
              </div>
            )}

            <div className={`items-center max-md:flex-1 max-md:min-w-0 max-md:justify-center max-md:px-3 ${chatDisponible ? 'hidden md:flex' : 'flex'}`}>
              {sectionCtx && !showSolicitadoNav && !showSolicitanteNav ? (
                <UnstyledButton
                  className='max-md:min-w-0'
                  onClick={() => goToSection(isDashboardAdmin ? 'dashboard' : 'process')}
                  aria-label={isDashboardAdmin ? 'Ir al Dashboard Admin' : 'Ir a procesos'}
                >
                  <Image
                    src={logoSrc}
                    alt='Logo'
                    width={1980}
                    height={100}
                    className='h-12 w-auto max-md:max-w-full max-md:object-contain'
                  />
                </UnstyledButton>
              ) : (
                <Link href={homeUrl} aria-label='Ir al inicio' className='max-md:block max-md:min-w-0'>
                  <Image
                    src={logoSrc}
                    alt='Logo'
                    width={1980}
                    height={100}
                    className='h-12 w-auto max-md:max-w-full max-md:object-contain'
                  />
                </Link>
              )}
            </div>

            <nav className='hidden md:flex flex-1 justify-center'>
              <div className='flex items-center gap-1'>
                {dashboardItems.length > 0 &&
                  (hasManyDashboards ? (
                    <Menu
                      // Fixed id: auto ids differ between server and client and cause a hydration warning.
                      id='app-header-dashboard-menu'
                      opened={dashMenuOpen}
                      onChange={setDashMenuOpen}
                      position='bottom-start'
                      offset={6}
                      withinPortal
                      shadow='none'
                      radius={12}
                      width={240}
                      classNames={{ dropdown: 'app-macos-menu', item: 'app-macos-menu__item' }}
                      styles={{
                        dropdown: {
                          background: 'transparent',
                          backdropFilter: 'blur(40px) saturate(180%)',
                          WebkitBackdropFilter: 'blur(40px) saturate(180%)',
                          boxShadow: 'none',
                        },
                      }}
                    >
                      <Menu.Target>
                        <button
                          type='button'
                          className={dashTriggerClass}
                          aria-haspopup='menu'
                          aria-expanded={dashMenuOpen}
                        >
                          Dashboard
                          <IconChevronDown
                            size={13}
                            className={`app-nav-chevron ${dashMenuOpen ? 'app-nav-chevron--open' : ''}`}
                            aria-hidden
                          />
                        </button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        {dashboardItems.map((item) => (
                          <Menu.Item
                            key={item.key}
                            leftSection={dashItemIcon(item)}
                            onClick={() => openDashboardItem(item)}
                            data-active={item.active || undefined}
                          >
                            {item.label}
                          </Menu.Item>
                        ))}
                      </Menu.Dropdown>
                    </Menu>
                  ) : (
                    <button
                      type='button'
                      className={dashTriggerClass}
                      onClick={() => singleDashboard && openDashboardItem(singleDashboard)}
                    >
                      Dashboard
                    </button>
                  ))}
                {sectionCtx ? (
                  <button
                    type='button'
                    className={navLinkClass('process')}
                    onClick={() => goToSection('process')}
                  >
                    Procesos
                  </button>
                ) : (
                  <Link href={PROCESS_HUB_URL} prefetch className={navLinkClass('process')}>
                    Procesos
                  </Link>
                )}
              </div>
            </nav>

            <div className='flex items-center space-x-2'>
              {/* Chats (asistentes, personas y grupos). Desde 2026-09-30 ya no
                  van en la cabecera: viven en la barra lateral izquierda
                  (ChatRail). En escritorio esto no pinta nada aquí —la barra
                  se monta aparte, fija a la izquierda—; en el celular deja
                  solo el botón que abre el menú deslizable de chats. Se pinta
                  solo si el usuario tiene el permiso. */}
              <ChatRail onDisponibleChange={setChatDisponible} tabSlot={tabSlot} />
              {/* Pulso del chat entre personas (mensajes directos y zumbidos
                  📳 en cualquier pantalla). No pinta nada. */}
              <ChatPulse />
              {/* In-app notification cards (2026-11-24): drawn in a portal, top-right / top on phones. */}
              <InAppToastHost />
              {isValentineWallSeason() && <ValentineWallRoot />}
              {/* Proyectos (2026-10-19): solo con el permiso del módulo; contador de
                  conversaciones con mensajes nuevos y panel con lo último. */}
              <ProyectosHeaderIcon tabSlot={tabSlot} />
              {/* Reuniones recientes (2026-11-23): Teams meetings of the signed-in account; only if enabled. */}
              <MeetingsHeaderIcon tabSlot={tabSlot} menuSlot={menuSlot} onMenuNavigate={() => setIsMobileMenuOpen(false)} />
              {/* Formación (2026-10-26): cursos o videos divulgados pendientes por ver; solo si hay. */}
              <FormacionHeaderIcon />
              {/* Acceso directo al Correo (2026-10-15): solo con el permiso del módulo. */}
              <CorreoHeaderIcon tabSlot={tabSlot} />
              <NotificationBell />
              {!tabBar && (
                <ActionIcon
                  // Phones: hidden also before the bar mounts, so it does not flash.
                  visibleFrom='sm'
                  variant='subtle'
                  color='gray'
                  onClick={toggleTheme}
                  title={theme === 'light' ? 'Modo oscuro' : 'Modo claro'}
                  aria-label={theme === 'light' ? 'Activar modo oscuro' : 'Activar modo claro'}
                >
                  {theme === 'light' ? <IconMoon size={18} /> : <IconSun size={18} />}
                </ActionIcon>
              )}
              {status === 'loading' ? (
                <Loader size='sm' />
              ) : session ? (
                <Menu
                  // Fixed id: auto ids differ between server and client and cause a hydration warning.
                  id='app-header-user-menu'
                  position='bottom-end'
                  offset={6}
                  withinPortal
                  shadow='none'
                  radius={12}
                  classNames={{ dropdown: 'app-macos-menu', item: 'app-macos-menu__item' }}
                >
                  <Menu.Target>
                    <button
                      className='flex items-center space-x-2 px-3 py-2 rounded-md transition-colors hover:opacity-90'
                      style={{ color: 'var(--app-text)' }}
                      aria-label='Menú de usuario'
                    >
                      <Avatar
                        src={session.user?.image}
                        alt={session.user?.name || 'Usuario'}
                        size='md'
                        className='object-contain'
                      >
                        {!session.user?.image && (session.user?.name?.charAt(0) || 'U')}
                      </Avatar>
                      <span className='hidden sm:block text-sm font-medium' style={{ color: 'var(--app-text)' }}>
                        {session.user?.name || 'Usuario'}
                      </span>
                    </button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item onClick={() => openSettings('cuenta')}>
                      Perfil
                    </Menu.Item>
                    {tabBar && (
                      <Menu.Item onClick={toggleTheme}>
                        {theme === 'light' ? 'Modo oscuro' : 'Modo claro'}
                      </Menu.Item>
                    )}
                    <Menu.Item onClick={handleSignOut}>
                      Cerrar sesión
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {tabBar && (
        <nav ref={setTabSlot} className={tabBarCss.bar} aria-label='Secciones' data-testid='phone-tab-bar'>
          <div className={tabBarCss.side} />
          <div className={tabBarCss.center} />
          <div className={tabBarCss.side} />
        </nav>
      )}
      {tabBar && tabSlot && (
        <PhoneTab
          slot={tabSlot}
          order={PHONE_TAB_ORDER.home}
          href={PROCESS_HUB_URL}
          icon={IconHome}
          label='Inicio'
          active={isHomeActive}
          testId='header-inicio'
          onClick={(event) => {
            if (!inHub) return;
            event.preventDefault();
            goToSection('process');
          }}
        />
      )}

      {settingsSection && (
        <ProfileSettingsModal opened={settingsOpen} section={settingsSection} onClose={() => setSettingsOpen(false)} />
      )}

      <div
        id='mobile-menu'
        className={`app-mobile-menu fixed top-16 left-0 w-full z-50 transform transition-transform duration-300 ease-in-out md:hidden shadow-lg ${
          isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        role='navigation'
        aria-label='Navegación móvil'
      >
        <nav className='px-4 py-4 space-y-2'>
          {dashboardItems.length > 0 && (
            <div>
              {hasManyDashboards ? (
                <>
                  <button
                    type='button'
                    className={`flex w-full items-center justify-between text-left text-base font-medium ${dashTriggerClass}`}
                    aria-expanded={mobileDashOpen}
                    onClick={() => setMobileDashOpen((open) => !open)}
                  >
                    Dashboard
                    <IconChevronDown
                      size={16}
                      className={`app-nav-chevron ${mobileDashOpen ? 'app-nav-chevron--open' : ''}`}
                      aria-hidden
                    />
                  </button>
                  {mobileDashOpen && (
                    <ul className='app-macos-menu app-macos-menu--inline'>
                      {dashboardItems.map((item) => (
                        <li key={item.key}>
                          <button
                            type='button'
                            className='app-macos-menu__item'
                            data-active={item.active || undefined}
                            onClick={() => openDashboardItem(item)}
                          >
                            {dashItemIcon(item)}
                            {item.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <button
                  type='button'
                  className={`block w-full text-left text-base font-medium ${dashTriggerClass}`}
                  onClick={() => singleDashboard && openDashboardItem(singleDashboard)}
                >
                  Dashboard
                </button>
              )}
            </div>
          )}
          {sectionCtx ? (
            <button
              type='button'
              className={`block w-full text-left text-base font-medium ${navLinkClass('process')}`}
              onClick={() => goToSection('process')}
            >
              Procesos
            </button>
          ) : (
            <Link
              href={PROCESS_HUB_URL}
              prefetch
              className={`block px-3 py-2 rounded-md text-base font-medium ${navLinkClass('process')}`}
              onClick={() => setIsMobileMenuOpen(false)}
            >
              Procesos
            </Link>
          )}
          <div ref={setMenuSlot} />
        </nav>
      </div>
    </>
  );
}
