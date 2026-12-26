import 'server-only';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type BrandImageKey, loadedBrand } from './config';

/**
 * Images of the installation brand. brand.json only gives file NAMES: no
 * folders, no links out of the folder, only image types whose content matches
 * the extension, and a size limit. SVG with anything active is refused.
 */

export const MAX_BRAND_IMAGE_BYTES = 1024 * 1024;

const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.(png|jpg|jpeg|webp|ico|svg)$/i;

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

export interface BrandImage {
  body: Buffer;
  contentType: string;
  etag: string;
}

/** Only shapes, gradients and text. Everything else is refused, not cleaned. */
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'text', 'tspan', 'use', 'symbol',
]);

export function isSafeSvg(source: string): boolean {
  const svg = source.replace(/^﻿/, '').replace(/^\s*<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
  if (!/^\s*<svg[\s>]/i.test(svg)) return false;
  // DOCTYPE, entities, CDATA, processing instructions and leftovers of comments.
  if (/<[!?]/.test(svg)) return false;
  for (const [, tag] of svg.matchAll(/<\/?\s*([^\s/>]+)/g)) {
    if (!SVG_ELEMENTS.has(tag.toLowerCase())) return false;
  }
  if (/[\s"'/]on[a-z]+\s*=/i.test(svg)) return false;
  if (/&#|javascript:|data:|@import|expression\s*\(/i.test(svg)) return false;
  for (const [, , target] of svg.matchAll(/href\s*=\s*(["']?)\s*([^"'\s>]*)/gi)) {
    if (!target.startsWith('#')) return false;
  }
  for (const [, target] of svg.matchAll(/url\(\s*["']?\s*([^"')\s]*)/gi)) {
    if (!target.startsWith('#')) return false;
  }
  return true;
}

function matchesType(body: Buffer, extension: string): boolean {
  switch (extension) {
    case 'png':
      return body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'jpg':
    case 'jpeg':
      return body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case 'webp':
      return body.toString('latin1', 0, 4) === 'RIFF' && body.toString('latin1', 8, 12) === 'WEBP';
    case 'ico':
      return body.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]));
    case 'svg':
      return isSafeSvg(body.toString('utf8'));
    default:
      return false;
  }
}

export function brandEtag(body: Buffer | string): string {
  return `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"`;
}

/** Reads one image of the folder, or throws with the reason. */
export function readBrandImage(dir: string, file: string): BrandImage {
  const extension = FILE_NAME.exec(file)?.[1]?.toLowerCase();
  if (!extension) throw new Error('only a file name with an image extension is allowed');
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- folder set by the administrator of the server
  const root = fs.realpathSync(dir);
  // The name has no separators (FILE_NAME); realpath also refuses links that leave the folder.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const real = fs.realpathSync(path.join(root, file));
  if (path.dirname(real) !== root) throw new Error('the file is outside the brand folder');
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const info = fs.statSync(real);
  if (!info.isFile()) throw new Error('not a file');
  if (info.size > MAX_BRAND_IMAGE_BYTES) throw new Error('larger than 1 MB');
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const body = fs.readFileSync(real);
  if (!matchesType(body, extension)) throw new Error('the content is not a safe image of that type');
  return { body, contentType: CONTENT_TYPES[extension], etag: brandEtag(body) };
}

/** Image used when brand.json does not give one (or gives a refused one). */
const FALLBACKS: Record<BrandImageKey, BrandImageKey[]> = {
  logoLight: ['documentLogo'],
  logoDark: ['documentLogoDark', 'logoLight', 'documentLogo'],
  documentLogo: [],
  documentLogoDark: ['documentLogo'],
  icon: ['icon192'],
  icon192: ['icon'],
  iconMaskable: ['icon', 'icon192'],
  appleTouchIcon: ['icon192', 'icon'],
  favicon: ['icon192', 'icon'],
  badge: ['icon192', 'icon'],
};

let cache: { source: unknown; images: Map<BrandImageKey, BrandImage | null> } | null = null;

function ownImage(key: BrandImageKey): BrandImage | null {
  const loaded = loadedBrand();
  if (!loaded) return null;
  if (cache?.source !== loaded) cache = { source: loaded, images: new Map() };
  const known = cache.images.get(key);
  if (known !== undefined) return known;
  let image: BrandImage | null = null;
  const file = loaded.images[key];
  if (file) {
    try {
      image = readBrandImage(loaded.dir, file);
    } catch (error) {
      console.error(`[instance-brand] image "${key}" refused: ${error instanceof Error ? error.message : 'unreadable'}`);
    }
  }
  cache.images.set(key, image);
  return image;
}

/** The name as an image: a brand without files never shows the logo of another company. */
function nameAsImage(key: BrandImageKey): BrandImage | null {
  const brand = loadedBrand()?.brand;
  if (!brand) return null;
  const isLogo = key === 'logoLight' || key === 'logoDark';
  const label = isLogo ? brand.name : brand.name.slice(0, 1).toUpperCase();
  const width = isLogo ? Math.max(240, label.length * 60) : 100;
  const color = key === 'logoDark' || !isLogo ? '#ffffff' : brand.colors.primary;
  const background = isLogo ? '' : `<rect width="100" height="100" rx="20" fill="${brand.colors.primary}"/>`;
  const body = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 100">${background}` +
      `<text x="50%" y="68" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="56" fill="${color}">${label}</text></svg>`
  );
  return { body, contentType: CONTENT_TYPES.svg, etag: brandEtag(body) };
}

/** Image of the brand for a use, with its fallbacks. null without a brand. */
export function brandImage(key: BrandImageKey): BrandImage | null {
  for (const candidate of [key, ...FALLBACKS[key]]) {
    const image = ownImage(candidate);
    if (image) return image;
  }
  return nameAsImage(key);
}

/** PNG logo for PDF, Excel, PowerPoint and Word files. null without a brand or without that PNG. */
export function brandDocumentLogo(background: 'light' | 'dark'): Buffer | null {
  const image = brandImage(background === 'dark' ? 'documentLogoDark' : 'documentLogo');
  return image?.contentType === 'image/png' ? image.body : null;
}
