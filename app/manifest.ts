import { shareTargetManifest } from '../lib/chat/compartir-share-target';
import type { MetadataRoute } from 'next';
import { ICONOS_PRUEBAS, esEntornoPruebas } from '../lib/entorno';
import { brandColor } from '../lib/brand/colors';
import { instanceBrand } from '../lib/brand/config';

const ICONOS_PRUEBAS_MANIFEST: MetadataRoute.Manifest['icons'] = [
  { src: ICONOS_PRUEBAS.png192, sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: ICONOS_PRUEBAS.png512, sizes: '512x512', type: 'image/png', purpose: 'any' },
];

export default function manifest(): MetadataRoute.Manifest {
  const base = manifestBase();
  // Another company's installation. The icon paths are the same: middleware.ts serves its images.
  const brand = instanceBrand();
  if (brand) {
    return {
      ...base,
      name: brand.name,
      short_name: brand.shortName,
      description: brand.description || base.description,
      theme_color: brandColor('#0078D4'),
    };
  }
  // Solo en el servidor de pruebas (SYNERLINK_ENTORNO=pruebas, ver lib/entorno).
  if (!esEntornoPruebas()) return base;
  return { ...base, name: 'SynerLink TEST', short_name: 'SynerLink TEST', icons: ICONOS_PRUEBAS_MANIFEST };
}

function manifestBase(): MetadataRoute.Manifest {
  return {
    name: 'SynerLink',
    short_name: 'SynerLink',
    description: 'Sistema de gestión de solicitudes',
    /*
     * ARRANQUE DIRECTO (2026-11-14): antes `start_url: '/'` abría la página
     * pública de presentación (animaciones, contadores) cada vez que se tocaba
     * el ícono, y de ahí había que entrar. Ahora abre la aplicación: con sesión
     * va al inicio de Procesos; sin sesión, el middleware lleva al login y
     * vuelve aquí.
     *
     * `id: '/'` FIJO: el navegador identifica la app instalada por su `id`
     * (que por defecto es el start_url). Sin fijarlo, cambiar el start_url la
     * convertía en OTRA app y las instaladas quedaban huérfanas.
     */
    id: '/',
    start_url: '/process',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0078D4',
    orientation: 'portrait-primary',
    /*
     * MENÚ «COMPARTIR» DE ANDROID (2026-10-22): con la PWA instalada desde
     * Chrome/Edge, SynerLink aparece al compartir fotos, archivos o texto
     * desde otras apps. El POST lo intercepta public/sw.js y abre
     * /process/chat/compartir. iOS no soporta share_target (ver
     * docs/compartir-en-synerlink.md).
     */
    share_target: shareTargetManifest(),
    /*
     * UN ARCHIVO POR TAMAÑO. Antes los tres apuntaban al mismo
     * `/iconocel.png`, que es de 2500 × 2500 y pesa 916 KB: el navegador se lo
     * descargaba completo para pintarlo de 192 px, y en Android el `maskable`
     * salía MORDIDO porque el lanzador recorta a círculo y la "S" del arte
     * llega hasta el borde.
     *
     * El maskable se generó aparte, con la "S" metida al 76 % sobre el mismo
     * degradado, de modo que el recorte circular nunca la corta. Ver
     * public/icons/.
     */
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
