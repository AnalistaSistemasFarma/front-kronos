# Kronos MCP — Servidor MCP de front-kronos (SynerLink)

Servidor único [Model Context Protocol](https://modelcontextprotocol.io) que expone la información de la aplicación front-kronos (código interno "SynerLink") para que la consulten varios agentes de IA: solicitudes (workflows), tickets/casos de mesa de ayuda, procesos, subprocesos, actividades, categorías, departamentos, notas y usuarios.

> **El servidor YA NO es 100% de solo lectura.** De sus **24 tools**, **19 son de lectura** y **5 son de escritura**. Las tools de Teams son de lectura y consultan Microsoft Graph con las credenciales app-only del MCP. El candado de solo lectura del SQL de Kronos **sigue intacto** (ver §2.1 y §6).

Imita el patrón del MCP de SAP de la organización: transporte **Streamable HTTP** en la ruta `/mcp`, y tools tipo `query` / `get` / `metadata` (aquí con prefijo `kronos_`).

---

## 1. Arquitectura

```
Agente IA ──HTTP Bearer──▶ /mcp (Streamable HTTP)
                              │
                       ┌──────┴───────┐
                       │ auth (Bearer)│  valida API key (timing-safe)
                       └──────┬───────┘
                              │ resuelve alcance: { agent, role, companyIds }
                       ┌──────┴───────┐
                       │  tools (RO)  │  filtro de empresa OBLIGATORIO
                       └──────┬───────┘
                              │ Prisma (mismo schema del repo)
                       ┌──────┴───────┐
                       │  SQL Server  │  ← se reutiliza el usuario de la app Kronos
                       └──────────────┘
```

Decisiones clave:

- **Servidor único.** Autenticación por **API key por agente** (Bearer token en `Authorization`). No hay login de usuario humano.
- **Alcance por empresa.** Cada API key se mapea a un alcance de empresas (`companyIds`) y un rol. El alcance puede ser una **lista cerrada** de empresas o el **comodín `"*"`** (admin = TODAS las empresas y procesos).
  - Para keys con **lista**: **toda** consulta se filtra siempre por esas empresas. Un agente con alcance a la empresa A **nunca** ve datos de la empresa B, ni siquiera pasando `companyId: B` como parámetro de una tool — el filtro del servidor manda sobre cualquier parámetro del cliente (ver `src/scope.ts`).
  - Para keys **`"*"` (admin)**: NO se aplica filtro de empresa (ve todo). Si el cliente envía un `companyId`, se respeta como filtro **de conveniencia** (acotar lo que ya puede ver); no hay nada que ampliar.
- **Acceso propio.** El servidor se conecta a los datos con **su propio** acceso (el cliente Prisma del repo), nunca con la identidad del agente. **Por defecto se reutiliza el `DATABASE_URL` del usuario de la app Kronos** (`adminSAPSEND`, con permisos de escritura); la separación lectura/escritura se garantiza **por código** (ver §6).
- **Lectura y escritura por caminos separados (garantizado por código).**
  1. **Lectura (11 tools).** Las de catálogo/usuarios usan `prisma.model.findMany` (lectura por construcción). TODA consulta cruda de lectura pasa por `queryReadOnly` (`src/db.ts`) → **`assertReadOnlySql` (`src/readonly.ts`)**, que valida que la plantilla SQL empiece por `SELECT`/`WITH...SELECT` y **rechaza** `INSERT`/`UPDATE`/`DELETE`/`MERGE`/`DROP`/`ALTER`/`TRUNCATE`/`CREATE`/`GRANT`/`EXEC`, comentarios que oculten escrituras y sentencias encadenadas. Los valores viajan **parametrizados**.
  2. **Escritura (2 tools, categorización).** Por una **ruta separada y estrecha** (`executeWrite` en `src/write.ts`): una transacción parametrizada que **no toca ni debilita** `assertReadOnlySql`/`queryReadOnly`. Es el único punto que permite `$executeRaw`, y solo lo usan `kronos_categorize_case` y `kronos_categorize_request` (ver §6 y §2.2).

### Reutilización del esquema Prisma

El servidor **no duplica** el schema: importa el cliente generado en `../app/generated/prisma` (el mismo `prisma/schema.prisma` del repo). El modelo Prisma del repo es **parcial** frente a la base real (la tabla `requests_general` no está modelada, y columnas como `case.company` o `notes.created_by` existen en la DB pero no en el schema). Por eso las consultas con alcance de empresa usan `$queryRaw` con `Prisma.sql` **parametrizado** (mismo cliente, parametrización segura) — siempre a través de `queryReadOnly` —, y los catálogos bien modelados (procesos, categorías, departamentos, actividades, usuarios) usan la API de modelos de Prisma.

### Columna de empresa por entidad (verificado en el código del repo)

| Entidad | Tabla | Columna de empresa |
|---|---|---|
| Solicitudes | `requests_general` | `id_company` (FK a `company`) |
| Tickets/casos | `case` | `company` (entero, FK a `company.id_company`) |
| Usuarios | `user` ↔ `company_user` | vía relación `companyUsers.id_company` |
| Procesos, subprocesos, actividades, categorías, departamentos | catálogos | **sin** columna de empresa → globales |

Los catálogos son globales (compartidos por todas las empresas), así que se exponen sin filtro de empresa. Las entidades con datos de negocio (solicitudes, tickets, usuarios) **siempre** se filtran.

---

## 2. Tools disponibles (39: 27 lectura + 12 escritura, 3 de ellas solo PROPONEN)

### 2.1 Lectura (21)

| Tool | Descripción |
|---|---|
| `kronos_metadata` | Entidades/campos disponibles, el alcance (empresas) de la key actual y las capacidades del servidor (lectura/escritura). |
| `kronos_list_requests` | Lista solicitudes (workflows). Filtros: `companyId`, `status`, `limit`, `offset`. |
| `kronos_get_request` | Obtiene una solicitud por `id` (solo si está en el alcance). |
| `kronos_list_tickets` | Lista tickets/casos. Filtros: `companyId`, `status`, `priority`, `limit`, `offset`. |
| `kronos_get_ticket` | Obtiene un ticket por `id` con sus notas (solo si está en el alcance). |
| `kronos_list_processes` | Procesos y subprocesos (catálogo global), paginado. |
| `kronos_list_activities` | Actividades (catálogo global), paginado. |
| `kronos_list_departments` | Departamentos (catálogo global). |
| `kronos_list_categories` | Categorías y subcategorías (catálogo global). |
| `kronos_list_users` | Usuarios de las empresas del alcance. **Excluye** `password` y tokens. |
| `kronos_search` | Búsqueda paginada sobre solicitudes y/o tickets (`text`, `dateFrom`, `dateTo`, `status`, `companyId`). |
| `kronos_get_process_fields` | Definición del formulario dinámico de un proceso (`processId` o `requestId`): campos activos, opciones y condiciones. Valida el proceso contra las empresas del alcance. |
| `kronos_get_request_fields` | Valores ya diligenciados del formulario dinámico de una solicitud del alcance. |
| `teams_list_meetings` | Lista reuniones online recientes del usuario Graph configurado. |
| `teams_list_transcripts` | Lista las transcripciones disponibles para una reunión (`meetingId` o `joinUrl`). |
| `teams_get_transcript` | Descarga la transcripción más reciente o una específica. Por defecto usa el formato sin atribución de hablante permitido por el tenant. |

| `kronos_list_bitacoras` | Bitácora de Proceso (planta): lista bitácoras (una por turno) con código `BP-xxxx`, producto, lote, turno, los cuatro actores (supervisor, inspector, jefe de producción y operarios), registros, los cuatro vistos buenos (`vistos_buenos`, `firmas` = siguiente pendiente o `completa`) y última actividad. Filtros: `companyId`, `estado` (`abierta`/`cerrada`/`verificada`), `desde`/`hasta`, `producto`, `lote`, `supervisor`, `inspector`, `jefeProduccion`, `ordenProduccion`. |
| `kronos_get_bitacora` | Una bitácora (`id` o `codigo` + `companyId`): encabezado, participantes (supervisor, inspector, jefe de producción y operarios), registros cronológicos y los cuatro vistos buenos (operario, supervisor «Cerró», inspector y jefe) con hora y método (`sesion_propia`, `pin_tablet`, `operario_tablet`; las filas viejas «Verificó» salen como del jefe). **Nunca** devuelve la imagen de la firma, huellas SHA-256, IP ni navegador. |
| `kronos_bitacora_actividad_reciente` | Monitoreo en tiempo real: registros desde una hora (`desde`, por defecto 60 min; máx. 31 días) de las bitácoras abiertas, con cursor `despuesDeRegistro`/`siguiente_cursor`. |
| `kronos_list_bitacora_actividades` | Catálogo de intervenciones de la bitácora por empresa. |

Las tools de bitácora (`src/tools/bitacoraProceso.ts`) son de solo lectura (pasan por `queryReadOnly`), filtran por `ot_orden_trabajo.id_company` / `ot_actividad.id_company` y devuelven horas en UTC. En una base sin las tablas `ot_*` responden «El módulo Bitácora de Proceso aún no está instalado».

**Paginación:** todas usan `limit`/`offset` con tope máximo (`MCP_MAX_PAGE_SIZE`, default 200) y default (`MCP_DEFAULT_PAGE_SIZE`, default 50).

### 2.2 Escritura (2) — categorización

Las dos únicas tools que mutan datos. Acotadas a **categorizar**, transaccionales, parametrizadas, con validación de alcance/coherencia y **auditadas**. NO pasan por el candado de solo lectura: usan una ruta de escritura dedicada (`src/write.ts` → `executeWrite`), exclusiva de estas dos tools (ver §6).

| Tool | Parámetros | Qué hace |
|---|---|---|
| `kronos_categorize_case` | `id_case`, `id_category`, `id_subcategory`, `id_activity`, `companyId?` | Asigna/recategoriza la **terna** (categoría → subcategoría → actividad) de un caso de mesa de ayuda en la tabla puente `category_case` (1:1 con el caso). |
| `kronos_categorize_request` | `id_request`, `id_process_category`, `companyId?` | Asigna/recategoriza el **proceso** (`process_category`) de una solicitud general en la tabla puente `process_category_request_general` (1:1 con la solicitud), y sincroniza la columna legacy `requests_general.id_process_category`. |

**Validaciones (todas dentro de UNA transacción; si una falla, no se escribe nada):**

- **Alcance de empresa.** El caso (`case.company`) o la solicitud (`requests_general.id_company`) debe pertenecer a las empresas del alcance de la key. Si no, error genérico (`"... inexistente o fuera de alcance"`) que **no confirma** existencia fuera de alcance (regla de oro de `src/scope.ts`).
- **`kronos_categorize_case` — coherencia de la terna.** La actividad debe colgar de la subcategoría y esta de la categoría (`activity` → `subcategory` → `category`); si no, `"terna categoría/subcategoría/actividad inconsistente"`.
- **`kronos_categorize_request` — proceso válido.** El `process_category` debe estar **activo** (`active = 1`) y su `category_request` **habilitada para la empresa** de la solicitud (vía `company_category_request`); si no, `"proceso inexistente, inactivo o no habilitado para la empresa"`.

Ambas hacen **UPSERT** sobre su tabla puente (UPDATE; si afecta 0 filas, INSERT) y devuelven la acción (`updated`/`inserted`), las filas afectadas y los nombres resueltos de la nueva categorización.

### 2.3 Escritura — adjuntos y formulario dinámico

| Tool | Parámetros | Qué hace y qué valida |
|---|---|---|
| `kronos_upload_attachment` | `requestId`, `fileName`, `contentBase64`, `label?`, `contentType?`, `kind?` | Sube el archivo a `SAPSEND/TEC/SG/Request-<id>` (o `SAPSEND/TEC/MA/Ticket-<id>`) en OneDrive. Valida alcance de empresa, base64 estricto, máximo 4 MB, MIME válido y nombre saneado para OneDrive. **Nunca sobrescribe** (`conflictBehavior=fail`); el binario no se escribe en la auditoría. |
| `kronos_delete_attachment` | `requestId`, `fileId`, `justification`, `actorUserId` | Elimina un adjunto con las reglas de la app: key con `role: "admin"`, usuario con la doble llave (administrador + permiso “Eliminar adjuntos”), justificación de 10 a 1000 caracteres y `fileId` presente en la carpeta de **esa** solicitud. Rechaza documentos con flujo de firma Orion (se eliminan desde SynerLink). Deja nota en la bitácora y evento `ELIMINADO` en la hoja de vida. |
| `kronos_set_request_fields` | `requestId`, `values[]` (`id_field`, `id_option?`, `value_text?`) | UPSERT en `request_form_value`. Valida alcance, solicitud abierta, que el campo sea del proceso, que la opción sea del campo, sin campos repetidos, y que un campo ya diligenciado solo cambie si es `editable`. Nunca toca campos `orion_signature`. Valida todo antes de escribir, dentro de una transacción. |

**Sanitización:** `kronos_list_users` solo devuelve `id, name, email, isActive, role, phone, identification, createdAt`. Nunca `password`, `emailVerified`, cuentas/tokens ni sesiones.

---

### 2.4 Correo · «Consultar a un agente» (2026-10-16)

Diseño aprobado por Nicolás Rivera (2026-10-16 09:24–09:27): desde un hilo del módulo Correo, la
persona COMPARTE ese hilo con uno de SUS agentes del chat (concesión `email_agent_share`, 24 h,
revocable). El agente recibe en el chat un mensaje con el contexto y el `share_id` (`cs_…`, opaco).
Implementación: `src/tools/correoAgente.ts` (herramientas), `src/correo/concesion.ts` (alcance,
propuestas, auditoría) y `src/correo/graph.ts` (lectura de Graph).

| Tool | Tipo | Qué hace |
|---|---|---|
| `correo_hilo_compartido` | Lectura | Mensajes del hilo (texto saneado, sin historial citado, con topes) y adjuntos con `attachment_id`. |
| `correo_adjunto_compartido` | Lectura | Un adjunto del MISMO hilo (≤ 5 MB): texto, imagen o base64. |
| `correo_proponer_respuesta` | Propuesta | NO envía: deja una acción PENDIENTE y una tarjeta en el chat. |
| `correo_crear_solicitud_desde_hilo` | Propuesta | NO crea: la persona revisa empresa, proceso, solicitante y confirma. |
| `correo_agregar_nota` | Propuesta | NO escribe: nota para la solicitud vinculada, si existe. |

Reglas: el agente sale de la llave (`agentCode` o, si falta, `agent` = `agent.code`); la concesión
debe ser de ESE agente, vigente y sin revocar; la persona activa, con el agente asignado
(subproceso + empresa del agente) y el chat directo intacto. Cualquier falla da el MISMO rechazo y
queda `AGENTE_DENEGADO` en `dbo.email_audit`. El buzón sale de la concesión, nunca del agente;
Graph solo con GET bajo `/users/{buzón de la concesión}`. Solo el clic de la persona en SynerLink
ejecuta (front: `lib/correo/agente.ts`). Lecturas y propuestas quedan en `email_audit`
(`AGENTE_LEER_HILO`, `AGENTE_LEER_ADJUNTO`, `AGENTE_PROPONER`) y en el log del MCP (sin los cuerpos).

Variables: las mismas `CORREO_*` del front (`CORREO_MODO`, `CORREO_INQUILINOS`, `CORREO_<K>_*`).
`serve.mjs` las toma del `.env` del front (carpeta padre) si `mcp/.env` no las trae; ninguna otra
variable del front entra al MCP.

## 3. Configuración de keys y alcance

Las API keys y su alcance se definen **fuera del código** (no se versionan), por variable de entorno JSON `MCP_API_KEYS` o por archivo apuntado con `MCP_API_KEYS_FILE`.

Formato JSON:

```json
[
  { "key": "<token-aleatorio-largo>", "agent": "horus-admin",   "companyIds": "*",    "role": "admin"  },
  { "key": "<otro-token>",            "agent": "bot-tesoreria", "companyIds": [3],    "role": "reader" }
]
```

`companyIds` admite dos formas:

- **`"*"`** (comodín, admin): la key ve **todas las empresas y procesos**; no se aplica filtro de empresa.
- **arreglo no vacío de enteros positivos** (p.ej. `[1, 2]`): lista cerrada de empresas; el filtro es obligatorio y no se puede ampliar.

Reglas validadas al arrancar (`src/config.ts`):

- Cada `key` debe tener al menos 16 caracteres. Genere tokens fuertes: `openssl rand -hex 32`.
- `companyIds` debe ser `"*"` **o** un arreglo **no vacío** de enteros positivos (se rechazan arreglos vacíos, `0`, negativos y decimales).
- `role` es informativo (`"admin"` o `"reader"`).
- No se permiten keys duplicadas.

La comparación de keys es **timing-safe** (`src/auth.ts`, SHA-256 + `timingSafeEqual`), y se recorren todas las keys sin cortocircuito para no filtrar por tiempo cuál existe.

---

## 4. Variables de entorno

| Variable | Default | Descripción |
|---|---|---|
| `MCP_PORT` | `3020` | Puerto HTTP (ruta `/mcp`). |
| `DATABASE_URL` | — | Conexión SQL Server. **Por defecto se reutiliza el usuario de la app Kronos** (`adminSAPSEND`); la separación lectura/escritura la garantiza el código (ver §6). Pendiente: usuario de mínimo privilegio para defensa en profundidad. |
| `MCP_API_KEYS` | — | JSON con las keys y su alcance (inline). |
| `MCP_API_KEYS_FILE` | — | Alternativa: ruta a un `.json` con el mismo formato. |
| `MCP_DEFAULT_PAGE_SIZE` | `50` | Tamaño de página por defecto. |
| `MCP_MAX_PAGE_SIZE` | `200` | Tope máximo de filas por consulta. |
| `MCP_AUDIT_LOG_FILE` | `kronos-mcp-audit.log` | Archivo de auditoría (una línea JSON por llamada). |
| `MCP_IA_ACCESS_DECLARED_AGENTS` | — | Lista de `agent.code` separados por comas. Solo esos agentes pueden usar `kronos_request_ia_access` con `requesterEmail` y sin los ids del mensaje. Vacía, ausente o con un código mal escrito: ninguno. |
| `MICROSOFTCLIENTID` | — | Client ID de la aplicación app-only de Microsoft Graph. |
| `MICROSOFTCLIENTSECRET` | — | Secreto de esa aplicación. No se versiona. |
| `MICROSOFTTENANTID` | — | Tenant de Microsoft Entra ID de la aplicación. |
| `MICROSOFTGRAPHUSERROUTE` | — | Ruta Graph existente de OneDrive (`.../users/<id>/drive/`); el MCP extrae de ella el usuario cuyas reuniones consulta. Puede sustituirse con `MICROSOFTGRAPHUSERID`. |
| `MICROSOFTGRAPHUSERID` | — | Opcional; ID explícito del usuario Graph para reuniones y transcripts. |

Para Teams, la aplicación necesita consentimiento de administrador para los permisos de aplicación `Calendars.Read`, `OnlineMeetings.Read.All` y `OnlineMeetingTranscript.Read.All`. El tenant actual no permite atribución de hablante, por lo que `teams_get_transcript` usa por defecto `Accept: application/vnd.microsoft.graph.transcript+text`; `format=vtt` requiere habilitar speaker attribution.

Copie `.env.example` a `.env` y complete los valores. `.env` está en `.gitignore`.

---

## 5. Cómo correr

### Requisito previo: generar el cliente Prisma

El cliente se genera a `../app/generated/prisma` desde el schema del repo:

```bash
cd mcp
npm install
npx prisma generate --schema ../prisma/schema.prisma
```

### Desarrollo

```bash
cd mcp
cp .env.example .env   # y edite las keys + DATABASE_URL
npm run dev            # tsx watch (recarga en caliente)
```

### Producción (build + PM2)

```bash
cd mcp
npm ci
npm run build
pm2 start ecosystem.config.js   # app "kronos-mcp" en el puerto 3020
```

`mcp/ecosystem.config.js` sigue el mismo patrón del `ecosystem.config.js` del front (reinicio diario por cron, etc.). Las variables sensibles deben venir del entorno o de un `.env` cargado por PM2.

### Probar manualmente

```bash
# Sin Authorization -> 401
curl -i -X POST http://localhost:3020/mcp -H 'Content-Type: application/json' -d '{}'

# Con key válida (initialize MCP)
curl -s -X POST http://localhost:3020/mcp \
  -H "Authorization: Bearer $MI_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"c","version":"1"}}}'
```

---

## 6. Lectura vs. escritura: dos caminos separados (garantizado por código)

**Por defecto, el MCP reutiliza el `DATABASE_URL` del usuario de la app Kronos** (`adminSAPSEND`), que tiene permisos de escritura. La separación entre lectura y escritura **no** depende de los permisos de la base: está **garantizada por código**.

### Camino de LECTURA (11 tools) — candado intacto

1. **Tools de lectura por construcción.** Las de catálogo/usuarios usan `prisma.model.findMany`.
2. **`assertReadOnlySql` (`src/readonly.ts`).** Toda consulta cruda de lectura se ejecuta a través de `queryReadOnly` (`src/db.ts`), que antes de tocar la base valida que la plantilla SQL empiece por `SELECT`/`WITH...SELECT` y **rechaza** cualquier `INSERT`/`UPDATE`/`DELETE`/`MERGE`/`DROP`/`ALTER`/`TRUNCATE`/`CREATE`/`GRANT`/`REVOKE`/`EXEC`/`EXECUTE`/`BACKUP`/`RESTORE` (también si vienen ocultas tras comentarios o como sentencias encadenadas). Los valores siguen viajando **parametrizados**.

> Las 2 tools de escritura **no debilitan** este candado: `assertReadOnlySql` y `queryReadOnly` **no se tocaron**. Una prueba (`test/write.test.ts`) confirma que `queryReadOnly` sigue rechazando `UPDATE`/`INSERT`.

### Camino de ESCRITURA (2 tools) — ruta dedicada y estrecha

Las tools de categorización **no** pasan por `queryReadOnly`. Usan `executeWrite` (`src/write.ts`), una función **separada** que:

- corre toda la unidad de trabajo (validaciones + escritura) dentro de **una transacción** (`prisma.$transaction`) sobre el **mismo** `PrismaClient` (no abre otra conexión ni cambia de usuario);
- ejecuta los `SELECT` de validación con `tx.$queryRaw` y los `UPDATE`/`INSERT` con `tx.$executeRaw`, **siempre parametrizados** con `Prisma.sql` (nunca concatenando valores);
- si una validación lanza, hace **rollback** automático y no persiste nada.

Es el **único** punto del servidor donde se permite `$executeRaw`, y solo lo invocan estas dos tools.

### Nota de seguridad (pendiente)

> Hoy el MCP usa el usuario `adminSAPSEND` (el mismo de la app), que tiene permisos de escritura amplios. La barrera real contra escrituras indebidas es la **lógica del MCP** (camino de escritura acotado a categorización + candado de lectura). **Pendiente:** crear un usuario de base de datos de **mínimo privilegio** (solo `SELECT` global + `UPDATE`/`INSERT` restringido a las tablas puente `category_case` y `process_category_request_general` y a la columna `requests_general.id_process_category`) y apuntar el MCP a ese usuario, como defensa en profundidad a nivel de base.

### Recomendación OPCIONAL (defensa en profundidad)

Para una capa adicional a nivel de base de datos, puede crear un usuario SQL de solo lectura y apuntar el MCP a ese usuario en vez del de la app:

```sql
-- En la base Kronos_db
CREATE LOGIN mcp_readonly WITH PASSWORD = '<fuerte>';
CREATE USER  mcp_readonly FOR LOGIN mcp_readonly;
ALTER ROLE   db_datareader ADD MEMBER mcp_readonly;   -- solo SELECT
-- NO otorgar db_datawriter, db_owner, ni EXECUTE sobre procedimientos de escritura.
```

```
DATABASE_URL="sqlserver://SERVIDOR:1433;database=Kronos_db;user=mcp_readonly;password=<fuerte>;encrypt=true;trustServerCertificate=true"
```

Esto es **opcional**: la garantía principal es el código. El usuario de solo lectura sería una tercera capa de defensa.

---

## 7. Auditoría

Cada llamada se registra (agente, rol, empresas del alcance, tool, parámetros, timestamp, resultado/filas) en el archivo `MCP_AUDIT_LOG_FILE`, una línea JSON por evento (`src/audit.ts`). Las API keys **nunca** se registran en claro; los parámetros con pinta de secreto se redactan.

> El modelo `UserAuditLog` del repo exige `user_id` (FK a `user`), por lo que no encaja para agentes de IA que no son usuarios humanos. Por eso la auditoría del MCP va a archivo.

---

## 8. Pruebas

```bash
cd mcp
npm test
```

Cubre (vitest, Prisma mockeado — no requiere DB real):

- **Auth:** petición sin `Authorization` → 401; key inválida → 401; header malformado → 401; key válida no da 401; una key `"*"` resuelve a alcance admin (`allCompanies=true`).
- **Alcance (lista):** `effectiveCompanyIds` nunca amplía el alcance; una key `[1]` que pide `companyId: 2` produce filtro `1 = 0` (ninguna fila) y nunca emite la empresa 2; el filtro de empresa va siempre en el SQL.
- **Alcance admin (`"*"`):** `effectiveCompanyFilter` no aplica filtro (ve todas las empresas); una key `"*"` ve registros de múltiples empresas; con un `companyId` del cliente acota por conveniencia sin fallar.
- **Candado de lectura:** la superficie expone exactamente 13 tools (las únicas de escritura son las 2 de categorización); todo el SQL crudo de lectura empieza por `SELECT`; `assertReadOnlySql` acepta `SELECT`/`WITH...SELECT` y rechaza `INSERT`/`UPDATE`/`DELETE`/`DROP`/`EXEC` y variantes con comentarios, espacios y mayúsculas/minúsculas; `queryReadOnly` sigue lanzando ante una mutación **pese a** las nuevas tools de escritura.
- **Escritura/categorización (`test/write.test.ts`):** camino feliz (UPDATE y UPSERT/INSERT) de `kronos_categorize_case` y `kronos_categorize_request`; rechazo de caso/solicitud fuera de alcance, terna incoherente y proceso inactivo/no habilitado; el filtro de empresa va en el SELECT de validación; la escritura NO pasa por la vía de lectura; admin `"*"` puede categorizar sin filtro de empresa.
- **Sanitización:** `kronos_list_users` nunca devuelve `password`/tokens.
- **Inyección:** un texto malicioso viaja como **valor parametrizado** (no como SQL crudo) y el filtro de empresa permanece intacto; `companyId` no numérico es rechazado por el esquema.
- **Config:** validación de keys (longitud, duplicados, `companyIds` lista/`"*"`, rechazo de arreglos vacíos y valores inválidos, presencia).


---

## Llaves restringidas de agentes y `kronos_request_ia_access` (2026-10-09)

**Lista blanca por key.** Cada entrada de `MCP_API_KEYS` admite dos campos opcionales:

```json
{ "key": "<secreto>", "agent": "galileo", "companyIds": [3], "role": "agent",
  "allowedTools": ["kronos_request_ia_access"], "agentCode": "galileo" }
```

- `allowedTools`: si existe, el servidor **solo registra** esas herramientas para la key (no aparecen las demás en `tools/list`) y además rechaza con **403** cualquier `tools/call` HTTP fuera de la lista (también en lotes JSON-RPC), con auditoría `denied`. Un nombre desconocido impide arrancar el servidor.
- `agentCode`: `agent.code` del agente que presenta la key; obligatorio si la lista incluye `kronos_request_ia_access`.
- Las keys **sin** estos campos (horus, nancy, test-local) siguen exactamente igual.
- **Orden de despliegue:** primero el código, después las keys nuevas. Un servidor anterior ignora `allowedTools` y daría a la key acceso completo.

**`kronos_request_ia_access`** `{conversation_id?, message_id?, requesterEmail?, sistema, para_que, datos, solo_lectura?, companyId?}` radica una "Solicitud de conectores para agentes IA" a nombre de la persona:

- **Persona verificada:** con `conversation_id` y `message_id`, la persona es el autor de ese mensaje (misma comprobación que los tableros: `resolverTurnoProyectos`). Un `requesterEmail` distinto se rechaza. Si la comprobación falla, no se usa el correo.
- **Persona declarada (excepción):** solo los agentes de `MCP_IA_ACCESS_DECLARED_AGENTS` pueden omitir los dos ids y enviar `requesterEmail`. Sirve para los canales cuyos mensajes no están en SynerLink y para los hilos de proyecto, que esa comprobación no acepta. Sin la variable, todos los agentes deben enviar los ids.
- **Respuestas en modo declarado:** `elegir_empresa` no trae la lista, `duplicada` no trae el número, y hay un solo rechazo para una persona inexistente, inactiva, repetida o sin el agente asignado.
- La auditoría guarda `requesterIdentity`: `verified` o `declared`. La descripción de la solicitud lleva la línea `Identidad: verificada` o `Identidad: declarada por el agente, sin verificar`.

1. La persona debe existir, estar activa y tener asignado el agente de la key (subproceso del agente en `subprocess_user_company`, en empresas de `agent_company` y del alcance de la key). GSS sigue las mismas reglas que las demás empresas (desde 2026-12-30).
2. 0 empresas → rechazo. 1 → esa. Varias → responde `elegir_empresa` (con la lista si la persona está verificada); solo se acepta un `companyId` permitido para ella.
3. Proceso: el activo llamado `Solicitud de conectores para agentes IA` (configurable con `MCP_IA_ACCESS_PROCESS_NAME`) habilitado para la empresa. Se resuelve por nombre porque los ids cambian entre pruebas y producción.
4. Sin duplicados: si la persona tiene una abierta del mismo sistema, devuelve `duplicada` (con su número si la persona está verificada). Tope: 3 por persona, por día y por agente (marca `[agente:<code>]` en la descripción). Candado `sp_getapplock` por persona.
5. Crea la solicitud, la vincula al proceso y crea las tareas **igual que la app** (`src/workflow.ts`, réplica de `lib/requests-general/createGeneralRequest.js`: solo activas, condiciones por opción, solo la primera secuencial, autorizaciones sin responsable con NULL) y las notificaciones de campana.

`kronos_create_request` usa ahora la misma lógica de tareas (antes creaba todas las tareas del flujo de una vez).

El script `sql/proceso-conectores-ia.template.sql` crea el proceso por empresa, también para GSS (copia de 249 con otro autorizador), idempotente, con verificación de `DB_NAME()` y validación de conteos antes de confirmar. La vuelta atrás es `sql/ia-access-process-rollback.template.sql`.


## Administración de usuarios por agente: `kronos_usuarios_consultar` y `kronos_usuarios_crear` (2026-10-22)

Solicitud #6283 / tarea #7541. Solo se registran para las llaves que traen el bloque `usuarios`
(además de `allowedTools` y `agentCode`, que son obligatorios con ese bloque). Las llaves históricas
sin lista blanca (horus, nancy) **no** las ven.

```json
{ "key": "<secreto>", "agent": "ia-mechita", "agentCode": "mechita", "role": "agent", "companyIds": [8],
  "allowedTools": ["kronos_usuarios_consultar", "kronos_usuarios_crear"],
  "usuarios": {
    "solicitantes": ["nicolas.rojas@gsslatam.com"],
    "companyIds": [8],
    "departmentIds": [],
    "subprocessIds": [13],
    "dominios": ["gsslatam.com"],
    "maxPorHora": 3, "maxPorDia": 10, "exigirEntra": true } }
```

- **Consultar** (solo lectura, por `queryReadOnly`): nombre, correo, activo, rol, empresas (solo las de
  `usuarios.companyIds`; las demás se cuentan), departamentos y agentes del chat. Nunca contraseña,
  tokens, teléfono, identificación ni NIT. Incluye cuentas sin ninguna empresa (a medio crear).
- **Crear** (escritura acotada, una transacción): solo rol `user`; solicitante en `usuarios.solicitantes`
  y activo; correo válido, de un dominio permitido, inexistente y (con `exigirEntra`) habilitado y con
  licencia en Entra (`GET /users/{correo}`, requiere `User.Read.All` en la app de Graph del servidor);
  empresa, departamentos y subprocesos solo de la lista blanca. **Nunca** se asignan, aunque estén en la
  lista: `/process/administration/*` (Usuarios, 12), `/process/chat/*` (módulo Chat, agentes, auditoría de
  agentes, Personas), permisos de agentes en Proyectos, administración de flujos ni ningún subproceso de
  un agente. Tope por hora y por día contado en `user_audit_log` (`performed_by` =
  `agente:<code> (kronos-mcp) a pedido de <correo>`). Contraseña inicial aleatoria única (bcryptjs costo 12,
  igual que `POST /api/users`), devuelta una sola vez y nunca auditada.
- **Orden de despliegue:** primero el código y después la llave. Un servidor anterior no conoce estas
  herramientas y, con ellas en `allowedTools`, **no arranca**.

## Agent-initiated message: `chat_enviar_mensaje_usuario` (2026-11-24)

Approved by Nicolás Rivera (SynerLink conv 1, msgs 38807–38809). Lets an agent post a message **as itself**
in a person's direct chat with that agent (e.g. Paco telling Mauricio Duque he now has SAP).

- **Off by default.** Registered only for a FILE key (`MCP_API_KEYS`) that lists it in `allowedTools` and has
  `agentCode`. Keys without `allowedTools` never get it; database keys (Permisos API) never get it for now.
- Params: `destinatario` (email or user id), `texto` (Markdown, max 4000), `motivo` (5–300, audit).
- Checks: active recipient with the agent's permission subprocess in a company of `agent_company` inside the
  key scope, plus the chat module (`/process/chat`); limits per agent (`MCP_AGENT_MESSAGE_DAILY_LIMIT`, default 20)
  and per agent+recipient (`MCP_AGENT_MESSAGE_RECIPIENT_DAILY_LIMIT`, default 5), rolling 24 h, serialized
  with `sp_getapplock`.
- Writes (one transaction): reuses the open direct conversation or creates it like the app; the `agent` message
  (unread); `chat_agent_initiated_message` (audit: key, recipient, reason, message id).
- Push: `POST <CHAT_MCP_APP_URL>/api/chat/agent/initiated-notify` with header `x-chat-mcp-secret:
  <CHAT_MCP_NOTIFY_SECRET>` (≥ 32 chars; `serve.mjs` also reads `CHAT_MCP_*` from the front `.env`). The app
  reuses `notifyAgentReply()`. Without config the message is still delivered (`notificacion_push: sin_configurar`).
- Context: when the person replies, the agent inbox prepends the agent-initiated message(s) to the reply body
  (`lib/chat/agent-initiated.ts`), so no bridge needs changes.
- DDL: `prisma/manual/2026-11-24-chat-mensaje-iniciado-agente-{PRUEBAS,PROD,reversa}.sql`.

## Requester-scoped reads (2026-12-16)

Source: `src/requesterScope.ts`. Off by default; enabled per agent key.

- **Mode per key**: `company` (default, current behavior), `requester` (reads on behalf of the author of the chat message: `conversation_id` + `message_id`, verified like `dashboard_*`), `system` (explicit maintenance key, keeps the company scope).
  - File keys: field `readScope` in `MCP_API_KEYS`.
  - Database keys: table `dbo.agent_read_scope` by agent code (reloaded every 60 s, no restart).
  - `MCP_READ_SCOPE_DEFAULT` sets the default; `MCP_REQUESTER_SCOPE_ENABLED=false` turns everything back to `company`.
- **Covered tools**: `kronos_list_requests`, `kronos_get_request`, `kronos_list_request_notes`, `kronos_list_request_tasks`, `kronos_list_attachments`, `kronos_get_attachment`, `kronos_get_request_fields`, `kronos_list_tickets`, `kronos_get_ticket`, `kronos_search`, `kronos_list_users` (no ID numbers or phones). Project tools already read on behalf of the turn person.
- **Effective access** = key companies ∩ agent role scope (`dbo.agent_read_scope_process`; without rows, sensitive processes are excluded: pharmacovigilance, `dbo.sensitive_process_category`, payroll/HR/health name patterns) ∩ what the person sees in SynerLink (requester, task assignee, process/category manager, viewer/preparer, "Solicitudes Generales" board by company, pharmacovigilance subprocess; cases: technician roster or own/assigned cases; restricted flows: documents only for participants, never links).
- Rejections are in Spanish and audited as `denied` with `onBehalfOf` (user id only).
- SQL: `prisma/manual/2026-12-16-agent-read-scope-{TEST,PROD,rollback}.sql`.

## Project administration: `proyecto_actualizar` and `proyecto_miembros` (2026-12-17)

Approved by Nicolás Rivera (SynerLink conv 1, msgs 56670–56711). An agent changes a SynerLink project on
behalf of the person who writes to it, from its chat or from a thread of that project. Code:
`src/proyectos/admin.ts` (rules, identity, SQL) and `src/tools/projectAdmin.ts` (tools, keys).

- **`proyecto_actualizar`**: start date, planned end, real end, status, manual progress (`null` = computed),
  priority, description. Health is computed, never set.
- **`proyecto_miembros`**: `add` (editor or reader), `remove`, `change_role`. The owner role is never assigned.
- **Who**: the author of the message (`conversation_id` + `message_id`). Main chat: same proof as the project
  reads. Thread: a `project` conversation of the same project, of this agent or delivered to it. The thread
  bridge adds `conversation_id` and `message_id` to each turn (`puente-hilos/src/turn-reference.mjs`).
- **What**: exactly what the person can do in the project screen. Dates, status, progress and priority: the
  owner, or a SynerLink administrator who is a member. Description, adding members and roles: the owner.
  Removing: the owner removes anyone but the owner; anyone else only removes themself. Always: member,
  "Proyectos" module, project not archived, and this agent designated in the project (or the person is the
  agent's owner). Reopening respects the cap of 30 open projects per owner.
- **Confirmation**: without `confirm` the tool only previews (before → after, `confirmation_text`,
  `approval_card`). The agent shows the ApprovalCard; the button replies `CONFIRMAR CAMBIO PROYECTO #<id> <code>`.
  The apply call (`confirm: true`) passes the `message_id` of that reply. The server checks that it is the
  person's, at most 30 minutes old (`MCP_PROJECT_ADMIN_CONFIRM_MINUTES`), the exact text, and not used before.
  The code hashes the project, the request, the person, the agent and the current values: a concurrent edit
  or other parameters invalidate it.
- **Audit**: `chat_project_event` (append-only), entity `propuesta`, action `admin_aplicar` or `admin_denegar`,
  `via = 'mcp'`, `id_user` = the person, `id_agent` = the agent, `changes` = `{ field: [before, after] }`.
  The confirmation message id in the detail (`(mensaje #<id>)`) makes it single-use.

| Variable | Default | Effect |
|---|---|---|
| `MCP_PROJECT_ADMIN_TOOLS_DEFAULT` | `on` | Central switch of the default grant. `off`: only keys that list the codes get them. |
| `MCP_PROJECT_ADMIN_PROGRESS_DIRECT` | `off` | `on`: a change of ONLY the progress applies without confirmation (still audited). |
| `MCP_PROJECT_ADMIN_CONFIRM_MINUTES` | `30` | Validity of the confirmation message (5 to 120). |

**Keys** (`withDefaultProjectAdminTools` in `src/auth.ts`): every key with an `agentCode` gets
`proyecto_actualizar` and `proyecto_miembros`. The permission to apply (`proyecto_aplicar_cambios`, not a tool)
comes only when the client may write: file keys, and database clients in write mode that are not narrow
writers (same rule as the default `dashboard_save`). A key without it previews only. Catalog rows:
`prisma/manual/2026-12-17-project-admin-permissions-{TEST,PROD,rollback}.sql`.

## Own profile image (`agent_profile_image`, 2026-12-30)

An agent changes **its own** profile image when a person asks for it in the message being served.

| Argument | Meaning |
|---|---|
| `conversation_id`, `message_id` | The message being served. The app reads who wrote it. |
| `action` | `photo` (an image of this conversation), `figure` (a drawn head), `remove_photo`. |
| `file_name` | `photo`: exact name, for an image the agent generated or one of an earlier message. Without it, only the image of the message being served, or one the agent sent after it. |
| `figure` | `figure`: id of the head (`src/agentImageFigures.ts`). |

- **Rule**: only an administrator, the agent's owner or the person it is assigned to. The MCP decides nothing:
  it calls `POST /api/chat/agent/profile-image` in the app, which applies `findManagedAgent`.
- **Message**: the last one for this agent in that conversation, at most 75 minutes old (the longest turn is 60). A second
  message of the same person does not matter; one of anyone else does, and the person must ask again. Each message
  authorises one change. Messages that the app inserts do not authorise a change; a late voice
  transcript is one of them, so the person must ask again. In projects and groups the author must
  still be a member.
- **Images generated in a project**: the bridge publishes the files after the turn, so the image is available on the
  next message of the person, by `file_name`.
- **Limits**: 2 photos at a time per app process and 10 attempts in 10 minutes per agent.
- **Requires** `CHAT_MCP_APP_URL` and `CHAT_MCP_NOTIFY_SECRET` in the MCP, and the same secret in the app (the
  push of `chat_enviar_mensaje_usuario` already uses them). Without them the tool says that it is not configured.
- **Keys** (`withDefaultAgentImageTool` in `src/auth.ts`): every key with an `agentCode`, read-only ones too. A key
  without it never gets the tool, not even an unrestricted one. It
  adds this one tool and no other write. `MCP_AGENT_IMAGE_TOOL_DEFAULT=off` removes the default; then only file
  keys that list it get it (it has no row in `api_permission`).
- **Audit**: `user_audit_log` in the app (`AGENT_IMAGE_UPDATE`, in the same transaction as the change, and
  `AGENT_IMAGE_REFUSED`) and the JSONL log of the MCP, without file names.
