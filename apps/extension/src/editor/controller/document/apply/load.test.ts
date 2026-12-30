// @vitest-environment jsdom
import { Canvas, FabricImage, Rect } from 'fabric';
import { createCompoundObjectFixture } from '../../../../composition/persistence/document-assets/test-support';
import {
  DEFAULT_EDITOR_FRAME_SETTINGS,
  DEFAULT_EDITOR_IMAGE_SETTINGS,
} from '../../../../features/editor/document/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isFontReady: vi.fn(() => true),
  stopFontRecovery: vi.fn(),
  subscribeFontReady: vi.fn(),
  prepareFonts: vi.fn<() => Promise<void>>(async () => undefined),
  createRichShapeObject: vi.fn(() => ({ sniptaleId: 'rich-object' })),
  ensureEditorSourceLayer: vi.fn(async () => ({ id: 'source' })),
  prepareCanvasForDocumentLoad: vi.fn(),
  renderCanvasAfterDocumentLoad: vi.fn(),
  restoreCanonicalEditorDrawingObjects: vi.fn(),
}));
vi.mock('../../../../workflows/fonts/prepare', () => ({
  prepareLibraryFonts: mocks.prepareFonts,
  getPreparedFont: () =>
    mocks.isFontReady() ? { minWeight: 400, maxWeight: 400, italic: false } : undefined,
  subscribeFontReady: mocks.subscribeFontReady,
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/toast-service')>()),
  showToast: vi.fn(),
}));

vi.mock('../../../objects/rich-shape', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../objects/rich-shape')>()),
  createRichShapeObject: mocks.createRichShapeObject,
}));

vi.mock('../source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../source')>()),
  ensureEditorSourceLayer: mocks.ensureEditorSourceLayer,
}));

vi.mock('../../core/debug', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../core/debug')>()),
  logEditorSourceTrace: vi.fn(),
}));

vi.mock('./canvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./canvas')>()),
  prepareCanvasForDocumentLoad: mocks.prepareCanvasForDocumentLoad,
  renderCanvasAfterDocumentLoad: mocks.renderCanvasAfterDocumentLoad,
}));
vi.mock('../../../drawing/object/canonicalize', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../drawing/object/canonicalize')>()),
  restoreCanonicalEditorDrawingObjects: mocks.restoreCanonicalEditorDrawingObjects,
}));

import { loadPreparedDocumentOnCanvas, restoreRichShapeObjects } from './load';
import {
  createFabricCanvasFixture,
  createTypedTestFixture,
} from '../../../testing/fabric-canvas.test-support';
import type { LoadPreparedDocumentOptions } from './types';
import { createFrameAnnotationProxy } from '../../../frame-annotation/proxy';
import { createDefaultFrameCallout } from '../../../../features/highlighter/frame-annotation/defaults';
import { serializeEditorDrawingMetadata } from '../../../document/import-boundary';
import { CUSTOM_JSON_PROPS } from '../../../document/model/custom-json-props';
import { SnapshotHistory } from '@sniptale/foundation/history/snapshot-history';
import { undoEditorControllerSnapshot } from '../../public-api/document/history';
import { createMockDocument } from '../../instance/bindings/test-fixtures-document';
import { prepareAppliedDocument } from '..';
import type { EditorDocument } from '../../../../features/editor/document/types';
import { EditorCanvas } from '../../../document/canvas-surface/render-region';
import { serializeCanvasObjects } from '../serialization';
import { publishPreparedRasterEffects } from '../../layer-effects/raster-effects';

it('rejects a disguised or invalid contour before replacing the current canvas', async () => {
  const canvas = new Canvas(undefined, { renderOnAddRemove: false });
  const prior = new Rect();
  canvas.add(prior);
  const load = vi.spyOn(canvas, 'loadFromJSON');
  try {
    const data = JSON.stringify({ objects: [createCompoundObjectFixture()] });
    for (const version of [2, 5] as const) {
      const prepared = prepareAppliedDocument(createMockDocument());
      prepared.normalizedDocument.version = version;
      prepared.normalizedDocument.canvasJson =
        version === 2 ? data : data.replace('"union"', '"invalid"');
      await expect(
        loadPreparedDocumentOnCanvas({
          canvas,
          prepared,
          prepareObject: vi.fn(),
          rebuildFrameDecorations: async () => undefined,
          preserveViewport: true,
          zoomLevel: 1,
        })
      ).rejects.toThrow();
      expect(load).not.toHaveBeenCalled();
      expect(canvas.getObjects()[0]).toBe(prior);
    }
  } finally {
    load.mockRestore();
    await canvas.dispose();
  }
});

it('rejects unknown image composition before replacing the current canvas or source', async () => {
  const canvas = new Canvas(undefined, { renderOnAddRemove: false });
  const previous = new FabricImage(document.createElement('canvas'));
  previous.sniptaleType = 'source-image';
  previous.sniptaleId = 'original';
  canvas.add(previous);
  const original = serializeCanvasObjects(canvas);
  const load = vi.spyOn(canvas, 'loadFromJSON');
  try {
    const prepared = prepareAppliedDocument(createMockDocument());
    prepared.normalizedDocument.canvasJson = JSON.stringify({
      objects: [{ type: 'Image', sniptaleType: 'source-image', globalCompositeOperation: 'bad' }],
    });
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas,
        prepared,
        prepareObject: vi.fn(),
        rebuildFrameDecorations: async () => undefined,
        preserveViewport: true,
        zoomLevel: 1,
      })
    ).rejects.toThrow('Invalid editor raster metadata');
    expect(load).not.toHaveBeenCalled();
    expect(canvas.getObjects()[0]).toBe(previous);
    expect(serializeCanvasObjects(canvas)).toBe(original);
  } finally {
    load.mockRestore();
    await canvas.dispose();
  }
});

it('keeps an unchanged source bitmap instead of hydrating it again during history navigation', async () => {
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: false });
  const bitmap = document.createElement('canvas');
  bitmap.width = 2;
  bitmap.height = 2;
  const source = new FabricImage(bitmap, { width: 2, height: 2 });
  source.sniptaleId = 'source-image-layer';
  source.sniptaleType = 'source-image';
  source.sniptaleRole = 'source';
  canvas.add(source);
  const snapshot = {
    ...createMockDocument(),
    sourceImageData: source.getSrc(),
    sourceWidth: 2,
    sourceHeight: 2,
    sourceDisplayWidth: 2,
    sourceDisplayHeight: 2,
    canvasJson: serializeCanvasObjects(canvas),
  };
  const hydrate = vi
    .spyOn(FabricImage, 'fromObject')
    .mockResolvedValue(new FabricImage(bitmap, { width: 2, height: 2 }));
  try {
    await loadPreparedDocumentOnCanvas({
      canvas,
      prepared: prepareAppliedDocument(snapshot),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: async () => undefined,
      preserveViewport: true,
      zoomLevel: 1,
    });
    expect(hydrate).not.toHaveBeenCalled();
    expect(canvas.getObjects()).toContain(source);
    expect(source.getElement()).toBe(bitmap);
  } finally {
    hydrate.mockRestore();
    canvas.destroy();
  }
});

it('keeps the live scene when a retained filter cannot prepare its source pixels', async () => {
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: true });
  const previous = new Rect({ width: 10, height: 10 });
  canvas.add(previous);
  const oversized = document.createElement('canvas');
  oversized.width = 32769;
  oversized.height = 1;
  const effect = {
    id: 'bloom',
    enabled: true,
    intensity: 1,
    threshold: 0.5,
    gain: 1,
    radius: 8,
  } as const;
  const restored = new FabricImage(oversized, { width: 1, height: 1 });
  restored.sniptaleEffects = [effect];
  const hydrate = vi.spyOn(FabricImage, 'fromObject').mockResolvedValue(restored);
  try {
    const snapshot = {
      ...createMockDocument(),
      canvasJson: JSON.stringify({ objects: [{ type: 'Image', sniptaleEffects: [effect] }] }),
    };
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas,
        prepared: prepareAppliedDocument(snapshot),
        prepareObject: vi.fn(),
        rebuildFrameDecorations: async () => undefined,
        zoomLevel: 1,
      })
    ).rejects.toThrow('Invalid raster dimensions');
    expect(canvas.getObjects()).toEqual([previous]);
    expect(canvas.renderOnAddRemove).toBe(true);
  } finally {
    hydrate.mockRestore();
    canvas.destroy();
  }
});

it('keeps the live scene when retained filter projections exceed the document budget', async () => {
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: true });
  const previous = new Rect({ width: 10, height: 10 });
  canvas.add(previous);
  const effect = {
    id: 'bloom',
    enabled: true,
    intensity: 1,
    threshold: 0.5,
    gain: 1,
    radius: 8,
  } as const;
  const restored = Array.from({ length: 4 }, () => {
    const source = document.createElement('canvas');
    source.width = source.height = 6000;
    const image = new FabricImage(source, { width: 1, height: 1 });
    publishPreparedRasterEffects(image, [effect], document.createElement('canvas'));
    return image;
  });
  const hydrate = vi
    .spyOn(FabricImage, 'fromObject')
    .mockImplementation(async () => restored.shift()!);
  try {
    const snapshot = {
      ...createMockDocument(),
      canvasJson: JSON.stringify({
        objects: restored.map(() => ({ type: 'Image', sniptaleEffects: [effect] })),
      }),
    };
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas,
        prepared: prepareAppliedDocument(snapshot),
        prepareObject: vi.fn(),
        rebuildFrameDecorations: async () => undefined,
        zoomLevel: 1,
      })
    ).rejects.toMatchObject({ code: 'resource-limit' });
    expect(canvas.getObjects()).toEqual([previous]);
    expect(canvas.renderOnAddRemove).toBe(true);
  } finally {
    hydrate.mockRestore();
    canvas.destroy();
  }
});

function createPreparedDocument() {
  return {
    canvasSize: { height: 20, width: 30 },
    browserFrame: { enabled: true, title: 'Restored title' },
    normalizedDocument: {
      canvasJson: '{"objects":[]}',
      frame: { backgroundMode: 'color' },
      richShapes: [{ id: 'rich-1', text: { fontFamily: 'sans' } }],
    },
    source: { displayHeight: 20, displayWidth: 30 },
  };
}

describe('document apply load owner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createRichShapeObject.mockReturnValue({ sniptaleId: 'rich-object' });
  });

  it('prepares restored drawing, callout and shape fonts before Fabric measures any object', async () => {
    const delay = Promise.withResolvers<void>();
    mocks.prepareFonts.mockReturnValueOnce(delay.promise);
    const callout = createDefaultFrameCallout();
    callout.style.title.fontFamily = 'face-golos';
    const proxy = createFrameAnnotationProxy({
      frame: { id: 'fr', x: 0, y: 0, width: 10, height: 10, callout },
      label: 'frame',
      ordering: 0,
    });
    const text = serializeEditorDrawingMetadata({
      kind: 'text',
      id: 'text',
      text: 'Текст',
      color: '#333',
      backgroundColor: null,
      fontFamily: 'face-literata',
      fontSize: 24,
      bounds: { x: 0, y: 0, width: 12, height: 12 },
    });
    const prepared = createPreparedDocument();
    prepared.normalizedDocument.richShapes[0]!.text.fontFamily = 'face-jetbrains';
    prepared.normalizedDocument.canvasJson = JSON.stringify({
      objects: [
        proxy.toObject([...CUSTOM_JSON_PROPS]),
        { objects: [{ sniptaleType: 'text', sniptaleId: 'text', sniptaleDrawingJson: text }] },
      ],
    });
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => []),
      loadFromJSON: vi.fn(async () => undefined),
    };
    const pending = loadPreparedDocumentOnCanvas({
      canvas: createFabricCanvasFixture(canvas),
      prepared: createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>(prepared),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: vi.fn(async () => undefined),
      zoomLevel: 1,
    });
    expect(mocks.prepareFonts).toHaveBeenCalledWith(
      expect.arrayContaining(['face-golos', 'face-literata', 'face-jetbrains'])
    );
    expect(canvas.loadFromJSON).not.toHaveBeenCalled();
    expect(mocks.createRichShapeObject).not.toHaveBeenCalled();
    delay.resolve();
    await pending;
    expect(canvas.loadFromJSON).toHaveBeenCalledOnce();
    expect(mocks.createRichShapeObject).toHaveBeenCalledOnce();
  });

  it('keeps recovery active for an opened document only while its font is unresolved', async () => {
    mocks.isFontReady.mockReturnValueOnce(false).mockReturnValueOnce(false);
    mocks.subscribeFontReady.mockReturnValueOnce(mocks.stopFontRecovery);
    const prepared = createPreparedDocument();
    prepared.normalizedDocument.richShapes[0]!.text.fontFamily = 'face-jetbrains';
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => []),
      loadFromJSON: vi.fn(async () => undefined),
      requestRenderAll: vi.fn(),
    };
    await loadPreparedDocumentOnCanvas({
      canvas: createFabricCanvasFixture(canvas),
      prepared: createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>(prepared),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: vi.fn(async () => undefined),
      zoomLevel: 1,
    });
    expect(mocks.subscribeFontReady).toHaveBeenCalledOnce();
    expect(mocks.stopFontRecovery).not.toHaveBeenCalled();
    mocks.subscribeFontReady.mock.calls[0]![0]('face-jetbrains');
    expect(canvas.requestRenderAll).toHaveBeenCalledOnce();
    expect(mocks.stopFontRecovery).toHaveBeenCalledOnce();
  });

  it('loads prepared JSON, restores rich shapes, source, background, and render', async () => {
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => [{ sniptaleId: 'json-object' }]),
      loadFromJSON: vi.fn(async () => undefined),
    };
    const prepareObject = vi.fn();
    const syncBackgroundLayer = vi.fn(async () => undefined);

    const rebuildFrameDecorations = vi.fn(async () => undefined);
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas: canvas as never,
        prepared: createPreparedDocument() as never,
        prepareObject,
        rebuildFrameDecorations,
        syncBackgroundLayer,
        viewportDevicePixelRatioBaseline: 2,
        zoomLevel: 1,
      })
    ).resolves.toEqual({ id: 'source' });

    expect(canvas.loadFromJSON).toHaveBeenCalledWith('{"objects":[]}', expect.any(Function));
    expect(prepareObject).toHaveBeenCalledWith({ sniptaleId: 'json-object' });
    expect(canvas.add).toHaveBeenCalledWith({ sniptaleId: 'rich-object' });
    expect(mocks.restoreCanonicalEditorDrawingObjects).toHaveBeenCalledWith({
      canvas,
      prepareObject,
      source: { id: 'source' },
    });
    expect(syncBackgroundLayer).toHaveBeenCalledWith(
      { backgroundMode: 'color' },
      { height: 20, width: 30 }
    );
    expect(rebuildFrameDecorations).toHaveBeenCalledWith({
      enabled: true,
      title: 'Restored title',
    });
    expect(mocks.renderCanvasAfterDocumentLoad).toHaveBeenCalledWith(canvas);
  });

  it('centers a newly opened document but keeps history replay at its current viewport', async () => {
    const canvas = Object.assign(Object.create(EditorCanvas.prototype) as EditorCanvas, {
      add: vi.fn(),
      centerDocumentInViewport: vi.fn(),
      ensureWorkspaceContainsObjects: vi.fn(),
      getObjects: vi.fn(() => []),
      loadFromJSON: vi.fn(async () => undefined),
    });
    const options = {
      canvas,
      prepared: createPreparedDocument() as never,
      prepareObject: vi.fn(),
      rebuildFrameDecorations: vi.fn(async () => undefined),
      zoomLevel: 1,
    };

    await loadPreparedDocumentOnCanvas(options);
    await loadPreparedDocumentOnCanvas({ ...options, preserveViewport: true });

    expect(canvas.centerDocumentInViewport).toHaveBeenCalledOnce();
    expect(canvas.ensureWorkspaceContainsObjects).toHaveBeenCalledTimes(2);
    expect(mocks.prepareCanvasForDocumentLoad).toHaveBeenLastCalledWith(
      expect.objectContaining({ preserveViewport: true })
    );
  });

  it('recovers both the canvas and cursor when a history load fails after replacing objects', async () => {
    const original = {
      ...createMockDocument(),
      canvasJson: JSON.stringify({ objects: [{ type: 'Rect', sniptaleId: 'original' }] }),
    };
    const edited = {
      ...createMockDocument(),
      canvasJson: JSON.stringify({ objects: [{ type: 'Rect', sniptaleId: 'edited' }] }),
    };
    const history = new SnapshotHistory(JSON.stringify(original));
    history.push(JSON.stringify(edited));
    let loadedObjects: Array<{ sniptaleId: string }> = [{ sniptaleId: 'edited' }];
    const canvas = {
      add: vi.fn(),
      getObjects: () => loadedObjects,
      loadFromJSON: vi.fn(async (json: string) => {
        loadedObjects = (JSON.parse(json) as { objects: Array<{ sniptaleId: string }> }).objects;
      }),
    };
    let failAfterReplacement = true;
    const applyDocument = async (document: EditorDocument) => {
      await loadPreparedDocumentOnCanvas({
        canvas: createFabricCanvasFixture(canvas),
        prepared: prepareAppliedDocument(document),
        prepareObject: vi.fn(),
        rebuildFrameDecorations: vi.fn(async () => undefined),
        syncBackgroundLayer: async () => {
          if (failAfterReplacement) {
            failAfterReplacement = false;
            throw new Error('background rebuild failed');
          }
        },
        zoomLevel: 1,
      });
    };

    await expect(
      undoEditorControllerSnapshot({ applyDocument, history, publishHistoryDocument: vi.fn() })
    ).rejects.toThrow('background rebuild failed');
    expect(canvas.loadFromJSON).toHaveBeenCalledTimes(2);
    expect(loadedObjects).toEqual([{ type: 'Rect', sniptaleId: 'edited' }]);
    expect(history.getState().index).toBe(1);
  });

  it('skips rich shapes that cannot be reconstructed', () => {
    const canvas = { add: vi.fn() };
    mocks.createRichShapeObject.mockReturnValue(null as never);

    restoreRichShapeObjects(canvas as never, [{ id: 'rich-1' }] as never, {
      prepareObject: vi.fn(),
    });

    expect(canvas.add).not.toHaveBeenCalled();
  });

  it('loads without optional viewport and background callbacks', async () => {
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => []),
      loadFromJSON: vi.fn(async () => undefined),
    };
    const prepared = createPreparedDocument();
    prepared.normalizedDocument.richShapes = [];
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas: createFabricCanvasFixture(canvas),
        prepared: createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>(prepared),
        prepareObject: vi.fn(),
        rebuildFrameDecorations: vi.fn(async () => undefined),
        zoomLevel: 1,
      })
    ).resolves.toEqual({ id: 'source' });
  });

  it('fails the load when Fabric does not restore a validated frame proxy as a Rect', async () => {
    const proxy = createFrameAnnotationProxy({
      frame: { id: 'frame-1', x: 1, y: 2, width: 100, height: 80, effectMode: 'border' },
      label: 'Frame 1',
      ordering: 0,
    });
    const frameObject = {
      sniptaleId: 'frame-1',
      sniptaleRole: 'annotation',
      sniptaleType: 'frame-annotation',
      sniptaleFrameAnnotationRevision: 1,
      sniptaleFrameAnnotationJson: proxy.sniptaleFrameAnnotationJson,
    };
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => [frameObject]),
      loadFromJSON: vi.fn(async () => undefined),
    };
    const prepared = createPreparedDocument();
    prepared.normalizedDocument.richShapes = [];
    prepared.normalizedDocument.canvasJson = JSON.stringify({
      objects: [proxy.toObject([...CUSTOM_JSON_PROPS])],
    });
    await expect(
      loadPreparedDocumentOnCanvas({
        canvas: createFabricCanvasFixture(canvas),
        prepared: createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>(prepared),
        prepareObject: vi.fn(),
        rebuildFrameDecorations: vi.fn(async () => undefined),
        zoomLevel: 1,
      })
    ).rejects.toThrow('Invalid frame annotation proxy');
  });

  it('loads a saved frame proxy from validated metadata when serialized Fabric geometry drifted', async () => {
    const proxy = createFrameAnnotationProxy({
      frame: { id: 'frame-1', x: 1, y: 2, width: 100, height: 80 },
      label: 'Frame 1',
      ordering: 0,
    });
    const canvas = {
      add: vi.fn(),
      getObjects: vi.fn(() => []),
      loadFromJSON: vi.fn(async (_json: string) => undefined),
    };
    const prepared = createPreparedDocument();
    prepared.normalizedDocument.richShapes = [];
    prepared.normalizedDocument.canvasJson = JSON.stringify({
      objects: [{ ...proxy.toObject([...CUSTOM_JSON_PROPS]), left: 48 }],
    });

    await loadPreparedDocumentOnCanvas({
      canvas: createFabricCanvasFixture(canvas),
      prepared: createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>(prepared),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: vi.fn(async () => undefined),
      zoomLevel: 1,
    });

    const loaded = JSON.parse(String(canvas.loadFromJSON.mock.calls[0]?.[0])) as {
      objects: Array<{ left: number }>;
    };
    expect(loaded.objects[0]?.left).toBe(1);
  });
});

it.each([undefined, 3])(
  'restores source styling using saved object metadata before frame fallback (%s)',
  async (savedWidth) => {
    const image = new FabricImage(document.createElement('img'), { width: 200, height: 100 });
    image.sniptaleType = 'source-image';
    image.sniptaleRole = 'source';
    if (savedWidth !== undefined) image.sniptaleImageStrokeWidth = savedWidth;
    const prepared = prepareAppliedDocument({
      ...createMockDocument(),
      canvasJson: '{"objects":[]}',
      frame: {
        ...DEFAULT_EDITOR_FRAME_SETTINGS,
        sourceImage: { ...DEFAULT_EDITOR_IMAGE_SETTINGS, strokeWidth: 8, shadow: 45 },
      },
    });
    await loadPreparedDocumentOnCanvas({
      canvas: createFabricCanvasFixture({
        add: vi.fn(),
        getObjects: () => [image],
        loadFromJSON: vi.fn(async () => undefined),
      }),
      prepared,
      prepareObject: vi.fn(),
      rebuildFrameDecorations: async () => undefined,
      zoomLevel: 1,
    });
    expect(image.sniptaleImageStrokeWidth).toBe(savedWidth ?? 8);
    expect(image.shadow?.color).toContain('0.45');
    expect(image.objectCaching).toBe(false);
  }
);

it('loads a captured scenario document through the actual Fabric receiver and preserves its source', async () => {
  const { createScenarioCaptureEditorDocument } =
    await import('../../../../features/scenario/capture-step/editor-document');
  const document = createScenarioCaptureEditorDocument({
    dataUrl: 'data:image/png;base64,doc',
    sourceWidth: 320,
    sourceHeight: 180,
    overlays: [
      { id: 'frame', kind: 'focus-rect', rect: { x: 10, y: 20, width: 80, height: 40 } },
      { id: 'click', kind: 'click-ring', point: { x: 30, y: 40 } },
    ],
  });
  const original = JSON.stringify(document);
  const canvas = new EditorCanvas(window.document.createElement('canvas'), {
    renderOnAddRemove: false,
  });
  try {
    await loadPreparedDocumentOnCanvas({
      canvas,
      prepared: prepareAppliedDocument(document),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: async () => undefined,
      zoomLevel: 1,
    });
    expect(canvas.getObjects().map((object) => object.sniptaleType)).toEqual([
      'frame-annotation',
      'shape',
    ]);
    expect(JSON.stringify(document)).toBe(original);
  } finally {
    canvas.destroy();
  }
});

it('restores exact source dimensions instead of rounded Fabric serialization scales', async () => {
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: false });
  const image = new FabricImage(document.createElement('canvas'), {
    width: 1920,
    height: 480,
    left: 33,
    top: 16.4622,
    scaleX: 0.9656,
    scaleY: 0.9646,
  });
  image.sniptaleType = 'source-image';
  canvas.add(image);
  vi.spyOn(canvas, 'loadFromJSON').mockResolvedValue(canvas);
  const prepared = createTypedTestFixture<LoadPreparedDocumentOptions['prepared']>({
    ...createPreparedDocument(),
    normalizedDocument: { ...createPreparedDocument().normalizedDocument, richShapes: [] },
    source: { displayWidth: 1854, displayHeight: 463, left: 33, top: 16.462222222222223 },
  });
  try {
    await loadPreparedDocumentOnCanvas({
      canvas,
      prepared,
      prepareObject() {},
      rebuildFrameDecorations: async () => undefined,
      zoomLevel: 1,
    });
    expect(image.getScaledWidth()).toBeCloseTo(1854, 6);
    expect(image.getScaledHeight()).toBeCloseTo(463, 6);
    expect(image.top).toBe(prepared.source.top);
  } finally {
    await canvas.dispose();
  }
});

it('admits retained native crop before load and exposes loaded metadata to background rebuild', async () => {
  const image = 'data:image/png;base64,QUJDRA==';
  const serialized = {
    type: 'Image',
    sniptaleRole: 'background',
    sniptaleType: 'background',
    src: image,
    width: 8,
    height: 6,
    cropX: 2,
    cropY: 1,
    sniptaleRasterState: {
      version: 1,
      width: 12,
      height: 8,
      crop: { x: 2, y: 1, width: 8, height: 6 },
    },
    sniptaleRasterOriginalData: image,
    sniptaleBackgroundMode: 'image',
    sniptaleBackgroundImageData: image,
  };
  let loaded: unknown[] = [];
  const canvas = {
    add: vi.fn(),
    getObjects: () => loaded,
    loadFromJSON: vi.fn(async (json: string) => {
      loaded = JSON.parse(json).objects;
    }),
  };
  const document: EditorDocument = {
    ...createMockDocument(),
    version: 3,
    canvasJson: JSON.stringify({ objects: [serialized] }),
  };
  const syncBackgroundLayer = vi.fn(async () => {
    expect(loaded).toEqual([serialized]);
  });
  await loadPreparedDocumentOnCanvas({
    canvas: createFabricCanvasFixture(canvas),
    prepared: prepareAppliedDocument(document),
    prepareObject: vi.fn(),
    rebuildFrameDecorations: async () => undefined,
    syncBackgroundLayer,
    zoomLevel: 1,
  });
  expect(syncBackgroundLayer).toHaveBeenCalledOnce();
  canvas.loadFromJSON.mockClear();
  const malformed = {
    ...document,
    canvasJson: JSON.stringify({ objects: [{ ...serialized, sniptaleRasterState: undefined }] }),
  };
  await expect(
    loadPreparedDocumentOnCanvas({
      canvas: createFabricCanvasFixture(canvas),
      prepared: prepareAppliedDocument(malformed),
      prepareObject: vi.fn(),
      rebuildFrameDecorations: async () => undefined,
      zoomLevel: 1,
    })
  ).rejects.toThrow('Invalid editor raster metadata');
  expect(canvas.loadFromJSON).not.toHaveBeenCalled();
});
