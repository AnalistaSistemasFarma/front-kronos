import 'server-only';
import { AVATAR_LADO, MAX_AVATAR_BYTES } from '../chat/client';
import { sniffPhotoMime } from './photo-signature';

/**
 * Turns a chat image into the profile photo of an assistant: square, 512x512, JPEG, without metadata.
 * It uses `sharp`, which Next.js already installs for its own image optimizer. The import is dynamic, so a
 * server without the native binary rejects the request with a clear message instead of failing to start.
 */

/** Decompression bomb guard: a small file can declare a huge canvas. 50 MP covers a phone photo. */
export const MAX_INPUT_PIXELS = 50_000_000;
/** Below this side the result is only a blur. */
export const MIN_SIDE = 64;
const QUALITIES = [88, 75, 60] as const;

/** A rejection whose Spanish text can be shown to the person. */
export class PhotoProcessError extends Error {
  constructor(message: string, readonly status: 400 | 503 = 400) {
    super(message);
  }
}

const INVALID = 'El archivo no es una imagen JPG, PNG o WebP válida.';

export async function buildAgentPhoto(source: Buffer): Promise<{ bytes: Buffer; mime: 'image/jpeg' }> {
  // Real content first: an SVG or HTML page renamed to .jpg never reaches the decoder.
  if (!sniffPhotoMime(source)) throw new PhotoProcessError(INVALID);

  let sharp: typeof import('sharp');
  try {
    sharp = (await import('sharp')).default;
  } catch (error) {
    console.error('[avatar] sharp is not available', error);
    throw new PhotoProcessError('Este servidor no puede procesar imágenes en este momento. Avise a Tecnología.', 503);
  }

  const open = () => sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
  try {
    const { width = 0, height = 0 } = await open().metadata();
    if (width * height > MAX_INPUT_PIXELS) throw new PhotoProcessError('La imagen tiene demasiados píxeles. Use una de menos de 50 megapíxeles.');
    if (Math.min(width, height) < MIN_SIDE) throw new PhotoProcessError(`La imagen es muy pequeña. El lado menor debe tener al menos ${MIN_SIDE} píxeles.`);
    for (const quality of QUALITIES) {
      // rotate() applies the camera orientation before the metadata is dropped (sharp drops it by default).
      const bytes = await open()
        .rotate()
        .resize(AVATAR_LADO, AVATAR_LADO, { fit: 'cover', position: 'centre' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality })
        .timeout({ seconds: 20 })
        .toBuffer();
      if (bytes.byteLength <= MAX_AVATAR_BYTES) return { bytes, mime: 'image/jpeg' };
    }
  } catch (error) {
    if (error instanceof PhotoProcessError) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw new PhotoProcessError('La imagen tiene demasiados píxeles. Use una de menos de 50 megapíxeles.');
    }
    throw new PhotoProcessError(INVALID);
  }
  throw new PhotoProcessError('La imagen es muy grande. Use otra imagen.');
}
