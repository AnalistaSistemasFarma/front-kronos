import type { CommitteeKey, ElectionStatus } from '@/lib/sst-elections/constants';

export type Election = {
  id: number;
  companyId: number;
  company: string;
  committee: CommitteeKey;
  title: string;
  description: string | null;
  periodLabel: string | null;
  seats: number;
  publicCode: string;
  status: ElectionStatus;
  opensAt: string | null;
  closesAt: string | null;
  createdAt: string;
  openedAt: string | null;
  closedAt: string | null;
  candidates: number;
  voters: number;
  voted: number;
};

export type Candidate = {
  id: number;
  fullName: string;
  area: string | null;
  position: string | null;
  proposal: string | null;
  hasPhoto: boolean;
  photoVersion: string;
  order: number;
};

export type TallyRow = { id: number; fullName: string; votes: number; rank: number; role: 'principal' | 'alternate' | null; share: number; tie: boolean };
export type Tally = { rows: TallyRow[]; blank: number; total: number; enabled: number; participation: number; hasTie: boolean };

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok) throw new Error(j?.error || 'Ocurrió un error. Intente de nuevo.');
  return j as T;
}

/** ISO (UTC) → value of <input type="datetime-local"> in the browser time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Square crop of the photo resized to 512 px (WebP, JPEG when the browser cannot encode WebP). */
export async function resizePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const size = Math.min(512, side);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen.');
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    let data = canvas.toDataURL('image/webp', 0.85);
    if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', 0.85);
    if (data.length > 540_000) data = canvas.toDataURL('image/jpeg', 0.7);
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
