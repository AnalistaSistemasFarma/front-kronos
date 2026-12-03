'use client';

import { useEffect, useState } from 'react';
import { Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { IconLibraryPhoto, IconPhotoUp, IconTrash } from '@tabler/icons-react';
import { apiSend, type Resultado } from './api'; // english-check-ignore: legacy type from ./api
import LogoLibraryModal from './LogoLibraryModal';
import {
  PROJECT_LOGO_ACCEPT,
  PROJECT_LOGO_MAX_BYTES,
  PROJECT_LOGO_SIZE_PX,
  projectLogoUrl,
} from '../../lib/proyectos/logo-rules';
import { suggestProjectIcon } from './logoLibrary';
import css from './proyectos.module.css';

/**
 * Project logo picker (2026-12-03), used when creating a project (the image waits until the
 * project exists) and in the project details (it is saved right away). The image is fitted
 * INSIDE a square (wide logos keep their edges) and converted to WebP in the browser.
 */

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** Fits the image inside a PROJECT_LOGO_SIZE_PX square with a transparent background. */
export async function resizeProjectLogo(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('No se pudo leer la imagen. Use un archivo PNG, JPG o WebP.');
  }
  const size = PROJECT_LOGO_SIZE_PX;
  // «contain»: the whole logo fits; the rest of the square stays transparent.
  const fit = Math.min(size / bitmap.width, size / bitmap.height);
  const w = Math.max(1, Math.round(bitmap.width * fit));
  const h = Math.max(1, Math.round(bitmap.height * fit));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Su navegador no permite preparar la imagen.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
  bitmap.close();
  let blob = await toBlob(canvas, 'image/webp', 0.9);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/png');
  if (!blob) throw new Error('No se pudo preparar la imagen.');
  if (blob.size > PROJECT_LOGO_MAX_BYTES) throw new Error('El logo pesa más de 256 KB. Pruebe con una imagen más sencilla.');
  return blob;
}

export const PROJECT_LOGO_CHANGED_EVENT = 'kronos:project-logo-changed';

export function notifyProjectLogoChanged(idProject: number, logoVersion: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PROJECT_LOGO_CHANGED_EVENT, { detail: { idProject, logoVersion } }));
}

export async function uploadProjectLogo(idProject: number, blob: Blob): Promise<Resultado<{ logoVersion: string }>> {
  const form = new FormData();
  form.append('file', blob, blob.type === 'image/png' ? 'logo.png' : 'logo.webp');
  const res = await apiSend<{ logoVersion: string }>('POST', `/api/proyectos/${idProject}/logo`, form, 'No se pudo guardar el logo.');
  if (res.ok) notifyProjectLogoChanged(idProject, res.data.logoVersion);
  return res;
}

type Props =
  | { mode: 'pending'; name: string; value: Blob | null; onChange: (blob: Blob | null) => void; disabled?: boolean }
  | {
      mode: 'live';
      idProject: number;
      name: string;
      logoVersion: string | null;
      onChanged: (logoVersion: string | null) => void;
      disabled?: boolean;
    };

export default function ProjectLogoField(props: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const pendingBlob = props.mode === 'pending' ? props.value : null;
  useEffect(() => {
    if (!pendingBlob) {
      setPendingUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingBlob);
    setPendingUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingBlob]);

  const previewUrl =
    props.mode === 'pending' ? pendingUrl : props.logoVersion ? projectLogoUrl(props.idProject, props.logoVersion) : null;
  const hasLogo = Boolean(previewUrl);
  // Without a logo: the same automatic icon the project will show (from its name).
  const AutoIcon = suggestProjectIcon(props.mode === 'live' ? props.idProject : 0, props.name).Icon;

  /** Ready image (uploaded file or library logo): kept until the project exists, or saved right away. */
  const apply = async (blob: Blob) => {
    if (props.mode === 'pending') {
      props.onChange(blob);
      return;
    }
    const r = await uploadProjectLogo(props.idProject, blob);
    if (r.ok) props.onChanged(r.data.logoVersion);
    else throw new Error(r.error);
  };

  const pick = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      await apply(await resizeProjectLogo(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo preparar la imagen.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setError(null);
    if (props.mode === 'pending') {
      props.onChange(null);
      return;
    }
    setBusy(true);
    const r = await apiSend<{ logoVersion: null }>('DELETE', `/api/proyectos/${props.idProject}/logo`, undefined, 'No se pudo quitar el logo.');
    setBusy(false);
    if (r.ok) {
      notifyProjectLogoChanged(props.idProject, null);
      props.onChanged(null);
    } else setError(r.error);
  };

  return (
    <Group gap='md' wrap='nowrap' align='center' data-testid='project-logo-field'>
      <span className={css.logoPreview}>
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob or our private API
          <img src={previewUrl} alt='' aria-hidden className={css.logoPreviewImg} />
        ) : (
          <span className={css.logoPreviewInitials} aria-hidden>
            <AutoIcon size={30} stroke={1.8} />
          </span>
        )}
      </span>
      <Stack gap={4} style={{ minWidth: 0 }}>
        <Text size='sm' fw={600}>
          Logo del proyecto
        </Text>
        <Text size='xs' c='dimmed'>
          Suba una imagen (PNG, JPG o WebP) o elija uno de la biblioteca. Sin logo se usa un ícono automático según el nombre.
        </Text>
        <Group gap='xs'>
          <FileButton onChange={(f) => void pick(f)} accept={PROJECT_LOGO_ACCEPT} disabled={props.disabled || busy}>
            {(fileProps) => (
              <Button {...fileProps} size='xs' variant='light' radius='xl' leftSection={<IconPhotoUp size={14} />} loading={busy}>
                {hasLogo ? 'Cambiar logo' : 'Subir logo'}
              </Button>
            )}
          </FileButton>
          <Button
            size='xs'
            variant='default'
            radius='xl'
            leftSection={<IconLibraryPhoto size={14} />}
            onClick={() => setLibraryOpen(true)}
            disabled={props.disabled || busy}
          >
            Biblioteca
          </Button>
          {hasLogo && (
            <Button
              size='xs'
              variant='subtle'
              color='red'
              radius='xl'
              leftSection={<IconTrash size={14} />}
              onClick={() => void remove()}
              disabled={props.disabled || busy}
            >
              Quitar
            </Button>
          )}
        </Group>
        {error && (
          <Text size='xs' c='red'>
            {error}
          </Text>
        )}
      </Stack>
      <LogoLibraryModal opened={libraryOpen} onClose={() => setLibraryOpen(false)} onPick={apply} />
    </Group>
  );
}
