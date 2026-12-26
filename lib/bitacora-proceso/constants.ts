/**
 * Bitácora de Proceso (registro de intervenciones en planta) — constantes del módulo.
 *
 * Archivo PURO (sin BD ni `server-only`): lo usan los componentes cliente, las
 * rutas y las pruebas. Plan: proyectos/bitacora-proceso-synerlink.md (vault de horus).
 *
 * Nombre: nació como «Órdenes de Trabajo» (2026-10-13); el mismo día Farmalógica
 * envió la especificación oficial «Bitácora de Proceso Plantas Farmalógica» y
 * Nicolás pidió el cambio. Las tablas internas conservan el prefijo `ot_` (y los
 * tipos `Ot*`) para no mover el esquema: es solo un nombre interno.
 */
import { brandText } from '../brand/config';

/** Raíz de las páginas del módulo. */
export const OT_BASE_URL = '/process/bitacora-proceso';

/** Nombre del proceso contenedor (grupo del menú) sembrado en `process`. */
export const OT_PROCESS_NAME = 'Producción';

/**
 * Subprocesos-permiso del módulo. `operario` es la entrada visible del menú;
 * `gestion` es un marcador de permiso (supervisor) que no se lista en el hub.
 */
export const OT_SUBPROCESS_URLS = {
  operario: '/process/bitacora-proceso',
  gestion: '/process/bitacora-proceso/gestion',
} as const;

export type OtPermission = keyof typeof OT_SUBPROCESS_URLS;

/** Nombres visibles de los subprocesos (los mismos del script de siembra). */
export const OT_SUBPROCESS_NAMES: Record<OtPermission, string> = {
  operario: 'Bitácora de Proceso',
  gestion: 'Bitácora de Proceso: Gestión',
};

export const OT_TURNOS = ['MANANA', 'TARDE', 'NOCHE'] as const;
export type OtTurno = (typeof OT_TURNOS)[number];

/** Horario de cada turno (A9, reunión con Farmalógica del 2026-10-14). */
export const OT_TURNO_HORARIO: Record<OtTurno, string> = {
  MANANA: '06–14',
  TARDE: '14–22',
  NOCHE: '22–06',
};

/** Nombre del turno, sin horario. */
export const OT_TURNO_NOMBRE: Record<OtTurno, string> = { MANANA: 'Mañana', TARDE: 'Tarde', NOCHE: 'Noche' };

/** Etiqueta visible del turno con su horario: «Mañana (06–14)». */
/**
 * PLANTA (reunión con Farmalógica, 2026-11-26): «que los chicos no se equivoquen» de bitácora.
 * Se elige al abrir y se muestra con TEXTO y COLOR en el listado, en planta, en el informe y en el
 * Excel. Azul = Planta 1, verde claro = Planta 2 (colores de Mantine).
 */
export const OT_PLANTAS = [1, 2] as const;
export type OtPlanta = (typeof OT_PLANTAS)[number];
export function isOtPlanta(v: unknown): v is OtPlanta {
  return v === 1 || v === 2;
}
export const OT_PLANTA_LABEL: Record<OtPlanta, string> = { 1: 'Planta 1', 2: 'Planta 2' };
export const OT_PLANTA_COLOR: Record<OtPlanta, string> = { 1: 'blue', 2: 'teal' };

/** TIPO de personal del turno (2026-11-26). Los inspectores de calidad participan pero no firman. */
export const OT_TIPOS_PERSONAL = ['OPERARIO', 'MANTENIMIENTO', 'INSPECTOR'] as const;
export type OtTipoPersonal = (typeof OT_TIPOS_PERSONAL)[number];
export function isOtTipoPersonal(v: unknown): v is OtTipoPersonal {
  return typeof v === 'string' && (OT_TIPOS_PERSONAL as readonly string[]).includes(v);
}
export const OT_TIPO_PERSONAL_LABEL: Record<OtTipoPersonal, string> = { OPERARIO: 'Operario', MANTENIMIENTO: 'Mantenimiento', INSPECTOR: 'Inspector de calidad' };
export const OT_TIPO_PERSONAL_PLURAL: Record<OtTipoPersonal, string> = { OPERARIO: 'Operarios', MANTENIMIENTO: 'Mantenimiento', INSPECTOR: 'Inspectores de calidad' };
export const OT_TIPO_PERSONAL_COLOR: Record<OtTipoPersonal, string> = { OPERARIO: 'gray', MANTENIMIENTO: 'orange', INSPECTOR: 'grape' };

/** Nota de corrección sobre un registro (2026-11-26). */
export const OT_NOTA_MIN = 3;
export const OT_NOTA_MAX = 500;

export const OT_TURNO_LABEL: Record<OtTurno, string> = {
  MANANA: `${OT_TURNO_NOMBRE.MANANA} (${OT_TURNO_HORARIO.MANANA})`,
  TARDE: `${OT_TURNO_NOMBRE.TARDE} (${OT_TURNO_HORARIO.TARDE})`,
  NOCHE: `${OT_TURNO_NOMBRE.NOCHE} (${OT_TURNO_HORARIO.NOCHE})`,
};

export const OT_ESTADOS = ['ABIERTA', 'CERRADA'] as const;
export type OtEstado = (typeof OT_ESTADOS)[number];

/** Límites de texto (iguales a las columnas de la base). */
export const OT_LIMITS = {
  producto: 200,
  itemCode: 50,
  lote: 50,
  area: 100,
  observacion: 500,
  /** Texto libre de una actividad de ese tipo (2026-10-17): va en ot_registro.observacion (NVARCHAR(500)). */
  textoLibre: 500,
  textoLibreMin: 3,
  observacionCierre: 1000,
  actividadNombre: 120,
  maxOperarios: 50,
  operadorNombre: 120,
  operadorDocumento: 30,
  areaNombre: 100,
} as const;

/** Días de bitácoras cerradas que muestra el listado (P0). */
export const OT_DIAS_CERRADAS = 30;

function normalizeUrl(url: string | null | undefined): string {
  return (url ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

const URL_TO_PERMISSION = new Map<string, OtPermission>(
  (Object.entries(OT_SUBPROCESS_URLS) as [OtPermission, string][]).map(([perm, url]) => [url, perm])
);

/** Permiso del módulo que representa una URL de subproceso, o null. */
export function otPermissionFromUrl(url: string | null | undefined): OtPermission | null {
  return URL_TO_PERMISSION.get(normalizeUrl(url)) ?? null;
}

/** true si el subproceso es el marcador de Gestión: otorga el permiso, pero no es tarjeta del menú. */
export function isOtPermissionMarkerSubprocess(subprocess: { subprocess_url?: string | null }): boolean {
  return otPermissionFromUrl(subprocess.subprocess_url) === 'gestion';
}

/** Texto del distintivo del marcador en Administración → Usuarios. */
export function describeOtPermissionMarker(url: string | null | undefined): string | null {
  return otPermissionFromUrl(url) === 'gestion'
    ? 'Permiso Bitácora de Proceso: supervisor (abrir, cerrar y catálogo)'
    : null;
}

/** Nombre visible del módulo. */
export const OT_MODULE_NAME = 'Bitácora de Proceso';

/** Nombre completo para el encabezado y el informe (Farmalógica lo llama «Plantas Farmalógica»). */
export function otNombreCompleto(companyName: string | null | undefined): string {
  const c = (companyName ?? '').trim();
  if (/farmal[oó]gica/i.test(c)) return 'Bitácora de Proceso – Plantas Farmalógica';
  return c ? `Bitácora de Proceso – ${c}` : 'Bitácora de Proceso';
}

/**
 * Íconos opcionales de las actividades (lista cerrada: la base guarda solo la
 * clave). Dos clases:
 *   - PICTOGRAMAS de la especificación de Farmalógica (imágenes estáticas en
 *     public/bitacora-proceso/; Nicolás, 2026-10-13: «sí, cópialos, son para eso»);
 *   - íconos de Tabler elegidos por afinidad para el resto.
 * Cargar imágenes propias desde la pantalla queda para el P1 (requiere almacenamiento).
 */
export const OT_PICTOGRAMAS = {
  'pictograma-tapon': '/bitacora-proceso/alimentacion-tapon.webp',
  'pictograma-mprima': '/bitacora-proceso/alimentacion-mprima.webp',
  'pictograma-agrafe': '/bitacora-proceso/alimentacion-agrafe.webp',
} as const;

export const OT_ICONOS = {
  'pictograma-tapon': 'Pictograma: alimentación de tapón',
  'pictograma-mprima': 'Pictograma: alimentación de materia prima',
  'pictograma-agrafe': 'Pictograma: alimentación de agrafe',
  tapon: 'Tapón',
  'materia-prima': 'Materia prima',
  agrafe: 'Agrafe',
  control: 'Control en proceso',
  autoclave: 'Autoclave',
  uv: 'Luz UV',
  pesaje: 'Pesaje',
  viables: 'Monitoreo viable',
  'no-viables': 'Monitoreo no viable',
  'ajuste-operario': 'Ajuste (operario)',
  'ajuste-mantenimiento': 'Ajuste (mantenimiento)',
  formato: 'Cambio de formato',
  refrigerio: 'Alimentación del personal',
  alistamiento: 'Alistamiento inicial',
  despeje: 'Despeje de área',
  aseo: 'Aseo de área',
  frasco: 'Frasco o vial',
  laboratorio: 'Laboratorio',
  equipo: 'Equipo',
  otra: 'Otra',
} as const;

export type OtIcono = keyof typeof OT_ICONOS;

/** Ruta de la imagen si el ícono es un pictograma; null si es un ícono de Tabler. */
export function otPictograma(icono: string | null | undefined): string | null {
  return icono && Object.prototype.hasOwnProperty.call(OT_PICTOGRAMAS, icono) ? OT_PICTOGRAMAS[icono as keyof typeof OT_PICTOGRAMAS] : null;
}

export function isOtIcono(v: unknown): v is OtIcono {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(OT_ICONOS, v);
}

/**
 * Catálogo de Farmalógica según su especificación oficial (2026-10-13):
 * 3 alimentaciones con su pictograma + 10 intervenciones («Descargue autoclave»
 * venía repetido) + «Otra». Debe coincidir con
 * prisma/manual/2026-10-13-bitacora-proceso-p0-farmalogica.sql.
 * El 2026-10-14 (A6) se agregan «Alistamiento inicial» (primero), «Despeje de
 * área (fin de lote)» y «Aseo de área» (al final): ver OT_ACTIVIDADES_A6.
 * `exigeObservacion` es histórico (siembra del 10-13): desde el 2026-10-14 la observación es OPCIONAL en todas y la regla ya no lo aplica.
 */
export const OT_CATALOGO_FARMALOGICA: ReadonlyArray<{ nombre: string; icono: OtIcono; orden: number; exigeObservacion: boolean }> = [
  { nombre: 'Alimentación Tapón', icono: 'pictograma-tapon', orden: 10, exigeObservacion: false },
  { nombre: 'Alimentación MPrima', icono: 'pictograma-mprima', orden: 20, exigeObservacion: false },
  { nombre: 'Alimentación Agrafe', icono: 'pictograma-agrafe', orden: 30, exigeObservacion: false },
  { nombre: 'Controles en proceso', icono: 'control', orden: 40, exigeObservacion: false },
  { nombre: 'Descargue Autoclave', icono: 'autoclave', orden: 50, exigeObservacion: false },
  { nombre: 'Descargue de UV', icono: 'uv', orden: 60, exigeObservacion: false },
  { nombre: 'Pesaje de bidones', icono: 'pesaje', orden: 70, exigeObservacion: false },
  { nombre: 'Monitoreos Viables', icono: 'viables', orden: 80, exigeObservacion: false },
  { nombre: 'Monitoreos no Viables', icono: 'no-viables', orden: 90, exigeObservacion: false },
  { nombre: 'Ajuste de equipo Operario', icono: 'ajuste-operario', orden: 100, exigeObservacion: false },
  { nombre: 'Ajuste de equipo por Mantenimiento', icono: 'ajuste-mantenimiento', orden: 110, exigeObservacion: false },
  { nombre: 'Cambio de Formato', icono: 'formato', orden: 120, exigeObservacion: false },
  { nombre: 'Refrigerio/almuerzo/cena', icono: 'refrigerio', orden: 130, exigeObservacion: false },
  { nombre: 'Otra', icono: 'otra', orden: 990, exigeObservacion: true },
];

/** Actividades nuevas de la reunión del 2026-10-14 (A6). Siembra idempotente por nombre. */
export const OT_ACTIVIDADES_A6: ReadonlyArray<{ nombre: string; icono: OtIcono; orden: number }> = [
  { nombre: 'Alistamiento inicial', icono: 'alistamiento', orden: 5 },
  { nombre: 'Despeje de área (fin de lote)', icono: 'despeje', orden: 900 },
  { nombre: 'Aseo de área', icono: 'aseo', orden: 910 },
];

/** Área predefinida de Farmalógica (A5): por ahora la única. */
export const OT_AREAS_FARMALOGICA: ReadonlyArray<string> = ['Envase y agrafado'];

/**
 * VISTOS BUENOS de la bitácora (B2, revisión con Farmalógica del 2026-10-15): cuatro
 * «chulitos», uno por actor, en este ORDEN (decisión técnica, pendiente de confirmar
 * por Nicolás): operario → supervisor (cierra, «Cerró») → inspector → jefe de producción.
 * En la base (`ot_firma.rol`): OPERARIO | SUPERVISOR | INSPECTOR | JEFE_PROD. Las filas
 * viejas (#606/#617) con rol INSPECTOR y significado «Verificó» se leen como JEFE_PROD.
 */
export const OT_VISTOS_BUENOS = ['OPERARIO', 'SUPERVISOR', 'INSPECTOR', 'JEFE_PROD'] as const;
export type OtFirmaRol = (typeof OT_VISTOS_BUENOS)[number];

/**
 * 2026-11-24 (reunión de mejoras con Farmalógica): el INSPECTOR sale del flujo. Quedan
 * operario → supervisor (cierra) → jefe de producción. INSPECTOR sigue en OT_VISTOS_BUENOS
 * y en la base solo para LEER las bitácoras viejas que ya tienen ese visto bueno.
 */
export const OT_INSPECTOR_EN_FLUJO = false;

export function isOtFirmaRol(v: unknown): v is OtFirmaRol {
  return typeof v === 'string' && (OT_VISTOS_BUENOS as readonly string[]).includes(v);
}

/** Significado que se guarda en ot_firma.significado. El del supervisor sigue siendo «Cerró». */
export const OT_FIRMA_SIGNIFICADO: Record<OtFirmaRol, string> = {
  OPERARIO: 'Visto bueno',
  SUPERVISOR: 'Cerró',
  INSPECTOR: 'Visto bueno',
  JEFE_PROD: 'Visto bueno',
};

/**
 * Significado del CIERRE cuando lo hace el jefe de producción designado (R3, 2026-10-17).
 * La fila sigue en el «puesto» del cierre (`ot_firma.rol = 'SUPERVISOR'`, único por
 * bitácora) para no tocar el esquema; el significado deja la traza de con qué rol se cerró.
 * Cabe en ot_firma.significado (NVARCHAR(20)).
 */
export const OT_SIGNIFICADO_CIERRE_JEFE = 'Cerró (jefe)';

/** Textos de transparencia (Nicolás, 2026-10-17: «que sea lo más transparente posible»). */
export const OT_NOTA_CIERRE_JEFE = 'Cerró la bitácora como jefe de producción: ese cierre cuenta como su visto bueno de jefe';
export const OT_SIN_VISTO_OPERARIO = 'Sin visto bueno del operario';

/** Rol con el que se abre o se cierra, como se muestra en pantalla y en el informe. */
export const OT_ROL_APERTURA_CIERRE: Record<'SUPERVISOR' | 'JEFE_PROD', string> = {
  SUPERVISOR: 'Supervisor (permiso de Gestión)',
  JEFE_PROD: 'Jefe de producción',
};

/** Significado de la verificación del modelo anterior (#606/#617): era del jefe de producción. */
export const OT_SIGNIFICADO_VERIFICO_LEGADO = 'Verificó';

/** Etiqueta visible de cada actor. */
export const OT_ROL_LABEL: Record<OtFirmaRol, string> = {
  OPERARIO: 'Operario',
  SUPERVISOR: 'Supervisor',
  INSPECTOR: 'Inspector',
  JEFE_PROD: 'Jefe de producción',
};

export const OT_INSPECTOR_LABEL = 'Inspector';
export const OT_JEFE_PRODUCCION_LABEL = 'Jefe de producción';

/** Texto de la confirmación por rol (B3: un botón «Sí, confirmo», sin contraseña). */
export const OT_CONFIRMACION_TEXTO: Record<OtFirmaRol, string> = {
  OPERARIO: 'Confirmo, como operario del turno, que la cronología de esta bitácora refleja las intervenciones realizadas.',
  SUPERVISOR: 'Confirmo que revisé los registros de este turno y cierro la bitácora (Cerró). Después ya no admite registros.',
  INSPECTOR: 'Confirmo, como inspector, que revisé la bitácora cerrada.',
  JEFE_PROD: 'Confirmo, como jefe de producción, que revisé la bitácora y doy mi visto bueno.',
};

/** Cómo se confirmó cada visto bueno (ot_firma.auth_method), para la auditoría. */
export const OT_METODO_CONFIRMACION = {
  sesionPropia: 'sesion_propia',
  pinTablet: 'pin_tablet',
  operarioTablet: 'operario_tablet',
  /** Modelo anterior (#606/#617): contraseña de SynerLink. */
  contrasena: 'contrasena_synerlink',
} as const;

export const OT_METODO_LABEL: Record<string, string> = {
  sesion_propia: 'Sesión propia',
  pin_tablet: 'PIN en tablet',
  operario_tablet: 'Operario en tablet',
  contrasena_synerlink: brandText('Contraseña de SynerLink'),
};

/** PIN personal de la bitácora (B3). */
export const OT_PIN_LONGITUD = 4;
export const OT_PIN_MAX_FALLOS = 5;

/**
 * RESPONSABLES por empresa (2026-10-16, Nicolás: «desde la app me deja seleccionar más de
 * los que son»). Cada selector de la bitácora lista SOLO a las personas asignadas a ese
 * rol en la empresa (tabla `ot_responsable`, Catálogo → Responsables): ya no sale todo
 * usuario de la empresa ni todo usuario con Gestión. El servidor rechaza a quien no
 * tenga el rol. El operario no está aquí: sale del maestro `ot_operador`.
 */
export const OT_RESPONSABLE_ROLES = ['SUPERVISOR', 'INSPECTOR', 'JEFE_PROD'] as const;
export type OtResponsableRol = (typeof OT_RESPONSABLE_ROLES)[number];

/** Roles que se pueden ASIGNAR hoy (2026-11-24: el inspector ya no se asigna; las filas viejas se leen). */
export const OT_RESPONSABLE_ROLES_ASIGNABLES: ReadonlyArray<OtResponsableRol> = OT_RESPONSABLE_ROLES.filter(
  (r) => OT_INSPECTOR_EN_FLUJO || r !== 'INSPECTOR'
);

export function isOtResponsableRol(v: unknown): v is OtResponsableRol {
  return typeof v === 'string' && (OT_RESPONSABLE_ROLES as readonly string[]).includes(v);
}

/** Qué hace cada responsable (texto de ayuda del catálogo). */
export const OT_RESPONSABLE_AYUDA: Record<OtResponsableRol, string> = {
  SUPERVISOR: 'Abre y cierra la bitácora (Cerró). Debe tener el permiso Bitácora de Proceso: Gestión.',
  INSPECTOR: 'Ya no forma parte del flujo (2026-11-24). Solo se conserva en las bitácoras anteriores.',
  JEFE_PROD: 'Puede abrir y cerrar la bitácora de la que es jefe; si la cierra el supervisor, da el último visto bueno.',
};
