import { cloneDrawingToolDefaults, parseDrawingToolPreferences } from './parser';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  createDefaultDrawingToolDefaults,
  type DrawingToolDefaults,
} from '../../../../features/drawing/public';
import { browserStorage } from '../../infrastructure/browser-storage';
import {
  DRAWING_TOOL_PREFERENCES_STORAGE_KEY,
  loadDrawingToolPreferences,
  saveDrawingToolPreferences,
  subscribeToDrawingToolPreferences,
} from './index';

const fallback = createDefaultDrawingToolDefaults();
const customized = {
  ...fallback,
  pencil: { color: '#123456', width: 16 },
  marker: { color: '#abcdef', opacity: 1, width: 44 },
  shape: { color: '#112233', fillColor: '#abcdef80', kind: 'triangle' as const, width: 8 },
  arrow: {
    color: '#445566',
    design: 'freehand' as const,
    drawFromTip: true,
    dynamicWidth: false,
    width: 24,
  },
  text: {
    backgroundColor: '#fedcba80',
    color: '#010203',
    fontFamily: 'serif' as const,
    fontSize: 36,
  },
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({});
});

it('uses caller defaults without writing when preferences are missing', async () => {
  const write = vi.spyOn(browserStorage.local, 'set');

  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(fallback);
  expect(write).not.toHaveBeenCalled();
});

it('restores every tool parameter but has no active-tool field', async () => {
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, defaults: customized },
  });

  const restored = await loadDrawingToolPreferences(fallback);
  expect(restored).toEqual(customized);
  expect(restored).not.toHaveProperty('activeTool');
});

it('round trips alpha colors for every drawing tool and preserves opaque legacy defaults', async () => {
  const translucent = {
    ...customized,
    pencil: { ...customized.pencil, color: '#12345600' },
    marker: { ...customized.marker, color: '#abcdef80' },
    shape: { ...customized.shape, color: '#1122337f' },
    arrow: { ...customized.arrow, color: '#445566cc' },
    text: { ...customized.text, color: '#01020340' },
  };
  const set = vi.spyOn(browserStorage.local, 'set').mockResolvedValue(undefined);
  await expect(saveDrawingToolPreferences(translucent, fallback)).resolves.toBe('applied');
  expect(set).toHaveBeenCalledWith(
    expect.objectContaining({
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, defaults: translucent },
    }),
    expect.anything()
  );
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, defaults: translucent },
  });
  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(translucent);
  await expect(loadDrawingToolPreferences(customized)).resolves.toEqual(translucent);
});

it('loads legacy preferences without blur and validates persisted blur levels', async () => {
  const { blur: _blur, ...legacy } = customized;
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 1, defaults: legacy },
  });
  await expect(loadDrawingToolPreferences(fallback)).resolves.toMatchObject({
    ...legacy,
    blur: { amount: 20 },
  });
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
      schemaVersion: 1,
      defaults: { ...customized, blur: { amount: 99 } },
    },
  });
  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(fallback);
});

it('loads older arrow preferences without a direction field and rejects malformed direction', async () => {
  const oldArrow = { ...customized.arrow };
  delete (oldArrow as { drawFromTip?: boolean }).drawFromTip;
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
      schemaVersion: 1,
      defaults: { ...customized, arrow: oldArrow },
    },
  });
  await expect(loadDrawingToolPreferences(fallback)).resolves.toMatchObject({
    arrow: { drawFromTip: false },
  });

  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
      schemaVersion: 1,
      defaults: { ...customized, arrow: { ...customized.arrow, drawFromTip: 'yes' } },
    },
  });
  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(fallback);
});

it('normalizes the removed parallelogram creation preference without losing other settings', async () => {
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
      schemaVersion: 1,
      defaults: { ...customized, shape: { ...customized.shape, kind: 'parallelogram' } },
    },
  });

  await expect(loadDrawingToolPreferences(fallback)).resolves.toMatchObject({
    pencil: customized.pencil,
    shape: { ...customized.shape, kind: 'rectangle' },
  });
});

it('writes a validated versioned snapshot through the local persistence owner', async () => {
  const write = vi.spyOn(browserStorage.local, 'set').mockResolvedValue(undefined);

  await expect(saveDrawingToolPreferences(customized, fallback)).resolves.toBe('applied');
  expect(write).toHaveBeenCalledWith(
    {
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
        schemaVersion: 1,
        defaults: customized,
      },
    },
    expect.any(Object)
  );
});

it('rejects malformed or newer stored state instead of blindly overwriting it', async () => {
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { schemaVersion: 99, defaults: customized },
  });
  const write = vi.spyOn(browserStorage.local, 'set');

  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(fallback);
  await expect(saveDrawingToolPreferences(customized, fallback)).resolves.toBe('rejected');
  expect(write).not.toHaveBeenCalled();
});

it('rebases disjoint stale-context patches onto the latest authoritative preferences', async () => {
  let stored: unknown = { schemaVersion: 1, defaults: customized };
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: stored,
  }));
  vi.spyOn(browserStorage.local, 'set').mockImplementation(async (record) => {
    stored = record[DRAWING_TOOL_PREFERENCES_STORAGE_KEY];
  });
  const first = saveDrawingToolPreferences(
    { pencil: { ...customized.pencil, width: 8 } },
    customized
  );
  const second = saveDrawingToolPreferences(
    { marker: { ...customized.marker, opacity: 0.6 } },
    customized
  );

  await expect(Promise.all([first, second])).resolves.toEqual(['applied', 'applied']);
  expect(stored).toMatchObject({
    defaults: { pencil: { width: 8 }, marker: { opacity: 0.6 } },
  });
});

it('recovers the mutation queue after a storage write failure', async () => {
  const write = vi
    .spyOn(browserStorage.local, 'set')
    .mockRejectedValueOnce(new Error('storage failed'))
    .mockResolvedValue(undefined);

  await expect(saveDrawingToolPreferences(customized, fallback)).rejects.toThrow('storage failed');
  await expect(saveDrawingToolPreferences(customized, fallback)).resolves.toBe('applied');
  expect(write).toHaveBeenCalledTimes(2);
});

it('observes only valid local changes for the drawing preference key', () => {
  const unsubscribe = vi.fn();
  vi.spyOn(browserStorage, 'canObserveChanges').mockReturnValue(true);
  const subscribe = vi.spyOn(browserStorage, 'subscribeToChanges').mockReturnValue(unsubscribe);
  const listener = vi.fn();
  const stop = subscribeToDrawingToolPreferences(fallback, listener);
  const storageListener = subscribe.mock.calls[0]?.[0];

  storageListener?.({ unrelated: { newValue: true } }, 'local');
  storageListener?.(
    {
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
        newValue: { schemaVersion: 1, defaults: customized },
      },
    },
    'sync'
  );
  storageListener?.(
    {
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
        newValue: { schemaVersion: 99, defaults: customized },
      },
    },
    'local'
  );
  storageListener?.(
    {
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
        newValue: { schemaVersion: 1, defaults: { ...customized, text: null } },
      },
    },
    'local'
  );
  storageListener?.(
    {
      [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: {
        newValue: { schemaVersion: 1, defaults: customized },
      },
    },
    'local'
  );
  storageListener?.({ [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: { newValue: undefined } }, 'local');

  expect(listener).toHaveBeenCalledTimes(2);
  expect(listener).toHaveBeenNthCalledWith(1, customized);
  expect(listener).toHaveBeenNthCalledWith(2, fallback);
  stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('reads legacy preferences without simplify and preserves remembered inactive settings', () => {
  const { simplify: omitted, ...legacy } = customized;
  expect(omitted).toBeDefined();
  const restored = parseDrawingToolPreferences({ schemaVersion: 1, defaults: legacy }, fallback);
  expect(restored.unsafeForWrite).toBe(false);
  expect(restored.defaults.simplify).toEqual(fallback.simplify);
  const defaults = {
    ...customized,
    simplify: {
      ...fallback.simplify,
      automatic: false,
      content: 'all' as const,
      manualKind: 'image' as const,
      sensitivity: 90 as const,
      thickness: 0.65 as const,
      lineSpacing: 2 as const,
      textPattern: 'random' as const,
      textAlign: 'right' as const,
      color: '#123456',
    },
  };
  const parsed = parseDrawingToolPreferences({ schemaVersion: 1, defaults }, fallback);
  expect(parsed).toEqual({ defaults, unsafeForWrite: false });
  const cloned = cloneDrawingToolDefaults(parsed.defaults);
  expect(cloned).toEqual(defaults);
  expect(cloned.simplify).not.toBe(parsed.defaults.simplify);
});
it.each([
  null,
  {},
  { ...fallback.simplify, sensitivity: 100 },
  { ...fallback.simplify, automatic: 'true' },
])('refuses malformed supplied simplify preferences %j', (simplify) => {
  const parsed = parseDrawingToolPreferences(
    { schemaVersion: 1, defaults: { ...customized, simplify } },
    fallback
  );
  expect(parsed.unsafeForWrite).toBe(true);
  expect(parsed.defaults).toEqual(fallback);
});

it('serializes simplify patches over fresh defaults and preserves inactive branches', async () => {
  let stored: { schemaVersion: number; defaults: DrawingToolDefaults } = {
    schemaVersion: 1,
    defaults: customized,
  };
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: stored,
  }));
  const set = vi.spyOn(browserStorage.local, 'set').mockImplementation(async (items) => {
    const parsed = parseDrawingToolPreferences(
      items[DRAWING_TOOL_PREFERENCES_STORAGE_KEY],
      fallback
    );
    expect(parsed.unsafeForWrite).toBe(false);
    stored = { schemaVersion: 1, defaults: parsed.defaults };
  });
  const results = await Promise.all([
    saveDrawingToolPreferences({ simplify: { automatic: false, manualKind: 'image' } }, fallback),
    saveDrawingToolPreferences({ simplify: { sensitivity: 90, content: 'all' } }, fallback),
  ]);
  expect(results).toEqual(['applied', 'applied']);
  expect(set).toHaveBeenCalledTimes(2);
  expect(stored.defaults.simplify).toEqual({
    ...fallback.simplify,
    automatic: false,
    manualKind: 'image',
    sensitivity: 90,
    content: 'all',
  });
  await expect(
    saveDrawingToolPreferences({ simplify: { color: 'url(remote)' } }, fallback)
  ).resolves.toBe('rejected');
  expect(set).toHaveBeenCalledTimes(2);
  expect(stored.defaults.pencil).toEqual(customized.pencil);
});

it('round-trips the optional cleanup preference without changing legacy defaults', () => {
  const clean = { ...customized, blur: { amount: 6, clean: true } };
  expect(parseDrawingToolPreferences({ schemaVersion: 1, defaults: clean }, fallback)).toEqual({
    defaults: clean,
    unsafeForWrite: false,
  });
  expect(
    parseDrawingToolPreferences(
      { schemaVersion: 1, defaults: { ...clean, blur: { amount: 6, clean: 'yes' } } },
      fallback
    )
  ).toEqual({ defaults: fallback, unsafeForWrite: true });
});

it('rebases cleanup and disjoint stale-context patches without discarding inactive settings', async () => {
  let stored: unknown = { schemaVersion: 1, defaults: customized };
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({
    [DRAWING_TOOL_PREFERENCES_STORAGE_KEY]: stored,
  }));
  vi.spyOn(browserStorage.local, 'set').mockImplementation(async (value) => {
    stored = value[DRAWING_TOOL_PREFERENCES_STORAGE_KEY];
  });
  const result = await Promise.all([
    saveDrawingToolPreferences({ blur: { clean: true } }, fallback),
    saveDrawingToolPreferences({ pencil: { width: 8 } }, fallback),
  ]);
  expect(result).toEqual(['applied', 'applied']);
  await expect(loadDrawingToolPreferences(fallback)).resolves.toMatchObject({
    blur: { amount: customized.blur.amount, clean: true },
    pencil: { width: 8 },
    simplify: customized.simplify,
    marker: customized.marker,
  });
});

it('round trips custom drawing sizes and independent input modes without changing legacy presets', async () => {
  const defaults = {
    ...customized,
    pencil: { ...customized.pencil, width: 13, manual: true },
    marker: {
      ...customized.marker,
      width: 101,
      color: '#abcdef78',
      manual: false,
      manualOpacity: true,
    },
    text: { ...customized.text, fontSize: 113, manual: true },
    shape: { ...customized.shape, width: 7, manual: true },
    arrow: { ...customized.arrow, width: 12, manual: false },
    blur: { amount: 11, manual: true, clean: false },
  };
  const write = vi.spyOn(browserStorage.local, 'set').mockResolvedValue(undefined);
  await expect(saveDrawingToolPreferences(defaults, fallback)).resolves.toBe('applied');
  vi.mocked(browserStorage.local.get).mockResolvedValue(write.mock.calls[0]![0]);
  await expect(loadDrawingToolPreferences(fallback)).resolves.toEqual(defaults);
  for (const width of [0, 1.5, 65, Number.NaN]) {
    expect(
      parseDrawingToolPreferences(
        { schemaVersion: 1, defaults: { ...defaults, pencil: { ...defaults.pencil, width } } },
        fallback
      ).unsafeForWrite
    ).toBe(true);
  }
});

it('protects invalid input modes and restores the previous toolbar blur range', () => {
  for (const patch of [{ manual: 1 }, { manualOpacity: 'off' }]) {
    const defaults = { ...customized, marker: { ...customized.marker, ...patch } };
    expect(
      parseDrawingToolPreferences({ schemaVersion: 1, defaults }, fallback).unsafeForWrite
    ).toBe(true);
  }
  const defaults = { ...customized, blur: { amount: 60, manual: true } };
  expect(parseDrawingToolPreferences({ schemaVersion: 1, defaults }, fallback)).toEqual({
    unsafeForWrite: false,
    defaults: { ...defaults, blur: { amount: 25, manual: true } },
  });
});
