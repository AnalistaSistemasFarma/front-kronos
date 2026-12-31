import type { ReactNode } from 'react';
import css from './agentApp.module.css';

export default function Step({ number, icon, hint, children }: { number: number; icon: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <li className={css.step}>
      <span className={css.stepNumber} aria-hidden>
        {number}
      </span>
      <span className={css.stepText}>
        {children}
        {hint && <span className={css.stepHint}>{hint}</span>}
      </span>
      <span className={css.stepIcon} aria-hidden>
        {icon}
      </span>
    </li>
  );
}
