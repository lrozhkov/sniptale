import { readFile } from 'node:fs/promises';
import { openDB } from 'idb';
import { expect, it, vi } from 'vitest';
import { createVectorLibraryTestHarness } from '../../composition/persistence/vector-elements/test-support';
import * as core from '../../composition/persistence/infrastructure/indexed-db/core';
import { storedFonts, updateFont } from '../../composition/persistence/font-library/store';
import * as system from '../../features/fonts/system';
import { setFavorite, saveMode, type FontEntry } from './catalog';
import { beginFontImport } from './import';

it('refuses a grant revoked during font decoding and permits a fresh import', async () => {
  const harness = await createVectorLibraryTestHarness(openDB);
  vi.spyOn(core, 'capturePreparedDatabase').mockReturnValue(harness.db);
  const decoding = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        decoding.resolve();
        await resume.promise;
        return this;
      }
    }
  );
  try {
    const data = new Uint8Array(
      await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2')
    );
    const file = new File([data], 'face.woff2');
    let allowed = true;
    const refusal = new Error('stale');
    const check = () => {
      if (!allowed) throw refusal;
    };
    const pending = beginFontImport()(file, check);
    await decoding.promise;
    allowed = false;
    resume.resolve();
    await expect(pending).rejects.toBe(refusal);
    expect(await harness.db.count('font_library')).toBe(0);
    expect(await harness.db.count('asset_refs')).toBe(0);
    allowed = true;
    expect(await beginFontImport()(file, check)).toBe('added');
    expect(await storedFonts()).toHaveLength(1);
  } finally {
    harness.close();
    vi.restoreAllMocks();
  }
});

it('refuses a late import after hiding a face in the same profile until a new command', async () => {
  const harness = await createVectorLibraryTestHarness(openDB);
  vi.spyOn(core, 'capturePreparedDatabase').mockReturnValue(harness.db);
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  try {
    const data = new Uint8Array(
      await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2')
    );
    const file = new File([data], 'face.woff2');
    expect(await beginFontImport()(file)).toBe('added');
    const original = (await storedFonts())[0]!;
    const reading = Promise.withResolvers<ArrayBuffer>();
    const read = vi.spyOn(file, 'arrayBuffer').mockReturnValueOnce(reading.promise);
    const batch = beginFontImport();
    const pending = batch(file);
    expect(read).toHaveBeenCalledOnce();
    await updateFont(original.key, original.incarnation, { retired: true });
    reading.resolve(data.buffer);
    expect(await pending).toBe('failed');
    expect(await batch(file)).toBe('failed');
    expect(await storedFonts()).toEqual([]);
    expect(await beginFontImport()(file)).toBe('restored');
    expect(await storedFonts()).toHaveLength(1);
  } finally {
    harness.close();
    vi.restoreAllMocks();
  }
});

it('rejects a pending system favorite and queued mode after erasure, then admits new commands', async () => {
  let harness = await createVectorLibraryTestHarness(openDB);
  const current = vi.spyOn(core, 'capturePreparedDatabase').mockReturnValue(harness.db);
  const gate = Promise.withResolvers<void>();
  const font: FontEntry = {
    source: 'system',
    postscriptName: 'Test',
    family: 'Test',
    fullName: 'Test',
    style: 'Regular',
    minWeight: 400,
    maxWeight: 400,
    italic: false,
  };
  const id = `face-system-54657374-${'a'.repeat(64)}` as const;
  const reader = vi.spyOn(system, 'readSystemFont').mockImplementation(async () => {
    await gate.promise;
    return {
      id,
      bytes: new ArrayBuffer(4),
      metadata: { ...font, format: 'ttf', embedding: false, notice: '' },
    };
  });
  try {
    const pending = Promise.allSettled([setFavorite(font), saveMode('image', true, gate.promise)]);
    expect(reader).toHaveBeenCalledOnce();
    harness.close();
    harness = await createVectorLibraryTestHarness(openDB);
    current.mockReturnValue(harness.db);
    gate.resolve();
    expect((await pending).map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
    expect(await harness.db.count('font_library')).toBe(0);
    expect(await setFavorite(font)).toBe(id);
    await saveMode('image', true);
    expect(await harness.db.getAllKeys('font_library')).toEqual(['mode:image', 'star:' + id]);
  } finally {
    harness.close();
    vi.restoreAllMocks();
  }
});

it('refuses late decoding and the rest of the batch after erasure, then admits a new command', async () => {
  let harness = await createVectorLibraryTestHarness(openDB);
  const current = vi.spyOn(core, 'capturePreparedDatabase');
  const data = new Uint8Array(
    await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2')
  );
  const delayed = new File([data], 'one.woff2');
  const next = new File([data], 'two.woff2');
  const nextRead = vi.spyOn(next, 'arrayBuffer');
  const reading = Promise.withResolvers<ArrayBuffer>();
  const firstRead = vi.spyOn(delayed, 'arrayBuffer').mockReturnValue(reading.promise);
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  try {
    current.mockReturnValue(null);
    const cold = beginFontImport();
    current.mockReturnValue(harness.db);
    expect(await cold(next)).toBe('cancelled');
    const upload = beginFontImport();
    const pending = upload(delayed);
    expect(firstRead).toHaveBeenCalledOnce();
    harness.close();
    harness = await createVectorLibraryTestHarness(openDB);
    vi.stubGlobal(
      'FontFace',
      class {
        async load() {
          return this;
        }
      }
    );
    current.mockReturnValue(harness.db);
    reading.resolve(data.buffer);
    expect(await pending).toBe('cancelled');
    expect(await upload(next)).toBe('cancelled');
    expect(nextRead).not.toHaveBeenCalled();
    expect(await harness.db.count('font_library')).toBe(0);
    expect(await harness.db.count('asset_refs')).toBe(0);
    expect(await beginFontImport()(next)).toBe('added');
    expect(await harness.db.count('font_library')).toBe(1);
  } finally {
    harness.close();
    vi.restoreAllMocks();
  }
});
