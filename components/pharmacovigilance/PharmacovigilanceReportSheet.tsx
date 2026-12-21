'use client';

import type { ReactNode } from 'react';
import {
  IconCalendarEvent,
  IconFirstAidKit,
  IconFlag,
  IconHistory,
  IconMapPin,
  IconNotes,
  IconPill,
  IconUser,
  IconUserCircle,
} from '@tabler/icons-react';
import { ToneChip, panelStyles as ps } from '../ui/panel/Panel';
import { groupBySection, isSeriousAnswer, summarize, type FormValue, type SectionKey } from '../../lib/pharmacovigilance/fields';
import type { VigilanceProgram } from '../../lib/pharmacovigilance/constants';

/**
 * Adverse event report inside the solicitud (2026-12-17): key facts on top and the answers
 * grouped by section as label/value tables, instead of the generic field grid.
 * Unanswered fields are left out.
 */

const SECTION_ICON: Record<SectionKey, ReactNode> = {
  origin: <IconMapPin size={16} />,
  patient: <IconUser size={16} />,
  event: <IconFirstAidKit size={16} />,
  drug: <IconPill size={16} />,
  history: <IconHistory size={16} />,
  reporter: <IconUserCircle size={16} />,
  other: <IconNotes size={16} />,
};

/** Long answers (descriptions, histories) go under their label, full width. */
const LONG_VALUE = 70;

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className={ps.sheetStat} style={{ minWidth: 0 }}>
      <div className={ps.sheetStatLabel} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {icon}
        {label}
      </div>
      <div style={{ marginTop: 4, fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{children}</div>
    </div>
  );
}

export default function PharmacovigilanceReportSheet({ values, program = 'pharmacovigilance' }: { values: FormValue[]; program?: VigilanceProgram }) {
  const summary = summarize(values);
  const sections = groupBySection(values, program);
  const answered = sections.reduce((acc, s) => acc + s.fields.length, 0);
  const seriousTone = summary.seriousness === null ? 'idle' : summary.serious ? 'critical' : 'ok';

  return (
    <div className={ps.root} style={{ background: 'transparent' }}>
      <div className={ps.sheetStats} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', marginBottom: 20 }}>
        <Fact icon={<IconPill size={14} />} label='Medicamento'>
          {summary.drug ?? '—'}
        </Fact>
        <Fact icon={<IconNotes size={14} />} label='Lote'>
          {summary.batch ?? '—'}
        </Fact>
        <Fact icon={<IconCalendarEvent size={14} />} label='Fecha del evento'>
          {summary.eventDate ?? '—'}
        </Fact>
        <Fact icon={<IconMapPin size={14} />} label='País'>
          {summary.country ?? '—'}
        </Fact>
        <Fact icon={<IconFlag size={14} />} label='¿Evento serio? (reportante)'>
          <ToneChip tone={seriousTone} label={summary.seriousness ?? 'Sin respuesta'} />
        </Fact>
      </div>

      {sections.length === 0 ? (
        <div className={ps.empty}>El reporte no trae respuestas.</div>
      ) : (
        <div className={ps.grid2}>
          {sections.map((s) => (
            <section key={s.key} style={{ minWidth: 0 }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontSize: 15, fontWeight: 700 }}>
                <span style={{ color: 'var(--pn-info)', display: 'inline-flex' }} aria-hidden>
                  {SECTION_ICON[s.key]}
                </span>
                {s.title}
                <span className={ps.pill} style={{ padding: '1px 8px', marginLeft: 'auto' }}>
                  {s.fields.length}
                </span>
              </h4>
              <dl className={ps.list} style={{ margin: 0 }}>
                {s.fields.map((f, i) => {
                  const long = f.value.length > LONG_VALUE || f.value.includes('\n');
                  const isSerious = s.key === 'event' && /serio/i.test(f.label);
                  return (
                    <div
                      key={`${f.label}-${i}`}
                      className={ps.listRow}
                      style={
                        long
                          ? { display: 'block' }
                          : { display: 'grid', gridTemplateColumns: 'minmax(0, 0.9fr) minmax(0, 1.1fr)', gap: 12, alignItems: 'baseline' }
                      }
                    >
                      <dt style={{ fontSize: 13, color: 'var(--pn-muted)', fontWeight: 500, overflowWrap: 'anywhere' }}>{f.label}</dt>
                      <dd
                        style={{
                          margin: long ? '4px 0 0' : 0,
                          fontSize: 14,
                          fontWeight: 600,
                          textAlign: long ? 'left' : 'right',
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {isSerious ? <ToneChip tone={isSeriousAnswer(f.value) ? 'critical' : 'ok'} label={f.value} /> : f.value}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>
      )}

      <p className={ps.cardHint} style={{ margin: '14px 0 0' }}>
        {answered} respuesta{answered === 1 ? '' : 's'} del formulario web. Los campos sin responder no se muestran.
      </p>
    </div>
  );
}
