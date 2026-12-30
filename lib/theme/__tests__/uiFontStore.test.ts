import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FILE_URL = 'https://fonts.gstatic.com/s/x/v1/file.woff2';
const woff2 = (size = 200) => {
  const bytes = Buffer.alloc(size);
  bytes.write('wOF2', 'latin1');
  return bytes;
};
const css = (url = FILE_URL) =>
  `/* cyrillic */\n@font-face{src: url(https://fonts.gstatic.com/other.woff2) format('woff2');}\n/* latin */\n@font-face{src: url(${url}) format('woff2');}`;

const respond = (body: string | Buffer, type: string, status = 200) =>
  new Response(typeof body === 'string' ? body : new Uint8Array(body), { status, headers: { 'content-type': type } });

let folder: string;
let fetchMock: ReturnType<typeof vi.fn>;
let store: typeof import('../uiFontStore');

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'ui-font-'));
  vi.stubEnv('FONT_CACHE_DIR', folder);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  fetchMock = vi.fn(async (url: string) =>
    url.includes('css2') ? respond(css(), 'text/css; charset=utf-8') : respond(woff2(), 'font/woff2')
  );
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
  store = await import('../uiFontStore');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Font files kept by SynerLink', () => {
  it('downloads once, stores the file and then reads it from the disk', async () => {
    const [a, b] = await Promise.all([store.readUiFont('Montserrat', 'variable'), store.readUiFont('Montserrat', 'variable')]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=Montserrat:wght@\d00\.\.\d00$/);
    expect(fetchMock.mock.calls[1][0]).toBe(FILE_URL);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ redirect: 'error' });
    expect(await readdir(path.join(folder, 'Montserrat'))).toEqual(['variable.woff2']);
    await store.readUiFont('Montserrat', 'variable');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['No Such Font', 'variable'],
    ['../../etc', 'variable'],
    ['Montserrat', '400'],
    ['Montserrat', '../../../secret'],
    ['Lato', 'variable'],
    ['Lato', '555'],
  ])('never asks Google for %s / %s', async (family, file) => {
    expect(await store.readUiFont(family, file)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks only for the letters of the sample', async () => {
    fetchMock.mockImplementationOnce(async () =>
      respond(`@font-face{src: url(https://fonts.gstatic.com/l/font?kit=abc&v=v1) format('woff2');}`, 'text/css')
    );
    await store.readUiFont('Open Sans', 'sample');
    expect(fetchMock.mock.calls[0][0]).toContain('family=Open+Sans&text=Solicitud');
    expect(fetchMock.mock.calls[1][0]).toBe('https://fonts.gstatic.com/l/font?kit=abc&v=v1');
  });

  it.each<[string, () => Response, () => Response]>([
    ['another host', () => respond(css('https://evil.test/a.woff2'), 'text/css'), () => respond(woff2(), 'font/woff2')],
    ['a host that only looks alike', () => respond(css('https://fonts.gstatic.com.evil.test/a'), 'text/css'), () => respond(woff2(), 'font/woff2')],
    ['another content type', () => respond(css(), 'text/css'), () => respond(woff2(), 'text/html')],
    ['bytes that are not a font', () => respond(css(), 'text/css'), () => respond(Buffer.alloc(200), 'font/woff2')],
    ['a file that is too large', () => respond(css(), 'text/css'), () => respond(woff2(600 * 1024), 'font/woff2')],
    ['an error of the service', () => respond('', 'text/css', 503), () => respond(woff2(), 'font/woff2')],
  ])('refuses %s, keeps nothing and does not insist', async (_, first, second) => {
    fetchMock.mockImplementation(async (url: string) => (url.includes('css2') ? first() : second()));
    await expect(store.readUiFont('Lato', '400')).rejects.toThrow();
    expect(await readdir(folder)).toEqual([]);
    const calls = fetchMock.mock.calls.length;
    await expect(store.readUiFont('Lato', '400')).rejects.toThrow('a moment ago');
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('replaces a stored file that is damaged', async () => {
    await store.readUiFont('Lato', '700');
    const file = path.join(folder, 'Lato', '700.woff2');
    await writeFile(file, 'broken');
    await store.readUiFont('Lato', '700');
    expect((await readFile(file)).toString('latin1', 0, 4)).toBe('wOF2');
  });

  it('serves the font when the disk cannot be written', async () => {
    await writeFile(path.join(folder, 'Lato'), 'a file where the folder should be');
    expect(await store.readUiFont('Lato', '400')).toHaveLength(200);
  });

  it('leaves no temporary file when the last step fails', async () => {
    // A folder with the name of the font file: the write works and the rename does not.
    await mkdir(path.join(folder, 'Lato', '400.woff2'), { recursive: true });
    expect(await store.readUiFont('Lato', '400')).toHaveLength(200);
    expect(await readdir(path.join(folder, 'Lato'))).toEqual(['400.woff2']);
  });

  it('refuses at once what does not fit in the line, and serves it later', async () => {
    const { GOOGLE_FONTS } = await import('../fontCatalog');
    const families = GOOGLE_FONTS.slice(0, 130).map(([family]) => family);
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    fetchMock.mockImplementation(async (url: string) => {
      await gate;
      return url.includes('css2') ? respond(css(), 'text/css') : respond(woff2(), 'font/woff2');
    });
    const refused: string[] = [];
    const all = Promise.all(
      families.map((family) =>
        store.readUiFont(family, 'sample').catch((error: Error) => {
          expect(error.message).toBe('too many font downloads in line');
          refused.push(family);
        })
      )
    );
    // 6 downloads and 120 in line: the rest is refused before Google answers.
    await vi.waitFor(() => expect(refused).toHaveLength(4));
    open();
    await all;
    expect(refused).toHaveLength(4);
    // It is not marked as a failed font, so it does not wait to be asked for again.
    expect(await store.readUiFont(refused[0], 'sample')).toHaveLength(200);
  });

  it('ignores a relative folder', () => {
    expect(store.fontCacheRoot({ FONT_CACHE_DIR: 'public/x' })).toBe(path.join(os.homedir(), 'synerlink-font-cache'));
  });
});
