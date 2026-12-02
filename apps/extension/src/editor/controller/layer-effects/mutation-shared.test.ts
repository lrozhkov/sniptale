import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Canvas, FabricImage, Rect, type FabricObject } from 'fabric';

const mocks = vi.hoisted(() => ({
  applyEditorRasterEffects: vi.fn(),
  buildRasterizedSourceState: vi.fn((source, object) => ({
    source,
    syncedFrom: object.sniptaleId,
  })),
  createRasterizedEditorImage: vi.fn(async () => ({
    sniptaleId: 'replacement',
    sniptaleType: 'image',
  })),
  findObjectById: vi.fn(),
  isEditorRasterLayerType: vi.fn((type: string) => type === 'image' || type === 'source-image'),
  isEditorRasterObject: vi.fn((_object: unknown) => true),
  prepareSharedSourceFilters: vi.fn(),
  rasterizeEditorObjects: vi.fn(() => ({
    bounds: { left: 10, top: 20 },
    dataUrl: 'data:image/png;base64,replacement',
  })),
}));

vi.mock('../document/layers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../document/layers')>()),
  findObjectById: mocks.findObjectById,
}));

vi.mock('./filters', () => ({
  applyEditorRasterEffects: mocks.applyEditorRasterEffects,
  isEditorRasterObject: mocks.isEditorRasterObject,
  previewEditorRasterEffects: vi.fn(),
  syncEditorRasterEffects: vi.fn(),
}));

vi.mock('./rasterize/source-state', () => ({
  buildRasterizedSourceState: mocks.buildRasterizedSourceState,
}));

vi.mock('./shared-source-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shared-source-filter')>()),
  prepareSharedSourceFilters: mocks.prepareSharedSourceFilters,
}));

vi.mock('./rasterize/image-object', () => ({
  createRasterizedEditorImage: mocks.createRasterizedEditorImage,
}));

vi.mock('./rasterize/layer-type', () => ({
  isEditorRasterLayerType: mocks.isEditorRasterLayerType,
}));

vi.mock('./rasterize/render-data', () => ({
  rasterizeEditorObjects: mocks.rasterizeEditorObjects,
}));

import {
  applyRasterEffectsToObject,
  commitLayerMutation,
  ensureRasterObject,
  getEditableObject,
  getRasterEffectObject,
  upsertEditorRasterEffect,
} from './mutation-shared';
import { runEditorDocumentTransition } from '../history/transition-queue';
import type { EditorRasterEffect } from '../../../features/editor/document/effects';

function createContext() {
  const canvas = {
    add: vi.fn(),
    getObjects: vi.fn(() => [{ sniptaleId: 'vector-layer' }]),
    moveObjectTo: vi.fn(),
    remove: vi.fn(),
    requestRenderAll: vi.fn(),
    setActiveObject: vi.fn(),
  };

  return {
    canvas,
    commitHistory: vi.fn(),
    createLayerMutationToken: vi.fn(() => 1),
    isLayerMutationTokenCurrent: vi.fn(() => true),
    prepareObject: vi.fn(),
    sendFrameObjectsToBack: vi.fn(),
    setSource: vi.fn(),
    source: { id: 'source' },
    syncRuntimeState: vi.fn(),
  };
}

function createVectorObject(overrides: Record<string, unknown> = {}) {
  return {
    sniptaleId: 'vector-layer',
    sniptaleLabel: 'Vector Layer',
    sniptaleLocked: false,
    sniptaleType: 'rectangle',
    visible: true,
    ...overrides,
  };
}

describe('editor-controller layer-effects mutation-shared', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  runEditableObjectSuite();
  runRasterizeCommitSuite();
  runExistingRasterSuite();
  runFailureBranchesSuite();
  runSourceReplacementSuite();
});

function runEditableObjectSuite() {
  it('finds editable objects and upserts raster effects by id', () => {
    mocks.findObjectById
      .mockReturnValueOnce({ sniptaleId: 'layer-1' })
      .mockReturnValueOnce({ sniptaleId: 'locked', sniptaleLocked: true });

    expect(getEditableObject({} as never, 'layer-1')).toEqual({ sniptaleId: 'layer-1' });
    expect(getEditableObject({} as never, 'locked')).toBeNull();
    expect(getEditableObject(null, 'missing')).toBeNull();
    expect(
      upsertEditorRasterEffect([{ amount: 0.2, enabled: true, id: 'brightness' }], {
        amount: 0.4,
        enabled: true,
        id: 'brightness',
      })
    ).toEqual([{ amount: 0.4, enabled: true, id: 'brightness' }]);
  });
}

function runRasterizeCommitSuite() {
  it('rasterizes non-raster objects and commits raster effect mutations', async () => {
    const context = createContext();
    const vectorObject = createVectorObject();
    const rasterObject = { sniptaleId: 'image-layer' };

    const replacement = await ensureRasterObject(context as never, vectorObject as never, 1);
    applyRasterEffectsToObject(
      context as never,
      rasterObject as never,
      [{ amount: 0.3, enabled: true, id: 'brightness' }],
      context.canvas as never
    );
    commitLayerMutation(context as never, context.canvas as never);

    expect(replacement).toEqual({ sniptaleId: 'replacement', sniptaleType: 'image' });
    expect(context.prepareObject).toHaveBeenCalled();
    expect(context.canvas.remove).toHaveBeenCalledWith(vectorObject);
    expect(context.canvas.add).toHaveBeenCalled();
    expect(context.setSource).not.toHaveBeenCalled();
    expect(mocks.applyEditorRasterEffects).toHaveBeenCalledWith(rasterObject, [
      { amount: 0.3, enabled: true, id: 'brightness' },
    ]);
    expect(context.commitHistory).toHaveBeenCalled();
    expect(context.syncRuntimeState).toHaveBeenCalled();
  });
}

function runExistingRasterSuite() {
  it('returns the original object for raster layers and ignores non-raster effect application targets', async () => {
    const context = createContext();
    const rasterObject = { sniptaleId: 'image-layer', sniptaleType: 'image' };
    mocks.isEditorRasterObject.mockReturnValueOnce(false);

    expect(await ensureRasterObject(context as never, rasterObject as never, 1)).toBe(rasterObject);
    applyRasterEffectsToObject(
      context as never,
      rasterObject as never,
      [{ enabled: true, id: 'sepia' }],
      context.canvas as never
    );

    expect(mocks.applyEditorRasterEffects).not.toHaveBeenCalled();
  });
}

function runFailureBranchesSuite() {
  it('returns null when rasterization cannot proceed or a mutation token becomes stale', async () => {
    const context = createContext();
    const vectorObject = createVectorObject();

    mocks.rasterizeEditorObjects.mockReturnValueOnce(null as never);
    expect(
      await ensureRasterObject({ ...context, canvas: null } as never, vectorObject as never, 1)
    ).toBeNull();
    expect(await ensureRasterObject(context as never, vectorObject as never, 1)).toBeNull();

    mocks.rasterizeEditorObjects.mockReturnValueOnce({
      bounds: { left: 1, top: 2 },
      dataUrl: 'data:image/png;base64,replacement',
    });

    expect(
      await ensureRasterObject(
        { ...context, isLayerMutationTokenCurrent: vi.fn(() => false) } as never,
        vectorObject as never,
        1
      )
    ).toBeNull();
  });
}

function runSourceReplacementSuite() {
  it('sends the frame behind replacement source images', async () => {
    const context = createContext();
    mocks.createRasterizedEditorImage.mockResolvedValueOnce({
      sniptaleId: 'source-image',
      sniptaleType: 'source-image',
    });

    await ensureRasterObject(
      context as never,
      createVectorObject({ sniptaleId: 'source-image' }) as never,
      1
    );

    expect(context.sendFrameObjectsToBack).toHaveBeenCalledOnce();
  });
}

it('refuses generic rasterization for managed backgrounds including tile rectangles', async () => {
  vi.clearAllMocks();
  const context = createContext();
  const background = { sniptaleRole: 'background', sniptaleType: 'background' };
  expect(await ensureRasterObject(context as never, background as never, 1)).toBeNull();
  expect(mocks.rasterizeEditorObjects).not.toHaveBeenCalled();
  expect(mocks.createRasterizedEditorImage).not.toHaveBeenCalled();
  expect(context.canvas.remove).not.toHaveBeenCalled();
});

it('preserves the relative order of effects authored before the filter catalog', () => {
  const sepia = { id: 'sepia', enabled: true } as const;
  const brightness = { id: 'brightness', enabled: true, amount: 0.3 } as const;
  const invert = { id: 'invert', enabled: true } as const;
  expect(upsertEditorRasterEffect([sepia, brightness], invert)).toEqual([
    sepia,
    brightness,
    invert,
  ]);
});

it.each(['undo', 'lock', 'accepted'] as const)(
  'rechecks native effect publication after preparation during %s',
  async (change) => {
    const context = createContext();
    const initial: EditorRasterEffect[] = [{ id: 'sepia', enabled: true }];
    const image: FabricImage = Object.assign(Object.create(FabricImage.prototype), {
      sniptaleId: 'image',
      sniptaleType: 'image',
      sniptaleEffects: initial,
      _originalElement: { width: 10, height: 10 },
      removeTexture: vi.fn(),
      set: vi.fn(),
    });
    const canvas: Canvas = Object.assign(Object.create(Canvas.prototype), {
      getObjects: () => [image],
      requestRenderAll: vi.fn(),
    });
    const bloom: EditorRasterEffect = {
      id: 'bloom',
      enabled: true,
      intensity: 1,
      threshold: 0.5,
      gain: 1,
      radius: 8,
    };
    const work = Promise.withResolvers<HTMLCanvasElement>();
    mocks.prepareSharedSourceFilters.mockReturnValueOnce(work.promise);
    const edit = applyRasterEffectsToObject(context as never, image, [bloom], canvas);
    const transition = Promise.withResolvers<void>();
    const undo =
      change === 'undo' ? runEditorDocumentTransition(canvas, () => transition.promise) : undefined;
    if (change === 'lock') image.sniptaleLocked = true;
    const filtered: HTMLCanvasElement = Object.create(null);
    work.resolve(filtered);

    if (change === 'accepted') {
      await edit;
      expect(image.sniptaleEffects).toEqual([bloom]);
      expect(image._filteredEl).toBe(filtered);
      expect(context.commitHistory).toHaveBeenCalledOnce();
    } else {
      await expect(edit).rejects.toMatchObject({ code: 'cancelled' });
      expect(image.sniptaleEffects).toBe(initial);
      expect(context.commitHistory).not.toHaveBeenCalled();
    }
    expect(context.setSource).not.toHaveBeenCalled();
    transition.resolve();
    await undo;
  }
);

it('refuses removal of the last shared filter while an Undo restore is pending', async () => {
  const context = createContext();
  const image: FabricImage = Object.assign(Object.create(FabricImage.prototype), {
    sniptaleEffects: [
      { id: 'bloom', enabled: true, intensity: 1, threshold: 0.5, gain: 1, radius: 8 },
    ],
  });
  const accepted = image.sniptaleEffects;
  const canvas: Canvas = Object.create(Canvas.prototype);
  const restore = Promise.withResolvers<void>();
  const undo = runEditorDocumentTransition(canvas, () => restore.promise);
  try {
    await expect(
      applyRasterEffectsToObject(context as never, image, [], canvas)
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(image.sniptaleEffects).toBe(accepted);
    expect(mocks.applyEditorRasterEffects).not.toHaveBeenCalled();
    expect(context.commitHistory).not.toHaveBeenCalled();
  } finally {
    restore.resolve();
    await undo;
  }
});

it('admits exact content-enabled source and tiled background without changing native locks', () => {
  vi.clearAllMocks();
  const source: FabricImage = Object.create(FabricImage.prototype);
  Object.assign(source, {
    sniptaleId: 'source',
    sniptaleType: 'source-image',
    sniptaleLocked: true,
    sniptaleContentLocked: false,
  });
  const background = new Rect();
  Object.assign(background, {
    sniptaleId: 'background',
    sniptaleType: 'background',
    sniptaleRole: 'background',
    sniptaleBackgroundMode: 'image',
    sniptaleLocked: true,
    sniptaleContentLocked: false,
  });
  const canvas: Canvas = Object.assign(Object.create(Canvas.prototype), {
    getObjects: () => [source, background],
  });
  expect(getRasterEffectObject(canvas, 'source')).toBe(source);
  expect(getRasterEffectObject(canvas, 'background')).toBe(background);
  expect(source.sniptaleLocked).toBe(true);
  expect(background.sniptaleLocked).toBe(true);
  expect(mocks.findObjectById).not.toHaveBeenCalled();
  expect(mocks.applyEditorRasterEffects).not.toHaveBeenCalled();
});

it('keeps the editable vector fallback and refuses inaccessible raster content', () => {
  vi.clearAllMocks();
  const vector = new Rect();
  vector.sniptaleId = 'vector';
  vector.sniptaleType = 'shape';
  const source: FabricImage = Object.create(FabricImage.prototype);
  Object.assign(source, {
    sniptaleId: 'source',
    sniptaleType: 'source-image',
    sniptaleContentLocked: true,
    sniptaleEffects: [{ id: 'brightness', enabled: true, amount: 0.2 }],
  });
  const background = new Rect();
  Object.assign(background, {
    sniptaleId: 'background',
    sniptaleRole: 'background',
    sniptaleBackgroundMode: 'image',
    visible: false,
  });
  const objects: FabricObject[] = [vector, source, background];
  const canvas: Canvas = Object.assign(Object.create(Canvas.prototype), {
    getObjects: () => objects,
  });
  mocks.findObjectById.mockImplementation((_canvas, id: string) =>
    objects.find((object) => object.sniptaleId === id)
  );
  mocks.isEditorRasterObject.mockImplementation((object) => object instanceof FabricImage);
  const accepted = source.sniptaleEffects;
  expect(getRasterEffectObject(canvas, 'vector')).toBe(vector);
  expect(getRasterEffectObject(canvas, 'source')).toBeNull();
  expect(getRasterEffectObject(canvas, 'background')).toBeNull();
  expect(getRasterEffectObject(canvas, 'missing')).toBeNull();
  expect(source.sniptaleEffects).toBe(accepted);
  expect(mocks.applyEditorRasterEffects).not.toHaveBeenCalled();
  mocks.isEditorRasterObject.mockReturnValue(true);
  mocks.findObjectById.mockReset();
});
