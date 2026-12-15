'use client';

import { apiGet, type Resultado } from './api'; // english-check-ignore: legacy type from ./api
import type { ProyectoDetalleDto } from '../../lib/proyectos/tipos';

/**
 * Project detail prefetch (2026-12-03): the header quick-access bubble starts GET
 * /api/proyectos/<id> when the pointer rests on a project, so the project page can use that
 * response on its FIRST load instead of starting the request after the click. Only the first load
 * consumes it (later reloads after an action always fetch fresh data), and it expires quickly.
 */

type DetailResult = Resultado<{ project: ProyectoDetalleDto }>;

const TTL_MS = 20_000;
const pending = new Map<number, { at: number; promise: Promise<DetailResult> }>();

const DEFAULT_ERROR = 'No se pudo cargar el proyecto.';

export function fetchProjectDetail(idProject: number): Promise<DetailResult> {
  return apiGet<{ project: ProyectoDetalleDto }>(`/api/proyectos/${idProject}`, DEFAULT_ERROR);
}

/** Starts (once per TTL) the detail request for a project the person is about to open. */
export function prefetchProjectDetail(idProject: number): void {
  const now = Date.now();
  const current = pending.get(idProject);
  if (current && now - current.at < TTL_MS) return;
  pending.set(idProject, { at: now, promise: fetchProjectDetail(idProject) });
}

/** The prefetched response if it is fresh (used once), otherwise null. */
export function takePrefetchedProjectDetail(idProject: number): Promise<DetailResult> | null {
  const current = pending.get(idProject);
  pending.delete(idProject);
  if (!current || Date.now() - current.at >= TTL_MS) return null;
  return current.promise;
}

/** Fired by the project page once its data is on screen; the launch animation fades out then. */
export const PROJECT_READY_EVENT = 'kronos:project-ready';

export function notifyProjectReady(idProject: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PROJECT_READY_EVENT, { detail: { idProject } }));
}
