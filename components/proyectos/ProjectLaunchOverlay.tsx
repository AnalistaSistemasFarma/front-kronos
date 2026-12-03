'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Loader } from '@mantine/core';
import ProjectLogo from './ProjectLogo';
import s from './projectsBubble.module.css';

/**
 * «Opening the app» animation (2026-12-03) when a project is opened from the header bubble: a
 * glass circle grows from the clicked project until it covers the screen, with the project logo
 * and name, and fades out once the project page has its data (PROJECT_READY_EVENT).
 */
export type ProjectLaunch = {
  idProject: number;
  name: string;
  description: string | null;
  logoVersion: string | null;
  /** Center of the clicked bubble item, in viewport pixels. */
  x: number;
  y: number;
  leaving?: boolean;
};

export default function ProjectLaunchOverlay({ launch }: { launch: ProjectLaunch | null }) {
  const [expanded, setExpanded] = useState(false);
  const launchId = launch?.idProject ?? null;

  useEffect(() => {
    setExpanded(false);
    if (launchId === null) return;
    // Two frames: the circle is painted small first, then grows (CSS transition).
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setExpanded(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [launchId]);

  if (!launch || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.launch}
      data-expanded={expanded ? 'true' : 'false'}
      data-leaving={launch.leaving ? 'true' : 'false'}
      style={{ '--launch-x': `${launch.x}px`, '--launch-y': `${launch.y}px` } as CSSProperties}
      role='status'
      aria-live='polite'
    >
      <div className={s.launchContent}>
        <span className={`${s.launchLogo} ${s.glowRing}`}>
          <ProjectLogo
            idProject={launch.idProject}
            name={launch.name}
            description={launch.description}
            logoVersion={launch.logoVersion}
            iconSize={34}
            className={s.launchLogoImg}
          />
        </span>
        <div className={s.launchTitle}>{launch.name}</div>
        <div className={s.launchSub}>
          <Loader size={12} />
          Abriendo proyecto…
        </div>
      </div>
    </div>,
    document.body
  );
}
