import 'server-only';
import { agentColor, agentInitials } from '../chat/client';
import type { AgentImage } from './image';
import type { IconVariant } from './icon-token';

/**
 * Square PNG for the home screen. `sharp` comes with Next.js and is loaded on use, as in
 * lib/avatar/photo-process.ts.
 */
const MAX_INPUT_PIXELS = 50_000_000;
const TIMEOUT_SECONDS = 10;
const SURFACE = '#eef2f7';

/** Shade 7 of the Mantine colors of agentColor: white letters read well on all of them. */
const INITIALS_BACKGROUND: Record<string, string> = {
  blue: '#1864ab',
  teal: '#087f5b',
  grape: '#862e9c',
  indigo: '#364fc7',
  cyan: '#0b7285',
  violet: '#5f3dc4',
  orange: '#b8460b',
  lime: '#4a7a0c',
};

export interface IconRequest {
  code: string;
  displayName: string;
  image: AgentImage | null;
  variant: IconVariant;
  /** Testing server: the icon carries a TEST band, like the icon of the main app there. */
  testing: boolean;
}

const sizeOf = (variant: IconVariant) => (variant === 'maskable-512' ? 512 : Number(variant));

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function initialsSvg(code: string, displayName: string, size: number): Buffer {
  const text = escapeXml(agentInitials(displayName));
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
      `<rect width="100" height="100" fill="${INITIALS_BACKGROUND[agentColor(code)] ?? '#1864ab'}"/>` +
      `<text x="50" y="50" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="38" fill="#ffffff">${text}</text></svg>`
  );
}

/** Android cuts a maskable icon to a circle of 80 %: there the band goes higher. */
function testBandSvg(size: number, maskable: boolean): Buffer {
  const y = maskable ? 68 : 78;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
      `<rect y="${y}" width="100" height="${100 - y}" fill="#1f1300" fill-opacity="0.88"/>` +
      `<text x="50" y="${y + 11}" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="15" letter-spacing="1" fill="#FFB020">TEST</text></svg>`
  );
}

export async function renderAgentIcon({ code, displayName, image, variant, testing }: IconRequest): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const size = sizeOf(variant);
  const maskable = variant === 'maskable-512';

  const finish = (base: Buffer) =>
    sharp(base)
      .composite(testing ? [{ input: testBandSvg(size, maskable) }] : [])
      .png({ compressionLevel: 9 })
      .timeout({ seconds: TIMEOUT_SECONDS })
      .toBuffer();
  const initials = () => sharp(initialsSvg(code, displayName, size)).resize(size, size).png().toBuffer();

  if (!image) return finish(await initials());
  try {
    const open = () => sharp(image.bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
    if (image.kind === 'photo') {
      return await finish(
        await open()
          .rotate()
          .resize(size, size, { fit: 'cover', position: 'centre' })
          .flatten({ background: '#ffffff' })
          .png()
          .timeout({ seconds: TIMEOUT_SECONDS })
          .toBuffer()
      );
    }
    // A drawing has a transparent background and touches its edges.
    const side = Math.round(size * (maskable ? 0.72 : 0.9));
    const drawing = await open().resize(side, side, { fit: 'contain', background: '#00000000' }).png().timeout({ seconds: TIMEOUT_SECONDS }).toBuffer();
    return await finish(
      await sharp({ create: { width: size, height: size, channels: 3, background: SURFACE } })
        .composite([{ input: drawing }])
        .png()
        .toBuffer()
    );
  } catch (error) {
    console.error('[agent-app] unreadable agent image, using the initials', error);
    return finish(await initials());
  }
}
