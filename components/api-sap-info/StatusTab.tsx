'use client';

/**
 * «Estado» tab (2026-11-27): which Nexo GSS server answers, how long it takes, where it reads from and
 * whether it requires a token. Display only: nothing in the API is changed from here.
 */
import { IconActivity, IconApi, IconDatabase, IconServer2, IconShieldCheck } from '@tabler/icons-react';
import {
  PanelCard,
  PanelSection,
  Sparkline,
  StatusHero,
  ToneChip,
  panelStyles as ps,
  type HeroItem,
  type StatusTone,
} from '@/components/ui/panel/Panel';
import { SOURCE_LABEL, isProtected, type ServerProbe, type Verdict } from '@/lib/api-sap-status/servers';
import s from './apiSapInfo.module.css';
import { brandName, brandText } from '../../lib/brand/config';

export type StatusSnapshot = {
  sampledAt: string;
  verdict: Verdict;
  servers: Array<ServerProbe & { history: Array<number | null> }>;
};

function guardText(p: ServerProbe): { text: string; tone: StatusTone } {
  const prot = isProtected(p.guardStatus);
  if (prot == null) return { text: 'Sin probar', tone: 'idle' };
  if (!prot) return { text: `Abierto: respondió ${p.guardStatus}`, tone: 'critical' };
  return { text: p.guardStatus === 403 ? 'Sí, solo IP permitidas' : 'Sí, rechaza sin permiso', tone: 'ok' };
}

export function StatusTab({ snap }: { snap: StatusSnapshot | null }) {
  const verdict = snap?.verdict;
  const items: HeroItem[] = (verdict?.findings ?? []).map((f) => ({
    id: f.id,
    title: f.title,
    detail: f.detail,
    tone: f.tone,
    icon: <IconServer2 size={18} />,
  }));

  return (
    <>
      <StatusHero
        tone={verdict?.tone ?? 'idle'}
        kicker={verdict?.kicker ?? 'Cargando'}
        headline={verdict?.headline ?? 'Revisando los servidores de Nexo GSS…'}
        sub={verdict?.sub}
        items={items}
      />

      <PanelSection
        title='Servidores'
        hint={brandText('SynerLink los revisa cada 15 s: pregunta si están vivos y prueba que rechacen una consulta sin permiso (la prueba no trae datos).')}
      >
        {snap && snap.servers.length === 0 ? (
          <div className={ps.card}>
            <p className={s.lead} style={{ marginTop: 0 }}>
              Configure SAP_API_URL y, si quiere vigilar varios, SAP_API_SERVERS en el .env de {brandName()}.
            </p>
          </div>
        ) : null}
        <div className={s.entityGrid}>
          {(snap?.servers ?? []).map((p) => {
            const guard = guardText(p);
            return (
              <PanelCard key={p.id}>
                <div className={s.serverHead}>
                  <div style={{ minWidth: 0 }}>
                    <div className={s.flowTitle} style={{ fontSize: 16 }}>
                      {p.label}
                    </div>
                    <div className={s.serverHost}>{p.host}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {p.inUse ? <ToneChip tone='info' label={brandText('Conectado a SynerLink')} /> : null}
                    <ToneChip tone={p.ok ? 'ok' : p.inUse ? 'critical' : 'warning'} label={p.ok ? 'Responde' : 'No responde'} />
                  </div>
                </div>

                <div className={s.facts}>
                  <div className={s.fact}>
                    <div className={s.factLabel}>
                      <IconActivity size={12} /> Tiempo de respuesta
                    </div>
                    <div className={s.factValue}>{p.latencyMs != null ? `${Math.round(p.latencyMs)} ms` : '—'}</div>
                  </div>
                  <div className={s.fact}>
                    <div className={s.factLabel}>
                      <IconDatabase size={12} /> De dónde lee
                    </div>
                    <div className={s.factValue}>{p.source ? SOURCE_LABEL[p.source] : p.ok ? 'No se informa (por seguridad)' : '—'}</div>
                  </div>
                  <div className={s.fact}>
                    <div className={s.factLabel}>
                      <IconShieldCheck size={12} /> Protegido
                    </div>
                    <div className={s.factValue}>
                      <ToneChip tone={guard.tone} label={guard.text} />
                    </div>
                  </div>
                  <div className={s.fact}>
                    <div className={s.factLabel}>
                      <IconApi size={12} /> Último error
                    </div>
                    <div className={s.factValue}>{p.error ?? 'Ninguno'}</div>
                  </div>
                </div>

                <div style={{ marginTop: 12 }}>
                  <div className={s.factLabel}>Tiempo de respuesta en las últimas revisiones (más bajo es mejor)</div>
                  <Sparkline values={p.history} label={`Tiempo de respuesta de ${p.label}`} />
                </div>
              </PanelCard>
            );
          })}
        </div>
      </PanelSection>
    </>
  );
}
