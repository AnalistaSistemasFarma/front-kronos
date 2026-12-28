import { brandName } from '../brand/config';

export type PushDevice = 'iphone' | 'android' | 'desktop';

/** iPadOS presents itself as a Mac: the touch screen tells it apart. */
export function pushDevice(userAgent: string, touchPoints = 0): PushDevice {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) return 'iphone';
  return /Android/i.test(userAgent) ? 'android' : 'desktop';
}

/**
 * How to allow the notices again after the person blocked them: the browser does not let the page
 * ask twice. On iPhone only the installed app can have them, so its settings are the ones to open.
 */
export function unblockSteps(device: PushDevice, installed: boolean): { blockedBy: string; steps: string[] } {
  const app = brandName();
  if (device === 'iphone') {
    return {
      blockedBy: `El celular tiene bloqueados los avisos de ${app}.`,
      steps: ['Abra Ajustes del celular.', 'Entre a Notificaciones.', `Elija ${app} y permita las notificaciones.`],
    };
  }
  if (device === 'android') {
    return {
      blockedBy: `El celular tiene bloqueados los avisos de ${app}.`,
      steps: installed
        ? ['Abra Ajustes del celular.', `Entre a Aplicaciones y elija ${app}.`, 'Toque Notificaciones y permítalas.']
        : ['Toque el ícono que está junto a la dirección de la página.', 'Entre a Permisos y luego a Notificaciones.', 'Permítalas y recargue la página.'],
    };
  }
  return {
    blockedBy: `El navegador tiene bloqueados los avisos de ${app}.`,
    steps: ['Haga clic en el ícono que está junto a la dirección de la página.', 'Busque Notificaciones y elija Permitir.', 'Recargue la página.'],
  };
}
