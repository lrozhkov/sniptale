import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getPreparedFont,
  LibraryFontUnavailable,
  prepareLibraryFonts,
  subscribeFontReady,
} from './prepare';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';

const { asset, system, load } = vi.hoisted(() => ({
  asset: vi.fn(),
  system: vi.fn(),
  load: vi.fn(),
}));
vi.mock('../../composition/persistence/font-library/store', () => ({ readFontAsset: asset }));
vi.mock('../../features/fonts/system', () => ({
  readSystemFont: system,
  systemFontName: () => 'Test',
}));
const file: LibraryFont = `face-file-${'b'.repeat(64)}`;
const local: LibraryFont = `face-system-54657374-${'a'.repeat(64)}`;
const metadata = { minWeight: 300, maxWeight: 600, italic: true, embedding: true };
const bytes = new ArrayBuffer(4);

beforeEach(() => {
  vi.clearAllMocks();
  load.mockImplementation(async () => ({}));
  vi.stubGlobal('document', { fonts: new Set() });
  vi.stubGlobal(
    'FontFace',
    class {
      load = load;
    }
  );
  asset.mockResolvedValue({ row: { metadata, license: '' }, bytes });
  system.mockResolvedValue({ id: local, bytes, metadata });
});
afterEach(() => vi.unstubAllGlobals());

it('uses one load per document before measurement and isolates replacement documents', async () => {
  const measured = vi.fn((id: LibraryFont) => getPreparedFont(id));
  const release = subscribeFontReady(measured);
  await Promise.all([prepareLibraryFonts([file, file]), prepareLibraryFonts([file])]);
  release();
  expect(measured).toHaveReturnedWith(metadata);
  await prepareLibraryFonts([file]);
  expect(asset).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
  expect(getPreparedFont(file)).toEqual(metadata);
  vi.stubGlobal('document', { fonts: new Set() });
  expect(getPreparedFont(file)).toBeUndefined();
  await prepareLibraryFonts([file]);
  expect(load).toHaveBeenCalledTimes(2);
  expect(measured).toHaveBeenCalledOnce();
});

it('does not turn a raster cache into permission to redistribute', async () => {
  await prepareLibraryFonts([file, local]);
  await expect(prepareLibraryFonts([file], { strict: true, portable: true })).rejects.toThrow(
    LibraryFontUnavailable
  );
  await expect(prepareLibraryFonts([local], { strict: true, portable: true })).rejects.toThrow(
    LibraryFontUnavailable
  );
  expect(system).toHaveBeenCalledOnce();
  system.mockResolvedValueOnce({ id: 'another-version', bytes, metadata });
  await expect(prepareLibraryFonts([local], { strict: true })).rejects.toThrow(
    LibraryFontUnavailable
  );
  asset.mockRejectedValueOnce(new Error('missing'));
  await expect(prepareLibraryFonts([file], { strict: true })).rejects.toThrow(
    LibraryFontUnavailable
  );
  asset.mockResolvedValueOnce({ row: { metadata, license: 'Allowed' }, bytes });
  await expect(prepareLibraryFonts([file], { portable: true })).resolves.toBeUndefined();
});

it('keeps failure recoverable and propagates abort during a shared load', async () => {
  load.mockRejectedValueOnce(new Error('refused'));
  await prepareLibraryFonts([file]);
  expect(getPreparedFont(file)).toBeUndefined();
  const controller = new AbortController();
  const gate = Promise.withResolvers<object>();
  load.mockReturnValueOnce(gate.promise);
  const first = prepareLibraryFonts([file], { signal: controller.signal });
  const second = prepareLibraryFonts([file]);
  controller.abort();
  gate.resolve({});
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await second;
  expect(getPreparedFont(file)).toEqual(metadata);
});

it('loads both bundled subsets, with no registration after partial failure', async () => {
  const request = vi.fn(async () => new Response(new Uint8Array([0])));
  vi.stubGlobal('fetch', request);
  load.mockRejectedValueOnce(new Error('bad subset'));
  await expect(prepareLibraryFonts(['face-literata'], { strict: true })).rejects.toThrow();
  expect(document.fonts.size).toBe(0);
  expect(request).toHaveBeenCalledWith('/gallery-fonts/literata-cyrillic-wght-normal.woff2');
  expect(request).toHaveBeenCalledWith('/gallery-fonts/literata-latin-wght-normal.woff2');
  expect(getPreparedFont('face-literata')).toBeUndefined();
});

it('retries the bundled handwriting face after an unavailable script subset', async () => {
  const request = vi.fn(async () => new Response(new Uint8Array([0])));
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', request);
  await expect(prepareLibraryFonts(['face-marck'], { strict: true })).rejects.toThrow();
  expect(document.fonts.size).toBe(0);
  await prepareLibraryFonts(['face-marck'], { strict: true });
  expect(request).toHaveBeenCalledWith('/fonts/marck-script-cyrillic-400-normal.woff2');
  expect(document.fonts.size).toBe(2);
});
