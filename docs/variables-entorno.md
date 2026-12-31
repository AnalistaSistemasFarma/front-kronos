# Variables de entorno por módulo (solo nombres)

Este documento lista los **nombres** de las variables de entorno que exigen algunos módulos de SynerLink (front-kronos). Los valores son secretos o dependen del entorno, así que **nunca** se suben al repositorio: viven en el `.env` de cada servidor.

Se creó el 2026-10-08, después de que la restauración de serfarma05 al respaldo del 2026-09-07 borrara estas variables del `.env` de producción sin que nadie lo notara.

## Firma Orion

- `ORION_API_BASE_URL`: URL base de la API de Orion.
- `ORION_EMBED_ORIGIN`: origen permitido para el embebido de Orion.
- `ORION_TENANT_MAP`: mapa JSON de id de empresa de SynerLink a tenant de Orion.
- `ORION_INTEGRATION_API_KEY`
- `ORION_DEFAULT_CREATED_BY_EMAIL`

Si faltan, la integración queda apagada (`enabled=false`).

## Portal TH: Formación en SharePoint

- `PORTAL_TH_SP_TENANT_ID`
- `PORTAL_TH_SP_CLIENT_ID`
- `PORTAL_TH_SP_CLIENT_SECRET`
- `PORTAL_TH_SP_SITE_ID`
- `PORTAL_TH_SP_FOLDER`
- `PORTAL_TH_SP_TRAINING_FOLDER` (opcional): carpeta de la ventana CAPACITACIONES del portal. Por defecto `FORMACION/CAPACITACIONES`, la misma en pruebas y producción.

## Balances

- `BALANCES_SQL_SERVER`
- `BALANCES_SQL_DB`
- `BALANCES_SQL_USER`
- `BALANCES_SQL_PASS`

## Inventario de agentes

- `AGENT_INVENTORY_COLLECTOR_KEY`: llave del recolector, de al menos 32 caracteres.

## Chat: Proyectos (hilos de agente), F1 piloto

- `CHAT_PROJECTS_AGENTS`: JSON `{"<code del agente>": ["perfil", …]}` con los agentes que tienen proyectos y los perfiles de conectores que se pueden escoger (catálogo en `lib/chat/projects-rules.ts`). Desde el módulo «Proyectos» (2026-10-18) dice qué agentes se pueden **designar** en un proyecto y con qué perfiles; el acceso al módulo lo da el permiso `/process/proyectos` (Administración → Usuarios). Sin la variable, o con un JSON inválido, ningún agente se puede designar ni atiende proyectos (el puente recibe 404). **Desde el 2026-10-20 es el valor por defecto:** la pantalla Procesos → Proyectos → Configuración (`/process/proyectos/configuracion`, tabla `chat_project_agent_config`) decide por empresa qué agentes trabajan en proyectos y con qué perfiles. Una empresa sin configurar sigue con esta variable; al guardar su primer cambio, lo que dice la variable para los agentes de esa empresa se copia a la tabla y desde entonces manda la tabla. Los perfiles nuevos se siguen agregando primero en el catálogo y en el puente.
- `PROYECTOS_OPERADORES_PASES` (opcional, 2026-10-20): JSON `[{"email":"…","name":"…"}]` con quiénes pueden autorizar pases en «Permisos de los agentes» de Proyectos. Sin la variable, o inválida, son los operadores autorizados de producción: Nicolás Rivera y Cristian Baldión. Solo se cambia cuando Nicolás lo indique.
- `CHAT_AGENT_API_KEYS` (ya existía): ahora admite `"scope": "projects"` por llave. Esa llave es la del **puente de hilos** (`puente-hilos/`) y solo ve conversaciones de proyecto; las llaves sin `scope` (o con `"channel"`) son las de los bots vivos y **no** ven proyectos.

El puente de hilos tiene sus propias variables (`HILOS_*`), que viven en el `.env` del puente y no en el de la aplicación: ver `puente-hilos/README.md`.

## Chat: reacciones, GIF y stickers (2026-10-20)

- `CHAT_GIPHY_API_KEY`: llave de una app de GIPHY (API, no SDK) creada en https://developers.giphy.com → *Create an App* → *API*. Solo la usa el servidor (`lib/chat/gif.ts`): el navegador nunca la ve. **Sin la variable, los GIF quedan apagados** (no aparece la pestaña y `/api/chat/gifs/*` responde 404); las reacciones y los stickers funcionan igual. La llave de prueba (*beta*) tiene un cupo bajo por hora; para producción hay que pedir la llave de producción en el mismo panel (GIPHY revisa la app y pide la atribución «Powered by GIPHY», que ya está en el selector).
- `CHAT_GIF_RATING`: `g` (por defecto) o `pg`. Cualquier otro valor cae a `g`. Se aplica al buscar y otra vez al enviar.
- `NEXTAUTH_SECRET` (ya existía): de él se deriva la llave que firma las URL del proxy de GIF (`/api/chat/gifs/proxy`). Sin él, los GIF también quedan apagados.

Las reacciones y los stickers no necesitan variables, pero sí el SQL `prisma/manual/2026-10-20-chat-reacciones-stickers-{PRUEBAS,PROD}.sql`. Sin ese SQL el chat funciona igual y estas funciones responden «aún no están habilitadas».

## Conversaciones entre agentes (2026-12-30)

Todo está apagado si falta `AGENT_TALKS` o `AGENT_TALKS_PROTECTED`. Requiere el SQL `prisma/manual/2026-12-30-agent-talks-TEST.sql`.

- `AGENT_TALKS`: `on` enciende la función.
- `AGENT_TALKS_PROTECTED`: códigos de los agentes que nadie puede consultar, separados por comas. `none` indica que no hay ninguno.
- `AGENT_TALKS_DEFAULT`: `open` abre por defecto todas las parejas de agentes que no tienen un permiso guardado, para todos los temas y empresas. El límite diario de esas parejas es de 1.000 preguntas; con la regla cerrada, un permiso nuevo empieza con 20. Un límite guardado en un permiso sigue mandando, también si es 20. Un bloqueo, un permiso con temas elegidos y un permiso vencido siguen limitando. Sin la variable, o con otro valor, solo conversan las parejas con permiso (`closed`). «Volver a Abierto por defecto» y quitar un bloqueo guardan un permiso con todos los temas y sin fecha. Con `open` equivale a no tener permiso. Si después se cambia a `closed`, esa pareja sigue abierta, salvo en los temas que necesitan permiso propio: revise esos permisos antes del cambio.
- `AGENT_COMPANIES`: empresas de esta instalación para los permisos de los agentes y para validar la empresa de una pregunta. Son códigos separados por comas, en mayúsculas, de 2 a 20 caracteres: letras, números y guion bajo, con una letra al inicio. El guion bajo representa un espacio del nombre en la tabla de empresas. Un código con otra forma se ignora sin aviso. Sin la variable, o sin ningún código válido, se usa la lista de `lib/agent-access/function-catalog.json`. El servidor MCP (`mcp/`) necesita el mismo valor.
- El servidor MCP (`mcp/`) necesita los mismos valores de `AGENT_TALKS`, `AGENT_TALKS_PROTECTED`, `AGENT_TALKS_PEOPLE` y `AGENT_TALKS_DEFAULT` para que un agente lea proyectos al responder una pregunta de otro agente. Sin ellos, rechaza esa lectura.
- `AGENT_TALKS_EDITORS`: ids de los administradores que cambian la jerarquía, las líneas y los permisos. Máximo dos. Sin la variable, o con más de dos, nadie los cambia. Los demás administradores solo los ven.
- `AGENT_TALKS_PEOPLE`: ids de los usuarios que pueden usar la función. Sin la variable, nadie.
- `AGENT_TALKS_TEXT_READERS`: ids de los administradores que leen los textos en la auditoría. Máximo dos. Sin la variable, o con más de dos, nadie.
- `AGENT_TALKS_TEXT_DAYS` (90) y `AGENT_TALKS_TIMEOUT_SECONDS` (180): retención de los textos y plazo para responder. Máximos: 90 días y 240 segundos.
- `AGENT_TALKS_GENERAL_PER_MESSAGE` (10): preguntas por mensaje de una persona cuando la línea permite todos los temas. Entre 3 y 20. Con temas elegidos el límite es 3. Los límites diarios se conservan.
- `AGENT_TALKS_REPORTS`: agentes que reciben reportes y quién puede reportarles, por id de usuario. Formato `codigo:id1,id2;otro:id3`. Para abrir una sola dirección, use `origen>destino:id1`. Sin la variable, ninguno.
- `AGENT_TALKS_REPORT_READERS`: operadores que reciben el aviso en el chat de cada agente, con el mismo formato `codigo:id1,id2`. Es obligatoria para que alguien reciba y lea los reportes: sin una entrada para el agente o con una entrada mal escrita, nadie. El máximo es dos personas en total, contando todas las entradas. Con más de dos, nadie recibe reportes de ningún agente.
- `AGENT_TALKS_REPORT_PUSH`: `all` envía una notificación al celular por cada aviso. Sin la variable, solo por los urgentes. El texto de la notificación es fijo.
- `AGENT_TALKS_ANSWERED_NOTICE`: `on` avisa al operador, en una línea agrupada, cuando su agente respondió una pregunta ya autorizada. Sin la variable, apagado.
- `AGENT_TALKS_REPORTS_PER_DAY` (10), `AGENT_TALKS_REPORT_LENGTH` (2000) y `AGENT_TALKS_REPORT_HOUR` (17): reportes por persona y día, caracteres por reporte y hora de Bogotá del resumen diario. Un reporte urgente se avisa de inmediato.

El aviso de reportes en el chat requiere el SQL `prisma/manual/2026-12-30-agent-report-notices-TEST.sql`. Ejecute el SQL antes de subir el código. Sin esas tablas, los reportes se avisan como antes. Al instalar, cada reporte de los últimos 3 días que conserve su texto se avisa una vez más a cada operador, en grupos de hasta 20, aunque el agente ya lo hubiera avisado. El primer reporte se avisa de inmediato y los siguientes se agrupan cada 2 minutos. El mensaje del chat guarda solo una referencia; el texto vive en la tabla de reportes y se borra con ella.

El organigrama requiere el SQL `prisma/manual/2026-12-31-agent-org-chart-TEST.sql`. Ejecute el SQL antes de subir el código. Desde esa versión solo una línea entre dos agentes permite preguntar: la fila para todos los agentes ya no abre nada, solo bloquea, y la variable `AGENT_TALKS_GENERAL` ya no se lee. El límite diario es de cada línea, no de cada agente. Para volver atrás, suba primero el código anterior y después ejecute `prisma/manual/2026-12-31-agent-org-chart-rollback.sql`. Ese script no devuelve el permiso general y cierra las líneas con todos los temas. Su encabezado explica cómo dar el permiso general otra vez a mano.

El planificador borra cada hora los textos vencidos, también con la función apagada.

## App de un agente en el celular (2026-12-31)

- `AGENT_APP_BASE_URL` (opcional): segunda dirección de la instalación, solo para instalar la app de un agente en Android. Debe ser otro nombre de host que empiece por `apps.` o `apps-`, con `https` y sin ruta. Otro puerto del mismo host no sirve: Android no tiene en cuenta el puerto. El proxy la envía a este mismo servidor y conserva el encabezado `Host` original. Si falta o no es válida, Android no muestra el botón de instalar. El iPhone no la necesita.

## Otros

- `FARMADOSIS_COMPANY_ID`
- `NEXT_PUBLIC_PUSH_ENABLED`: se incrusta en el build, así que un cambio exige `npm run build`.

## Cómo comprobarlo

Antes y después de cada restauración o pase a producción, compare el `.env` del servidor contra esta lista **por nombre**, sin imprimir los valores.
