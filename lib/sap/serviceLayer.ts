import * as https from 'https';
import { beginSapCall, noteSapLogin, noteSapLogout } from './callMetrics';
import { holdSession, releaseSession, waitLoginTurn } from './loginGuard';

/**
 * Cliente server-side del SAP Service Layer (OData v1).
 *
 * Centraliza Login / GET / Logout para no repetir el patron en cada route.
 * Pensado para uso EXCLUSIVO
 * en el servidor: las credenciales nunca deben viajar al navegador.
 *
 * Los Service Layer de las empresas usan certificados autofirmados, por eso el
 * agente HTTPS deshabilita la verificacion TLS (igual que SAPSEND y el modulo
 * de compras actual).
 *
 * Cada llamada se registra en callMetrics (concurrencia/latencia) para el
 * monitor Service Layer.
 */

const sapAgent = new https.Agent({ rejectUnauthorized: false });

interface SapFetchInit {
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** Destroys the request when no complete answer arrived in this time (default: no limit). */
  timeoutMs?: number;
  /** Destroys the request when aborted. */
  signal?: AbortSignal;
}

/** Optional limits of a read (used by "Mis tableros"; other callers keep the previous behavior). */
export interface SapReadLimits {
  /** Limit of ONE request (one page of results). */
  timeoutMs?: number;
  /** Hard stop: destroys the request in flight. */
  signal?: AbortSignal;
}

interface SapFetchResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  /** Cuerpo crudo (archivos de Attachments2). */
  buffer: () => Promise<Buffer>;
  contentType: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- espeja la firma de Response.json() del fetch nativo
  json: () => Promise<any>;
}

/**
 * Reemplazo de `fetch()` para el Service Layer, via `https.request`.
 *
 * El `fetch` nativo de Node (undici) NO soporta la opcion `agent` de
 * `https.Agent` (esa opcion es de `http.request`/`https.request`; undici usa
 * `dispatcher`, que no esta disponible sin instalar el paquete `undici`
 * aparte). Pasarle `agent` a `fetch` queda ignorado en silencio: la
 * verificacion TLS por defecto sigue activa y falla con
 * ERR_TLS_CERT_ALTNAME_INVALID al conectar por IP contra un certificado
 * emitido para el nombre de dominio (ver incidente "Articulos OLP: fetch
 * failed", 2026-09-17). `https.request` si respeta `agent`, por eso este
 * wrapper delega en el modulo `https` en vez de `fetch`.
 */
function sapFetchRaw(url: string, init: SapFetchInit): Promise<SapFetchResponse> {
  return new Promise((resolvePromise, rejectPromise) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resolve = (r: SapFetchResponse) => {
      clearTimeout(timer);
      resolvePromise(r);
    };
    const reject = (e: Error) => {
      clearTimeout(timer);
      rejectPromise(e);
    };
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: init.method,
        headers: init.headers,
        agent: sapAgent,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        // The connection may be cut after the headers arrived (timeout, abort, network).
        res.on('error', reject);
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const bodyText = raw.toString('utf8');
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => bodyText,
            buffer: async () => raw,
            contentType: String(res.headers['content-type'] ?? 'application/octet-stream'),
            json: async () => JSON.parse(bodyText),
          });
        });
      }
    );
    req.on('error', reject);
    if (init.timeoutMs) {
      timer = setTimeout(() => {
        const error = new SapError('SAP Service Layer did not answer in time', 504);
        reject(error);
        req.destroy(error);
      }, init.timeoutMs);
    }
    if (init.body) req.write(init.body);
    req.end();
  });
}

/** sapFetch con métricas de concurrencia/latencia por CompanyDB. */
async function sapFetch(
  url: string,
  init: SapFetchInit,
  companyDB = '(sin-db)'
): Promise<SapFetchResponse> {
  const end = beginSapCall(url, companyDB);
  try {
    const res = await sapFetchRaw(url, init);
    end(res.status);
    return res;
  } catch (err) {
    end(0);
    throw err;
  }
}

export class SapError extends Error {
  status: number;
  detail: string;
  companyId?: number;

  constructor(message: string, status: number, detail = '', companyId?: number) {
    super(message);
    this.name = 'SapError';
    this.status = status;
    this.detail = detail;
    this.companyId = companyId;
  }

  /**
   * Mensaje legible que devuelve SAP en el cuerpo del error
   * (error.message.value). Si no se puede extraer, cae al message generico.
   * Evita mostrarle al usuario solo "fallo (400)".
   */
  get friendly(): string {
    return extractSapMessage(this.detail) ?? this.message;
  }

  /** 412: el documento cambio desde la lectura (falla de If-Match / ETag). */
  get isPreconditionFailed(): boolean {
    return this.status === 412;
  }
}

/**
 * Extrae el mensaje legible del cuerpo de error del Service Layer
 * (SAP responde { error: { message: { value: "..." } } }). Devuelve null si no
 * se puede extraer. Se usa para que el `message` del SapError YA traiga la causa
 * real (no depende de getters ni de instanceof en el consumidor).
 */
function extractSapMessage(detail: string): string | null {
  try {
    const d = JSON.parse(detail);
    const value = d?.error?.message?.value ?? d?.error?.message;
    if (value) return String(value);
  } catch {
    /* el detalle no es JSON */
  }
  return null;
}

/** Construye el message del error incluyendo la causa real de SAP si existe. */
function sapErrorMessage(fallback: string, detail: string): string {
  const sap = extractSapMessage(detail);
  return sap ? sap : fallback;
}

export interface SapCredentials {
  /** Ej. https://servicelayer.gsslatam.com:50000 (con o sin barra final). */
  baseUrl: string;
  username: string;
  password: string;
  /** CompanyDB de SAP B1 (ej. FARMALOGICA_PROD). */
  companyDB: string;
}

export interface SapSession {
  sessionId: string;
  baseUrl: string;
  expiresAt: number;
  /** CompanyDB usada en el Login; alimenta el monitor de concurrencia. */
  companyDB: string;
}

/** Quita barras finales para construir las URLs de forma consistente. */
function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function dbOf(session: SapSession): string {
  return session.companyDB || '(sin-db)';
}

/**
 * Inicia sesion en el Service Layer y devuelve el B1SESSION.
 * No registra credenciales en consola.
 */
export async function sapLogin(creds: SapCredentials, limits: SapReadLimits = {}): Promise<SapSession> {
  let session = await openSession(creds, limits);
  // The id of another live session: closing it would cut the other caller, so it is only discarded.
  for (let i = 0; i < 2 && !holdSession(session.sessionId, session.expiresAt); i++) session = await openSession(creds, limits);
  noteSapLogin(session.sessionId, session.baseUrl, session.companyDB, session.expiresAt);
  lifecycles.set(session, { creds, closed: false, renewal: null });
  return session;
}

/** What a read needs to replace a dead session. Kept apart so credentials never travel in SapSession. */
interface SessionLifecycle {
  creds: SapCredentials;
  /** Logout was called: a late read must not open a session that nobody would close. */
  closed: boolean;
  /** Parallel reads that fail together share one login. */
  renewal: Promise<void> | null;
}
const lifecycles = new WeakMap<SapSession, SessionLifecycle>();

const RENEWAL_TIMEOUT_MS = 20_000;

/** Puts a new login in the same session object. False when the session cannot be replaced. */
async function renewSession(session: SapSession, deadId: string): Promise<boolean> {
  const life = lifecycles.get(session);
  if (!life || life.closed) return false;
  // Another read of this session already replaced it.
  if (session.sessionId !== deadId) return true;
  life.renewal ??= (async () => {
    const fresh = await sapLogin(life.creds, { timeoutMs: RENEWAL_TIMEOUT_MS });
    noteSapLogout(deadId);
    releaseSession(deadId);
    session.sessionId = fresh.sessionId;
    session.expiresAt = fresh.expiresAt;
  })().finally(() => {
    life.renewal = null;
  });
  try {
    await life.renewal;
  } catch {
    return false;
  }
  return !life.closed;
}

/**
 * GET with ONE retry on a new login when SAP answers 401 (the session died: timeout, restart, or
 * another caller closed the same id). Only reads come through here. Writes never retry: they keep
 * reporting the 401 to their caller.
 */
async function sapRead(
  session: SapSession,
  path: string,
  headers: Record<string, string> = {},
  limits: SapReadLimits = {}
): Promise<SapFetchResponse> {
  const cleanPath = path.replace(/^\/+/, '');
  const url = `${session.baseUrl}/b1s/v1/${cleanPath}`;
  const send = () =>
    sapFetch(url, { method: 'GET', headers: { ...headers, Cookie: `B1SESSION=${session.sessionId}` }, ...limits }, dbOf(session));
  const usedId = session.sessionId;
  const response = await send();
  if (response.status !== 401 || !(await renewSession(session, usedId))) return response;
  console.warn('[sap] read repeated with a new session', dbOf(session), cleanPath.split(/[?(]/)[0]);
  return send();
}

async function openSession(creds: SapCredentials, limits: SapReadLimits): Promise<SapSession> {
  const baseUrl = normalizeBase(creds.baseUrl);
  const companyDB = creds.companyDB;

  await waitLoginTurn(baseUrl);
  const response = await sapFetch(
    `${baseUrl}/b1s/v1/Login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        UserName: creds.username,
        Password: creds.password,
        CompanyDB: companyDB,
      }),
      ...limits,
    },
    companyDB
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(`SAP Login fallido (${response.status})`, response.status, detail);
  }

  const data = await response.json();
  const sessionId: string | undefined = data?.SessionId;
  if (!sessionId) {
    throw new SapError('SAP Login no devolvio SessionId', 502);
  }

  // SessionTimeout viene en minutos; por defecto SAP usa 30.
  const timeoutMin = typeof data?.SessionTimeout === 'number' ? data.SessionTimeout : 30;
  const expiresAt = Date.now() + timeoutMin * 60 * 1000;
  return {
    sessionId,
    baseUrl,
    expiresAt,
    companyDB,
  };
}

/**
 * GET generico al Service Layer. `path` es la ruta relativa a /b1s/v1/
 * (ej. "FAR_RegiSanitario?$top=1"). Lanza SapError(401) si la sesion expiro.
 */
export async function sapGet<T = unknown>(
  session: SapSession,
  path: string,
  extraHeaders?: Record<string, string>,
  limits: SapReadLimits = {}
): Promise<T> {
  const response = await sapRead(session, path, { 'Content-Type': 'application/json', ...extraHeaders }, limits);

  if (response.status === 401) {
    throw new SapError('La sesión con SAP expiró o no es válida', 401);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP GET ${path} fallo (${response.status})`, detail), response.status, detail);
  }

  return response.json() as Promise<T>;
}

/** GET returning the raw text (e.g. `view.svc/$metadata`, XML). */
export async function sapGetText(session: SapSession, path: string): Promise<string> {
  const response = await sapRead(session, path);
  if (response.status === 401) throw new SapError('La sesión con SAP expiró o no es válida', 401);
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP GET ${path} fallo (${response.status})`, detail), response.status, detail);
  }
  return response.text();
}

/** GET de un archivo (p. ej. `Attachments2(n)/$value?filename='x.pdf'`): devuelve el contenido crudo. */
export async function sapGetBinary(session: SapSession, path: string): Promise<{ data: Buffer; contentType: string }> {
  const response = await sapRead(session, path);
  if (response.status === 401) throw new SapError('La sesión con SAP expiró o no es válida', 401);
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP GET ${path} fallo (${response.status})`, detail), response.status, detail);
  }
  return { data: await response.buffer(), contentType: response.contentType };
}

/**
 * GET que recorre TODA la paginacion del Service Layer. SAP entrega por paginas
 * (PageSize por defecto = 20, sin importar el $top); este helper pide paginas
 * grandes con el header `Prefer: odata.maxpagesize` y sigue `@odata.nextLink`
 * (u `odata.nextLink`) hasta agotar el conjunto o alcanzar `cap` filas (tope de
 * seguridad). Reutilizable por todos los modulos para "ver/descargar todo".
 */
export async function sapGetAll<T = Record<string, unknown>>(
  session: SapSession,
  path: string,
  opts: SapReadLimits & {
    pageSize?: number;
    cap?: number;
    /** Called before every page: throw to stop between pages, without cutting a request in flight. */
    beforePage?: () => void;
  } = {}
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 500;
  const cap = opts.cap ?? 20000;
  const headers = { Prefer: `odata.maxpagesize=${pageSize}` };

  const out: T[] = [];
  let next: string | null = path.replace(/^\/+/, '');

  while (next && out.length < cap) {
    opts.beforePage?.();
    const page: { value?: T[]; 'odata.nextLink'?: string; '@odata.nextLink'?: string } =
      await sapGet(session, next, headers, { timeoutMs: opts.timeoutMs, signal: opts.signal });
    out.push(...(page.value ?? []));
    const link = page['@odata.nextLink'] ?? page['odata.nextLink'] ?? null;
    next = link ? link.replace(/^\/+/, '').replace(/^b1s\/v1\//, '') : null;
    // view.svc answers with a nextLink relative to view.svc/ ("Vista?$skip=500").
    if (next && path.replace(/^\/+/, '').startsWith('view.svc/') && !next.startsWith('view.svc/')) next = `view.svc/${next}`;
  }

  return out.slice(0, cap);
}

/**
 * POST generico al Service Layer (ej. crear un UDO). Devuelve el cuerpo de la
 * respuesta (en SAP B1, el objeto creado, con DocEntry/DocNum).
 */
export async function sapPost<T = unknown>(
  session: SapSession,
  path: string,
  body: unknown
): Promise<T> {
  const url = `${session.baseUrl}/b1s/v1/${path.replace(/^\/+/, '')}`;

  const response = await sapFetch(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `B1SESSION=${session.sessionId}`,
      },
      body: JSON.stringify(body),
    },
    dbOf(session)
  );

  if (response.status === 401) {
    throw new SapError('La sesión con SAP expiró o no es válida', 401);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP POST ${path} fallo (${response.status})`, detail), response.status, detail);
  }

  return response.json() as Promise<T>;
}

/**
 * POST a una acción del Service Layer que responde TEXTO PLANO (`text/plain`), no JSON.
 * Ej.: SBOBobService_GetSystemCurrency → `USD`, SBOBobService_GetLocalCurrency → `COP`,
 * SBOBobService_GetCurrencyRate → `3221.190000` (verificado en pruebas OLP, 2026-11-05).
 * Con `sapPost` esas respuestas fallan en JSON.parse («"COP" is not valid JSON»).
 */
export async function sapPostText(session: SapSession, path: string, body: unknown): Promise<string> {
  const url = `${session.baseUrl}/b1s/v1/${path.replace(/^\/+/, '')}`;
  const response = await sapFetch(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `B1SESSION=${session.sessionId}` },
      body: JSON.stringify(body),
    },
    dbOf(session)
  );
  if (response.status === 401) throw new SapError('La sesión con SAP expiró o no es válida', 401);
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new SapError(sapErrorMessage(`SAP POST ${path} fallo (${response.status})`, text), response.status, text);
  }
  return text;
}

/**
 * PATCH generico al Service Layer (ej. editar un UDO o agregar lineas a una
 * coleccion hija). SAP responde 204 No Content en exito.
 *
 * `replaceCollections=true` agrega el header B1S-ReplaceCollectionsOnPatch, que
 * REEMPLAZA las colecciones hijas en vez de hacer merge/append. Para AGREGAR
 * un log a la bitacora (append), dejarlo en false.
 */
export async function sapPatch(
  session: SapSession,
  path: string,
  body: unknown,
  replaceCollections = false,
  opts: { ifMatch?: string } = {}
): Promise<void> {
  const url = `${session.baseUrl}/b1s/v1/${path.replace(/^\/+/, '')}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Cookie: `B1SESSION=${session.sessionId}`,
  };
  if (replaceCollections) headers['B1S-ReplaceCollectionsOnPatch'] = 'true';
  // Control optimista: SAP responde 412 si el documento cambio desde que se leyo
  // (valor de `odata.etag`). Evita que dos decisiones pisen el mismo borrador.
  if (opts.ifMatch) headers['If-Match'] = opts.ifMatch;

  const response = await sapFetch(
    url,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(body),
    },
    dbOf(session)
  );

  if (response.status === 401) {
    throw new SapError('La sesión con SAP expiró o no es válida', 401);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP PATCH ${path} fallo (${response.status})`, detail), response.status, detail);
  }
}

/** Archivo para un envio multipart (p. ej. Attachments2). */
export interface SapFilePart {
  filename: string;
  contentType: string;
  data: Buffer;
}

/** Arma el cuerpo multipart/form-data que espera Attachments2 (mismo formato que SAPSEND). */
export function buildMultipartBody(files: SapFilePart[], boundary: string): Buffer {
  const chunks: Buffer[] = [];
  const quote = (s: string) => s.replace(/["\r\n]/g, '_');
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quote(f.filename)}"\r\n` +
          `Content-Type: ${f.contentType}\r\n\r\n`
      ),
      f.data,
      Buffer.from('\r\n')
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

/**
 * Sube archivos al Service Layer en multipart/form-data. POST crea un registro
 * (Attachments2 -> devuelve AbsoluteEntry); PATCH Attachments2(n) agrega lineas
 * al registro existente.
 */
export async function sapUploadFiles<T = unknown>(
  session: SapSession,
  path: string,
  files: SapFilePart[],
  method: 'POST' | 'PATCH' = 'POST'
): Promise<T | null> {
  const url = `${session.baseUrl}/b1s/v1/${path.replace(/^\/+/, '')}`;
  const boundary = `----synerlink${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const body = buildMultipartBody(files, boundary);

  const response = await sapFetch(
    url,
    {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(body.length),
        Cookie: `B1SESSION=${session.sessionId}`,
      },
      body,
    },
    dbOf(session)
  );

  if (response.status === 401) {
    throw new SapError('La sesión con SAP expiró o no es válida', 401);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP ${method} ${path} fallo (${response.status})`, detail), response.status, detail);
  }
  // POST devuelve el registro creado; PATCH responde 204 sin cuerpo.
  const text = await response.text();
  return text ? (JSON.parse(text) as T) : null;
}

/** Elimina un recurso del Service Layer (DELETE entity(key)). */
export async function sapDelete(session: SapSession, path: string): Promise<void> {
  const url = `${session.baseUrl}/b1s/v1/${path.replace(/^\/+/, '')}`;

  const response = await sapFetch(
    url,
    {
      method: 'DELETE',
      headers: { Cookie: `B1SESSION=${session.sessionId}` },
    },
    dbOf(session)
  );

  if (response.status === 401) {
    throw new SapError('La sesión con SAP expiró o no es válida', 401);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SapError(sapErrorMessage(`SAP DELETE ${path} fallo (${response.status})`, detail), response.status, detail);
  }
}

/** Cierra la sesion del Service Layer. Best-effort: no lanza si falla. */
export async function sapLogout(session: SapSession): Promise<void> {
  const life = lifecycles.get(session);
  if (life) {
    life.closed = true;
    // A renewal in progress ends first, so the new session is the one that gets closed.
    await life.renewal?.catch(() => undefined);
  }
  try {
    await sapFetch(
      `${session.baseUrl}/b1s/v1/Logout`,
      {
        method: 'POST',
        headers: { Cookie: `B1SESSION=${session.sessionId}` },
      },
      dbOf(session)
    );
  } catch {
    // El cierre de sesion no es critico para la respuesta al usuario.
  } finally {
    noteSapLogout(session.sessionId);
    releaseSession(session.sessionId);
  }
}
