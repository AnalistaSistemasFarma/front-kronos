import type { ComponentType } from 'react';
import {
  IconAtom,
  IconAward,
  IconBox,
  IconBrain,
  IconBriefcase,
  IconBuilding,
  IconBuildingBank,
  IconBuildingFactory2,
  IconBuildingStore,
  IconBuildingWarehouse,
  IconBulb,
  IconCalendarEvent,
  IconCamera,
  IconCash,
  IconCertificate,
  IconChartBar,
  IconChartPie,
  IconClipboardCheck,
  IconCloud,
  IconCode,
  IconCoin,
  IconCpu,
  IconDatabase,
  IconDna,
  IconFileText,
  IconFirstAidKit,
  IconFlag,
  IconFlask,
  IconGavel,
  IconHeadset,
  IconHeartbeat,
  IconKey,
  IconLeaf,
  IconLock,
  IconMail,
  IconMap2,
  IconMicroscope,
  IconPackage,
  IconPalette,
  IconPhone,
  IconPill,
  IconPlane,
  IconPlant2,
  IconReceipt,
  IconRecycle,
  IconReportMoney,
  IconRobot,
  IconRocket,
  IconScale,
  IconSchool,
  IconServer,
  IconSettings,
  IconShieldCheck,
  IconShip,
  IconShoppingBag,
  IconShoppingCart,
  IconSparkles,
  IconSpeakerphone,
  IconStar,
  IconStethoscope,
  IconTag,
  IconTarget,
  IconTool,
  IconTruck,
  IconTruckDelivery,
  IconUsers,
  IconUserStar,
  IconVaccine,
  IconWorld,
  IconMessages,
  IconPresentation,
} from '@tabler/icons-react';

/**
 * Logo library catalog (2026-12-03): Tabler icons (already a dependency) grouped by topic, with
 * Spanish labels and search tags. Shared by the library picker (LogoLibraryModal) and the automatic
 * logo of projects that have none (suggestProjectIcon).
 */

export type IconComponent = ComponentType<{ size?: number; stroke?: number; color?: string }>;
export type LibraryIcon = { key: string; label: string; tags: string; Icon: IconComponent };
export type LibraryGroup = { key: string; label: string; icons: LibraryIcon[] };

const icon = (key: string, label: string, tags: string, Icon: IconComponent): LibraryIcon => ({ key, label, tags, Icon });

/** Labels and tags are user-facing (Spanish) and power the search. */
export const LIBRARY_GROUPS: LibraryGroup[] = [
  {
    key: 'business',
    label: 'Negocio',
    icons: [
      icon('briefcase', 'Maletín', 'negocio empresa trabajo', IconBriefcase),
      icon('building', 'Edificio', 'oficina sede empresa', IconBuilding),
      icon('target', 'Objetivo', 'meta estrategia', IconTarget),
      icon('rocket', 'Cohete', 'lanzamiento proyecto nuevo', IconRocket),
      icon('bulb', 'Idea', 'innovacion mejora', IconBulb),
      icon('chart-bar', 'Gráfica', 'indicadores reporte kpi', IconChartBar),
      icon('chart-pie', 'Torta', 'informe analisis', IconChartPie),
      icon('award', 'Premio', 'calidad logro', IconAward),
      icon('flag', 'Bandera', 'hito meta', IconFlag),
      icon('star', 'Estrella', 'destacado favorito', IconStar),
      icon('speakerphone', 'Megáfono', 'mercadeo comunicacion campaña', IconSpeakerphone),
      icon('calendar', 'Calendario', 'agenda cronograma', IconCalendarEvent),
    ],
  },
  {
    key: 'finance',
    label: 'Finanzas y ventas',
    icons: [
      icon('coin', 'Moneda', 'dinero pago', IconCoin),
      icon('cash', 'Efectivo', 'tesoreria caja', IconCash),
      icon('receipt', 'Factura', 'cobro pago cuenta', IconReceipt),
      icon('report-money', 'Reporte financiero', 'contabilidad presupuesto', IconReportMoney),
      icon('bank', 'Banco', 'tesoreria finanzas', IconBuildingBank),
      icon('cart', 'Carrito', 'compras pedido', IconShoppingCart),
      icon('bag', 'Bolsa', 'ventas comercial', IconShoppingBag),
      icon('store', 'Tienda', 'punto de venta comercial', IconBuildingStore),
      icon('tag', 'Etiqueta', 'precio producto', IconTag),
    ],
  },
  {
    key: 'logistics',
    label: 'Logística',
    icons: [
      icon('truck', 'Camión', 'transporte despacho', IconTruck),
      icon('delivery', 'Entrega', 'envio domicilio', IconTruckDelivery),
      icon('warehouse', 'Bodega', 'inventario almacen', IconBuildingWarehouse),
      icon('package', 'Paquete', 'envio producto', IconPackage),
      icon('box', 'Caja', 'inventario empaque', IconBox),
      icon('ship', 'Barco', 'comex importacion exportacion', IconShip),
      icon('plane', 'Avión', 'comex viaje importacion', IconPlane),
      icon('world', 'Mundo', 'internacional latam', IconWorld),
      icon('map', 'Mapa', 'ruta zona', IconMap2),
      icon('factory', 'Planta', 'produccion manufactura', IconBuildingFactory2),
    ],
  },
  {
    key: 'health',
    label: 'Salud y laboratorio',
    icons: [
      icon('pill', 'Medicamento', 'farmacia droga', IconPill),
      icon('vaccine', 'Vacuna', 'inyectable salud', IconVaccine),
      icon('flask', 'Matraz', 'laboratorio quimica', IconFlask),
      icon('microscope', 'Microscopio', 'laboratorio analisis', IconMicroscope),
      icon('dna', 'ADN', 'biologia genetica', IconDna),
      icon('atom', 'Átomo', 'ciencia investigacion', IconAtom),
      icon('stethoscope', 'Estetoscopio', 'medico salud', IconStethoscope),
      icon('heartbeat', 'Pulso', 'salud monitoreo', IconHeartbeat),
      icon('first-aid', 'Botiquín', 'salud emergencia', IconFirstAidKit),
      icon('certificate', 'Certificado', 'calidad sgc norma', IconCertificate),
      icon('clipboard-check', 'Lista revisada', 'calidad auditoria', IconClipboardCheck),
    ],
  },
  {
    key: 'tech',
    label: 'Tecnología',
    icons: [
      icon('code', 'Código', 'desarrollo software', IconCode),
      icon('database', 'Base de datos', 'datos sql', IconDatabase),
      icon('server', 'Servidor', 'infraestructura', IconServer),
      icon('cloud', 'Nube', 'cloud servicio', IconCloud),
      icon('cpu', 'Procesador', 'hardware equipo', IconCpu),
      icon('robot', 'Robot', 'automatizacion agente ia', IconRobot),
      icon('brain', 'Cerebro', 'inteligencia artificial ia', IconBrain),
      icon('sparkles', 'Destellos', 'ia magia nuevo', IconSparkles),
      icon('shield', 'Escudo', 'seguridad proteccion', IconShieldCheck),
      icon('lock', 'Candado', 'seguridad acceso', IconLock),
      icon('key', 'Llave', 'acceso permisos', IconKey),
      icon('settings', 'Engranaje', 'configuracion procesos', IconSettings),
      icon('tool', 'Herramienta', 'mantenimiento soporte', IconTool),
    ],
  },
  {
    key: 'people',
    label: 'Personas y servicio',
    icons: [
      icon('messages', 'Conversación', 'chat mesa mesas discusion debate conversacion turnos', IconMessages),
      icon('presentation', 'Reunión', 'reunion reuniones comite exposicion junta', IconPresentation),
      icon('users', 'Equipo', 'personas grupo talento', IconUsers),
      icon('user-star', 'Talento', 'personas rrhh', IconUserStar),
      icon('headset', 'Soporte', 'servicio cliente mesa de ayuda', IconHeadset),
      icon('school', 'Formación', 'capacitacion educacion', IconSchool),
      icon('mail', 'Correo', 'comunicacion mensajes', IconMail),
      icon('phone', 'Teléfono', 'contacto llamadas', IconPhone),
      icon('scale', 'Balanza', 'juridico legal', IconScale),
      icon('gavel', 'Mazo', 'legal contratos', IconGavel),
      icon('file', 'Documento', 'archivo contrato', IconFileText),
      icon('leaf', 'Hoja', 'ambiental sostenible', IconLeaf),
      icon('plant', 'Planta', 'agro sostenible', IconPlant2),
      icon('recycle', 'Reciclaje', 'ambiental', IconRecycle),
      icon('palette', 'Paleta', 'diseño marca', IconPalette),
      icon('camera', 'Cámara', 'foto contenido', IconCamera),
    ],
  },
];


const normalizeWords = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

/** Neutral icons for projects whose text matches nothing (picked by a stable hash of the id). */
const FALLBACK_KEYS = ['briefcase', 'rocket', 'target', 'bulb', 'flag', 'star', 'sparkles', 'chart-bar'] as const;

const ALL_ICONS: LibraryIcon[] = LIBRARY_GROUPS.flatMap((g) => g.icons);

/** Tag words that are too generic to decide a logo on their own. */
const IGNORED = new Set(['nuevo', 'proyecto', 'datos', 'personas', 'producto', 'servicio', 'empresa', 'trabajo']);

/**
 * Automatic logo for a project WITHOUT an uploaded one (2026-12-03): the library icon whose label or
 * tags best match the project name and description (the name weighs double, its first words a bit
 * more). Words match by prefix
 * of at least 4 letters, so «mesas» finds «mesa» and «facturas» finds «factura». No match: a stable
 * neutral icon per project. Pure: same input, same icon (no flicker between screens).
 */
export function suggestProjectIcon(idProject: number, name: string, description?: string | null): LibraryIcon {
  const nameWords = normalizeWords(name);
  const descWords = normalizeWords(description ?? '');
  const matches = (tag: string, word: string) =>
    tag === word || (tag.length >= 4 && word.length >= 4 && (word.startsWith(tag) || tag.startsWith(word)));

  let best: LibraryIcon | null = null;
  let bestScore = 0;
  for (const item of ALL_ICONS) {
    const tags = normalizeWords(`${item.label} ${item.tags}`).filter((t) => !IGNORED.has(t));
    let score = 0;
    for (const tag of tags) {
      // Earlier words in the name weigh a little more (the topic usually comes first).
      const at = nameWords.findIndex((w) => matches(tag, w));
      if (at >= 0) score += 2 + 1 / (1 + at);
      if (descWords.some((w) => matches(tag, w))) score += 1;
    }
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  if (best) return best;

  const fallbackKey = FALLBACK_KEYS[Math.abs(idProject) % FALLBACK_KEYS.length];
  return ALL_ICONS.find((i) => i.key === fallbackKey) ?? ALL_ICONS[0];
}
