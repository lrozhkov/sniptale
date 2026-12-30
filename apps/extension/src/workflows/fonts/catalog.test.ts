import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import {
  catalog,
  selectFont,
  changeFile,
  setFavorite,
  fontName,
  readMode,
  saveMode,
  availableFiles,
} from './catalog';
import { beginFontImport } from './import';
import { FONT_FILE_LIMIT } from '../../features/fonts/types';

const { list, read, publish, find, update, write, cleanup } = vi.hoisted(() => ({
  cleanup: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  write: vi.fn(),
  list: vi.fn(),
  read: vi.fn(),
  publish: vi.fn(),
}));
vi.mock('../../features/fonts/system', () => ({ listSystemFonts: list, readSystemFont: read }));
vi.mock('../../composition/persistence/font-library/cleanup', () => ({
  cleanupRetiredFonts: cleanup,
}));
vi.mock('../../composition/persistence/font-library/store', () => ({
  fontFavorites: async () => [],
  storedFonts: async () => [
    { key: 'face-file-a', metadata: { embedding: true }, license: '' },
    { key: 'face-file-b', metadata: { embedding: true }, license: 'Notice' },
    { key: 'face-file-c', metadata: { embedding: false }, license: 'Notice' },
  ],
  beginFontPublication: () => ({ current: () => true, publish }),
  storedFont: find,
  updateFont: update,
  beginFontPreference: () => write,
  readFontMode: async () => true,
}));

it('never enumerates or reads installed fonts for portable projects', async () => {
  const rows = await catalog(true);
  expect(rows.entries.filter((font) => font.source === 'file')).toMatchObject([
    { id: 'face-file-b' },
  ]);
  await expect(
    selectFont(
      {
        family: 'Test',
        style: '',
        fullName: 'Test',
        postscriptName: 'Test',
        minWeight: 400,
        maxWeight: 400,
        italic: false,
        source: 'system',
      },
      true
    )
  ).rejects.toThrow();
  expect(list).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it('refuses oversized files, active content and forged MIME types without publication', async () => {
  const uploadFont = beginFontImport();
  const oversized = { size: FONT_FILE_LIMIT + 1, arrayBuffer: vi.fn() };
  expect(await uploadFont(oversized as unknown as File)).toBe('tooLarge');
  expect(oversized.arrayBuffer).not.toHaveBeenCalled();
  const fake = new File(['<script>alert(0)</script>'], 'Fake.woff2', { type: 'font/woff2' });
  expect(await uploadFont(fake)).toBe('invalid');
  expect(publish).not.toHaveBeenCalled();
});

it('admits a decoded file only with its matching suffix and reports write refusal', async () => {
  const uploadFont = beginFontImport();
  const data = await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2');
  const valid = new File([new Uint8Array(data)], 'Example.WOFF2');
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  try {
    expect(await uploadFont(new File([new Uint8Array(data)], 'wrong.ttf'))).toBe('invalid');
    publish.mockRejectedValueOnce(new Error('quota')).mockResolvedValueOnce('added');
    expect(await uploadFont(valid)).toBe('failed');
    expect(await uploadFont(valid)).toBe('added');
    expect(publish).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('refuses stale choices and scopes rights, favorites and modes to their identities', async () => {
  list.mockResolvedValue([]);
  expect((await catalog(false)).entries.some((row) => row.source === 'file')).toBe(true);
  const entry = {
    ...(await availableFiles())[0]!,
    id: `face-file-${'a'.repeat(64)}` as const,
    incarnation: 'first',
  };
  find.mockResolvedValue({ incarnation: 'second', metadata: { family: 'Updated' } });
  await expect(selectFont(entry, false)).rejects.toThrow();
  expect(await fontName(entry.id)).toBe('Updated');
  expect(await fontName('face-marck')).toBe('Marck Script');
  await changeFile(entry, { license: '' });
  expect(cleanup).not.toHaveBeenCalled();
  cleanup.mockRejectedValueOnce(new Error('Unavailable history'));
  await changeFile(entry, { retired: true });
  await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
  expect(update).toHaveBeenCalledWith(entry.id, 'first', { retired: true });
  const star = await setFavorite(entry);
  expect(write).toHaveBeenCalledWith('star:' + entry.id, true);
  await setFavorite(entry, star);
  expect(write).toHaveBeenCalledWith('star:' + entry.id, false);
  await saveMode('image', true);
  expect(write).toHaveBeenCalledWith('mode:image', true);
  expect(await readMode('image')).toBe(true);
});

it('prepares the selected bundled face and returns its real weight range', async () => {
  const { bundledFonts } = await import('./catalog');
  const entry = bundledFonts.find((row) => row.id === 'face-literata')!;
  vi.stubGlobal('document', { fonts: new Set() });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array([0])));
  try {
    await expect(selectFont(entry, true)).resolves.toMatchObject({
      id: entry.id,
      info: { minWeight: 200, maxWeight: 900 },
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
