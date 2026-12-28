'use client';

/**
 * Static tabs of «Nexo GSS · Qué es y estado» (2026-11-27): overview, routes, manual and load balancing.
 * Text only: they do not call the API. The content lives in ./content.ts.
 */
import type { ReactNode } from 'react';
import { Alert } from '@mantine/core';
import {
  IconAlertTriangle,
  IconApi,
  IconApps,
  IconArrowRight,
  IconBuilding,
  IconClock,
  IconDatabase,
  IconEyeCheck,
  IconKey,
  IconLock,
  IconPencilOff,
  IconUser,
} from '@tabler/icons-react';
import { KpiTile, PanelCard, PanelSection, ToneChip, panelStyles as ps } from '@/components/ui/panel/Panel';
import {
  BALANCE_FACTS,
  COMPANIES,
  CONSUMERS,
  ENTITY_GROUPS,
  ERRORS,
  EXAMPLE_REQUEST,
  EXAMPLE_RESPONSE,
  FLOW,
  INSTALL_STEPS,
  KEY_FACTS,
  OPERATIONS,
  PARAMS,
  PROMISES,
  REQUIREMENTS,
  ROUTES,
  STAGES,
  TESTS,
  TUNNEL_WARNING,
} from './content';
import s from './apiSapInfo.module.css';
import { brandName } from '../../lib/brand/config';

const FLOW_ICON: Record<(typeof FLOW)[number]['key'], ReactNode> = {
  user: <IconUser size={18} />,
  app: <IconApps size={18} />,
  api: <IconApi size={18} />,
  sap: <IconDatabase size={18} />,
};

const PROMISE_ICON: Record<(typeof PROMISES)[number]['key'], ReactNode> = {
  own: <IconEyeCheck size={18} />,
  read: <IconPencilOff size={18} />,
  token: <IconKey size={18} />,
};

const FACT_ICON = [<IconDatabase key='e' size={16} />, <IconBuilding key='c' size={16} />, <IconClock key='t' size={16} />, <IconLock key='w' size={16} />];

/* ------------------------------- Presentación ------------------------------ */

export function OverviewTab() {
  return (
    <>
      <PanelSection title='Qué es'>
        <PanelCard>
          <p className={s.lead} style={{ marginTop: 0 }}>
            Nexo GSS es el puente entre las aplicaciones de GSS y SAP. El portal de terceros, {brandName()}, los agentes y México no
            entran directamente a SAP: le piden los datos a Nexo. Nexo revisa quién pregunta, le muestra solo lo que le toca y
            solo deja leer.
          </p>
          <div className={s.flow} style={{ marginTop: 18 }} aria-label='Recorrido de una consulta'>
            {FLOW.map((step, i) => (
              <div key={step.key} className={`${s.flowStep} ${step.key === 'api' ? s.flowStepApi : ''}`}>
                <div className={s.flowIcon} aria-hidden>
                  {FLOW_ICON[step.key]}
                </div>
                <div className={s.flowTitle}>{step.title}</div>
                <div className={s.flowSub}>{step.sub}</div>
                {i < FLOW.length - 1 && (
                  <span className={s.flowArrow} aria-hidden>
                    <IconArrowRight size={16} />
                  </span>
                )}
              </div>
            ))}
          </div>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Tres reglas que no cambian'>
        <div className={ps.stack}>
          {PROMISES.map((p) => (
            <PanelCard key={p.key}>
              <div className={s.promise}>
                <div className={s.promiseIcon} aria-hidden>
                  {PROMISE_ICON[p.key]}
                </div>
                <div>
                  <div className={s.promiseTitle}>{p.title}</div>
                  <p className={s.promiseText}>{p.detail}</p>
                </div>
              </div>
            </PanelCard>
          ))}
        </div>
      </PanelSection>

      <PanelSection title='En números'>
        <div className={ps.grid4}>
          {KEY_FACTS.map((f, i) => (
            <KpiTile key={f.label} icon={FACT_ICON[i]} label={f.label} value={f.value} unit={'unit' in f ? f.unit : undefined} foot={f.foot} />
          ))}
        </div>
      </PanelSection>

      <PanelSection title='Quién la usa' hint='Cada aplicación tiene su llave y su permiso (scope)'>
        <div className={ps.list}>
          {CONSUMERS.map((c) => (
            <div key={c.name} className={ps.listRow}>
              <div style={{ minWidth: 0 }}>
                <div className={ps.rowTitle}>{c.name}</div>
                <div className={ps.rowSub}>{c.detail}</div>
              </div>
              <span className={`${ps.pill} ${s.mono}`}>{c.scope}</span>
            </div>
          ))}
        </div>
      </PanelSection>

      <PanelSection title='Empresas' hint='Cada empresa es una base distinta en SAP. La empresa sale del token.'>
        <div className={ps.pills}>
          {COMPANIES.map((c) => (
            <span key={c} className={ps.pill}>
              {c}
            </span>
          ))}
        </div>
      </PanelSection>
    </>
  );
}

/* ---------------------------------- Rutas ---------------------------------- */

export function RoutesTab() {
  return (
    <>
      <PanelSection title='Rutas' hint='Las mismas del Service Layer de SAP: /b1s/v1/…'>
        <PanelCard description='Quien ya sabe consultar el Service Layer ya sabe consultar Nexo. Solo cambia la seguridad.'>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Ruta</th>
                <th>Token</th>
                <th>Qué devuelve</th>
              </tr>
            </thead>
            <tbody>
              {ROUTES.map((r) => (
                <tr key={r.path}>
                  <td className={s.mono}>
                    <span className={s.method}>{r.method}</span>
                    {r.path}
                  </td>
                  <td>{r.token}</td>
                  <td>{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Parámetros' hint='Otro parámetro, o uno repetido → 400'>
        <PanelCard>
          <table className={s.table}>
            <tbody>
              {PARAMS.map((p) => (
                <tr key={p.name}>
                  <td className={s.mono} style={{ width: 130 }}>
                    {p.name}
                  </td>
                  <td>{p.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Ejemplo'>
        <div className={ps.grid2}>
          <PanelCard title='Consulta'>
            <pre className={s.code}>{EXAMPLE_REQUEST}</pre>
          </PanelCard>
          <PanelCard title='Respuesta' description='Mismo formato del Service Layer, solo con los campos permitidos.'>
            <pre className={s.code}>{EXAMPLE_RESPONSE}</pre>
          </PanelCard>
        </div>
      </PanelSection>

      <PanelSection title='Entidades' hint='Catálogo cerrado: otra entidad → 404'>
        <div className={s.entityGrid}>
          {ENTITY_GROUPS.map((g) => (
            <PanelCard key={g.title} title={g.title} description={g.note}>
              <div className={ps.list}>
                {g.items.map((e) => (
                  <div key={e.name} className={ps.listRow}>
                    <div style={{ minWidth: 0 }}>
                      <div className={ps.rowTitle}>{e.label}</div>
                      <div className={`${ps.rowSub} ${s.mono}`}>{e.name}</div>
                      {e.note ? <div className={ps.rowSub}>{e.note}</div> : null}
                    </div>
                  </div>
                ))}
              </div>
            </PanelCard>
          ))}
        </div>
      </PanelSection>

      <PanelSection title='Errores' hint='Formato del Service Layer, en español. Sin detalles técnicos.'>
        <PanelCard>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Código</th>
                <th>Cuándo</th>
                <th>Mensaje</th>
              </tr>
            </thead>
            <tbody>
              {ERRORS.map((e) => (
                <tr key={e.code}>
                  <td className={s.mono}>{e.code}</td>
                  <td>{e.when}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PanelCard>
      </PanelSection>
    </>
  );
}

/* ---------------------------------- Manual --------------------------------- */

export function ManualTab() {
  return (
    <>
      <PanelSection title='Antes de empezar' hint='Si algo falta, no instale'>
        <PanelCard>
          <ol className={s.steps}>
            {REQUIREMENTS.map((r) => (
              <li key={r} className={s.step}>
                <div className={s.stepTitle} style={{ fontWeight: 500 }}>
                  {r}
                </div>
              </li>
            ))}
          </ol>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Instalar' hint='Unos 15 minutos · PowerShell como administrador'>
        <PanelCard>
          <ol className={s.steps}>
            {INSTALL_STEPS.map((step) => (
              <li key={step.title} className={s.step}>
                <div style={{ minWidth: 0 }}>
                  <div className={s.stepTitle}>{step.title}</div>
                  {'code' in step && step.code ? <pre className={s.code}>{step.code}</pre> : null}
                  {'detail' in step && step.detail ? <p className={s.stepText}>{step.detail}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Prueba automática' hint='probar-api.ps1 · no usa token y no consulta datos de SAP'>
        <Alert color='red' variant='light' radius='md' icon={<IconAlertTriangle size={16} />} mb='md'>
          Si la prueba 6 o la prueba 7 falla, detenga el servicio con Stop-Service nexo-gss. Después avise a Desarrollo.
        </Alert>
        <PanelCard>
          <table className={s.table}>
            <thead>
              <tr>
                <th>#</th>
                <th>Prueba</th>
                <th>Si falla</th>
              </tr>
            </thead>
            <tbody>
              {TESTS.map((t) => (
                <tr key={t.n}>
                  <td className={s.mono}>{t.n}</td>
                  <td>{t.name}</td>
                  <td>{'critical' in t && t.critical ? <ToneChip tone='critical' label={t.fix} /> : t.fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PanelCard>
      </PanelSection>

      <PanelSection title='Operación diaria'>
        <div className={ps.grid2}>
          {OPERATIONS.map((o) => (
            <PanelCard key={o.task} title={o.task}>
              <pre className={s.code}>{o.code}</pre>
            </PanelCard>
          ))}
        </div>
      </PanelSection>
    </>
  );
}

/* --------------------------------- Balanceo -------------------------------- */

export function BalanceTab() {
  return (
    <>
      <PanelSection title='Plan de despliegue'>
        <div className={ps.list}>
          {STAGES.map((st) => (
            <div key={st.key} className={ps.listRow}>
              <div style={{ minWidth: 0 }}>
                <div className={ps.rowTitle}>{st.title}</div>
                <div className={ps.rowSub}>{st.detail}</div>
              </div>
              <ToneChip tone={st.tone} label={st.chip} />
            </div>
          ))}
        </div>
      </PanelSection>

      <PanelSection title='Cómo se reparte la carga' hint='Lo que aplica a Nexo GSS'>
        <div className={ps.grid2}>
          {BALANCE_FACTS.map((f) => (
            <PanelCard key={f.title} title={f.title}>
              <p className={s.promiseText} style={{ marginTop: 0 }}>
                {f.detail}
              </p>
            </PanelCard>
          ))}
        </div>
      </PanelSection>

      <Alert color='yellow' variant='light' radius='md' icon={<IconAlertTriangle size={16} />} title='Túneles de prueba'>
        {TUNNEL_WARNING}
      </Alert>
    </>
  );
}
