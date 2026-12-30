/**
 * Catalogo CERRADO de acciones SAP que pueden ejecutar las tareas de un flujo
 * (tareas «Ejecutora SAP» y efectos SAP de tareas humanas). PURO: sin servidor.
 *
 * Decision aprobada (2026-10-22): no hay endpoints libres del Service Layer; cada
 * accion trae sus validaciones, su control de concurrencia (If-Match) y su
 * idempotencia en lib/purchases/*. El mapeo se ve siempre y solo se editan los
 * campos marcados como editables; los de compatibilidad con SAPSEND (U_SEND_*,
 * DocObjectCode) estan bloqueados.
 */

export type TaskKind = 'normal' | 'authorization' | 'sap_executor';

export type TriggerEvent = 'on_execute' | 'on_start' | 'on_approve' | 'on_final_approve' | 'on_reject' | 'on_quote';

/** «Cuándo se ejecuta» de una Tarea SAP del flujo. */
export const SAP_TASK_WHEN: { value: TriggerEvent; label: string }[] = [
  { value: 'on_execute', label: 'Al llegarle el turno en el flujo' },
  { value: 'on_reject', label: 'Solo si la autorización anterior se rechaza' },
  { value: 'on_quote', label: 'Solo si la autorización anterior se envía a cotizar' },
];

export const TRIGGER_LABELS: Record<TriggerEvent, string> = {
  on_execute: 'Al ejecutar (tarea automática)',
  on_start: 'Al iniciar la tarea',
  on_approve: 'Al aprobar (cualquier nivel)',
  on_final_approve: 'Al aprobar el último nivel',
  on_reject: 'Al rechazar',
  on_quote: 'Al enviar a cotizar',
};

export interface MappingField {
  /** Dato de SynerLink. */
  source: string;
  /** Campo del Service Layer. */
  target: string;
  /** false = compatibilidad con SAPSEND: se ve, no se edita. */
  editable: boolean;
}

export interface SapActionDef {
  key: string;
  label: string;
  /**
   * Proceso o documento al que pertenece (agrupa el catalogo). Nuevos procesos
   * agregan aqui sus acciones con su propio ejecutor en lib/workflow-sap/engine.ts.
   */
  domain: string;
  /** Lo que se muestra en el diagrama: metodo y entidad del Service Layer. */
  endpoint: string;
  /** Disparadores en los que tiene sentido. */
  triggers: TriggerEvent[];
  /** Tipos de tarea donde se puede usar. */
  taskKinds: TaskKind[];
  /** Estado U_SEND_State que deja (solo para cambios de estado). */
  resultingState?: string | null;
  mapping: MappingField[];
  /**
   * false = definida en el catalogo pero aun sin ejecutor automatico (p. ej. el
   * borrador lo crea el formulario). La pantalla la muestra deshabilitada.
   */
  available?: boolean;
}

const DRAFT_MAPPING: MappingField[] = [
  { source: 'Comentarios de la solicitud', target: 'Comments', editable: true },
  { source: 'Fecha requerida', target: 'RequriedDate', editable: true },
  { source: 'Línea · Artículo', target: 'DocumentLines[].ItemCode', editable: true },
  { source: 'Línea · Descripción', target: 'DocumentLines[].ItemDescription', editable: true },
  { source: 'Línea · Cantidad', target: 'DocumentLines[].Quantity', editable: true },
  { source: 'Línea · Precio', target: 'DocumentLines[].UnitPrice', editable: true },
  { source: 'Línea · IVA', target: 'DocumentLines[].TaxCode', editable: true },
  { source: 'Línea · Cuenta de mayor', target: 'DocumentLines[].AccountCode', editable: true },
  { source: 'Línea · Norma de reparto', target: 'DocumentLines[].CostingCode', editable: true },
  { source: 'Solicitante (perfil SAPSEND por empresa)', target: 'U_SEND_UserId', editable: false },
  { source: 'Departamento SAPSEND por empresa', target: 'U_SEND_Dep', editable: false },
  { source: 'Estado del flujo', target: 'U_SEND_State', editable: false },
  { source: 'Tipo de documento', target: 'DocObjectCode = oPurchaseRequest', editable: false },
];

const STATE_MAPPING: MappingField[] = [
  { source: 'Estado del flujo', target: 'U_SEND_State', editable: false },
  { source: 'Motivo del autorizador (rechazo)', target: 'U_Motivo_Can_Solicitud', editable: false },
];

export const SAP_ACTIONS: SapActionDef[] = [
  {
    key: 'purchase.create_draft',
    label: 'Crear borrador de solicitud de compra',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'POST Drafts (oPurchaseRequest)',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: 'B',
    mapping: DRAFT_MAPPING,
    available: false,
  },
  {
    key: 'purchase.state_to_authorize',
    label: 'Pasar a Por autorizar',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = LA',
    triggers: ['on_start', 'on_execute'],
    taskKinds: ['authorization', 'sap_executor'],
    resultingState: 'LA',
    mapping: STATE_MAPPING,
  },
  {
    key: 'purchase.state_rejected',
    label: 'Pasar a No aprobado',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = NAD',
    triggers: ['on_reject'],
    taskKinds: ['authorization', 'sap_executor'],
    resultingState: 'NAD',
    mapping: STATE_MAPPING,
  },
  {
    key: 'purchase.state_quotation',
    label: 'Pasar a En cotización y avisar a Compras',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = ENC',
    triggers: ['on_quote'],
    taskKinds: ['authorization', 'sap_executor'],
    resultingState: 'ENC',
    mapping: STATE_MAPPING,
  },
  {
    key: 'purchase.publish_firm',
    label: 'Publicar solicitud en firme',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'POST PurchaseRequests',
    triggers: ['on_final_approve', 'on_execute'],
    taskKinds: ['authorization', 'sap_executor'],
    resultingState: 'A',
    mapping: [
      { source: 'Copia del borrador aprobado', target: 'PurchaseRequests (cabecera y líneas)', editable: false },
      { source: 'Marca de idempotencia', target: 'U_SEND_SolCom = D<DocEntry>', editable: false },
    ],
  },
  {
    key: 'purchase.attach',
    label: 'Adjuntar cotizaciones y anexos',
    domain: 'Compras · Solicitud de compra',
    endpoint: 'POST/PATCH Attachments2',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    available: false,
    mapping: [{ source: 'Archivos de la solicitud (PDF, JPG, PNG)', target: 'Attachments2_Lines', editable: false }],
  },
  // ── Ventas · Oferta de venta (2026-10-30). Ejecutores en lib/sales/flow.ts ──
  {
    key: 'sales.evaluate_rules',
    label: 'Evaluar reglas de venta (precio y cupo)',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'GET Drafts(n) · BusinessPartners · Drafts (AE/AEDA del cliente)',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    mapping: [
      { source: 'Resultado (rama del flujo)', target: 'Campo Resultado de la evaluación de venta', editable: false },
      { source: 'Regla de precio (por empresa)', target: 'UnitPrice vs U_SEND_PriceLP / lista del cliente', editable: false },
      { source: 'Regla de cupo (por empresa)', target: 'Saldo + remisiones + pedidos + ofertas en cupo vs CreditLimit', editable: false },
    ],
  },
  {
    key: 'sales.reevaluate_credit',
    label: 'Revaluar cupo (tras aprobar precios)',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'GET BusinessPartners · Drafts (AE/AEDA del cliente)',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    mapping: [{ source: 'Resultado (rama del flujo)', target: 'Campo Resultado de la evaluación de venta', editable: false }],
  },
  {
    key: 'sales.state_ap',
    label: 'Pasar a En autorización de precios',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = AP',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: 'AP',
    mapping: [{ source: 'Estado del flujo', target: 'U_SEND_State', editable: false }],
  },
  {
    key: 'sales.state_ae',
    label: 'Pasar a En autorización de extracupo (dir. comercial)',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = AE',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: 'AE',
    mapping: [
      { source: 'Estado del flujo', target: 'U_SEND_State', editable: false },
      { source: 'Traza', target: 'U_SEND_TraStateAE / U_SEND_TraStateAETime', editable: false },
    ],
  },
  {
    key: 'sales.state_aeda',
    label: 'Pasar a En autorización por dir. administrativa',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = AEDA',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: 'AEDA',
    mapping: [
      { source: 'Estado del flujo', target: 'U_SEND_State', editable: false },
      { source: 'Traza', target: 'U_SEND_TraStateAEDA / U_SEND_TraStateAEDATime', editable: false },
    ],
  },
  {
    key: 'sales.state_rejected',
    label: 'Aplicar rechazo (NAP, NADC o NADA según la etapa)',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'PATCH Drafts(n) · U_SEND_State = NAP | NADC | NADA',
    triggers: ['on_reject'],
    taskKinds: ['authorization', 'sap_executor'],
    resultingState: null,
    mapping: [
      { source: 'Estado del flujo', target: 'U_SEND_State', editable: false },
      { source: 'Motivo del autorizador', target: 'U_SEND_TraDenAP / TraDenAE / TraDenAEDA', editable: false },
    ],
  },
  {
    key: 'sales.create_order',
    label: 'Crear pedido de venta',
    domain: 'Ventas · Oferta de venta',
    endpoint: 'POST Orders · PATCH Drafts(n) · Drafts(n)/Close',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: 'A',
    mapping: [
      { source: 'Copia del borrador aprobado', target: 'Orders (cabecera y líneas)', editable: false },
      { source: 'Marca de idempotencia', target: 'U_SEND_SolCom = V<DocEntry>', editable: false },
      { source: 'Estado del pedido', target: 'U_SEND_State = A', editable: false },
    ],
  },
  // ── Sales · customer price lists (2026-11-27). Executor in lib/prices/service.ts ──
  {
    key: 'prices.apply',
    label: 'Aplicar precios autorizados en SAP',
    domain: 'Ventas · Listas de precios',
    endpoint: 'PATCH Items(n) · ItemPrices  /  POST o PATCH SpecialPrices',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    mapping: [
      { source: 'Precio nuevo (lista propia del cliente)', target: 'Items.ItemPrices[PriceList del cliente].Price', editable: false },
      { source: 'Precio nuevo (lista compartida o sin asignar)', target: 'SpecialPrices(CardCode, ItemCode).Price', editable: false },
    ],
  },
  // ── Finance · expense legalizations (2026-12-29). Executor in lib/legalizations/draftService.ts ──
  {
    key: 'legalization.check_suppliers',
    label: 'Revisar proveedores de la legalización',
    domain: 'Financiera · Legalizaciones',
    endpoint: 'GET BusinessPartners',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    mapping: [
      { source: 'Tabla Legalizaciones · NIT', target: 'BusinessPartners.CardCode / FederalTaxID', editable: false },
      { source: 'Resultado (rama del flujo)', target: 'Campo Proveedores sin registrar en SAP al autorizar', editable: false },
    ],
  },
  {
    key: 'legalization.create_draft',
    label: 'Crear borrador de legalización',
    domain: 'Financiera · Legalizaciones',
    endpoint: 'POST U_HBT_LEGENC · POST U_HBT_LEGDET',
    triggers: ['on_execute'],
    taskKinds: ['sap_executor'],
    resultingState: null,
    mapping: [
      { source: 'Acreedor de la solicitud', target: 'U_HBT_LEGENC.U_CardCode', editable: false },
      { source: 'Número de la solicitud', target: 'U_HBT_LEGENC.U_Comentario', editable: false },
      { source: 'Tabla Legalizaciones (una línea por fila)', target: 'U_HBT_LEGDET', editable: false },
      { source: 'Estado', target: 'U_HBT_LEGENC.U_Estado = 1 (Borrador)', editable: false },
    ],
  },
];

/** Acciones que se pueden configurar hoy en un tipo de tarea y disparador. */
export function actionsFor(taskKind: TaskKind, trigger: TriggerEvent): SapActionDef[] {
  return SAP_ACTIONS.filter((a) => a.available !== false && a.taskKinds.includes(taskKind) && a.triggers.includes(trigger));
}

/** Disparadores que aplican a un tipo de tarea. */
export function triggersFor(taskKind: TaskKind): TriggerEvent[] {
  if (taskKind === 'sap_executor') return ['on_execute', 'on_reject', 'on_quote'];
  if (taskKind === 'authorization') return ['on_start', 'on_final_approve', 'on_reject', 'on_quote'];
  return [];
}

/**
 * Efectos SAP con los que trabajaba el flujo de compras antes de ser configurable.
 * Se usan si el proceso aun no tiene nada configurado (compatibilidad).
 */
export const DEFAULT_AUTHORIZATION_EFFECTS: { trigger: TriggerEvent; actionKey: string }[] = [
  { trigger: 'on_start', actionKey: 'purchase.state_to_authorize' },
  { trigger: 'on_final_approve', actionKey: 'purchase.publish_firm' },
  { trigger: 'on_reject', actionKey: 'purchase.state_rejected' },
  { trigger: 'on_quote', actionKey: 'purchase.state_quotation' },
];

export function getSapAction(key: string): SapActionDef | undefined {
  return SAP_ACTIONS.find((a) => a.key === key);
}

/**
 * Valida la configuracion de una accion en una tarea: accion del catalogo,
 * disparador permitido para ese tipo de tarea, y que el mapeo personalizado no
 * toque campos bloqueados ni invente campos. Devuelve errores (vacio = valida).
 */
export function validateTaskAction(params: {
  taskKind: TaskKind;
  actionKey: string;
  trigger: TriggerEvent;
  mapping?: Record<string, string> | null;
}): string[] {
  const def = getSapAction(params.actionKey);
  if (!def) return [`La acción ${params.actionKey} no existe en el catálogo.`];
  const errors: string[] = [];
  if (def.available === false) errors.push(`${def.label} todavía no se puede ejecutar automáticamente.`);
  if (!def.taskKinds.includes(params.taskKind)) {
    errors.push(`${def.label} no se puede usar en una tarea de tipo ${params.taskKind}.`);
  }
  if (!def.triggers.includes(params.trigger)) {
    errors.push(`${def.label} no admite el disparador ${TRIGGER_LABELS[params.trigger] ?? params.trigger}.`);
  }
  for (const target of Object.keys(params.mapping ?? {})) {
    const field = def.mapping.find((m) => m.target === target);
    if (!field) errors.push(`El campo ${target} no es parte del mapeo de ${def.label}.`);
    else if (!field.editable) errors.push(`El campo ${target} es de compatibilidad con SAPSEND y no se puede editar.`);
  }
  return errors;
}
