/**
 * Content of the «Nexo GSS · Qué es y estado» sub-page (2026-11-27). UI text is in Spanish and follows
 * ASD-STE100 rules: short sentences, active voice, one term per concept.
 * Source: Nexo GSS repository (folder api-sap) (CONTRATO.md, docs/GUIA.md, deploy/INSTRUCTIVO.md, deploy/PRUEBAS.md).
 * If the API changes its routes or entities, update them here.
 */
import { brandName, brandText } from '../../lib/brand/config';

export const PROMISES = [
  {
    key: 'own',
    title: 'Cada socio ve solo sus datos',
    detail: 'El socio sale del token, nunca de la URL. Nexo agrega su código a cada consulta. El proveedor A nunca ve los datos del proveedor B.',
  },
  {
    key: 'read',
    title: 'Solo lectura',
    detail: 'Nexo no crea, no cambia y no borra nada en SAP. Un candado en el código bloquea todo lo que no sea consultar.',
  },
  {
    key: 'token',
    title: 'Un token por consulta',
    detail: 'La aplicación firma un token que dura 2 minutos y sirve una sola vez. Sin token válido, Nexo responde 401 (no autorizado).',
  },
] as const;

export const FLOW = [
  { key: 'user', title: 'Proveedor o cliente', sub: 'Entra al portal de terceros' },
  { key: 'app', title: brandText('Portal / SynerLink'), sub: 'Firma un token por consulta' },
  { key: 'api', title: 'Nexo GSS', sub: 'Revisa el permiso y limita la consulta' },
  { key: 'sap', title: 'SAP', sub: 'Directo o copia SQL (espejo)' },
] as const;

export const CONSUMERS = [
  { name: 'Portal de terceros', scope: 'documents:read', detail: 'Órdenes, facturas, pagos y demás documentos del socio que inició sesión.' },
  { name: brandName(), scope: 'suppliers:search', detail: 'Solo busca socios de negocio (por NIT o nombre). No lee documentos.' },
  {
    name: 'Informes México',
    scope: 'usuario de reportes',
    detail: 'Power Automate entra con usuario y contraseña (Login, como en el Service Layer) y lee solo sus vistas. Se administran en «Vistas y reportes».',
  },
  { name: 'Agentes y otros', scope: 'según permiso', detail: 'Se dan de alta en «Quiénes tienen acceso», con llave y permisos propios.' },
] as const;

export const KEY_FACTS = [
  { label: 'Entidades', value: '19', foot: 'Catálogo cerrado' },
  { label: 'Empresas', value: '8', foot: 'Una base de SAP por empresa' },
  { label: 'Vida del token', value: '120', unit: 's', foot: 'Y sirve una sola vez' },
  { label: 'Escrituras', value: '0', foot: 'POST, PATCH, PUT y DELETE → 405' },
] as const;

export const COMPANIES = ['FARMALOGICA', 'ONELATAM', 'GSS', 'ABAMIA', 'MEDITRACK', 'KELAB', 'BIOSELECT', 'RYAN'] as const;

/* ---------------------------------- Rutas ---------------------------------- */

export const ROUTES = [
  { method: 'GET', path: '/health', token: 'No', detail: 'Dice si Nexo está vivo y de qué fuente lee: {"ok":true,"source":"service-layer"} o "espejo".' },
  { method: 'GET', path: '/b1s/v1/{Entidad}', token: 'Sí', detail: 'Lista. Sin $top devuelve páginas de 20 con odata.nextLink.' },
  { method: 'GET', path: '/b1s/v1/{Entidad}({llave})', token: 'Sí', detail: 'Un registro: PurchaseInvoices(15) o BusinessPartners(\'P001\'). Si no es del socio → 404.' },
  { method: 'GET', path: '/b1s/v1/{Entidad}/$count', token: 'Sí', detail: 'Solo el número, en texto plano. Acepta solo $filter.' },
  {
    method: 'POST',
    path: '/b1s/v1/Login',
    token: 'Usuario y contraseña',
    detail: 'Solo usuarios de reportes. Devuelve la sesión (cookie B1SESSION), como el Service Layer.',
  },
  {
    method: 'GET',
    path: '/b1s/v1/view.svc/{Vista}',
    token: 'Sesión',
    detail: 'Filas de una vista de SAP publicada en «Vistas y reportes». Solo las vistas del usuario y de su empresa.',
  },
] as const;

export const PARAMS = [
  { name: '$select', rule: 'Campos separados por coma, solo de la lista permitida. Sin $select: todos los permitidos, con las líneas.' },
  { name: '$filter', rule: 'eq ne gt ge lt le and or not, paréntesis y startswith, endswith, contains, substringof, tolower, toupper, trim. Máximo 2.000 caracteres.' },
  { name: '$orderby', rule: 'Campo asc o desc, separados por coma. Solo campos permitidos.' },
  { name: '$top', rule: 'De 0 a 100. Sin $top: páginas de 20.' },
  { name: '$skip', rule: 'De 0 a 20.000.' },
  { name: '$inlinecount', rule: 'allpages agrega odata.count. none no lo agrega.' },
] as const;

export const EXAMPLE_REQUEST = `GET /b1s/v1/PurchaseInvoices?$select=DocNum,DocDate,DocTotal&$filter=DocDate ge '2026-01-01'&$top=5
Authorization: Bearer <token de un solo uso>
# La empresa y el socio van dentro del token, no en la URL.`;

export const EXAMPLE_RESPONSE = `{
  "value": [
    { "DocNum": 100245, "DocDate": "2026-11-03", "DocTotal": 1250000 }
  ]
}`;

export type EntityGroup = {
  title: string;
  note?: string;
  items: Array<{ name: string; label: string; note?: string }>;
};

export const ENTITY_GROUPS: EntityGroup[] = [
  {
    title: 'Compras (el socio como proveedor)',
    items: [
      { name: 'PurchaseOrders', label: 'Órdenes de compra' },
      { name: 'PurchaseQuotations', label: 'Ofertas de compra' },
      { name: 'PurchaseDeliveryNotes', label: 'Entradas de mercancía' },
      { name: 'PurchaseReturns', label: 'Devoluciones de compra' },
      { name: 'PurchaseInvoices', label: 'Facturas de proveedor' },
      { name: 'PurchaseCreditNotes', label: 'Notas crédito de proveedor' },
      { name: 'Drafts', label: 'Facturas en trámite', note: 'Solo borradores de factura de proveedor' },
    ],
  },
  {
    title: 'Cartera',
    items: [
      { name: 'VendorPayments', label: 'Pagos de GSS al proveedor' },
      { name: 'IncomingPayments', label: 'Pagos del socio a GSS' },
    ],
  },
  {
    title: 'Comercio exterior',
    note: 'Solo FARMALOGICA. En otra empresa la lista sale vacía.',
    items: [
      { name: 'SEND_COTFLEINTPRO', label: 'Cotizaciones de flete internacional' },
      { name: 'SEND_COTFLENACPRO', label: 'Cotizaciones de flete nacional' },
    ],
  },
  {
    title: 'Ventas (el socio como cliente)',
    items: [
      { name: 'Quotations', label: 'Ofertas de venta' },
      { name: 'Orders', label: 'Pedidos' },
      { name: 'DeliveryNotes', label: 'Entregas' },
      { name: 'Invoices', label: 'Facturas de venta' },
      { name: 'CreditNotes', label: 'Notas crédito de venta' },
      { name: 'ReturnRequest', label: 'Solicitudes de devolución' },
      { name: 'Returns', label: 'Devoluciones de cliente' },
    ],
  },
  {
    title: 'Socios de negocio',
    items: [{ name: 'BusinessPartners', label: 'Socios de negocio', note: 'Con documents:read: solo el propio. Con suppliers:search: búsqueda con $filter obligatorio' }],
  },
];

export const ERRORS = [
  { code: '400', when: 'Un parámetro no es válido o SAP rechazó la consulta', message: 'Parámetros no válidos.' },
  { code: '401', when: 'El token falta, venció, ya se usó o no tiene el permiso', message: 'No autorizado.' },
  { code: '403', when: 'La IP que llama no está en ALLOWED_IPS', message: 'No autorizado.' },
  { code: '404', when: 'La ruta, la entidad o el registro no existe, o no es del socio', message: 'No encontrado.' },
  { code: '405', when: 'Alguien intenta escribir (POST, PATCH, PUT, DELETE)', message: 'Solo lectura: Nexo no crea, modifica ni borra en SAP.' },
  { code: '429', when: 'Más de 120 consultas por minuto del mismo usuario', message: 'Demasiadas consultas. (Retry-After: 60)' },
  { code: '502', when: 'SAP no respondió bien', message: 'SAP no respondió correctamente. Ref: <id>' },
  { code: '500', when: 'Error interno', message: 'Error interno. Ref: <id>' },
] as const;

/* ---------------------------------- Manual --------------------------------- */

export const REQUIREMENTS = [
  'Permiso de Nicolás o Cristian para instalar un servicio en el servidor.',
  'Hash SHA-256 de nexo-gss.exe, instalar-servicio.ps1 y probar-api.ps1, con el commit de origen.',
  'Una persona leyó instalar-servicio.ps1.',
  'Un usuario de SAP de solo lectura para el Service Layer.',
  'Saber cómo corre el portal en ese servidor (PM2 en Windows, Docker o WSL).',
] as const;

export const INSTALL_STEPS = [
  { title: 'Abra PowerShell como administrador', detail: 'Presione la tecla Windows, escriba PowerShell, haga clic derecho y seleccione «Ejecutar como administrador».' },
  { title: 'Compruebe que el puerto 4100 está libre', code: 'netstat -ano | findstr :4100', detail: 'No debe mostrar nada. Si muestra algo, pare y avise a Desarrollo.' },
  { title: 'Cree la carpeta', code: 'New-Item -ItemType Directory C:\\gss\\nexo-gss' },
  { title: 'Copie los 3 archivos y compruebe los hashes', code: 'Get-FileHash .\\nexo-gss.exe, .\\instalar-servicio.ps1, .\\probar-api.ps1 -Algorithm SHA256', detail: 'Los 3 hashes deben ser iguales a los que entregó Desarrollo. Si uno no coincide, no instale.' },
  { title: 'Cree el .env en el servidor', code: 'notepad C:\\gss\\nexo-gss\\.env', detail: 'Desarrollo dicta el contenido en una sesión remota. Nunca lo envíe por correo, chat ni USB. Debe tener APP_ENV=production.' },
  { title: 'Instale el servicio', code: 'cd C:\\gss\\nexo-gss\npowershell -ExecutionPolicy Bypass -File .\\instalar-servicio.ps1', detail: 'Al final debe salir en verde: «Listo: Nexo GSS responde…».' },
  { title: 'Ejecute la prueba automática', code: 'powershell -ExecutionPolicy Bypass -File .\\probar-api.ps1', detail: 'La última línea debe ser verde: «Resultado: Nexo GSS está bien instalada». Guarde una captura como evidencia.' },
] as const;

export const TESTS = [
  { n: 1, name: 'El servicio nexo-gss existe', fix: 'Ejecute instalar-servicio.ps1.' },
  { n: 2, name: 'El servicio está en marcha', fix: 'Ejecute Start-Service nexo-gss.' },
  { n: 3, name: 'El servicio arranca con el servidor', fix: 'Ejecute de nuevo instalar-servicio.ps1.' },
  { n: 4, name: '/health responde {"ok":true}', fix: 'Revise el registro y el PORT del .env.' },
  { n: 5, name: 'Nexo escucha solo en 127.0.0.1', fix: 'Revise HOST en el .env.' },
  { n: 6, name: 'Una consulta sin token da 401', fix: 'Detenga el servicio y avise a Desarrollo.', critical: true },
  { n: 7, name: 'Una escritura (POST) da 405', fix: 'Detenga el servicio y avise a Desarrollo.', critical: true },
  { n: 8, name: 'Las cabeceras de seguridad están presentes', fix: 'Avise a Desarrollo.' },
  { n: 9, name: 'Solo el servicio y los administradores leen el .env', fix: 'Ejecute de nuevo instalar-servicio.ps1.' },
  { n: 10, name: 'El registro de hoy no tiene errores', fix: 'Es un aviso. Envíe la línea de error a Desarrollo.' },
] as const;

export const OPERATIONS = [
  { task: 'Ver si está en marcha', code: 'Get-Service nexo-gss' },
  { task: 'Reiniciar', code: 'Restart-Service nexo-gss' },
  { task: 'Ver el registro de hoy', code: 'Get-Content C:\\gss\\nexo-gss\\logs\\nexo-gss-$(Get-Date -Format yyyy-MM-dd).log -Tail 50' },
  { task: 'Cambiar el .env', code: 'notepad C:\\gss\\nexo-gss\\.env\nRestart-Service nexo-gss' },
  { task: 'Volver a la versión anterior', code: 'Stop-Service nexo-gss\nCopy-Item C:\\gss\\nexo-gss\\nexo-gss.exe.bak C:\\gss\\nexo-gss\\nexo-gss.exe -Force\nStart-Service nexo-gss' },
] as const;

/* --------------------------------- Balanceo -------------------------------- */

export const STAGES = [
  { key: 'local', title: 'Equipo de Desarrollo', detail: 'Programa listo, pruebas automáticas y manuales.', tone: 'ok' as const, chip: 'Terminado' },
  {
    key: 'pruebas',
    title: 'Pruebas',
    detail: brandText('Nexo corre en pruebas y lee la base OLP (.230) por el Service Layer. Desarrollo prueba con el portal, SynerLink y los reportes.'),
    tone: 'info' as const,
    chip: 'En curso',
  },
  {
    key: 'produccion',
    title: 'Producción',
    detail: 'Instalación final en una ventana de mantenimiento, con aviso a Informes México.',
    tone: 'idle' as const,
    chip: 'Pendiente',
  },
] as const;

export const BALANCE_FACTS = [
  {
    title: 'Dos fuentes de OLP',
    detail: 'La base OLP (One Latam Pharma) está en la .230 y se lee por el Service Layer. La 10.9 tiene el espejo SQL: una copia de OLP. Hoy Nexo lee de una sola fuente, elegida al arrancar (ESPEJO_ENABLED).',
  },
  {
    title: 'Una copia por servidor',
    detail: 'Nexo corre como servicio de Windows. Si el proceso se cae, Windows lo reinicia solo en unos segundos.',
  },
  {
    title: 'PM2 no aplica',
    detail: 'PM2 reparte carga solo entre procesos de Node.js. Nexo está hecho en Go: es un solo programa que ya atiende muchas consultas a la vez.',
  },
  {
    title: 'Por qué no varias copias en el mismo servidor',
    detail: 'Cada copia guarda en memoria los tokens usados, el límite por usuario y la caché. Con dos copias, un token se podría usar dos veces. Para eso haría falta Redis.',
  },
  {
    title: 'Capacidad',
    detail: 'Hasta 120 consultas por minuto por usuario. La caché guarda cada respuesta 60 segundos, así que la misma consulta no vuelve a SAP.',
  },
  {
    title: 'Fuente de respaldo',
    detail: 'Si la .230 falla, Nexo puede leer del espejo en la 10.9: cambie ESPEJO_ENABLED y reinicie el servicio. La pestaña Estado muestra de dónde lee.',
  },
] as const;

export const TUNNEL_WARNING =
  'Un túnel trycloudflare.com sirve solo para pruebas: la dirección cambia cada vez que se reinicia y no tiene garantía de servicio. ' +
  'Para producción, pida a Infraestructura un túnel con nombre fijo o HTTPS dentro de la red.';
