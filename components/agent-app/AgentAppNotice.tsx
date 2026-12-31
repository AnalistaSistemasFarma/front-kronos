import type { ReactNode } from 'react';
import { brandText } from '../../lib/brand/config';
import css from './agentApp.module.css';

/** Short page with one way out: the main app. */
export default function AgentAppNotice({ title, children, homeHref = '/process/chat' }: { title: string; children: ReactNode; homeHref?: string }) {
  return (
    <main className={`${css.page} ${css.notice}`}>
      <h1 className={css.title}>{title}</h1>
      <p className={css.text}>{children}</p>
      {/* Full page load: it leaves the agent app. */}
      <a className={css.primary} href={homeHref}>
        {brandText('Ir a SynerLink')}
      </a>
    </main>
  );
}
