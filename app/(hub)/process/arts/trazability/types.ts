export type ArtRow = {
  request_id: number;
  design_request_id: number | null;
  product: string | null;
  holder: string | null;
  country: string | null;
  art_code: string | null;
  sap_code: string | null;
  health_registration: string | null;
  design_request_date: string | null;
  design_closed_date: string | null;
  final_safety_approval: string | null;
  curves_art: string | null;
  art_printing: string | null;
  signature_collection: string | null;
  digitalization: string | null;
  quality_delivery: string | null;
  sgd_upload: string | null;
  sapsend_update: string | null;
  supplier_delivery: string | null;
};

export type ArtColumnKind = 'text' | 'date' | 'task' | 'pending';

export type ArtLinkTarget = 'request' | 'design';

export type ArtColumn = {
  key: string;
  field: keyof ArtRow | null;
  label: string;
  width: number;
  kind: ArtColumnKind;
  link?: ArtLinkTarget;
};

export const ART_LEGALIZATION_COLUMNS: ArtColumn[] = [
  { key: 'request_id', field: 'request_id', label: 'N° Solicitud', width: 120, kind: 'text', link: 'request' },
  { key: 'product', field: 'product', label: 'Producto', width: 240, kind: 'text' },
  { key: 'holder', field: 'holder', label: 'Titular', width: 180, kind: 'text' },
  { key: 'country', field: 'country', label: 'País', width: 130, kind: 'text' },
  { key: 'art_code', field: 'art_code', label: 'Código Arte', width: 150, kind: 'text' },
  { key: 'sap_code', field: 'sap_code', label: 'Código SAP', width: 140, kind: 'text' },
  { key: 'health_registration', field: 'health_registration', label: 'Registro Sanitario', width: 180, kind: 'text' },
  { key: 'design_request_date', field: 'design_request_date', label: 'Fecha elaboración o modificación', width: 170, kind: 'date', link: 'design' },
  { key: 'design_closed_date', field: 'design_closed_date', label: 'Fecha Cierre Solicitud Creación Arte', width: 220, kind: 'date', link: 'design' },
  { key: 'final_safety_approval', field: 'final_safety_approval', label: 'Aprobación Final Seguridad del Paciente', width: 230, kind: 'task', link: 'request' },
  { key: 'curves_art', field: 'curves_art', label: 'Arte en curvas', width: 180, kind: 'task', link: 'design' },
  { key: 'art_printing', field: 'art_printing', label: 'Impresión de Arte', width: 180, kind: 'task', link: 'request' },
  { key: 'signature_collection', field: 'signature_collection', label: 'Revisión y recolección de firmas', width: 210, kind: 'task', link: 'request' },
  { key: 'digitalization', field: 'digitalization', label: 'Proceso de Digitalización', width: 190, kind: 'task', link: 'request' },
  { key: 'quality_delivery', field: 'quality_delivery', label: 'Entrega por correo a Garantía de Calidad', width: 240, kind: 'task', link: 'request' },
  { key: 'sgd_upload', field: 'sgd_upload', label: 'Cargue SGD', width: 180, kind: 'task', link: 'request' },
  { key: 'sapsend_update', field: 'sapsend_update', label: 'Ingreso o actualización de versión en SAPSEND', width: 260, kind: 'task', link: 'request' },
  { key: 'supplier_delivery', field: 'supplier_delivery', label: 'Envío de artes aprobados a proveedor', width: 230, kind: 'task', link: 'request' },
];

export const ART_DESIGN_COLUMNS: ArtColumn[] = [
  { key: 'request_id', field: 'request_id', label: 'N° Solicitud', width: 120, kind: 'text', link: 'request' },
  { key: 'product', field: 'product', label: 'Producto', width: 260, kind: 'text' },
  { key: 'holder', field: 'holder', label: 'Titular', width: 190, kind: 'text' },
  { key: 'country', field: 'country', label: 'País', width: 130, kind: 'text' },
  { key: 'art_code', field: 'art_code', label: 'Código Arte', width: 150, kind: 'text' },
  { key: 'sap_code', field: 'sap_code', label: 'Código SAP', width: 140, kind: 'text' },
  { key: 'health_registration', field: 'health_registration', label: 'Registro Sanitario', width: 180, kind: 'text' },
  { key: 'design_request_date', field: 'design_request_date', label: 'Fecha Solicitud Diseño', width: 180, kind: 'date', link: 'design' },
  { key: 'design_closed_date', field: 'design_closed_date', label: 'Fecha elaboración o modificación Diseño', width: 240, kind: 'date', link: 'design' },
  { key: 'final_safety_approval', field: 'final_safety_approval', label: 'Aprobación Final Seguridad del Paciente', width: 240, kind: 'task', link: 'request' },
];

export const ART_TABS = [
  {
    value: 'Trámite',
    label: 'Trámite',
    endpoint: '/api/arts/procedure',
    columns: ART_DESIGN_COLUMNS,
    widthsKey: 'design',
    fileName: 'tramite-arte',
  },
  {
    value: 'Requerimiento',
    label: 'Requerimiento',
    endpoint: '/api/arts/request',
    columns: ART_DESIGN_COLUMNS,
    widthsKey: 'design',
    fileName: 'requerimiento-arte',
  },
  {
    value: 'Producto nuevo - Boceto',
    label: 'Producto nuevo - Boceto',
    endpoint: '/api/arts/new-product',
    columns: ART_DESIGN_COLUMNS,
    widthsKey: 'design',
    fileName: 'producto-nuevo-boceto',
  },
  {
    value: 'Legalización de arte',
    label: 'Legalización de arte',
    endpoint: '/api/arts/list',
    columns: ART_LEGALIZATION_COLUMNS,
    widthsKey: 'legalization',
    fileName: 'legalizacion-arte',
  },
] as const satisfies readonly {
  value: string;
  label: string;
  endpoint: string;
  columns: ArtColumn[];
  widthsKey: 'design' | 'legalization';
  fileName: string;
}[];

export type ArtTabConfig = (typeof ART_TABS)[number];
export type ArtTab = ArtTabConfig['value'];

export const DEFAULT_ART_TAB: ArtTab = 'Legalización de arte';

export function getArtTab(value: ArtTab): ArtTabConfig {
  return ART_TABS.find((t) => t.value === value) ?? ART_TABS[ART_TABS.length - 1];
}

export type ArtFilters = {
  search: string;
  country: string;
  dateFrom: string;
  dateTo: string;
};

export const EMPTY_ART_FILTERS: ArtFilters = { search: '', country: '', dateFrom: '', dateTo: '' };
