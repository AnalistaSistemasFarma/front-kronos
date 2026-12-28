'use client';

import { IconArrowBackUp, IconCheck, IconProgress, IconX } from '@tabler/icons-react';
import type { RowMark } from '../../../lib/requests-general/phoneList';
import css from './requestsPhone.module.css';

const RADIUS = 21;
const LENGTH = 2 * Math.PI * RADIUS;

/** Round mark of a request: steps done, or how it ended. */
export default function StepMark({ mark }: { mark: RowMark }) {
  const steps = mark.kind === 'steps' ? mark : null;
  return (
    <span className={css.mark} data-kind={mark.kind} role={steps ? 'img' : undefined} aria-label={steps ? `${steps.done} de ${steps.total} pasos listos` : undefined} aria-hidden={steps ? undefined : true}>
      <svg className={css.ring} viewBox='0 0 48 48' aria-hidden>
        <circle className={css.track} cx='24' cy='24' r={RADIUS} fill='none' strokeWidth='3' />
        {steps && steps.done > 0 && (
          <circle className={css.arc} cx='24' cy='24' r={RADIUS} fill='none' strokeWidth='3' strokeLinecap='round' strokeDasharray={`${(LENGTH * steps.done) / steps.total} ${LENGTH}`} />
        )}
      </svg>
      {steps && (
        <span>
          {steps.done}/{steps.total}
        </span>
      )}
      {mark.kind === 'returned' && <IconArrowBackUp size={22} />}
      {mark.kind === 'done' && <IconCheck size={22} />}
      {mark.kind === 'cancelled' && <IconX size={22} />}
      {mark.kind === 'unknown' && <IconProgress size={22} />}
    </span>
  );
}
