import {
  IconAddressBook,
  IconBuilding,
  IconCalculator,
  IconCash,
  IconCertificate,
  IconChartLine,
  IconDeviceLaptop,
  IconFolder,
  IconPalette,
  IconPill,
  IconReceipt2,
  IconRosetteDiscountCheck,
  IconScale,
  IconShoppingCart,
  IconSpeakerphone,
  IconTool,
  IconTruck,
  IconUsers,
} from '@tabler/icons-react';
import type { TablerIcon } from '../process/processVisuals';

/** Mantine colors: their `light` variants read on the light and the dark page. */
export type CategoryColor = 'blue' | 'cyan' | 'teal' | 'green' | 'lime' | 'yellow' | 'orange' | 'red' | 'pink' | 'grape' | 'violet' | 'indigo';

export type CategoryVisual = { icon: TablerIcon; color: CategoryColor };

/**
 * Icon and color of a request category by its name (2026-12-30), so the person finds it at a glance. The categories
 * are created per company in the flow editor, so they are matched by words; an unknown one keeps a stable color.
 */
const RULES: Array<{ test: RegExp } & CategoryVisual> = [
  { test: /abastec|comex|import|export|logist/, icon: IconTruck, color: 'cyan' },
  { test: /proveedor/, icon: IconAddressBook, color: 'orange' },
  { test: /compra/, icon: IconShoppingCart, color: 'orange' },
  { test: /regulator|sanitari|invima/, icon: IconCertificate, color: 'grape' },
  { test: /farmacovig|vigilancia/, icon: IconPill, color: 'red' },
  { test: /cartera|cobr/, icon: IconReceipt2, color: 'teal' },
  { test: /contab/, icon: IconCalculator, color: 'green' },
  { test: /tesorer|pago|banc/, icon: IconCash, color: 'yellow' },
  { test: /jurid|legal|contrat/, icon: IconScale, color: 'violet' },
  { test: /diseno|grafic|marca/, icon: IconPalette, color: 'pink' },
  { test: /mercadeo|marketing|comunicac/, icon: IconSpeakerphone, color: 'pink' },
  { test: /tecnolog|sistemas|soporte|informat/, icon: IconDeviceLaptop, color: 'blue' },
  { test: /venta|comercial|cliente/, icon: IconChartLine, color: 'lime' },
  { test: /talento|humano|nomina|personal|rrhh/, icon: IconUsers, color: 'pink' },
  { test: /calidad|sgc/, icon: IconRosetteDiscountCheck, color: 'teal' },
  { test: /mantenim|infraestruct/, icon: IconTool, color: 'orange' },
  { test: /administr/, icon: IconBuilding, color: 'indigo' },
];

const FALLBACK_COLORS: CategoryColor[] = ['blue', 'teal', 'grape', 'orange', 'indigo', 'cyan', 'lime', 'pink'];

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function categoryVisual(name: string): CategoryVisual {
  const text = plain(name);
  const hit = RULES.find((rule) => rule.test.test(text));
  if (hit) return { icon: hit.icon, color: hit.color };
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return { icon: IconFolder, color: FALLBACK_COLORS[hash % FALLBACK_COLORS.length] };
}

/** «Permiso, Vacaciones y 3 más»: what the category is for, from its own processes. */
export function categorySummary(processNames: string[], shown = 3): string {
  const names = [...new Set(processNames.map((n) => n.trim()).filter(Boolean))];
  if (names.length <= shown) return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  const rest = names.length - shown;
  return `${names.slice(0, shown).join(', ')} y ${rest} más`;
}
