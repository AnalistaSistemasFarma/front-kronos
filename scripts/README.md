# Scripts de `front-kronos`

Utilidades de mantenimiento, seeds y control de calidad.

## Cableados en `package.json`

| npm | Script | Uso |
|-----|--------|-----|
| `npm run dev` | `dev.mjs` | Dev server |
| `npm run verify:deploy` | `verify-deployment-changes.cjs` | Checklist pre-despliegue |
| `npm run test:orion` / `check:orion` | `test-orion-integration.mjs` | Smoke Orion ↔ Kronos |
| `npm run seed:orion` | `seed-orion-workflow.mjs` | Campo/workflow `orion_signature` |
| `npm run check:login` | `check-login.mjs` | Diagnóstico login |
| `npm run test:db` | `test-db-connection.cjs` | Probar conexión SQL |
| `npm run reset:password` | `reset-password.mjs` | Reset clave (solo pruebas) |
| `npm run seed:dashboard-solicitudes` | `seed-dashboard-solicitante-solicitado.cjs` | Subprocesos dashboard |

## Orion / permisos (manual)

```bash
node scripts/seed-firma-manage-subprocess.cjs
node scripts/seed-firma-manage-subprocess.cjs --email=usuario@empresa.com --also-sign
```

E2E local: `powershell -ExecutionPolicy Bypass -File scripts/run-orion-e2e.ps1`

Help desk URLs: `node scripts/sync-help-desk-subprocess-urls.cjs`

## `prod-gate-check.mjs` — GO / NO-GO a producción

```bash
npx prisma generate
cp .github/dbconfig.ci.stub.js dbconfig.js
npm ci && cd mcp && npm ci && cd ..
git fetch origin main:refs/remotes/origin/main
node scripts/prod-gate-check.mjs
```

Flags: `--base <rama>`, `--skip-build`, `--covered-by-ci` (lo usa el PR a `main`: no repite tsc ni las pruebas del front y del MCP, que ya ejecutan los checks obligatorios; a mano corre todo). Veredicto en exit code `0` = GO / GO-CONDICIONADO.

## Página "SynerLink se está actualizando" (IIS de prod)

`iis-setup-maintenance.ps1` instala la configuración en IIS. `maintenance-on.ps1` y `maintenance-off.ps1` activan y quitan la página durante las ventanas. Detalle en [`deploy/iis/README.md`](../deploy/iis/README.md).
