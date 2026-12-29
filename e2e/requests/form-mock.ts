import { type Page, type Request } from '@playwright/test';
import { COMPANIES, openRequests, type MockOptions } from './requests-mock';

/** Catalog of the form, one process per case. Invented data; every POST is answered here. */
const process = (id_process: number, name: string, id_category_request: number, description: string | null, block: unknown = null) => ({ id_process, process: name, id_category_request, category: '', email: null, description, active: 1, block });
const CATEGORIES = [
  { id_company: 3, id: 11, category: 'Jurídica' },
  { id_company: 3, id: 12, category: 'Financiera' },
  { id_company: 3, id: 13, category: 'Gestión humana' },
  { id_company: 3, id: 14, category: 'Compras' },
  { id_company: 4, id: 11, category: 'Jurídica' },
  { id_company: 4, id: 21, category: 'Tecnología' },
];
export const BLOCK_MESSAGE = 'Este módulo está bloqueado por: cierre contable. Estará disponible el 4 de enero de 2027.';
const PROCESSES = [
  process(101, 'Concepto jurídico', 11, 'Consulta sobre un contrato que envía un tercero'),
  process(102, 'Contrato con proveedor', 11, 'Elaborar o renovar un contrato'),
  process(103, 'Solicitud de Pago', 12, null),
  process(104, 'Dotación', 13, 'Elementos para el personal'),
  process(4, 'Nueva vacante', 13, null),
  process(105, 'Compra de insumos', 14, 'Solicitud de compra'),
  process(106, 'Póliza', 12, 'Solicitar o renovar pólizas', { reason: 'cierre contable', endsAt: '2027-01-04T05:00:00Z', message: BLOCK_MESSAGE }),
  process(107, 'Certificación', 12, 'Se bloquea mientras se llena'),
  process(201, 'Acceso a un sistema', 21, 'Permisos y usuarios'),
];
const field = (id: number, field_label: string, field_type: string, required = false, conditions: number[] = [], options: { id: number; option_label: string }[] = [], config_json: string | null = null) => ({ id, field_label, field_type, required, conditions, options, config_json });
export const TABLE_COLUMNS = [
  { key: 'item', label: 'Elemento', type: 'text', required: true },
  { key: 'price', label: 'Precio', type: 'money', required: false },
  { key: 'size', label: 'Talla', type: 'select', required: true, options: ['S', 'M'] },
  { key: 'urgent', label: 'Urgente', type: 'yesno', required: false },
  { key: 'due', label: 'Entrega', type: 'date', required: false },
];
const FIELDS: Record<number, ReturnType<typeof field>[]> = {
  102: [
    field(1, 'Tipo de contrato', 'select', true, [], [{ id: 51, option_label: 'Nuevo' }, { id: 52, option_label: 'Renovación' }]),
    field(2, 'Contrato anterior', 'text', true, [52]),
    field(3, 'Motivo del contrato nuevo', 'text', false, [51]),
    field(4, 'Valor', 'money', false),
    field(5, 'Fecha de inicio', 'date', true),
    field(6, '¿Tiene anticipo?', 'yesno', false),
    field(7, 'Plazo en meses', 'number', false),
    field(8, 'Carpeta compartida', 'url', false),
    field(9, 'Firma digital', 'orion_signature', true),
  ],
  103: [field(20, 'Valor a Pagar', 'text', true), field(21, 'Acreedor', 'sap_business_partners', true)],
  104: [field(30, 'Prendas', 'table', true, [], [], JSON.stringify({ columns: TABLE_COLUMNS }))],
};
const FILES: Record<number, { id: number; file_label: string; required: number; conditions: number[] }[]> = {
  102: [
    { id: 71, file_label: 'Cotización firmada', required: 1, conditions: [] },
    { id: 72, file_label: 'RUT del proveedor', required: 1, conditions: [51] },
    { id: 73, file_label: 'Borrador del contrato', required: 0, conditions: [52] },
  ],
  103: [{ id: 74, file_label: 'Factura', required: 1, conditions: [] }],
};

export type Sent = { creations: unknown[]; uploads: { requestId: string; storagePath: string; entityType: string; name: string }[]; sapsend: unknown[] };
type FormOptions = MockOptions & { fail?: 'server' | 'network' | 'upload' | null; createDelay?: number; fieldsDelay?: number; fieldsFail?: boolean; sla?: { sla_value: number | null; sla_unit: string | null } };

/** Text parts and file names of a multipart body, enough for these tests. */
function uploadOf(request: Request) {
  const body = (request.postDataBuffer() ?? Buffer.from('')).toString('utf8');
  const text = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)?.[1] ?? '';
  return { requestId: text('requestId'), storagePath: text('storagePath'), entityType: text('entityType'), name: /filename="([^"]*)"/.exec(body)?.[1] ?? '' };
}

export async function openForm(page: Page, options: FormOptions = {}) {
  const sent: Sent = { creations: [], uploads: [], sapsend: [] };
  const state = { fail: options.fail ?? null, fieldsFail: options.fieldsFail ?? false };
  const board = await openRequests(page, {
    ...options,
    extra: async () => {
      await page.route(/\/api\/requests-general\/consult-request/, (r) => {
        const companyId = new URL(r.request().url()).searchParams.get('companyId');
        const categories = companyId ? CATEGORIES.filter((c) => String(c.id_company) === companyId) : CATEGORIES;
        return r.fulfill({ json: { companies: COMPANIES, categories, processCategories: PROCESSES, assignedUsers: [] } });
      });
      const idOf = (request: Request, name: string) => Number(new URL(request.url()).searchParams.get(name));
      await page.route(/\/api\/requests-general\/process-fields/, async (r) => {
        if (options.fieldsDelay) await new Promise((done) => setTimeout(done, options.fieldsDelay));
        return state.fieldsFail ? r.fulfill({ status: 500, json: {} }) : r.fulfill({ json: FIELDS[idOf(r.request(), 'id_process')] ?? [] });
      });
      await page.route(/\/api\/requests-general\/process-files/, (r) => r.fulfill({ json: FILES[idOf(r.request(), 'id_process')] ?? [] }));
      await page.route(/\/api\/requests-general\/process-block\?/, (r) => {
        const id = idOf(r.request(), 'id');
        return r.fulfill({ json: { block: PROCESSES.find((p) => p.id_process === id)?.block ?? null, notice: id === 107 ? 'Este módulo se bloqueará hoy.' : null } });
      });
      await page.route(/\/api\/requests-general\/process-sla/, (r) => r.fulfill({ json: { available: true, ...(options.sla ?? { sla_value: null, sla_unit: null }) } }));
      await page.route(/\/api\/requests-general\/option-rules/, (r) => r.fulfill({ json: { rules: [{ id_option: 51, prefix: null, sla_value: 5, sla_unit: 'business_days' }] } }));
      await page.route(/\/api\/requests-general\/sap-options/, (r) => r.fulfill({ json: { options: [{ value: 'P900 - Aseo Total', label: 'P900 - Aseo Total' }] } }));
      await page.route(/\/api\/purchases\/entry/, (r) => r.fulfill({ json: { isPurchase: idOf(r.request(), 'processId') === 105 } }));
      await page.route('**/api/requests-general/create-request', async (r) => {
        const body = r.request().postDataJSON();
        sent.creations.push(body);
        if (options.createDelay) await new Promise((done) => setTimeout(done, options.createDelay));
        if (body.process === 107) return r.fulfill({ status: 409, json: { error: BLOCK_MESSAGE, code: 'PROCESS_BLOCKED' } });
        if (state.fail === 'server') return r.fulfill({ status: 500, json: { error: 'x' } });
        if (state.fail === 'network') return r.abort();
        return r.fulfill({ status: 201, json: { id_request: 4821 } });
      });
      await page.route('**/api/requests-general/upload-attachments', (r) => {
        sent.uploads.push(uploadOf(r.request()));
        return state.fail === 'upload' ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fulfill({ json: { uploaded: [{ id: 'f' }] } });
      });
      await page.route('**/api/requests-general/sapsend-files', (r) => {
        sent.sapsend.push(r.request().postDataJSON());
        return r.fulfill({ json: {} });
      });
    },
  });
  return { sent, state, board };
}
