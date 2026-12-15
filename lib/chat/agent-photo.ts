'use client';

import { AVATAR_LADO, AVATAR_MIMES_PERMITIDOS, MAX_AVATAR_BYTES } from './client';

/**
 * Shrinks the image to a 512 px square BEFORE uploading it.
 *
 * In the browser and not on the server for a practical reason: resizing in
 * Node would need a native dependency (sharp), and the `canvas` is already
 * here. It crops the center so faces are not distorted (a landscape photo
 * stretched to a square looks bad) and outputs JPEG at 88 %, a few tens of
 * kilobytes for 512 px.
 *
 * The size limit is checked AGAIN on the server: a validation that only lives
 * in the client is not a validation.
 */
export function cropSquarePhoto(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = AVATAR_LADO;
      canvas.height = AVATAR_LADO;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('El navegador no pudo procesar la imagen.'));
        return;
      }
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, AVATAR_LADO, AVATAR_LADO);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('No se pudo convertir la imagen.'))),
        'image/jpeg',
        0.88
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Ese archivo no parece una imagen.'));
    };
    img.src = url;
  });
}

/** Crops and uploads an assistant's photo. Returns the new photo version. */
export async function uploadAgentPhoto(code: string, file: File): Promise<number> {
  if (!AVATAR_MIMES_PERMITIDOS.includes((file.type || '').toLowerCase())) {
    throw new Error('Use una imagen JPG, PNG o WebP.');
  }
  const square = await cropSquarePhoto(file);
  if (square.size > MAX_AVATAR_BYTES) throw new Error('La imagen quedó muy grande incluso después de reducirla.');
  const body = new FormData();
  body.append('file', new File([square], `${code}.jpg`, { type: 'image/jpeg' }));
  const res = await fetch(`/api/chat/agents/${encodeURIComponent(code)}/avatar`, { method: 'POST', body });
  const data = (await res.json().catch(() => null)) as { avatarVersion?: number; error?: string } | null;
  if (!res.ok) throw new Error(data?.error ?? `No se pudo guardar (${res.status}).`);
  return Number(data?.avatarVersion) || Date.now();
}
