export type OrionDocumentStatus =
  | 'BORRADOR'
  | 'PENDIENTE_FIRMA'
  | 'EN_PROCESO'
  | 'DEVUELTO'
  | 'FIRMADO'
  | 'RECHAZADO'
  | string;

export type OrionSignerState = {
  /** Id del turno en Orion: ubica el slot exacto si el mismo correo firma varias veces. */
  id?: string | null;
  signerId?: string | null;
  email?: string;
  name?: string;
  status?: string;
  signedAt?: string | null;
  signUrl?: string | null;
  order?: number;
  type?: 'internal' | 'external' | string;
  /** CardCode SAP cuando type = external. */
  cardCode?: string | null;
  /** Inicio del turno activo (ISO). */
  turnStartedAt?: string | null;
  /** Vencimiento del turno (ISO). Por defecto turnStartedAt + 24h. */
  expiresAt?: string | null;
  /** El firmante pidió renovar el plazo al líder. */
  extensionRequestedAt?: string | null;
  /** Enviar correo con link Orion al enviar a firma / turno. */
  notifyByEmail?: boolean | null;
  /**
   * Elección local de correo cuando lo envía SynerLink (ORION_SIGNER_EMAIL_SENDER):
   * Orion recibe notifyByEmail:false y su respuesta no debe borrar esta intención.
   */
  synerlinkNotify?: boolean | null;
  /** Último correo SAPSEND de turno enviado por SynerLink (evita duplicados por webhook). */
  synerlinkEmailedAt?: string | null;
  /** Este firmante debe aportar huella (además de rúbrica). */
  requireFingerprint?: boolean | null;
  /** ID visual de firma en el documento (editable; default = order). */
  signatureMarkId?: number | null;
  /** Orion: accept-sign exigirá biometricConsent* (huella / caja fingerprint). */
  requiresBiometricConsent?: boolean | null;
};

export type OrionDocumentVersionKind = 'original' | 'partial' | 'final' | 'validated';

export type OrionDocumentVersion = {
  id: string;
  kind: OrionDocumentVersionKind;
  label: string;
  url: string;
  createdAt: string;
  signerEmail?: string | null;
  signerName?: string | null;
};

/** Invite SynerLink para firmante externo (token en hash; plain solo al crear/enviar). */
export type OrionSignerInvite = {
  email: string;
  name?: string | null;
  /** SHA-256 del token en claro. */
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  sentAt?: string | null;
  usedAt?: string | null;
  /** Preferido: signUrl de Orion si existe. */
  signUrl?: string | null;
  cardCode?: string | null;
};

/** Intent de firma por adjunto: gestionar/firmar vs solo ver. */
export type OrionSignatureIntent = 'sign' | 'view';

/**
 * Tipo de firma del documento en preparación:
 * - electronic: rúbrica dibujada (flujo actual SynerLink ↔ Orion)
 * - digital: certificado digital (opción abierta; operación pendiente en Orion)
 */
export type OrionDocumentSignatureKind = 'electronic' | 'digital';

export type OrionReviewStatus =
  | 'SIN_VALIDACION'
  | 'EN_VALIDACION'
  | 'DEVUELTO_CORRECCION'
  | 'APROBADO';

export type OrionReviewDecision = 'PENDIENTE' | 'APROBADO' | 'DEVUELTO';

export type OrionReviewApproval = {
  userId?: string | null;
  email: string;
  name?: string | null;
  jobTitle?: string | null;
  order: number;
  decision: OrionReviewDecision;
  decidedAt?: string | null;
  comment?: string | null;
  /** Tablero Word: subversión que aprobó (una subversión nueva le pide aprobar otra vez). */
  approvedVersion?: string | null;
  /** Tablero Word: subversión sobre la que pidió corrección (decision DEVUELTO). */
  correctionVersion?: string | null;
  /**
   * Version where the preparer addressed this validator's correction request (Word board and PDF).
   * This validator reviews that version again and is never auto-approved (2026-12-16).
   */
  correctedIn?: string | null;
  /**
   * Word board: version where this validator's EARLIER approval was carried over without a new
   * review (e.g. the Word came back from the client). Since 2026-12-16 a correction request is
   * never approved by uploading the corrected version: whoever asked for it reviews it.
   */
  autoApprovedIn?: string | null;
};

/** Validación previa a firma (validadores en secuencia configurados por flujo). */
export type OrionReviewState = {
  status: OrionReviewStatus;
  approvals: OrionReviewApproval[];
  /** Versión del PDF que están validando (p. ej. v1.2). */
  versionLabel?: string | null;
  submittedAt?: string | null;
  submittedBy?: string | null;
  approvedAt?: string | null;
  returnReason?: string | null;
  returnedBy?: string | null;
  returnedAt?: string | null;
  /** Ciclo de validación (1 = primera ronda; +1 por cada reenvío tras devolución). */
  round?: number;
  /**
   * 'word': la validación se hizo en la preparación del Word y el PDF la hereda al convertirse
   * (una sola validación). Los validadores aprobados siguen ubicando su visto bueno en el PDF.
   */
  source?: 'word' | null;
  /** Versión del Word que aprobaron (cuando source = 'word'). */
  sourceVersionLabel?: string | null;
};

/** Documento Orion reemplazado por una subversión nueva (queda en Orion como traza). */
export type OrionSupersededDocument = {
  orionDocumentId: string;
  externalRef?: string | null;
  versionLabel: string;
  supersededAt: string;
  reason?: string | null;
};

/** Estado Orion de un PDF concreto (por fileId de OneDrive). */
export type OrionSignatureState = {
  /** Versión del documento (v1.0, v1.1…). Nueva subversión por cada corrección. */
  versionLabel?: string | null;
  review?: OrionReviewState | null;
  /**
   * true = el preparador eligió "Sin validación" para este documento: va directo a firma
   * aunque el flujo tenga validadores. Ausente/false = con validación (si el flujo tiene).
   */
  skipValidation?: boolean | null;
  supersededDocuments?: OrionSupersededDocument[];
  orionDocumentId?: string | null;
  externalRef?: string;
  fileId?: string;
  fileName?: string | null;
  /** URL del PDF adjunto original en OneDrive/SynerLink */
  originalFileUrl?: string | null;
  /**
   * Para firmar (`sign`) o solo consulta (`view`).
   * Ausente en bags viejos: se infiere (flujo Orion activo → sign).
   */
  signatureIntent?: OrionSignatureIntent | null;
  /** Preferencia de tipo de firma en preparación (default operativo: electronic). */
  signatureKind?: OrionDocumentSignatureKind | null;
  /** Si true, el firmante debe aportar huella además de rúbrica. */
  requireFingerprint?: boolean | null;
  /**
   * Política de huella: `per-signer` = solo quien tenga requireFingerprint.
   * Ausente en bags legacy (checkbox global / cajas para todos) → se migra al sincronizar.
   */
  fingerprintPolicy?: 'per-signer' | null;
  status?: OrionDocumentStatus;
  embedUrl?: string | null;
  signedFileUrl?: string | null;
  signedAt?: string | null;
  auditSummary?: string | null;
  /** Solo cuando status = DEVUELTO */
  returnReason?: string | null;
  returnedBy?: string | null;
  signers?: OrionSignerState[];
  /** Invites SynerLink para firmantes external (URL pública + correo). */
  signerInvites?: OrionSignerInvite[];
  /** Historial de versiones (original + tras cada firma) */
  versions?: OrionDocumentVersion[];
  signatureFields?: Array<{
    id: string;
    documentId: string;
    signerOrder: number;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
    kind?: 'signature' | 'fingerprint' | 'validation' | 'approval';
  }>;
  /**
   * Cajas de los validadores (kind approval, signerOrder = 900 + orden). No van a Orion:
   * SynerLink estampa ahí el chulito y, en la versión final, la firma guardada del validador.
   */
  validatorFields?: Array<{
    id: string;
    documentId: string;
    signerOrder: number;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
    kind?: 'signature' | 'fingerprint' | 'validation' | 'approval';
    validatorEmail?: string | null;
  }>;
  /** PDF generado desde una preparación en Word (fileId del .docx). */
  sourceDraftFileId?: string | null;
  /**
   * Datos y sellos agregados DESPUÉS de firmar (p. ej. consecutivo, tipo de cambio y fecha
   * del giro). No van a Orion: SynerLink los estampa encima del PDF firmado al servirlo.
   */
  annotations?: OrionDocumentAnnotation[] | null;
  /**
   * Copias congeladas "Datos N": PDF firmado (sin marca de agua) + datos y sellos, guardado en
   * OneDrive cada vez que se guardan datos con todas las firmas. La última es la vigente.
   * Aparte de `versions` (que se reconstruye desde Orion).
   */
  annotatedCopies?: OrionAnnotatedCopy[] | null;
  updatedAt?: string;
};

export type OrionAnnotatedCopy = {
  /** datos-<n>-<timestamp>; también es el versionId en signed-file. */
  id: string;
  /** 1, 2, 3… */
  round: number;
  /** p. ej. "v1.0 · Datos 1". */
  label: string;
  oneDriveItemId: string;
  fileName: string;
  /** SHA-256 del PDF guardado (prueba de que no cambió después). */
  sha256: string;
  createdAt: string;
  createdByEmail: string;
  createdByName?: string | null;
};

/** Dato (texto) o sello (imagen) agregado sobre el PDF ya firmado. */
/** Letras estándar de PDF (no hay que incrustar archivos de fuente). */
export type OrionAnnotationFont = 'helvetica' | 'times' | 'courier';

export type OrionDocumentAnnotation = {
  id: string;
  kind: 'text' | 'seal';
  /** Página (1 = primera). */
  page: number;
  /** % de la página, origen arriba-izquierda (igual que las cajas de firma). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** kind text: el valor escrito. */
  text?: string | null;
  /** kind text: nombre del dato (p. ej. "Tipo de cambio"). Solo para la pantalla y el historial; no se estampa. */
  label?: string | null;
  /** kind text: letra y tamaño (puntos de PDF) elegidos. Sin tamaño, el texto se ajusta a la caja (datos viejos). */
  fontFamily?: OrionAnnotationFont | null;
  fontSize?: number | null;
  bold?: boolean | null;
  /** kind seal: imagen en OneDrive (subcarpeta _sellos de la solicitud). */
  sealItemId?: string | null;
  sealFileName?: string | null;
  createdByEmail: string;
  createdByName?: string | null;
  createdAt: string;
  updatedByEmail?: string | null;
  updatedByName?: string | null;
  updatedAt?: string | null;
};

/** Contenedor persistido en request_form_value (campo orion_signature). */
/** Documento borrado con "Eliminar": los webhooks tardíos de Orion no deben revivirlo. */
export type OrionDeletedDocument = {
  fileId: string;
  fileName?: string | null;
  orionDocumentIds: string[];
  deletedAt: string;
  deletedByEmail?: string | null;
};

export type OrionSignatureBagBag = {
  documents: Record<string, OrionSignatureState>;
  updatedAt?: string;
  deletedDocuments?: OrionDeletedDocument[];
  /** Preparación en Word antes de la firma, por fileId del .docx (docs/orion-borrador-word-diseno.md). */
  drafts?: Record<string, OrionDraftState>;
};

/** Estados de la preparación en Word (etapa previa al PDF). */
export type OrionDraftStatus =
  | 'EN_ELABORACION'
  | 'EN_VALIDACION_INTERNA'
  | 'DEVUELTO_INTERNO'
  | 'VALIDADO_INTERNO'
  | 'EN_REVISION_CLIENTE'
  | 'RECHAZADO_CLIENTE'
  | 'APROBADO_CLIENTE'
  | 'CONVERTIDO_PDF';

/** Cada subida del Word queda como copia congelada en OneDrive. */
export type OrionDraftVersion = {
  id: string;
  /** v0.1, v0.2… */
  label: string;
  kind: 'elaboracion' | 'validacion' | 'borrador_cliente' | 'pdf';
  oneDriveItemId: string;
  fileName: string;
  uploadedByEmail: string;
  uploadedByName?: string | null;
  createdAt: string;
  note?: string | null;
};

export type OrionDraftLock = {
  userId: string;
  email: string;
  name?: string | null;
  lockedAt: string;
};

export type OrionDraftClientDecision = 'PENDIENTE' | 'ACEPTADO' | 'RECHAZADO' | 'ANULADO';

/** Aprobador del cliente (socio de negocio SAP) que revisa el borrador en Orion. */
export type OrionDraftClientReviewer = {
  email: string;
  name?: string | null;
  cardCode?: string | null;
  order: number;
  decision: OrionDraftClientDecision;
  decidedAt?: string | null;
  /** Descripción del rechazo. */
  comment?: string | null;
  reviewUrl?: string | null;
  sentAt?: string | null;
  expiresAt?: string | null;
};

/** Una ronda de revisión del cliente sobre una versión validada. */
export type OrionDraftClientReview = {
  mode: 'sequential' | 'parallel';
  round: number;
  versionLabel: string;
  /** Documento Orion de revisión (purpose DRAFT_REVIEW, no firmable). */
  orionDocumentId?: string | null;
  reviewers: OrionDraftClientReviewer[];
  submittedAt: string;
  submittedBy: string;
  closedAt?: string | null;
};

export type OrionDraftState = {
  /** .docx de trabajo (adjunto de la solicitud en OneDrive). */
  fileId: string;
  fileName: string;
  status: OrionDraftStatus;
  versionLabel: string;
  /** Ya no se usa (antes "Tomar para editar"); se conserva para leer estados guardados. */
  lock?: OrionDraftLock | null;
  versions: OrionDraftVersion[];
  /** Validadores internos sobre el Word (mismo formato que la validación del PDF). */
  internalReview?: OrionReviewState | null;
  /** Ronda vigente (o la última) de revisión del cliente. */
  clientReview?: OrionDraftClientReview | null;
  /** Rondas anteriores del cliente (cada rechazo cierra una). */
  clientReviewHistory?: OrionDraftClientReview[];
  /** PDF generado al terminar la etapa Word. */
  pdfFileId?: string | null;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
};

export type OrionCreateDocumentPayload = {
  /** Ausente = SIGNATURE. DRAFT_REVIEW = borrador no firmable para el cliente (contrato v3). */
  purpose?: 'SIGNATURE' | 'DRAFT_REVIEW';
  externalRef: string;
  synerlinkRequestId: number;
  synerlinkCompanyId: number;
  synerlinkCategoryId?: number;
  synerlinkProcessId?: number;
  tenantId?: string;
  title: string;
  createdByEmail: string;
  pdfBase64?: string;
  companyName?: string;
  categoryName?: string;
  processName?: string;
  departmentName?: string;
  fileId?: string;
  fileName?: string;
  versionLabel?: string;
  /** orionDocumentId de la versión anterior (subversión). */
  previousOrionDocumentId?: string;
  metadata?: {
    source?: 'synerlink' | string;
    synerlinkRequestId?: number;
    synerlinkCompanyId?: number;
    companyName?: string;
    processName?: string;
    categoryName?: string;
    departmentName?: string;
    fileId?: string;
    fileName?: string;
    createdByEmail?: string;
    versionLabel?: string;
    previousOrionDocumentId?: string;
  };
};

export type OrionAssignSignersPayload = {
  mode: 'sequential' | 'parallel';
  signers: Array<{
    email: string;
    name?: string;
    order?: number;
    type?: 'internal' | 'external';
    cardCode?: string;
    /** Si true, Orion marca invitedAt y puede enviar correo. */
    notifyByEmail?: boolean;
    /** Si true, este firmante exige caja/huella. */
    requireFingerprint?: boolean;
  }>;
};

export type OrionDocumentResponse = {
  orionDocumentId: string;
  externalRef?: string;
  status: OrionDocumentStatus;
  embedUrl?: string | null;
  signedFileUrl?: string | null;
  signedAt?: string | null;
  title?: string;
  signers?: OrionSignerState[];
  auditSummary?: string | null;
  signatureFields?: Array<{
    id: string;
    signerOrder: number;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
    kind?: 'signature' | 'fingerprint' | 'validation';
  }>;
};

export type OrionWebhookPayload = {
  orionDocumentId: string;
  externalRef?: string;
  synerlinkRequestId: number;
  status: OrionDocumentStatus;
  signedFileUrl?: string | null;
  signedAt?: string | null;
  signers?: OrionSignerState[];
  auditSummary?: string | null;
  /** Solo en DEVUELTO */
  returnReason?: string | null;
  returnedBy?: string | null;
  /** Solo en RECHAZADO */
  rejectReason?: string | null;
  versionLabel?: string | null;
  previousOrionDocumentId?: string | null;
  completedSignerEmail?: string | null;
};

/** Webhook de revisión de borrador por el cliente (contrato v3). */
export type OrionDraftReviewWebhookPayload = {
  purpose: 'DRAFT_REVIEW';
  event: 'DRAFT_REVIEWER_DECIDED' | 'DRAFT_REVIEW_LINK_EXPIRED' | string;
  orionDocumentId: string;
  externalRef?: string;
  synerlinkRequestId?: number;
  versionLabel?: string | null;
  reviewer?: {
    email: string;
    name?: string | null;
    reviewOrder?: number | null;
    decision?: 'ACEPTADO' | 'RECHAZADO' | string;
    comment?: string | null;
    decidedAt?: string | null;
  };
};

export type OrionPostMessageEvent =
  | 'DOCUMENT_UPDATED'
  | 'DOCUMENT_SIGNED'
  | 'DOCUMENT_REJECTED';

export type OrionPostMessage = {
  source: 'gss-firma';
  event: OrionPostMessageEvent;
  orionDocumentId?: string;
  synerlinkRequestId?: number;
  status?: OrionDocumentStatus;
  payload?: Partial<OrionSignatureState>;
};
