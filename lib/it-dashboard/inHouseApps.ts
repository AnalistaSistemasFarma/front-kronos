import { isValidHost } from './noc';
import { parsePhotoDataUrl } from './photo';

/**
 * Dashboard TI - Software → own applications (tables it_in_house_app and
 * it_in_house_app_server, 2026-12-23, Nicolás Rivera): what each application is
 * built with, its GitHub repository and the servers and ports where it runs.
 * Pure helpers. Server addresses live only in the database: this repository is public.
 */

export const APP_ENVIRONMENTS = [
  { value: 'production', label: 'Producción', color: 'teal' },
  { value: 'testing', label: 'Pruebas', color: 'orange' },
] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number]['value'];

/** Keys of the drawings used when the application has no logo (see InHouseAppIcon). */
export const APP_ICONS = [
  { value: 'app', label: 'Aplicación' },
  { value: 'web', label: 'Página web' },
  { value: 'api', label: 'Servicio o API' },
  { value: 'mail', label: 'Correo' },
  { value: 'signature', label: 'Firmas' },
  { value: 'chart', label: 'Tablero' },
  { value: 'cart', label: 'Compras y ventas' },
  { value: 'robot', label: 'Inteligencia artificial' },
  { value: 'people', label: 'Personas' },
  { value: 'health', label: 'Salud' },
  { value: 'shield', label: 'Seguridad' },
] as const;
export type AppIcon = (typeof APP_ICONS)[number]['value'];

export interface AppPort {
  port: number;
  label: string;
}

export interface AppServerInput {
  environment: AppEnvironment;
  name: string;
  host: string;
  ports: AppPort[];
}

export interface AppServer extends AppServerInput {
  id: number;
}

export interface InHouseAppInput {
  /** Null = the application serves the whole group. */
  companyId: number | null;
  name: string;
  description: string;
  icon: AppIcon;
  /** data:image/…;base64 or ''. */
  logo: string;
  url: string;
  /** owner/name in GitHub, or ''. */
  repository: string;
  /** Branches whose changes are shown; empty = default branch. */
  branches: string[];
  languages: string[];
  /** Typed by hand, for applications without a repository. */
  dependencies: string[];
  servers: AppServerInput[];
}

export interface InHouseApp extends Omit<InHouseAppInput, 'servers'> {
  id: number;
  company: string;
  servers: AppServer[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export const APP_LIMITS = { name: 120, description: 500, url: 300, branches: 200, languages: 300, dependencies: 1000 } as const;
export const APP_LOGO_MAX_CHARS = 200_000;
/** Longest side of the logo after the browser resize (px). */
export const APP_LOGO_SIDE = 160;
export const MAX_APP_SERVERS = 20;
export const MAX_APP_PORTS = 20;
const PORT_LABEL_MAX = 40;

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/** Comma separated text (or list) to a list without blanks or repeats. */
export function splitList(value: unknown): string[] {
  const parts = Array.isArray(value) ? value.map(asText) : asText(value).split(',');
  return [...new Set(parts.map((p) => p.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/** Accepts owner/name or the full GitHub address. Null when it is not valid. */
export function parseRepository(value: string): string | null {
  const clean = value.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^github\.com\//i, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  return REPOSITORY.test(clean) && !clean.includes('..') ? clean : null;
}

/** «8445 Web, 3003 Proxy» → ports with their label. Null when a part is not valid. */
export function parsePorts(value: string): AppPort[] | null {
  const out: AppPort[] = [];
  for (const part of value.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean)) {
    const digits = /^\d+/.exec(part)?.[0] ?? '';
    const port = Number(digits);
    if (port < 1 || port > 65535) return null;
    const label = part.slice(digits.length).replace(/^[\s:-]+/, '').slice(0, PORT_LABEL_MAX).trim();
    if (!out.some((p) => p.port === port)) out.push({ port, label });
  }
  return out.length <= MAX_APP_PORTS ? out : null;
}

export const formatPorts = (ports: AppPort[]): string => ports.map((p) => `${p.port}${p.label ? ` ${p.label}` : ''}`).join(', ');

export type InHouseAppErrors = Partial<Record<keyof InHouseAppInput, string>>;
export type InHouseAppValidation = { ok: true; value: InHouseAppInput } | { ok: false; errors: InHouseAppErrors };

function validateServers(raw: unknown): { servers: AppServerInput[] } | { error: string } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_APP_SERVERS) return { error: `Máximo ${MAX_APP_SERVERS} servidores` };
  const servers: AppServerInput[] = [];
  for (const [i, item] of list.entries()) {
    const src = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const where = `Servidor ${i + 1}`;
    const environment = APP_ENVIRONMENTS.find((e) => e.value === src.environment)?.value;
    if (!environment) return { error: `${where}: elija el ambiente` };
    const host = asText(src.host).toLowerCase();
    if (!isValidHost(host)) return { error: `${where}: escriba una IP o un nombre de equipo válido` };
    const ports = parsePorts(asText(src.ports));
    if (!ports) return { error: `${where}: revise los puertos. Ejemplo: 8445 Web, 3003 Proxy` };
    servers.push({ environment, name: asText(src.name).slice(0, 120) || host, host, ports });
  }
  return { servers };
}

/** Body of POST / PUT. The ports of each server arrive as text. */
export function validateInHouseApp(body: unknown): InHouseAppValidation {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: InHouseAppErrors = {};

  const name = asText(src.name);
  if (!name) errors.name = 'Escriba el nombre del aplicativo';
  else if (name.length > APP_LIMITS.name) errors.name = `Máximo ${APP_LIMITS.name} caracteres`;
  const description = asText(src.description);
  if (description.length > APP_LIMITS.description) errors.description = `Máximo ${APP_LIMITS.description} caracteres`;

  let companyId: number | null = null;
  if (src.companyId != null && src.companyId !== '') {
    companyId = Number(src.companyId);
    if (!Number.isSafeInteger(companyId) || companyId <= 0) errors.companyId = 'Empresa no válida';
  }

  const url = asText(src.url);
  if (url && (!/^https?:\/\/[^\s"'<>]+$/i.test(url) || url.length > APP_LIMITS.url)) {
    errors.url = 'Escriba la dirección completa, con https://';
  }

  const rawRepository = asText(src.repository);
  const repository = rawRepository ? parseRepository(rawRepository) : '';
  if (repository == null) errors.repository = 'Escriba el repositorio como propietario/nombre';

  const branches = splitList(src.branches);
  if (branches.some((b) => !BRANCH.test(b) || b.includes('..')) || branches.join(',').length > APP_LIMITS.branches) {
    errors.branches = 'Revise el nombre de las ramas';
  }
  const languages = splitList(src.languages);
  if (languages.join(',').length > APP_LIMITS.languages) errors.languages = `Máximo ${APP_LIMITS.languages} caracteres`;
  const dependencies = splitList(src.dependencies);
  if (dependencies.join(',').length > APP_LIMITS.dependencies) errors.dependencies = `Máximo ${APP_LIMITS.dependencies} caracteres`;

  const logo = asText(src.logo);
  if (logo) {
    const parsed = parsePhotoDataUrl(logo);
    if (!parsed.ok) errors.logo = parsed.error;
    else if (logo.length > APP_LOGO_MAX_CHARS) errors.logo = 'El logo es muy pesado';
  }

  const servers = validateServers(src.servers);
  if ('error' in servers) errors.servers = servers.error;

  if (Object.keys(errors).length || repository == null || 'error' in servers) return { ok: false, errors };
  return {
    ok: true,
    value: {
      companyId,
      name,
      description,
      icon: APP_ICONS.find((i) => i.value === src.icon)?.value ?? 'app',
      logo,
      url,
      repository,
      branches,
      languages,
      dependencies,
      servers: servers.servers,
    },
  };
}
