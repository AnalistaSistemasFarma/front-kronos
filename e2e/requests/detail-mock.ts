import { type Page, type Request } from '@playwright/test';
import { CAPTURAS, USUARIO } from '../chat/chat-simulado';

/** Detail of a request and of a task, with a simulated API. Every write is answered here: no test touches real data. */
export type Role = 'requester' | 'owner' | 'assignee' | 'viewer';
export type Kind = 'plain' | 'payment' | 'purchase' | 'sales' | 'prices' | 'ai';
export type DetailOptions = {
  role?: Role;
  /** status_case of the request: 1 open, 2 resolved, 3 cancelled, 7 returned. */
  status?: 1 | 2 | 3 | 7;
  kind?: Kind;
  /** status_case of the open task: 4 not started, 1 in progress. */
  taskStatus?: 1 | 2 | 4;
  authorization?: boolean;
  /** What is authorized: signatures and document validations have their own path. */
  authorizationKind?: 'normal' | 'signature' | 'review';
  /** The authorization has no assignee: anybody of its type can take it. */
  shared?: boolean;
  /** Answer to the decision: refused by the server, or lost on the way (applied, but without an answer). */
  decisionFails?: 'refused' | 'lost';
  /** What the server says about the emojis: false for an SGC process, 'unknown' when the field is missing. */
  celebrate?: false | 'unknown';
  /** A second authorization, of another request. */
  group?: boolean;
  linked?: boolean;
  dark?: boolean;
  palette?: string;
  subject?: string;
  extraQuery?: string;
  nav?: boolean;
  files?: { id: string; name: string; size: number; webUrl?: string }[];
  viewOnly?: boolean;
  /** Answer of the file route, by file id. */
  fileAnswer?: (query: URLSearchParams) => { contentType: string; body: Buffer | string; status?: number };
};
export type Call = { method: string; url: string; body: unknown };

const ME = { id: USUARIO.id, name: USUARIO.name };
const OSCAR = { id: 'u-oscar', name: 'Óscar Mena' };
const LINA = { id: 'u-lina', name: 'Lina Prado' };
const STATUS_NAME = { 1: 'Abierto', 2: 'Resuelto', 3: 'Cancelado', 4: 'Sin empezar', 7: 'Devuelta' };
export const REQUEST_ID = 4821;
export const TASK_ID = 903;
const PDF = { id: 'f-1', name: 'cotizacion.xlsx', size: 1_240_000, lastModifiedDateTime: '2026-12-20T15:00:00Z', webUrl: 'https://example.com/f-1' };
const DOC = { id: 'f-2', name: 'Contrato firmado.pdf', size: 640_000, lastModifiedDateTime: '2026-12-21T15:00:00Z', webUrl: 'https://example.com/f-2' };

/** Times that change in every run are replaced, so two runs can be compared. */
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalized(v)]));
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && Math.abs(Date.parse(value) - Date.now()) < 600_000 ? '<now>' : value;
}

function bodyOf(request: Request): unknown {
  const type = request.headers()['content-type'] ?? '';
  if (type.includes('multipart')) {
    const raw = (request.postDataBuffer() ?? Buffer.from('')).toString('utf8');
    const text = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(raw)?.[1] ?? null;
    return { requestId: text('requestId'), storagePath: text('storagePath'), entityType: text('entityType'), name: /filename="([^"]*)"/.exec(raw)?.[1] ?? null };
  }
  try {
    return normalized(request.postDataJSON());
  } catch {
    return request.postData();
  }
}

export async function openDetail(page: Page, target: 'request' | 'task' | 'board', options: DetailOptions = {}) {
  const { role = 'requester', status = 1, kind = 'plain', taskStatus = 1, authorization = false, authorizationKind = 'normal', linked = false, dark = false, palette = 'gss' } = options;
  const calls: Call[] = [];
  const reads = new Set<string>();
  const state = { status, taskStatus: taskStatus as number, notes: [] as { id_note: number; note: string; createdBy: string; creation_date: string }[] };
  const requester = role === 'requester' ? ME : LINA;
  const owner = role === 'owner' ? ME : OSCAR;
  const assignee = role === 'assignee' ? ME : OSCAR;
  const process = { plain: 'Contrato con proveedor', ai: 'Contrato con proveedor', payment: 'Solicitud de Pago', purchase: 'Compra de insumos', sales: 'Oferta de venta', prices: 'Actualización de precios' }[kind];
  // As the server: without the header of the page there is no yes.
  const celebrated = (request: Request) =>
    options.celebrate === 'unknown' ? {} : { celebrate: (options.celebrate ?? true) && request.headers()['x-celebration'] === '1' };
  const subject = options.subject ?? (kind === 'payment' ? 'Pago del servicio de aseo de diciembre' : 'Contrato con el proveedor de aseo');
  state.notes.push({ id_note: 1, note: 'Recibida. Empiezo la revisión.', createdBy: OSCAR.name, creation_date: '2026-12-22T08:40:00.000Z' });
  state.notes.push({ id_note: 2, note: 'Estoy revisando la cláusula de terminación. Mañana le confirmo.', createdBy: OSCAR.name, creation_date: '2026-12-23T16:20:00.000Z' });
  if (status === 7) state.notes.push({ id_note: 3, note: 'Solicitud devuelta. Motivo: Falta el RUT actualizado del proveedor.', createdBy: OSCAR.name, creation_date: '2026-12-24T10:05:00.000Z' });

  const detail = () => ({
    id: REQUEST_ID,
    subject_request: subject,
    consecutive: null,
    description: 'Renovar el contrato de aseo de la sede norte.\nEl actual vence el 31 de enero.',
    category: 'Jurídica',
    process,
    company: 'Nativa Pharma',
    id_company: 3,
    created_at: '2026-12-20T09:15:00.000Z',
    status: STATUS_NAME[state.status],
    status_req: state.status,
    id_process_category: 102,
    assignedUserName: owner.name,
    user: owner.name,
    requester: requester.name,
    id_requester: requester.id,
    IDassignedUserID: owner.id,
    id_assigned_process_category: owner.id,
    requester_email: `${requester.id}@example.com`,
    executor_final: state.status === 2 || state.status === 3 ? OSCAR.name : null,
    resolutioncase: state.status === 2 ? 'Contrato firmado por las dos partes.' : null,
    date_resolution: state.status === 2 || state.status === 3 ? '2026-12-26T15:40:00.000Z' : null,
    sapsend_status: kind === 'payment' ? 'pending' : null,
    module_key: null,
    isMyOpenAuthorization: authorization && !options.shared && role === 'assignee' && !decided(),
    originRequest: null,
    derivedRequests: [{ id: 4900, consecutive: null, subject_request: 'Póliza del contrato de aseo', status_req: 1, process: 'Póliza', origin_task: 'Revisión jurídica' }],
  });
  const taskRow = (id: number, task: string, idStatus: number, person: typeof ME, order: number, closed: string | null) => ({
    id,
    id_request_general: REQUEST_ID,
    id_task: 500 + order,
    task,
    id_status: idStatus,
    status: STATUS_NAME[idStatus as 1],
    id_assigned: person.id,
    name: person.name,
    assigned_image: null,
    start_date: idStatus === 4 ? null : '2026-12-20T10:00:00.000Z',
    end_date: closed,
    resolution: idStatus === 2 ? 'Listo' : null,
    date_resolution: closed,
    created_at: '2026-12-20T09:15:00.000Z',
    status_req: state.status,
    is_sequential: true,
    display_order: order,
    locked: false,
  });
  const taskName = authorization ? 'Aprobación del líder' : 'Revisión jurídica';
  const closed = () => state.status === 2 || state.status === 3;
  const decided = () => state.taskStatus === 2 || state.taskStatus === 3;
  const marker = { normal: null, signature: '[orionAuth] [orionFile:f-2]', review: '[orionReview] [orionReviewFile:f-2]' }[authorizationKind];
  const authorizationRow = () => ({
    id_task_request: TASK_ID,
    id_request_general: REQUEST_ID,
    id_status: state.taskStatus,
    resolution: marker,
    task: taskName,
    assigned_task: options.shared ? null : assignee.name,
    type_authorization: kind === 'payment' ? 'TESORERIA' : 'LIDER',
    subject_request: subject,
    id_company: 3,
    company: 'Nativa Pharma',
    created_at: '2026-12-20T09:15:00.000Z',
    arrived_at: '2026-12-22T08:10:00.000Z',
    creator_request: requester.name,
  });
  const tasks = () => [
    taskRow(TASK_ID - 1, 'Radicación', 2, LINA, 1, '2026-12-22T08:10:00.000Z'),
    taskRow(TASK_ID, taskName, closed() ? 2 : state.status === 7 ? 3 : state.taskStatus, assignee, 2, closed() || decided() ? '2026-12-26T15:40:00.000Z' : null),
  ];
  const step = (key: string, name: string, stepStatus: string, people: string[], agentState: unknown = null) => ({ key, name, status: stepStatus, assignees: people, doneCount: stepStatus === 'done' ? 1 : 0, totalCount: 1, sequential: true, started: true, agentState });
  const flow = () => ({
    steps: [step('t-501', 'Radicación', 'done', [LINA.name]), step('t-502', taskName, closed() || state.taskStatus === 2 ? 'done' : state.status === 7 ? 'cancelled' : 'current', [assignee.name]), step('t-503', 'Firma', closed() ? 'done' : state.taskStatus === 2 ? 'current' : 'pending', state.taskStatus === 2 ? [OSCAR.name] : [])],
    total: 3,
    done: closed() ? 3 : state.taskStatus === 2 ? 2 : 1,
    percent: 33,
    currentIndex: closed() ? null : 2,
    currentName: closed() ? null : taskName,
    currentStarted: true,
  });
  const taskDetail = () => ({
    ...detail(),
    id: TASK_ID,
    id_task: 502,
    task: taskName,
    id_request_general: REQUEST_ID,
    name_requester: requester.name,
    id_status: state.taskStatus,
    status_task: STATUS_NAME[state.taskStatus as 1],
    assigned: assignee.name,
    start_date: state.taskStatus === 4 ? null : '2026-12-22T09:00:00.000Z',
    resolution: null,
    resolutioncase: state.taskStatus === 2 ? 'Revisado.' : null,
    date_resolution: state.taskStatus === 2 ? '2026-12-26T15:40:00.000Z' : null,
    executor_final: state.taskStatus === 2 ? assignee.name : null,
    id_linked_process: linked ? 77 : null,
    linked_process_label: linked ? 'Póliza' : null,
    linked_multiple: false,
    linked_requests_json: null,
    linked_request_id: null,
    linked_request_status: null,
  });
  const formValues = [
    { id: 1, id_form_field: 11, field_label: 'Tipo de contrato', field_type: 'select', editable: true, locked: false, id_option: 52, option_label: 'Renovación', value_text: null, options: [{ id: 51, option_label: 'Nuevo' }, { id: 52, option_label: 'Renovación' }] },
    { id: 2, id_form_field: 12, field_label: kind === 'payment' ? 'Valor a pagar' : 'Observación', field_type: 'text', editable: true, locked: false, id_option: null, option_label: null, value_text: kind === 'payment' ? '48250000' : 'Sede norte' },
    { id: 3, id_form_field: 13, field_label: 'Fecha de inicio', field_type: 'date', editable: false, locked: true, id_option: null, option_label: null, value_text: '2027-02-01' },
    { id: 4, id_form_field: 14, field_label: 'Prendas', field_type: 'table', editable: false, locked: false, config_json: JSON.stringify({ columns: [{ key: 'a', label: 'Elemento', type: 'text', required: true }, { key: 'b', label: 'Precio', type: 'money', required: false }] }), id_option: null, option_label: null, value_text: JSON.stringify({ rows: [{ a: 'Overol', b: 85000 }] }) },
  ];
  const events = [
    { at: '2026-12-22T08:11:00.000Z', kind: 'agent', title: 'Revisión preliminar', status: 'ok', detail: 'Revisó el contrato', by: 'Asistente jurídico', durationMs: 61_000, agent: { read: [{ item: 'Contrato.pdf' }], extracted: [{ field: 'Valor', value: '$ 48.000.000' }], decision: 'Encontró 2 datos por confirmar', reasons: ['Falta el RUT'], confidence: 'alta', tool: null, input: null, output: null } },
    { at: '2026-12-22T08:40:00.000Z', kind: 'human', title: 'Tarea · Radicación', status: 'ok', detail: 'Resuelta', by: LINA.name, durationMs: 120_000 },
  ];
  const line = { ItemCode: 'INS-01', ItemDescription: 'Guantes de nitrilo talla M caja por cien unidades', Quantity: 40, UnitPrice: 28_500, Price: 28_500, LineTotal: 1_140_000, TaxCode: 'IVA19', WarehouseCode: 'B01', Currency: '$', RequiredDate: '2027-01-15', U_NombreProveedor: 'Aseo Total S.A.S.' }; // english-check-ignore: SAP field
  const draft = { DocEntry: 88, CardCode: 'C900', CardName: 'Clínica del Valle', DocTotal: 1_356_600, VatSum: 216_600, DocDate: '2026-12-20', DocDueDate: '2027-01-15', NumAtCard: 'OC-77', ShipToCode: 'Principal', Comments: 'Entregar en la mañana', DocumentLines: [line, line] };

  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: palette };
  await page.addInitScript(
    ([t, nav, id, kindOf]) => {
      localStorage.setItem('theme', t.colorScheme);
      localStorage.setItem('theme-palette', t.themePalette);
      if (nav && !sessionStorage.getItem('kronos:request-list-nav')) {
        const items = [{ kind: kindOf, id: 4800 }, { kind: kindOf, id }, { kind: kindOf, id: 4830 }];
        sessionStorage.setItem('kronos:request-list-nav', JSON.stringify({ origin: kindOf === 'task' ? 'assigned-requests' : 'create-request', items, savedAt: Date.now() }));
      }
    },
    [theme, options.nav ?? false, target === 'task' ? TASK_ID : REQUEST_ID, target === 'task' ? 'task' : 'request'] as const
  );
  const own = (url: string) => /requests-general|authorization|workflow|purchases|sales|prices|sapsend|email|orion|correo\/vinculos/.test(url);
  await page.route('**/api/**', (r) => {
    const request = r.request();
    const url = new URL(request.url());
    const path = `${url.pathname}${url.search}`;
    const { method } = { method: request.method() };
    if (own(path)) {
      if (method === 'GET') reads.add(path);
      else calls.push({ method, url: path, body: bodyOf(request) });
    }
    const json = (value: unknown, code = 200) => r.fulfill({ status: code, json: value });
    const p = url.pathname;
    if (method === 'GET') {
      if (p === '/api/auth/session') return json({ user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' });
      if (p === '/api/chat/access') return json({ canUseChat: true, companies: [], agents: [] });
      if (p === '/api/chat/conversations') return json({ conversations: [] });
      if (p === '/api/chat/pulse') return json({}, 403);
      if (p === '/api/meetings/recent') return json({ enabled: true, meetings: [] });
      if (p.endsWith('/requests-general/view-request')) return json(detail());
      if (p.endsWith('/requests-general/view-activities')) return json(taskDetail());
      if (p.endsWith('/requests-general/notes')) return json(state.notes);
      if (p.endsWith('/view-tasks_request-general')) return json(tasks());
      if (p.endsWith('/request-form-values')) return json(formValues);
      if (p.endsWith('/list-attachments')) return json({ files: url.searchParams.get('requestId') === String(REQUEST_ID) ? (options.files ?? [PDF, DOC]) : [], viewOnly: options.viewOnly ?? role === 'viewer' });
      if (p.endsWith('/attachment-file') && options.fileAnswer) return r.fulfill(options.fileAnswer(url.searchParams));
      if (p.endsWith('/attachment-permissions')) return json({ canDeleteAttachments: role === 'owner' });
      if (p.endsWith('/users-emails')) return json({ users: [ME, OSCAR, LINA].map((u) => ({ ...u, email: `${u.id}@example.com` })) });
      if (p.endsWith('/flow-progress')) return json({ flows: { [REQUEST_ID]: flow() } });
      if (p.endsWith('/assign-preparer')) return json({ preparers: [] });
      if (p.endsWith('/consult-request')) return json({ companies: [], categories: [], processCategories: [], assignedUsers: [] });
      if (p.endsWith('/workflow-sap/history')) return json({ events: kind === 'ai' ? events : events.slice(1) });
      if (p.endsWith('/authorization-activities')) {
        if (url.searchParams.get('counts') === '1') return json({ counts: { total: 1, pendientes: 1, autorizadas: 0, rechazadas: 0 } }); // english-check-ignore: legacy API field
        // Without `status` the route answers only what is still open.
        const listed = authorization && (url.searchParams.get('status') === '0' || !decided());
        return json(!listed ? [] : options.group ? [authorizationRow(), { ...authorizationRow(), id_task_request: TASK_ID + 1, id_request_general: REQUEST_ID + 1 }] : [authorizationRow()]);
      }
      if (p === '/api/invoices/authorizations') return json({ enabled: true, invoices: [], unassigned: [], failedCompanies: [] });
      if (p === '/api/correo/vinculos') return json({ vinculos: [] }); // english-check-ignore: legacy API field
      if (p.endsWith('/purchases/by-request')) return json({ purchase: kind === 'purchase' ? { companyId: 3, docEntry: 88, authorizationStatus: 'draft', firmDocNum: null, firmDocEntry: null, draft } : null });
      if (p.endsWith('/sales/by-request')) return json({ sale: kind === 'sales' ? { companyId: 3, docEntry: 88, flowStatus: 'pending', flowError: null, draft, relations: [], warnings: [] } : null });
      if (p.endsWith('/prices/by-request')) {
        const lines = [{ line_num: 0, item_code: 'INS-01', item_name: 'Guantes de nitrilo talla M', current_price: 27_000, new_price: 28_500, mode: 'price', status: 'pending', error: null }];
        return json({ update: kind === 'prices' ? { cardCode: 'C900', cardName: 'Clínica del Valle', priceListNum: 7, priceListName: 'Hospitales', sharedList: false, status: 'pending', error: null, comment: null, lines } : null });
      }
      return json({});
    }
    if (p.endsWith('/requests-general/notes')) {
      state.notes.push({ id_note: state.notes.length + 1, note: request.postDataJSON().note, createdBy: ME.name, creation_date: '2026-12-27T09:00:00.000Z' });
      return json({ ok: true });
    }
    if (p.endsWith('/update-request')) {
      state.status = request.postDataJSON().status;
      return json({ success: true, ...celebrated(request) });
    }
    if (p.endsWith('/update-activities')) {
      const decision = request.postDataJSON();
      if (options.decisionFails === 'refused') return json({ error: 'Esta autorización ya fue decidida por otra persona.' }, 409);
      state.taskStatus = decision.id_status;
      if (authorization && decision.id_status === 3) {
        state.status = 7;
        state.notes.push({ id_note: 90, note: `Solicitud Rechazada: ${decision.resolution}`, createdBy: assignee.name, creation_date: '2026-12-27T10:00:00.000Z' });
      }
      if (options.decisionFails === 'lost') return r.abort();
      return json({ success: true, ...celebrated(request) });
    }
    if (p.endsWith('/consume-auth')) return json({ closed: 1, fileId: 'f-2' });
    if (p.endsWith('/upload-attachments')) return json({ uploaded: [{ id: 'f-9', name: 'soporte.pdf', size: 13 }] });
    return json({ ok: true, success: true });
  });
  const id = target === 'task' ? TASK_ID : REQUEST_ID;
  if (target === 'board') await page.goto('/process/authorization');
  else await page.goto(`/process/request-general/${target === 'task' ? 'view-activities' : 'view-request'}?id=${id}${options.extraQuery ?? ''}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  return { calls, reads, state };
}

export const shotDetail = async (page: Page, name: string, fullPage = false) => {
  if (!CAPTURAS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png`, fullPage });
};
