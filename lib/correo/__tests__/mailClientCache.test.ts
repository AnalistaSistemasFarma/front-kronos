import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EstadoCorreo, HiloVista, MensajeLista } from '../../../components/correo/correoClient';
import { clearClientSessionArtifacts } from '../../auth/logout';
import { FONT_PAINT_STORAGE_KEY, storeFontKey, storePaint } from '../../theme/fontPaint';
import { FONT_STORAGE_KEY } from '../../theme/fonts';
import {
  applyLocalChanges,
  clearMailCache,
  closeMailCache,
  dropThreads,
  keepMailCacheOnlyFor,
  LIST_MAX_AGE_MS,
  MAX_LISTS,
  MAX_THREAD_CHARS,
  MAX_THREADS,
  readFolders,
  readList,
  readStatus,
  readThread,
  simulatePageLoad,
  THREAD_MAX_AGE_MS,
  writeFolders,
  writeList,
  writeStatus,
  writeThread,
} from '../mailClientCache';

const LAURA = 'laura@gsslatam.com';
const PEDRO = 'pedro@gsslatam.com';
const T0 = 1_766_000_000_000;

class MemoryStorage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key = (i: number) => [...this.data.keys()][i] ?? null;
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
  clear = () => this.data.clear();
}
let session: MemoryStorage;
let local: MemoryStorage;

const row = (n: number, extra: Partial<MensajeLista> = {}): MensajeLista => ({
  id: `MSG-${n}`,
  conversationId: `CONV-${n}`,
  internetMessageId: `<${n}@x>`,
  asunto: `Subject ${n}`,
  de: { nombre: 'Sender', correo: 'sender@x.com' },
  fecha: '2026-12-22T10:00:00Z',
  leido: false,
  conAdjuntos: false, // english-check-ignore: legacy mail API field
  extracto: 'PRIVATE PREVIEW',
  categorias: [], // english-check-ignore: legacy mail API field
  solicitud: null, // english-check-ignore: legacy mail API field
  ...extra,
});
const thread = (id: string, html = 'PRIVATE BODY'): HiloVista => ({
  conversationId: id,
  asunto: 'Subject',
  vinculo: null, // english-check-ignore: legacy mail API field
  pendientes: 0,
  mensajes: [{ id: 'M1', internetMessageId: '<1@x>', asunto: 'Subject', de: { nombre: '', correo: '' }, para: [], cc: [], fecha: '', leido: false, html, remotasBloqueadas: 0, adjuntos: [], enCaso: false, enlaceOutlook: null }], // english-check-ignore: legacy mail API field
});
const status = (email: string) => ({ usuario: { id: 'u', nombre: 'n', email }, empresas: [], conexion: { modo: 'graph', disponible: true, correo: email } }) as unknown as EstadoCorreo; // english-check-ignore: legacy mail API field

function fill(email = LAURA) {
  writeStatus(email, status(email), T0);
  writeFolders(email, [{ id: 'F1', nombre: 'Inbox', total: 1, noLeidos: 1 }], T0);
  writeList(email, '', { rows: [row(1)], next: 'CURSOR' }, T0);
  writeThread(email, thread('CONV-1'), T0);
}
function expectEmpty(email: string) {
  expect(readStatus(email, T0)).toBeNull();
  expect(readFolders(email, T0)).toBeNull();
  expect(readList(email, '', T0)).toBeNull();
  expect(readThread(email, 'CONV-1', T0)).toBeNull();
}

beforeEach(() => {
  session = new MemoryStorage();
  local = new MemoryStorage();
  vi.stubGlobal('window', { sessionStorage: session, localStorage: local });
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('localStorage', local);
  simulatePageLoad();
});
afterEach(() => {
  clearMailCache();
  vi.unstubAllGlobals();
});

describe('Mail cache · what is stored and where', () => {
  it('returns what was stored, for the same user', () => {
    fill();
    expect(readStatus(LAURA, T0)?.usuario.email).toBe(LAURA);
    expect(readFolders(LAURA, T0)).toHaveLength(1);
    expect(readList(LAURA, '', T0)).toEqual({ rows: [row(1)], next: 'CURSOR' });
    expect(readThread(LAURA, 'CONV-1', T0)?.mensajes[0].html).toBe('PRIVATE BODY');
  });

  it('bodies and text previews never reach browser storage; nothing goes to localStorage', () => {
    fill();
    const stored = [...session.data.values()].join('');
    expect(stored).toContain('Subject 1');
    expect(stored).not.toContain('PRIVATE');
    expect(local.length).toBe(0);
  });

  it('after a page load: the list is painted from this tab, the bodies are gone', () => {
    fill();
    simulatePageLoad();
    expect(readList(LAURA, '', T0)?.rows[0]).toMatchObject({ asunto: 'Subject 1', extracto: '' });
    expect(readThread(LAURA, 'CONV-1', T0)).toBeNull();
  });

  it('damaged or blocked storage never breaks the module', () => {
    session.setItem('synerlink:mail-cache:v1', '{not json');
    expect(readList(LAURA, '', T0)).toBeNull();
    simulatePageLoad();
    vi.stubGlobal('window', { get sessionStorage(): Storage { throw new Error('blocked'); } });
    expect(() => fill()).not.toThrow();
    expect(readList(LAURA, '', T0)?.rows).toHaveLength(1);
  });
});

describe('Mail cache · user isolation', () => {
  it('another user gets nothing, and the previous copy is destroyed', () => {
    fill();
    expectEmpty(PEDRO);
    expect(session.getItem('synerlink:mail-cache:v1') ?? '').not.toContain('laura');
    expectEmpty(LAURA);
  });

  it('another user after a page load in the same tab gets nothing either', () => {
    fill();
    simulatePageLoad();
    expectEmpty(PEDRO);
    simulatePageLoad();
    expectEmpty(LAURA);
  });

  it('a session change empties the cache even if the mail module is not open', () => {
    fill();
    keepMailCacheOnlyFor(PEDRO);
    expectEmpty(LAURA);
  });

  it('without a session nothing is read or stored', () => {
    fill();
    for (const nobody of [null, undefined, '', '  ']) {
      expect(readList(nobody, '', T0)).toBeNull();
      writeList(nobody, 'X', { rows: [row(2)], next: null }, T0);
    }
    expect(readList(LAURA, 'X', T0)).toBeNull();
  });

  it('a status that names another user is not stored', () => {
    writeStatus(LAURA, status(PEDRO), T0);
    expect(readStatus(LAURA, T0)).toBeNull();
  });

  it('the same email with other capitals is the same user', () => {
    fill();
    expect(readList(' Laura@GSSLATAM.com ', '', T0)?.rows).toHaveLength(1);
  });
});

describe('Mail cache · logout', () => {
  it('the logout cleanup of the app empties memory and storage', () => {
    fill();
    clearClientSessionArtifacts();
    expect(session.length).toBe(0);
    expectEmpty(LAURA);
  });

  it('the logout cleanup forgets the font of the person', () => {
    local.setItem(FONT_STORAGE_KEY, 'google:Lato');
    local.setItem(FONT_PAINT_STORAGE_KEY, '{}');
    clearClientSessionArtifacts();
    expect(local.getItem(FONT_STORAGE_KEY)).toBeNull();
    // A font that was still loading does not write it again.
    storeFontKey('google:Lato');
    storePaint({} as Parameters<typeof storePaint>[0]);
    expect(local.getItem(FONT_STORAGE_KEY)).toBeNull();
    expect(local.getItem(FONT_PAINT_STORAGE_KEY)).toBeNull();
  });

  it('a response that arrives after logout is not stored', () => {
    fill();
    closeMailCache();
    fill();
    expect(session.length).toBe(0);
    expectEmpty(LAURA);
    simulatePageLoad();
    expectEmpty(LAURA);
  });
});

describe('Mail cache · limits', () => {
  it('old copies are not painted', () => {
    fill();
    expect(readThread(LAURA, 'CONV-1', T0 + THREAD_MAX_AGE_MS)).toBeNull();
    expect(readList(LAURA, '', T0 + LIST_MAX_AGE_MS - 1)).not.toBeNull();
    expect(readList(LAURA, '', T0 + LIST_MAX_AGE_MS)).toBeNull();
    expect(readStatus(LAURA, T0 + LIST_MAX_AGE_MS)).toBeNull();
  });

  it('keeps one page per folder and the most recent folders', () => {
    writeList(LAURA, '', { rows: Array.from({ length: 60 }, (_, i) => row(i)), next: 'PAGE-4' }, T0);
    // The cursor belongs to a later page: with the list cut to one page it would skip messages.
    expect(readList(LAURA, '', T0)).toMatchObject({ rows: { length: 25 }, next: null });
    for (let i = 0; i < MAX_LISTS; i++) writeList(LAURA, `F${i}`, { rows: [row(i)], next: null }, T0);
    expect(readList(LAURA, '', T0)).toBeNull();
    expect(readList(LAURA, 'F0', T0)).not.toBeNull();
  });

  it('threads: limited in number and size, least recently used out first', () => {
    for (let i = 0; i < MAX_THREADS; i++) writeThread(LAURA, thread(`C${i}`), T0);
    readThread(LAURA, 'C0', T0);
    writeThread(LAURA, thread('NEW'), T0);
    expect(readThread(LAURA, 'C0', T0)).not.toBeNull();
    expect(readThread(LAURA, 'C1', T0)).toBeNull();
    writeThread(LAURA, thread('HUGE', 'x'.repeat(MAX_THREAD_CHARS + 1)), T0);
    expect(readThread(LAURA, 'HUGE', T0)).toBeNull();
    for (let i = 0; i < 8; i++) writeThread(LAURA, thread(`BIG${i}`, 'x'.repeat(MAX_THREAD_CHARS)), T0);
    expect(readThread(LAURA, 'BIG7', T0)).not.toBeNull();
    expect(readThread(LAURA, 'BIG0', T0)).toBeNull();
  });

  it('a deleted thread leaves the cache', () => {
    fill();
    dropThreads(['CONV-1']);
    expect(readThread(LAURA, 'CONV-1', T0)).toBeNull();
  });
});

describe('Mail cache · changes made while a list is on its way', () => {
  const rows = [row(1), row(2), row(3)];
  it('a deleted row does not come back and a read row does not turn unread', () => {
    const changes = new Map([
      ['MSG-1', { removed: true, settledAt: null }],
      ['MSG-2', { read: true, settledAt: T0 + 5 }],
    ]);
    expect(applyLocalChanges(rows, changes, T0).map((r) => [r.id, r.leido])).toEqual([['MSG-2', true], ['MSG-3', false]]);
  });
  it('once confirmed before the request, the server has the last word', () => {
    const changes = new Map([['MSG-1', { removed: true, settledAt: T0 - 1 }], ['MSG-2', { read: true, settledAt: T0 - 1 }]]);
    expect(applyLocalChanges(rows, changes, T0)).toEqual(rows);
  });
});
