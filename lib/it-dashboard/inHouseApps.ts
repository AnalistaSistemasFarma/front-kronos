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

/**
 * Who can reach a port (2026-12-24). It is declared by a person in the form, never guessed
 * from the port number or from the port test, which runs inside the company network.
 */
export const PORT_EXPOSURES = [
  { value: 'internal', label: 'Red interna', color: 'blue' },
  { value: 'internet-tls', label: 'Internet, cifrado', color: 'teal' },
  { value: 'internet-plain', label: 'Internet, sin cifrar', color: 'red' },
  { value: 'undeclared', label: 'Sin declarar', color: 'gray' },
] as const;
export type PortExposure = (typeof PORT_EXPOSURES)[number]['value'];

export interface AppPort {
  port: number;
  label: string;
  exposure: PortExposure;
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
export const PORT_LABEL_MAX = 40;
/** Size of it_in_house_app_server.ports. */
const PORTS_TEXT_MAX = 1000;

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

const EXPOSURE_TAG = /\s*\[(internal|internet-tls|internet-plain)\]$/;

/**
 * Stored text, `8445 Web [internet-tls], 3003 Proxy [internal]`, to ports. Records saved
 * before the exposure existed have no tag: they are read as undeclared. Null when a part is not valid.
 */
export function parsePorts(value: string): AppPort[] | null {
  const out: AppPort[] = [];
  for (const part of value.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean)) {
    const exposure = (EXPOSURE_TAG.exec(part)?.[1] ?? 'undeclared') as PortExposure;
    const text = part.replace(EXPOSURE_TAG, '');
    const digits = /^\d+/.exec(text)?.[0] ?? '';
    const port = Number(digits);
    if (port < 1 || port > 65535) return null;
    const label = text.slice(digits.length).replace(/^[\s:-]+/, '').slice(0, PORT_LABEL_MAX).trim();
    if (!out.some((p) => p.port === port)) out.push({ port, label, exposure });
  }
  return out.length <= MAX_APP_PORTS ? out : null;
}

export const formatPorts = (ports: AppPort[]): string =>
  ports.map((p) => `${p.port}${p.label ? ` ${p.label}` : ''}${p.exposure === 'undeclared' ? '' : ` [${p.exposure}]`}`).join(', ');

/** Ports of the form, one object per row. Blank rows are skipped. */
function validatePorts(raw: unknown): { ports: AppPort[] } | { error: string } {
  // Text of a page opened before 2026-12-24: accepted, so its ports are not lost.
  if (typeof raw === 'string') {
    const parsed = parsePorts(raw);
    return parsed ? { ports: parsed } : { error: 'revise los puertos' };
  }
  const ports: AppPort[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const src = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const digits = asText(src.port);
    // The separators and the tag marks of the stored text cannot be part of a label.
    const label = asText(src.label).replace(/[,;[\]\s]+/g, ' ').trim().slice(0, PORT_LABEL_MAX).trim();
    if (!digits && !label) continue;
    const port = /^\d{1,5}$/.test(digits) ? Number(digits) : 0;
    if (port < 1 || port > 65535) return { error: 'escriba cada puerto con un número de 1 a 65535' };
    if (ports.some((p) => p.port === port)) return { error: `el puerto ${port} está repetido` };
    const exposure = PORT_EXPOSURES.find((e) => e.value === src.exposure)?.value;
    if (!exposure) return { error: `elija desde dónde se accede al puerto ${port}` };
    ports.push({ port, label, exposure });
  }
  if (ports.length > MAX_APP_PORTS) return { error: `máximo ${MAX_APP_PORTS} puertos` };
  if (formatPorts(ports).length > PORTS_TEXT_MAX) return { error: 'use descripciones más cortas en los puertos' };
  return { ports };
}

export type PublicWarning = 'internal-answers' | 'undeclared-answers';

/** Compares what was declared with the answer of the public address. No answer proves nothing. */
export function publicWarning(exposure: PortExposure, answersInPublic: boolean): PublicWarning | null {
  if (!answersInPublic) return null;
  if (exposure === 'internal') return 'internal-answers';
  return exposure === 'undeclared' ? 'undeclared-answers' : null;
}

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
    const ports = validatePorts(src.ports);
    if ('error' in ports) return { error: `${where}: ${ports.error}` };
    servers.push({ environment, name: asText(src.name).slice(0, 120) || host, host, ports: ports.ports });
  }
  return { servers };
}

/** Body of POST / PUT. */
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
