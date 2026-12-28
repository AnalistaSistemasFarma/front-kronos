import type { Access, Catalog, Connection, ControlRule, Effect } from './engine';

/** Plain Spanish for the rules. Technical names stay as secondary data on the screen. */

export const EFFECT_LABEL: Record<Effect, string> = { deny: 'Bloqueado', confirm: 'Pide aprobación', allow: 'Permitido' };
export const EFFECT_COLOR: Record<Effect, string> = { deny: 'red', confirm: 'orange', allow: 'green' };
export const ACCESS_LABEL: Record<Access | '*', string> = { read: 'Leer', write: 'Escribir o crear', '*': 'Leer y escribir' };

const COMPANIES: Record<string, string> = { FARMALOGICA: 'Farmalogica', RYAN: 'Ryan', ABAMIA: 'Abamia', MEDITRACK: 'Meditrack', KELAB: 'Kelab' };
const words = (code: string) => code.split('_').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
/** A code with an underscore has the words of the name: ACME_LABS is Acme Labs. */
export const companyLabel = (code: string) => COMPANIES[code] ?? (code.includes('_') ? words(code) : code);

export const KIND_LABEL: Record<Connection['kind'], string> = {
  site: 'Sitio de SharePoint', folder: 'Carpeta', file: 'Archivo', drive: 'OneDrive', mailbox: 'Buzón', calendar: 'Calendario',
  transcripts: 'Transcripciones', recordings: 'Grabaciones', chats: 'Chats de Teams',
};
export const LIMIT_LABEL: Record<Connection['limited_by'], string> = {
  server: 'El conector impide salir de este límite.',
  runtime: 'El agente impide salir de este límite. El conector de esta empresa todavía no puede hacerlo.',
  none: 'El conector no pone límite.',
};

const REASONS: Record<string, string> = {
  'unknown-tool': 'El agente no tiene esa función.',
  'site-not-in-list': 'Ese sitio no está en la lista autorizada del agente.',
  'blocked-value': 'La consulta pide datos personales protegidos.',
  'unknown-company': 'La empresa no está permitida o el registro no la indica.',
  'missing-identity': 'No se sabe quién escribe.',
  'default-deny': 'Ninguna regla de la política base lo permite. Todo lo que no está permitido se niega.',
};

export function targetLabel(catalog: Catalog, rule: Pick<ControlRule, 'target_kind' | 'target'>): string {
  if (rule.target_kind === 'all') return 'Todas las funciones';
  if (rule.target_kind === 'group') return catalog.groups.find((g) => g.id === rule.target)?.label ?? rule.target;
  return catalog.tools.find((t) => t.name === rule.target)?.label ?? rule.target;
}

/** One sentence for a rule: "Bloqueado para todas las personas: Correo. Leer. Todas las empresas." */
export function ruleSentence(catalog: Catalog, rule: Omit<ControlRule, 'id' | 'ends_at'>): string {
  const who = rule.person === '*' ? 'todas las personas' : rule.person;
  const where = rule.company === '*' ? 'Todas las empresas' : companyLabel(rule.company);
  return `${EFFECT_LABEL[rule.effect]} para ${who}: ${targetLabel(catalog, rule)}. ${ACCESS_LABEL[rule.access]}. ${where}.`;
}

export function explain(rule: string): string {
  if (rule.startsWith('control:')) return `Lo decide la regla ${rule.slice(8)} de esta pantalla.`;
  return REASONS[rule] ?? `Lo decide la política base del agente (${rule}).`;
}

export function formatMoment(iso: string | null): string {
  if (!iso) return 'Nunca';
  return new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
