import { afterEach, expect, it, vi } from 'vitest';
import {
  listSystemFonts,
  readSystemFont,
  requestSystemAccess,
  systemAccessState,
  systemFontName,
} from './system';

afterEach(() => vi.unstubAllGlobals());

it('requests access only on the explicit settings command', async () => {
  const query = vi.fn(async () => []);
  vi.stubGlobal('window', { queryLocalFonts: query });
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'prompt' }) } });
  expect(await listSystemFonts()).toEqual([]);
  await expect(readSystemFont('Test')).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
  await requestSystemAccess();
  expect(query).toHaveBeenCalledOnce();
});

it('does not request the bytes of installed faces when a menu opens', async () => {
  const blob = vi.fn();
  vi.stubGlobal('window', {
    queryLocalFonts: async () => [
      { family: 'Example', fullName: 'Example', style: 'Regular', postscriptName: 'Test', blob },
    ],
  });
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'granted' }) } });
  expect(await listSystemFonts()).toMatchObject([{ family: 'Example', postscriptName: 'Test' }]);
  expect(blob).not.toHaveBeenCalled();
  expect(systemFontName('face-system-54657374-' + '0'.repeat(64))).toBe('Test');
  expect(systemFontName('face-file-' + 'a'.repeat(64))).toBe('');
});

it('handles denied and unsupported environments without inventory access', async () => {
  vi.stubGlobal('window', {});
  expect(await systemAccessState()).toBe('unavailable');
  const query = vi.fn();
  vi.stubGlobal('window', { queryLocalFonts: query });
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'denied' }) } });
  expect(await listSystemFonts()).toEqual([]);
  expect(query).not.toHaveBeenCalled();
});

it('binds only the requested local face to its version and rejects a missing name', async () => {
  const blob = vi.fn(async () => new Blob([new Uint8Array([5, 6, 7])]));
  const query = vi.fn(async () => [{ postscriptName: 'Test', blob }]);
  vi.stubGlobal('window', { queryLocalFonts: query });
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'granted' }) } });
  const metadata = await import('./metadata');
  const parser = vi.spyOn(metadata, 'inspectFont').mockResolvedValue({
    family: 'Test',
    fullName: 'Test',
    style: 'Regular',
    format: 'ttf',
    embedding: true,
    notice: '',
    minWeight: 400,
    maxWeight: 400,
    italic: false,
  });
  try {
    await expect(readSystemFont('Missing')).rejects.toThrow();
    expect(blob).not.toHaveBeenCalled();
    const first = await readSystemFont('Test');
    expect(systemFontName(first.id)).toBe('Test');
    expect(query).toHaveBeenLastCalledWith({ postscriptNames: ['Test'] });
    blob.mockResolvedValueOnce(new Blob([new Uint8Array([5, 7, 9])]));
    expect((await readSystemFont('Test')).id).not.toEqual(first.id);
  } finally {
    parser.mockRestore();
  }
});
