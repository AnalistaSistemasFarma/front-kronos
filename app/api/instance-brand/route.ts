import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { NextRequest } from 'next/server';
import { brandEtag, brandImage } from '../../../lib/brand/assets';
import { brandColor } from '../../../lib/brand/colors';
import { DEFAULT_BRAND_NAME, instanceBrand } from '../../../lib/brand/config';
import { BRAND_IMAGE_PATHS, BRAND_TEXT_PATHS } from '../../../lib/brand/paths';
import manifest from '../../manifest';

/**
 * api-auth-audit: public logo, icons and app manifest of the installation; the login page needs them.
 *
 * middleware.ts and next.config.ts bring the public paths of the logo here (lib/brand/paths.ts).
 * `asset` only selects an entry of a fixed list: it is never used as a path.
 */
export const dynamic = 'force-dynamic';

const REVALIDATE = 'public, max-age=0, must-revalidate';

function respond(req: NextRequest, body: Buffer | string, contentType: string, etag: string): Response {
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': REVALIDATE,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    ...(contentType === 'image/svg+xml'
      ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }
      : {}),
  };
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(typeof body === 'string' ? body : new Uint8Array(body), { headers });
}

/** Standard file of an allowed path, for a folder that could not be read. */
async function standardFile(asset: string): Promise<Buffer> {
  // `asset` is a key of the fixed lists of lib/brand/paths.ts.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  return readFile(asset === '/favicon.ico' ? path.join(process.cwd(), 'app', 'favicon.ico') : path.join(process.cwd(), 'public', asset));
}

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript; charset=UTF-8',
  '.html': 'text/html; charset=UTF-8',
};

export async function GET(req: NextRequest): Promise<Response> {
  // With a rule of next.config the route sees the address that the browser asked for.
  const asset = req.nextUrl.searchParams.get('asset') ?? req.nextUrl.pathname;
  const imageKey = Object.hasOwn(BRAND_IMAGE_PATHS, asset) ? BRAND_IMAGE_PATHS[asset] : null;
  if (!imageKey && !BRAND_TEXT_PATHS.has(asset)) return new Response('Not found', { status: 404 });

  try {
    if (asset === '/manifest.webmanifest') {
      const body = JSON.stringify(manifest());
      return respond(req, body, 'application/manifest+json', brandEtag(body));
    }
    const image = imageKey ? brandImage(imageKey) : null;
    if (image) return respond(req, image.body, image.contentType, image.etag);

    const file = await standardFile(asset);
    const type = TYPES[path.extname(asset)];
    const brand = instanceBrand();
    if (imageKey || !brand) return respond(req, file, type, brandEtag(file));
    // The name only has safe characters (lib/brand/config.ts), so it fits in HTML and in a JS string.
    const text = file
      .toString('utf8')
      .replaceAll(DEFAULT_BRAND_NAME, brand.name)
      .replace(/#0078d4/gi, brandColor('#0078d4'));
    return respond(req, text, type, brandEtag(text));
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
