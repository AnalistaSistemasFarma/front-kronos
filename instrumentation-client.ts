import type * as SentryModule from '@sentry/nextjs';
import { sentryBaseOptions } from './lib/sentry';

// Sentry solo se carga en producción. La condición va escrita en línea para que el
// compilador la resuelva y en `next dev` ni siquiera empaquete @sentry/nextjs.
const Sentry: typeof SentryModule | null =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  process.env.NODE_ENV === 'production' ? require('@sentry/nextjs') : null;

// Light browser setup (2026-12-05, performance plan T4). A CPU profile of the chat showed
// Sentry's own instrumentation inside the slowest tasks: every fetch was wrapped (and built
// an Error for its stack), every loaded resource became a span, and every timer, animation
// frame and event listener went through a wrapper. Errors, page loads, navigations and
// interaction timing (INP) are still reported; only that per-call work is turned off.
const BROWSER_INTEGRATIONS_REPLACED = ['BrowserTracing', 'Breadcrumbs', 'BrowserApiErrors'];

if (Sentry) {
  const sentry = Sentry;
  sentry.init({
    ...sentryBaseOptions,
    integrations: <T extends { name: string }>(defaults: T[]) => [
      ...sentryBaseOptions
        .integrations(defaults)
        .filter((integration) => !BROWSER_INTEGRATIONS_REPLACED.includes(integration.name)),
      sentry.browserTracingIntegration({
        traceFetch: false,
        traceXHR: false,
        enableLongTask: false,
        enableLongAnimationFrame: false,
        ignoreResourceSpans: ['resource.script', 'resource.css', 'resource.link', 'resource.img', 'resource.other'],
      }),
      sentry.breadcrumbsIntegration({ fetch: false, xhr: false }),
      sentry.browserApiErrorsIntegration({
        setTimeout: false,
        setInterval: false,
        requestAnimationFrame: false,
        eventTarget: false,
        XMLHttpRequest: false,
      }),
    ],
  });
}

export const onRouterTransitionStart: typeof SentryModule.captureRouterTransitionStart = (...args) =>
  Sentry?.captureRouterTransitionStart(...args);
