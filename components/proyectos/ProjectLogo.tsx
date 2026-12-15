'use client';

import type { CSSProperties } from 'react';
import { projectLogoUrl } from '../../lib/proyectos/logo-rules';
import { suggestProjectIcon } from './logoLibrary';

/**
 * Project logo (2026-12-03): the uploaded or library logo when there is one; otherwise an automatic
 * icon chosen from the project name and description (suggestProjectIcon), drawn in the current text
 * color so it follows the neutral glass of each screen. The parent sets size, shape and colors.
 */
export default function ProjectLogo({
  idProject,
  name,
  description,
  logoVersion,
  iconSize = 20,
  className,
  initialsClassName,
  style,
}: {
  idProject: number;
  name: string;
  description?: string | null;
  logoVersion?: string | null;
  iconSize?: number;
  className?: string;
  /** Class of the automatic-icon wrapper (kept name: it used to hold the initials). */
  initialsClassName?: string;
  style?: CSSProperties;
}) {
  if (logoVersion) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- private image served by our API, already 256 px
      <img
        src={projectLogoUrl(idProject, logoVersion)}
        alt=''
        aria-hidden
        loading='lazy'
        decoding='async'
        draggable={false}
        className={className}
        style={{ objectFit: 'contain', ...style }}
      />
    );
  }
  const { Icon } = suggestProjectIcon(idProject, name, description);
  return (
    <span className={initialsClassName} aria-hidden style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={iconSize} stroke={1.8} />
    </span>
  );
}
