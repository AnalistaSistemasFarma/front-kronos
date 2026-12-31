'use client';

import { useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import OrgChart from './OrgChart';
import TalkRecords, { type RecordTab } from './TalkRecords';
import css from './talks.module.css';

type Tab = 'org' | RecordTab;
const TABS: ReadonlyArray<[Tab, string]> = [['org', 'Organigrama'], ['permissions', 'Permisos'], ['exchanges', 'Conversaciones']];

/** With wide letters the tabs do not fit in the line and it moves sideways: the selected one is always in view. */
function reveal(tab: HTMLButtonElement | null) {
  const line = tab?.parentElement;
  if (!tab || !line) return;
  const [a, b] = [tab.getBoundingClientRect(), line.getBoundingClientRect()];
  if (a.right > b.right) line.scrollLeft += a.right - b.right;
  else if (a.left < b.left) line.scrollLeft -= b.left - a.left;
}

/**
 * Who can ask whom and what they asked. It takes no chrome from the page, so it also fits as a tab of another screen.
 * The chart stays mounted behind the other tabs: it can hold changes that nobody saved yet.
 */
export default function TalksView() {
  const [tab, setTab] = useState<Tab>('org');
  const [changed, setChanged] = useState(0);
  const tabs = (
    <div className={css.tabs} role='tablist' aria-label='Conversaciones entre agentes'>
      {TABS.map(([value, label], i) => (
        <UnstyledButton
          key={value} ref={tab === value ? reveal : undefined} role='tab' id={`talks-tab-${value}`} aria-selected={tab === value} aria-controls='talks-panel' tabIndex={tab === value ? 0 : -1} data-testid={`talks-tab-${value}`} onClick={() => setTab(value)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = TABS[(i + step + TABS.length) % TABS.length][0];
            setTab(next);
            requestAnimationFrame(() => document.getElementById(`talks-tab-${next}`)?.focus());
          }}
        >
          {label}
        </UnstyledButton>
      ))}
    </div>
  );
  return (
    <>
      <OrgChart visible={tab === 'org'} tabs={tab === 'org' ? tabs : null} onSaved={() => setChanged((n) => n + 1)} />
      <TalkRecords tab={tab === 'org' ? null : tab} tabs={tabs} onTab={setTab} changed={changed} />
    </>
  );
}
