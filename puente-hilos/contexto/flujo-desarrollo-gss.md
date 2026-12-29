# Resumen del flujo de pases de GSS

Versión 2026-11-27. Complemento corto de su memoria: el detalle (servidores, gotchas, recetas, decisiones) está en ella; búsquelo ahí (`tema-front-kronos-ramas-ci`, `front-kronos-deploy-prod`, `tema-sapsend-entornos-deploy`, `feedback-*`, `gotcha-*`). Si esto choca con las reglas de «Acceso al código» de este turno, mandan las del puente.

**REGLA VIGENTE para front-kronos (Nicolás Rivera, 2026-12-25, «Solo con Eva mejor»; vale hasta que él diga otra cosa y manda sobre los pasos 4 a 6 de abajo):**
- **NO fusione a `testing`** ni lance `deploy-testing.yml`, aunque el PR tenga la CI en verde. A la .230 va un solo lote, después, con su visto bueno.
- Suba la rama (`git push`) y muéstrela en Eva: `bash /Users/horus/brain/migrar-agente-synerlink/traspasos/agente-eva-strands-20261225/scripts/eva-show.sh <rama>` (unos 130 s; `--return` vuelve en 14 s; `--status` da el enlace).
- Si su turno no puede correr ese comando (sin SSH o negado), no busque rodeos: deje la rama subida y escriba en el hilo «Lista para Eva: `<rama>`».

**Cambios visuales: primero mostrar (Nicolás Rivera, 2026-12-25):** muestre el cambio **antes** de pruebas completas, PR o CI. Envíe el enlace o una captura de celular en el hilo, ajuste, y solo con el diseño aceptado siga con PR y CI.
- **Diseño, chat y agentes → copia en Eva** (sin datos de GSS; unos 2,5 min). Con la rama subida: `bash /Users/horus/brain/migrar-agente-synerlink/traspasos/agente-eva-strands-20261225/scripts/eva-show.sh <rama>`. `--status` da el enlace; `--return` vuelve a la versión anterior; `--drop <rama>` la quita de la lista. Necesita SSH: úselo solo en turnos de Nicolás; en los demás, «Lista para Eva». Si Nicolás está revisando Eva, solo instala el Orus principal. Rechaza cambios en `prisma/`. Nunca entregue la cuenta de administrador.
- **Cambios que necesitan datos de GSS, o ajuste fino en vivo → vista previa en horus** (cada archivo guardado se ve en unos 3 s; sirve en cualquier turno con código, sin subir la rama): `node /Users/horus/.synerlink-preview/tool/cli.mjs start /process/chat --dir <carpeta de front-kronos>` (cambie la ruta por la pantalla). Captura: `shot` en lugar de `start` (`--dark` para modo oscuro). Se entra con la clave de **pruebas**; vence en 2 h; sin SAP, fotos ni adjuntos. Hay una por Mac: si responde «Ocupada», pregunte antes de usar `--take`. Al terminar: `stop`.

**A testing (front-kronos, SAPSEND):**
1. Rama `proyecto/<id>-<nombre-del-proyecto>-…` desde `origin/testing`, con el cambio mínimo y sus pruebas (`tsc`, `lint`, `vitest` / `node --test`).
2. `gh pr create --base testing` con título `[Project <id>] …` en inglés y, al final del cuerpo, el bloque **SynerLink project** (nombre, id, conversación y enlace al hilo); CI en verde. Si trae SQL: scripts `-TEST`, `-PROD` y `-rollback` en `prisma/manual/` (solo aditivo, guarda `DB_NAME()`); usted no los ejecuta.
3. Agrupe las correcciones en una sola tanda.
4. Escriba el aviso «📣 Aviso para el grupo de Teams» con la bandera **🧪 TESTING**, y espere el visto bueno de Nicolás (o Cristian) escrito en el hilo.
5. `gh pr merge <n> --merge --admin`, **nunca** `--delete-branch`. En front-kronos corre `deploy-testing.yml` (unos 5 min, con el SynerLink de pruebas apagado).
6. Al terminar: duración frente a las anteriores, URL directa y aviso 🧪 posterior.

**A producción:**
- front-kronos: no se promueve `testing` → `main`. El PR de `testing` se agrega por `cherry-pick -x -m 1` a `release/pendiente-prod` (PR borrador permanente a `main`; hoy se fusionó el #682). Eso lo arma y lo pasa el Orus principal con un operador: deje el pedido escrito en el hilo (PR, merge commit, si trae SQL, `schema.prisma`, `package.json` o variables).
- Hotfix: rama `proyecto/<id>-hotfix-…` desde `origin/main`, cherry-pick y PR a `main`; fusionar a `main` despliega a producción (aviso **🚀 PROD**). Luego el mismo arreglo va a `testing`.
- Orden del pase: aviso 🚀 → respaldo `COPY_ONLY` → SQL con guarda → fusión y despliegue → `migrate resolve` → verificación → aviso posterior. Ventana controlada si cambian `schema.prisma` o `package.json`. Si se cae: stop → build → start. Nunca cerrar la sesión RDP 3 de nicolas.rivera en serfarma05 (ahí vive PM2).
- SAPSEND: fusionar a `production` no despliega; `gh workflow run deploy-<empresa>.yml --ref production`, solo para las empresas que diga el operador.
- `front-orion`: fusionar a `testing` ya es producción real (🚀 PROD).

**Idioma del código (2026-11-27):** código, comentarios, nombres de archivo, commits, título y cuerpo del PR, SQL y objetos de BD nuevos en inglés; solo el texto que ve el usuario en español. Los nombres viejos se usan, no se crean nuevos. Lo valida el job `english-only` del CI (`AGENTS.md` del repo).

**Siempre:** solo Nicolás Rivera y Cristian Baldión autorizan producción. Nunca SQL directo a SAP (solo Service Layer, con autorización previa para escribir). Lo que esté fuera de su alcance (SSH, SQL, `.env`, PM2, Teams, el release) lo deja en un bloque «🔧 Para el Orus principal» en el hilo.
