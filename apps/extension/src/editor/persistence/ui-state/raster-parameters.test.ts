import { afterEach, expect, it, vi } from 'vitest';
import { runWithPersistentDataErasureBarrier } from '../../../composition/persistence/infrastructure/mutation-barrier';
import { browserStorage } from '../../../composition/persistence/infrastructure/browser-storage';
import { rasterParameterPreferences as prefs } from './raster-parameters';
afterEach(() => {
  vi.restoreAllMocks();
});
it('ignores malformed values and reads without writes', async () => {
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    sniptale_editor_raster_parameters: {
      values: {
        hardness: 101,
        grow: -1,
        tolerance: 4.2,
        brushSize: 512,
        contiguous: false,
        color: 'red',
      },
      quick: { hardness: true, grow: 'yes' },
    },
  });
  const save = vi.spyOn(browserStorage.local, 'set');
  await expect(prefs.load()).resolves.toEqual({
    values: { brushSize: 512, contiguous: false },
    quick: { hardness: true },
  });
  expect(save).not.toHaveBeenCalled();
});
it('merges independent updates and retries failed writes', async () => {
  let stored: Record<string, unknown> = {};
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => stored);
  vi.spyOn(browserStorage.local, 'set')
    .mockRejectedValueOnce(new Error('busy'))
    .mockImplementation(async (patch) => {
      stored = { ...stored, ...patch };
    });
  await expect(prefs.save({ values: { grow: 3 } })).rejects.toThrow('busy');
  await Promise.all([
    prefs.save({ values: { grow: 3 } }),
    prefs.save({ quick: { brushSize: true } }),
    prefs.save({ values: { tolerance: 0, contiguous: false } }),
  ]);
  await expect(prefs.load()).resolves.toEqual({
    values: { grow: 3, tolerance: 0, contiguous: false },
    quick: { brushSize: true },
  });
});

it('refuses writes during erasure and accepts a new change afterwards', async () => {
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({});
  const write = vi.spyOn(browserStorage.local, 'set').mockResolvedValue(undefined);
  let pending: Promise<void> | undefined;
  await runWithPersistentDataErasureBarrier(() => {
    pending = prefs.save({ values: { grow: 1 } });
  });
  await expect(pending).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
  await prefs.save({ values: { grow: 2 } });
  expect(write).toHaveBeenCalledOnce();
});
